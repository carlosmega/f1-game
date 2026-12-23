import { describe, expect, it } from 'vitest';
import { CIRCUITS, getCircuitById } from '../circuits/circuits';
import { createInitialRaceState, stepRaceSimulation } from '../race/raceSimulator';
import { getSimTrack2D } from '../race/simTrack2D';
import { getSpeedProfile, progressAtTime, speedFactorAt, timeGapSec, timeProgress } from '../race/speedProfile';
import { SeededRNG } from '../rng';
import { bestSlickFor, planDryStops, stintCostSec } from '../strategy/stintModel';
import { describeBattle, listBattles, pickBattle } from '../../shared/battle/battleDirector';
import { toRaceFrame } from '../../sim/protocol';

describe('speed profile', () => {
  it.each(CIRCUITS.map((c) => [c.id, c] as const))('%s: F1 speeds and usable passing zones', (_id, circuit) => {
    const profile = getSpeedProfile(circuit);
    const avgKmh = (circuit.lengthKm / circuit.baseLapTimeSec) * 3600;
    const speeds = Array.from({ length: 400 }, (_, i) => speedFactorAt(profile, i / 400) * avgKmh);
    expect(Math.max(...speeds)).toBeGreaterThan(290);
    expect(Math.max(...speeds)).toBeLessThan(350);
    expect(Math.min(...speeds)).toBeGreaterThan(40);
    expect(Math.min(...speeds)).toBeLessThan(150);
    expect(profile.zones.length).toBeGreaterThanOrEqual(2);
  });

  it('time and distance convert back and forth', () => {
    const circuit = getCircuitById('monza');
    const profile = getSpeedProfile(circuit);
    for (const p of [0.01, 0.37, 0.9, 3.42]) expect(progressAtTime(profile, timeProgress(profile, p))).toBeCloseTo(p, 6);
    expect(timeGapSec(circuit, 2.5, 1.5)).toBeCloseTo(circuit.baseLapTimeSec, 3);
  });
});

describe('tyre balance', () => {
  it('each slick is the best choice for some stint length', () => {
    const circuit = getCircuitById('silverstone');
    const best = new Set(Array.from({ length: 34 }, (_, i) => bestSlickFor(circuit, i + 4)));
    expect([...best].sort()).toEqual(['HARD', 'MEDIUM', 'SOFT']);
  });

  it('a longer stint always costs more per lap', () => {
    const circuit = getCircuitById('monza');
    for (const compound of ['SOFT', 'MEDIUM', 'HARD'] as const)
      expect(stintCostSec(circuit, compound, 24) / 24).toBeGreaterThan(stintCostSec(circuit, compound, 10) / 10);
  });

  it('stop plans always use two compounds', () => {
    const rng = new SeededRNG(4);
    for (const circuit of CIRCUITS)
      for (const start of ['SOFT', 'MEDIUM', 'HARD'] as const) {
        const plan = planDryStops(circuit, start, 30, rng);
        expect(plan.laps.length).toBe(plan.compounds.length);
        expect(plan.compounds.some((c) => c !== start)).toBe(true);
      }
  });
});

function race(circuitId: string, seed: number, dt: number) {
  const circuit = getCircuitById(circuitId);
  const worldLen = getSimTrack2D(circuit).worldLenM;
  const state = createInitialRaceState({
    circuitId,
    playerTeamId: 'haas',
    seed,
    forceWeather: 'DRY',
    difficulty: 'REALISTIC',
  });
  state.status = 'RACING';
  const rng = new SeededRNG(seed);
  let passes = 0;
  let pairs = 0;
  let overlaps = 0;
  const longest = { sec: 0 };
  const perZone = new Map<string, number>();
  const lastDuel = new Map<string, unknown>();
  let order = new Map<string, number>();
  let shot: ReturnType<typeof pickBattle> = null;
  const phases = new Set<string>();
  for (let i = 0; i < 200000 && (state.status as string) === 'RACING'; i++) {
    stepRaceSimulation(state, dt, rng);
    const racing = state.cars.filter((c) => !c.dnf && !c.finished && !c.inPitLane && !c.incident);
    for (let a = 0; a < racing.length; a++)
      for (let b = a + 1; b < racing.length; b++) {
        const A = racing[a];
        const B = racing[b];
        const pa = order.get(A.driverId);
        const pb = order.get(B.driverId);
        if (pa !== undefined && pb !== undefined && pa < pb !== A.totalProgress > B.totalProgress) passes++;
        let gap = A.lapProgress - B.lapProgress;
        gap = (gap - Math.round(gap)) * worldLen;
        if (Math.abs(gap) < 4.18) {
          pairs++;
          if (Math.abs((A.simLane ?? 0) - (B.simLane ?? 0)) < 1.2) overlaps++;
        }
      }
    order = new Map(
      racing.sort((x, y) => y.totalProgress - x.totalProgress).map((c, idx) => [c.driverId, idx])
    );
    for (const car of state.cars) {
      if (car.duel && lastDuel.get(car.driverId) !== car.duel) {
        const key = `${car.driverId}|${car.duelKey}`;
        if (car.duel.zone >= 0) perZone.set(key, (perZone.get(key) ?? 0) + 1);
      }
      if (car.duel) longest.sec = Math.max(longest.sec, car.duel.sec);
      lastDuel.set(car.driverId, car.duel);
    }
    if (i % Math.max(1, Math.round(0.25 / dt)) === 0) {
      shot = pickBattle(toRaceFrame(state), circuit.lengthKm, 'FIELD', shot, state.elapsedTime * 1000);
      if (shot) phases.add(shot.phase);
    }
  }
  return { state, passes, pairs, overlaps, longest: longest.sec, perZone, phases };
}

describe('wheel-to-wheel battles', () => {
  it.each([
    ['monza', 0.25],
    ['monza', 0.05],
    ['monaco', 0.25],
  ] as const)('%s at dt %s: a believable amount of clean passing', (id, dt) => {
    const r = race(id, 51, dt);
    expect(r.state.status).toBe('FINISHED');
    expect(r.passes).toBeGreaterThan(id === 'monaco' ? 2 : 15);
    // Changes of order, tick by tick: a lunge that goes in too deep counts twice, there and back.
    expect(r.passes).toBeLessThan(id === 'monaco' ? 45 : 110);
    expect(r.overlaps).toBeLessThanOrEqual(Math.max(3, r.pairs * 0.02));
    // One decision per car, zone and lap, and no move drags on.
    expect(Math.max(...r.perZone.values())).toBe(1);
    expect(r.longest).toBeLessThan(17);
    // The TV director shows the chase, the move and how it ended.
    for (const phase of ['CHASE', 'TOW', 'SIDE', 'PASSED', 'HELD']) expect(r.phases).toContain(phase);
    expect(r.state.cars.every((c) => !c.duel)).toBe(true);
  }, 60000);
});

describe('TV director', () => {
  const base = () => {
    const state = createInitialRaceState({ circuitId: 'monza', playerTeamId: 'haas', seed: 3, forceWeather: 'DRY' });
    state.status = 'RACING';
    state.elapsedTime = 300;
    state.cars.forEach((c, i) => {
      c.totalProgress = 3 - i * 0.03;
      c.interval = i ? 2.4 : 0;
      c.position = i + 1;
    });
    return state;
  };

  it('shows nothing without a fight, or under yellow', () => {
    const state = base();
    expect(pickBattle(state, 5.8, 'FIELD', null, 0)).toBeNull();
    state.cars[4].interval = 0.5;
    expect(listBattles(state, 5.8, 0)).toHaveLength(1);
    state.flag = 'YELLOW';
    expect(listBattles(state, 5.8, 0)).toHaveLength(0);
  });

  it('stays on a driver when asked and says who came out ahead', () => {
    const state = base();
    const [, a, b, c, d] = state.cars;
    b.interval = 0.4;
    d.interval = 0.4;
    d.totalProgress = c.totalProgress - 0.001;
    d.duel = { targetId: c.driverId, zone: 0, style: 'DIVEBOMB', win: true, covers: false, side: 1, sec: 1, startGapM: 20, startAtM: -300 };
    expect(pickBattle(state, 5.8, b.driverId, null, 0)?.defenderId).toBe(a.driverId);
    const live = pickBattle(state, 5.8, 'FIELD', null, 0)!;
    expect(live).toMatchObject({ attackerId: d.driverId, defenderId: c.driverId, phase: 'SIDE' });
    d.duel = undefined;
    d.interval = 2.4;
    [c.position, d.position] = [d.position, c.position];
    const done = pickBattle(state, 5.8, 'FIELD', live, 1000)!;
    expect(done.phase).toBe('PASSED');
    expect(describeBattle(done, 'AAA', 'BBB')).toBe('¡AAA pasa a BBB!');
    // The result stays up for a moment, then the director moves on.
    expect(pickBattle(state, 5.8, 'FIELD', done, 2000)).toBe(done);
    expect(pickBattle(state, 5.8, 'FIELD', done, 9000)?.attackerId).toBe(b.driverId);
  });
});
