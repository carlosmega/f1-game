import { afterEach, describe, expect, it } from 'vitest';
import { createDefaultLeague, parseLeagueJSON, serializeLeagueJSON } from '../../storage/db';
import { createInitialRaceState } from '../raceSimulator';
import { resetDefaultRoster, setActiveRoster } from '../teams';

describe('Custom League Editor & JSON Portability', () => {
  afterEach(() => {
    resetDefaultRoster();
  });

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

    setActiveRoster(parsed.teams, parsed.drivers);
    const race = createInitialRaceState({
      circuitId: parsed.calendarCircuitIds[0],
      playerTeamId: parsed.teams[0].id,
      seed: 123,
    });

    const customDriverCar = race.cars.find((c) => c.driverId === parsed.drivers[0].id);
    expect(customDriverCar).toBeDefined();
    expect(customDriverCar?.code).toBe('MEX');
    expect(customDriverCar?.teamColor).toBe('#10b981');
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
