import { create } from 'zustand';
import type { MonteCarloResult, RaceState, Roster, SimSpeed } from '../../domain/types';

interface RaceStoreState {
  /** Latest full snapshot from the sim worker (~5 Hz). Null until the first race is created. */
  raceState: RaceState | null;
  /**
   * The race's roster with a stable reference: it only changes when teams/drivers actually
   * change, so 3D scenes depending on it don't rebuild on every snapshot.
   */
  roster: Roster | null;
  simSpeed: SimSpeed;
  mcResult: MonteCarloResult | null;
  mcLoading: boolean;
}

export const useRaceStore = create<RaceStoreState>()(() => ({
  raceState: null,
  roster: null,
  simSpeed: 1,
  mcResult: null,
  mcLoading: false,
}));

let lastRosterJson = '';

/** Writes a worker snapshot into the store, keeping `roster` referentially stable. */
export function applySnapshot(state: RaceState): void {
  const rosterJson = JSON.stringify(state.roster);
  if (rosterJson !== lastRosterJson) {
    lastRosterJson = rosterJson;
    useRaceStore.setState({ raceState: state, roster: state.roster });
  } else {
    useRaceStore.setState({ raceState: state });
  }
}
