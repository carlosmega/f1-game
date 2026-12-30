/**
 * The people behind the TV pictures: a helicopter that flies its own path and an operator who
 * chases the car with a long lens, always a moment late.
 */

export interface PanState {
  /** Turning rate of the pan the operator has settled into (rad/s). */
  rate: number;
  /** Angle the car has run ahead of the middle of the frame (rad). */
  slip: number;
}

/** How quickly an operator matches a new panning speed, and brings the car back (1/s). */
const PAN_MATCH = 7;
const PAN_RECENTER = 2.6;

export function createPan(): PanState {
  return { rate: 0, slip: 0 };
}

/**
 * Lag of the pan. A steady pan keeps the car centred; when the car speeds past, brakes or turns,
 * the picture falls behind (or overshoots) for a moment and then recovers.
 * @param rate angular speed of the car seen from the camera (rad/s)
 * @param limit furthest the car may stray from the middle (rad)
 * @returns the slip: how far ahead of the frame's centre the car now is, along its travel
 */
export function stepPan(s: PanState, rate: number, limit: number, dt: number): number {
  if (!(dt > 0) || !Number.isFinite(rate)) return s.slip;
  let left = Math.min(dt, 0.1);
  while (left > 1e-6) {
    const h = Math.min(1 / 120, left);
    s.slip += (rate - s.rate - s.slip * PAN_RECENTER) * h;
    s.rate += (rate - s.rate) * PAN_MATCH * h;
    left -= h;
  }
  // Soft end stop: a professional never loses the car.
  s.slip = Math.max(-limit, Math.min(limit, s.slip));
  return s.slip;
}

/** The pan on air after a cut: the operator was already following the car. */
export function settlePan(s: PanState, rate: number): void {
  s.rate = Number.isFinite(rate) ? rate : 0;
  s.slip = 0;
}

export interface HeliState {
  ready: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vz: number;
  /** Smoothed direction of travel of the car below (unit vector). */
  dirX: number;
  dirZ: number;
}

export interface HeliShot {
  /** Distance over the ground from the car, and height above it (world units). */
  radius: number;
  height: number;
  /** Side of the car it films from: 0 straight behind, ±π/2 abeam (rad). */
  swing: number;
}

export function createHeli(): HeliState {
  return { ready: false, x: 0, y: 0, z: 0, vx: 0, vz: 0, dirX: 0, dirZ: 1 };
}

/**
 * Where the helicopter flies. Over an open circuit it stays out to the side and uses a long
 * lens; between buildings it has to climb and look more steeply down.
 */
export function heliShot(time: number, confined: boolean, duel: number): HeliShot {
  // Mostly at three quarters on one side, crossing behind the car now and then to the other.
  const swing = Math.tanh(Math.sin(time * 0.061 + 0.9) * 2) * 1.05 + Math.sin(time * 0.023) * 0.15;
  const closer = 1 - 0.1 * duel;
  return confined
    ? { radius: 28 * closer, height: 52 * closer, swing }
    : { radius: 56 * closer, height: 33 * closer, swing };
}

/** Time the pilot takes to come round to a new course (s). */
const HELI_TURN_SEC = 2.2;
/** How eagerly the machine closes on its place (rad/s), and how far from it it may drift. */
const HELI_PULL = 1.7;
const HELI_MAX_DRIFT = 18;

/**
 * Flies the helicopter towards its place behind the car. It has its own weight, so braking and
 * corners show as the car moving in the picture instead of the whole world turning around it.
 * @param hurry how much faster than real time the race runs (1 or more)
 */
export function stepHeli(
  s: HeliState,
  car: { x: number; y: number; z: number; heading: number; vx: number; vz: number },
  shot: HeliShot,
  dt: number,
  hurry = 1
): void {
  const hx = Math.sin(car.heading);
  const hz = Math.cos(car.heading);
  if (!s.ready) {
    s.dirX = hx;
    s.dirZ = hz;
  } else {
    const k = 1 - Math.exp((-Math.min(dt, 0.1) * hurry) / HELI_TURN_SEC);
    let dx = s.dirX + (hx - s.dirX) * k;
    let dz = s.dirZ + (hz - s.dirZ) * k;
    const len = Math.hypot(dx, dz);
    // Facing exactly the other way (a spin): keep the course.
    if (len > 0.05) {
      dx /= len;
      dz /= len;
      s.dirX = dx;
      s.dirZ = dz;
    }
  }
  const c = Math.cos(shot.swing);
  const n = Math.sin(shot.swing);
  const x = car.x - (s.dirX * c - s.dirZ * n) * shot.radius;
  const y = car.y + shot.height;
  const z = car.z - (s.dirZ * c + s.dirX * n) * shot.radius;
  if (!s.ready || Math.hypot(x - s.x, z - s.z) > 160) {
    s.ready = true;
    s.x = x;
    s.y = y;
    s.z = z;
    s.vx = car.vx;
    s.vz = car.vz;
    return;
  }
  // A mass that matches the car's speed and eases back to its place: on a straight it holds
  // station, and only braking, launching and turning open a gap.
  const w = HELI_PULL * hurry;
  const step = Math.min(dt, 0.1);
  const n2 = Math.max(1, Math.ceil(step * 60));
  const h = step / n2;
  // The place moves with the car during the frame.
  let px = x - car.vx * step;
  let pz = z - car.vz * step;
  for (let i = 0; i < n2; i++) {
    px += car.vx * h;
    pz += car.vz * h;
    s.vx += ((px - s.x) * w * w + (car.vx - s.vx) * 2 * w) * h;
    s.vz += ((pz - s.z) * w * w + (car.vz - s.vz) * 2 * w) * h;
    s.x += s.vx * h;
    s.z += s.vz * h;
  }
  s.y += (y - s.y) * (1 - Math.exp(-step * hurry * 0.8));
  const gap = Math.hypot(x - s.x, z - s.z);
  if (gap > HELI_MAX_DRIFT) {
    s.x = x + ((s.x - x) * HELI_MAX_DRIFT) / gap;
    s.z = z + ((s.z - z) * HELI_MAX_DRIFT) / gap;
  }
}

/** Height of the picture (world units, at the car) in a helicopter shot. */
export function heliFrame(aspect: number, duel: number, duelSepM: number): number {
  const room = 1 + duel * Math.min(0.45, 0.1 + duelSepM * 0.022);
  return Math.max(16.5, 12 / Math.max(0.3, aspect)) * room;
}

/** Diameter of the lens's opening, in world units: TV box lenses are as wide as a hand. */
const APERTURE = 0.07;

/** Blur, as a share of the picture's height, of something infinitely far behind the focus. */
export function lensBlur(frameHeight: number): number {
  return frameHeight > 0 ? Math.min(0.0075, APERTURE / frameHeight) : 0;
}

/**
 * How much hot air over the track bends a long shot, 0..1. It needs sun on a dry road.
 */
export function hotAir(trackTemp: number, wetness: number, night: boolean): number {
  if (night) return 0;
  return Math.max(0, Math.min(1, (trackTemp - 18) / 24)) * Math.max(0, 1 - wetness * 6);
}
