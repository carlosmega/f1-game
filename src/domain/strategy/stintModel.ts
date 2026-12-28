import { COMPOUND_SPECS, computeTyreWearPenalty } from '../physics/physics';
import type { SeededRNG } from '../rng';
import type { CircuitDefinition, TyreCompound } from '../types';

/**
 * What a stint costs. Rival walls use it to plan their stops and to pick the next set, so they
 * read the tyres the same way the race wears them.
 */

export const SLICKS = ['SOFT', 'MEDIUM', 'HARD'] as const satisfies readonly TyreCompound[];

/** Wear per racing lap, in %. `wearFactor`: how hard the car and the driver are on tyres (1 = average). */
export function wearPerLap(
  circuit: CircuitDefinition,
  compound: TyreCompound,
  wearFactor = 1
): number {
  return COMPOUND_SPECS[compound].mechWearPerLap * circuit.tyreStress * wearFactor;
}

/** Seconds a stint of `laps` takes compared with fresh mediums that never wore out. */
export function stintCostSec(
  circuit: CircuitDefinition,
  compound: TyreCompound,
  laps: number,
  wearFactor = 1,
  /** Wear the set already has when it is fitted, %. */
  startWear = 0
): number {
  const perLap = wearPerLap(circuit, compound, wearFactor);
  let cost = COMPOUND_SPECS[compound].basePaceDelta * laps;
  for (let lap = 0; lap < laps; lap++) cost += computeTyreWearPenalty(compound, startWear + perLap * (lap + 0.5));
  return cost;
}

/** Fastest slick for a stint of `laps`, never `avoid`. */
export function bestSlickFor(
  circuit: CircuitDefinition,
  laps: number,
  wearFactor = 1,
  avoid?: TyreCompound,
  startWear: (compound: TyreCompound) => number = () => 0
): TyreCompound {
  let best: TyreCompound = avoid === 'HARD' ? 'MEDIUM' : 'HARD';
  let bestCost = Infinity;
  for (const compound of SLICKS) {
    if (compound === avoid) continue;
    const cost = stintCostSec(circuit, compound, laps, wearFactor, startWear(compound));
    if (cost < bestCost) {
      best = compound;
      bestCost = cost;
    }
  }
  return best;
}

export interface StopPlan {
  laps: number[];
  compounds: TyreCompound[];
}

/** How far walls disagree about what a plan is worth, seconds. */
const PLAN_OPINION_SEC = 2.2;
/** Time each extra stop risks in traffic on a track where passing is impossible, seconds. */
const TRAFFIC_RISK_SEC = 8;
const MIN_STINT_LAPS = 6;

/**
 * Stops for a dry race on `start`: the quickest plan on paper as each wall sees it, so rivals
 * split between one and two stops where both are close.
 */
export function planDryStops(
  circuit: CircuitDefinition,
  start: TyreCompound,
  totalLaps: number,
  rng: Pick<SeededRNG, 'gaussian'>,
  wearFactor = 1,
  startWear: (compound: TyreCompound) => number = () => 0
): StopPlan {
  const costs = new Map<string, number>();
  const cost = (compound: TyreCompound, laps: number) => {
    const key = `${compound}${laps}`;
    let value = costs.get(key);
    if (value === undefined) {
      value = stintCostSec(circuit, compound, laps, wearFactor, startWear(compound));
      costs.set(key, value);
    }
    return value;
  };
  const stop = circuit.pitLaneLossSec;
  const traffic = TRAFFIC_RISK_SEC * (1 - circuit.overtakingFactor);
  let best: StopPlan = { laps: [Math.round(totalLaps / 2)], compounds: [start === 'HARD' ? 'MEDIUM' : 'HARD'] };
  let bestCost = Infinity;
  const consider = (plan: StopPlan, value: number) => {
    if (value < bestCost) {
      best = plan;
      bestCost = value;
    }
  };

  for (const second of SLICKS) {
    // One opinion per choice of tyres; the stop lap follows from it.
    const opinion = rng.gaussian() * PLAN_OPINION_SEC;
    if (second !== start) {
      for (let lap = MIN_STINT_LAPS; lap <= totalLaps - MIN_STINT_LAPS; lap++) {
        const value = cost(start, lap) + cost(second, totalLaps - lap) + stop + opinion;
        consider({ laps: [lap], compounds: [second] }, value);
      }
    }
    for (const third of SLICKS) {
      if (second === start && third === start) continue;
      const opinion2 = rng.gaussian() * PLAN_OPINION_SEC;
      for (let a = MIN_STINT_LAPS; a <= totalLaps - 2 * MIN_STINT_LAPS; a++) {
        for (let b = a + MIN_STINT_LAPS; b <= totalLaps - MIN_STINT_LAPS; b++) {
          const value =
            cost(start, a) + cost(second, b - a) + cost(third, totalLaps - b) + 2 * stop + traffic + opinion2;
          consider({ laps: [a, b], compounds: [second, third] }, value);
        }
      }
    }
  }
  return best;
}
