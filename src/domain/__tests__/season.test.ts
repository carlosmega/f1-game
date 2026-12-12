import { describe, expect, it } from 'vitest';
import { createDefaultLeague } from '../league/league';
import { createInitialRaceState } from '../race/raceSimulator';
import {
  applyRaceResultToSeason,
  createDefaultSeason,
  currentRoundCircuitId,
  F1_POINTS_TABLE,
} from '../season/season';

describe('Season standings', () => {
  it('creates one standing per league driver with zero points', () => {
    const league = createDefaultLeague();
    const season = createDefaultSeason('ferrari', league);
    expect(season.playerTeamId).toBe('ferrari');
    expect(season.standings).toHaveLength(league.drivers.length);
    expect(season.standings.every((s) => s.points === 0)).toBe(true);
    expect(currentRoundCircuitId(season, league)).toBe(league.calendarCircuitIds[0]);
  });

  it('awards F1 points by finishing position and advances the round', () => {
    const season = createDefaultSeason('redbull');
    const race = createInitialRaceState({ circuitId: 'monza', playerTeamId: 'redbull', seed: 5 });
    race.cars.forEach((c, i) => (c.position = i + 1));

    const next = applyRaceResultToSeason(season, race);

    expect(next.currentRound).toBe(1);
    expect(next.completedRaces).toHaveLength(1);
    expect(next.completedRaces[0].winnerCode).toBe(race.cars[0].code);
    const winner = next.standings.find((s) => s.driverId === race.cars[0].driverId)!;
    expect(winner.points).toBe(F1_POINTS_TABLE[0]);
    expect(winner.wins).toBe(1);
    expect(next.standings[0].driverId).toBe(race.cars[0].driverId);
    // Pure: input season untouched
    expect(season.currentRound).toBe(0);
    expect(season.standings.every((s) => s.points === 0)).toBe(true);
  });
});
