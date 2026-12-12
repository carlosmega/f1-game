import { normalizeRoster } from '../roster/roster';
import type { RaceState, Roster } from '../types';

/**
 * Upgrades race states saved by older versions of the app.
 *
 * - Before the roster travelled inside RaceState, saved races relied on whatever roster was
 *   active globally. Those saves get `fallbackRoster` (the current league) attached.
 */
export function migrateRaceState(raw: RaceState, fallbackRoster?: Roster): RaceState {
  const legacy = raw as RaceState & { roster?: Roster };
  if (legacy.roster?.teams?.length && legacy.roster?.drivers?.length) return raw;
  return { ...raw, roster: normalizeRoster(fallbackRoster) };
}
