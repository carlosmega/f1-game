import { Environment, Lightformer, useTexture } from '@react-three/drei';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Component, type ReactNode, Suspense, useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { getTheatreController } from '../choreography/theatre';
import { getCircuitById } from '../engine/circuits';
import { getDriverById, getTeamById } from '../engine/teams';
import type { AppSettings, CircuitDefinition, SimSpeed } from '../engine/types';
import type { SimWorkerClient } from '../worker/simClient';
import {
  CircuitHorizon3D,
  getCircuitKerbTexture,
  getCircuitVisualTheme,
  getPaintedRunoffTexture,
} from './CircuitHorizon3D';
import { CircuitModularArchitectureGLB } from './CircuitPropsGLB';
import { RB22CarModel, useRB22LodGLTF } from './RB22CarModel';

let cachedIsSoftwareWebGL: boolean | null = null;
function isSoftwareWebGL(gl: THREE.WebGLRenderer): boolean {
  if (cachedIsSoftwareWebGL !== null) return cachedIsSoftwareWebGL;
  try {
    const ctx = gl.getContext();
    const dbg = ctx.getExtension('WEBGL_debug_renderer_info');
    const renderer = dbg ? String(ctx.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : '';
    const baseRenderer = String(ctx.getParameter(ctx.RENDERER) ?? '');
    if (
      /SwiftShader|llvmpipe|Software|Subzero|Basic Render|Mesa OffScreen/i.test(
        `${renderer} ${baseRenderer}`
      )
    ) {
      cachedIsSoftwareWebGL = true;
      return true;
    }
    const probeCanvas = document.createElement('canvas');
    const hwCtx =
      probeCanvas.getContext('webgl2', { failIfMajorPerformanceCaveat: true }) ??
      probeCanvas.getContext('webgl', { failIfMajorPerformanceCaveat: true });
    if (!hwCtx) {
      cachedIsSoftwareWebGL = true;
      return true;
    }
    hwCtx.getExtension('WEBGL_lose_context')?.loseContext();
    cachedIsSoftwareWebGL = false;
    return false;
  } catch {
    cachedIsSoftwareWebGL = false;
    return false;
  }
}

/**
 * Scale the spline world up 5.2x (~1.4–1.8 km 3D world loop) so:
 * 1) Visual F1 speed at 1x/2x/4x/16x feels thrillingly fast and authentic,
 * 2) Tight hairpins (Mexico Foro Sol, Monaco Loews, Spa La Source) have wide natural radii with ZERO ribbon folding,
 * 3) CAR_SCALE = 0.76 matches real FIA TV broadcast car-to-track proportions (~6.6 car widths permanent, ~5.5 Monaco).
 */
const TRACK_SCALE = 5.2;
const CAR_SCALE = 0.76;
const HIGH_RES_TRACK_SAMPLES = 960;

type GraphicsQuality = NonNullable<AppSettings['graphicsQuality']>;

interface TrackScene3DProps {
  simClient: SimWorkerClient;
  circuitId: string;
  selectedDriverId: string;
  cameraMode: AppSettings['cameraMode'];
  simSpeed?: SimSpeed;
  batterySaver: boolean;
  graphicsQuality?: GraphicsQuality;
  paused?: boolean;
  onFallback2D: () => void;
}

class WebGLErrorBoundary extends Component<
  { children: ReactNode; onFallback: () => void },
  { hasError: boolean }
> {
  state = { hasError: false };
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  render() {
    if (this.state.hasError) {
      return (
        <div className="webgl-fallback">
          <p>WebGL 2 no está disponible en este dispositivo.</p>
          <button type="button" className="btn-primary" onClick={this.props.onFallback}>
            Cambiar a Vista Táctica 2D
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

class SilentPropBoundary extends Component<
  { children: ReactNode; fallback?: ReactNode },
  { hasError: boolean }
> {
  state = { hasError: false };
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  render() {
    return this.state.hasError ? (this.props.fallback ?? null) : this.props.children;
  }
}

export interface HighResTrackSample {
  x: number;
  y: number;
  z: number;
  rx: number;
  rz: number;
  heading: number;
  /** Vertical slope angle in radians (>0 climbing uphill, <0 descending downhill) */
  slopePitch: number;
  /** Corner banking/camber in radians (>0 lifts -rx outside & dips +rx inside apex) */
  bankAngle: number;
  arcDist: number;
  /** Signed curvature (1/R in rad/m): >0 turns toward +right vector, <0 turns toward -left */
  signedCurvature: number;
  /** Safe max outward offset on -rx (left) and +rx (right) sides to prevent inner-corner self-intersection */
  maxLeftOffset: number;
  maxRightOffset: number;
  /** Smooth 0..1 organic envelope for outside-corner runoff & gravel trap widening on -rx (left) and +rx (right) */
  outsideWeightL: number;
  outsideWeightR: number;
  /** Smooth 0..1 tapered height envelope for 3D beveled kerbs on left (-rx) and right (+rx) */
  kerbWeightL: number;
  kerbWeightR: number;
  /** Smooth 0..1 heavy braking-zone rubber darkening weight approaching corners */
  brakingWeight: number;
  /** Per-sample organic boundary offsets (positive magnitudes from centerline) */
  runoffEndL: number;
  runoffEndR: number;
  gravelEndL: number;
  gravelEndR: number;
  wallOffL: number;
  wallOffR: number;
}

function wrapAngleDelta(delta: number): number {
  let d = delta;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

function lerpAngle(a: number, b: number, t: number): number {
  return a + wrapAngleDelta(b - a) * t;
}

/**
 * Builds a razor-smooth 1,200-point Catmull-Rom curve directly from all 180 full-resolution FIA GPS waypoints
 * with authentic 3D elevation slopes, subtle corner banking, and organic outside-corner runoff/gravel envelopes
 * so the circuit never looks like rigid parallel slot-car ribbons.
 */
function buildHighResTrackSamples(circuit: CircuitDefinition): HighResTrackSample[] {
  const rawPts =
    circuit.controlPoints.length >= 16 ? circuit.controlPoints : (circuit.sampledPoints ?? []);
  if (rawPts.length < 4) return [];

  const isStreet = Boolean(getCircuitVisualTheme(circuit.id).isStreetCircuit);
  const ctrl = rawPts.map(
    (p) => new THREE.Vector3(p.x * TRACK_SCALE, p.y * TRACK_SCALE, p.z * TRACK_SCALE)
  );

  const curve = new THREE.CatmullRomCurve3(ctrl, true, 'centripetal', 0.5);
  const spaced = curve.getSpacedPoints(HIGH_RES_TRACK_SAMPLES);
  const count = spaced.length - 1;
  const out: HighResTrackSample[] = [];
  let arcDist = 0;

  for (let i = 0; i < count; i++) {
    const p = spaced[i];
    const next = spaced[(i + 1) % count];
    if (i > 0) {
      const prev = spaced[i - 1];
      arcDist += Math.hypot(p.x - prev.x, p.y - prev.y, p.z - prev.z);
    }
    const tx = next.x - p.x;
    const tz = next.z - p.z;
    const len = Math.hypot(tx, tz) || 1;
    out.push({
      x: p.x,
      y: p.y,
      z: p.z,
      rx: -tz / len,
      rz: tx / len,
      heading: Math.atan2(tx, tz),
      slopePitch: 0,
      bankAngle: 0,
      arcDist,
      signedCurvature: 0,
      maxLeftOffset: 19.5,
      maxRightOffset: 19.5,
      outsideWeightL: 0,
      outsideWeightR: 0,
      kerbWeightL: 0,
      kerbWeightR: 0,
      brakingWeight: 0,
      runoffEndL: isStreet ? 6.02 : 7.1,
      runoffEndR: isStreet ? 6.02 : 7.1,
      gravelEndL: isStreet ? 6.02 : 7.1,
      gravelEndR: isStreet ? 6.02 : 7.1,
      wallOffL: isStreet ? 6.12 : 9.8,
      wallOffR: isStreet ? 6.12 : 9.8,
    });
  }

  // Compute smoothed signed curvature (1/R) and 3D vertical slopePitch across the loop
  const avgSegLen = count > 1 ? out[count - 1].arcDist / (count - 1) : 1.3;
  const rawCurv = new Float32Array(count);
  const rawSlope = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const prev = out[(i - 2 + count) % count];
    const next = out[(i + 2) % count];
    const dHeading = wrapAngleDelta(next.heading - prev.heading);
    rawCurv[i] = -dHeading / (4 * avgSegLen);
    const dy = next.y - prev.y;
    const horiz = Math.max(0.1, Math.hypot(next.x - prev.x, next.z - prev.z));
    rawSlope[i] = Math.atan2(dy, horiz);
  }

  const win = 6;
  const minClamp = isStreet ? 4.4 : 5.2;
  const maxBank = isStreet ? 0.024 : 0.052;
  for (let i = 0; i < count; i++) {
    let sumCurv = 0;
    let sumSlope = 0;
    for (let k = -win; k <= win; k++) {
      const idx = (i + k + count) % count;
      sumCurv += rawCurv[idx];
      sumSlope += rawSlope[idx];
    }
    const curv = sumCurv / (win * 2 + 1);
    out[i].signedCurvature = curv;
    out[i].slopePitch = sumSlope / (win * 2 + 1);
    out[i].bankAngle = Math.max(-maxBank, Math.min(maxBank, curv * 2.35));

    // Clamp inner side of tight hairpins to 72% of local radius of curvature so ribbons NEVER fold
    if (curv > 0.002) {
      out[i].maxRightOffset = Math.max(minClamp, Math.min(19.5, 0.72 / curv));
    } else if (curv < -0.002) {
      out[i].maxLeftOffset = Math.max(minClamp, Math.min(19.5, 0.72 / Math.abs(curv)));
    }
  }

  // Compute organic cosine-smoothed outside-corner weights so gravel traps & barriers blossom naturally ONLY on corners!
  const rawOutL = new Float32Array(count);
  const rawOutR = new Float32Array(count);
  const rawKerbL = new Float32Array(count);
  const rawKerbR = new Float32Array(count);
  const rawBrake = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const c = out[i].signedCurvature;
    const absC = Math.abs(c);
    // Turning toward +rx (c > 0) puts LEFT (-rx) on the outside; turning toward -rx (c < 0) puts RIGHT (+rx) on the outside
    if (c > 0.0045) rawOutL[i] = Math.min(1, (c - 0.0045) / 0.018);
    if (c < -0.0045) rawOutR[i] = Math.min(1, (-c - 0.0045) / 0.018);
    // Kerbs sit on inside apex AND outside exit of corners; asymmetric weights look authentic
    if (absC > 0.0042) {
      const kStr = Math.min(1, (absC - 0.0042) / 0.006);
      rawKerbL[i] = c < 0 ? kStr : kStr * 0.92;
      rawKerbR[i] = c > 0 ? kStr : kStr * 0.92;
    }
    if (absC > 0.009) {
      rawBrake[i] = Math.min(1, (absC - 0.009) / 0.018);
    }
  }

  // Asymmetric braking-zone bell filter: swells early on corner entry (-18 samples) & tapers gracefully on exit (+12 samples)
  for (let i = 0; i < count; i++) {
    let accL = 0;
    let accR = 0;
    let wSum = 0;
    for (let k = -12; k <= 18; k++) {
      const u = (k + 12) / 30; // 0..1
      const w = 0.5 - 0.5 * Math.cos(u * Math.PI * 2);
      const idx = (i + k + count) % count;
      accL += rawOutL[idx] * w;
      accR += rawOutR[idx] * w;
      wSum += w;
    }
    const sL = Math.min(1, (accL / (wSum || 1)) * 1.9);
    const sR = Math.min(1, (accR / (wSum || 1)) * 1.9);
    // Smoothstep for natural teardrop curves
    const smoothL = sL * sL * (3 - 2 * sL);
    const smoothR = sR * sR * (3 - 2 * sR);
    out[i].outsideWeightL = smoothL;
    out[i].outsideWeightR = smoothR;

    // Smooth 7-sample kerb ramp (eliminates abrupt vertical cutoffs at corner entry & exit!)
    let kAccL = 0;
    let kAccR = 0;
    let kWSum = 0;
    for (let k = -6; k <= 6; k++) {
      const u = (k + 6) / 12;
      const w = 0.5 - 0.5 * Math.cos(u * Math.PI * 2);
      const idx = (i + k + count) % count;
      kAccL += rawKerbL[idx] * w;
      kAccR += rawKerbR[idx] * w;
      kWSum += w;
    }
    const kl = Math.min(1, (kAccL / (kWSum || 1)) * 1.35);
    const kr = Math.min(1, (kAccR / (kWSum || 1)) * 1.35);
    out[i].kerbWeightL = kl * kl * (3 - 2 * kl);
    out[i].kerbWeightR = kr * kr * (3 - 2 * kr);

    // Braking-zone rubber darkening ahead of corner apexes (+2 to +18 samples ahead)
    let bAcc = 0;
    let bWSum = 0;
    for (let k = 2; k <= 18; k++) {
      const u = (k - 2) / 16;
      const w = Math.sin(u * Math.PI);
      const idx = (i + k) % count;
      bAcc += rawBrake[idx] * w;
      bWSum += w;
    }
    const bw = Math.min(1, (bAcc / (bWSum || 1)) * 1.65);
    out[i].brakingWeight = bw * bw * (3 - 2 * bw);

    if (isStreet) {
      // Monaco street walls hug tightly, widening slightly only at escape pockets
      out[i].runoffEndL = 6.02 + smoothL * 0.55;
      out[i].runoffEndR = 6.02 + smoothR * 0.55;
      out[i].gravelEndL = out[i].runoffEndL;
      out[i].gravelEndR = out[i].runoffEndR;
      out[i].wallOffL = out[i].runoffEndL + 0.08;
      out[i].wallOffR = out[i].runoffEndR + 0.08;
    } else {
      // Permanent Grade 1 circuits: narrow clean grass edge on straights, wide sculpted painted runoff + gravel trap on outside of corners!
      const prog = i / count;
      const inPitZone = prog < 0.085 || prog > 0.91;
      const organicJitter = 0.35 * Math.sin(prog * Math.PI * 18) + 0.2 * Math.cos(prog * Math.PI * 31);
      const baseRunL = 7.0 + smoothL * 2.75;
      const baseRunR = (inPitZone ? 8.2 : 7.0) + smoothR * 2.75;
      const gravAddL = smoothL > 0.08 ? smoothL * 6.8 : 0;
      const gravAddR = smoothR > 0.08 ? smoothR * 6.8 : 0;

      out[i].runoffEndL = baseRunL;
      out[i].runoffEndR = baseRunR;
      out[i].gravelEndL = baseRunL + gravAddL;
      out[i].gravelEndR = baseRunR + gravAddR;
      out[i].wallOffL = Math.max(9.6 + organicJitter, out[i].gravelEndL + 0.35);
      out[i].wallOffR = Math.max(
        (inPitZone ? 10.6 : 9.6) - organicJitter,
        out[i].gravelEndR + 0.35
      );
    }
  }

  return out;
}

/** Smoothly samples world pose, 3D slopePitch, corner bankAngle & curvature from the 1,200-sample curve */
function sampleHighResPose(samples: HighResTrackSample[], progress: number) {
  const n = samples.length;
  if (n === 0) {
    return {
      x: 0,
      y: 0,
      z: 0,
      rx: 1,
      rz: 0,
      heading: 0,
      slopePitch: 0,
      bankAngle: 0,
      signedCurvature: 0,
    };
  }
  const norm = ((progress % 1) + 1) % 1;
  const exact = norm * n;
  const idx = Math.floor(exact) % n;
  const nextIdx = (idx + 1) % n;
  const t = exact - Math.floor(exact);
  const a = samples[idx];
  const b = samples[nextIdx];
  const heading = lerpAngle(a.heading, b.heading, t);
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    z: a.z + (b.z - a.z) * t,
    rx: -Math.cos(heading),
    rz: Math.sin(heading),
    heading,
    slopePitch: a.slopePitch + (b.slopePitch - a.slopePitch) * t,
    bankAngle: a.bankAngle + (b.bankAngle - a.bankAngle) * t,
    signedCurvature: a.signedCurvature + (b.signedCurvature - a.signedCurvature) * t,
  };
}

function clampLateralOffset(s: HighResTrackSample, offset: number): number {
  if (offset > 0) return Math.min(offset, s.maxRightOffset);
  if (offset < 0) return Math.max(offset, -s.maxLeftOffset);
  return 0;
}

/**
 * Builds a non-overlapping, zero-fold banked track surface strip with upward (+Y) winding & true arc-length UVs.
 */
function buildTrackStripGeometry(
  samples: HighResTrackSample[],
  offsetA: number,
  offsetB: number,
  yA: number,
  yB: number,
  metersPerTileV: number,
  uTilesAcross = 1,
  onlyOnCorners = false,
  applyBanking = true,
  applyBrakingTint = false
): THREE.BufferGeometry {
  const n = samples.length;
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  const totalLoopDist =
    n > 1
      ? samples[n - 1].arcDist +
        Math.hypot(samples[0].x - samples[n - 1].x, samples[0].z - samples[n - 1].z)
      : 1;

  for (let i = 0; i <= n; i++) {
    const s = samples[i % n];
    const dist = i === n ? totalLoopDist : s.arcDist;
    const v = dist / metersPerTileV;

    const cA = clampLateralOffset(s, offsetA);
    const cB = clampLateralOffset(s, offsetB);
    const effA = offsetA < offsetB ? Math.min(cA, cB - 0.04) : cA;
    const effB = offsetA < offsetB ? cB : Math.max(cB, cA + 0.04);

    const bankSin = applyBanking ? Math.sin(s.bankAngle) : 0;
    const bankYA = -effA * bankSin;
    const bankYB = -effB * bankSin;

    positions.push(
      s.x + s.rx * effA,
      s.y + yA + bankYA,
      s.z + s.rz * effA,
      s.x + s.rx * effB,
      s.y + yB + bankYB,
      s.z + s.rz * effB
    );
    normals.push(0, 1, 0, 0, 1, 0);
    uvs.push(0, v, uTilesAcross, v);
    if (applyBrakingTint) {
      const shade = 1.0 - s.brakingWeight * 0.2;
      colors.push(shade, shade, shade, shade, shade, shade);
    }

    if (i < n) {
      const next = samples[(i + 1) % n];
      const include =
        !onlyOnCorners ||
        Math.abs(s.signedCurvature) > 0.0048 ||
        Math.abs(next.signedCurvature) > 0.0048;
      if (include) {
        const base = i * 2;
        indices.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  if (applyBrakingTint) {
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  }
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds an organic variable-width strip (used for corner-widening runoff, outside-corner gravel traps,
 * and lush infield/outfield grass aprons between narrow straights and the 3D barriers).
 */
function buildDynamicBandGeometry(
  samples: HighResTrackSample[],
  sideSign: -1 | 1,
  getInnerMag: (s: HighResTrackSample) => number,
  getOuterMag: (s: HighResTrackSample) => number,
  yInner: number,
  yOuter: number,
  metersPerTileV: number,
  metersPerTileU: number,
  minSpanToRender = 0.08
): THREE.BufferGeometry {
  const n = samples.length;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const totalLoopDist =
    n > 1
      ? samples[n - 1].arcDist +
        Math.hypot(samples[0].x - samples[n - 1].x, samples[0].z - samples[n - 1].z)
      : 1;

  for (let i = 0; i <= n; i++) {
    const s = samples[i % n];
    const dist = i === n ? totalLoopDist : s.arcDist;
    const v = dist / metersPerTileV;

    const rawA = sideSign > 0 ? getInnerMag(s) : -getOuterMag(s);
    const rawB = sideSign > 0 ? getOuterMag(s) : -getInnerMag(s);
    const effA = clampLateralOffset(s, rawA);
    const effB = clampLateralOffset(s, rawB);
    const span = Math.max(0.02, effB - effA);

    const bankSin = Math.sin(s.bankAngle);
    const yA = sideSign > 0 ? yInner : yOuter;
    const yB = sideSign > 0 ? yOuter : yInner;

    positions.push(
      s.x + s.rx * effA,
      s.y + yA - effA * bankSin,
      s.z + s.rz * effA,
      s.x + s.rx * effB,
      s.y + yB - effB * bankSin,
      s.z + s.rz * effB
    );
    uvs.push(0, v, span / metersPerTileU, v);

    if (i < n) {
      const next = samples[(i + 1) % n];
      const spanA = getOuterMag(s) - getInnerMag(s);
      const spanB = getOuterMag(next) - getInnerMag(next);
      if (spanA > minSpanToRender || spanB > minSpanToRender) {
        const base = i * 2;
        indices.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds true 3D Beveled Stepped FIA Kerbs (4-point trapezoidal cross-section with raised inner crown & outer drop)
 * so sunlight catches real 3D bevel highlights on every corner!
 */
function build3DBeveledKerbGeometry(
  samples: HighResTrackSample[],
  sideSign: -1 | 1,
  innerMag: number,
  outerMag: number,
  metersPerTileV: number
): THREE.BufferGeometry {
  const n = samples.length;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const cols = 4;

  const totalLoopDist =
    n > 1
      ? samples[n - 1].arcDist +
        Math.hypot(samples[0].x - samples[n - 1].x, samples[0].z - samples[n - 1].z)
      : 1;

  const width = outerMag - innerMag;
  // Local profile along magnitude from centerline: [mag, yFull, u]
  const profile: Array<[number, number, number]> = [
    [innerMag, 0.08, 0.0],
    [innerMag + width * 0.16, 0.148, 0.16],
    [innerMag + width * 0.84, 0.136, 0.84],
    [outerMag, 0.05, 1.0],
  ];

  for (let i = 0; i <= n; i++) {
    const s = samples[i % n];
    const dist = i === n ? totalLoopDist : s.arcDist;
    const v = dist / metersPerTileV;
    const bankSin = Math.sin(s.bankAngle);
    const kw = sideSign > 0 ? s.kerbWeightR : s.kerbWeightL;

    // Order vertices strictly from smaller offset (-rx) to larger offset (+rx) for upward (+Y) winding
    const ordered = sideSign > 0 ? profile : [...profile].reverse();
    for (let c = 0; c < cols; c++) {
      const [mag, pyFull, pu] = ordered[c];
      const eff = clampLateralOffset(s, sideSign * mag);
      // Smoothly ramp kerb crown height up from flush asphalt (0.074m) -> full 3D bevel -> flush taper
      const py = 0.074 + (pyFull - 0.074) * kw;
      positions.push(
        s.x + s.rx * eff,
        s.y + py - eff * bankSin,
        s.z + s.rz * eff
      );
      uvs.push(pu, v);
    }

    if (i < n) {
      const next = samples[(i + 1) % n];
      const nextKw = sideSign > 0 ? next.kerbWeightR : next.kerbWeightL;
      if (kw > 0.025 || nextKw > 0.025) {
        for (let c = 0; c < cols - 1; c++) {
          const a = i * cols + c;
          const b = a + 1;
          const d = (i + 1) * cols + c;
          const e = d + 1;
          indices.push(a, b, d, b, e, d);
        }
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds an authentic apex-hugging rubberized F1 racing groove that sweeps wide on entry,
 * kisses the inside apex kerb where the 20 cars drive, and drifts wide on corner exit.
 */
function buildApexRacingGrooveGeometry(
  samples: HighResTrackSample[],
  halfWidth: number,
  maxShift: number,
  yOff: number,
  metersPerTileV: number
): THREE.BufferGeometry {
  const n = samples.length;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const totalLoopDist =
    n > 1
      ? samples[n - 1].arcDist +
        Math.hypot(samples[0].x - samples[n - 1].x, samples[0].z - samples[n - 1].z)
      : 1;

  for (let i = 0; i <= n; i++) {
    const idx = i % n;
    const s = samples[idx];
    const ahead = samples[(idx + 7) % n];
    const behind = samples[(idx - 6 + n) % n];
    const dist = i === n ? totalLoopDist : s.arcDist;
    const v = dist / metersPerTileV;

    const apexBlend =
      s.signedCurvature * 0.65 + ahead.signedCurvature * 0.35 - behind.signedCurvature * 0.22;
    const center = Math.max(-maxShift, Math.min(maxShift, apexBlend * 76));
    const effA = clampLateralOffset(s, center - halfWidth);
    const effB = clampLateralOffset(s, center + halfWidth);
    const bankSin = Math.sin(s.bankAngle);

    positions.push(
      s.x + s.rx * effA,
      s.y + yOff - effA * bankSin,
      s.z + s.rz * effA,
      s.x + s.rx * effB,
      s.y + yOff - effB * bankSin,
      s.z + s.rz * effB
    );
    uvs.push(0, v, 1, v);

    if (i < n) {
      const base = i * 2;
      indices.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a continuous 4-ring sculpted organic hillside terrain mesh textured with real Poly Haven grass
 * + natural vertex-color AO shading and gentle multi-octave undulations so elevated tracks blend naturally,
 * with a non-adjacent track-clearance guard so embankments NEVER clip onto nearby hairpin/chicane asphalt!
 */
function buildOrganicEmbankmentGeometry(
  samples: HighResTrackSample[],
  sideSign: -1 | 1,
  isStreet: boolean,
  groundY = -0.34
): THREE.BufferGeometry {
  const n = samples.length;
  const cols = 4;
  const positions: number[] = [];
  const colors: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const totalLoopDist =
    n > 1
      ? samples[n - 1].arcDist +
        Math.hypot(samples[0].x - samples[n - 1].x, samples[0].z - samples[n - 1].z)
      : 1;

  const minClearSq = 13.5 * 13.5;

  // Natural ambient occlusion & sunlit hillside tinting (multiplies with Poly Haven grass texture)
  const colWallAO = new THREE.Color(isStreet ? '#8c9096' : '#85967a');
  const colMidHill = new THREE.Color(isStreet ? '#b8b2a6' : '#c8d4ba');
  const colMeadow = new THREE.Color(isStreet ? '#9e9c96' : '#aebf9e');
  const tmpCol = new THREE.Color();

  for (let i = 0; i <= n; i++) {
    const idx = i % n;
    const s = samples[idx];
    const dist = i === n ? totalLoopDist : s.arcDist;
    const v = dist / 18.0;
    const wallMag = sideSign > 0 ? s.wallOffR : s.wallOffL;
    const effEdge = clampLateralOffset(s, wallMag * sideSign);
    const isTightInner =
      Math.abs(s.signedCurvature) > 0.013 && Math.sign(s.signedCurvature) === sideSign;

    const spanScale = isTightInner ? 0.34 : isStreet ? 0.55 : 1.0;
    const d1 = 6.5 * spanScale;
    const d2 = 16.5 * spanScale;
    const d3 = 32.0 * spanScale;

    const topY = s.y - 0.04 - effEdge * Math.sin(s.bankAngle);
    const hillUndulation =
      (isStreet ? 0.4 : 1.25) *
      (0.5 * Math.sin(dist * 0.045 + sideSign) + 0.35 * Math.cos(dist * 0.095));

    const y1 = Math.max(groundY + 0.05, topY * 0.68 + groundY * 0.32 + hillUndulation * 0.45);
    const y2 = Math.max(groundY + 0.02, topY * 0.22 + groundY * 0.78 + hillUndulation * 0.25);

    const ringSpecs: Array<{ off: number; y: number; u: number; col: THREE.Color; isInnerEdge: boolean }> = [
      { off: effEdge, y: topY, u: 0, col: colWallAO, isInnerEdge: true },
      { off: effEdge + sideSign * d1, y: y1, u: d1 / 14, col: colMidHill, isInnerEdge: false },
      { off: effEdge + sideSign * d2, y: y2, u: d2 / 14, col: colMidHill, isInnerEdge: false },
      { off: effEdge + sideSign * d3, y: groundY, u: d3 / 14, col: colMeadow, isInnerEdge: false },
    ];

    const ordered = sideSign > 0 ? ringSpecs : [...ringSpecs].reverse();
    for (let c = 0; c < cols; c++) {
      const r = ordered[c];
      const vx = s.x + s.rx * r.off;
      const vz = s.z + s.rz * r.off;
      let vy = r.y;

      // Guard outer embankment rings so they NEVER rise above any non-adjacent hairpin/chicane asphalt
      if (!r.isInnerEdge) {
        for (let j = 0; j < n; j += 4) {
          const wrapDiff = Math.min(Math.abs(j - idx), n - Math.abs(j - idx));
          if (wrapDiff < 22) continue;
          const other = samples[j];
          const dx = vx - other.x;
          const dz = vz - other.z;
          if (dx * dx + dz * dz < minClearSq) {
            vy = Math.min(vy, other.y - 0.38);
          }
        }
      }

      positions.push(vx, vy, vz);
      uvs.push(r.u, v);
      // Subtle organic patchiness across the hillside
      const patch = 0.94 + 0.08 * Math.sin(dist * 0.07 + c * 1.9);
      tmpCol.copy(r.col).multiplyScalar(patch);
      colors.push(tmpCol.r, tmpCol.g, tmpCol.b);
    }

    if (i < n) {
      for (let c = 0; c < cols - 1; c++) {
        const a = i * cols + c;
        const b = a + 1;
        const d = (i + 1) * cols + c;
        const e = d + 1;
        indices.push(a, b, d, b, e, d);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds solid 3D Profiled Tecpro / Armco Safety Barriers (front face, beveled top rail, rear backing)
 * following the dynamic organic track envelope — ZERO paper-thin planes!
 */
function build3DProfiledWallGeometry(
  samples: HighResTrackSample[],
  sideSign: -1 | 1,
  yBottom: number,
  yTop: number,
  thickness: number,
  metersPerTileU: number
): THREE.BufferGeometry {
  const n = samples.length;
  const cols = 4;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const totalLoopDist =
    n > 1
      ? samples[n - 1].arcDist +
        Math.hypot(samples[0].x - samples[n - 1].x, samples[0].z - samples[n - 1].z)
      : 1;

  for (let i = 0; i <= n; i++) {
    const s = samples[i % n];
    const dist = i === n ? totalLoopDist : s.arcDist;
    const u = dist / metersPerTileU;
    const wallMag = sideSign > 0 ? s.wallOffR : s.wallOffL;
    const effInner = clampLateralOffset(s, wallMag * sideSign);
    const effOuter = effInner + sideSign * thickness;
    const bankY = -effInner * Math.sin(s.bankAngle);

    // Order strictly left (-rx) to right (+rx) so all 3 faces (front, top cap, rear) have outward normals!
    const lowOff = Math.min(effInner, effOuter);
    const highOff = Math.max(effInner, effOuter);

    const pts: Array<[number, number, number]> = [
      [lowOff, s.y + yBottom + bankY, 0.0],
      [lowOff, s.y + yTop + bankY, 0.96],
      [highOff, s.y + yTop + bankY, 0.98],
      [highOff, s.y + yBottom + bankY, 0.0],
    ];

    for (let c = 0; c < cols; c++) {
      const [off, py, tv] = pts[c];
      positions.push(s.x + s.rx * off, py, s.z + s.rz * off);
      uvs.push(u, tv);
    }

    if (i < n) {
      for (let c = 0; c < cols - 1; c++) {
        const a = i * cols + c;
        const b = a + 1;
        const d = (i + 1) * cols + c;
        const e = d + 1;
        indices.push(a, b, d, b, e, d);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/** Soft dark radial AO contact shadow placed directly under each car floor */
let cachedCarShadowTex: THREE.CanvasTexture | null = null;
function getCarShadowTexture(): THREE.CanvasTexture {
  if (cachedCarShadowTex) return cachedCarShadowTex;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 512;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(128, 256, 28, 128, 256, 122);
  g.addColorStop(0, 'rgba(0, 0, 0, 0.82)');
  g.addColorStop(0.58, 'rgba(0, 0, 0, 0.42)');
  g.addColorStop(1, 'rgba(0, 0, 0, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 512);
  const tex = new THREE.CanvasTexture(c);
  cachedCarShadowTex = tex;
  return tex;
}

/** Smooth rubberized racing groove overlay */
let cachedGrooveTex: THREE.CanvasTexture | null = null;
function getRacingGrooveTexture(anisotropy: number): THREE.CanvasTexture {
  if (cachedGrooveTex) return cachedGrooveTex;
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext('2d')!;
  const g = ctx.createLinearGradient(0, 0, 512, 0);
  g.addColorStop(0.0, 'rgba(10, 12, 16, 0.0)');
  g.addColorStop(0.22, 'rgba(10, 12, 16, 0.25)');
  g.addColorStop(0.34, 'rgba(8, 10, 14, 0.42)');
  g.addColorStop(0.5, 'rgba(12, 14, 18, 0.14)');
  g.addColorStop(0.66, 'rgba(8, 10, 14, 0.42)');
  g.addColorStop(0.78, 'rgba(10, 12, 16, 0.25)');
  g.addColorStop(1.0, 'rgba(10, 12, 16, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 512, 512);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = anisotropy;
  cachedGrooveTex = tex;
  return tex;
}

/** Realistic fine-grain FIA green synthetic astroturf corner-exit texture with tire scuff wear */
let cachedAstroturfTex: THREE.CanvasTexture | null = null;
function getAstroturfTexture(anisotropy: number): THREE.CanvasTexture {
  if (cachedAstroturfTex) return cachedAstroturfTex;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#1e5e32';
  ctx.fillRect(0, 0, 256, 256);

  // Fine synthetic turf blade grain
  for (let i = 0; i < 3600; i++) {
    const x = (i * 53) % 256;
    const y = (i * 97) % 256;
    ctx.fillStyle = i % 3 === 0 ? 'rgba(62, 136, 76, 0.35)' : 'rgba(12, 42, 22, 0.32)';
    ctx.fillRect(x, y, 2, 3);
  }
  // Subtle dark rubber tire scrub marks from cars running wide over exit kerbs
  ctx.fillStyle = 'rgba(14, 18, 22, 0.16)';
  for (let i = 0; i < 10; i++) {
    ctx.fillRect(14 + ((i * 29) % 190), (i * 47) % 210, 18, 56);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = anisotropy;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.colorSpace = THREE.SRGBColorSpace;
  cachedAstroturfTex = tex;
  return tex;
}

/** High-resolution 512x128 FIA checkered start/finish strip */
let cachedCheckeredTex: THREE.CanvasTexture | null = null;
function getCheckeredLineTexture(anisotropy: number): THREE.CanvasTexture {
  if (cachedCheckeredTex) return cachedCheckeredTex;
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  const cols = 16;
  const rows = 4;
  const cw = c.width / cols;
  const ch = c.height / rows;
  for (let r = 0; r < rows; r++) {
    for (let col = 0; col < cols; col++) {
      ctx.fillStyle = (r + col) % 2 === 0 ? '#e5eaf0' : '#141a24';
      ctx.fillRect(col * cw, r * ch, cw, ch);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.anisotropy = anisotropy;
  tex.colorSpace = THREE.SRGBColorSpace;
  cachedCheckeredTex = tex;
  return tex;
}

/** Realistic weathered FIA Armco galvanized steel & concrete trackside barrier with tasteful sponsor boards */
let cachedBarrierWallTex: THREE.CanvasTexture | null = null;
function getBarrierWallTexture(anisotropy: number): THREE.CanvasTexture {
  if (cachedBarrierWallTex) return cachedBarrierWallTex;
  const c = document.createElement('canvas');
  c.width = 2048;
  c.height = 256;
  const ctx = c.getContext('2d')!;

  // Weathered galvanized steel / concrete base
  const grad = ctx.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, '#788492');
  grad.addColorStop(0.28, '#55606e');
  grad.addColorStop(0.5, '#828e9b');
  grad.addColorStop(0.75, '#47515e');
  grad.addColorStop(1, '#363f4b');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 2048, 256);

  // Subtle vertical Armco support posts
  ctx.fillStyle = 'rgba(15, 23, 42, 0.35)';
  for (let x = 0; x < 2048; x += 128) {
    ctx.fillRect(x, 0, 6, 256);
  }

  // Tasteful spaced FIA sponsor boards (50% clean Armco steel, 50% crisp dark sponsor boards)
  const boards = [
    { x: 140, w: 460, bg: '#111827', accent: '#f5c518', fg: '#f8fafc', text: 'PIRELLI' },
    { x: 1120, w: 480, bg: '#0f172a', accent: '#dc2626', fg: '#f1f5f9', text: 'APEX 26 · F1' },
  ];

  for (const b of boards) {
    ctx.fillStyle = b.bg;
    ctx.fillRect(b.x, 34, b.w, 188);
    ctx.fillStyle = b.accent;
    ctx.fillRect(b.x, 34, b.w, 12);
    ctx.fillStyle = b.fg;
    ctx.font = 'italic 900 72px "Barlow Condensed", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(b.text, b.x + b.w / 2, 134);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = anisotropy;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.colorSpace = THREE.SRGBColorSpace;
  cachedBarrierWallTex = tex;
  return tex;
}

/** High-resolution overhead sponsor bridge banner texture */
let cachedBridgeTex: THREE.CanvasTexture | null = null;
function getSponsorBridgeTexture(anisotropy: number): THREE.CanvasTexture {
  if (cachedBridgeTex) return cachedBridgeTex;
  const c = document.createElement('canvas');
  c.width = 2048;
  c.height = 384;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#0b111d';
  ctx.fillRect(0, 0, 2048, 384);
  ctx.fillStyle = '#e10600';
  ctx.fillRect(0, 0, 2048, 28);
  ctx.fillRect(0, 356, 2048, 28);
  ctx.fillStyle = '#f8fafc';
  ctx.font = 'italic 900 132px "Barlow Condensed", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('APEX 26   ·   PIRELLI   ·   HYBRID 350kW', 1024, 196);
  const tex = new THREE.CanvasTexture(c);
  tex.anisotropy = anisotropy;
  tex.colorSpace = THREE.SRGBColorSpace;
  cachedBridgeTex = tex;
  return tex;
}

/** Lightweight procedural sky fallback (used in Eco mode or before HDRI finishes loading) */
function AtmosphericSkyFallback({ simClient }: { simClient: SimWorkerClient }) {
  const matRef = useRef<THREE.ShaderMaterial | null>(null);
  const uniforms = useMemo(
    () => ({
      uTopColor: { value: new THREE.Color('#194980') },
      uHorizonColor: { value: new THREE.Color('#a3c8e2') },
      uGroundColor: { value: new THREE.Color('#273b2c') },
    }),
    []
  );
  const targetTop = useMemo(() => new THREE.Color(), []);
  const targetHorizon = useMemo(() => new THREE.Color(), []);

  useFrame((_, delta) => {
    if (!matRef.current) return;
    const w = simClient.latestState ? simClient.latestState.trackWetness / 100 : 0;
    targetTop.set(w > 0.5 ? '#1c2635' : w > 0.16 ? '#2d4057' : '#194980');
    targetHorizon.set(w > 0.5 ? '#425164' : w > 0.16 ? '#677c94' : '#a3c8e2');
    const step = Math.min(1, delta * 1.2);
    matRef.current.uniforms.uTopColor.value.lerp(targetTop, step);
    matRef.current.uniforms.uHorizonColor.value.lerp(targetHorizon, step);
  });

  return (
    <>
      <mesh scale={[1350, 1350, 1350]}>
        <sphereGeometry args={[1, 24, 16]} />
        <shaderMaterial
          ref={matRef}
          side={THREE.BackSide}
          depthWrite={false}
          uniforms={uniforms}
          vertexShader={`
            varying vec3 vWorldPos;
            void main() {
              vec4 wp = modelMatrix * vec4(position, 1.0);
              vWorldPos = normalize(wp.xyz);
              gl_Position = projectionMatrix * viewMatrix * wp;
            }
          `}
          fragmentShader={`
            uniform vec3 uTopColor;
            uniform vec3 uHorizonColor;
            uniform vec3 uGroundColor;
            varying vec3 vWorldPos;
            void main() {
              float h = vWorldPos.y;
              vec3 col = h >= 0.0
                ? mix(uHorizonColor, uTopColor, pow(clamp(h, 0.0, 1.0), 0.52))
                : mix(uHorizonColor, uGroundColor, clamp(-h * 3.0, 0.0, 1.0));
              gl_FragColor = vec4(col, 1.0);
            }
          `}
        />
      </mesh>
      <Environment resolution={128} frames={1}>
        <Lightformer form="circle" intensity={3.5} color="#fff7ed" position={[18, 28, 16]} scale={16} />
        <Lightformer
          form="ring"
          intensity={1.9}
          color="#bae6fd"
          position={[0, 18, 0]}
          rotation={[Math.PI / 2, 0, 0]}
          scale={26}
        />
      </Environment>
    </>
  );
}

/**
 * Builds a sleek curved F1 overhead sponsor fascia arc (replaces boxy flat bridge boards).
 */
function buildCurvedArchBannerGeometry(
  halfSpan: number,
  baseY: number,
  archRise: number,
  height: number
): THREE.BufferGeometry {
  const segs = 20;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= segs; i++) {
    const t = i / segs; // 0..1
    const u = t * 2 - 1; // -1..1
    const x = u * halfSpan;
    const yBot = baseY + (1 - u * u) * archRise;
    const yTop = yBot + height;
    const zBow = (1 - u * u) * 0.45;
    // Front & back thickness baked smoothly as curved arc
    positions.push(x, yBot, zBow, x, yTop, zBow);
    uvs.push(t, 0, t, 1);

    if (i < segs) {
      const a = i * 2;
      indices.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Photorealistic Organic Grand Prix Circuit Surface (Híbrido Pro):
 * - 1,200-sample banked spline from all 180 FIA GPS points
 * - Dynamic outside-corner painted runoff & photographic gravel traps (no rigid slot-car bands!)
 * - True 3D Beveled Stepped FIA Kerbs in country colors (Mexico tricolor, Spa red/yellow, etc.)
 * - True 3D Solid Profiled Tecpro / Armco Barriers following the organic track envelope
 * - 4-ring undulating photographic grass hillside embankments with vertex-color AO shading
 * - Sculpted curved F1 steel arch gantries with circular LED FIA start pods
 */
function CircuitEnvironment({
  circuit,
  samples,
  simClient,
}: {
  circuit: CircuitDefinition;
  samples: HighResTrackSample[];
  simClient: SimWorkerClient;
}) {
  const { gl } = useThree();
  const maxAniso = useMemo(() => Math.min(16, gl.capabilities.getMaxAnisotropy()), [gl]);
  const theme = useMemo(() => getCircuitVisualTheme(circuit.id), [circuit.id]);
  const isStreet = Boolean(theme.isStreetCircuit);

  const gantryHalfSpan = isStreet ? 6.0 : 7.4;
  const checkeredWidth = isStreet ? 8.35 : 9.95;

  // Dynamic organic track cross-section strips + 3D beveled kerbs + 3D solid walls + sculpted terrain embankments
  const geometries = useMemo(() => {
    if (samples.length < 4) return null;

    const archCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-gantryHalfSpan, -0.4, 0),
      new THREE.Vector3(-gantryHalfSpan * 0.88, 4.9, 0),
      new THREE.Vector3(-gantryHalfSpan * 0.42, 7.25, 0),
      new THREE.Vector3(0, 7.85, 0),
      new THREE.Vector3(gantryHalfSpan * 0.42, 7.25, 0),
      new THREE.Vector3(gantryHalfSpan * 0.88, 4.9, 0),
      new THREE.Vector3(gantryHalfSpan, -0.4, 0),
    ]);
    const archTube = new THREE.TubeGeometry(archCurve, 32, 0.24, 10, false);
    const archBanner = buildCurvedArchBannerGeometry(gantryHalfSpan * 0.88, 5.45, 1.35, 1.38);

    if (isStreet) {
      return {
        asphalt: buildTrackStripGeometry(samples, -4.2, 4.2, 0.08, 0.08, 9.0, 2, false, true, true),
        groove: buildApexRacingGrooveGeometry(samples, 1.75, 1.85, 0.088, 12.0),
        whiteLineL: buildTrackStripGeometry(samples, -4.16, -3.94, 0.095, 0.095, 10.0, 1),
        whiteLineR: buildTrackStripGeometry(samples, 3.94, 4.16, 0.095, 0.095, 10.0, 1),
        shoulderL: buildDynamicBandGeometry(
          samples,
          -1,
          () => 4.2,
          (s) => s.wallOffL,
          0.072,
          0.048,
          8.0,
          4.0
        ),
        shoulderR: buildDynamicBandGeometry(
          samples,
          1,
          () => 4.2,
          (s) => s.wallOffR,
          0.072,
          0.048,
          8.0,
          4.0
        ),
        kerbL: build3DBeveledKerbGeometry(samples, -1, 4.2, 5.12, 2.6),
        kerbR: build3DBeveledKerbGeometry(samples, 1, 4.2, 5.12, 2.6),
        astroturfL: null as THREE.BufferGeometry | null,
        astroturfR: null as THREE.BufferGeometry | null,
        runoffL: null as THREE.BufferGeometry | null,
        runoffR: null as THREE.BufferGeometry | null,
        gravelL: null as THREE.BufferGeometry | null,
        gravelR: null as THREE.BufferGeometry | null,
        vergeGrassL: null as THREE.BufferGeometry | null,
        vergeGrassR: null as THREE.BufferGeometry | null,
        wallL: build3DProfiledWallGeometry(samples, -1, -0.06, 1.24, 0.56, 34.0),
        wallR: build3DProfiledWallGeometry(samples, 1, -0.06, 1.24, 0.56, 34.0),
        embankL: buildOrganicEmbankmentGeometry(samples, -1, true, -0.34),
        embankR: buildOrganicEmbankmentGeometry(samples, 1, true, -0.34),
        archTube,
        archBanner,
      };
    }

    return {
      asphalt: buildTrackStripGeometry(samples, -5.0, 5.0, 0.08, 0.08, 9.0, 2, false, true, true),
      groove: buildApexRacingGrooveGeometry(samples, 2.05, 2.45, 0.088, 12.0),
      whiteLineL: buildTrackStripGeometry(samples, -4.96, -4.72, 0.095, 0.095, 10.0, 1),
      whiteLineR: buildTrackStripGeometry(samples, 4.72, 4.96, 0.095, 0.095, 10.0, 1),
      shoulderL: buildTrackStripGeometry(samples, -6.12, -5.0, 0.044, 0.072, 8.0, 1),
      shoulderR: buildTrackStripGeometry(samples, 5.0, 6.12, 0.072, 0.044, 8.0, 1),
      kerbL: build3DBeveledKerbGeometry(samples, -1, 5.0, 6.16, 2.8),
      kerbR: build3DBeveledKerbGeometry(samples, 1, 5.0, 6.16, 2.8),
      astroturfL: buildTrackStripGeometry(samples, -7.18, -6.14, 0.048, 0.056, 6.0, 1, true),
      astroturfR: buildTrackStripGeometry(samples, 6.14, 7.18, 0.056, 0.048, 6.0, 1, true),
      // Dynamic FIA painted tarmac runoff: narrow on straights, sweeping wide on outside of corners
      runoffL: buildDynamicBandGeometry(
        samples,
        -1,
        () => 6.1,
        (s) => s.runoffEndL,
        0.042,
        0.034,
        10.0,
        4.5
      ),
      runoffR: buildDynamicBandGeometry(
        samples,
        1,
        () => 6.1,
        (s) => s.runoffEndR,
        0.042,
        0.034,
        10.0,
        4.5
      ),
      // Dynamic photographic gravel traps: ONLY bloom organically on outside of braking zones & corners!
      gravelL: buildDynamicBandGeometry(
        samples,
        -1,
        (s) => s.runoffEndL,
        (s) => s.gravelEndL,
        0.034,
        0.02,
        10.0,
        6.0,
        0.22
      ),
      gravelR: buildDynamicBandGeometry(
        samples,
        1,
        (s) => s.runoffEndR,
        (s) => s.gravelEndR,
        0.034,
        0.02,
        10.0,
        6.0,
        0.22
      ),
      // Lush photographic grass infield/outfield apron connecting narrow straight edges to the 3D barriers!
      vergeGrassL: buildDynamicBandGeometry(
        samples,
        -1,
        (s) => s.gravelEndL,
        (s) => s.wallOffL + 0.25,
        0.024,
        0.015,
        14.0,
        14.0,
        0.06
      ),
      vergeGrassR: buildDynamicBandGeometry(
        samples,
        1,
        (s) => s.gravelEndR,
        (s) => s.wallOffR + 0.25,
        0.024,
        0.015,
        14.0,
        14.0,
        0.06
      ),
      wallL: build3DProfiledWallGeometry(samples, -1, -0.06, 1.18, 0.6, 36.0),
      wallR: build3DProfiledWallGeometry(samples, 1, -0.06, 1.18, 0.6, 36.0),
      embankL: buildOrganicEmbankmentGeometry(samples, -1, false, -0.34),
      embankR: buildOrganicEmbankmentGeometry(samples, 1, false, -0.34),
      archTube,
      archBanner,
    };
  }, [samples, isStreet, gantryHalfSpan]);

  useEffect(() => {
    return () => {
      if (!geometries) return;
      Object.values(geometries).forEach((g) => g?.dispose());
    };
  }, [geometries]);

  const [asphaltDiff, asphaltNor, asphaltRough, grassDiff, grassNor, gravelDiff, gravelNor] =
    useTexture([
      '/textures/asphalt_diff.webp',
      '/textures/asphalt_nor.webp',
      '/textures/asphalt_rough.webp',
      '/textures/grass_diff.webp',
      '/textures/grass_nor.webp',
      '/textures/gravel_diff.webp',
      '/textures/gravel_nor.webp',
    ]);

  // 1:1 world-meter tiled grass clones for organic hillsides & trackside verges (shares GPU image!)
  const { vergeGrassDiff, vergeGrassNor } = useMemo(() => {
    const d = grassDiff.clone();
    const n = grassNor.clone();
    d.wrapS = THREE.RepeatWrapping;
    d.wrapT = THREE.RepeatWrapping;
    d.repeat.set(1, 1);
    d.colorSpace = THREE.SRGBColorSpace;
    d.anisotropy = maxAniso;
    d.needsUpdate = true;

    n.wrapS = THREE.RepeatWrapping;
    n.wrapT = THREE.RepeatWrapping;
    n.repeat.set(1, 1);
    n.anisotropy = maxAniso;
    n.needsUpdate = true;
    return { vergeGrassDiff: d, vergeGrassNor: n };
  }, [grassDiff, grassNor, maxAniso]);

  useEffect(() => {
    return () => {
      vergeGrassDiff.dispose();
      vergeGrassNor.dispose();
    };
  }, [vergeGrassDiff, vergeGrassNor]);

  useEffect(() => {
    const all = [
      asphaltDiff,
      asphaltNor,
      asphaltRough,
      grassDiff,
      grassNor,
      gravelDiff,
      gravelNor,
    ];
    for (const tex of all) {
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.anisotropy = maxAniso;
      tex.minFilter = THREE.LinearMipmapLinearFilter;
      tex.magFilter = THREE.LinearFilter;
      tex.needsUpdate = true;
    }
    asphaltDiff.colorSpace = THREE.SRGBColorSpace;
    grassDiff.colorSpace = THREE.SRGBColorSpace;
    gravelDiff.colorSpace = THREE.SRGBColorSpace;
    grassDiff.repeat.set(92, 92);
    grassNor.repeat.set(92, 92);
  }, [asphaltDiff, asphaltNor, asphaltRough, grassDiff, grassNor, gravelDiff, gravelNor, maxAniso]);

  const kerbTex = useMemo(
    () => getCircuitKerbTexture(circuit.id, maxAniso),
    [circuit.id, maxAniso]
  );
  const runoffTex = useMemo(
    () => getPaintedRunoffTexture(circuit.id, maxAniso),
    [circuit.id, maxAniso]
  );
  const grooveTex = useMemo(() => getRacingGrooveTexture(maxAniso), [maxAniso]);
  const astroturfTex = useMemo(() => getAstroturfTexture(maxAniso), [maxAniso]);
  const checkeredTex = useMemo(() => getCheckeredLineTexture(maxAniso), [maxAniso]);
  const barrierWallTex = useMemo(() => getBarrierWallTexture(maxAniso), [maxAniso]);
  const bridgeTex = useMemo(() => getSponsorBridgeTexture(maxAniso), [maxAniso]);

  // Detect sharp corner apex peaks and place crisp Orange FIA Apex Bollards on the inside kerb edge
  const apexBollards = useMemo(() => {
    const spots: Array<{ x: number; y: number; z: number }> = [];
    const n = samples.length;
    if (n < 20) return spots;
    const kerbEdge = isStreet ? 4.82 : 5.75;
    let lastIdx = -40;
    for (let i = 0; i < n; i++) {
      const c = Math.abs(samples[i].signedCurvature);
      if (c < 0.017) continue;
      const prevC = Math.abs(samples[(i - 1 + n) % n].signedCurvature);
      const nextC = Math.abs(samples[(i + 1) % n].signedCurvature);
      if (c >= prevC && c >= nextC && i - lastIdx >= 26) {
        const s = samples[i];
        const innerSign = s.signedCurvature > 0 ? 1 : -1;
        const off = clampLateralOffset(s, innerSign * kerbEdge);
        spots.push({
          x: s.x + s.rx * off,
          y: s.y + 0.34 - off * Math.sin(s.bankAngle),
          z: s.z + s.rz * off,
        });
        lastIdx = i;
        if (spots.length >= 16) break;
      }
    }
    return spots;
  }, [samples, isStreet]);

  const bollardRef = useRef<THREE.InstancedMesh | null>(null);
  useEffect(() => {
    if (!bollardRef.current || apexBollards.length === 0) return;
    const dummy = new THREE.Object3D();
    apexBollards.forEach((b, i) => {
      dummy.position.set(b.x, b.y, b.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      bollardRef.current!.setMatrixAt(i, dummy.matrix);
    });
    bollardRef.current.instanceMatrix.needsUpdate = true;
  }, [apexBollards]);

  // GPU-instanced steel Armco structural H-posts behind the 3D barriers for realistic roadside rhythm
  const barrierPosts = useMemo(() => {
    const pts: Array<{ x: number; y: number; z: number; heading: number }> = [];
    const n = samples.length;
    if (n < 20) return pts;
    const stride = 12;
    for (let i = 0; i < n; i += stride) {
      const s = samples[i];
      for (const side of [-1, 1] as const) {
        const mag = (side > 0 ? s.wallOffR : s.wallOffL) + 0.65;
        const off = clampLateralOffset(s, side * mag);
        pts.push({
          x: s.x + s.rx * off,
          y: s.y + 0.56 - off * Math.sin(s.bankAngle),
          z: s.z + s.rz * off,
          heading: s.heading,
        });
      }
    }
    return pts;
  }, [samples]);

  const postRef = useRef<THREE.InstancedMesh | null>(null);
  useEffect(() => {
    if (!postRef.current || barrierPosts.length === 0) return;
    const dummy = new THREE.Object3D();
    barrierPosts.forEach((p, i) => {
      dummy.position.set(p.x, p.y, p.z);
      dummy.rotation.set(0, p.heading, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      postRef.current!.setMatrixAt(i, dummy.matrix);
    });
    postRef.current.instanceMatrix.needsUpdate = true;
  }, [barrierPosts]);

  const asphaltMatRef = useRef<THREE.MeshStandardMaterial | null>(null);
  const rainInstRef = useRef<THREE.InstancedMesh | null>(null);
  const rainCount = 320;

  const rainSeeds = useMemo(
    () =>
      Array.from({ length: rainCount }, (_, i) => ({
        x: ((i * 79.3) % 240) - 120,
        y: (i * 2.1) % 32,
        z: ((i * 113.1) % 220) - 110,
        speed: 28 + (i % 7) * 3.0,
      })),
    []
  );
  const rainDummy = useMemo(() => new THREE.Object3D(), []);

  useFrame((_, delta) => {
    const state = simClient.latestState;
    const wetness = state ? state.trackWetness / 100 : 0;

    if (asphaltMatRef.current) {
      asphaltMatRef.current.roughness = 0.82 - wetness * 0.64;
      asphaltMatRef.current.metalness = 0.05 + wetness * 0.42;
      asphaltMatRef.current.envMapIntensity = 0.9 + wetness * 0.85;
    }

    if (rainInstRef.current) {
      const visible = wetness > 0.14;
      rainInstRef.current.visible = visible;
      if (visible) {
        const activeDrops = Math.floor(rainCount * Math.min(1, wetness * 1.2));
        for (let i = 0; i < rainCount; i++) {
          if (i >= activeDrops) {
            rainDummy.scale.set(0, 0, 0);
          } else {
            const s = rainSeeds[i];
            s.y -= s.speed * delta;
            if (s.y < 0) s.y = 32;
            rainDummy.position.set(s.x, s.y, s.z);
            rainDummy.scale.set(0.06, 1.3, 0.06);
          }
          rainDummy.updateMatrix();
          rainInstRef.current.setMatrixAt(i, rainDummy.matrix);
        }
        rainInstRef.current.instanceMatrix.needsUpdate = true;
      }
    }
  });

  const bridgePoses = useMemo(() => {
    return [0, 0.34, 0.68].map((prog) => {
      const pose = sampleHighResPose(samples, prog);
      return {
        x: pose.x,
        y: pose.y,
        z: pose.z,
        heading: pose.heading,
        isStart: prog === 0,
      };
    });
  }, [samples]);

  const gridSlots = useMemo(() => {
    const laneOffset = isStreet ? 1.5 : 1.75;
    return Array.from({ length: 20 }, (_, idx) => {
      const prog = (((1 - 0.004 - idx * 0.0052) % 1) + 1) % 1;
      const pose = sampleHighResPose(samples, prog);
      const lane = idx % 2 === 0 ? -laneOffset : laneOffset;
      return {
        x: pose.x + pose.rx * lane,
        y: pose.y + 0.094 - lane * Math.sin(pose.bankAngle),
        z: pose.z + pose.rz * lane,
        heading: pose.heading,
        pitch: -pose.slopePitch,
        roll: pose.bankAngle,
      };
    });
  }, [samples, isStreet]);

  // Calibrated normal scales eliminate crawling specular shimmer when camera moves
  const asphaltNormalScale = useMemo(() => new THREE.Vector2(0.24, 0.24), []);
  const grassNormalScale = useMemo(() => new THREE.Vector2(0.28, 0.28), []);
  const gravelNormalScale = useMemo(() => new THREE.Vector2(0.32, 0.32), []);

  if (!geometries) return null;

  return (
    <group>
      {/* Real Poly Haven CC0 Photographic Turf / Grass Meadow */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.34, 0]} receiveShadow>
        <planeGeometry args={[1900, 1900]} />
        <meshStandardMaterial
          map={grassDiff}
          normalMap={grassNor}
          normalScale={grassNormalScale}
          roughness={0.94}
          metalness={0.01}
        />
      </mesh>

      {/* 4-Ring Sculpted Undulating Photographic Grass Hillsides (or Mediterranean Limestone Cliffs for Monaco) */}
      <mesh geometry={geometries.embankL} receiveShadow>
        {isStreet ? (
          <meshStandardMaterial vertexColors roughness={0.88} metalness={0.04} />
        ) : (
          <meshStandardMaterial
            map={vergeGrassDiff}
            normalMap={vergeGrassNor}
            normalScale={grassNormalScale}
            vertexColors
            roughness={0.94}
            metalness={0.01}
          />
        )}
      </mesh>
      <mesh geometry={geometries.embankR} receiveShadow>
        {isStreet ? (
          <meshStandardMaterial vertexColors roughness={0.88} metalness={0.04} />
        ) : (
          <meshStandardMaterial
            map={vergeGrassDiff}
            normalMap={vergeGrassNor}
            normalScale={grassNormalScale}
            vertexColors
            roughness={0.94}
            metalness={0.01}
          />
        )}
      </mesh>

      {/* Lush Photographic Trackside Grass Apron between narrow straight edges & 3D barriers */}
      {geometries.vergeGrassL && geometries.vergeGrassR && (
        <>
          <mesh geometry={geometries.vergeGrassL} receiveShadow>
            <meshStandardMaterial
              map={vergeGrassDiff}
              normalMap={vergeGrassNor}
              normalScale={grassNormalScale}
              roughness={0.93}
              metalness={0.01}
            />
          </mesh>
          <mesh geometry={geometries.vergeGrassR} receiveShadow>
            <meshStandardMaterial
              map={vergeGrassDiff}
              normalMap={vergeGrassNor}
              normalScale={grassNormalScale}
              roughness={0.93}
              metalness={0.01}
            />
          </mesh>
        </>
      )}

      {/* Dynamic Organic Poly Haven CC0 Gravel Traps (ONLY bloom on outside of corners & braking zones!) */}
      {geometries.gravelL && geometries.gravelR && (
        <>
          <mesh geometry={geometries.gravelL} receiveShadow>
            <meshStandardMaterial
              map={gravelDiff}
              normalMap={gravelNor}
              normalScale={gravelNormalScale}
              roughness={0.95}
              metalness={0.0}
            />
          </mesh>
          <mesh geometry={geometries.gravelR} receiveShadow>
            <meshStandardMaterial
              map={gravelDiff}
              normalMap={gravelNor}
              normalScale={gravelNormalScale}
              roughness={0.95}
              metalness={0.0}
            />
          </mesh>
        </>
      )}

      {/* Dynamic FIA Painted High-Grip Asphalt Runoff Strips (narrow on straights, wide on outside of corners) */}
      {geometries.runoffL && geometries.runoffR && (
        <>
          <mesh geometry={geometries.runoffL} receiveShadow>
            <meshStandardMaterial map={runoffTex} roughness={0.82} metalness={0.04} />
          </mesh>
          <mesh geometry={geometries.runoffR} receiveShadow>
            <meshStandardMaterial map={runoffTex} roughness={0.82} metalness={0.04} />
          </mesh>
        </>
      )}

      {/* Green FIA Astroturf Corner Exit Verges */}
      {geometries.astroturfL && geometries.astroturfR && (
        <>
          <mesh geometry={geometries.astroturfL} receiveShadow>
            <meshStandardMaterial map={astroturfTex} roughness={0.9} metalness={0.02} />
          </mesh>
          <mesh geometry={geometries.astroturfR} receiveShadow>
            <meshStandardMaterial map={astroturfTex} roughness={0.9} metalness={0.02} />
          </mesh>
        </>
      )}

      {/* Concrete/Urban Track Shoulders + True 3D Beveled Country-Authentic FIA Kerbs */}
      <mesh geometry={geometries.shoulderL} receiveShadow>
        <meshStandardMaterial color={isStreet ? '#48505c' : '#3c434f'} roughness={0.86} metalness={0.04} />
      </mesh>
      <mesh geometry={geometries.shoulderR} receiveShadow>
        <meshStandardMaterial color={isStreet ? '#48505c' : '#3c434f'} roughness={0.86} metalness={0.04} />
      </mesh>
      <mesh geometry={geometries.kerbL} receiveShadow>
        <meshStandardMaterial map={kerbTex} roughness={0.72} metalness={0.04} />
      </mesh>
      <mesh geometry={geometries.kerbR} receiveShadow>
        <meshStandardMaterial map={kerbTex} roughness={0.72} metalness={0.04} />
      </mesh>

      {/* 2K Poly Haven CC0 Photographic Asphalt PBR Surface with Braking-Zone Rubber Darkening */}
      <mesh geometry={geometries.asphalt} receiveShadow>
        <meshStandardMaterial
          ref={asphaltMatRef}
          map={asphaltDiff}
          normalMap={asphaltNor}
          normalScale={asphaltNormalScale}
          roughnessMap={asphaltRough}
          vertexColors
          roughness={0.82}
          metalness={0.05}
          envMapIntensity={0.9}
        />
      </mesh>

      {/* Apex-Hugging Rubberized Dark Racing Groove */}
      <mesh geometry={geometries.groove}>
        <meshBasicMaterial map={grooveTex} transparent depthWrite={false} opacity={0.76} />
      </mesh>

      {/* Crisp Painted FIA White Track-Limit Boundary Lines */}
      <mesh geometry={geometries.whiteLineL} receiveShadow>
        <meshStandardMaterial color="#f1f5f9" roughness={0.6} metalness={0.04} />
      </mesh>
      <mesh geometry={geometries.whiteLineR} receiveShadow>
        <meshStandardMaterial color="#f1f5f9" roughness={0.6} metalness={0.04} />
      </mesh>

      {/* Orange FIA Apex Bollards marking tight chicane & hairpin apexes */}
      {apexBollards.length > 0 && (
        <instancedMesh
          frustumCulled={false}
          ref={bollardRef}
          args={[undefined, undefined, apexBollards.length]}
        >
          <cylinderGeometry args={[0.075, 0.1, 0.58, 8]} />
          <meshStandardMaterial color="#f97316" roughness={0.35} metalness={0.08} />
        </instancedMesh>
      )}

      {/* Solid 3D Profiled Tecpro / Armco Trackside Barriers (front face, metallic top cap, rear backing) */}
      <mesh geometry={geometries.wallL} receiveShadow>
        <meshStandardMaterial map={barrierWallTex} roughness={0.44} metalness={0.26} />
      </mesh>
      <mesh geometry={geometries.wallR} receiveShadow>
        <meshStandardMaterial map={barrierWallTex} roughness={0.44} metalness={0.26} />
      </mesh>

      {/* Galvanized Steel Barrier Support Posts */}
      {barrierPosts.length > 0 && (
        <instancedMesh
          frustumCulled={false}
          ref={postRef}
          args={[undefined, undefined, barrierPosts.length]}
        >
          <cylinderGeometry args={[0.07, 0.085, 1.32, 6]} />
          <meshStandardMaterial color="#64748b" metalness={0.74} roughness={0.32} />
        </instancedMesh>
      )}

      {/* 20 Crisp Painted FIA Starting Grid Boxes */}
      {gridSlots.map((gs, idx) => (
        <group
          key={idx}
          position={[gs.x, gs.y, gs.z]}
          rotation={[gs.pitch, gs.heading, gs.roll, 'YXZ']}
        >
          <mesh position={[0, 0, 1.35]} rotation={[-Math.PI / 2, 0, 0]}>
            <planeGeometry args={[1.85, 0.14]} />
            <meshBasicMaterial color="#f8fafc" transparent opacity={0.82} />
          </mesh>
          <mesh position={[-0.88, 0, 0.72]} rotation={[-Math.PI / 2, 0, 0]}>
            <planeGeometry args={[0.1, 1.35]} />
            <meshBasicMaterial color="#f8fafc" transparent opacity={0.72} />
          </mesh>
          <mesh position={[0.88, 0, 0.72]} rotation={[-Math.PI / 2, 0, 0]}>
            <planeGeometry args={[0.1, 1.35]} />
            <meshBasicMaterial color="#f8fafc" transparent opacity={0.72} />
          </mesh>
        </group>
      ))}

      {/* Modern Sculpted Curved Steel Arch Sponsor Gantries & FIA Start Light Pod */}
      {bridgePoses.map((bp, idx) => (
        <group key={idx} position={[bp.x, bp.y, bp.z]} rotation={[0, bp.heading, 0]}>
          {/* Twin Curved Tubular Steel Arch Ribs */}
          <mesh geometry={geometries.archTube} position={[0, 0, -0.45]} castShadow receiveShadow>
            <meshStandardMaterial color="#d4dce6" metalness={0.72} roughness={0.24} />
          </mesh>
          <mesh geometry={geometries.archTube} position={[0, 0, 0.45]} castShadow receiveShadow>
            <meshStandardMaterial color="#d4dce6" metalness={0.72} roughness={0.24} />
          </mesh>
          {/* Tapered Concrete Footing Pedestals */}
          <mesh position={[-gantryHalfSpan, 0.45, 0]} castShadow>
            <cylinderGeometry args={[0.42, 0.62, 1.2, 10]} />
            <meshStandardMaterial color="#475569" roughness={0.78} metalness={0.12} />
          </mesh>
          <mesh position={[gantryHalfSpan, 0.45, 0]} castShadow>
            <cylinderGeometry args={[0.42, 0.62, 1.2, 10]} />
            <meshStandardMaterial color="#475569" roughness={0.78} metalness={0.12} />
          </mesh>
          {/* Curved Arched Sponsor Banner */}
          <mesh geometry={geometries.archBanner} castShadow>
            <meshStandardMaterial
              map={bridgeTex}
              roughness={0.35}
              metalness={0.22}
              side={THREE.DoubleSide}
            />
          </mesh>
          {bp.isStart && (
            <>
              {/* Sleek Aerodynamic FIA Start-Light Beam + 5 Circular Red LED Pods */}
              <mesh position={[0, 5.15, 0.42]} rotation={[0, 0, Math.PI / 2]}>
                <cylinderGeometry args={[0.12, 0.12, 6.2, 10]} />
                <meshStandardMaterial color="#1e293b" metalness={0.75} roughness={0.25} />
              </mesh>
              {[-2.4, -1.2, 0, 1.2, 2.4].map((lx, lIdx) => (
                <group key={lIdx} position={[lx, 4.88, 0.48]}>
                  <mesh rotation={[Math.PI / 2, 0, 0]}>
                    <cylinderGeometry args={[0.2, 0.22, 0.34, 12]} />
                    <meshStandardMaterial color="#0f172a" roughness={0.4} metalness={0.5} />
                  </mesh>
                  <mesh position={[0, 0, 0.18]} rotation={[Math.PI / 2, 0, 0]}>
                    <cylinderGeometry args={[0.14, 0.14, 0.04, 12]} />
                    <meshStandardMaterial
                      color="#ef4444"
                      emissive="#ef4444"
                      emissiveIntensity={1.8}
                      toneMapped={false}
                    />
                  </mesh>
                </group>
              ))}
              <mesh position={[0, 0.094, 0]} rotation={[-Math.PI / 2, 0, 0]}>
                <planeGeometry args={[checkeredWidth, 1.35]} />
                <meshBasicMaterial map={checkeredTex} />
              </mesh>
            </>
          )}
        </group>
      ))}

      {/* Instanced Dynamic Rain Particles */}
      <instancedMesh
        frustumCulled={false}
        ref={rainInstRef}
        args={[undefined, undefined, rainCount]}
        visible={false}
      >
        <boxGeometry args={[1, 1, 1]} />
        <meshBasicMaterial color="#cbd5e1" transparent opacity={0.42} />
      </instancedMesh>
    </group>
  );
}

interface RB22LodMeshEntry {
  key: string;
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
  worldMatrix: THREE.Matrix4;
  colorRole: 'paint' | 'accent' | 'led' | 'static';
}

/**
 * ALL 20 CARS ON TRACK using the real artist-sculpted RB22 2026 GLB (`f1-2026-rb22-lod.glb`)
 * via unified GPU InstancedMesh, complete with glossy Driver Helmets + Dark Mirrored Visors,
 * real sun shadows on hardware GPUs, 60 FPS velocity-extrapolated motion, and 3D hill/bank dynamics!
 */
function RacingCarsRB22Instanced({
  simClient,
  circuit,
  samples,
  selectedDriverId,
  simSpeed,
  shadowsEnabled,
}: {
  simClient: SimWorkerClient;
  circuit: CircuitDefinition;
  samples: HighResTrackSample[];
  selectedDriverId: string;
  simSpeed: SimSpeed;
  shadowsEnabled: boolean;
}) {
  const { gl } = useThree();
  const maxAniso = useMemo(() => Math.min(16, gl.capabilities.getMaxAnisotropy()), [gl]);
  const effectiveShadows = useMemo(
    () => shadowsEnabled && !isSoftwareWebGL(gl),
    [shadowsEnabled, gl]
  );
  const lodGltf = useRB22LodGLTF();
  const shadowTex = useMemo(() => getCarShadowTexture(), []);

  const selectedTeam = useMemo(() => {
    const drv = getDriverById(selectedDriverId);
    return getTeamById(drv?.teamId ?? 'redbull') ?? getTeamById('redbull')!;
  }, [selectedDriverId]);

  const totalLoopDist = useMemo(() => {
    const n = samples.length;
    if (n < 2) return 1400;
    return (
      samples[n - 1].arcDist +
      Math.hypot(samples[0].x - samples[n - 1].x, samples[0].z - samples[n - 1].z)
    );
  }, [samples]);

  const lodEntries = useMemo<RB22LodMeshEntry[]>(() => {
    lodGltf.scene.updateMatrixWorld(true);
    const entries: RB22LodMeshEntry[] = [];

    lodGltf.scene.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh) || !obj.geometry) return;
      const origMat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
      const srcStd = origMat instanceof THREE.MeshStandardMaterial ? origMat : null;
      const matName = origMat?.name ?? '';

      let colorRole: RB22LodMeshEntry['colorRole'] = 'static';
      let material: THREE.Material;

      if (matName === 'redbull_paint.007') {
        colorRole = 'paint';
        if (srcStd?.normalMap) {
          srcStd.normalMap.anisotropy = maxAniso;
          srcStd.normalMap.minFilter = THREE.LinearMipmapLinearFilter;
        }
        material = new THREE.MeshPhysicalMaterial({
          color: '#ffffff',
          roughness: 0.18,
          metalness: 0.44,
          clearcoat: 0.85,
          clearcoatRoughness: 0.08,
          normalMap: srcStd?.normalMap ?? null,
          envMapIntensity: 1.55,
        });
      } else if (matName === 'redbull_color.005') {
        colorRole = 'accent';
        material = new THREE.MeshPhysicalMaterial({
          color: '#ffffff',
          roughness: 0.16,
          metalness: 0.48,
          clearcoat: 0.85,
          clearcoatRoughness: 0.08,
          envMapIntensity: 1.5,
        });
      } else if (matName === 'rear_light_2.007') {
        colorRole = 'led';
        material = new THREE.MeshBasicMaterial({ color: '#ffffff', toneMapped: false });
      } else {
        const clonedMat = (origMat as THREE.MeshStandardMaterial).clone();
        if ('envMapIntensity' in clonedMat) {
          clonedMat.envMapIntensity = 1.3;
        }
        for (const tex of [
          clonedMat.map,
          clonedMat.normalMap,
          clonedMat.roughnessMap,
          clonedMat.metalnessMap,
        ]) {
          if (!tex) continue;
          tex.anisotropy = maxAniso;
          tex.minFilter = THREE.LinearMipmapLinearFilter;
          tex.magFilter = THREE.LinearFilter;
        }
        material = clonedMat;
      }

      entries.push({
        key: `${obj.name}_${entries.length}`,
        geometry: obj.geometry,
        material,
        worldMatrix: obj.matrixWorld.clone(),
        colorRole,
      });
    });

    return entries;
  }, [lodGltf.scene, maxAniso]);

  useEffect(() => {
    return () => {
      lodEntries.forEach((e) => e.material.dispose());
    };
  }, [lodEntries]);

  const heroGroupRef = useRef<THREE.Group | null>(null);
  const instRefs = useRef<Array<THREE.InstancedMesh | null>>([]);
  const helmetsRef = useRef<THREE.InstancedMesh | null>(null);
  const visorsRef = useRef<THREE.InstancedMesh | null>(null);
  const shadowsRef = useRef<THREE.InstancedMesh | null>(null);
  const highlightRef = useRef<THREE.Mesh | null>(null);
  const pitGhostRef = useRef<THREE.Mesh | null>(null);

  const selectedRef = useRef(selectedDriverId);
  selectedRef.current = selectedDriverId;
  const speedRef = useRef<SimSpeed>(simSpeed);
  speedRef.current = simSpeed;

  const smoothProgMapRef = useRef(new Map<string, number>());
  const laneMapRef = useRef(new Map<string, number>());
  const prevSpeedMapRef = useRef(new Map<string, number>());
  const rollMapRef = useRef(new Map<string, number>());
  const pitchMapRef = useRef(new Map<string, number>());

  const carMat = useMemo(() => new THREE.Matrix4(), []);
  const finalMat = useMemo(() => new THREE.Matrix4(), []);
  const zeroMat = useMemo(() => new THREE.Matrix4().makeScale(0, 0, 0), []);
  const helmetLocalMat = useMemo(() => {
    const m = new THREE.Matrix4();
    m.compose(
      new THREE.Vector3(0, 0.68, 0.08),
      new THREE.Quaternion(),
      new THREE.Vector3(0.92, 0.96, 1.1)
    );
    return m;
  }, []);
  const visorLocalMat = useMemo(() => {
    const m = new THREE.Matrix4();
    m.compose(
      new THREE.Vector3(0, 0.695, 0.155),
      new THREE.Quaternion(),
      new THREE.Vector3(0.94, 0.42, 0.85)
    );
    return m;
  }, []);
  const posVec = useMemo(() => new THREE.Vector3(), []);
  const scaleVec = useMemo(() => new THREE.Vector3(CAR_SCALE, CAR_SCALE, CAR_SCALE), []);
  const shadowScaleVec = useMemo(
    () => new THREE.Vector3(2.15 * CAR_SCALE, 5.5 * CAR_SCALE, 1),
    []
  );
  const isStreet = useMemo(
    () => Boolean(getCircuitVisualTheme(circuit.id).isStreetCircuit),
    [circuit.id]
  );

  const quat = useMemo(() => new THREE.Quaternion(), []);
  const euler = useMemo(() => new THREE.Euler(0, 0, 0, 'YXZ'), []);
  const subPos = useMemo(() => new THREE.Vector3(), []);
  const subQuat = useMemo(() => new THREE.Quaternion(), []);
  const roadQuat = useMemo(() => new THREE.Quaternion(), []);
  const roadEuler = useMemo(() => new THREE.Euler(0, 0, 0, 'YXZ'), []);
  const flatPlaneQuat = useMemo(
    () => new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0)),
    []
  );
  const colorTmp = useMemo(() => new THREE.Color(), []);

  useFrame(({ clock }, delta) => {
    const state = simClient.latestState;
    if (!state || !shadowsRef.current || samples.length === 0) return;

    const cars = state.cars;
    const clampedDt = Math.min(0.05, delta);
    const activeSpeed = speedRef.current;

    const pitLane = isStreet ? 4.85 : 6.4;
    const gridLane = isStreet ? 1.5 : 1.75;
    const maxApexLane = isStreet ? 2.15 : 2.95;
    const maxPassLane = isStreet ? 2.55 : 3.4;
    const apexGain = isStreet ? 62 : 82;
    const halfWbProg = (1.8 * CAR_SCALE) / Math.max(100, totalLoopDist);

    const computeApexLane = (prog: number) => {
      const p = sampleHighResPose(samples, prog);
      const ahead = sampleHighResPose(samples, (prog + 0.006) % 1);
      const exit = sampleHighResPose(samples, (prog - 0.005 + 1) % 1);
      const blend = p.signedCurvature * 0.65 + ahead.signedCurvature * 0.35 - exit.signedCurvature * 0.25;
      return Math.max(-maxApexLane, Math.min(maxApexLane, blend * apexGain));
    };

    for (let i = 0; i < cars.length; i++) {
      const car = cars[i];

      let smoothProg = smoothProgMapRef.current.get(car.driverId);
      if (smoothProg === undefined || state.status !== 'RACING' || activeSpeed === 0) {
        smoothProg = car.lapProgress;
      } else {
        const estSpeedMps = Math.max(25, car.speedKmh) / 3.6;
        const estDelta = (estSpeedMps / (circuit.lengthKm * 1000)) * clampedDt * activeSpeed;
        const predicted = (((smoothProg + estDelta) % 1) + 1) % 1;
        let diff = car.lapProgress - predicted;
        if (diff < -0.5) diff += 1;
        if (diff > 0.5) diff -= 1;
        if (Math.abs(diff) > 0.14) {
          smoothProg = car.lapProgress;
        } else {
          const pullRate = Math.min(1, clampedDt * (10 + activeSpeed * 2.4));
          smoothProg = (((predicted + diff * pullRate) % 1) + 1) % 1;
        }
      }
      smoothProgMapRef.current.set(car.driverId, smoothProg);

      const pose = sampleHighResPose(samples, smoothProg);

      const targetRoll =
        state.status === 'RACING'
          ? Math.max(-0.042, Math.min(0.042, -pose.signedCurvature * 1.45 * (car.speedKmh / 240)))
          : 0;
      const prevRoll = rollMapRef.current.get(car.driverId) ?? 0;
      const smoothRoll = prevRoll + (targetRoll - prevRoll) * Math.min(1, clampedDt * 8);
      rollMapRef.current.set(car.driverId, smoothRoll);

      const prevSpd = prevSpeedMapRef.current.get(car.driverId) ?? car.speedKmh;
      prevSpeedMapRef.current.set(car.driverId, car.speedKmh);
      const accel = car.speedKmh - prevSpd;
      const targetPitch =
        state.status === 'RACING' ? Math.max(-0.02, Math.min(0.02, -accel * 0.0018)) : 0;
      const prevPitch = pitchMapRef.current.get(car.driverId) ?? 0;
      const smoothPitch = prevPitch + (targetPitch - prevPitch) * Math.min(1, clampedDt * 8);
      pitchMapRef.current.set(car.driverId, smoothPitch);

      const curApex = computeApexLane(smoothProg);
      let targetLane = 0;
      if (car.inPitLane) {
        targetLane = pitLane;
      } else if (car.totalProgress < 0.03) {
        targetLane = car.gridPosition % 2 === 1 ? -gridLane : gridLane;
      } else {
        if (car.interval > 0 && car.interval < 0.68) {
          const passOffset = car.position % 2 === 0 ? 1.65 : -1.65;
          targetLane = Math.max(
            -maxPassLane,
            Math.min(maxPassLane, curApex * 0.45 + passOffset)
          );
        } else {
          targetLane = curApex;
        }
      }

      const prevLane = laneMapRef.current.get(car.driverId) ?? targetLane;
      const laneRate = Math.min(1, clampedDt * (4.5 * Math.max(1, Math.min(3, activeSpeed * 0.8))));
      const smoothLane = prevLane + (targetLane - prevLane) * laneRate;
      laneMapRef.current.set(car.driverId, smoothLane);

      // True 3.6m wheelbase steering yaw: align chassis along Front Axle -> Rear Axle vector on the racing line!
      let carHeading = pose.heading;
      if (!car.inPitLane && car.totalProgress >= 0.03) {
        const frontProg = (smoothProg + halfWbProg) % 1;
        const rearProg = (smoothProg - halfWbProg + 1) % 1;
        const fPose = sampleHighResPose(samples, frontProg);
        const rPose = sampleHighResPose(samples, rearProg);
        const laneDelta = smoothLane - curApex;
        const laneTurnBias = (targetLane - smoothLane) * 0.16;
        const fLane = computeApexLane(frontProg) + laneDelta + laneTurnBias;
        const rLane = computeApexLane(rearProg) + laneDelta - laneTurnBias;
        const fx = fPose.x + fPose.rx * fLane;
        const fz = fPose.z + fPose.rz * fLane;
        const rxPos = rPose.x + rPose.rx * rLane;
        const rzPos = rPose.z + rPose.rz * rLane;
        carHeading = Math.atan2(fx - rxPos, fz - rzPos);
      }

      const surfaceY = pose.y - smoothLane * Math.sin(pose.bankAngle);
      const cx = pose.x + pose.rx * smoothLane;
      const cy = surfaceY + 0.082 + 0.032 * CAR_SCALE;
      const cz = pose.z + pose.rz * smoothLane;

      const carPitch = -pose.slopePitch + smoothPitch;
      const carRoll = pose.bankAngle + smoothRoll;

      posVec.set(cx, cy, cz);
      euler.set(carPitch, carHeading, carRoll, 'YXZ');
      quat.setFromEuler(euler);
      carMat.compose(posVec, quat, scaleVec);

      // 1. Grounded Dark AO Contact Shadow lying 100% flush with 3D hills & banked corners
      roadEuler.set(-pose.slopePitch, carHeading, pose.bankAngle, 'YXZ');
      roadQuat.setFromEuler(roadEuler);
      subQuat.copy(roadQuat).multiply(flatPlaneQuat);
      subPos.set(cx, surfaceY + 0.098, cz);
      finalMat.compose(subPos, subQuat, shadowScaleVec);
      shadowsRef.current.setMatrixAt(i, finalMat);

      const isSelected = car.driverId === selectedRef.current;
      if (isSelected && highlightRef.current) {
        const pulse = 1 + Math.sin(clock.elapsedTime * 5) * 0.05;
        highlightRef.current.position.set(cx, surfaceY + 0.108, cz);
        highlightRef.current.quaternion.copy(subQuat);
        highlightRef.current.scale.set(pulse, pulse, 1);
      }

      // Render the selected driver using the 69.8K-tri Hero RB22 GLB with 100% crisp sponsor decals!
      const useHeroMesh = isSelected && heroGroupRef.current !== null;
      if (useHeroMesh && heroGroupRef.current) {
        heroGroupRef.current.visible = true;
        heroGroupRef.current.position.set(cx, surfaceY + 0.082, cz);
        heroGroupRef.current.quaternion.copy(quat);
      }

      // 2. Instanced Driver Helmet + Mirrored Visor for the 19 rival cars (Hero car includes its own driver)
      if (helmetsRef.current && visorsRef.current) {
        if (useHeroMesh) {
          helmetsRef.current.setMatrixAt(i, zeroMat);
          visorsRef.current.setMatrixAt(i, zeroMat);
        } else {
          finalMat.multiplyMatrices(carMat, helmetLocalMat);
          helmetsRef.current.setMatrixAt(i, finalMat);
          colorTmp.set(car.teamAccent);
          helmetsRef.current.setColorAt(i, colorTmp);

          finalMat.multiplyMatrices(carMat, visorLocalMat);
          visorsRef.current.setMatrixAt(i, finalMat);
        }
      }

      const blink = state.trackWetness > 20 && Math.sin(clock.elapsedTime * 11 + i) > 0;

      // 3. 19 rival cars via smooth-normal RB22 LOD InstancedMeshes (selected slot hidden when Hero is active)
      for (let m = 0; m < lodEntries.length; m++) {
        const inst = instRefs.current[m];
        if (!inst) continue;

        if (useHeroMesh) {
          inst.setMatrixAt(i, zeroMat);
          continue;
        }

        const entry = lodEntries[m];
        finalMat.multiplyMatrices(carMat, entry.worldMatrix);
        inst.setMatrixAt(i, finalMat);

        if (entry.colorRole === 'paint') {
          colorTmp.set(car.teamColor);
          inst.setColorAt(i, colorTmp);
        } else if (entry.colorRole === 'accent') {
          colorTmp.set(car.teamAccent);
          inst.setColorAt(i, colorTmp);
        } else if (entry.colorRole === 'led') {
          colorTmp.set(car.overrideActive ? '#38bdf8' : blink ? '#ff1e1e' : '#b91c1c');
          inst.setColorAt(i, colorTmp);
        }
      }
    }

    shadowsRef.current.instanceMatrix.needsUpdate = true;
    if (helmetsRef.current) {
      helmetsRef.current.instanceMatrix.needsUpdate = true;
      if (helmetsRef.current.instanceColor) helmetsRef.current.instanceColor.needsUpdate = true;
    }
    if (visorsRef.current) {
      visorsRef.current.instanceMatrix.needsUpdate = true;
    }
    for (let m = 0; m < lodEntries.length; m++) {
      const inst = instRefs.current[m];
      if (!inst) continue;
      inst.instanceMatrix.needsUpdate = true;
      if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    }

    // 3D Pit Exit Projection beacon
    const proj = state.pitProjections[selectedRef.current];
    if (pitGhostRef.current) {
      if (proj) {
        const gp = sampleHighResPose(samples, proj.predictedLapProgress);
        pitGhostRef.current.visible = true;
        pitGhostRef.current.position.set(
          gp.x,
          gp.y + 1.15 + Math.sin(clock.elapsedTime * 4) * 0.25,
          gp.z
        );
        (pitGhostRef.current.material as THREE.MeshBasicMaterial).color.set(
          proj.inTraffic ? '#f97316' : '#22c55e'
        );
      } else {
        pitGhostRef.current.visible = false;
      }
    }
  });

  return (
    <group>
      {/* Grounded AO Contact Shadows under all 20 cars */}
      <instancedMesh frustumCulled={false} ref={shadowsRef} args={[undefined, undefined, 20]}>
        <planeGeometry args={[1, 1]} />
        <meshBasicMaterial map={shadowTex} transparent depthWrite={false} opacity={0.82} />
      </instancedMesh>

      {/* Hero Selected Car: 69.8K-tri RB22 with 100% crisp Oracle/Red Bull/Honda/Pirelli sponsors & 16x anisotropy */}
      <SilentPropBoundary>
        <Suspense fallback={null}>
          <group ref={heroGroupRef} visible={false}>
            <RB22CarModel
              team={selectedTeam}
              compound="MEDIUM"
              scale={CAR_SCALE}
              showDriver
              castShadow={effectiveShadows}
              modelVariant="hero"
            />
          </group>
        </Suspense>
      </SilentPropBoundary>

      {/* Glossy Driver Helmets & Mirrored Visors for the 19 rival cars */}
      <instancedMesh
        castShadow={effectiveShadows}
        frustumCulled={false}
        ref={helmetsRef}
        args={[undefined, undefined, 20]}
      >
        <sphereGeometry args={[0.155, 14, 10]} />
        <meshStandardMaterial roughness={0.14} metalness={0.4} envMapIntensity={1.55} />
      </instancedMesh>
      <instancedMesh frustumCulled={false} ref={visorsRef} args={[undefined, undefined, 20]}>
        <sphereGeometry args={[0.145, 12, 8, 0, Math.PI * 2, Math.PI * 0.25, Math.PI * 0.45]} />
        <meshStandardMaterial color="#0b1220" roughness={0.06} metalness={0.92} envMapIntensity={1.9} />
      </instancedMesh>

      {/* 19 Rival Cars via Smooth-Normal RB22 LOD InstancedMeshes with Clearcoat Physical Paint */}
      {lodEntries.map((entry, idx) => (
        <instancedMesh
          key={entry.key}
          castShadow={effectiveShadows}
          receiveShadow={effectiveShadows}
          frustumCulled={false}
          ref={(el) => {
            instRefs.current[idx] = el;
          }}
          args={[entry.geometry, entry.material, 20]}
        />
      ))}

      {/* Subtle Selection Halo */}
      <mesh ref={highlightRef} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[1.65, 1.95, 36]} />
        <meshBasicMaterial color="#ffffff" transparent opacity={0.55} side={THREE.DoubleSide} />
      </mesh>

      {/* 3D Pit Exit Projection Beacon */}
      <mesh ref={pitGhostRef} visible={false}>
        <octahedronGeometry args={[0.95, 0]} />
        <meshBasicMaterial color="#22c55e" wireframe />
      </mesh>
    </group>
  );
}

/**
 * Broadcast Camera, Photographic 360-degree HDRI Sky & Dynamic Tracking Sun Shadow Camera Rig.
 * Keeps a tight ±44m shadow frustum centered on the focused car for crisp 8cm mobile-friendly shadows!
 */
function BroadcastCameraAndAtmosphere({
  simClient,
  circuit,
  samples,
  selectedDriverId,
  cameraMode,
  simSpeed,
  graphicsQuality,
}: {
  simClient: SimWorkerClient;
  circuit: CircuitDefinition;
  samples: HighResTrackSample[];
  selectedDriverId: string;
  cameraMode: AppSettings['cameraMode'];
  simSpeed: SimSpeed;
  graphicsQuality: GraphicsQuality;
}) {
  const { camera, scene, gl, invalidate } = useThree();
  const dirLightRef = useRef<THREE.DirectionalLight | null>(null);
  const sunTargetRef = useRef<THREE.Object3D | null>(null);
  const scLightRef = useRef<THREE.PointLight | null>(null);

  const selectedRef = useRef(selectedDriverId);
  selectedRef.current = selectedDriverId;
  const modeRef = useRef(cameraMode);
  modeRef.current = cameraMode;
  const speedRef = useRef<SimSpeed>(simSpeed);
  speedRef.current = simSpeed;

  const targetPos = useMemo(() => new THREE.Vector3(), []);
  const lookAtPos = useMemo(() => new THREE.Vector3(), []);
  const smoothLookAt = useMemo(() => new THREE.Vector3(0, 0, 0), []);
  const smoothCamProgRef = useRef<number | null>(null);
  const wasInPitRef = useRef(false);
  const theatre = useMemo(() => getTheatreController(), []);

  const isSoftwareGpu = useMemo(() => isSoftwareWebGL(gl), [gl]);
  const shadowsEnabled = graphicsQuality !== 'SAVER' && !isSoftwareGpu;
  const shadowMapSize = 1024;
  const useHdriSky = graphicsQuality !== 'SAVER' && !isSoftwareGpu;

  useEffect(() => {
    if (dirLightRef.current && sunTargetRef.current) {
      dirLightRef.current.target = sunTargetRef.current;
    }
  }, []);

  useEffect(() => {
    theatre.playGridSweep();
    smoothCamProgRef.current = null;
  }, [circuit.id, theatre]);

  useEffect(() => {
    smoothCamProgRef.current = null;
    invalidate();
  }, [cameraMode, selectedDriverId, invalidate]);

  useFrame(({ clock }, delta) => {
    const state = simClient.latestState;
    if (!state || samples.length === 0) return;

    const selected =
      state.cars.find((c) => c.driverId === selectedRef.current) ?? state.cars[0];

    const clampedDt = Math.min(0.05, delta);
    const activeSpeed = speedRef.current;
    let camProg = smoothCamProgRef.current;
    if (camProg === null || state.status !== 'RACING' || activeSpeed === 0) {
      camProg = selected.lapProgress;
    } else {
      const estSpeedMps = Math.max(25, selected.speedKmh) / 3.6;
      const estDelta = (estSpeedMps / (circuit.lengthKm * 1000)) * clampedDt * activeSpeed;
      const predicted = (((camProg + estDelta) % 1) + 1) % 1;
      let diff = selected.lapProgress - predicted;
      if (diff < -0.5) diff += 1;
      if (diff > 0.5) diff -= 1;
      if (Math.abs(diff) > 0.14) {
        camProg = selected.lapProgress;
      } else {
        const pullRate = Math.min(1, clampedDt * (10 + activeSpeed * 2.4));
        camProg = (((predicted + diff * pullRate) % 1) + 1) % 1;
      }
    }
    smoothCamProgRef.current = camProg;

    const pose = sampleHighResPose(samples, camProg);
    const sx = pose.x;
    const sy = pose.y;
    const sz = pose.z;

    if (dirLightRef.current && sunTargetRef.current) {
      sunTargetRef.current.position.set(sx, sy, sz);
      sunTargetRef.current.updateMatrixWorld();
      dirLightRef.current.position.set(sx + 58, sy + 86, sz + 44);
    }

    if (selected.inPitLane && !wasInPitRef.current) {
      theatre.playPitStopSequence();
    }
    wasInPitRef.current = selected.inPitLane;

    const rigVal = theatre.broadcastRig.value;
    const pitVal = theatre.pitCam.value;
    const mode = modeRef.current;
    const zoom = pitVal.zoomFactor;

    if (mode === 'OVERVIEW') {
      targetPos.set(Math.sin(rigVal.sweepAngle) * 70, 265 + rigVal.heightBoost, 220 * zoom);
      lookAtPos.set(0, 0, 0);
    } else if (mode === 'CHASE') {
      const dist = 7.4 * zoom;
      const slopeLift = Math.sin(pose.slopePitch);
      targetPos.set(
        sx - Math.sin(pose.heading) * dist,
        sy + 2.65 * zoom - slopeLift * dist * 0.45 + rigVal.heightBoost * 0.1,
        sz - Math.cos(pose.heading) * dist
      );
      lookAtPos.set(
        sx + Math.sin(pose.heading) * 8.2,
        sy + 0.72 + slopeLift * 8.2,
        sz + Math.cos(pose.heading) * 8.2
      );
    } else if (mode === 'ONBOARD') {
      const slopeLift = Math.sin(pose.slopePitch);
      targetPos.set(
        sx - Math.sin(pose.heading) * 0.34,
        sy + 1.12,
        sz - Math.cos(pose.heading) * 0.34
      );
      lookAtPos.set(
        sx + Math.sin(pose.heading) * 26,
        sy + 0.72 + slopeLift * 26,
        sz + Math.cos(pose.heading) * 26
      );
    } else {
      const angle = clock.elapsedTime * 0.055 + rigVal.sweepAngle * 0.6;
      const dist = 16.2 * zoom;
      targetPos.set(
        sx + Math.sin(angle) * dist,
        sy + 8.8 * zoom + rigVal.heightBoost * 0.5,
        sz + Math.cos(angle) * dist
      );
      lookAtPos.set(
        sx + Math.sin(pose.heading) * 2.5,
        sy + 0.55,
        sz + Math.cos(pose.heading) * 2.5
      );
    }

    const speedBoost = Math.max(1, Math.min(4.2, activeSpeed * 0.9));
    const baseRate = mode === 'ONBOARD' ? 20 : mode === 'CHASE' ? 11 : 7.5;
    const lerpRate = Math.min(1, clampedDt * baseRate * speedBoost);
    camera.position.lerp(targetPos, lerpRate);
    smoothLookAt.lerp(lookAtPos, lerpRate);
    camera.lookAt(smoothLookAt);
    camera.rotation.z += pitVal.dutchRoll;

    if (camera instanceof THREE.PerspectiveCamera) {
      const targetFov = mode === 'ONBOARD' ? 58 : mode === 'CHASE' ? 45 : rigVal.fov;
      if (Math.abs(camera.fov - targetFov) > 0.1) {
        camera.fov += (targetFov - camera.fov) * Math.min(1, clampedDt * 4);
        camera.updateProjectionMatrix();
      }
    }

    const wetness = state.trackWetness / 100;
    if (dirLightRef.current) {
      dirLightRef.current.intensity = 2.65 - wetness * 1.45;
    }
    if ('backgroundIntensity' in scene) {
      scene.backgroundIntensity = 1.0 - wetness * 0.52;
      scene.environmentIntensity = 1.05 - wetness * 0.35;
    }
    if (scene.fog instanceof THREE.FogExp2) {
      const fogHex = wetness > 0.5 ? '#425164' : wetness > 0.16 ? '#677c94' : '#a8c6dc';
      scene.fog.color.lerp(new THREE.Color(fogHex), Math.min(1, clampedDt * 1.2));
      const targetDensity = 0.00048 + wetness * 0.0022;
      scene.fog.density += (targetDensity - scene.fog.density) * Math.min(1, clampedDt * 2);
    }

    if (scLightRef.current) {
      const isSc = state.flag === 'SC' || state.flag === 'VSC';
      scLightRef.current.intensity = isSc
        ? (0.5 + 0.5 * Math.sin(clock.elapsedTime * 9)) * 22
        : 0;
      scLightRef.current.position.set(sx, sy + 9, sz);
    }
  });

  return (
    <>
      {useHdriSky ? (
        <SilentPropBoundary fallback={<AtmosphericSkyFallback simClient={simClient} />}>
          <Suspense fallback={<AtmosphericSkyFallback simClient={simClient} />}>
            <Environment
              files="/hdri/gp_daylight_1k.hdr"
              background
              environmentIntensity={1.05}
            />
          </Suspense>
        </SilentPropBoundary>
      ) : (
        <AtmosphericSkyFallback simClient={simClient} />
      )}

      <fogExp2 attach="fog" args={['#a8c6dc', 0.00048]} />
      <object3D ref={sunTargetRef} />

      <ambientLight intensity={0.34} color="#dbeafe" />
      <directionalLight
        ref={dirLightRef}
        position={[58, 86, 44]}
        intensity={2.65}
        color="#fff6e5"
        castShadow={shadowsEnabled}
        shadow-mapSize={[shadowMapSize, shadowMapSize]}
        shadow-camera-left={-44}
        shadow-camera-right={44}
        shadow-camera-top={44}
        shadow-camera-bottom={-44}
        shadow-camera-near={10}
        shadow-camera-far={240}
        shadow-bias={-0.0004}
        shadow-normalBias={0.04}
      />
      <hemisphereLight args={['#bae6fd', '#2b472f', 0.52]} />
      <pointLight ref={scLightRef} color="#f59e0b" intensity={0} distance={75} />
    </>
  );
}

function detectSoftwareWebGLSync(): boolean {
  if (cachedIsSoftwareWebGL !== null) return cachedIsSoftwareWebGL;
  try {
    const probeCanvas = document.createElement('canvas');
    const hwCtx =
      probeCanvas.getContext('webgl2', { failIfMajorPerformanceCaveat: true }) ??
      probeCanvas.getContext('webgl', { failIfMajorPerformanceCaveat: true });
    if (!hwCtx) {
      cachedIsSoftwareWebGL = true;
      return true;
    }
    const dbg = hwCtx.getExtension('WEBGL_debug_renderer_info');
    const renderer = dbg ? String(hwCtx.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : '';
    const baseRenderer = String(hwCtx.getParameter(hwCtx.RENDERER) ?? '');
    hwCtx.getExtension('WEBGL_lose_context')?.loseContext();
    cachedIsSoftwareWebGL = /SwiftShader|llvmpipe|Software|Subzero|Basic Render|Mesa OffScreen/i.test(
      `${renderer} ${baseRenderer}`
    );
    return cachedIsSoftwareWebGL;
  } catch {
    return false;
  }
}

export function TrackScene3D({
  simClient,
  circuitId,
  selectedDriverId,
  cameraMode,
  simSpeed = 1,
  batterySaver,
  graphicsQuality,
  paused = false,
  onFallback2D,
}: TrackScene3DProps) {
  const circuit = useMemo(() => getCircuitById(circuitId), [circuitId]);
  const samples = useMemo(() => buildHighResTrackSamples(circuit), [circuit]);
  const isSoftware = useMemo(() => detectSoftwareWebGLSync(), []);
  const quality: GraphicsQuality = graphicsQuality ?? (batterySaver ? 'SAVER' : 'ULTRA');
  const shadowsEnabled = quality !== 'SAVER' && !isSoftware;

  return (
    <div className="viewport-canvas-wrap">
      <WebGLErrorBoundary onFallback={onFallback2D}>
        <Canvas
          shadows={shadowsEnabled}
          frameloop={paused ? 'demand' : 'always'}
          dpr={isSoftware ? 1 : quality === 'SAVER' ? [1, 1.35] : [1, 2]}
          camera={{ position: [0, 32, 48], fov: 45, near: 0.5, far: 2400 }}
          gl={{
            antialias: quality !== 'SAVER',
            powerPreference: quality === 'SAVER' ? 'low-power' : 'high-performance',
            toneMapping: THREE.ACESFilmicToneMapping,
            toneMappingExposure: 1.04,
          }}
        >
          <BroadcastCameraAndAtmosphere
            simClient={simClient}
            circuit={circuit}
            samples={samples}
            selectedDriverId={selectedDriverId}
            cameraMode={cameraMode}
            simSpeed={simSpeed}
            graphicsQuality={quality}
          />
          <Suspense fallback={null}>
            <CircuitEnvironment circuit={circuit} samples={samples} simClient={simClient} />
          </Suspense>
          <CircuitHorizon3D circuit={circuit} samples={samples} />
          <SilentPropBoundary>
            <Suspense fallback={null}>
              <CircuitModularArchitectureGLB
                circuit={circuit}
                samples={samples}
                batterySaver={quality === 'SAVER' || isSoftware}
              />
            </Suspense>
          </SilentPropBoundary>
          <Suspense fallback={null}>
            <RacingCarsRB22Instanced
              simClient={simClient}
              circuit={circuit}
              samples={samples}
              selectedDriverId={selectedDriverId}
              simSpeed={simSpeed}
              shadowsEnabled={shadowsEnabled}
            />
          </Suspense>
        </Canvas>
      </WebGLErrorBoundary>
    </div>
  );
}
