import type { CreateRaceOptions } from '../domain/race/raceSimulator';
import type {
  DriverStrategyCommand,
  MonteCarloResult,
  RaceState,
  SimSpeed,
} from '../domain/types';
import type { QualiOrder } from '../domain/quali/qualifying';
import { FrameInterpolator } from './frameInterpolator';
import {
  SIM_PROTOCOL_VERSION,
  type McInbound,
  type McOutbound,
  type RaceFrame,
  type SimInbound,
  type SimOutbound,
} from './protocol';

type SnapshotListener = (state: RaceState) => void;

/**
 * Typed client for the simulation workers.
 *
 * Two channels:
 * - `latestFrame` is updated at 20 Hz and is meant to be read by ref inside animation loops
 *   (Three.js useFrame, Canvas rAF) without causing React renders. Car positions should come
 *   from `renderLapProgress()`, which interpolates between frames for smooth motion.
 * - `subscribe()` listeners get full snapshots at ~5 Hz and on discrete race changes; that is
 *   what drives the React UI.
 *
 * Monte Carlo runs in its own worker so analysis never pauses the race. Starting a new
 * analysis cancels the previous one (its promise resolves to `null`).
 */
export class SimWorkerClient {
  private simWorker: Worker;
  private mcWorker: Worker | null = null;
  private listeners = new Set<SnapshotListener>();
  private mcPending: { requestId: number; resolve: (r: MonteCarloResult | null) => void } | null = null;
  private mcCounter = 0;
  private checkpointWaiters: Array<(checkpoints: RaceState[]) => void> = [];

  /** Last full snapshot (UI rate). */
  public latestState: RaceState | null = null;
  /** Last frame (tick rate). Always at least as fresh as `latestState`. */
  public latestFrame: RaceFrame | null = null;
  private interpolator = new FrameInterpolator();
  private lastSyncMs = -Infinity;

  constructor() {
    this.simWorker = new Worker(new URL('./sim.worker.ts', import.meta.url), { type: 'module' });
    this.simWorker.onmessage = (event: MessageEvent<SimOutbound>) => {
      const msg = event.data;
      switch (msg.type) {
        case 'FRAME':
          this.latestFrame = msg.payload;
          this.interpolator.push(msg.payload, performance.now());
          break;
        case 'SNAPSHOT':
          this.latestFrame = msg.payload;
          this.interpolator.push(msg.payload, performance.now());
          this.latestState = msg.payload;
          this.listeners.forEach((fn) => fn(msg.payload));
          break;
        case 'CHECKPOINTS':
          this.checkpointWaiters.splice(0).forEach((resolve) => resolve(msg.payload.checkpoints));
          break;
        case 'HELLO':
          if (msg.version !== SIM_PROTOCOL_VERSION) {
            console.warn(
              `[sim] protocol mismatch: worker v${msg.version}, client v${SIM_PROTOCOL_VERSION}. Reload to update.`
            );
          }
          break;
      }
    };
  }

  /**
   * Advances the interpolation clock once per rendered frame so every car and the camera
   * sample the exact same simulation instant.
   */
  syncRenderClock(nowMs = performance.now()): void {
    this.interpolator.advance(nowMs);
    this.lastSyncMs = nowMs;
  }

  private maybeAdvance(): void {
    const now = performance.now();
    if (now - this.lastSyncMs > 4) {
      this.interpolator.advance(now);
      this.lastSyncMs = now;
    }
  }

  /**
   * Smooth lap progress (0–1) of a car for the current display frame. Renderers must use this
   * for positions instead of `latestFrame.cars[i].lapProgress`, which only changes at 20 Hz.
   */
  renderLapProgress(driverId: string): number | undefined {
    this.maybeAdvance();
    return this.interpolator.lapProgressOf(driverId);
  }

  /**
   * Smooth simulated lateral offset (world metres from centreline, +right) for the current frame.
   */
  renderLane(driverId: string): number | undefined {
    this.maybeAdvance();
    return this.interpolator.laneOf(driverId);
  }

  /**
   * Smooth simulated lateral deviation from the base racing line (world metres, +right).
   */
  renderDev(driverId: string): number | undefined {
    this.maybeAdvance();
    return this.interpolator.devOf(driverId);
  }

  private post(msg: SimInbound): void {
    this.simWorker.postMessage(msg);
  }

  subscribe(listener: SnapshotListener): () => void {
    this.listeners.add(listener);
    if (this.latestState) listener(this.latestState);
    return () => {
      this.listeners.delete(listener);
    };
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

  startQualifying(): void {
    this.post({ type: 'START_QUALI' });
  }

  orderQuali(order: QualiOrder): void {
    this.post({ type: 'QUALI_ORDER', payload: order });
  }

  simulateQuali(scope: 'SEGMENT' | 'ALL'): void {
    this.post({ type: 'SIMULATE_QUALI', payload: scope });
  }

  formGrid(startSets: Record<string, number>): void {
    this.post({ type: 'FORM_GRID', payload: startSets });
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

  /** The per-lap copies of the current race (empty for a race loaded after its finish). */
  getCheckpoints(): Promise<RaceState[]> {
    return new Promise((resolve) => {
      this.checkpointWaiters.push(resolve);
      this.post({ type: 'GET_CHECKPOINTS' });
    });
  }

  /**
   * Runs a Monte Carlo analysis on the latest snapshot. Resolves to `null` if superseded by a
   * newer request or if no race is loaded yet.
   */
  runMonteCarlo(driverId: string, iterations = 240): Promise<MonteCarloResult | null> {
    const state = this.latestState;
    if (!state) return Promise.resolve(null);

    this.cancelMonteCarlo();
    const worker = this.ensureMcWorker();
    const requestId = ++this.mcCounter;

    return new Promise((resolve) => {
      this.mcPending = { requestId, resolve };
      const msg: McInbound = { type: 'RUN', payload: { requestId, state, driverId, iterations } };
      worker.postMessage(msg);
    });
  }

  /** Cancels an in-flight Monte Carlo analysis (terminates its worker). */
  cancelMonteCarlo(): void {
    if (!this.mcPending) return;
    this.mcPending.resolve(null);
    this.mcPending = null;
    this.mcWorker?.terminate();
    this.mcWorker = null;
  }

  private ensureMcWorker(): Worker {
    if (this.mcWorker) return this.mcWorker;
    const worker = new Worker(new URL('./mc.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (event: MessageEvent<McOutbound>) => {
      const msg = event.data;
      const pending = this.mcPending;
      if (!pending || pending.requestId !== msg.payload.requestId) return;
      this.mcPending = null;
      if (msg.type === 'RESULT') {
        pending.resolve(msg.payload.result);
      } else {
        console.error('[sim] Monte Carlo failed:', msg.payload.message);
        pending.resolve(null);
      }
    };
    this.mcWorker = worker;
    return worker;
  }

  dispose(): void {
    this.cancelMonteCarlo();
    this.listeners.clear();
    this.simWorker.terminate();
    this.mcWorker?.terminate();
  }
}
