/**
 * Sprung body motion for the drawn cars.
 *
 * The chassis pitch and roll are underdamped springs (stiffness 68, damping 10.8,
 * so about 0.65 of critical damping). They are driven by the acceleration the car
 * actually shows on screen: the speed change for pitch, and speed × the rate at
 * which the drawn nose turns for roll. A spring settles with a small overshoot,
 * so a car squats, dives and leans with a little bounce instead of easing into a
 * fixed tilt. Impacts kick the spring's velocity, which gives a brief jolt.
 */

export interface BodySpringState {
  pitch: number;
  pitchVel: number;
  roll: number;
  rollVel: number;
}

export const BODY_SPRING = {
  stiffness: 68,
  damping: 10.8,
  /** Nose-down pitch (rad) per m/s² of braking; an F1 car's stiff suspension keeps this small. */
  pitchPerAccel: 0.0006,
  /** Body roll (rad) per m/s² of lateral acceleration. */
  rollPerLatAccel: 0.0011,
  maxPitch: 0.036,
  maxRoll: 0.066,
  /** Accelerations beyond this (m/s², about 6 g) are clipped before driving the spring. */
  maxAccel: 60,
  maxSubstep: 1 / 120,
} as const;

export function createBodySpring(): BodySpringState {
  return { pitch: 0, pitchVel: 0, roll: 0, rollVel: 0 };
}

export function resetBodySpring(s: BodySpringState): void {
  s.pitch = 0;
  s.pitchVel = 0;
  s.roll = 0;
  s.rollVel = 0;
}

const clamp = (v: number, lim: number) => (v > lim ? lim : v < -lim ? -lim : v);

/**
 * Advance the spring by `dt` seconds.
 * @param longAccel longitudinal acceleration in m/s² (positive = speeding up)
 * @param latAccel lateral acceleration in m/s², signed like the heading rate
 */
export function stepBodySpring(
  s: BodySpringState,
  longAccel: number,
  latAccel: number,
  dt: number
): void {
  if (!(dt > 0)) return;
  const { stiffness: k, damping: c } = BODY_SPRING;
  const a = clamp(Number.isFinite(longAccel) ? longAccel : 0, BODY_SPRING.maxAccel);
  const lat = clamp(Number.isFinite(latAccel) ? latAccel : 0, BODY_SPRING.maxAccel);
  const pitchTarget = clamp(-BODY_SPRING.pitchPerAccel * a, BODY_SPRING.maxPitch);
  const rollTarget = clamp(BODY_SPRING.rollPerLatAccel * lat, BODY_SPRING.maxRoll);

  const steps = Math.max(1, Math.ceil(dt / BODY_SPRING.maxSubstep));
  const h = dt / steps;
  for (let i = 0; i < steps; i++) {
    // Semi-implicit Euler: stable for these stiffnesses at 120 Hz substeps.
    s.pitchVel += ((pitchTarget - s.pitch) * k - s.pitchVel * c) * h;
    s.pitch += s.pitchVel * h;
    s.rollVel += ((rollTarget - s.roll) * k - s.rollVel * c) * h;
    s.roll += s.rollVel * h;
  }
  // Hard stops, like bump rubbers: the body cannot tilt past them.
  const pLim = BODY_SPRING.maxPitch * 1.6;
  const rLim = BODY_SPRING.maxRoll * 1.6;
  if (Math.abs(s.pitch) > pLim) {
    s.pitch = clamp(s.pitch, pLim);
    s.pitchVel = 0;
  }
  if (Math.abs(s.roll) > rLim) {
    s.roll = clamp(s.roll, rLim);
    s.rollVel = 0;
  }
}

/**
 * Jolt the body, as when it is struck or runs over something.
 * @param along hit direction along the car (+1 from behind, -1 from the front)
 * @param across hit direction across the car (+1 from the right, -1 from the left)
 * @param strength size of the jolt; 1 is a firm wheel-to-wheel touch
 */
export function kickBodySpring(
  s: BodySpringState,
  along: number,
  across: number,
  strength: number
): void {
  s.pitchVel += along * strength * 0.12;
  s.rollVel -= across * strength * 0.16;
}

/**
 * Lateral acceleration (m/s²) of a car as drawn, from how fast its nose turns.
 * Converts the drawn path's curvature back to real metres so time-lapse speeds
 * and the circuit's world scale do not exaggerate the lean.
 * @param yawRate drawn heading rate (rad per rendered second)
 * @param drawnSpeed drawn speed (world units per rendered second)
 * @param realSpeed the car's real speed (m/s)
 * @param worldPerReal world units per real metre
 */
export function drawnLateralAccel(
  yawRate: number,
  drawnSpeed: number,
  realSpeed: number,
  worldPerReal: number
): number {
  if (drawnSpeed < 0.5 || realSpeed < 1) return 0;
  const curvatureWorld = yawRate / drawnSpeed;
  return realSpeed * realSpeed * curvatureWorld * worldPerReal;
}
