import { WORLD_TRACK_SCALE, circuitWorldScale, worldTrackLengthM } from '../circuits/circuits';
import {
  cleanCenterline,
  sampleClosedCentripetalSpaced,
  type SplinePoint3D,
} from '../circuits/cleanCenterline';
import { solveOptimalRacingLine } from '../circuits/racingLine';
import type { CircuitDefinition } from '../types';
import { startMergeWindow, type StartMergeWindow } from './startMerge';

const SIM_TRACK_SAMPLES = 960;
const MIN_CORNER_RADIUS_PERM = 18;
const MIN_CORNER_RADIUS_STREET = 14;

export interface SimTrack2DSample {
  x: number;
  z: number;
  rx: number;
  rz: number;
  arcDist: number;
  signedCurvature: number;
  racingLineLane: number;
  racingLineSignal: number;
  upcomingInsideSide: -1 | 0 | 1;
  cornerStrength: number;
}

export interface SimTrack2D {
  samples: SimTrack2DSample[];
  worldLenM: number;
  scaleRatio: number;
  isStreet: boolean;
  maxPassLane: number;
  gridLane: number;
  pitEntryApron: number;
  pitLane: number;
  /** Where the field leaves its grid columns after the start. */
  startMerge: StartMergeWindow;
}

const cache = new WeakMap<CircuitDefinition, SimTrack2D>();

function wrapAngle(d: number): number {
  let a = d;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

/**
 * Pure Three.js-free 2D track profile shared by the race simulator's lateral physics engine.
 * Shares `sampleClosedCentripetalSpaced` and `cleanCenterline` with `trackSamples.ts` so the
 * simulator's racing line matches the 3D scene bit-for-bit on every circuit.
 */
export function getSimTrack2D(circuit: CircuitDefinition): SimTrack2D {
  const existing = cache.get(circuit);
  if (existing) return existing;

  const isStreet = Boolean(circuit.isStreetCircuit);
  const scale = circuitWorldScale(circuit);
  const scaleRatio = scale / WORLD_TRACK_SCALE;
  const worldLenM = worldTrackLengthM(circuit);
  const rawPts =
    circuit.controlPoints.length >= 16 ? circuit.controlPoints : (circuit.sampledPoints ?? []);

  let pts: SplinePoint3D[] = [];
  if (rawPts.length >= 4) {
    const yScale = Math.min(scale, WORLD_TRACK_SCALE * 1.35);
    const ctrl: SplinePoint3D[] = rawPts.map((p) => ({
      x: p.x * scale,
      y: p.y * yScale,
      z: p.z * scale,
    }));
    const raw = sampleClosedCentripetalSpaced(ctrl, SIM_TRACK_SAMPLES);
    const clean = cleanCenterline(
      raw.map((p) => p.x),
      raw.map((p) => p.z),
      {
        minRadius: (isStreet ? MIN_CORNER_RADIUS_STREET : MIN_CORNER_RADIUS_PERM) * Math.min(1.55, scaleRatio),
        easeMetres: (isStreet ? 14 : 22) * Math.min(1.4, scaleRatio),
        anchorMetres: (isStreet ? 42 : 55) * Math.min(1.4, scaleRatio),
      }
    );
    const cleanCtrl: SplinePoint3D[] = raw.map((p, i) => ({ x: clean.x[i], y: p.y, z: clean.z[i] }));
    pts = sampleClosedCentripetalSpaced(cleanCtrl, SIM_TRACK_SAMPLES);
  }

  const n = pts.length;
  const arcDists = new Float64Array(n);
  let totalDist = 0;
  for (let i = 1; i < n; i++) {
    totalDist += Math.hypot(
      pts[i].x - pts[i - 1].x,
      pts[i].y - pts[i - 1].y,
      pts[i].z - pts[i - 1].z
    );
    arcDists[i] = totalDist;
  }

  const headings = new Float64Array(n);
  const rxArr = new Float64Array(n);
  const rzArr = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const p = pts[i];
    const next = pts[(i + 1) % n];
    const tx = next.x - p.x;
    const tz = next.z - p.z;
    const len = Math.hypot(tx, tz) || 1;
    rxArr[i] = -tz / len;
    rzArr[i] = tx / len;
    headings[i] = Math.atan2(tx, tz);
  }

  const avgSegLen = n > 1 ? totalDist / (n - 1) : 2.0;
  const rawCurv = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const prev = (i - 2 + n) % n;
    const next = (i + 2) % n;
    rawCurv[i] = -wrapAngle(headings[next] - headings[prev]) / Math.max(0.5, 4 * avgSegLen);
  }

  const minClamp = isStreet ? 4.4 : 5.2;
  const win = 8;
  const rlInput = [];
  const signedCurv = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let sum = 0;
    for (let k = -win; k <= win; k++) sum += rawCurv[(i + k + n) % n];
    const curv = sum / (win * 2 + 1);
    signedCurv[i] = curv;
    let maxLeftOffset = 22.0;
    let maxRightOffset = 22.0;
    if (curv > 0.0014) {
      maxRightOffset = Math.max(minClamp, Math.min(22.0, 0.72 / curv));
    } else if (curv < -0.0014) {
      maxLeftOffset = Math.max(minClamp, Math.min(22.0, 0.72 / Math.abs(curv)));
    }
    rlInput.push({
      x: pts[i].x,
      z: pts[i].z,
      rx: rxArr[i],
      rz: rzArr[i],
      arcDist: arcDists[i],
      maxLeftOffset,
      maxRightOffset,
    });
  }

  const sol = n >= 16 ? solveOptimalRacingLine(rlInput, { isStreet, scaleRatio }) : null;

  const samples: SimTrack2DSample[] = new Array(n);
  for (let i = 0; i < n; i++) {
    samples[i] = {
      x: pts[i].x,
      z: pts[i].z,
      rx: rxArr[i],
      rz: rzArr[i],
      arcDist: arcDists[i],
      signedCurvature: signedCurv[i],
      racingLineLane: sol ? sol.lanes[i] : 0,
      racingLineSignal: sol ? sol.signals[i] : 1,
      upcomingInsideSide: 0,
      cornerStrength: 0,
    };
  }

  // Precompute upcoming corner lookahead once per sample so runtime sampling is O(1).
  if (n > 0) {
    const L = Math.max(100, worldLenM);
    const distances = [35, 70, 110, 150];
    const weights = [1.0, 0.92, 0.75, 0.55];
    const sampleStepOffset = (distM: number) => (distM * scaleRatio * n) / L;
    const offsets = [
      sampleStepOffset(distances[0]),
      sampleStepOffset(distances[1]),
      sampleStepOffset(distances[2]),
      sampleStepOffset(distances[3]),
    ];
    for (let i = 0; i < n; i++) {
      let weightedCurv = 0;
      let peakAbsCurv = 0;
      for (let j = 0; j < offsets.length; j++) {
        const exact = (i + offsets[j]) % n;
        const i0 = Math.floor(exact);
        const i1 = (i0 + 1) % n;
        const t = exact - i0;
        const kRaw = signedCurv[i0] + (signedCurv[i1] - signedCurv[i0]) * t;
        const k = kRaw * scaleRatio;
        weightedCurv += k * weights[j];
        const absK = Math.abs(k);
        if (absK > peakAbsCurv) peakAbsCurv = absK;
      }
      samples[i].cornerStrength = Math.min(1, peakAbsCurv / 0.025);
      samples[i].upcomingInsideSide =
        peakAbsCurv < 0.0045 ? 0 : weightedCurv >= 0 ? 1 : -1;
    }
  }

  const profile: SimTrack2D = {
    samples,
    worldLenM,
    scaleRatio,
    isStreet,
    maxPassLane: isStreet ? 3.15 : 4.1,
    gridLane: isStreet ? 1.5 : 1.75,
    pitEntryApron: isStreet ? 4.6 : 6.35,
    pitLane: isStreet ? 5.18 : 7.85,
    startMerge: startMergeWindow(samples, worldLenM),
  };
  cache.set(circuit, profile);
  return profile;
}

/** O(1) sampling of racing line, curvature, and precomputed upcoming corner apex side for lap progress [0, 1). */
export function sampleSimTrack2D(
  track: SimTrack2D,
  lapProgress: number
): {
  signedCurvature: number;
  racingLineLane: number;
  racingLineSignal: number;
  upcomingInsideSide: -1 | 0 | 1;
  cornerStrength: number;
} {
  const { samples } = track;
  const n = samples.length;
  if (n === 0) {
    return {
      signedCurvature: 0,
      racingLineLane: 0,
      racingLineSignal: 1,
      upcomingInsideSide: 0,
      cornerStrength: 0,
    };
  }

  const norm = ((lapProgress % 1) + 1) % 1;
  const exact = norm * n;
  const i0 = Math.floor(exact) % n;
  const i1 = (i0 + 1) % n;
  const t = exact - Math.floor(exact);
  const a = samples[i0];
  const b = samples[i1];
  const nearest = t < 0.5 ? a : b;

  return {
    signedCurvature: a.signedCurvature + (b.signedCurvature - a.signedCurvature) * t,
    racingLineLane: a.racingLineLane + (b.racingLineLane - a.racingLineLane) * t,
    racingLineSignal: a.racingLineSignal + (b.racingLineSignal - a.racingLineSignal) * t,
    upcomingInsideSide: nearest.upcomingInsideSide,
    cornerStrength: a.cornerStrength + (b.cornerStrength - a.cornerStrength) * t,
  };
}
