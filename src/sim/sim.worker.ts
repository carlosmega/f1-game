import {
  applyDriverCommand,
  createInitialRaceState,
  stepRaceSimulation,
  triggerManualSafetyCar,
} from '../domain/race/raceSimulator';
import { getCircuitById } from '../domain/circuits/circuits';
import { isCoolDownRunning, stepCoolDown } from '../domain/race/coolDownLap';
import { formGrid } from '../domain/quali/grid';
import {
  atRest,
  beginQualifying,
  orderQuali,
  simulateSegment,
  stepQualifying,
} from '../domain/quali/qualifying';
import { captureCheckpoint, checkpointDue } from '../domain/strategy/debrief';
import { SeededRNG } from '../domain/rng';
import type { RaceState, SimSpeed } from '../domain/types';
import {
  SIM_PROTOCOL_VERSION,
  SNAPSHOT_EVERY_TICKS,
  TICK_MS,
  toRaceFrame,
  type SimInbound,
  type SimOutbound,
} from './protocol';

let raceState: RaceState | null = null;
/** One copy of the race per lap, for the post-race debrief. */
let checkpoints: RaceState[] = [];
let rng = new SeededRNG(2026);
let simSpeed: SimSpeed = 1;
let tickHandle: ReturnType<typeof setInterval> | null = null;
let tickCount = 0;
let lastSignature = '';
/** Sim seconds of cool-down lap driven since the flag (safety cap). */
let coolDownSec = 0;
/** Sim speed the race finished at, reused for the cool-down lap. */
let coolDownSpeed: SimSpeed = 1;
/** Long enough for a slow lap of the longest circuit plus parking. */
const COOL_DOWN_MAX_SEC = 240;

function post(msg: SimOutbound): void {
  self.postMessage(msg);
}

/** Cheap fingerprint of the discrete parts of the race the UI must react to immediately. */
function discreteSignature(state: RaceState): string {
  let order = '';
  for (const c of state.cars) order += c.code + (c.quali?.phase ?? '');
  return `${state.quali?.phase ?? ''}${state.status}|${state.currentLap}|${state.flag}|${state.weather}|${state.events.length}|${state.events[0]?.id ?? ''}|${order}`;
}

function postSnapshot(): void {
  if (!raceState) return;
  lastSignature = discreteSignature(raceState);
  post({ type: 'SNAPSHOT', payload: raceState });
}

function postTick(): void {
  if (!raceState) return;
  tickCount++;
  if (tickCount % SNAPSHOT_EVERY_TICKS === 0 || discreteSignature(raceState) !== lastSignature) {
    postSnapshot(); // a snapshot is also a valid frame
  } else {
    post({ type: 'FRAME', payload: toRaceFrame(raceState) });
  }
}

/** Not inlined on purpose: TS narrows `status` to 'RACING' and can't see the engine mutate it. */
function isFinished(state: RaceState): boolean {
  return state.status === 'FINISHED';
}

function stopLoop(): void {
  if (tickHandle !== null) {
    clearInterval(tickHandle);
    tickHandle = null;
  }
}

function ensureLoop(): void {
  if (tickHandle !== null) return;
  tickHandle = setInterval(() => {
    if (!raceState) return;
    // After the flag the race is over, but the cars still drive their cool-down lap into
    // parc fermé (at the chosen sim speed, at least 1×) until every car has parked.
    if (raceState.status === 'FINISHED') {
      if (coolDownSec >= COOL_DOWN_MAX_SEC || !isCoolDownRunning(raceState.cars)) return;
      const dt = (TICK_MS / 1000) * Math.min(4, Math.max(1, coolDownSpeed));
      stepCoolDown(raceState.cars, getCircuitById(raceState.circuitId), dt);
      coolDownSec += dt;
      postTick();
      return;
    }
    if (raceState.status !== 'RACING' || simSpeed === 0) return;
    if (raceState.quali && atRest(raceState.quali)) return;

    // Sub-stepping at high speeds (4x / 16x) keeps physics accurate without huge dt jumps
    const totalSimSec = (TICK_MS / 1000) * simSpeed;
    const subSteps = simSpeed >= 16 ? 4 : simSpeed >= 4 ? 2 : 1;
    const subDt = totalSimSec / subSteps;

    for (let i = 0; i < subSteps; i++) {
      if (raceState.quali) {
        stepQualifying(raceState, subDt);
        continue;
      }
      stepRaceSimulation(raceState, subDt, rng);
      if (checkpointDue(raceState, checkpoints.at(-1))) checkpoints.push(captureCheckpoint(raceState));
      if (isFinished(raceState)) {
        coolDownSpeed = simSpeed;
        coolDownSec = 0;
        simSpeed = 0;
        break;
      }
    }

    postTick();
  }, TICK_MS);
}

self.onmessage = (event: MessageEvent<SimInbound>) => {
  const msg = event.data;

  switch (msg.type) {
    case 'INIT_RACE': {
      raceState = createInitialRaceState(msg.payload);
      checkpoints = [];
      coolDownSec = 0;
      rng = new SeededRNG(raceState.seed ^ 0x9e3779b9);
      simSpeed = 1;
      stopLoop();
      postSnapshot();
      break;
    }
    case 'LOAD_RACE': {
      raceState = msg.payload;
      checkpoints = [];
      coolDownSec = 0;
      rng = new SeededRNG((raceState.seed ^ Math.floor(raceState.elapsedTime * 100)) >>> 0);
      simSpeed = 0;
      ensureLoop();
      postSnapshot();
      break;
    }
    case 'START_RACE': {
      if (!raceState) return;
      raceState.status = 'RACING';
      if (simSpeed === 0) simSpeed = 1;
      ensureLoop();
      postSnapshot();
      break;
    }
    case 'SET_SPEED': {
      simSpeed = msg.payload;
      if (simSpeed > 0) coolDownSpeed = simSpeed;
      if (simSpeed > 0 && raceState?.status === 'RACING') {
        ensureLoop();
      }
      break;
    }
    case 'UPDATE_COMMAND': {
      if (!raceState) return;
      applyDriverCommand(raceState, msg.payload.driverId, msg.payload.patch);
      postSnapshot();
      break;
    }
    case 'SELECT_DRIVER': {
      if (!raceState) return;
      raceState.selectedDriverId = msg.payload;
      postSnapshot();
      break;
    }
    case 'TRIGGER_SC': {
      if (!raceState) return;
      triggerManualSafetyCar(raceState, msg.payload);
      postSnapshot();
      break;
    }
    case 'START_QUALI': {
      if (raceState?.status !== 'PRE_RACE' || raceState.qualified) return;
      beginQualifying(raceState);
      if (simSpeed === 0) simSpeed = 1;
      ensureLoop();
      postSnapshot();
      break;
    }
    case 'QUALI_ORDER': {
      if (!raceState || !orderQuali(raceState, msg.payload)) return;
      postSnapshot();
      break;
    }
    case 'SIMULATE_QUALI': {
      if (!raceState?.quali) return;
      do simulateSegment(raceState);
      while (msg.payload === 'ALL' && raceState.quali.phase === 'BREAK');
      postSnapshot();
      break;
    }
    case 'FORM_GRID': {
      if (!raceState?.quali) return;
      formGrid(raceState, msg.payload);
      postSnapshot();
      break;
    }
    case 'GET_CHECKPOINTS': {
      post({ type: 'CHECKPOINTS', payload: { raceId: raceState?.raceId ?? '', checkpoints } });
      break;
    }
  }
};

post({ type: 'HELLO', version: SIM_PROTOCOL_VERSION });
