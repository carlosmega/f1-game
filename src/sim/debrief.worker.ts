import { replayPosition } from '../domain/strategy/debrief';
import type { RaceState } from '../domain/types';
import type { DebriefInbound, DebriefOutbound } from './protocol';

/** Replays the end of a race with other stops, one run per message (see domain/strategy/debrief). */
let setup: { checkpoint: RaceState; final: RaceState; driverId: string } | null = null;

self.onmessage = (event: MessageEvent<DebriefInbound>) => {
  const msg = event.data;
  if (msg.type === 'INIT') {
    setup = msg.payload;
    return;
  }
  const { jobId, stops, seed } = msg.payload;
  let out: DebriefOutbound;
  try {
    if (!setup) throw new Error('debrief worker not initialised');
    out = {
      type: 'RESULT',
      payload: {
        jobId,
        position: replayPosition(setup.checkpoint, setup.final, setup.driverId, stops, seed),
      },
    };
  } catch (err) {
    out = { type: 'ERROR', payload: { jobId, message: String(err) } };
  }
  self.postMessage(out);
};
