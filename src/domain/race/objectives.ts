import { getCircuitById } from '../circuits/circuits';
import type { CarState, RaceState } from '../types';
import { leadSec } from './pitDuel';

/**
 * Short goals from the race engineer: catch the car ahead, hold off the one behind, make the
 * tyres last. One at a time, over a few laps, and set from how the race is going: a goal is only
 * given if it takes more than carrying on as now, and less than a miracle.
 *
 * Read-only on the race, like the pit watch: the interface steps it, the simulator does not.
 */

export type ObjectiveKind =
  /** Get within a second of the car ahead. */
  | 'CATCH'
  /** Overtake it. */
  | 'PASS'
  /** Keep the car behind there. */
  | 'HOLD'
  /** The same, to the flag. */
  | 'FINISH'
  /** Still have this much tyre life left at the end of the lap given. */
  | 'TYRES'
  /** Set the fastest lap of the race. */
  | 'FASTEST';

export interface RaceObjective {
  id: string;
  kind: ObjectiveKind;
  driverId: string;
  code: string;
  rivalId?: string;
  rivalCode?: string;
  /** The goal has to be met by the end of this lap. */
  untilLap: number;
  /** Tyre life to keep (%), or lap time to beat (s). */
  goal?: number;
  /** Gap to the rival (s) or tyre life (%) when it was set. */
  from: number;
  /** Race distance of the car (laps) when it was set. */
  fromProgress: number;
  rewardM: number;
}

export type ObjectiveOutcome = 'DONE' | 'FAILED' | 'VOID';

export interface ObjectiveEvent {
  type: 'NEW' | ObjectiveOutcome;
  objective: RaceObjective;
  /** Money won, with the bonus for a run of them. */
  earnedM: number;
  /** Goals met in a row, this one included. */
  streak: number;
}

export interface ObjectivesState {
  raceId: string;
  /** Race time of the last look: going back means a saved race was loaded. */
  atSec: number;
  active: RaceObjective | null;
  /** No new goal before this lap. */
  nextLap: number;
  /** Kinds given so far, latest last: the next one is something else if it can be. */
  given: ObjectiveKind[];
  done: number;
  failed: number;
  streak: number;
  bestStreak: number;
  earnedM: number;
}

export const REWARD_M: Record<ObjectiveKind, number> = {
  CATCH: 0.2,
  HOLD: 0.2,
  TYRES: 0.2,
  PASS: 0.3,
  FASTEST: 0.3,
  FINISH: 0.3,
};
/** A run of this many goals adds a bonus to each one from there on. */
export const STREAK_FROM = 3;
export const STREAK_BONUS_M = 0.1;

const FIRST_LAP = 3;
/** Within this of the car ahead (s) it has been caught. */
export const CAUGHT_SEC = 1;
/** Ahead or behind by this much (s) a place has really changed hands. */
const CLEAR_SEC = 0.3;
/** How much faster (s/lap) a car can go by asking for it. */
const EXTRA_PACE_SEC = 0.3;
/** Laps to wait for something other than a second tyre goal in a row. */
const TYRES_AGAIN_LAPS = 4;

export const emptyObjectives = (raceId: string): ObjectivesState => ({
  raceId,
  atSec: 0,
  active: null,
  nextLap: FIRST_LAP,
  given: [],
  done: 0,
  failed: 0,
  streak: 0,
  bestStreak: 0,
  earnedM: 0,
});

const money = (v: number) => Math.round(v * 10) / 10;
const lifeOf = (car: CarState) => 100 - car.tyreWear;
const usable = (c: CarState) => !c.dnf && !c.finished && !c.inPitLane && !c.incident;

/** Average of the last two full racing laps on this set, or null just after a stop. */
function recentPace(car: CarState): number | null {
  const laps = car.telemetry.slice(-2);
  if (laps.length < 2 || car.tyreAge < 3 || laps.some((l) => l.lapTime <= 0)) return null;
  return (laps[0].lapTime + laps[1].lapTime) / 2;
}

/** Seconds a lap `a` has been faster than `b` lately. */
function paceEdge(a: CarState, b: CarState): number | null {
  const [pa, pb] = [recentPace(a), recentPace(b)];
  return pa === null || pb === null ? null : pb - pa;
}

/** Wear per lap on this set, or null without enough laps to tell. */
function wearRate(car: CarState): number | null {
  const laps = car.telemetry.slice(-3);
  if (laps.length < 3 || car.tyreAge < 4) return null;
  const rate = (laps[2].tyreWear - laps[0].tyreWear) / 2;
  return rate > 0.3 ? rate : null;
}

type Draft = Omit<RaceObjective, 'id' | 'driverId' | 'code' | 'fromProgress' | 'rewardM'>;

function draftsFor(state: RaceState, car: CarState): Draft[] {
  if (!usable(car) || car.strategy.pitRequested) return [];
  const circuit = getCircuitById(state.circuitId);
  const left = state.totalLaps - car.lap;
  const drafts: Draft[] = [];
  const order = state.cars.filter((c) => !c.dnf).sort((a, b) => a.position - b.position);
  const at = order.indexOf(car);
  const rivalAt = (i: number) => {
    const r = order[i];
    return r && r.teamId !== car.teamId && usable(r) && !r.strategy.pitRequested ? r : null;
  };
  const ahead = rivalAt(at - 1);
  const behind = rivalAt(at + 1);

  if (behind) {
    const gap = leadSec(state, circuit, car, behind);
    const threat = paceEdge(behind, car);
    if (left >= 2 && left <= 4 && gap > 0.5 && gap < 2.5) {
      drafts.push({ kind: 'FINISH', rivalId: behind.driverId, rivalCode: behind.code, untilLap: state.totalLaps, from: gap });
    } else if (left >= 5 && gap > 0.4 && gap < 1.6 && threat !== null && threat > -0.1 && threat < 0.5) {
      drafts.push({ kind: 'HOLD', rivalId: behind.driverId, rivalCode: behind.code, untilLap: car.lap + 3, from: gap });
    }
  }
  if (ahead) {
    const gap = leadSec(state, circuit, ahead, car);
    const edge = paceEdge(car, ahead);
    const rival = { rivalId: ahead.driverId, rivalCode: ahead.code };
    if (left >= 5 && gap > 0.1 && gap < 1.2 && edge !== null && edge > 0) {
      drafts.push({ kind: 'PASS', ...rival, untilLap: car.lap + 5, from: gap });
    } else if (gap >= 1.6 && gap < 6 && edge !== null) {
      // The fewest laps in which it takes extra pace, but no more than there is to find.
      const laps = [3, 4, 5, 6, 7].find((n) => (gap - CAUGHT_SEC) / n <= edge + EXTRA_PACE_SEC);
      const free = laps !== undefined && (gap - CAUGHT_SEC) / laps < edge - 0.05;
      if (laps !== undefined && !free && left > laps) {
        drafts.push({ kind: 'CATCH', ...rival, untilLap: car.lap + laps, from: gap });
      }
    }
  }
  const rate = wearRate(car);
  if (rate !== null && left >= 6 && car.strategy.paceMode !== 'CONSERVE') {
    const laps = 4;
    const goal = Math.ceil(lifeOf(car) - rate * (laps + 1 - car.lapProgress) + Math.max(0.6, rate * 0.15));
    if (goal >= 30) drafts.push({ kind: 'TYRES', untilLap: car.lap + laps, goal, from: lifeOf(car) });
  }
  const best = Math.min(...state.cars.filter((c) => c.bestLapTime > 0).map((c) => c.bestLapTime));
  if (car.pitStops > 0 && car.tyreAge >= 1 && car.tyreAge <= 3 && left >= 4 && Number.isFinite(best) && car.bestLapTime - best < 1.2 && state.weather === 'DRY') {
    drafts.push({ kind: 'FASTEST', untilLap: car.lap + 3, goal: best, from: car.lastLapTime });
  }
  return drafts;
}

/** The goal to give now, looking at the car being watched first. */
function choose(state: RaceState, { given, nextLap }: ObjectivesState): RaceObjective | null {
  const cars = state.cars
    .filter((c) => c.isPlayer)
    .sort((a, b) => Number(b.driverId === state.selectedDriverId) - Number(a.driverId === state.selectedDriverId));
  // Longest since it was last given first; then the order they are thought of, racing before saving.
  const staleness = (k: ObjectiveKind) => (given.includes(k) ? given.length - given.lastIndexOf(k) : 99);
  for (const car of cars) {
    // Saving tyres is always possible: left alone, it would be every other goal.
    const tyresAgain = given.at(-1) === 'TYRES' && state.currentLap < nextLap + TYRES_AGAIN_LAPS;
    const drafts = draftsFor(state, car).filter((d) => d.kind !== 'TYRES' || !tyresAgain);
    const draft = drafts.find((d) => d.kind === 'FINISH') ?? [...drafts].sort((a, b) => staleness(b.kind) - staleness(a.kind))[0];
    if (!draft) continue;
    return {
      ...draft,
      id: `${draft.kind}-${car.driverId}-${car.lap}`,
      driverId: car.driverId,
      code: car.code,
      fromProgress: car.totalProgress,
      // Races replayed from the debrief are only practice.
      rewardM: state.exhibition ? 0 : REWARD_M[draft.kind],
    };
  }
  return null;
}

/** What has become of a goal, or null while it is still open. */
function outcomeOf(state: RaceState, o: RaceObjective): ObjectiveOutcome | null {
  const circuit = getCircuitById(state.circuitId);
  const car = state.cars.find((c) => c.driverId === o.driverId);
  if (!car) return 'VOID';
  if (car.dnf) return 'FAILED';
  const rival = o.rivalId ? state.cars.find((c) => c.driverId === o.rivalId) : undefined;
  const over = car.lap > o.untilLap || car.finished;

  if (o.kind === 'FASTEST') {
    if (car.bestLapTime > 0 && car.bestLapTime < o.goal!) return 'DONE';
    if (state.flag !== 'GREEN' || car.inPitLane) return 'VOID';
    return over ? 'FAILED' : null;
  }
  if (o.kind === 'TYRES') {
    if (state.flag !== 'GREEN' || car.inPitLane) return 'VOID';
    if (lifeOf(car) < o.goal!) return 'FAILED';
    return over ? 'DONE' : null;
  }

  // A duel only counts between two cars that are both racing.
  if (!rival || rival.dnf || rival.inPitLane || car.inPitLane || state.flag !== 'GREEN') return 'VOID';
  const lead = leadSec(state, circuit, car, rival);
  if (o.kind === 'CATCH') return lead > -CAUGHT_SEC ? 'DONE' : over ? 'FAILED' : null;
  if (o.kind === 'PASS') return lead > CLEAR_SEC ? 'DONE' : over ? 'FAILED' : null;
  if (car.finished || rival.finished) {
    return (car.finishRank ?? 99) < (rival.finishRank ?? 99) ? 'DONE' : 'FAILED';
  }
  if (lead < -CLEAR_SEC) return 'FAILED';
  return o.kind === 'HOLD' && over ? 'DONE' : null;
}

/**
 * Advances the goals by one look at the race. Call it every time a new race state arrives.
 */
export function stepObjectives(
  prev: ObjectivesState | null,
  state: RaceState
): { next: ObjectivesState; event: ObjectiveEvent | null } {
  const same = prev && prev.raceId === state.raceId && state.elapsedTime >= prev.atSec - 1 ? prev : emptyObjectives(state.raceId);
  const base = { ...same, atSec: state.elapsedTime };
  const { active } = base;
  if (active) {
    if (state.status === 'PRE_RACE') return { next: { ...base, active: null }, event: null };
    const outcome = outcomeOf(state, active) ?? (state.status === 'FINISHED' ? 'VOID' : null);
    if (!outcome) return { next: base, event: null };
    const streak = outcome === 'DONE' ? base.streak + 1 : outcome === 'FAILED' ? 0 : base.streak;
    const earnedM = outcome === 'DONE' ? money(active.rewardM + (streak >= STREAK_FROM && active.rewardM > 0 ? STREAK_BONUS_M : 0)) : 0;
    return {
      next: {
        ...base,
        active: null,
        nextLap: state.currentLap + 1,
        done: base.done + (outcome === 'DONE' ? 1 : 0),
        failed: base.failed + (outcome === 'FAILED' ? 1 : 0),
        streak,
        bestStreak: Math.max(base.bestStreak, streak),
        earnedM: money(base.earnedM + earnedM),
      },
      event: { type: outcome, objective: active, earnedM, streak },
    };
  }
  if (state.status !== 'RACING' || state.flag !== 'GREEN' || state.currentLap < base.nextLap) {
    return { next: base, event: null };
  }
  const objective = choose(state, base);
  if (!objective) return { next: base, event: null };
  return {
    next: { ...base, active: objective, given: [...base.given, objective.kind] },
    event: { type: 'NEW', objective, earnedM: 0, streak: base.streak },
  };
}

/** Where a goal stands: how near it is to being met (0 to 1) and the number that matters. */
export function objectiveProgress(
  state: RaceState,
  o: RaceObjective
): { ratio: number; value: number; lapsLeft: number; atRisk: boolean } {
  const car = state.cars.find((c) => c.driverId === o.driverId);
  if (!car) return { ratio: 0, value: 0, lapsLeft: 0, atRisk: false };
  const clamp = (v: number) => Math.max(0, Math.min(1, v));
  const lapsLeft = Math.max(0, o.untilLap - car.lap + 1);
  // Goals that are met by lasting: the share of the laps already done.
  const lasted = clamp((car.totalProgress - o.fromProgress) / Math.max(0.1, o.untilLap - o.fromProgress));
  if (o.kind === 'FASTEST') return { ratio: lasted, value: car.lastLapTime, lapsLeft, atRisk: false };
  if (o.kind === 'TYRES') {
    const life = lifeOf(car);
    // On course to run out before the last lap.
    const due = o.from + (o.goal! - o.from) * lasted;
    return { ratio: lasted, value: life, lapsLeft, atRisk: life < due - 0.5 };
  }
  const rival = state.cars.find((c) => c.driverId === o.rivalId);
  if (!rival) return { ratio: 0, value: 0, lapsLeft, atRisk: false };
  const gap = Math.abs(leadSec(state, getCircuitById(state.circuitId), car, rival));
  if (o.kind === 'CATCH') {
    return { ratio: clamp((o.from - gap) / Math.max(0.1, o.from - CAUGHT_SEC)), value: gap, lapsLeft, atRisk: gap > o.from + 0.3 };
  }
  if (o.kind === 'PASS') return { ratio: clamp(1 - gap / Math.max(o.from, 0.5)), value: gap, lapsLeft, atRisk: gap > o.from + 0.5 };
  return { ratio: lasted, value: gap, lapsLeft, atRisk: gap < 0.5 };
}
