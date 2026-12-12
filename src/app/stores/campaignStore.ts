import { create } from 'zustand';
import { createDefaultLeague } from '../../domain/league/league';
import { createDefaultSeason } from '../../domain/season/season';
import { DEFAULT_SETTINGS } from '../../domain/settings';
import type { AppSettings, CustomLeagueConfig, SeasonSaveData } from '../../domain/types';
import type { SavedRaceRecord } from '../../storage/db';

/** Persistent, slow-changing game data: settings, league, season and saved races. */
interface CampaignStoreState {
  settings: AppSettings;
  league: CustomLeagueConfig;
  season: SeasonSaveData;
  savedRaces: SavedRaceRecord[];
}

export const useCampaignStore = create<CampaignStoreState>()(() => ({
  settings: DEFAULT_SETTINGS,
  league: createDefaultLeague(),
  season: createDefaultSeason(),
  savedRaces: [],
}));
