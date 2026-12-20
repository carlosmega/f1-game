import { TICK_MS, type RaceFrame } from './protocol';

interface BufferedFrame {
  /** Simulation time of the frame (seconds). */
  t: number;
  /** Wall-clock arrival (ms). */
  arrival: number;
  progress: Map<string, number>;
  lane: Map<string, number>;
  dev: Map<string, number>;
}

const TICK_S = TICK_MS / 1000;
/** Render this many ticks behind the newest frame so there are always two frames to blend. */
const DELAY_TICKS = 2;
const MAX_FRAMES = 10;
/** A per-tick jump larger than this (in laps) is a teleport, not motion: don't blend it. */
const TELEPORT_LAPS = 0.2;
/** A per-tick lateral jump larger than this (in metres) is a teleport, not motion. */
const TELEPORT_LANE_M = 6.0;

/** Tangent at a knot between two segment slopes; zero at a turning point (no overshoot). */
function monotoneTangent(s0: number, s1: number): number {
  if (s0 * s1 <= 0) return 0;
  // Harmonic mean: always within [0, 3·min(s0, s1)], the Fritsch–Carlson bound.
  return (2 * s0 * s1) / (s0 + s1);
}

/**
 * Turns the 20 Hz simulation frames into smooth per-render-frame car positions.
 *
 * Renderers must not extrapolate from the newest frame (guessing ahead and then being pulled
 * back to stale data makes cars advance in a 20 Hz sawtooth, most visible in corners). Instead
 * this keeps a short history and plays it back slightly in the past: a render clock in
 * simulation time runs `DELAY_TICKS` behind the newest frame and positions are linearly
 * interpolated (cubic, monotone) between the two frames that bracket it. Both end-points are real simulation
 * results, so motion is continuous at any display refresh rate and any sim speed.
 */
export class FrameInterpolator {
  private frames: BufferedFrame[] = [];
  private renderT: number | null = null;
  private lastNow = 0;
  /** Simulation seconds per wall second, measured from consecutive frames. */
  private rate = 1;

  push(frame: RaceFrame, nowMs: number): void {
    const progress = new Map<string, number>();
    const lane = new Map<string, number>();
    const dev = new Map<string, number>();
    for (const car of frame.cars) {
      progress.set(car.driverId, car.totalProgress);
      if (car.simLane !== undefined && Number.isFinite(car.simLane)) {
        lane.set(car.driverId, car.simLane);
      }
      if (car.simDev !== undefined && Number.isFinite(car.simDev)) {
        dev.set(car.driverId, car.simDev);
      }
    }

    const last = this.frames[this.frames.length - 1];
    if (last) {
      const dt = frame.elapsedTime - last.t;
      if (dt < 0 || dt > 120) {
        // New race, loaded save or huge skip: start over.
        this.frames = [];
        this.renderT = null;
      } else if (dt < 1e-9) {
        // Same sim instant (paused, or a snapshot triggered by a command): refresh in place.
        last.progress = progress;
        last.lane = lane;
        last.dev = dev;
        return;
      } else {
        this.rate = Math.min(64, Math.max(0.05, dt / TICK_S));
      }
    }

    this.frames.push({ t: frame.elapsedTime, arrival: nowMs, progress, lane, dev });
    if (this.frames.length > MAX_FRAMES) this.frames.shift();
  }

  /** Advances the render clock to `nowMs`. Idempotent within a display frame. */
  advance(nowMs: number): void {
    const latest = this.frames[this.frames.length - 1];
    if (!latest) return;

    // Where the simulation "is" right now, assuming it keeps ticking; capped at one tick so a
    // paused or stalled worker doesn't make us run off the end of the buffer.
    const sinceArrival = Math.min(Math.max(0, nowMs - latest.arrival) / 1000, TICK_S);
    const target = latest.t + sinceArrival * this.rate - DELAY_TICKS * TICK_S * this.rate;

    if (this.renderT === null) {
      this.renderT = target;
    } else {
      const dt = Math.min(Math.max(0, nowMs - this.lastNow), 100) / 1000;
      const err = target - this.renderT;
      if (Math.abs(err) > Math.max(3, 10 * TICK_S * this.rate)) {
        this.renderT = target;
      } else {
        // Free-run at the sim rate, with a gentle correction so clock drift and message jitter
        // never accumulate. Never step backwards.
        this.renderT += Math.max(0, dt * this.rate + err * Math.min(1, dt * 2));
      }
    }
    this.lastNow = nowMs;
    this.renderT = Math.min(latest.t, Math.max(this.frames[0].t, this.renderT));
  }

  private sampleMonotone(
    driverId: string,
    getMap: (f: BufferedFrame) => Map<string, number>,
    teleportLim: number
  ): number | undefined {
    const frames = this.frames;
    const n = frames.length;
    if (n === 0) return undefined;
    const t = this.renderT ?? frames[n - 1].t;

    let hi = n - 1;
    while (hi > 0 && frames[hi - 1].t >= t) hi--;
    const b = frames[hi];
    const pb = getMap(b).get(driverId);
    if (pb === undefined || hi === 0 || t >= b.t) return pb;

    const a = frames[hi - 1];
    const pa = getMap(a).get(driverId);
    if (pa === undefined || Math.abs(pb - pa) > teleportLim) return pb;
    const h = b.t - a.t;
    const u = Math.min(1, Math.max(0, (t - a.t) / h));

    // Cubic Hermite with monotone (Fritsch–Carlson) tangents from the neighbouring frames:
    // velocity is continuous across ticks and never overshoots.
    const slope = (pb - pa) / h;
    const before = hi >= 2 ? frames[hi - 2] : null;
    const after = hi + 1 < n ? frames[hi + 1] : null;
    const p0 = before ? getMap(before).get(driverId) : undefined;
    const p3 = after ? getMap(after).get(driverId) : undefined;
    const slopePrev =
      before && p0 !== undefined && Math.abs(pa - p0) <= teleportLim ? (pa - p0) / (a.t - before.t) : slope;
    const slopeNext =
      after && p3 !== undefined && Math.abs(p3 - pb) <= teleportLim ? (p3 - pb) / (after.t - b.t) : slope;
    const ma = monotoneTangent(slopePrev, slope);
    const mb = monotoneTangent(slope, slopeNext);
    const u2 = u * u;
    const u3 = u2 * u;
    return (
      (2 * u3 - 3 * u2 + 1) * pa +
      (u3 - 2 * u2 + u) * h * ma +
      (-2 * u3 + 3 * u2) * pb +
      (u3 - u2) * h * mb
    );
  }

  /** Interpolated total race progress (laps, can be negative on the grid). */
  totalProgressOf(driverId: string): number | undefined {
    return this.sampleMonotone(driverId, (f) => f.progress, TELEPORT_LAPS);
  }

  /** Interpolated simulated lateral offset (world metres from centreline, +right). */
  laneOf(driverId: string): number | undefined {
    return this.sampleMonotone(driverId, (f) => f.lane, TELEPORT_LANE_M);
  }

  /** Interpolated lateral deviation from the base racing line (world metres, +right). */
  devOf(driverId: string): number | undefined {
    return this.sampleMonotone(driverId, (f) => f.dev, TELEPORT_LANE_M);
  }

  /** Interpolated lap progress in [0, 1). */
  lapProgressOf(driverId: string): number | undefined {
    const total = this.totalProgressOf(driverId);
    return total === undefined ? undefined : ((total % 1) + 1) % 1;
  }
}
