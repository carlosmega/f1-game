/**
 * Short per-car history of drawn positions.
 *
 * The sim ticks at 20 Hz and every correction it makes arrives once per tick, so the
 * frame-to-frame displacement of a drawn car carries a 20 Hz ripple. Measuring the direction
 * of travel across one whole tick (about three frames at 60 fps) averages that ripple out,
 * where the last frame alone would turn it into a shaking nose.
 */
export const TRAIL_WINDOW_SEC = 0.052;
const CAPACITY = 8;

export interface MotionTrail {
  x: Float64Array;
  z: Float64Array;
  poseHeading: Float64Array;
  heading: Float64Array;
  age: Float64Array;
  count: number;
}

export interface TrailSample {
  x: number;
  z: number;
  /** Track direction at that position, and the car's own drawn heading there. */
  poseHeading: number;
  heading: number;
}

export function createMotionTrail(): MotionTrail {
  return {
    x: new Float64Array(CAPACITY),
    z: new Float64Array(CAPACITY),
    poseHeading: new Float64Array(CAPACITY),
    heading: new Float64Array(CAPACITY),
    age: new Float64Array(CAPACITY),
    count: 0,
  };
}

export function clearMotionTrail(t: MotionTrail): void {
  t.count = 0;
}

/**
 * Ages the trail by `dtSec`, drops samples older than the window and writes into `out` the
 * oldest one left (the position about one sim tick ago). Returns false when there is none.
 */
export function trailReference(
  t: MotionTrail,
  dtSec: number,
  out: TrailSample,
): boolean {
  let keepFrom = 0;
  for (let i = 0; i < t.count; i++) {
    t.age[i] += dtSec;
    if (t.age[i] > TRAIL_WINDOW_SEC) keepFrom = i + 1;
  }
  // Always keep the newest sample, so slow frame rates fall back to the last frame.
  if (keepFrom >= t.count) keepFrom = Math.max(0, t.count - 1);
  if (keepFrom > 0) {
    for (let i = keepFrom; i < t.count; i++) {
      t.x[i - keepFrom] = t.x[i];
      t.z[i - keepFrom] = t.z[i];
      t.poseHeading[i - keepFrom] = t.poseHeading[i];
      t.heading[i - keepFrom] = t.heading[i];
      t.age[i - keepFrom] = t.age[i];
    }
    t.count -= keepFrom;
  }
  if (t.count === 0) return false;
  out.x = t.x[0];
  out.z = t.z[0];
  out.poseHeading = t.poseHeading[0];
  out.heading = t.heading[0];
  return true;
}

export function pushTrail(
  t: MotionTrail,
  x: number,
  z: number,
  poseHeading: number,
  heading: number,
): void {
  if (t.count === CAPACITY) {
    for (let i = 1; i < CAPACITY; i++) {
      t.x[i - 1] = t.x[i];
      t.z[i - 1] = t.z[i];
      t.poseHeading[i - 1] = t.poseHeading[i];
      t.heading[i - 1] = t.heading[i];
      t.age[i - 1] = t.age[i];
    }
    t.count--;
  }
  const i = t.count++;
  t.x[i] = x;
  t.z[i] = z;
  t.poseHeading[i] = poseHeading;
  t.heading[i] = heading;
  t.age[i] = 0;
}
