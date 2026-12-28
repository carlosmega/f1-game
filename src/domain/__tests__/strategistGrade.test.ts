import { describe, expect, it } from 'vitest';
import { createInitialRaceState } from '../race/raceSimulator';
import {
  buildScenarios,
  comparePositions,
  engineerPlan,
  isValidPlan,
  samePlan,
  type DebriefPlan,
  type PlannedStop,
  type ScenarioComparison,
} from '../strategy/debrief';
import { gradeStrategy, letterFor } from '../strategy/strategistGrade';
import type { RaceState, TyreCompound } from '../types';

/** A finished race in which the first player car made these stops. */
function finished(stops: PlannedStop[], start: TyreCompound = 'MEDIUM') {
  const state: RaceState = createInitialRaceState({
    circuitId: 'monza',
    playerTeamId: 'mclaren',
    seed: 5,
    forceWeather: 'DRY',
  });
  state.status = 'FINISHED';
  const car = state.cars.find((c) => c.isPlayer)!;
  car.stints = [
    { compound: start, fromLap: 1 },
    ...stops.map((s) => ({ compound: s.compound, fromLap: s.lap + 1 })),
  ];
  return { state, car };
}

const base = [8, 8, 9, 8, 8, 9, 8, 8];
/** Eight steady runs that finish `gain` places ahead of the player's strategy. */
const gains = (gain: number): ScenarioComparison => comparePositions(base, base.map((p) => p - gain));

function grade(engineerGain: number | null, otherGains: number[]) {
  const { state, car } = finished([{ lap: 5, compound: 'SOFT' }]);
  const actual = [{ lap: 5, compound: 'SOFT' as const }];
  const scenarios = [
    ...(engineerGain === null
      ? []
      : [{ id: 'eng', driverId: car.driverId, label: 'El plan del ingeniero', stops: [], engineer: true }]),
    ...otherGains.map((_, i) => ({ id: `s${i}`, driverId: car.driverId, label: `Parar ${i} vueltas antes`, stops: [] })),
  ];
  const plan: DebriefPlan = { driverId: car.driverId, checkpoint: state, actual, scenarios };
  const results = Object.fromEntries([
    ['eng', gains(engineerGain ?? 0)],
    ...otherGains.map((g, i) => [`s${i}`, gains(g)] as const),
  ]);
  return gradeStrategy(state, car, plan, results)!;
}

describe("the engineer's plan", () => {
  it('is legal, does not change from one look to the next, and is offered to compare with', () => {
    const { state, car } = finished([{ lap: 5, compound: 'HARD' }]);
    const plan = engineerPlan(state, car)!;
    expect(isValidPlan(state, car, plan)).toBe(true);
    expect(engineerPlan(state, car)).toEqual(plan);
    expect(buildScenarios(state, car)[0]).toMatchObject({ engineer: true, stops: plan });
  });

  it('is not offered as an alternative to a player who followed it', () => {
    const plan = engineerPlan(finished([]).state, finished([]).car)!;
    const { state, car } = finished(plan.map((s) => ({ ...s, lap: s.lap + 1 })));
    expect(buildScenarios(state, car).some((s) => s.engineer)).toBe(false);
  });

  it('does not exist on wet tyres or in a sprint', () => {
    const wet = finished([{ lap: 10, compound: 'INTER' }]);
    expect(engineerPlan(wet.state, wet.car)).toBeNull();
    const sprint = finished([]);
    sprint.state.raceFormat = 'SPRINT';
    expect(engineerPlan(sprint.state, sprint.car)).toBeNull();
  });

  it('two plans are the same within a couple of laps on the same tyres', () => {
    expect(samePlan([{ lap: 20, compound: 'HARD' }], [{ lap: 22, compound: 'HARD' }])).toBe(true);
    expect(samePlan([{ lap: 20, compound: 'HARD' }], [{ lap: 25, compound: 'HARD' }])).toBe(false);
    expect(samePlan([{ lap: 20, compound: 'HARD' }], [{ lap: 20, compound: 'SOFT' }])).toBe(false);
  });
});

describe("the strategist's mark", () => {
  it('beating the engineer is the way to the top mark', () => {
    const g = grade(-3, [-1, -2]);
    expect(g.letter).toBe('S');
    expect(g.overEngineer).toBe(3);
    expect(g.headline).toContain('+3 puestos');
  });

  it('matching the engineer with nothing better around is an A', () => {
    const g = grade(0, [0, -2]);
    expect(g.letter).toBe('A');
    expect(g.headline).toBe('Empataste con el plan del ingeniero');
    expect(g.bestCall).toContain('te habría costado unos 2 puestos');
  });

  it('never gets better the more places are thrown away', () => {
    const scores = [0, 1, 2, 4, 7].map((lost) => grade(lost, [0]).score);
    expect([...scores].sort((a, b) => b - a)).toEqual(scores);
    expect(grade(7, [0]).letter).toBe('D');
  });

  it('charges the same mistake once', () => {
    expect(grade(4, [4]).score).toBe(grade(4, [0]).score);
    expect(grade(4, [7]).score).toBeLessThan(grade(4, [4]).score);
  });

  it('adds up: every point is on a line', () => {
    for (const g of [grade(-3, [-1]), grade(2, [4]), grade(null, [0]), grade(null, [3])]) {
      expect(70 + g.lines.reduce((n, l) => n + l.points, 0)).toBe(g.score);
      expect(letterFor(g.score)).toBe(g.letter);
    }
    expect(grade(null, [3]).headline).toBe('Dejaste 3 puestos en la mesa');
  });

  it('a disqualification is the lowest mark, and a retirement has none', () => {
    const { state, car } = finished([]);
    const plan: DebriefPlan = { driverId: car.driverId, checkpoint: state, actual: [], scenarios: [] };
    car.disqualified = true;
    expect(gradeStrategy(state, car, plan, {})).toMatchObject({ letter: 'D', score: 0 });
    car.dnf = true;
    expect(gradeStrategy(state, car, plan, {})).toBeNull();
  });
});
