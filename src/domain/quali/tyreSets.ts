import type { CarState, RaceFormat, TyreCompound, TyreSet } from '../types';

/**
 * Slick sets each car has left for qualifying and the race. Intermediates and wets are not
 * counted: nobody runs out of them in one weekend.
 */
export const TYRE_ALLOCATION: Record<RaceFormat, Record<'SOFT' | 'MEDIUM' | 'HARD', number>> = {
  GP: { SOFT: 3, MEDIUM: 2, HARD: 2 },
  SPRINT: { SOFT: 2, MEDIUM: 2, HARD: 1 },
};

export function allocateTyreSets(format: RaceFormat): TyreSet[] {
  const sets: TyreSet[] = [];
  for (const [compound, count] of Object.entries(TYRE_ALLOCATION[format])) {
    for (let i = 0; i < count; i++) {
      sets.push({ id: sets.length, compound: compound as TyreCompound, wear: 0, laps: 0 });
    }
  }
  return sets;
}

export const isNewSet = (set: TyreSet) => set.laps === 0;

/** Least worn set of a compound not on the car, or undefined when the car has none to choose. */
export function bestSetOf(car: Pick<CarState, 'tyreSets' | 'tyreSetId'>, compound: TyreCompound): TyreSet | undefined {
  let best: TyreSet | undefined;
  for (const set of car.tyreSets ?? []) {
    if (set.compound !== compound || set.id === car.tyreSetId) continue;
    if (!best || set.wear < best.wear) best = set;
  }
  return best;
}

/** Puts the tyres on the car back on their rack with the wear they have now. MUTATES the set. */
export function storeFittedSet(car: CarState): void {
  const fitted = car.tyreSets?.find((s) => s.id === car.tyreSetId);
  if (!fitted) return;
  fitted.wear = car.tyreWear;
  fitted.laps = car.tyreAge;
}

/** Fits a set, or brand-new tyres of `compound` when there is no set to track. MUTATES the car. */
export function fitTyres(car: CarState, compound: TyreCompound, set: TyreSet | undefined): void {
  storeFittedSet(car);
  car.compound = compound;
  car.tyreSetId = set?.id;
  car.tyreWear = set?.wear ?? 0;
  car.tyreMechanicalDeg = car.tyreWear;
  car.tyreThermalDeg = 0;
  car.tyreAge = set?.laps ?? 0;
}
