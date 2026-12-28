import { create } from 'zustand';
import { getCircuitById } from '../../domain/circuits/circuits';
import {
  headlineMoment,
  momentTone,
  pickExitDuel,
  stepPitWatch,
  type PitExitDuel,
  type PitMoment,
  type PitWatchState,
} from '../../domain/race/pitDuel';
import type { RaceState } from '../../domain/types';
import { playCue } from '../../features/audio/cues';
import { triggerHaptic } from '../../shared/haptics';
import { useCampaignStore } from './campaignStore';

/** The race to the pit exit and its outcome, worked out from each snapshot of the race. */
interface PitMomentState {
  /** By player car: the rival it is racing to the pit exit. */
  duels: Record<string, PitExitDuel>;
  /** What just happened, for a few seconds. */
  moment: PitMoment | null;
}

export const usePitMomentStore = create<PitMomentState>()(() => ({ duels: {}, moment: null }));

/** How long news stays up, in real time so it can be read at any race speed. */
const NEWS_MS = { big: 5500, small: 3800 } as const;
const isBig = (m: PitMoment) => !m.kind.startsWith('EXIT_');

let watch: PitWatchState | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;

function show(moment: PitMoment): void {
  const current = usePitMomentStore.getState().moment;
  // A plain rejoin never covers a place won or lost.
  if (current && isBig(current) && !isBig(moment)) return;
  clearTimeout(timer);
  usePitMomentStore.setState({ moment });
  timer = setTimeout(() => usePitMomentStore.setState({ moment: null }), isBig(moment) ? NEWS_MS.big : NEWS_MS.small);

  const tone = momentTone(moment.kind);
  if (tone === 'neutral') return;
  triggerHaptic(tone === 'good' ? 'success' : 'warning');
  if (useCampaignStore.getState().settings.soundEnabled) {
    playCue(tone === 'bad' ? 'bad' : isBig(moment) ? 'great' : 'good');
  }
}

export function trackPitMoments(state: RaceState): void {
  if (state.quali) return;
  if (watch && watch.raceId !== state.raceId) {
    clearTimeout(timer);
    usePitMomentStore.setState({ duels: {}, moment: null });
  }
  const circuit = getCircuitById(state.circuitId);
  const step = stepPitWatch(watch, state, circuit);
  watch = step.next;

  const before = usePitMomentStore.getState().duels;
  const duels: Record<string, PitExitDuel> = {};
  if (state.status === 'RACING') {
    for (const car of state.cars) {
      if (!car.isPlayer) continue;
      const duel = pickExitDuel(state, circuit, car, before[car.driverId]?.rivalId);
      if (duel) duels[car.driverId] = duel;
    }
  }
  if (Object.keys(duels).length > 0 || Object.keys(before).length > 0) usePitMomentStore.setState({ duels });

  const headline = headlineMoment(step.moments);
  if (headline) show(headline);
}
