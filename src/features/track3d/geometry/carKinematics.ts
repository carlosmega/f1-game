import type { CarIncident } from '../../../domain/types';

/**
 * Pure second-order lateral steering kinematics & incident motion curves for 3D cars.
 *
 * Eliminates harsh single-frame alignment snaps by:
 * 1. Stepping lateral lane position with a critically damped spring-damper (S-curve acceleration,
 *    zero instantaneous lateral velocity jump).
 * 2. Bounding lateral velocity proportionally to forward speed (real Ackermann geometry: a slow
 *    or stationary car cannot crab sideways).
 * 3. Bounding steering/slip heading offset (<= ~10°) and applying smooth angular damping.
 */

export interface LateralStepInput {
  currentLane: number;
  currentVel: number;
  targetLane: number;
  /** Car forward ground speed in 3D world m/s. */
  forwardSpeedMps: number;
  /** Frame delta in seconds (clamped). */
  dtSec: number;
  /** Current sim speed multiplier (1, 2, 4, 16). */
  simSpeed: number;
  /** Optional track centerline signed curvature (1/R, >0 right turn) for true curved-arc heading & apex bite. */
  signedCurvature?: number;
  /** >1 when the car must get out of the way quickly (it is being held behind another car). */
  urgency?: number;
}

export interface LateralStepOutput {
  lane: number;
  vel: number;
  /** Bounded lateral steering yaw offset (rad) to add to track tangent heading. */
  steerYawOffset: number;
}

export function wrapAngleDelta(delta: number): number {
  let d = delta;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

export function lerpAngle(a: number, b: number, t: number): number {
  return a + wrapAngleDelta(b - a) * t;
}

/**
 * Critically damped second-order lateral lane step with speed-coupled physical limits.
 * Guarantees C1-continuous S-curve lane changes (~1.3-1.7s at 1x) and authentic curved-road steering heading.
 */
export function stepLateralKinematics(input: LateralStepInput): LateralStepOutput {
  const {
    currentLane,
    currentVel,
    targetLane,
    forwardSpeedMps,
    dtSec,
    simSpeed,
    signedCurvature = 0,
    urgency = 1,
  } = input;
  const dt = Math.max(0.001, Math.min(0.05, dtSec));
  const speedScale = Math.max(1, Math.min(4.0, simSpeed * 0.85));

  // Critically damped spring (zeta = 1.0): zero overshoot, calm human S-curve onset & settle
  const omega = 1.82 * speedScale * urgency;
  const rawAccel = omega * omega * (targetLane - currentLane) - 2 * omega * currentVel;
  const maxAccel = 4.5 * speedScale * speedScale * urgency * urgency;
  const accel = Math.max(-maxAccel, Math.min(maxAccel, rawAccel));

  let vel = currentVel + accel * dt;

  // Physical Ackermann coupling: lateral speed scales with forward speed (calibrated for 1:1
  // track width against world-scaled lap length, plus a tiny crawl tolerance and urgency boost).
  const extraUrgency = Math.max(0, urgency - 1);
  const maxLatVel = Math.min(
    (3.05 + 1.25 * extraUrgency) * speedScale,
    Math.max(0.18, forwardSpeedMps * (0.24 + 0.1 * extraUrgency))
  );
  vel = Math.max(-maxLatVel, Math.min(maxLatVel, vel));

  let lane = currentLane + vel * dt;
  // Avoid tiny overshoot past target when almost settled
  if (Math.abs(targetLane - lane) < 0.002 && Math.abs(vel) < 0.02) {
    lane = targetLane;
    vel = 0;
  }

  // Right vector R = (-cos h, sin h) is -90° from forward F = (sin h, cos h),
  // so moving toward +lane (+R) subtracts atan2(vel, arcForwardSpeed) from heading.
  // On a curve of curvature k, a lane at offset l travels at arc speed v * (1 - l * k).
  const MAX_STEER_RAD = 0.122; // ~7.0° max natural steering/drift angle
  let steerYawOffset = 0;
  if (forwardSpeedMps > 0.5) {
    const arcScale = Math.max(0.45, Math.min(1.55, 1 - lane * signedCurvature));
    const arcFwd = Math.max(forwardSpeedMps * arcScale, 4.5);
    const rawSteer = -Math.atan2(vel, arcFwd);
    steerYawOffset = Math.max(-MAX_STEER_RAD, Math.min(MAX_STEER_RAD, rawSteer));
  }

  return { lane, vel, steerYawOffset };
}

export interface TrajectoryHeadingInput {
  poseHeading: number;
  prevPoseHeading?: number;
  signedCurvature: number;
  lineTangentYaw: number;
  devSteerYaw: number;
  dx: number | undefined;
  dz: number | undefined;
  prevRelYaw: number | undefined;
  prevWorldYaw: number | undefined;
  speedKmh: number;
  dtSec: number;
  simSpeed: number;
  isSpinning: boolean;
  incidentYawOffset: number;
  inPitLane: boolean;
  isDnf: boolean;
}

export interface TrajectoryHeadingOutput {
  carHeading: number;
  relYaw: number;
}

/**
 * Aligns the drawn car's nose to its actual 3D displacement vector while smoothing only the
 * track-relative yaw (`relYaw`), so tight hairpins never lag behind world `poseHeading`.
 */
/** How quickly the nose settles on the direction of travel (1/s). */
const REL_YAW_FOLLOW_RATE = 26;
/** Fastest the nose may turn relative to the track outside a spin (rad/s, about 69°/s). */
const MAX_REL_YAW_RATE = 1.2;

export function stepTrajectoryHeading(input: TrajectoryHeadingInput): TrajectoryHeadingOutput {
  const {
    poseHeading,
    prevPoseHeading,
    lineTangentYaw,
    devSteerYaw,
    dx,
    dz,
    prevRelYaw,
    prevWorldYaw,
    speedKmh,
    dtSec,
    simSpeed,
    isSpinning,
    incidentYawOffset,
    inPitLane,
    isDnf,
  } = input;
  const dt = Math.max(0.001, Math.min(0.05, dtSec));

  if (isSpinning) {
    const desired = poseHeading + incidentYawOffset;
    const carHeading =
      prevWorldYaw === undefined ? desired : lerpAngle(prevWorldYaw, desired, 1 - Math.exp(-dt * 16));
    return { carHeading, relYaw: wrapAngleDelta(carHeading - poseHeading) };
  }

  if (simSpeed <= 0) {
    return {
      carHeading: prevWorldYaw ?? poseHeading + incidentYawOffset,
      relYaw: prevRelYaw ?? 0,
    };
  }

  if (speedKmh < 1 || isDnf) {
    const desired = poseHeading + incidentYawOffset;
    const carHeading =
      prevWorldYaw === undefined ? desired : lerpAngle(prevWorldYaw, desired, 1 - Math.exp(-dt * 6));
    return { carHeading, relYaw: wrapAngleDelta(carHeading - poseHeading) };
  }

  const fallbackRel = inPitLane
    ? 0
    : Math.max(-0.26, Math.min(0.26, lineTangentYaw + devSteerYaw));
  const moved = dx !== undefined && dz !== undefined ? Math.hypot(dx, dz) : 0;
  let targetRel = fallbackRel;
  if (moved > 0.025 && moved < 25) {
    const velHeading = Math.atan2(dx!, dz!);
    const midPoseHeading =
      prevPoseHeading !== undefined ? lerpAngle(prevPoseHeading, poseHeading, 0.5) : poseHeading;
    const velRel = Math.max(-0.32, Math.min(0.32, wrapAngleDelta(velHeading - midPoseHeading)));
    const velWeight = Math.max(0, Math.min(1, (moved - 0.025) / 0.06));
    targetRel = fallbackRel + (velRel - fallbackRel) * velWeight;
  }

  const timeScale = Math.max(1, Math.min(3.0, simSpeed * 0.85));
  const relDamp = 1 - Math.exp(-dt * REL_YAW_FOLLOW_RATE * timeScale);
  let relYaw = targetRel;
  if (prevRelYaw !== undefined) {
    // A racing car cannot swing its nose faster than this relative to the road; the cap stops
    // small sideways corrections next to a rival from showing up as a shaking nose.
    // Uses the real frame time (not the 50 ms clamp) so slow devices are not held back further.
    const maxStep = MAX_REL_YAW_RATE * Math.max(0.001, Math.min(0.25, dtSec)) * timeScale;
    const step = (targetRel - prevRelYaw) * relDamp;
    relYaw = prevRelYaw + Math.max(-maxStep, Math.min(maxStep, step));
  }

  return {
    carHeading: poseHeading + relYaw + incidentYawOffset,
    relYaw,
  };
}

export interface IncidentPoseOverlay {
  /** Override lateral lane (if non-null, replaces normal racing lane). */
  overrideLane: number | null;
  /** Additive lateral jolt (m) for light contacts/lockups. */
  laneOffset: number;
  /** Additive yaw rotation (rad) relative to track tangent (wobble / 360° spin / parked angle). */
  yawOffset: number;
  /** True when the car should ignore normal yaw damping speed and track the spin directly. */
  isSpinning: boolean;
}

/**
 * Evaluates smooth physical lateral & yaw trajectories for active CONTACT, LOCKUP, SPIN, and CRASH states.
 */
export function evaluateIncidentPose(
  elapsedTime: number,
  incident: CarIncident | undefined,
  baseLane: number
): IncidentPoseOverlay {
  if (!incident) {
    return { overrideLane: null, laneOffset: 0, yawOffset: 0, isSpinning: false };
  }

  const age = Math.max(0, elapsedTime - incident.startedAt);
  const dur = Math.max(0.4, incident.durationSec);
  const u = Math.min(1, age / dur);

  if (incident.kind === 'CRASH') {
    // Decelerate smoothly off the racing line out to `parkLane` beside the barrier while spinning to rest
    const easeOut = 1 - Math.pow(1 - u, 3);
    const lane = baseLane + (incident.parkLane - baseLane) * easeOut;
    const yawOffset = incident.spinRad * easeOut;
    return { overrideLane: lane, laneOffset: 0, yawOffset, isSpinning: true };
  }

  if (age >= dur) {
    return { overrideLane: null, laneOffset: 0, yawOffset: 0, isSpinning: false };
  }

  if (incident.kind === 'CONTACT') {
    // Controlled wheel-to-wheel nudge + damped counter-steer recovery
    const env = Math.sin(u * Math.PI);
    const wobble = Math.sin(u * Math.PI * 2.0) * (1 - u);
    return {
      overrideLane: null,
      laneOffset: incident.side * 0.52 * env,
      yawOffset: incident.spinRad * 0.72 * wobble,
      isSpinning: false,
    };
  }

  if (incident.kind === 'LOCKUP') {
    // Runs wide toward outside runoff then rejoins smoothly
    const env = Math.sin(u * Math.PI);
    const smoothEnv = env * env;
    return {
      overrideLane: baseLane + (incident.parkLane - baseLane) * smoothEnv * 0.65,
      laneOffset: 0,
      yawOffset: incident.spinRad * env,
      isSpinning: false,
    };
  }

  // SPIN: slides out into runoff during first 42%, rotates cleanly, then rejoins racing line over last 58%
  const slideEnv =
    u < 0.42
      ? Math.sin((u / 0.42) * (Math.PI / 2))
      : Math.cos(((u - 0.42) / 0.58) * (Math.PI / 2));
  const spinEnv = u < 0.65 ? (u / 0.65) : 1 - (u - 0.65) / 0.35;
  const smoothSpin = spinEnv * spinEnv * (3 - 2 * spinEnv);
  return {
    overrideLane: baseLane + (incident.parkLane - baseLane) * slideEnv,
    laneOffset: 0,
    yawOffset: incident.spinRad * smoothSpin,
    isSpinning: true,
  };
}

/** Simulation seconds a crashed DNF car stays visible on the runoff before marshals clear it. */
export const DNF_VISIBLE_SEC = 12;
/** Duration of the smooth pull-out behind the barrier as marshals/crane clear the retired car. */
export const DNF_CLEAR_DURATION_SEC = 4.5;

export interface DnfRecoveryState {
  /** True once marshals have finished removing the retired car from the circuit. */
  removed: boolean;
  /** Visual scale (1 while parked, easing smoothly to 0 as it exits behind the barrier). */
  scale: number;
  /** Extra outward lateral slide (m) as recovery marshals pull the car behind the barrier. */
  pullOutOffset: number;
}

/**
 * Computes visual marshal recovery & removal for retired (DNF) cars so stranded cars
 * are cleared off the track instead of staying parked roadside for the whole race.
 */
export function evaluateDnfRecovery(
  elapsedTime: number,
  incident: CarIncident | undefined,
  isDnf: boolean
): DnfRecoveryState {
  if (!isDnf) return { removed: false, scale: 1, pullOutOffset: 0 };
  if (!incident) return { removed: true, scale: 0, pullOutOffset: 0 };

  const age = Math.max(0, elapsedTime - incident.startedAt);
  const startClear = Math.max(incident.durationSec + 2.5, DNF_VISIBLE_SEC);
  if (age < startClear) {
    return { removed: false, scale: 1, pullOutOffset: 0 };
  }

  const u = (age - startClear) / DNF_CLEAR_DURATION_SEC;
  if (u >= 1) {
    return { removed: true, scale: 0, pullOutOffset: 0 };
  }

  const ease = u * u * (3 - 2 * u);
  const dir = incident.parkLane >= 0 ? 1 : -1;
  return {
    removed: false,
    scale: Math.max(0, 1 - ease),
    pullOutOffset: dir * 4.5 * ease,
  };
}

