import { describe, expect, it } from 'vitest';
import {
  emptyObjectives,
  objectiveProgress,
  REWARD_M,
  stepObjectives,
  STREAK_BONUS_M,
  STREAK_FROM,
  type ObjectiveEvent,
  type ObjectiveKind,
  type ObjectivesState,
  type RaceObjective,
} from '../race/objectives';
import { createInitialRaceState, stepRaceSimulation } from '../race/raceSimulator';
import { SeededRNG } from '../rng';
import { applyRaceResultToSeason, createDefaultSeason } from '../season/season';
import type { CarState, RaceState } from '../types';

const LAP = 10;
/** Everyone spread out a lap into the race, except `me` with a rival `gap` laps ahead or behind. */
function scene(gapLaps: number) {
  const state = createInitialRaceState({ circuitId: 'monza', playerTeamId: 'mclaren', seed: 3, forceWeather: 'DRY' });
  state.status = 'RACING';
  state.currentLap = LAP;
  state.elapsedTime = 800;
  const me = state.cars.find((c) => c.isPlayer)!;
  const rival = state.cars.find((c) => !c.isPlayer)!;
  place(me, LAP - 0.5);
  place(rival, LAP - 0.5 + gapLaps);
  return { state, me, rival };
}

function place(car: CarState, total: number) {
  car.totalProgress = total;
  car.lapProgress = total % 1;
  car.lap = Math.floor(total) + 1;
}

const goal = (state: RaceState, kind: ObjectiveKind, extra: Partial<RaceObjective> = {}): ObjectivesState => {
  const me = state.cars.find((c) => c.isPlayer)!;
  const rival = state.cars.find((c) => !c.isPlayer)!;
  const active: RaceObjective = {
    id: 'x',
    kind,
    driverId: me.driverId,
    code: me.code,
    rivalId: rival.driverId,
    rivalCode: rival.code,
    untilLap: LAP + 2,
    from: 3,
    fromProgress: me.totalProgress,
    rewardM: REWARD_M[kind],
    ...extra,
  };
  return { ...emptyObjectives(state.raceId), atSec: state.elapsedTime, active };
};

describe("the engineer's goals", () => {
  it('catching and passing are met on the road', () => {
    const { state, me, rival } = scene(0.03);
    expect(stepObjectives(goal(state, 'CATCH'), state).event).toBeNull();
    expect(stepObjectives(goal(state, 'PASS'), state).event).toBeNull();
    place(rival, me.totalProgress + 0.005);
    expect(stepObjectives(goal(state, 'CATCH'), state).event?.type).toBe('DONE');
    expect(stepObjectives(goal(state, 'PASS'), state).event).toBeNull();
    place(rival, me.totalProgress - 0.01);
    expect(stepObjectives(goal(state, 'PASS'), state).event?.type).toBe('DONE');
  });

  it('holding on is met by lasting, and lost if the rival gets by', () => {
    const { state, me, rival } = scene(-0.01);
    expect(stepObjectives(goal(state, 'HOLD'), state).event).toBeNull();
    place(me, LAP + 2.1);
    place(rival, LAP + 2.09);
    expect(stepObjectives(goal(state, 'HOLD'), state).event?.type).toBe('DONE');
    place(rival, LAP + 2.15);
    expect(stepObjectives(goal(state, 'HOLD'), state).event?.type).toBe('FAILED');
  });

  it('the tyres have to last to the end of the lap given', () => {
    const { state, me } = scene(0.03);
    me.tyreWear = 40;
    expect(stepObjectives(goal(state, 'TYRES', { goal: 55 }), state).event).toBeNull();
    expect(stepObjectives(goal(state, 'TYRES', { goal: 65 }), state).event?.type).toBe('FAILED');
    place(me, LAP + 2.01);
    expect(stepObjectives(goal(state, 'TYRES', { goal: 55 }), state).event?.type).toBe('DONE');
  });

  it('a stop or a neutralization cancels a duel without breaking the run', () => {
    for (const change of [
      (_s: RaceState, _: CarState, rival: CarState) => void (rival.inPitLane = true),
      (_s: RaceState, me: CarState) => void (me.inPitLane = true),
      (s: RaceState) => void (s.flag = 'SC'),
    ]) {
      const { state, me, rival } = scene(0.03);
      change(state, me, rival);
      const { next, event } = stepObjectives({ ...goal(state, 'CATCH'), streak: 2 }, state);
      expect(event).toMatchObject({ type: 'VOID', earnedM: 0 });
      expect(next).toMatchObject({ active: null, streak: 2, failed: 0, done: 0 });
    }
  });

  it('a run of them pays more, and missing one ends it', () => {
    const { state } = scene(0.005);
    const won = stepObjectives({ ...goal(state, 'CATCH'), streak: STREAK_FROM - 1 }, state);
    expect(won.event!.earnedM).toBeCloseTo(REWARD_M.CATCH + STREAK_BONUS_M);
    expect(won.next).toMatchObject({ streak: STREAK_FROM, bestStreak: STREAK_FROM, done: 1 });
    const lost = stepObjectives({ ...goal(state, 'TYRES', { goal: 200 }), streak: 4, bestStreak: 4 }, state);
    expect(lost.next).toMatchObject({ streak: 0, bestStreak: 4, failed: 1, earnedM: 0 });
  });

  it('starts again when an earlier point of the race is loaded, so nothing is paid twice', () => {
    const { state } = scene(0.03);
    const before = { ...goal(state, 'CATCH'), earnedM: 0.8, done: 4 };
    state.elapsedTime -= 300;
    expect(stepObjectives(before, state).next).toMatchObject({ earnedM: 0, done: 0 });
  });

  it('says how it is going between 0 and 1', () => {
    const { state, me, rival } = scene(0.03);
    const catching = goal(state, 'CATCH').active!;
    const far = objectiveProgress(state, catching).ratio;
    place(rival, me.totalProgress + 0.018);
    expect(objectiveProgress(state, catching).ratio).toBeGreaterThan(far);
    expect(objectiveProgress(state, catching).lapsLeft).toBe(3);
  });

  it('what they earn goes to the budget', () => {
    const { state } = scene(0.03);
    const season = createDefaultSeason('mclaren');
    const plain = applyRaceResultToSeason(season, state).engineering!.budgetM;
    expect(applyRaceResultToSeason(season, state, 0.9).engineering!.budgetM).toBeCloseTo(plain + 0.9);
  });
});

describe('goals over whole races', () => {
  const play = (circuitId: string, seed: number, exhibition = false) => {
    const state = createInitialRaceState({ circuitId, playerTeamId: 'williams', seed, forceWeather: 'DRY' });
    state.status = 'RACING';
    if (exhibition) state.exhibition = true;
    const rng = new SeededRNG(seed);
    const events: ObjectiveEvent[] = [];
    let goals: ObjectivesState | null = null;
    for (let i = 0; i < 200_000 && (state.status as string) === 'RACING'; i++) {
      stepRaceSimulation(state, 0.25, rng);
      if (i % 2) continue;
      const step = stepObjectives(goals, state);
      goals = step.next;
      if (step.event) events.push(step.event);
    }
    return { state, events, goals: goals! };
  };

  it('come one at a time, varied, with the sums adding up and none left hanging', () => {
    const { state, events, goals } = play('monza', 21);
    expect(events.length % 2).toBe(0);
    events.forEach((e, i) => expect(e.type === 'NEW').toBe(i % 2 === 0));
    const given = events.filter((e) => e.type === 'NEW').map((e) => e.objective);
    expect(given.length).toBeGreaterThanOrEqual(4);
    expect(given.length).toBeLessThanOrEqual(14);
    expect(new Set(given.map((o) => o.kind)).size).toBeGreaterThanOrEqual(3);
    for (const o of given) expect(o.untilLap).toBeLessThanOrEqual(state.totalLaps);
    expect(goals.active).toBeNull();
    expect(goals.earnedM).toBeCloseTo(events.reduce((n, e) => n + e.earnedM, 0));
  });

  it('a race replayed from the debrief pays nothing', () => {
    expect(play('spa', 4, true).goals.earnedM).toBe(0);
  });
});
