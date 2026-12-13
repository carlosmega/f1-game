import { describe, expect, it } from 'vitest';
import { createInitialRaceState, stepRaceSimulation } from '../race/raceSimulator';
import { launchPaceFactor, LIGHT_COUNT, startLightsLit } from '../race/start';
import { SeededRNG } from '../rng';

describe('standing start', () => {
  it('lights come on one per second and all go out together', () => {
    const out = 6.4;
    expect(startLightsLit(0.5, out)).toBe(0);
    expect(startLightsLit(1.2, out)).toBe(1);
    expect(startLightsLit(4.99, out)).toBe(4);
    expect(startLightsLit(5.5, out)).toBe(LIGHT_COUNT);
    expect(startLightsLit(6.39, out)).toBe(LIGHT_COUNT);
    expect(startLightsLit(6.4, out)).toBe(0);
    expect(startLightsLit(3, undefined)).toBe(0); // old saves: no sequence
  });

  it('launch ramps from standstill after the reaction time', () => {
    const traits = { reactionSec: 0.2, launchGrip: 1 };
    expect(launchPaceFactor(6.5, 6.4, traits)).toBe(0);
    const early = launchPaceFactor(7.4, 6.4, traits);
    const later = launchPaceFactor(9.4, 6.4, traits);
    expect(early).toBeGreaterThan(0);
    expect(later).toBeGreaterThan(early);
    expect(launchPaceFactor(30, 6.4, traits)).toBe(1);
    // A bogged-down launch is slower at the same moment
    expect(launchPaceFactor(7.4, 6.4, { reactionSec: 0.2, launchGrip: 0.65 })).toBeLessThan(early);
    expect(launchPaceFactor(1, undefined, traits)).toBe(1);
  });

  it('nobody moves before lights out, everybody is away shortly after', () => {
    const state = createInitialRaceState({ circuitId: 'mexico', playerTeamId: 'redbull', seed: 11, forceWeather: 'DRY' });
    state.status = 'RACING';
    const rng = new SeededRNG(11);
    const grid = state.cars.map((c) => c.totalProgress);
    const out = state.lightsOutAt!;
    expect(out).toBeGreaterThan(5.2);
    expect(out).toBeLessThan(8.01);
    while (state.elapsedTime + 0.05 < out) stepRaceSimulation(state, 0.05, rng);
    expect(state.cars.map((c) => c.totalProgress)).toEqual(grid);
    expect(state.cars.every((c) => c.speedKmh === 0 && c.totalTime === 0)).toBe(true);
    for (let i = 0; i < 80; i++) stepRaceSimulation(state, 0.05, rng); // 4 s after lights out
    state.cars.forEach((c, i) => expect(c.totalProgress).toBeGreaterThan(grid[i]));
    expect(state.cars.every((c) => c.speedKmh > 0)).toBe(true);
  });
});
