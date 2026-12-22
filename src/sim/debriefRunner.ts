import { comparePositions, type DebriefPlan, type ScenarioComparison } from '../domain/strategy/debrief';
import type { RaceState } from '../domain/types';
import type { DebriefInbound, DebriefOutbound } from './protocol';

/** Paired runs per strategy. More runs give firmer answers but take longer on phones. */
export const DEBRIEF_RUNS = 8;
const MAX_WORKERS = 3;

export interface DebriefProgress {
  done: number;
  total: number;
  /** Finishing positions when repeating the real strategy. */
  base: number[];
  /** By scenario id; only scenarios with at least one finished pair. */
  results: Record<string, ScenarioComparison>;
}

/**
 * Runs a debrief on a few workers, reporting after every replay. Runs are interleaved by seed so
 * every scenario gets a first answer early. Returns a function that cancels it.
 */
export function runDebrief(
  plan: DebriefPlan,
  final: RaceState,
  onProgress: (p: DebriefProgress) => void,
  onError: (message: string) => void
): () => void {
  const strategies = [plan.actual, ...plan.scenarios.map((s) => s.stops)];
  const positions = strategies.map(() => new Array<number | undefined>(DEBRIEF_RUNS));
  const total = strategies.length * DEBRIEF_RUNS;
  let next = 0;
  let done = 0;

  const report = () => {
    const results: Record<string, ScenarioComparison> = {};
    plan.scenarios.forEach((scenario, i) => {
      const base: number[] = [];
      const alt: number[] = [];
      for (let run = 0; run < DEBRIEF_RUNS; run++) {
        const b = positions[0][run];
        const a = positions[i + 1][run];
        if (a === undefined || b === undefined) continue;
        base.push(b);
        alt.push(a);
      }
      if (alt.length > 0) results[scenario.id] = comparePositions(base, alt);
    });
    onProgress({ done, total, base: positions[0].filter((p) => p !== undefined), results });
  };

  const size = Math.min(MAX_WORKERS, Math.max(1, (navigator.hardwareConcurrency ?? 2) - 1));
  const workers = Array.from(
    { length: size },
    () => new Worker(new URL('./debrief.worker.ts', import.meta.url), { type: 'module' })
  );
  const cancel = () => workers.forEach((w) => w.terminate());

  const feed = (worker: Worker) => {
    if (next >= total) return;
    const jobId = next++;
    const run = Math.floor(jobId / strategies.length);
    const msg: DebriefInbound = {
      type: 'RUN',
      payload: {
        jobId,
        stops: strategies[jobId % strategies.length],
        seed: (final.seed + 7919 * (run + 1)) >>> 0,
      },
    };
    worker.postMessage(msg);
  };

  // The replays need the outcome of the race, not its telemetry or event log.
  const slim: RaceState = {
    ...final,
    events: [],
    cars: final.cars.map((c) => ({ ...c, telemetry: [] })),
  };
  for (const worker of workers) {
    worker.onmessage = (event: MessageEvent<DebriefOutbound>) => {
      const msg = event.data;
      if (msg.type === 'ERROR') {
        cancel();
        onError(msg.payload.message);
        return;
      }
      const { jobId, position } = msg.payload;
      positions[jobId % strategies.length][Math.floor(jobId / strategies.length)] = position;
      done++;
      report();
      if (done === total) cancel();
      else feed(worker);
    };
    worker.onerror = (event) => {
      cancel();
      onError(event.message);
    };
    const init: DebriefInbound = {
      type: 'INIT',
      payload: { checkpoint: plan.checkpoint, final: slim, driverId: plan.driverId },
    };
    worker.postMessage(init);
    feed(worker);
  }
  return cancel;
}
