import { describe, expect, it } from 'vitest';
import { applyDriverCommand, createInitialRaceState, stepRaceSimulation, type CreateRaceOptions } from '../race/raceSimulator';
import { formGrid, suggestedStart } from '../quali/grid';
import {
  beginQualifying,
  cannotLeave,
  currentSegment,
  orderQuali,
  setPaceSec,
  simulateSegment,
  stepQualifying,
} from '../quali/qualifying';
import { allocateTyreSets, bestSetOf, isNewSet } from '../quali/tyreSets';
import { SeededRNG } from '../rng';
import type { CarState, RaceState } from '../types';

const OPTIONS: CreateRaceOptions = {
  circuitId: 'monza',
  playerTeamId: 'mclaren',
  seed: 21,
  forceWeather: 'DRY',
  difficulty: 'REALISTIC',
};

function session(options: Partial<CreateRaceOptions> = {}): RaceState {
  const state = createInitialRaceState({ ...OPTIONS, ...options });
  beginQualifying(state);
  return state;
}

function playAll(state: RaceState): RaceState {
  for (let i = 0; i < 4 && state.quali!.phase !== 'DONE'; i++) simulateSegment(state);
  return state;
}

function run(state: RaceState, until: () => boolean, dt = 0.2, maxSec = 2000): void {
  for (let t = 0; t < maxSec && !until(); t += dt) stepQualifying(state, dt);
}

const mine = (state: RaceState): CarState => state.cars.find((c) => c.isPlayer)!;
const order = (state: RaceState) => state.cars.map((c) => c.driverId).join();

describe('qualifying session', () => {
  it('knocks out five cars in Q1 and Q2 and ranks everybody', () => {
    const state = session();
    simulateSegment(state);
    expect(state.quali!.phase).toBe('BREAK');
    expect(state.cars.filter((c) => c.quali!.knockedOut === 'Q1')).toHaveLength(5);
    expect(state.cars.slice(15).every((c) => c.quali!.knockedOut === 'Q1')).toBe(true);
    playAll(state);
    expect(state.quali!.phase).toBe('DONE');
    expect(state.cars.filter((c) => c.quali!.knockedOut === 'Q2')).toHaveLength(5);
    expect(state.cars.map((c) => c.position)).toEqual(state.cars.map((_, i) => i + 1));
    const top = state.cars.slice(0, 10).map((c) => c.quali!.best.Q3 ?? Infinity);
    expect(top).toEqual([...top].sort((a, b) => a - b));
  });

  it('runs a single segment in a sprint, with a smaller rack', () => {
    const state = session({ raceFormat: 'SPRINT' });
    expect(state.quali!.segments).toEqual(['SQ']);
    expect(mine(state).tyreSets).toHaveLength(allocateTyreSets('SPRINT').length);
    simulateSegment(state);
    expect(state.quali!.phase).toBe('DONE');
  });

  it('repeats exactly with the same seed and changes with another', () => {
    expect(order(playAll(session()))).toBe(order(playAll(session())));
    expect(order(playAll(session()))).not.toBe(order(playAll(session({ seed: 22 }))));
  });

  it('times a clear lap the same at any simulation speed', () => {
    const lap = (dt: number) => {
      const state = session();
      orderQuali(state, { kind: 'OPEN' });
      const car = mine(state);
      expect(orderQuali(state, { kind: 'SEND', driverId: car.driverId, setId: bestSetOf(car, 'SOFT')!.id, compound: 'SOFT', push: 'SAFE', laps: 1 })).toBe(true);
      run(state, () => car.quali!.last !== undefined, dt);
      expect(car.quali!.trafficSec).toBeLessThan(0.02);
      return car.quali!.last!.sec;
    };
    expect(Math.abs(lap(0.05) - lap(0.4))).toBeLessThan(0.02);
  });

  it('lets the player drive out, abort and come back', () => {
    const state = session();
    const car = mine(state);
    expect(cannotLeave(state, car)).toBe('CLOSED');
    orderQuali(state, { kind: 'OPEN' });
    run(state, () => state.quali!.runSec > 60);
    // Nobody leaves without an order.
    expect(car.inGarage).toBe(true);
    const set = bestSetOf(car, 'MEDIUM')!;
    orderQuali(state, { kind: 'SEND', driverId: car.driverId, setId: set.id, compound: 'MEDIUM', push: 'PUSH', laps: 1 });
    expect(car.inGarage).toBeFalsy();
    expect(car.compound).toBe('MEDIUM');
    expect(cannotLeave(state, car)).toBe('CLOSED');
    run(state, () => car.quali!.phase === 'FLY');
    orderQuali(state, { kind: 'BOX', driverId: car.driverId });
    run(state, () => Boolean(car.inGarage));
    expect(car.quali!.best[currentSegment(state.quali!)]).toBeUndefined();
    expect(car.tyreSets!.find((s) => s.id === set.id)!.wear).toBeGreaterThan(0);
  });

  it.each([
    ['monza', 'GP', 'DRY'],
    ['spa', 'SPRINT', 'DRY'],
    ['silverstone', 'GP', 'WET'],
  ] as const)('continues a session saved halfway (%s, %s, %s)', (circuitId, raceFormat, forceWeather) => {
    const state = session({ circuitId, raceFormat, forceWeather });
    orderQuali(state, { kind: 'OPEN' });
    run(state, () => state.quali!.runSec > 180);
    const loaded: RaceState = JSON.parse(JSON.stringify(state));
    expect(order(playAll(loaded))).toBe(order(playAll(state)));
    formGrid(loaded);
    expect(loaded.status).toBe('PRE_RACE');
  });

  it('refuses orders for rivals', () => {
    const state = session();
    orderQuali(state, { kind: 'OPEN' });
    const rival = state.cars.find((c) => !c.isPlayer)!;
    expect(orderQuali(state, { kind: 'SEND', driverId: rival.driverId, compound: 'SOFT', push: 'PUSH', laps: 1 })).toBe(false);
  });

  it('makes softer and fresher sets faster', () => {
    expect(setPaceSec('SOFT', 0)).toBeLessThan(setPaceSec('MEDIUM', 0));
    expect(setPaceSec('MEDIUM', 0)).toBeLessThan(setPaceSec('HARD', 0));
    expect(setPaceSec('SOFT', 0)).toBeLessThan(setPaceSec('SOFT', 20));
  });
});

describe('from qualifying to the race', () => {
  it('forms the grid in the order earned, on the chosen worn set', () => {
    const state = playAll(session());
    const earned = order(state);
    const car = mine(state);
    const worn = car.tyreSets!.find((s) => s.compound === 'SOFT' && !isNewSet(s))!;
    formGrid(state, { [car.driverId]: worn.id });
    expect(state.status).toBe('PRE_RACE');
    expect(state.quali).toBeUndefined();
    expect(state.qualified).toBe(true);
    expect(order(state)).toBe(earned);
    expect(state.cars.every((c, i) => c.gridPosition === i + 1 && !c.quali && !c.inGarage && !c.dnf)).toBe(true);
    expect(car.compound).toBe('SOFT');
    expect(car.tyreWear).toBeCloseTo(worn.wear);
  });

  it('does not form a grid before the session is over', () => {
    const state = session();
    formGrid(state);
    expect(state.status).toBe('RACING');
    expect(state.quali).toBeDefined();
  });

  it('fits the least worn set left at a stop', () => {
    const state = playAll(session());
    const car = mine(state);
    formGrid(state, { [car.driverId]: suggestedStart(state, car)!.id });
    state.status = 'RACING';
    const rng = new SeededRNG(5);
    const next = car.compound === 'SOFT' ? 'MEDIUM' : 'SOFT';
    const left = bestSetOf(car, next)!;
    applyDriverCommand(state, car.driverId, { nextCompound: next, pitRequested: true });
    for (let i = 0; i < 3000 && car.compound !== next; i++) stepRaceSimulation(state, 0.1, rng);
    expect(car.compound).toBe(next);
    expect(car.tyreSetId).toBe(left.id);
    expect(car.tyreWear).toBeGreaterThanOrEqual(left.wear - 0.01);
    expect(car.tyreWear).toBeLessThan(left.wear + 1);
  });

  it('leaves races without qualifying untouched', () => {
    const state = createInitialRaceState(OPTIONS);
    expect(state.cars.every((c) => c.tyreSets === undefined && c.quali === undefined)).toBe(true);
    expect(state.qualified).toBeFalsy();
  });
});
