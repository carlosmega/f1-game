import { CIRCUITS } from '../circuits/circuits';
import { createDefaultRoster } from '../roster/roster';
import type { CustomLeagueConfig, Roster } from '../types';

export const LEAGUE_ID = 'league-active';

export function createDefaultLeague(): CustomLeagueConfig {
  return {
    id: LEAGUE_ID,
    name: 'Campeonato Mundial F1 2026',
    updatedAt: Date.now(),
    calendarCircuitIds: CIRCUITS.map((c) => c.id),
    ...createDefaultRoster(),
  };
}

export function leagueRoster(league: CustomLeagueConfig): Roster {
  return { teams: league.teams, drivers: league.drivers };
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
    id: LEAGUE_ID,
    name: parsed.league.name.trim() || 'Liga Personalizada 2026',
    updatedAt: Date.now(),
    calendarCircuitIds: sanitizedCalendar,
    teams: parsed.league.teams,
    drivers: parsed.league.drivers,
  };
}
