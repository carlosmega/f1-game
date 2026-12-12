import type { CreateRaceOptions } from '../engine/raceSimulator';
import { setActiveRoster } from '../engine/teams';
import type {
  DriverDefinition,
  DriverStrategyCommand,
  MonteCarloResult,
  RaceState,
  SimSpeed,
  TeamDefinition,
} from '../engine/types';
import type { WorkerInboundMessage, WorkerOutboundMessage } from './sim.worker';

type StateListener = (state: RaceState) => void;

/**
 * Typed client controller communicating with the dedicated Simulation Web Worker.
 * Keeps a mutable latestStateRef so Three.js useFrame and 2D Canvas can read positions
 * at 60fps without causing React re-renders inside animation loops.
 */
export class SimWorkerClient {
  private worker: Worker;
  private listeners = new Set<StateListener>();
  private pendingMonteCarlo = new Map<string, (result: MonteCarloResult) => void>();
  public latestState: RaceState | null = null;
  private reqCounter = 0;

  constructor() {
    this.worker = new Worker(new URL('./sim.worker.ts', import.meta.url), {
      type: 'module',
    });

    this.worker.onmessage = (event: MessageEvent<WorkerOutboundMessage>) => {
      const msg = event.data;
      if (msg.type === 'STATE_UPDATE') {
        this.latestState = msg.payload;
        this.listeners.forEach((fn) => fn(msg.payload));
      } else if (msg.type === 'MONTE_CARLO_RESULT') {
        const resolver = this.pendingMonteCarlo.get(msg.payload.requestId);
        if (resolver) {
          this.pendingMonteCarlo.delete(msg.payload.requestId);
          resolver(msg.payload.result);
        }
      }
    };
  }

  private post(msg: WorkerInboundMessage): void {
    this.worker.postMessage(msg);
  }

  subscribe(listener: StateListener): () => void {
    this.listeners.add(listener);
    if (this.latestState) {
      listener(this.latestState);
    }
    return () => {
      this.listeners.delete(listener);
    };
  }

  setRoster(teams: TeamDefinition[], drivers: DriverDefinition[]): void {
    setActiveRoster(teams, drivers);
    this.post({ type: 'SET_ROSTER', payload: { teams, drivers } });
  }

  initRace(options: CreateRaceOptions): void {
    this.post({ type: 'INIT_RACE', payload: options });
  }

  loadRace(state: RaceState): void {
    this.post({ type: 'LOAD_RACE', payload: state });
  }

  startRace(): void {
    this.post({ type: 'START_RACE' });
  }

  setSpeed(speed: SimSpeed): void {
    this.post({ type: 'SET_SPEED', payload: speed });
  }

  updateCommand(driverId: string, patch: Partial<DriverStrategyCommand>): void {
    this.post({ type: 'UPDATE_COMMAND', payload: { driverId, patch } });
  }

  selectDriver(driverId: string): void {
    this.post({ type: 'SELECT_DRIVER', payload: driverId });
  }

  triggerSafetyCar(type: 'SC' | 'VSC'): void {
    this.post({ type: 'TRIGGER_SC', payload: type });
  }

  runMonteCarlo(driverId: string, iterations = 240): Promise<MonteCarloResult> {
    const requestId = `mc-${++this.reqCounter}-${Date.now()}`;
    return new Promise((resolve) => {
      this.pendingMonteCarlo.set(requestId, resolve);
      this.post({
        type: 'RUN_MONTE_CARLO',
        payload: { requestId, driverId, iterations },
      });
    });
  }

  dispose(): void {
    this.listeners.clear();
    this.pendingMonteCarlo.clear();
    this.worker.terminate();
  }
}
