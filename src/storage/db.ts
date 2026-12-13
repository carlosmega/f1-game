import Dexie, { type EntityTable } from 'dexie';
import { normalizeEngineeringState } from '../domain/engineering/engineering';
import { createDefaultLeague, LEAGUE_ID } from '../domain/league/league';
import { createDefaultSeason, SEASON_ID } from '../domain/season/season';
import { DEFAULT_SETTINGS } from '../domain/settings';
import type {
  AppSettings,
  CustomLeagueConfig,
  RaceState,
  SeasonSaveData,
} from '../domain/types';

/**
 * Persistence only (IndexedDB via Dexie). Domain rules for seasons/leagues live in src/domain.
 */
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

export async function loadActiveLeague(): Promise<CustomLeagueConfig> {
  try {
    const existing = await db.leagues.get(LEAGUE_ID);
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
  await db.leagues.put({ ...league, id: LEAGUE_ID, updatedAt: Date.now() });
}

export async function loadActiveSeason(
  playerTeamId = 'redbull',
  league?: CustomLeagueConfig
): Promise<SeasonSaveData> {
  try {
    const existing = await db.seasons.get(SEASON_ID);
    if (existing) {
      const normalized: SeasonSaveData = {
        ...existing,
        engineering: normalizeEngineeringState(existing.engineering),
      };
      // One-time migration for returning users who never started a season after switching default to Red Bull
      const migrationKey = 'apex26_default_rbr_v1';
      if (
        typeof window !== 'undefined' &&
        !window.localStorage.getItem(migrationKey) &&
        normalized.playerTeamId === 'mclaren' &&
        normalized.completedRaces.length === 0
      ) {
        window.localStorage.setItem(migrationKey, '1');
        const migrated = { ...normalized, playerTeamId: 'redbull', updatedAt: Date.now() };
        await db.seasons.put(migrated);
        return migrated;
      }
      return normalized;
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
