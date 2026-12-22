import type { TyreCompound } from './primitives';

/** One physical set of tyres of a car for the weekend. Its wear stays with it. */
export interface TyreSet {
  id: number;
  compound: TyreCompound;
  /** Wear in %, 0 = brand new. */
  wear: number;
  /** Laps done on it. */
  laps: number;
}

/** Knock-out segments; `SQ` is the single short session of a sprint. */
export type QualiSegmentId = 'Q1' | 'Q2' | 'Q3' | 'SQ';

/** How much the driver risks on a fast lap. */
export type QualiPush = 'SAFE' | 'PUSH' | 'LIMIT';

/** GARAGE → OUT (warm-up lap) → FLY (timed lap) → COOL (slow lap, then FLY again) or IN → GARAGE. */
export type QualiCarPhase = 'GARAGE' | 'OUT' | 'FLY' | 'COOL' | 'IN';

export type QualiMistake = 'LIMITS' | 'LOCKUP' | 'CRASH';

export interface QualiCar {
  phase: QualiCarPhase;
  push: QualiPush;
  /** The team decides when to go out and on what (always true for rivals). */
  auto: boolean;
  /** Timed laps left to try in this run. */
  fastLeft: number;
  /** Runs started in this segment. */
  runs: number;
  /** Runs started in the whole session (keeps random draws apart). */
  totalRuns: number;
  /** Fast laps started on the set now fitted since it left the garage. */
  lapsThisRun: number;
  /** Total progress of the start line crossing that ends the current phase. */
  nextLine: number;
  /** Session second from which the car may leave the garage again. */
  readyAt: number;
  best: Partial<Record<QualiSegmentId, number>>;
  /** Compound of the best lap of the current segment. */
  bestOn?: TyreCompound;
  /** Sector times of the lap in progress (or of the last one, until the next starts). */
  sectors: number[];
  /** Own best sectors of the current segment. */
  bestSectors: number[];
  lapStart?: number;
  /** Lap time the current lap is heading for, before traffic, errors and water. */
  paceSec?: number;
  /** Time still to be lost on track because of traffic or an error, seconds. */
  lossSec: number;
  /** Time lost to traffic on the current or last lap. */
  trafficSec: number;
  /** Slow cars already met on this lap. */
  met: string[];
  mistake?: { kind: QualiMistake; at: number; sec: number; done?: boolean };
  /** Result of the last timed lap. */
  last?: { sec: number; status: 'OK' | 'DELETED' | 'ABORTED' | 'LATE' };
  /** Segment in which the car was knocked out. */
  knockedOut?: QualiSegmentId;
  crashed?: boolean;
  /** When this wall means to send the car (session seconds) and how late it leaves the last run. */
  plan: { first: number; lastMargin: number };
}

export interface QualiState {
  segments: QualiSegmentId[];
  /** Index in `segments`. */
  index: number;
  /** READY: waiting for the player to open the pit lane. BREAK: between segments. */
  phase: 'READY' | 'RUNNING' | 'RED' | 'CHECKERED' | 'BREAK' | 'DONE';
  clockSec: number;
  /** Seconds the pit lane has been open since the start of qualifying. */
  runSec: number;
  /** Seconds since the red flag came out. */
  redSec: number;
  /** Laps' worth of rubber laid on the asphalt. */
  rubberLaps: number;
  /** Shower that may arrive: the player sees `at` and `chance`, not `real`. */
  rain?: { at: number; lenSec: number; peak: number; chance: number; real: boolean };
  /** Best sector times of the current segment. */
  sectorBest: number[];
}
