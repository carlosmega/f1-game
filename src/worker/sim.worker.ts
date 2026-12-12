import { runMonteCarloAnalysis } from '../engine/monteCarlo';
import {
  applyDriverCommand,
  createInitialRaceState,
  stepRaceSimulation,
  triggerManualSafetyCar,
  type CreateRaceOptions,
} from '../engine/raceSimulator';
import { SeededRNG } from '../engine/rng';
import { setActiveRoster } from '../engine/teams';
import type {
  DriverDefinition,
  DriverStrategyCommand,
  MonteCarloResult,
  RaceState,
  SimSpeed,
  TeamDefinition,
} from '../engine/types';

export type WorkerInboundMessage =
  | { type: 'SET_ROSTER'; payload: { teams: TeamDefinition[]; drivers: DriverDefinition[] } }
  | { type: 'INIT_RACE'; payload: CreateRaceOptions }
  | { type: 'LOAD_RACE'; payload: RaceState }
  | { type: 'START_RACE' }
  | { type: 'SET_SPEED'; payload: SimSpeed }
  | { type: 'UPDATE_COMMAND'; payload: { driverId: string; patch: Partial<DriverStrategyCommand> } }
  | { type: 'SELECT_DRIVER'; payload: string }
  | { type: 'TRIGGER_SC'; payload: 'SC' | 'VSC' }
  | { type: 'RUN_MONTE_CARLO'; payload: { requestId: string; driverId: string; iterations?: number } };

export type WorkerOutboundMessage =
  | { type: 'STATE_UPDATE'; payload: RaceState }
  | { type: 'MONTE_CARLO_RESULT'; payload: { requestId: string; result: MonteCarloResult } };

let raceState: RaceState | null = null;
let rng = new SeededRNG(2026);
let simSpeed: SimSpeed = 1;
let tickHandle: ReturnType<typeof setInterval> | null = null;

const TICK_MS = 50; // 20 Hz simulation tick -> ultra-smooth interpolation in 3D & 2D

function postState(): void {
  if (!raceState) return;
  const msg: WorkerOutboundMessage = { type: 'STATE_UPDATE', payload: raceState };
  self.postMessage(msg);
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
    if (!raceState || raceState.status !== 'RACING' || simSpeed === 0) return;

    // Sub-stepping at high speeds (4x / 16x) keeps physics accurate without huge dt jumps
    const totalSimSec = (TICK_MS / 1000) * simSpeed;
    const subSteps = simSpeed >= 16 ? 4 : simSpeed >= 4 ? 2 : 1;
    const subDt = totalSimSec / subSteps;

    for (let i = 0; i < subSteps; i++) {
      const updated = stepRaceSimulation(raceState, subDt, rng);
      raceState = updated;
      if (updated.status === 'FINISHED') {
        simSpeed = 0;
        break;
      }
    }

    postState();
  }, TICK_MS);
}

self.onmessage = (event: MessageEvent<WorkerInboundMessage>) => {
  const msg = event.data;

  switch (msg.type) {
    case 'SET_ROSTER': {
      setActiveRoster(msg.payload.teams, msg.payload.drivers);
      break;
    }
    case 'INIT_RACE': {
      raceState = createInitialRaceState(msg.payload);
      rng = new SeededRNG(raceState.seed ^ 0x9e3779b9);
      simSpeed = 1;
      stopLoop();
      postState();
      break;
    }
    case 'LOAD_RACE': {
      raceState = msg.payload;
      rng = new SeededRNG((raceState.seed ^ Math.floor(raceState.elapsedTime * 100)) >>> 0);
      simSpeed = 0;
      ensureLoop();
      postState();
      break;
    }
    case 'START_RACE': {
      if (!raceState) return;
      raceState.status = 'RACING';
      if (simSpeed === 0) simSpeed = 1;
      ensureLoop();
      postState();
      break;
    }
    case 'SET_SPEED': {
      simSpeed = msg.payload;
      if (simSpeed > 0 && raceState?.status === 'RACING') {
        ensureLoop();
      }
      break;
    }
    case 'UPDATE_COMMAND': {
      if (!raceState) return;
      applyDriverCommand(raceState, msg.payload.driverId, msg.payload.patch);
      postState();
      break;
    }
    case 'SELECT_DRIVER': {
      if (!raceState) return;
      raceState.selectedDriverId = msg.payload;
      postState();
      break;
    }
    case 'TRIGGER_SC': {
      if (!raceState) return;
      triggerManualSafetyCar(raceState, msg.payload);
      postState();
      break;
    }
    case 'RUN_MONTE_CARLO': {
      if (!raceState) return;
      const result = runMonteCarloAnalysis(
        raceState,
        msg.payload.driverId,
        msg.payload.iterations ?? 240
      );
      const out: WorkerOutboundMessage = {
        type: 'MONTE_CARLO_RESULT',
        payload: { requestId: msg.payload.requestId, result },
      };
      self.postMessage(out);
      break;
    }
  }
};
