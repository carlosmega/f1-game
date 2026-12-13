import * as THREE from 'three';
import type { CircuitDefinition } from '../../../domain/types';
import { TRACK_SCALE, HIGH_RES_TRACK_SAMPLES } from '../constants';
import { cleanCenterline } from './cleanCenterline';

/** Tightest corner the rebuilt course may have (world metres): sweeping GP arcs like Slow Roads. */
const MIN_CORNER_RADIUS_PERM = 18;
const MIN_CORNER_RADIUS_STREET = 14;
import { getCircuitVisualTheme } from '../themes/circuitThemes';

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
  /** Precomputed C3-smoothed Outside->Inside Apex->Outside Exit F1 racing line lateral offset (m, +right) */
  racingLineLane: number;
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
 * Builds a razor-smooth Catmull-Rom curve directly from all 180 full-resolution FIA GPS waypoints
 * with sweeping clothoid-eased arcs, authentic 3D elevation slopes, visible corner superelevation,
 * and organic outside-corner runoff/gravel envelopes.
 */
export function buildHighResTrackSamples(circuit: CircuitDefinition): HighResTrackSample[] {
  const rawPts =
    circuit.controlPoints.length >= 16 ? circuit.controlPoints : (circuit.sampledPoints ?? []);
  if (rawPts.length < 4) return [];

  const isStreet = Boolean(getCircuitVisualTheme(circuit.id).isStreetCircuit);
  const ctrl = rawPts.map(
    (p) => new THREE.Vector3(p.x * TRACK_SCALE, p.y * TRACK_SCALE, p.z * TRACK_SCALE)
  );

  const curve = new THREE.CatmullRomCurve3(ctrl, true, 'centripetal', 0.5);
  // Three's default arc-length table (200 divisions) is far coarser than our sample count, which
  // left samples unevenly spaced (±25%): cars mapped by progress visibly surged and slowed in corners.
  curve.arcLengthDivisions = HIGH_RES_TRACK_SAMPLES * 8;
  const raw = curve.getSpacedPoints(HIGH_RES_TRACK_SAMPLES).slice(0, -1);

  // Rebuild the course as sweeping straights + clothoid-eased arcs (no cusps, no wobble), then
  // resample it evenly so lap progress maps to uniform distance.
  const clean = cleanCenterline(
    raw.map((p) => p.x),
    raw.map((p) => p.z),
    {
      minRadius: isStreet ? MIN_CORNER_RADIUS_STREET : MIN_CORNER_RADIUS_PERM,
      easeMetres: isStreet ? 14 : 22,
      anchorMetres: isStreet ? 42 : 55,
    }
  );
  const cleanCurve = new THREE.CatmullRomCurve3(
    raw.map((p, i) => new THREE.Vector3(clean.x[i], p.y, clean.z[i])),
    true,
    'centripetal',
    0.5
  );
  cleanCurve.arcLengthDivisions = HIGH_RES_TRACK_SAMPLES * 8;
  const spaced = cleanCurve.getSpacedPoints(HIGH_RES_TRACK_SAMPLES);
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
      maxLeftOffset: 22.0,
      maxRightOffset: 22.0,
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
      racingLineLane: 0,
    });
  }

  // Compute smoothed signed curvature (1/R), 3D vertical slopePitch, and visible corner banking
  const avgSegLen = count > 1 ? out[count - 1].arcDist / (count - 1) : 2.0;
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

  const win = 8;
  const minClamp = isStreet ? 4.4 : 5.2;
  // Authentic sweeping corner superelevation (~6° on permanent circuits, ~2.4° on Monaco)
  const maxBank = isStreet ? 0.042 : 0.105;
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
    out[i].bankAngle = Math.max(-maxBank, Math.min(maxBank, curv * 4.2));

    // Clamp inner side of tight hairpins to 72% of local radius of curvature so ribbons NEVER fold
    if (curv > 0.0014) {
      out[i].maxRightOffset = Math.max(minClamp, Math.min(22.0, 0.72 / curv));
    } else if (curv < -0.0014) {
      out[i].maxLeftOffset = Math.max(minClamp, Math.min(22.0, 0.72 / Math.abs(curv)));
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
    if (c > 0.0032) rawOutL[i] = Math.min(1, (c - 0.0032) / 0.013);
    if (c < -0.0032) rawOutR[i] = Math.min(1, (-c - 0.0032) / 0.013);
    // Kerbs sit on inside apex AND outside exit of corners; asymmetric weights look authentic
    if (absC > 0.003) {
      const kStr = Math.min(1, (absC - 0.003) / 0.0045);
      rawKerbL[i] = c < 0 ? kStr : kStr * 0.92;
      rawKerbR[i] = c > 0 ? kStr : kStr * 0.92;
    }
    if (absC > 0.0064) {
      rawBrake[i] = Math.min(1, (absC - 0.0064) / 0.013);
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

  // Precompute a C3-smoothed Outside -> Inside Apex -> Outside Exit F1 racing line.
  // Turning right (signedCurvature > 0): +lane is inside apex, -lane is outside entry/exit.
  // Looking ahead pushes to the outside on entry, local curvature pulls to the inside apex,
  // and looking behind lets the car drift gracefully back to the outside kerb on exit.
  const apexHalf = Math.max(2, Math.round(7 / Math.max(0.5, avgSegLen)));
  const entryStart = Math.max(4, Math.round(16 / Math.max(0.5, avgSegLen)));
  const entryEnd = Math.max(entryStart + 2, Math.round(44 / Math.max(0.5, avgSegLen)));
  const exitStart = Math.max(4, Math.round(14 / Math.max(0.5, avgSegLen)));
  const exitEnd = Math.max(exitStart + 2, Math.round(40 / Math.max(0.5, avgSegLen)));
  const lineGain = isStreet ? 92 : 122;
  const maxRacingLane = isStreet ? 2.05 : 2.85;

  let lineBuf = new Float32Array(count);
  let lineTmp = new Float32Array(count);

  for (let i = 0; i < count; i++) {
    let localSum = 0;
    for (let k = -apexHalf; k <= apexHalf; k++) {
      localSum += out[(i + k + count) % count].signedCurvature;
    }
    const localCurv = localSum / (apexHalf * 2 + 1);

    let aheadSum = 0;
    for (let k = entryStart; k <= entryEnd; k++) {
      aheadSum += out[(i + k) % count].signedCurvature;
    }
    const aheadCurv = aheadSum / (entryEnd - entryStart + 1);

    let behindSum = 0;
    for (let k = exitStart; k <= exitEnd; k++) {
      behindSum += out[(i - k + count) % count].signedCurvature;
    }
    const behindCurv = behindSum / (exitEnd - exitStart + 1);

    // Outside entry (-ahead) -> Inside apex (+local) -> Outside exit (-behind)
    const rawLane = (localCurv * 1.38 - aheadCurv * 0.62 - behindCurv * 0.56) * lineGain;
    const safeLeft = Math.min(maxRacingLane, Math.max(1.2, out[i].maxLeftOffset - 1.6));
    const safeRight = Math.min(maxRacingLane, Math.max(1.2, out[i].maxRightOffset - 1.6));
    lineBuf[i] = Math.max(-safeLeft, Math.min(safeRight, rawLane));
  }

  // Triple-pass cyclic box smooth (~28 m per pass) => ultra-silky C3 racing line (<8° lateral slope, zero chicane whipsaws)
  const smoothHalf = Math.max(4, Math.round(14 / Math.max(0.5, avgSegLen)));
  const smoothSpan = smoothHalf * 2 + 1;
  for (let pass = 0; pass < 3; pass++) {
    for (let i = 0; i < count; i++) {
      let acc = 0;
      for (let k = -smoothHalf; k <= smoothHalf; k++) {
        acc += lineBuf[(i + k + count) % count];
      }
      lineTmp[i] = acc / smoothSpan;
    }
    const swap = lineBuf;
    lineBuf = lineTmp;
    lineTmp = swap;
  }

  for (let i = 0; i < count; i++) {
    out[i].racingLineLane = lineBuf[i];
  }

  return out;
}

/** Smoothly samples world pose, 3D slopePitch, corner bankAngle, curvature & C3 racingLineLane from the curve */
export function sampleHighResPose(samples: HighResTrackSample[], progress: number) {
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
      racingLineLane: 0,
    };
  }
  const norm = ((progress % 1) + 1) % 1;
  const exact = norm * n;
  const idx = Math.floor(exact) % n;
  const nextIdx = (idx + 1) % n;
  const t = exact - Math.floor(exact);
  const p0 = samples[(idx - 1 + n) % n];
  const a = samples[idx];
  const b = samples[nextIdx];
  const p3 = samples[(idx + 2) % n];

  // Position and tangent from a uniform Catmull-Rom through the (evenly spaced) samples.
  // Linear interpolation made the path a polyline whose 2 m facets turn ~11° each on a
  // 10 m corner: cars advanced in little straight hops while their heading turned smoothly,
  // so in tight corners they visibly pointed off their own path.
  const t2 = t * t;
  const t3 = t2 * t;
  const cr = (v0: number, v1: number, v2: number, v3: number) =>
    0.5 * (2 * v1 + (-v0 + v2) * t + (2 * v0 - 5 * v1 + 4 * v2 - v3) * t2 + (-v0 + 3 * v1 - 3 * v2 + v3) * t3);
  const dcr = (v0: number, v1: number, v2: number, v3: number) =>
    0.5 * (-v0 + v2 + 2 * (2 * v0 - 5 * v1 + 4 * v2 - v3) * t + 3 * (-v0 + 3 * v1 - 3 * v2 + v3) * t2);
  const tx = dcr(p0.x, a.x, b.x, p3.x);
  const tz = dcr(p0.z, a.z, b.z, p3.z);
  const heading = tx * tx + tz * tz > 1e-12 ? Math.atan2(tx, tz) : lerpAngle(a.heading, b.heading, t);
  return {
    x: cr(p0.x, a.x, b.x, p3.x),
    y: cr(p0.y, a.y, b.y, p3.y),
    z: cr(p0.z, a.z, b.z, p3.z),
    rx: -Math.cos(heading),
    rz: Math.sin(heading),
    heading,
    slopePitch: a.slopePitch + (b.slopePitch - a.slopePitch) * t,
    bankAngle: a.bankAngle + (b.bankAngle - a.bankAngle) * t,
    signedCurvature: a.signedCurvature + (b.signedCurvature - a.signedCurvature) * t,
    racingLineLane: cr(p0.racingLineLane, a.racingLineLane, b.racingLineLane, p3.racingLineLane),
  };
}

/**
 * Denser copy of the track samples for building meshes: each segment is split so the path
 * turns at most `maxTurnRad` per segment (straights stay untouched). The 960 sim samples turn
 * up to ~14° per segment in hairpins, which showed as visible facets ("square" corners) on
 * asphalt edges, kerbs and walls 5–7 m out from the centreline. Positions and heading come from
 * the same Catmull-Rom as `sampleHighResPose`; every other field is interpolated linearly.
 */
export function densifyTrackSamples(
  samples: HighResTrackSample[],
  maxTurnRad = (2 * Math.PI) / 180,
  maxSubdivisions = 16
): HighResTrackSample[] {
  const n = samples.length;
  if (n < 4) return samples;
  const totalLoopDist =
    samples[n - 1].arcDist + Math.hypot(samples[0].x - samples[n - 1].x, samples[0].z - samples[n - 1].z);
  // Use the Catmull-Rom tangent for every vertex (also the original ones): the stored per-sample
  // heading comes from a coarser estimate and can differ by a few degrees, which would kink edges.
  const crHeading = samples.map((_, i) => sampleHighResPose(samples, i / n).heading);
  const out: HighResTrackSample[] = [];
  for (let i = 0; i < n; i++) {
    const a = samples[i];
    const b = samples[(i + 1) % n];
    const h0 = crHeading[i];
    out.push({ ...a, heading: h0, rx: -Math.cos(h0), rz: Math.sin(h0) });
    const h1 = crHeading[(i + 1) % n];
    // Measure through the midpoint too: the spline tangent can swing inside a segment.
    const hm = sampleHighResPose(samples, (i + 0.5) / n).heading;
    const turn =
      Math.abs(Math.atan2(Math.sin(hm - h0), Math.cos(hm - h0))) +
      Math.abs(Math.atan2(Math.sin(h1 - hm), Math.cos(h1 - hm)));
    const sub = Math.min(maxSubdivisions, Math.ceil(turn / maxTurnRad));
    if (sub <= 1) continue;
    const bArc = i === n - 1 ? totalLoopDist : b.arcDist;
    for (let j = 1; j < sub; j++) {
      const t = j / sub;
      const s = { ...a } as HighResTrackSample;
      const rec = s as unknown as Record<string, number>;
      const ra = a as unknown as Record<string, number>;
      const rb = b as unknown as Record<string, number>;
      for (const key of Object.keys(rec)) {
        if (typeof ra[key] === 'number' && typeof rb[key] === 'number') rec[key] = ra[key] + (rb[key] - ra[key]) * t;
      }
      const pose = sampleHighResPose(samples, (i + t) / n);
      s.x = pose.x;
      s.y = pose.y;
      s.z = pose.z;
      s.heading = pose.heading;
      s.rx = pose.rx;
      s.rz = pose.rz;
      s.racingLineLane = pose.racingLineLane;
      s.arcDist = a.arcDist + (bArc - a.arcDist) * t;
      out.push(s);
    }
  }
  return out;
}

export function clampLateralOffset(s: HighResTrackSample, offset: number): number {
  if (offset > 0) return Math.min(offset, s.maxRightOffset);
  if (offset < 0) return Math.max(offset, -s.maxLeftOffset);
  return 0;
}
