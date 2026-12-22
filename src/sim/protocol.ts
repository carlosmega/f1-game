import type { CreateRaceOptions } from '../domain/race/raceSimulator';
import type { QualiOrder } from '../domain/quali/qualifying';
import type { PlannedStop } from '../domain/strategy/debrief';
import type {
  CarState,
  DriverStrategyCommand,
  MonteCarloResult,
  RaceState,
  SimSpeed,
} from '../domain/types';

/** Bump when message shapes change so stale workers (old PWA cache) can be detected. */
export const SIM_PROTOCOL_VERSION = 4;

/** Simulation tick: 20 Hz. */
export const TICK_MS = 50;
/** A full UI snapshot is sent every N ticks (5 Hz), plus immediately on discrete changes. */
export const SNAPSHOT_EVERY_TICKS = 4;

/**
 * Lightweight per-tick view of the race for the 3D/2D renderers (read by ref at 60 fps).
 * Excludes the heavy, slowly-changing parts (per-lap telemetry, event log, roster, forecast).
 * A full RaceState is structurally a valid RaceFrame.
 */
export type CarFrame = Omit<
  CarState,
  'telemetry' | 'aiPlannedPitLaps' | 'aiNextCompounds' | 'usedDryCompounds' | 'stints' | 'tyreSets'
>;
export interface RaceFrame
  extends Omit<RaceState, 'cars' | 'events' | 'roster' | 'forecast' | 'chronicle'> {
  cars: CarFrame[];
}

export function toRaceFrame(state: RaceState): RaceFrame {
  const { events: _e, roster: _r, forecast: _f, chronicle: _c, cars, ...rest } = state;
  return {
    ...rest,
    cars: cars.map(
      ({
        telemetry: _t,
        aiPlannedPitLaps: _p,
        aiNextCompounds: _n,
        usedDryCompounds: _u,
        stints: _s,
        tyreSets: _ts,
        ...car
      }) => car
    ),
  };
}

// ---- Race worker -------------------------------------------------------------------------

export type SimInbound =
  | { type: 'INIT_RACE'; payload: CreateRaceOptions }
  | { type: 'LOAD_RACE'; payload: RaceState }
  | { type: 'START_RACE' }
  | { type: 'SET_SPEED'; payload: SimSpeed }
  | { type: 'UPDATE_COMMAND'; payload: { driverId: string; patch: Partial<DriverStrategyCommand> } }
  | { type: 'SELECT_DRIVER'; payload: string }
  | { type: 'TRIGGER_SC'; payload: 'SC' | 'VSC' }
  | { type: 'GET_CHECKPOINTS' }
  /** Plays qualifying for the race on the grid. */
  | { type: 'START_QUALI' }
  | { type: 'QUALI_ORDER'; payload: QualiOrder }
  /** Plays the current segment, or everything left, at once. */
  | { type: 'SIMULATE_QUALI'; payload: 'SEGMENT' | 'ALL' }
  /** Closes qualifying and forms the grid (driver id → starting tyre set). */
  | { type: 'FORM_GRID'; payload: Record<string, number> };

export type SimOutbound =
  | { type: 'HELLO'; version: number }
  /** 20 Hz: positions/speeds for renderers. */
  | { type: 'FRAME'; payload: RaceFrame }
  /** ~5 Hz and on discrete changes: full state for the React UI. */
  | { type: 'SNAPSHOT'; payload: RaceState }
  /** One copy of the race per lap, for the post-race debrief. */
  | { type: 'CHECKPOINTS'; payload: { raceId: string; checkpoints: RaceState[] } };

// ---- Monte Carlo worker ------------------------------------------------------------------

export type McInbound = {
  type: 'RUN';
  payload: { requestId: number; state: RaceState; driverId: string; iterations: number };
};

export type McOutbound =
  | { type: 'RESULT'; payload: { requestId: number; result: MonteCarloResult } }
  | { type: 'ERROR'; payload: { requestId: number; message: string } };

// ---- Debrief workers ---------------------------------------------------------------------

export type DebriefInbound =
  | { type: 'INIT'; payload: { checkpoint: RaceState; final: RaceState; driverId: string } }
  | { type: 'RUN'; payload: { jobId: number; stops: PlannedStop[]; seed: number } };

export type DebriefOutbound =
  | { type: 'RESULT'; payload: { jobId: number; position: number } }
  | { type: 'ERROR'; payload: { jobId: number; message: string } };
