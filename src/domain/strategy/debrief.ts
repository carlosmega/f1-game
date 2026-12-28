import { getCircuitById } from '../circuits/circuits';
import { COMPOUND_SPECS } from '../physics/physics';
import { applyDriverCommand, stepRaceSimulation } from '../race/raceSimulator';
import { needsSecondCompound } from '../race/tyreRule';
import { SeededRNG } from '../rng';
import type { CarState, DriverStrategyCommand, RaceState, TyreCompound } from '../types';
import { findDriver, findTeam } from '../roster/roster';
import { slickFor, wearFactorOf } from './rivalWall';
import { planDryStops } from './stintModel';

/**
 * Post-race debrief: what the player's stops gained or lost, and «what if» replays.
 *
 * A what-if re-runs the real simulator from a checkpoint taken during the race, with the same
 * weather, neutralizations and retirements, changing only the player's stops. Rivals react
 * again, so each scenario runs several times and is compared with re-runs of what the player
 * really did, never with the one-off real result.
 */

export interface PlannedStop {
  lap: number;
  compound: TyreCompound;
}

export interface DebriefScenario {
  id: string;
  driverId: string;
  label: string;
  stops: PlannedStop[];
  /** The plan on paper that the engineer would have followed. */
  engineer?: boolean;
}

export interface ScenarioComparison {
  /** Typical finishing position (median). */
  position: number;
  /** Average places gained against the player's real strategy (positive = better). */
  gain: number;
  /** Standard error of `gain`: how much of it could be chance. */
  error: number;
  /** Runs that finished ahead of / behind the paired run of the real strategy. */
  better: number;
  worse: number;
  runs: number;
}

export interface StopDuel {
  driverId: string;
  rivalCode: string;
  rivalColor: string;
  myLap: number;
  rivalLap: number;
  /** Seconds gained on the rival around the stops (negative = lost). */
  gainSec: number;
  /** Places changed hands around the stops. */
  swap: 'WON' | 'LOST' | null;
}

const FIRST_CHECKPOINT_LAP = 2;
const REPLAY_DT = 0.25;

// ---- Checkpoints -------------------------------------------------------------------------

/** Copy of the race cheap enough to take every lap (per-lap telemetry points are shared). */
export function captureCheckpoint(state: RaceState): RaceState {
  const { cars, roster, forecast, events: _e, pitProjections: _p, ...rest } = state;
  return {
    ...structuredClone(rest),
    roster,
    forecast,
    events: [],
    pitProjections: {},
    cars: cars.map(({ telemetry, ...car }) => ({
      ...structuredClone(car),
      telemetry: telemetry.slice(),
    })),
  };
}

/** Whether a new checkpoint is due (one per leader lap, once the start has settled). */
export function checkpointDue(state: RaceState, last: RaceState | undefined): boolean {
  return (
    state.status === 'RACING' &&
    state.currentLap >= FIRST_CHECKPOINT_LAP &&
    (!last || state.currentLap > last.currentLap)
  );
}

/** Latest checkpoint in which `driverId` can still stop on `lap`. */
export function checkpointBefore(
  checkpoints: readonly RaceState[],
  driverId: string,
  lap: number
): RaceState | null {
  let best: RaceState | null = null;
  for (const cp of checkpoints) {
    const car = cp.cars.find((c) => c.driverId === driverId);
    if (!car || car.dnf || car.inPitLane) continue;
    if (car.lap < lap || (car.lap === lap && car.lapProgress < 0.5)) best = cp;
  }
  return best;
}

// ---- What happened -----------------------------------------------------------------------

/** Stops a car made, from its tyre history. */
export function stopsOf(car: CarState): PlannedStop[] {
  return (car.stints ?? []).slice(1).map((s) => ({ lap: s.fromLap - 1, compound: s.compound }));
}

/** Time won or lost against the rivals that were close when either car stopped. */
export function findStopDuels(state: RaceState, car: CarState, max = 4): StopDuel[] {
  const gapAt = (c: CarState, lap: number) => c.telemetry.find((t) => t.lap === lap)?.gapToLeader;
  const best = new Map<string, StopDuel>();
  for (const mine of stopsOf(car)) {
    for (const rival of state.cars) {
      if (rival.teamId === car.teamId || rival.dnf) continue;
      for (const theirs of stopsOf(rival)) {
        if (Math.abs(theirs.lap - mine.lap) > 8) continue;
        const from = Math.min(mine.lap, theirs.lap) - 1;
        const to = Math.max(mine.lap, theirs.lap) + 1;
        // One stop each inside the window, or the extra stop would pass for a lost duel.
        const inside = (c: CarState) => stopsOf(c).filter((x) => x.lap > from && x.lap <= to).length;
        if (inside(car) !== 1 || inside(rival) !== 1) continue;
        const [m0, r0, m1, r1] = [gapAt(car, from), gapAt(rival, from), gapAt(car, to), gapAt(rival, to)];
        if (m0 === undefined || r0 === undefined || m1 === undefined || r1 === undefined) continue;
        const before = r0 - m0; // > 0: I was ahead
        const after = r1 - m1;
        if (Math.abs(before) > 5) continue;
        const duel: StopDuel = {
          driverId: car.driverId,
          rivalCode: rival.code,
          rivalColor: rival.teamColor,
          myLap: mine.lap,
          rivalLap: theirs.lap,
          gainSec: Number((after - before).toFixed(1)),
          swap: before < 0 && after > 0 ? 'WON' : before > 0 && after < 0 ? 'LOST' : null,
        };
        const prev = best.get(rival.driverId);
        if (!prev || Math.abs(duel.gainSec) > Math.abs(prev.gainSec)) best.set(rival.driverId, duel);
      }
    }
  }
  return [...best.values()]
    .sort((a, b) => Number(b.swap !== null) - Number(a.swap !== null) || Math.abs(b.gainSec) - Math.abs(a.gainSec))
    .slice(0, max);
}

// ---- What if -----------------------------------------------------------------------------

/** True if the car may race with these stops (spacing, race limits and the two-compound rule). */
export function isValidPlan(state: RaceState, car: CarState, stops: readonly PlannedStop[]): boolean {
  const laps = stops.map((s) => s.lap);
  if (laps.some((l) => l < FIRST_CHECKPOINT_LAP || l >= state.totalLaps)) return false;
  if (laps.some((l, i) => i > 0 && l - laps[i - 1] < 2)) return false;
  if (state.raceFormat === 'SPRINT') return true;
  const used = [car.stints?.[0]?.compound ?? car.compound, ...stops.map((s) => s.compound)];
  return used.some((c) => COMPOUND_SPECS[c].isWet) || new Set(used).size >= 2;
}

const sameStops = (a: readonly PlannedStop[], b: readonly PlannedStop[]) =>
  a.length === b.length && a.every((s, i) => s.lap === b[i].lap && s.compound === b[i].compound);

const lapsText = (stops: readonly PlannedStop[]) =>
  stops.map((s) => `V${s.lap} ${COMPOUND_SPECS[s.compound].label.replace(/ \(.*/, '').toLowerCase()}`).join(' + ');

/** Two plans are the same call if every stop is on the same tyres within a couple of laps. */
export function samePlan(a: readonly PlannedStop[], b: readonly PlannedStop[], laps = 2): boolean {
  return a.length === b.length && a.every((s, i) => s.compound === b[i].compound && Math.abs(s.lap - b[i].lap) <= laps);
}

/**
 * What the engineer would have done: the quickest plan on paper for the tyres the car started
 * on. Null where a plan made on the grid means nothing: sprints and races on wet tyres.
 */
export function engineerPlan(state: RaceState, car: CarState): PlannedStop[] | null {
  const start = car.stints?.[0]?.compound;
  if (!start || state.raceFormat === 'SPRINT') return null;
  if ((car.stints ?? []).some((s) => COMPOUND_SPECS[s.compound].isWet)) return null;
  const wear = wearFactorOf(findTeam(state.roster, car.teamId), findDriver(state.roster, car.driverId));
  const circuit = getCircuitById(state.circuitId);
  // The walls disagree a little about each plan; the engineer goes by the numbers alone.
  const plan = planDryStops(circuit, start, state.totalLaps, { gaussian: () => 0 }, wear);
  return plan.laps.map((lap, i) => ({ lap, compound: plan.compounds[i] }));
}

/** The alternatives worth asking about after this race, most relevant first. */
export function buildScenarios(state: RaceState, car: CarState, max = 5): DebriefScenario[] {
  const actual = stopsOf(car);
  const circuit = getCircuitById(state.circuitId);
  const total = state.totalLaps;
  const wetRace = (car.stints ?? []).some((s) => COMPOUND_SPECS[s.compound].isWet);
  const list: DebriefScenario[] = [];
  const add = (label: string, stops: PlannedStop[], engineer?: boolean) => {
    const sorted = [...stops].sort((a, b) => a.lap - b.lap);
    if (list.length >= max || sameStops(sorted, actual) || !isValidPlan(state, car, sorted)) return;
    if (list.some((s) => sameStops(s.stops, sorted))) return;
    list.push({ id: lapsText(sorted), driverId: car.driverId, label, stops: sorted, engineer });
  };
  const moved = (i: number, lap: number, compound = actual[i].compound) =>
    actual.map((s, k) => (k === i ? { lap, compound } : s));
  const nearest = (lap: number) =>
    actual.reduce((b, s, i) => (Math.abs(s.lap - lap) < Math.abs(actual[b].lap - lap) ? i : b), 0);

  const engineer = engineerPlan(state, car);
  if (engineer && !samePlan(engineer, actual)) add('El plan del ingeniero', engineer, true);

  if (actual.length === 0) {
    const start = car.stints?.[0]?.compound ?? car.compound;
    for (const share of [0.35, 0.5, 0.65]) {
      const lap = Math.round(total * share);
      add(`Parar en la vuelta ${lap}`, [{ lap, compound: slickFor(state, car, circuit, total - lap, start) }]);
    }
    return list;
  }

  // The safety car the player let go by.
  for (const flag of state.chronicle?.flags ?? []) {
    if (actual.some((s) => s.lap >= flag.lap && s.lap < flag.lap + flag.laps)) continue;
    const i = nearest(flag.lap);
    add(`Parar con el ${flag.type === 'SC' ? 'Safety Car' : 'VSC'} (vuelta ${flag.lap})`, moved(i, flag.lap));
  }
  // The rival that stopped first.
  for (const duel of findStopDuels(state, car)) {
    if (duel.rivalLap < duel.myLap && duel.gainSec < 0) {
      const i = actual.findIndex((s) => s.lap === duel.myLap);
      add(`Responder a ${duel.rivalCode} en la vuelta siguiente`, moved(i, duel.rivalLap + 1));
      break;
    }
  }
  const shift = wetRace ? 2 : 4;
  const main = actual.length > 1 ? nearest(total / 2) : 0;
  add(`Parar ${shift} vueltas antes`, moved(main, actual[main].lap - shift));
  add(`Parar ${shift} vueltas después`, moved(main, actual[main].lap + shift));
  if (!wetRace) {
    const last = actual.length - 1;
    for (const compound of ['SOFT', 'MEDIUM', 'HARD'] as const) {
      if (compound !== actual[last].compound) {
        add(`Montar ${COMPOUND_SPECS[compound].label.replace(/ \(.*/, '').toLowerCase()} en la última parada`, moved(last, actual[last].lap, compound));
      }
    }
    if (actual.length === 1) {
      const [a, b] = [Math.round(total * 0.33), Math.round(total * 0.67)];
      add('Hacer dos paradas', [
        { lap: a, compound: actual[0].compound },
        { lap: b, compound: slickFor(state, car, circuit, total - b) },
      ]);
    } else {
      const lap = Math.round(total * 0.5);
      add('Hacer una sola parada', [{ lap, compound: slickFor(state, car, circuit, total - lap, car.stints?.[0]?.compound) }]);
    }
  }
  return list;
}

/**
 * Runs the rest of the race from `checkpoint` with the given stops and returns the finishing
 * position of `driverId`. `final` is the real, finished race: it supplies the neutralizations,
 * retirements and pace commands to replay, and the other player car's stops.
 */
export function replayPosition(
  checkpoint: RaceState,
  final: RaceState,
  driverId: string,
  stops: readonly PlannedStop[],
  seed: number
): number {
  const state = captureCheckpoint(checkpoint);
  state.seed = seed;
  const rng = new SeededRNG(seed);
  const leaderTotal = Math.max(...state.cars.map((c) => c.totalProgress));
  const chronicle = final.chronicle ?? { flags: [], retirements: [], commands: [], calls: [] };
  state.script = {
    flags: chronicle.flags.filter((f) => f.atProgress > leaderTotal).map((f) => ({ ...f })),
    // The analysed car is always replayed to the flag.
    retirements: chronicle.retirements.filter((r) => r.driverId !== driverId),
  };

  const mine = state.cars.filter((c) => c.isPlayer && !c.dnf);
  const plans = new Map<string, readonly PlannedStop[]>();
  const orders = new Map<string, Array<{ at: number; patch: Partial<DriverStrategyCommand> }>>();
  for (const car of mine) {
    const ended = final.cars.find((c) => c.driverId === car.driverId);
    plans.set(car.driverId, car.driverId === driverId ? stops : ended ? stopsOf(ended) : []);
    car.strategy.pitRequested = false;
    orders.set(
      car.driverId,
      chronicle.commands
        .filter((c) => c.driverId === car.driverId && c.atProgress > car.totalProgress)
        .map(({ atProgress, patch: { pitRequested: _p, nextCompound: _n, ...patch } }) => ({ at: atProgress, patch }))
        .filter((c) => Object.keys(c.patch).length > 0)
    );
  }

  const target = state.cars.find((c) => c.driverId === driverId)!;
  const maxSteps = (state.totalLaps * 400) / REPLAY_DT;
  for (let i = 0; i < maxSteps && state.status === 'RACING'; i++) {
    stepRaceSimulation(state, REPLAY_DT, rng);
    for (const car of mine) {
      const queue = orders.get(car.driverId)!;
      while (queue.length > 0 && car.totalProgress >= queue[0].at) {
        applyDriverCommand(state, car.driverId, queue.shift()!.patch);
      }
      if (car.inPitLane || car.strategy.pitRequested || car.lapProgress < 0.5) continue;
      const stop = plans.get(car.driverId)!.find((s) => s.lap === car.lap);
      // A stop this lap is only still to come if the car has not just left the pits.
      if (stop && !car.stints?.some((s) => s.fromLap === car.lap + 1)) {
        applyDriverCommand(state, car.driverId, { pitRequested: true, nextCompound: stop.compound });
      }
    }
    // Nothing after the flag changes this car's place unless it broke the tyre rule.
    if (target.finishRank !== undefined && !needsSecondCompound(state, target)) return target.finishRank;
  }
  return target.position;
}

export interface DebriefPlan {
  driverId: string;
  /** Lap the replays start from. */
  checkpoint: RaceState;
  actual: PlannedStop[];
  scenarios: DebriefScenario[];
}

/** First lap on which two strategies differ. */
export function divergenceLap(a: readonly PlannedStop[], b: readonly PlannedStop[]): number {
  const differs = (x: readonly PlannedStop[], y: readonly PlannedStop[]) =>
    x.filter((s) => !y.some((o) => o.lap === s.lap && o.compound === s.compound)).map((s) => s.lap);
  return Math.min(...differs(a, b), ...differs(b, a));
}

/**
 * What to simulate for one car, or null when it cannot be done (retired, or no checkpoint early
 * enough, as in a race loaded from a save).
 */
export function planDebrief(
  final: RaceState,
  checkpoints: readonly RaceState[],
  driverId: string
): DebriefPlan | null {
  const car = final.cars.find((c) => c.driverId === driverId);
  if (!car || car.dnf || !car.stints) return null;
  const actual = stopsOf(car);
  const scenarios = buildScenarios(final, car).filter((s) =>
    checkpointBefore(checkpoints, driverId, divergenceLap(actual, s.stops))
  );
  if (scenarios.length === 0) return null;
  const from = Math.min(...scenarios.map((s) => divergenceLap(actual, s.stops)));
  return { driverId, checkpoint: checkpointBefore(checkpoints, driverId, from)!, actual, scenarios };
}

/**
 * A playable race from a checkpoint. It is an exhibition: it never counts for the season, and
 * its incidents are drawn again.
 */
export function exhibitionFrom(checkpoint: RaceState, driverId: string): RaceState {
  const state = captureCheckpoint(checkpoint);
  state.exhibition = true;
  state.selectedDriverId = driverId;
  state.raceId = `${checkpoint.raceId.replace(/-r\d+$/, '')}-r${checkpoint.currentLap}`;
  return state;
}

/** Compares paired runs (same seeds) of an alternative and of the real strategy. */
export function comparePositions(base: readonly number[], alt: readonly number[]): ScenarioComparison {
  const runs = Math.min(base.length, alt.length);
  const sorted = alt.slice(0, runs).sort((a, b) => a - b);
  let gain = 0;
  let better = 0;
  let worse = 0;
  for (let i = 0; i < runs; i++) {
    gain += base[i] - alt[i];
    if (alt[i] < base[i]) better++;
    else if (alt[i] > base[i]) worse++;
  }
  const mean = runs > 0 ? gain / runs : 0;
  let spread = 0;
  for (let i = 0; i < runs; i++) spread += (base[i] - alt[i] - mean) ** 2;
  return {
    position: sorted[Math.floor((runs - 1) / 2)] ?? 0,
    gain: Number(mean.toFixed(1)),
    error: runs > 1 ? Math.sqrt(spread / (runs - 1) / runs) : Infinity,
    better,
    worse,
    runs,
  };
}

/**
 * Whether the difference is large and steady enough to state it as a conclusion. The bar is
 * high (three standard errors) because the best of several alternatives is the one shown.
 */
export function isClear(c: ScenarioComparison): 'BETTER' | 'WORSE' | null {
  if (c.runs < 4 || Math.abs(c.gain) < 1 || Math.abs(c.gain) < 3 * Math.max(c.error, 0.2)) return null;
  return c.gain > 0 ? 'BETTER' : 'WORSE';
}
