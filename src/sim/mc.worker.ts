import { runMonteCarloAnalysis } from '../domain/strategy/monteCarlo';
import type { McInbound, McOutbound } from './protocol';

/**
 * Dedicated Monte Carlo worker: heavy strategy analysis runs here so the race loop in
 * sim.worker never stalls. The client terminates this worker to cancel a stale request.
 */
self.onmessage = (event: MessageEvent<McInbound>) => {
  const { requestId, state, driverId, iterations } = event.data.payload;
  let out: McOutbound;
  try {
    out = {
      type: 'RESULT',
      payload: { requestId, result: runMonteCarloAnalysis(state, driverId, iterations) },
    };
  } catch (err) {
    out = { type: 'ERROR', payload: { requestId, message: String(err) } };
  }
  self.postMessage(out);
};
