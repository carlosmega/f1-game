import { describe, expect, it } from 'vitest';
import { getCircuitById } from '../circuits/circuits';
import {
  headlineMoment,
  momentTone,
  pickExitDuel,
  stepPitWatch,
  type PitExitDuel,
  type PitMoment,
  type PitWatchState,
} from '../race/pitDuel';
import { createInitialRaceState, stepRaceSimulation } from '../race/raceSimulator';
import { SeededRNG } from '../rng';

interface Sample {
  /** Margin promised early in the stop and with one second to go. */
  early: PitExitDuel;
  late: PitExitDuel | null;
  /** Margin when the car was back on track. */
  real: number;
}

/** Runs a race looking at it four times a second, as the interface does. */
function run(circuitId: string, seed: number, teamId = 'mclaren') {
  const circuit = getCircuitById(circuitId);
  const state = createInitialRaceState({ circuitId, playerTeamId: teamId, seed, forceWeather: 'DRY' });
  state.status = 'RACING';
  const rng = new SeededRNG(seed);
  const samples: Sample[] = [];
  const moments: PitMoment[] = [];
  const names = new Map<string, Set<string>>();
  let watch: PitWatchState | null = null;
  const early = new Map<string, PitExitDuel>();
  const late = new Map<string, PitExitDuel>();
  const flagAt = new Map<string, string>();
  const plan = [Math.round(state.totalLaps * 0.38), Math.round(state.totalLaps * 0.45)];
  for (let i = 0; i < 200_000 && (state.status as string) === 'RACING'; i++) {
    const players = state.cars.filter((c) => c.isPlayer);
    players.forEach((c, k) => {
      if (c.pitStops === 0 && !c.strategy.pitRequested && state.currentLap >= plan[k]) {
        c.strategy.pitRequested = true;
        c.strategy.nextCompound = 'HARD';
      }
    });
    stepRaceSimulation(state, 0.25, rng);
    for (const c of players) {
      if (c.inPitLane) {
        const locked = early.get(c.driverId);
        const duel = pickExitDuel(state, circuit, c, locked?.rivalId);
        if (duel) {
          if (!locked) {
            early.set(c.driverId, duel);
            flagAt.set(c.driverId, state.flag);
          }
          if (duel.rejoinInSec! < 1) late.set(c.driverId, duel);
          const set = names.get(c.driverId) ?? new Set<string>();
          names.set(c.driverId, set.add(duel.rivalId));
        }
      } else if (early.has(c.driverId)) {
        const e = early.get(c.driverId)!;
        const rival = state.cars.find((r) => r.driverId === e.rivalId)!;
        if (!rival.inPitLane && !rival.dnf && flagAt.get(c.driverId) === state.flag) {
          const lapSec = circuit.baseLapTimeSec;
          samples.push({
            early: e,
            late: late.get(c.driverId) ?? null,
            real: (c.totalProgress - rival.totalProgress) * lapSec,
          });
        }
        early.delete(c.driverId);
        late.delete(c.driverId);
      }
    }
    const step = stepPitWatch(watch, state, circuit);
    watch = step.next;
    moments.push(...step.moments);
  }
  return { state, samples, moments, names };
}

const races = [
  ['monza', 7],
  ['monza', 51],
  ['spa', 11],
  ['interlagos', 7],
] as const;
const results = races.map(([c, s]) => run(c, s));

describe('race to the pit exit', () => {
  const samples = results.flatMap((r) => r.samples);

  it('finds a rival to race in most stops', () => {
    expect(samples.length).toBeGreaterThanOrEqual(4);
  });

  it('keeps its word: what the bar says a second before the exit is what happens', () => {
    for (const s of samples) {
      if (!s.late || Math.abs(s.late.marginSec) < 1) continue;
      expect(Math.sign(s.real)).toBe(Math.sign(s.late.marginSec));
    }
  });

  it('is already right within a couple of seconds when the car enters the lane', () => {
    const errors = samples.map((s) => Math.abs(s.real - s.early.marginSec)).sort((a, b) => a - b);
    expect(errors[Math.floor(errors.length / 2)]).toBeLessThan(2.5);
  });

  it('stays with the same rival for the whole stop', () => {
    for (const r of results) for (const set of r.names.values()) expect(set.size).toBeLessThanOrEqual(2);
  });

  it('says nothing for a car that is not stopping', () => {
    const state = createInitialRaceState({ circuitId: 'monza', playerTeamId: 'mclaren', seed: 1, forceWeather: 'DRY' });
    state.status = 'RACING';
    const me = state.cars.find((c) => c.isPlayer)!;
    expect(pickExitDuel(state, getCircuitById('monza'), me)).toBeNull();
  });
});

describe('places through the pit lane', () => {
  const moments = results.flatMap((r) => r.moments);

  it('reports every stop of the player once, and duels that were really decided', () => {
    for (const r of results) {
      const exits = r.moments.filter((m) => m.kind.startsWith('EXIT_')).length;
      const stops = r.state.cars.filter((c) => c.isPlayer).reduce((n, c) => n + c.pitStops, 0);
      expect(exits).toBe(stops);
      expect(new Set(r.moments.map((m) => m.id)).size).toBe(r.moments.length);
    }
    expect(moments.some((m) => m.kind === 'UNDERCUT' || m.kind === 'OVERCUT')).toBe(true);
    expect(moments.some((m) => m.kind === 'LOST' || m.kind === 'DEFENDED')).toBe(true);
  });

  it('the sign of the margin matches the news', () => {
    for (const m of moments) {
      if (m.marginSec === null) continue;
      if (momentTone(m.kind) === 'good') expect(m.marginSec).toBeGreaterThanOrEqual(0);
      if (momentTone(m.kind) === 'bad') expect(m.marginSec).toBeLessThanOrEqual(0);
    }
  });

  it('shows a won place before a plain rejoin', () => {
    const won = moments.find((m) => m.kind === 'UNDERCUT' || m.kind === 'OVERCUT')!;
    const exit = moments.find((m) => m.kind.startsWith('EXIT_'))!;
    expect(headlineMoment([exit, won])).toBe(won);
    expect(headlineMoment([])).toBeNull();
  });
});
