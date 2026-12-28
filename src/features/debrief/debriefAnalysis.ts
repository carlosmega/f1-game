import { create } from 'zustand';
import { planDebrief, type DebriefPlan } from '../../domain/strategy/debrief';
import { gradeStrategy, type StrategistGrade } from '../../domain/strategy/strategistGrade';
import type { RaceState } from '../../domain/types';
import { runDebrief, type DebriefProgress } from '../../sim/debriefRunner';
import type { SimWorkerClient } from '../../sim/simClient';
import { recordGrade } from '../../storage/strategistRecords';

/** What the repeats of a finished race say about one of the player's cars. */
export interface DebriefAnalysis {
  checkpoints?: RaceState[];
  /** Undefined until it is known; null when this race cannot be repeated. */
  plan?: DebriefPlan | null;
  progress?: DebriefProgress;
  error: string | null;
  grade?: StrategistGrade | null;
  /** The mark beats every earlier one at this circuit. */
  record?: boolean;
}

interface DebriefAnalysisState {
  raceId: string | null;
  driverId: string | null;
  byDriver: Record<string, DebriefAnalysis>;
}

export const useDebriefAnalysis = create<DebriefAnalysisState>()(() => ({
  raceId: null,
  driverId: null,
  byDriver: {},
}));

let cancelRun: (() => void) | null = null;
/** Bumped by every start and stop, so an answer that arrives late is dropped. */
let ticket = 0;

const patch = (driverId: string, change: Partial<DebriefAnalysis>) =>
  useDebriefAnalysis.setState((s) => ({
    byDriver: { ...s.byDriver, [driverId]: { ...(s.byDriver[driverId] ?? { error: null }), ...change } },
  }));

/** The car worth marking first: the one being watched, or the other if it retired. */
export function carToAnalyse(race: RaceState): string {
  const players = race.cars.filter((c) => c.isPlayer);
  return (
    players.find((c) => c.driverId === race.selectedDriverId && !c.dnf) ??
    players.find((c) => !c.dnf) ??
    players[0]
  ).driverId;
}

/** Shows `driverId` and works it out if that has not been done. One car at a time. */
export async function analyse(race: RaceState, driverId: string, simClient: SimWorkerClient): Promise<void> {
  const now = useDebriefAnalysis.getState();
  const sameRace = now.raceId === race.raceId;
  const known = sameRace ? now.byDriver[driverId] : undefined;
  if (known?.grade !== undefined || (sameRace && now.driverId === driverId && known && !known.error)) {
    useDebriefAnalysis.setState({ driverId });
    return;
  }
  cancelRun?.();
  cancelRun = null;
  const mine = ++ticket;
  useDebriefAnalysis.setState({ raceId: race.raceId, driverId, byDriver: sameRace ? now.byDriver : {} });
  patch(driverId, { error: null, plan: undefined, progress: undefined });

  const checkpoints = await simClient.getCheckpoints();
  if (mine !== ticket) return;
  const car = race.cars.find((c) => c.driverId === driverId)!;
  const plan = planDebrief(race, checkpoints, driverId);
  patch(driverId, { checkpoints, plan });
  if (!plan) {
    patch(driverId, { grade: null });
    return;
  }
  cancelRun = runDebrief(
    plan,
    race,
    (progress) => {
      if (mine !== ticket) return;
      if (progress.done < progress.total) {
        patch(driverId, { progress });
        return;
      }
      const grade = gradeStrategy(race, car, plan, progress.results);
      // Races replayed from a checkpoint already know what is coming: they set no records.
      const record = grade && !race.exhibition ? recordGrade(race.circuitId, grade) : false;
      patch(driverId, { progress, grade, record });
    },
    // No mark, and no block either: choosing the car again retries.
    (error) => mine === ticket && patch(driverId, { error })
  );
}

/** Stops working on a race nobody is looking at any more. */
export function stopAnalysis(): void {
  ticket++;
  cancelRun?.();
  cancelRun = null;
  useDebriefAnalysis.setState({ raceId: null, driverId: null, byDriver: {} });
}
