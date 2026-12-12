import { describe, expect, it } from 'vitest';
import {
  createDefaultLeague,
  leagueRoster,
  parseLeagueJSON,
  serializeLeagueJSON,
} from '../league/league';
import { createInitialRaceState } from '../race/raceSimulator';
import { DEFAULT_DRIVERS } from '../roster/roster';

describe('Custom League Editor & JSON Portability', () => {
  it('serializes, validates, and applies a custom league roster into race initialization', () => {
    const base = createDefaultLeague();
    base.name = 'Liga Mexicana F1 2026';
    base.calendarCircuitIds = ['mexico', 'monza', 'interlagos'];
    base.teams[0] = { ...base.teams[0], name: 'Escudería Azteca', primaryColor: '#10b981' };
    base.drivers[0] = { ...base.drivers[0], code: 'MEX', name: 'Sergio Test', pace: 99 };

    const raw = serializeLeagueJSON(base);
    const parsed = parseLeagueJSON(raw);

    expect(parsed.name).toBe('Liga Mexicana F1 2026');
    expect(parsed.calendarCircuitIds).toEqual(['mexico', 'monza', 'interlagos']);
    expect(parsed.drivers[0].code).toBe('MEX');

    const race = createInitialRaceState({
      circuitId: parsed.calendarCircuitIds[0],
      playerTeamId: parsed.teams[0].id,
      seed: 123,
      roster: leagueRoster(parsed),
    });

    const customDriverCar = race.cars.find((c) => c.driverId === parsed.drivers[0].id);
    expect(customDriverCar).toBeDefined();
    expect(customDriverCar?.code).toBe('MEX');
    expect(customDriverCar?.teamColor).toBe('#10b981');
    // The roster travels with the race state, so saved races keep it
    expect(race.roster.drivers[0].code).toBe('MEX');
  });

  it('does not leak a custom roster into races created without one', () => {
    const base = createDefaultLeague();
    base.drivers[0] = { ...base.drivers[0], code: 'MEX' };
    createInitialRaceState({ circuitId: 'monza', playerTeamId: 'redbull', seed: 1, roster: leagueRoster(base) });

    const race = createInitialRaceState({ circuitId: 'monza', playerTeamId: 'redbull', seed: 1 });
    expect(race.cars.some((c) => c.code === 'MEX')).toBe(false);
    expect(race.roster.drivers[0].code).toBe(DEFAULT_DRIVERS[0].code);
  });

  it('rejects invalid or malformed league JSON files', () => {
    expect(() => parseLeagueJSON('{"schemaVersion": 99}')).toThrow();
    expect(() =>
      parseLeagueJSON(
        JSON.stringify({
          schemaVersion: 1,
          type: 'APEX26_LEAGUE',
          league: { name: 'Bad', calendarCircuitIds: ['unknown-track'], teams: [], drivers: [] },
        })
      )
    ).toThrow();
  });
});

describe('Saved race migration', () => {
  it('attaches the league roster to races saved before roster was stored', async () => {
    const { migrateRaceState } = await import('../race/migrations');
    const league = createDefaultLeague();
    league.drivers[0] = { ...league.drivers[0], code: 'OLD' };
    const race = createInitialRaceState({ circuitId: 'monza', playerTeamId: 'redbull', seed: 3 });
    const { roster: _dropped, ...legacy } = race;

    const migrated = migrateRaceState(legacy as typeof race, leagueRoster(league));
    expect(migrated.roster.drivers[0].code).toBe('OLD');
    // Already-migrated states are returned untouched
    expect(migrateRaceState(race, leagueRoster(league))).toBe(race);
  });
});
