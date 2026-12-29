import { applyEngineeringToRoster } from '../domain/engineering/engineering';
import { leagueRoster } from '../domain/league/league';
import { applyRaceResultToSeason, currentRoundCircuitId } from '../domain/season/season';
import type { RaceState } from '../domain/types';
import {
  listSavedRaces,
  loadActiveLeague,
  loadActiveSeason,
  loadSettings,
  saveSeason,
} from '../storage/db';
import { runMonteCarlo } from './actions';
import { getSimClient } from './simClient';
import { useCampaignStore } from './stores/campaignStore';
import { trackObjectives, useObjectivesStore } from './stores/objectivesStore';
import { trackPitMoments } from './stores/pitMomentStore';
import { applySnapshot, useRaceStore } from './stores/raceStore';

const recordedRaceIds = new Set<string>();
let lastRaceId: string | null = null;

/** Side effects driven by worker snapshots (formerly useEffects in App). */
function onSnapshot(state: RaceState): void {
  applySnapshot(state);
  trackPitMoments(state);
  trackObjectives(state);

  // New race loaded → run an initial strategy analysis for the selected driver
  const key = state.quali ? null : `${state.raceId}${state.qualified ? '-grid' : ''}`;
  if (key && key !== lastRaceId) {
    lastRaceId = key;
    if (state.selectedDriverId) void runMonteCarlo(state.selectedDriverId);
  }

  // Finished race → record points into the season exactly once
  if (state.status === 'FINISHED' && !recordedRaceIds.has(state.raceId)) {
    recordedRaceIds.add(state.raceId);
    useRaceStore.setState({ simSpeed: 0 });
    if (state.exhibition) return; // replayed from the debrief: no points, no prize
    const season = applyRaceResultToSeason(
      useCampaignStore.getState().season,
      state,
      useObjectivesStore.getState().goals?.earnedM
    );
    useCampaignStore.setState({ season });
    void saveSeason(season);
  }
}

/**
 * Wires the sim worker to the stores and loads offline data from IndexedDB.
 * Returns a cleanup function (safe under React StrictMode double-invocation).
 */
export function startApp(): () => void {
  const sim = getSimClient();
  let cancelled = false;
  const unsubscribe = sim.subscribe(onSnapshot);

  void (async () => {
    const [settings, league, savedRaces] = await Promise.all([
      loadSettings(),
      loadActiveLeague(),
      listSavedRaces(),
    ]);
    const season = await loadActiveSeason('redbull', league);
    if (cancelled) return;
    useCampaignStore.setState({ settings, league, season, savedRaces });

    const circuitId = currentRoundCircuitId(season, league);
    sim.initRace({
      circuitId,
      playerTeamId: season.playerTeamId,
      forceWeather: 'AUTO',
      difficulty: settings.difficulty ?? 'ROOKIE',
      raceFormat: settings.raceFormat ?? 'GP',
      roster: applyEngineeringToRoster(
        leagueRoster(league),
        season.engineering,
        season.playerTeamId,
        circuitId
      ),
    });
  })();

  return () => {
    cancelled = true;
    unsubscribe();
  };
}
