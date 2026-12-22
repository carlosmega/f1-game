import type { CarState, RaceState } from '../../domain/types';

export type SectorColor = 'purple' | 'green' | 'yellow';

/** Colour of a finished sector, as on TV: best of all, own best, or neither. */
export function sectorColor(state: RaceState, car: CarState, index: number): SectorColor | null {
  const sec = car.quali?.sectors[index];
  if (sec === undefined) return null;
  const eps = 1e-6;
  if (sec <= (state.quali!.sectorBest[index] ?? Infinity) + eps) return 'purple';
  return sec <= (car.quali!.bestSectors[index] ?? Infinity) + eps ? 'green' : 'yellow';
}
