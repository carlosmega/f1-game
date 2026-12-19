/**
 * Chase-camera body language: the rig reacts to the car's g-forces through a lightly
 * under-damped spring, the way a camera on a flexible arm behind the car would.
 *
 * - Cornering: the camera swings out toward the outside of the bend and looks a touch
 *   into the apex, then settles with a small overshoot as the car straightens.
 * - Braking: the rig surges forward, dips and the view pitches down (nose dive).
 * - Accelerating: the car pulls away from the camera and the view lifts (squat).
 *
 * Idea from pmndrs/racing-game (MIT) and mrdoob/slop-newyork (MIT) follow cameras;
 * written from scratch for the broadcast rig here.
 */

export interface ChaseRigState {
  lat: number;
  latVel: number;
  lon: number;
  lonVel: number;
}

export interface ChaseRigOffsets {
  /** Sideways shift of the camera along the track's right vector (world units). */
  side: number;
  /** Extra trailing distance (world units); negative pulls the camera closer. */
  back: number;
  /** Vertical shift of the camera (world units). */
  lift: number;
  /** Sideways shift of the look-at point, toward the inside of the bend. */
  lookSide: number;
  /** Vertical shift of the look-at point: nose dive under braking, lift on throttle. */
  lookLift: number;
}

/** Spring constants: about 1 Hz with a damping ratio near 0.7, so it overshoots once, softly. */
const STIFFNESS = 38;
const DAMPING = 8.5;
const MAX_LAT_G = 4;
/** Braking reaches ~5 g; an F1 car accelerates at ~1.5 g at most, so throttle saturates sooner. */
const MAX_BRAKE_G = 5;
const MAX_ACCEL_G = 1.5;
const SUBSTEP = 1 / 120;

export function createChaseRig(): ChaseRigState {
  return { lat: 0, latVel: 0, lon: 0, lonVel: 0 };
}

const clamp = (v: number, lo: number, hi: number) =>
  v < lo ? lo : v > hi ? hi : v;

/**
 * Lateral g of a car at `speedKmh` on a bend of signed curvature `curvaturePerWorld`
 * (1/R in world units; positive turns toward the track's right vector).
 */
export function lateralG(
  speedKmh: number,
  curvaturePerWorld: number,
  worldPerReal: number,
): number {
  const v = speedKmh / 3.6;
  return (v * v * curvaturePerWorld * worldPerReal) / 9.81;
}

/**
 * Advance the springs toward the current g-forces.
 * @param latG signed lateral g (positive: bend turns toward +right)
 * @param lonG longitudinal g (positive: accelerating, negative: braking)
 */
export function stepChaseRig(
  s: ChaseRigState,
  latG: number,
  lonG: number,
  dt: number,
): void {
  const tLat = clamp(latG, -MAX_LAT_G, MAX_LAT_G) / MAX_LAT_G;
  const tLon =
    lonG < 0
      ? Math.max(lonG, -MAX_BRAKE_G) / MAX_BRAKE_G
      : Math.min(lonG, MAX_ACCEL_G) / MAX_ACCEL_G;
  let left = clamp(dt, 0, 0.1);
  while (left > 1e-6) {
    const h = Math.min(SUBSTEP, left);
    s.latVel += (STIFFNESS * (tLat - s.lat) - DAMPING * s.latVel) * h;
    s.lat += s.latVel * h;
    s.lonVel += (STIFFNESS * (tLon - s.lon) - DAMPING * s.lonVel) * h;
    s.lon += s.lonVel * h;
    left -= h;
  }
}

/** Offsets for the chase rig (`scale` is the camera zoom factor). */
export function chaseRigOffsets(s: ChaseRigState, scale = 1): ChaseRigOffsets {
  const brake = Math.max(0, -s.lon);
  const accel = Math.max(0, s.lon);
  return {
    // Bend toward +right ⇒ outside is −right: the camera swings out there.
    side: -s.lat * 0.95 * scale,
    back: (accel * 0.7 - brake * 0.35) * scale,
    lift: (-brake * 0.16 + accel * 0.05) * scale,
    lookSide: s.lat * 0.55 * scale,
    lookLift: (-brake * 0.32 + accel * 0.2) * scale,
  };
}

/** Much smaller version for the onboard camera: the driver's head leans to the outside. */
export function onboardRigOffsets(s: ChaseRigState): ChaseRigOffsets {
  const brake = Math.max(0, -s.lon);
  const accel = Math.max(0, s.lon);
  return {
    side: -s.lat * 0.07,
    back: -brake * 0.05 + accel * 0.04,
    lift: -brake * 0.03,
    lookSide: 0,
    lookLift: -brake * 0.35 + accel * 0.22,
  };
}
