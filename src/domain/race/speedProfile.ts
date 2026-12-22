import type { CircuitDefinition } from '../types';
import { getSimTrack2D } from './simTrack2D';

/**
 * How fast an F1 car goes at each point of the lap: flat out on the straights, hard on the
 * brakes, slow at the apex and traction-limited on the way out. Only the shape matters: it is
 * scaled so that a whole lap takes exactly the lap time the physics asks for.
 */

/** A straight ending in a braking zone long and hard enough to attack into. */
export interface PassingZone {
  /** Lap progress where cars get back on the power. */
  start: number;
  /** Lap progress a few seconds before the brakes, where attacks are decided. */
  attackFrom: number;
  /** Lap progress of the braking point, the apex and the corner exit. */
  brake: number;
  apex: number;
  exit: number;
  /** Side of the inside line at the apex. */
  inside: -1 | 1;
  /** 0..1: how good an overtaking spot it is. */
  quality: number;
}

export interface SpeedProfile {
  /** Speed at each sample relative to the lap average. */
  factor: Float64Array;
  /** Share of the lap time spent by the start of each sample (n + 1 entries, 0..1). */
  time: Float64Array;
  zones: PassingZone[];
}

// Real units (m, s). Grip grows with speed because of downforce.
const TOP_SPEED = 93;
const GRIP_BASE = 17;
const GRIP_AERO = 0.0056;
const TRACTION = 12;
const POWER_PER_KG = 940;
const BRAKE_BASE = 17;
const BRAKE_AERO = 0.0036;

/** Warning before the braking point with which attacks are decided, seconds. */
const ATTACK_LEAD_SEC = 5;
const MIN_ZONE_STRAIGHT_M = 190;
const MIN_ZONE_DROP = 14;

const cache = new WeakMap<CircuitDefinition, SpeedProfile>();

export function getSpeedProfile(circuit: CircuitDefinition): SpeedProfile {
  const hit = cache.get(circuit);
  if (hit) return hit;
  const track = getSimTrack2D(circuit);
  const n = track.samples.length;
  const lengthM = circuit.lengthKm * 1000;
  const toReal = lengthM / track.worldLenM;
  const ds = lengthM / Math.max(1, n);

  // The 3D layout rounds corners off, so tighten them until the lap takes its real time.
  const curvature = Float64Array.from(track.samples, (p) => Math.abs(p.signedCurvature) / toReal);
  let v = solveSpeeds(curvature, 1, ds);
  let low = 0.5;
  let high = 5;
  for (let i = 0; i < 12 && n > 0; i++) {
    const gain = (low + high) / 2;
    v = solveSpeeds(curvature, gain, ds);
    if (lapSeconds(v, ds) < circuit.baseLapTimeSec) low = gain;
    else high = gain;
  }
  const lapSec = lapSeconds(v, ds);
  const factor = new Float64Array(n);
  const time = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) {
    factor[i] = (v[i] * lapSec) / lengthM;
    time[i + 1] = time[i] + (2 * ds) / (v[i] + v[(i + 1) % n]) / lapSec;
  }
  if (n > 0) time[n] = 1;

  const profile = { factor, time, zones: findZones(circuit, v, ds) };
  cache.set(circuit, profile);
  return profile;
}

function lapSeconds(v: Float64Array, ds: number): number {
  let sec = 0;
  for (let i = 0; i < v.length; i++) sec += (2 * ds) / (v[i] + v[(i + 1) % v.length]);
  return sec;
}

/** Fastest speeds that respect cornering grip, traction and braking all the way round. */
function solveSpeeds(curvature: Float64Array, gain: number, ds: number): Float64Array {
  const n = curvature.length;
  const v = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    // Cornering limit: v² κ = grip + aero v².
    const k = curvature[i] * gain;
    v[i] = k <= GRIP_AERO ? TOP_SPEED : Math.min(TOP_SPEED, Math.sqrt(GRIP_BASE / (k - GRIP_AERO)));
  }
  // Two laps each way so the limits carry across the start line.
  for (let j = 0; j < 2 * n; j++) {
    const a = v[j % n];
    const next = (j + 1) % n;
    const accel = Math.max(
      0.2,
      Math.min(TRACTION, POWER_PER_KG / a) - (POWER_PER_KG / TOP_SPEED) * (a / TOP_SPEED) ** 2
    );
    v[next] = Math.min(v[next], Math.sqrt(a * a + 2 * accel * ds));
  }
  for (let j = 2 * n; j > 0; j--) {
    const a = v[j % n];
    const prev = (j - 1) % n;
    v[prev] = Math.min(v[prev], Math.sqrt(a * a + 2 * (BRAKE_BASE + BRAKE_AERO * a * a) * ds));
  }
  return v;
}

function findZones(circuit: CircuitDefinition, v: Float64Array, ds: number): PassingZone[] {
  const { samples } = getSimTrack2D(circuit);
  const n = v.length;
  if (n === 0) return [];
  // Walk from the slowest point so no straight is cut by the start line.
  let from = 0;
  for (let i = 1; i < n; i++) if (v[i] < v[from]) from = i;
  const zones: PassingZone[] = [];
  let start = 0;
  while (start < n) {
    let brake = start;
    while (brake < n && v[(from + brake + 1) % n] >= v[(from + brake) % n]) brake++;
    let apex = brake;
    while (apex < n && v[(from + apex + 1) % n] < v[(from + apex) % n]) apex++;
    if (apex === brake) apex++;
    const straightM = (brake - start) * ds;
    const drop = v[(from + brake) % n] - v[(from + apex) % n];
    if (straightM >= MIN_ZONE_STRAIGHT_M && drop >= MIN_ZONE_DROP && apex <= n) {
      const at = (k: number) => ((from + k) % n) / n;
      let curv = 0;
      for (let k = -6; k <= 10; k++) curv += samples[(from + apex + k + n) % n].signedCurvature;
      let lead = brake;
      for (let sec = 0; lead > start && sec < ATTACK_LEAD_SEC; lead--) sec += ds / v[(from + lead) % n];
      zones.push({
        start: at(start),
        attackFrom: at(lead),
        brake: at(brake),
        apex: at(apex),
        exit: at(apex + Math.round(90 / ds)),
        inside: curv >= 0 ? 1 : -1,
        quality: Math.min(1, straightM / 800) * 0.5 + Math.min(1, drop / 55) * 0.5,
      });
    }
    start = apex;
  }
  return zones.sort((a, b) => a.brake - b.brake);
}

const wrap = (p: number) => ((p % 1) + 1) % 1;

/** Speed relative to the lap average at a lap progress. */
export function speedFactorAt(profile: SpeedProfile, lapProgress: number): number {
  const n = profile.factor.length;
  if (n === 0) return 1;
  const exact = wrap(lapProgress) * n;
  const i = Math.floor(exact) % n;
  const t = exact - Math.floor(exact);
  return profile.factor[i] + (profile.factor[(i + 1) % n] - profile.factor[i]) * t;
}

/** Race progress measured in laps of time instead of distance. */
export function timeProgress(profile: SpeedProfile, totalProgress: number): number {
  const n = profile.factor.length;
  if (n === 0) return totalProgress;
  const lap = Math.floor(totalProgress);
  const exact = (totalProgress - lap) * n;
  const i = Math.min(n - 1, Math.floor(exact));
  return lap + profile.time[i] + (profile.time[i + 1] - profile.time[i]) * (exact - i);
}

/** Inverse of `timeProgress`. */
export function progressAtTime(profile: SpeedProfile, time: number): number {
  const n = profile.factor.length;
  if (n === 0) return time;
  const lap = Math.floor(time);
  const t = time - lap;
  let lo = 0;
  let hi = n;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (profile.time[mid] <= t) lo = mid;
    else hi = mid;
  }
  const span = profile.time[hi] - profile.time[lo] || 1;
  return lap + (lo + (t - profile.time[lo]) / span) / n;
}

/** Seconds between two points of the race at racing speed (positive when `ahead` is in front). */
export function timeGapSec(circuit: CircuitDefinition, ahead: number, behind: number): number {
  const profile = getSpeedProfile(circuit);
  return (timeProgress(profile, ahead) - timeProgress(profile, behind)) * circuit.baseLapTimeSec;
}
