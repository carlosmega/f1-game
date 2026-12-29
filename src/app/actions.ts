import { getCircuitById } from '../domain/circuits/circuits';
import {
  applyEngineeringToRoster,
  developUpgrade,
  normalizeEngineeringState,
  updateCarSetup,
} from '../domain/engineering/engineering';
import type { QualiOrder } from '../domain/quali/qualifying';
import { leagueRoster } from '../domain/league/league';
import { migrateRaceState } from '../domain/race/migrations';
import { exhibitionFrom } from '../domain/strategy/debrief';
import { createDefaultSeason } from '../domain/season/season';
import type {
  AppSettings,
  CircuitCarSetup,
  CustomLeagueConfig,
  DifficultyLevel,
  DriverStrategyCommand,
  RaceFormat,
  RaceState,
  SeasonSaveData,
  SimSpeed,
  TyreCompound,
  UpgradeDepartmentId,
} from '../domain/types';
import { triggerHaptic } from '../shared/haptics';
import {
  deleteSavedRace,
  listSavedRaces,
  loadActiveLeague,
  loadActiveSeason,
  loadSettings,
  saveLeague,
  saveRaceSnapshot,
  saveSeason,
  saveSettings,
} from '../storage/db';
import { getSimClient } from './simClient';
import { useCampaignStore } from './stores/campaignStore';
import { useRaceStore } from './stores/raceStore';
import { ui } from './stores/uiStore';

/**
 * Use cases of the app. Plain functions (stable references, no useCallback needed) that
 * coordinate stores, the sim worker, persistence and haptics.
 */

export type ForceWeather = 'AUTO' | 'DRY' | 'MIXED' | 'WET';

export interface NewRaceConfig {
  circuitId: string;
  playerTeamId: string;
  forceWeather: ForceWeather;
  startingCompounds?: Record<string, TyreCompound>;
  difficulty?: DifficultyLevel;
  raceFormat?: RaceFormat;
}

const sim = () => getSimClient();
const race = () => useRaceStore.getState();
const campaign = () => useCampaignStore.getState();

function updateSeason(updater: (prev: SeasonSaveData) => SeasonSaveData): void {
  const prev = campaign().season;
  const next = updater(prev);
  if (next === prev) return;
  useCampaignStore.setState({ season: next });
  void saveSeason(next);
}

/** Creates a race with the current league roster plus the player's installed R&D upgrades & setup. */
function initRace(config: NewRaceConfig): void {
  const { settings, league, season } = campaign();
  const baseRoster = leagueRoster(league);
  const upgradedRoster = applyEngineeringToRoster(
    baseRoster,
    season.engineering,
    config.playerTeamId,
    config.circuitId
  );
  sim().initRace({
    ...config,
    difficulty: config.difficulty ?? settings.difficulty ?? 'ROOKIE',
    raceFormat: config.raceFormat ?? settings.raceFormat ?? 'GP',
    roster: upgradedRoster,
  });
}

// ---- Engineering & Car R&D ---------------------------------------------------------------

export function developCarUpgrade(
  departmentId: UpgradeDepartmentId,
  useWindTunnelBoost: boolean
): void {
  const prevEng = normalizeEngineeringState(campaign().season.engineering);
  const nextEng = developUpgrade(prevEng, departmentId, useWindTunnelBoost);
  if (nextEng === prevEng) return;
  triggerHaptic('success');
  updateSeason((prev) => ({
    ...prev,
    updatedAt: Date.now(),
    engineering: nextEng,
  }));
}

export function updateCircuitCarSetup(patch: Partial<CircuitCarSetup>): void {
  const prevEng = normalizeEngineeringState(campaign().season.engineering);
  const nextEng = updateCarSetup(prevEng, patch);
  triggerHaptic('light');
  updateSeason((prev) => ({
    ...prev,
    updatedAt: Date.now(),
    engineering: nextEng,
  }));
}

/** Re-applies installed engineering upgrades & setup to the current pre-race grid (no-op mid-race). */
export function applyEngineeringToPreRace(circuitIdOverride?: string): void {
  const curRace = race().raceState;
  // Parc fermé: work done after qualifying waits for the next Grand Prix.
  if (curRace?.quali || (curRace?.qualified && curRace.status === 'PRE_RACE')) return;
  const { season, settings } = campaign();
  if (!curRace || curRace.status === 'PRE_RACE' || curRace.status === 'FINISHED') {
    initRace({
      circuitId: circuitIdOverride ?? curRace?.circuitId ?? 'mexico',
      playerTeamId: curRace?.playerTeamId ?? season.playerTeamId,
      forceWeather: 'AUTO',
      difficulty: curRace?.difficulty ?? settings.difficulty,
      raceFormat: curRace?.raceFormat ?? settings.raceFormat,
    });
  }
}

// ---- Settings ----------------------------------------------------------------------------

export function updateSettings(patch: Partial<AppSettings>): void {
  const next = { ...campaign().settings, ...patch };
  useCampaignStore.setState({ settings: next });
  void saveSettings(next);
}

export function toggleRenderMode(): void {
  updateSettings({ renderMode: campaign().settings.renderMode === '3D' ? '2D' : '3D' });
}

export function cycleGraphicsQuality(): void {
  const s = campaign().settings;
  const cur = s.graphicsQuality ?? (s.batterySaver ? 'SAVER' : 'ULTRA');
  const next = cur === 'ULTRA' ? 'STANDARD' : cur === 'STANDARD' ? 'SAVER' : 'ULTRA';
  updateSettings({ graphicsQuality: next, batterySaver: next === 'SAVER' });
}

export function toggleVisualStyle(): void {
  updateSettings({ visualStyle: campaign().settings.visualStyle === 'CLEAN' ? 'REALISTIC' : 'CLEAN' });
}

export function toggleSound(): void {
  updateSettings({ soundEnabled: !campaign().settings.soundEnabled });
}

export function toggleRacingLine(): void {
  const current = campaign().settings.showRacingLine ?? true;
  updateSettings({ showRacingLine: !current });
}

export function toggleEngineerCoach(): void {
  const current = campaign().settings.showEngineerCoach ?? true;
  updateSettings({ showEngineerCoach: !current });
}

export function toggleObjectives(): void {
  const current = campaign().settings.showObjectives ?? true;
  updateSettings({ showObjectives: !current });
}

// ---- Race control ------------------------------------------------------------------------

export function setSimSpeed(speed: SimSpeed): void {
  useRaceStore.setState({ simSpeed: speed });
  sim().setSpeed(speed);
}

export function startRace(): void {
  triggerHaptic('heavy');
  useRaceStore.setState({ simSpeed: 1 });
  sim().startRace();
}

// ---- Qualifying --------------------------------------------------------------------------

export function startQualifying(): void {
  triggerHaptic('heavy');
  // An out lap takes about two minutes: the session opens four times faster than real time.
  useRaceStore.setState({ simSpeed: 4, mcResult: null });
  sim().setSpeed(4);
  sim().startQualifying();
}

export function orderQuali(order: QualiOrder): void {
  triggerHaptic(order.kind === 'SEND' || order.kind === 'OPEN' ? 'medium' : 'light');
  if (order.kind === 'OPEN' && race().simSpeed === 0) setSimSpeed(4);
  sim().orderQuali(order);
}

export function simulateQuali(scope: 'SEGMENT' | 'ALL'): void {
  triggerHaptic('light');
  sim().simulateQuali(scope);
}

/** Ends qualifying: the race grid is the order earned on track. */
export function formGridFromQuali(startSets: Record<string, number>): void {
  triggerHaptic('success');
  setSimSpeed(1);
  sim().formGrid(startSets);
}

export function startNewRace(config: NewRaceConfig): void {
  ui.set({ showSetup: false });
  useRaceStore.setState({ simSpeed: 1, mcResult: null });
  if (config.difficulty || config.raceFormat) {
    updateSettings({
      ...(config.difficulty ? { difficulty: config.difficulty } : {}),
      ...(config.raceFormat ? { raceFormat: config.raceFormat } : {}),
    });
  }
  initRace(config);
  updateSeason((prev) =>
    prev.playerTeamId === config.playerTeamId ? prev : { ...prev, playerTeamId: config.playerTeamId }
  );
}

export function selectDriver(driverId: string): void {
  sim().selectDriver(driverId);
}

export function updateCommand(driverId: string, patch: Partial<DriverStrategyCommand>): void {
  if (patch.pitRequested !== undefined) {
    triggerHaptic(patch.pitRequested ? 'warning' : 'light');
  } else if (patch.overrideArmed !== undefined) {
    triggerHaptic('medium');
  } else {
    triggerHaptic('light');
  }
  sim().updateCommand(driverId, patch);
}

export function triggerSafetyCar(type: 'SC' | 'VSC'): void {
  sim().triggerSafetyCar(type);
}

// ---- Strategy (Monte Carlo) --------------------------------------------------------------

let mcGeneration = 0;

export async function runMonteCarlo(driverIdOverride?: string): Promise<void> {
  const targetId = driverIdOverride ?? race().raceState?.selectedDriverId;
  if (!targetId) return;
  const generation = ++mcGeneration;
  useRaceStore.setState({ mcLoading: true });
  try {
    const result = await sim().runMonteCarlo(targetId, campaign().settings.monteCarloIterations);
    if (result) useRaceStore.setState({ mcResult: result });
  } finally {
    // Only the latest request clears the spinner; superseded ones resolve silently.
    if (generation === mcGeneration) useRaceStore.setState({ mcLoading: false });
  }
}

export function applyMonteCarloRecommendation(compound: TyreCompound, pitNow: boolean): void {
  const state = race().raceState;
  if (!state) return;
  const target =
    state.cars.find((c) => c.driverId === state.selectedDriverId && c.isPlayer) ??
    state.cars.find((c) => c.isPlayer);
  if (!target) return;
  sim().updateCommand(target.driverId, { nextCompound: compound, pitRequested: pitNow });
}

// ---- Saved races -------------------------------------------------------------------------

let saveFlashTimer: ReturnType<typeof setTimeout> | undefined;

export async function quickSave(): Promise<void> {
  const state = race().raceState;
  if (!state) return;
  const circuit = getCircuitById(state.circuitId);
  await saveRaceSnapshot(state, state.quali ? `${circuit.city} — Clasificación` : `${circuit.city} — V${state.currentLap}`);
  useCampaignStore.setState({ savedRaces: await listSavedRaces() });
  triggerHaptic('success');
  ui.set({ saveFlash: true });
  clearTimeout(saveFlashTimer);
  saveFlashTimer = setTimeout(() => ui.set({ saveFlash: false }), 1600);
}

export function loadRace(saved: RaceState): void {
  setSimSpeed(0);
  sim().loadRace(migrateRaceState(saved, leagueRoster(campaign().league)));
}

/** Plays the race again from a lap of the debrief, paused so the player can prepare the call. */
export function replayFrom(checkpoint: RaceState, driverId: string): void {
  ui.set({ showDebrief: false });
  useRaceStore.setState({ mcResult: null });
  setSimSpeed(0);
  sim().loadRace(exhibitionFrom(checkpoint, driverId));
}

export async function deleteRace(id: string): Promise<void> {
  await deleteSavedRace(id);
  useCampaignStore.setState({ savedRaces: await listSavedRaces() });
}

// ---- League & season ---------------------------------------------------------------------

export function saveLeagueConfig(nextLeague: CustomLeagueConfig, resetStandings: boolean): void {
  useCampaignStore.setState({ league: nextLeague });
  void saveLeague(nextLeague);

  if (resetStandings) {
    const fresh = createDefaultSeason(campaign().season.playerTeamId, nextLeague);
    useCampaignStore.setState({ season: fresh });
    void saveSeason(fresh);
    initRace({
      circuitId: nextLeague.calendarCircuitIds[0] ?? 'mexico',
      playerTeamId: fresh.playerTeamId,
      forceWeather: 'AUTO',
    });
  } else {
    updateSeason((prev) => ({
      ...prev,
      name: nextLeague.name,
      calendarCircuitIds: nextLeague.calendarCircuitIds,
    }));
  }
  triggerHaptic('success');
}

export async function resetSeason(): Promise<void> {
  const { season, league } = campaign();
  const fresh = createDefaultSeason(season.playerTeamId, league);
  await saveSeason(fresh);
  useCampaignStore.setState({ season: fresh });
}

/** Reloads everything from IndexedDB (after a JSON backup import). */
export async function refreshFromStorage(): Promise<void> {
  const [settings, league, savedRaces] = await Promise.all([
    loadSettings(),
    loadActiveLeague(),
    listSavedRaces(),
  ]);
  const season = await loadActiveSeason(campaign().season.playerTeamId, league);
  useCampaignStore.setState({ settings, league, season, savedRaces });
}
