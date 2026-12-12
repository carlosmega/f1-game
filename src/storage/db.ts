import Dexie, { type EntityTable } from 'dexie';
import { CIRCUITS } from '../engine/circuits';
import {
  DEFAULT_DRIVERS,
  DEFAULT_TEAMS,
  F1_POINTS_TABLE,
  getActiveDrivers,
  getTeamById,
} from '../engine/teams';
import type {
  AppSettings,
  CustomLeagueConfig,
  RaceState,
  SeasonSaveData,
} from '../engine/types';

export interface SavedRaceRecord {
  id: string;
  label: string;
  circuitId: string;
  updatedAt: number;
  state: RaceState;
}

export interface SettingsRecord {
  id: 'default';
  settings: AppSettings;
}

class F1StrategyDB extends Dexie {
  seasons!: EntityTable<SeasonSaveData, 'id'>;
  savedRaces!: EntityTable<SavedRaceRecord, 'id'>;
  settings!: EntityTable<SettingsRecord, 'id'>;
  leagues!: EntityTable<CustomLeagueConfig, 'id'>;

  constructor() {
    super('Apex26F1StrategyDB');
    this.version(1).stores({
      seasons: 'id, updatedAt, playerTeamId',
      savedRaces: 'id, updatedAt, circuitId',
      settings: 'id',
    });
    this.version(2).stores({
      seasons: 'id, updatedAt, playerTeamId',
      savedRaces: 'id, updatedAt, circuitId',
      settings: 'id',
      leagues: 'id, updatedAt',
    });
  }
}

export const db = new F1StrategyDB();

export const DEFAULT_SETTINGS: AppSettings = {
  renderMode: '3D',
  cameraMode: 'TV_HELI',
  soundEnabled: true,
  batterySaver: false,
  graphicsQuality: 'ULTRA',
  monteCarloIterations: 240,
};

export async function loadSettings(): Promise<AppSettings> {
  try {
    const rec = await db.settings.get('default');
    return rec ? { ...DEFAULT_SETTINGS, ...rec.settings } : DEFAULT_SETTINGS;
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export async function saveSettings(settings: AppSettings): Promise<void> {
  await db.settings.put({ id: 'default', settings });
}

export function createDefaultLeague(): CustomLeagueConfig {
  return {
    id: 'league-active',
    name: 'Campeonato Mundial F1 2026',
    updatedAt: Date.now(),
    calendarCircuitIds: CIRCUITS.map((c) => c.id),
    teams: DEFAULT_TEAMS.map((t) => ({ ...t })),
    drivers: DEFAULT_DRIVERS.map((d) => ({ ...d })),
  };
}

export async function loadActiveLeague(): Promise<CustomLeagueConfig> {
  try {
    const existing = await db.leagues.get('league-active');
    if (existing && existing.teams.length > 0 && existing.drivers.length > 0) {
      return existing;
    }
    const fresh = createDefaultLeague();
    await db.leagues.put(fresh);
    return fresh;
  } catch {
    return createDefaultLeague();
  }
}

export async function saveLeague(league: CustomLeagueConfig): Promise<void> {
  await db.leagues.put({ ...league, id: 'league-active', updatedAt: Date.now() });
}

export interface LeagueExportPayload {
  schemaVersion: 1;
  type: 'APEX26_LEAGUE';
  exportedAt: string;
  league: CustomLeagueConfig;
}

export function serializeLeagueJSON(league: CustomLeagueConfig): string {
  const payload: LeagueExportPayload = {
    schemaVersion: 1,
    type: 'APEX26_LEAGUE',
    exportedAt: new Date().toISOString(),
    league,
  };
  return JSON.stringify(payload, null, 2);
}

export function parseLeagueJSON(rawJson: string): CustomLeagueConfig {
  const parsed = JSON.parse(rawJson) as Partial<LeagueExportPayload>;
  const validCircuitIds = new Set(CIRCUITS.map((c) => c.id));

  if (
    parsed.schemaVersion !== 1 ||
    parsed.type !== 'APEX26_LEAGUE' ||
    !parsed.league ||
    typeof parsed.league.name !== 'string' ||
    !Array.isArray(parsed.league.calendarCircuitIds) ||
    parsed.league.calendarCircuitIds.length === 0 ||
    !Array.isArray(parsed.league.teams) ||
    parsed.league.teams.length < 2 ||
    !Array.isArray(parsed.league.drivers) ||
    parsed.league.drivers.length < 4
  ) {
    throw new Error('Archivo JSON de liga inválido o incompleto.');
  }

  const sanitizedCalendar = parsed.league.calendarCircuitIds.filter((id) =>
    validCircuitIds.has(id)
  );
  if (sanitizedCalendar.length === 0) {
    throw new Error('La liga importada no contiene circuitos válidos.');
  }

  return {
    id: 'league-active',
    name: parsed.league.name.trim() || 'Liga Personalizada 2026',
    updatedAt: Date.now(),
    calendarCircuitIds: sanitizedCalendar,
    teams: parsed.league.teams,
    drivers: parsed.league.drivers,
  };
}

export function createDefaultSeason(
  playerTeamId = 'redbull',
  league?: CustomLeagueConfig
): SeasonSaveData {
  const drivers = league?.drivers ?? getActiveDrivers();
  const teamLookup = (teamId: string) =>
    league?.teams.find((t) => t.id === teamId) ?? getTeamById(teamId);

  return {
    id: 'season-2026-main',
    name: league?.name ?? 'Temporada F1 2026',
    updatedAt: Date.now(),
    playerTeamId,
    currentRound: 0,
    calendarCircuitIds: league?.calendarCircuitIds ?? CIRCUITS.map((c) => c.id),
    standings: drivers.map((d) => {
      const team = teamLookup(d.teamId);
      return {
        driverId: d.id,
        code: d.code,
        name: d.name,
        teamId: team.id,
        teamName: team.name,
        teamColor: team.primaryColor,
        points: 0,
        wins: 0,
        podiums: 0,
      };
    }),
    completedRaces: [],
  };
}

export async function loadActiveSeason(
  playerTeamId = 'redbull',
  league?: CustomLeagueConfig
): Promise<SeasonSaveData> {
  try {
    const existing = await db.seasons.get('season-2026-main');
    if (existing) {
      // One-time migration for returning users who never started a season after switching default to Red Bull
      const migrationKey = 'apex26_default_rbr_v1';
      if (
        typeof window !== 'undefined' &&
        !window.localStorage.getItem(migrationKey) &&
        existing.playerTeamId === 'mclaren' &&
        existing.completedRaces.length === 0
      ) {
        window.localStorage.setItem(migrationKey, '1');
        const migrated = { ...existing, playerTeamId: 'redbull', updatedAt: Date.now() };
        await db.seasons.put(migrated);
        return migrated;
      }
      return existing;
    }
    const fresh = createDefaultSeason(playerTeamId, league);
    await db.seasons.put(fresh);
    return fresh;
  } catch {
    return createDefaultSeason(playerTeamId, league);
  }
}

export async function saveSeason(season: SeasonSaveData): Promise<void> {
  await db.seasons.put({ ...season, updatedAt: Date.now() });
}

export function applyRaceResultToSeason(
  season: SeasonSaveData,
  race: RaceState
): SeasonSaveData {
  const ordered = [...race.cars].sort((a, b) => a.position - b.position);
  const standingsMap = new Map(season.standings.map((s) => [s.driverId, { ...s }]));

  const playerResults: Array<{ code: string; position: number; points: number }> = [];

  ordered.forEach((car, idx) => {
    const pts = F1_POINTS_TABLE[idx] ?? 0;
    const entry = standingsMap.get(car.driverId);
    if (entry) {
      entry.points += pts;
      if (idx === 0) entry.wins += 1;
      if (idx < 3) entry.podiums += 1;
    }
    if (car.isPlayer) {
      playerResults.push({ code: car.code, position: idx + 1, points: pts });
    }
  });

  const nextStandings = Array.from(standingsMap.values()).sort(
    (a, b) => b.points - a.points || b.wins - a.wins || b.podiums - a.podiums
  );

  return {
    ...season,
    updatedAt: Date.now(),
    currentRound: Math.min(season.calendarCircuitIds.length, season.currentRound + 1),
    standings: nextStandings,
    completedRaces: [
      ...season.completedRaces,
      {
        round: season.completedRaces.length + 1,
        circuitId: race.circuitId,
        winnerCode: ordered[0]?.code ?? '---',
        playerResults,
      },
    ],
  };
}

export async function saveRaceSnapshot(state: RaceState, label: string): Promise<SavedRaceRecord> {
  const record: SavedRaceRecord = {
    id: state.raceId,
    label,
    circuitId: state.circuitId,
    updatedAt: Date.now(),
    state,
  };
  await db.savedRaces.put(record);
  return record;
}

export async function listSavedRaces(): Promise<SavedRaceRecord[]> {
  try {
    return await db.savedRaces.orderBy('updatedAt').reverse().limit(12).toArray();
  } catch {
    return [];
  }
}

export async function deleteSavedRace(id: string): Promise<void> {
  await db.savedRaces.delete(id);
}

export interface FullBackupPayload {
  schemaVersion: 1;
  exportedAt: string;
  seasons: SeasonSaveData[];
  savedRaces: SavedRaceRecord[];
  settings: AppSettings;
  leagues?: CustomLeagueConfig[];
}

/**
 * Exports all IndexedDB data (seasons, leagues, saved races, settings) to a portable JSON string
 * so iOS Safari users never lose local progress.
 */
export async function exportBackupJSON(): Promise<string> {
  const [seasons, savedRaces, settings, leagues] = await Promise.all([
    db.seasons.toArray(),
    db.savedRaces.toArray(),
    loadSettings(),
    db.leagues.toArray(),
  ]);

  const payload: FullBackupPayload = {
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    seasons,
    savedRaces,
    settings,
    leagues,
  };

  return JSON.stringify(payload, null, 2);
}

/**
 * Validates and imports a previously exported JSON backup into IndexedDB.
 */
export async function importBackupJSON(rawJson: string): Promise<{
  seasonsCount: number;
  racesCount: number;
}> {
  const parsed = JSON.parse(rawJson) as Partial<FullBackupPayload>;
  if (parsed.schemaVersion !== 1 || !Array.isArray(parsed.seasons)) {
    throw new Error('Formato de respaldo JSON inválido o incompatible.');
  }

  await db.transaction('rw', db.seasons, db.savedRaces, db.settings, db.leagues, async () => {
    for (const s of parsed.seasons ?? []) {
      await db.seasons.put(s);
    }
    for (const r of parsed.savedRaces ?? []) {
      await db.savedRaces.put(r);
    }
    for (const l of parsed.leagues ?? []) {
      await db.leagues.put(l);
    }
    if (parsed.settings) {
      await db.settings.put({
        id: 'default',
        settings: { ...DEFAULT_SETTINGS, ...parsed.settings },
      });
    }
  });

  return {
    seasonsCount: parsed.seasons?.length ?? 0,
    racesCount: parsed.savedRaces?.length ?? 0,
  };
}
