import { describe, expect, it } from 'vitest';
import { DEFAULT_DRIVERS, DEFAULT_TEAMS } from '../../domain/roster/roster';
import { LIVERY_STYLES, liveryLettering, liveryStyle, MAX_NUMBERS } from './teamLivery';
import { TEAM_CAR_MODELS } from './teamCarModels';

describe('team liveries', () => {
  it('gives every team without its own model a design of its own', () => {
    const painted = DEFAULT_TEAMS.filter((t) => t.id !== 'redbull' && !TEAM_CAR_MODELS[t.id]);
    for (const t of painted) expect(LIVERY_STYLES[t.id], t.id).toBeDefined();
    const looks = new Set(painted.map((t) => JSON.stringify({ ...liveryStyle(t.id), lettering: '' })));
    expect(looks.size).toBe(painted.length);
  });

  it('letters the sidepods with the short name until the player renames the team', () => {
    expect(liveryLettering('aston', 'Aston Martin Aramco Honda')).toBe('Aston Martin');
    expect(liveryLettering('aston', 'Escudería Meja')).toBe('Escudería Meja');
    expect(liveryLettering('nuevo', 'Equipo Nuevo')).toBe('Equipo Nuevo');
  });

  it('has room in the lettering atlas for every race number', () => {
    expect(DEFAULT_DRIVERS.length).toBeLessThanOrEqual(MAX_NUMBERS);
  });
});
