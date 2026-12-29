import { CIRCUITS } from '../circuits/circuits';
import {
  awardPostRaceEngineeringResources,
  createDefaultEngineeringState,
  normalizeEngineeringState,
} from '../engineering/engineering';
import { createDefaultRoster, findTeam, normalizeRoster } from '../roster/roster';
import type { CustomLeagueConfig, RaceState, SeasonSaveData } from '../types';

export const F1_POINTS_TABLE = [25, 18, 15, 12, 10, 8, 6, 4, 2, 1];

export const SEASON_ID = 'season-2026-main';

export function createDefaultSeason(
  playerTeamId = 'redbull',
  league?: CustomLeagueConfig
): SeasonSaveData {
  const roster = league ? normalizeRoster(league) : createDefaultRoster();

  return {
    id: SEASON_ID,
    name: league?.name ?? 'Temporada F1 2026',
    updatedAt: Date.now(),
    playerTeamId,
    currentRound: 0,
    calendarCircuitIds: league?.calendarCircuitIds ?? CIRCUITS.map((c) => c.id),
    standings: roster.drivers.map((d) => {
      const team = findTeam(roster, d.teamId);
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
    engineering: createDefaultEngineeringState(),
  };
}

/**
 * Adds a finished race's points & R&D prize resources to the season and advances the round. Pure.
 * `objectivesM` is what the engineer's goals were worth in that race.
 */
export function applyRaceResultToSeason(
  season: SeasonSaveData,
  race: RaceState,
  objectivesM = 0
): SeasonSaveData {
  const ordered = [...race.cars].sort((a, b) => a.position - b.position);
  const standingsMap = new Map(season.standings.map((s) => [s.driverId, { ...s }]));

  const playerResults: Array<{ code: string; position: number; points: number }> = [];

  ordered.forEach((car, idx) => {
    const pts = car.disqualified ? 0 : (F1_POINTS_TABLE[idx] ?? 0);
    const entry = standingsMap.get(car.driverId);
    if (entry) {
      entry.points += pts;
      if (idx === 0 && !car.disqualified) entry.wins += 1;
      if (idx < 3 && !car.disqualified) entry.podiums += 1;
    }
    if (car.isPlayer) {
      playerResults.push({ code: car.code, position: idx + 1, points: pts });
    }
  });

  const nextStandings = Array.from(standingsMap.values()).sort(
    (a, b) => b.points - a.points || b.wins - a.wins || b.podiums - a.podiums
  );

  const { nextState: nextEngineering } = awardPostRaceEngineeringResources(
    normalizeEngineeringState(season.engineering),
    playerResults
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
    engineering: { ...nextEngineering, budgetM: Number((nextEngineering.budgetM + objectivesM).toFixed(2)) },
  };
}

/** Circuit of the season's current round (falls back to the first calendar entry). */
export function currentRoundCircuitId(season: SeasonSaveData, league?: CustomLeagueConfig): string {
  return (
    season.calendarCircuitIds[season.currentRound] ??
    league?.calendarCircuitIds[0] ??
    'mexico'
  );
}
