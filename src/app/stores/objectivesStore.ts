import { create } from 'zustand';
import { stepObjectives, STREAK_FROM, type ObjectiveEvent, type ObjectivesState } from '../../domain/race/objectives';
import type { RaceState } from '../../domain/types';
import { playCue } from '../../features/audio/cues';
import { triggerHaptic } from '../../shared/haptics';
import { useCampaignStore } from './campaignStore';

/** The engineer's goals in the current race, worked out from each snapshot. */
interface ObjectivesStoreState {
  goals: ObjectivesState | null;
  /** How the last goal ended, for a few seconds. */
  news: ObjectiveEvent | null;
}

export const useObjectivesStore = create<ObjectivesStoreState>()(() => ({ goals: null, news: null }));

/** How long an outcome stays up, in real time so it can be read at any race speed. */
const NEWS_MS = { DONE: 4500, FAILED: 3200, VOID: 2600 } as const;
let timer: ReturnType<typeof setTimeout> | undefined;

export function trackObjectives(state: RaceState): void {
  if (state.quali) return;
  const { settings } = useCampaignStore.getState();
  const { goals } = useObjectivesStore.getState();
  if (!(settings.showObjectives ?? true)) {
    // Hidden: no goals, but what was already won in this race still counts.
    if (goals && goals.raceId !== state.raceId) useObjectivesStore.setState({ goals: null, news: null });
    else if (goals?.active) useObjectivesStore.setState({ goals: { ...goals, active: null }, news: null });
    return;
  }
  const { next, event } = stepObjectives(goals, state);
  if (goals?.raceId !== next.raceId) {
    clearTimeout(timer);
    useObjectivesStore.setState({ goals: next, news: null });
  } else {
    useObjectivesStore.setState({ goals: next });
  }
  if (!event) return;
  if (event.type === 'NEW') {
    triggerHaptic('light');
    return;
  }
  clearTimeout(timer);
  useObjectivesStore.setState({ news: event });
  timer = setTimeout(() => useObjectivesStore.setState({ news: null }), NEWS_MS[event.type]);
  if (event.type !== 'DONE') return;
  triggerHaptic('success');
  if (settings.soundEnabled) playCue(event.streak >= STREAK_FROM ? 'great' : 'good');
}
