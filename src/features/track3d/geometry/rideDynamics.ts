/**
 * How the body rides on its suspension, on top of the squat, dive and lean of
 * `carBodyDynamics.ts`. Film of a Formula 1 car is never perfectly smooth:
 *
 * - Downforce presses the car lower the faster it goes, the nose a touch more than the tail.
 * - The road is not flat, so the body bobs and nods gently all the time.
 * - Kerbs are ridged: a wheel on one shakes that side of the car.
 *
 * The motion is slow enough (under 8 Hz) to read as movement at 60 fps instead of flicker, and
 * it is only ever vertical: nothing here moves the car sideways or turns its nose.
 */

export interface RideState {
  /** Metres of road covered, at one real second per drawn second whatever the race speed. */
  road: number;
  /** Phase of the kerb's ridges (rad). */
  ridge: number;
  heave: number;
  heaveVel: number;
  nod: number;
  nodVel: number;
  /** How firmly a wheel is on a kerb, eased; signed towards the car's +lane side. */
  kerb: number;
}

export interface RideOffsets {
  /** Body height over its resting place (real metres; negative is lower). */
  heave: number;
  /** Extra pitch (rad, nose down positive). */
  pitch: number;
  /** Extra roll (rad), positive lifting the side a +lane kerb is on. */
  roll: number;
}

export const RIDE = {
  /** Aero squat at 330 km/h (m). */
  squat: 0.016,
  /** Nose-down rake it brings (rad). */
  rake: 0.0022,
  /** Tallest swell of an ordinary bit of road (m), before the suspension filters it. */
  bump: 0.0055,
  nod: 0.0016,
  /** Shake of a wheel fully on a kerb. */
  kerbHeave: 0.007,
  kerbRoll: 0.0075,
  /** The side on the kerb also sits a little higher (rad). */
  kerbLift: 0.006,
  stiffness: 520,
  damping: 21,
} as const;

/** Ridges per second a kerb can shake the car at before a 60 fps picture starts to alias. */
const MAX_RIDGE_HZ = 8;
const RIDGE_M = 2.4;

export function createRide(seed = 0): RideState {
  return { road: seed * 137.3, ridge: seed, heave: 0, heaveVel: 0, nod: 0, nodVel: 0, kerb: 0 };
}

/** Unevenness of the road, −1..1: long swells and shorter ripples that never line up. */
export function roadSwell(metres: number): number {
  return (
    Math.sin(metres * 0.071) * 0.42 +
    Math.sin(metres * 0.173 + 1.7) * 0.33 +
    Math.sin(metres * 0.391 + 4.1) * 0.25
  );
}

/**
 * Share (0..1) of a tyre that is on the kerb.
 * @param lane drawn lateral position of the car (world units, + to the right vector)
 * @param edge where the kerb begins, from the centreline
 * @param halfTrack from the car's middle to its wheels
 */
export function kerbContact(lane: number, edge: number, halfTrack: number, weightL: number, weightR: number): number {
  const over = Math.abs(lane) + halfTrack - edge;
  if (over <= 0) return 0;
  const weight = lane > 0 ? weightR : weightL;
  if (weight < 0.15) return 0;
  return Math.sign(lane) * Math.min(1, over / 0.3) * Math.min(1, weight * 1.6);
}

/** Moves the ride on by `dt` drawn seconds and writes this frame's offsets to `out`. */
export function stepRide(s: RideState, speedKmh: number, kerb: number, dt: number, out: RideOffsets): RideOffsets {
  const v = Math.max(0, speedKmh) / 3.6;
  const pace = Math.min(1.1, speedKmh / 330);
  if (dt > 0) {
    s.road += v * dt;
    s.ridge += Math.PI * 2 * Math.min(MAX_RIDGE_HZ, v / RIDGE_M) * dt;
    s.kerb += (kerb - s.kerb) * (1 - Math.exp(-dt * 14));
    // A stopped car sits still; the faster it goes the harder the same bump hits.
    const live = Math.min(1, v / 25);
    const front = roadSwell(s.road);
    const rear = roadSwell(s.road - 3.4);
    const heaveTo = ((front + rear) / 2) * RIDE.bump * live;
    const nodTo = (rear - front) * RIDE.nod * live;
    const steps = Math.max(1, Math.ceil(dt * 120));
    const h = dt / steps;
    for (let i = 0; i < steps; i++) {
      s.heaveVel += ((heaveTo - s.heave) * RIDE.stiffness - s.heaveVel * RIDE.damping) * h;
      s.heave += s.heaveVel * h;
      s.nodVel += ((nodTo - s.nod) * RIDE.stiffness - s.nodVel * RIDE.damping) * h;
      s.nod += s.nodVel * h;
    }
  }
  const press = pace * pace;
  const shake = Math.sin(s.ridge);
  const on = Math.abs(s.kerb);
  out.heave = s.heave - RIDE.squat * press + on * RIDE.kerbHeave * shake;
  out.pitch = s.nod + RIDE.rake * press;
  out.roll = s.kerb * (RIDE.kerbLift + RIDE.kerbRoll * 0.5 * Math.sin(s.ridge + 1.1));
  return out;
}
