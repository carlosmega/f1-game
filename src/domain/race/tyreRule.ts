import type { CarState, RaceState } from '../types';

/**
 * The two-compound rule: in a dry Grand Prix every car must use at least two different slick
 * compounds. Using an intermediate or wet tyre lifts it, and sprints have no mandatory stop.
 */

/** Rookie difficulty: time added instead of a disqualification. */
export const TYRE_RULE_PENALTY_SEC = 30;

function usedWetTyre(car: CarState): boolean {
  const wet = (c: string) => c === 'INTER' || c === 'WET';
  return wet(car.compound) || (car.stints?.some((s) => wet(s.compound)) ?? false);
}

/** True while the car would break the rule if the race ended now. */
export function needsSecondCompound(state: RaceState, car: CarState): boolean {
  if (state.raceFormat === 'SPRINT') return false;
  return car.usedDryCompounds.length < 2 && !usedWetTyre(car);
}

/**
 * Applies the rule to the finished field and re-ranks it. Returns the sanctioned cars.
 * MUTATES the cars' penalty and finish fields.
 */
export function applyTyreRule(state: RaceState, refLapSec: number): CarState[] {
  const guilty = state.cars.filter((c) => !c.dnf && needsSecondCompound(state, c));
  if (guilty.length === 0) return guilty;

  const running = state.cars.filter((c) => !c.dnf);
  // Cars flagged off a lap down have no finish time: estimate it from the distance left.
  for (const car of running) {
    const done = car.coolDown?.finishTotal ?? car.totalProgress;
    car.finishTime ??= state.elapsedTime + Math.max(0, state.totalLaps - done) * refLapSec;
  }
  for (const car of guilty) {
    if (state.difficulty === 'ROOKIE') {
      car.penaltySec = (car.penaltySec ?? 0) + TYRE_RULE_PENALTY_SEC;
      car.finishTime! += TYRE_RULE_PENALTY_SEC;
    } else {
      car.disqualified = true;
    }
  }
  running
    .sort(
      (a, b) =>
        Number(a.disqualified ?? false) - Number(b.disqualified ?? false) ||
        a.finishTime! - b.finishTime!
    )
    .forEach((car, i) => {
      car.finishRank = i + 1;
    });
  return guilty;
}
