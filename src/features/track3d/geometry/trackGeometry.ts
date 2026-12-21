import * as THREE from 'three';
import { type HighResTrackSample, clampLateralOffset } from './trackSamples';

/**
 * Builds a non-overlapping, zero-fold banked track surface strip with upward (+Y) winding & true arc-length UVs.
 */
export function buildTrackStripGeometry(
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
  // When vertex coloring is active on the main asphalt strip, use 3 columns (edge -> crown -> edge)
  // to bake subtle PhobosLab-style edge ambient occlusion along both kerbs + braking-zone rubber darkening.
  const cols = applyBrakingTint ? 3 : 2;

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

    if (applyBrakingTint) {
      const effM = (effA + effB) * 0.5;
      const yM = (yA + yB) * 0.5;
      const bankYM = -effM * bankSin;
      positions.push(
        s.x + s.rx * effA,
        s.y + yA + bankYA,
        s.z + s.rz * effA,
        s.x + s.rx * effM,
        s.y + yM + bankYM,
        s.z + s.rz * effM,
        s.x + s.rx * effB,
        s.y + yB + bankYB,
        s.z + s.rz * effB
      );
      normals.push(0, 1, 0, 0, 1, 0, 0, 1, 0);
      uvs.push(0, v, uTilesAcross * 0.5, v, uTilesAcross, v);
      const brakeShade = 1.0 - s.brakingWeight * 0.1;
      const edgeAO = 0.91 * brakeShade;
      const crownAO = 1.0 * brakeShade;
      colors.push(edgeAO, edgeAO, edgeAO, crownAO, crownAO, crownAO, edgeAO, edgeAO, edgeAO);
    } else {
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
    }

    if (i < n) {
      const next = samples[(i + 1) % n];
      const include =
        !onlyOnCorners ||
        Math.abs(s.signedCurvature) > 0.0034 ||
        Math.abs(next.signedCurvature) > 0.0034;
      if (include) {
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
 * and lush infield/outfield grass aprons) with baked barrier-side contact shadow vertex AO.
 */
export function buildDynamicBandGeometry(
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
  const colors: number[] = [];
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
    // Baked contact shadow AO: bright on track-facing inner edge, grounded shadow toward outer barrier
    const aoA = sideSign > 0 ? 1.0 : 0.78;
    const aoB = sideSign > 0 ? 0.78 : 1.0;

    positions.push(
      s.x + s.rx * effA,
      s.y + yA - effA * bankSin,
      s.z + s.rz * effA,
      s.x + s.rx * effB,
      s.y + yB - effB * bankSin,
      s.z + s.rz * effB
    );
    colors.push(aoA, aoA, aoA, aoB, aoB, aoB);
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
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds true 3D Beveled Stepped FIA Kerbs (4-point trapezoidal cross-section with raised inner crown & outer drop)
 * plus baked seam & crown vertex AO so kerbs look crisply grounded on every corner!
 */
export function build3DBeveledKerbGeometry(
  samples: HighResTrackSample[],
  sideSign: -1 | 1,
  innerMag: number,
  outerMag: number,
  metersPerTileV: number
): THREE.BufferGeometry {
  const n = samples.length;
  const positions: number[] = [];
  const colors: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const cols = 4;

  const totalLoopDist =
    n > 1
      ? samples[n - 1].arcDist +
        Math.hypot(samples[0].x - samples[n - 1].x, samples[0].z - samples[n - 1].z)
      : 1;

  const width = outerMag - innerMag;
  // Local profile along magnitude from centerline: [mag, yFull, u, bakedAO]
  const profile: Array<[number, number, number, number]> = [
    [innerMag, 0.08, 0.0, 0.78],
    [innerMag + width * 0.16, 0.148, 0.16, 1.02],
    [innerMag + width * 0.84, 0.136, 0.84, 0.98],
    [outerMag, 0.05, 1.0, 0.72],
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
      const [mag, pyFull, pu, aoFull] = ordered[c];
      const eff = clampLateralOffset(s, sideSign * mag);
      // Smoothly ramp kerb crown height & seam AO up from flush asphalt -> full 3D bevel -> flush taper
      const py = 0.074 + (pyFull - 0.074) * kw;
      const ao = 0.94 + (aoFull - 0.94) * kw;
      positions.push(
        s.x + s.rx * eff,
        s.y + py - eff * bankSin,
        s.z + s.rz * eff
      );
      colors.push(ao, ao, ao);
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
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds an authentic Outside -> Inside Apex -> Outside Exit rubberized F1 racing groove
 * aligned 1:1 with the precomputed C3 `racingLineLane` that the 20 cars follow.
 */
export function buildApexRacingGrooveGeometry(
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
    const dist = i === n ? totalLoopDist : s.arcDist;
    const v = dist / metersPerTileV;

    const center = Math.max(-maxShift, Math.min(maxShift, s.racingLineLane));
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

const RACING_LINE_RED = new THREE.Color('#ff2b2b');
const RACING_LINE_YELLOW = new THREE.Color('#facc15');
const RACING_LINE_GREEN = new THREE.Color('#22c55e');

/** Maps continuous racing line signal [-1 red braking .. 0 yellow apex .. +1 green throttle] to an sRGB-calibrated Color. */
export function sampleRacingLineColor(signal: number, out = new THREE.Color()): THREE.Color {
  const s = Math.max(-1, Math.min(1, signal));
  if (s < 0) {
    // -1 -> Red, 0 -> Yellow
    return out.copy(RACING_LINE_RED).lerp(RACING_LINE_YELLOW, s + 1);
  }
  // 0 -> Yellow, +0.72..+1 -> Green
  const t = Math.min(1, s / 0.72);
  return out.copy(RACING_LINE_YELLOW).lerp(RACING_LINE_GREEN, t);
}

/**
 * Builds the color-coded 3D F1 Dynamic Racing Line ribbon (Green: full throttle, Yellow: turn-in/apex,
 * Red: heavy braking) lying flush on the banked track surface 1:1 with `racingLineLane`.
 */
export function buildDynamicRacingLineGeometry(
  samples: HighResTrackSample[],
  halfWidth: number,
  yOff: number,
  metersPerTileV: number
): THREE.BufferGeometry {
  const n = samples.length;
  const positions: number[] = [];
  const colors: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const col = new THREE.Color();

  // Measure true cumulative distance along the racing line so chevrons never stretch in wide outside sweeps
  let accumDist = 0;
  for (let i = 0; i <= n; i++) {
    const idx = i % n;
    const s = samples[idx];
    if (i > 0) {
      const prev = samples[(i - 1) % n];
      const px = prev.x + prev.rx * prev.racingLineLane;
      const pz = prev.z + prev.rz * prev.racingLineLane;
      const cx = s.x + s.rx * s.racingLineLane;
      const cz = s.z + s.rz * s.racingLineLane;
      accumDist += Math.hypot(cx - px, cz - pz);
    }
    const v = accumDist / metersPerTileV;

    const center = s.racingLineLane;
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

    sampleRacingLineColor(s.racingLineSignal, col);
    colors.push(col.r, col.g, col.b, col.r, col.g, col.b);

    if (i < n) {
      const base = i * 2;
      indices.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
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
 * Builds a continuous 4-ring sculpted organic hillside terrain mesh textured with real Poly Haven grass
 * + natural vertex-color AO shading and gentle multi-octave undulations so elevated tracks blend naturally,
 * with a non-adjacent track-clearance guard so embankments NEVER clip onto nearby hairpin/chicane asphalt!
 */
export function buildOrganicEmbankmentGeometry(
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
  const colWallAO = new THREE.Color(isStreet ? '#8c9096' : '#c4c4c4');
  const colMidHill = new THREE.Color(isStreet ? '#b8b2a6' : '#f2f2f2');
  const colMeadow = new THREE.Color(isStreet ? '#9e9c96' : '#ffffff');
  const tmpCol = new THREE.Color();

  for (let i = 0; i <= n; i++) {
    const idx = i % n;
    const s = samples[idx];
    const dist = i === n ? totalLoopDist : s.arcDist;
    const v = dist / 18.0;
    const wallMag = sideSign > 0 ? s.wallOffR : s.wallOffL;
    const effEdge = clampLateralOffset(s, wallMag * sideSign);
    const isTightInner =
      Math.abs(s.signedCurvature) > 0.0092 && Math.sign(s.signedCurvature) === sideSign;

    const spanScale = isTightInner ? 0.38 : isStreet ? 0.6 : 1.0;
    const d1 = 9.0 * spanScale;
    const d2 = 24.0 * spanScale;
    const d3 = 48.0 * spanScale;

    const topY = s.y - 0.04 - effEdge * Math.sin(s.bankAngle);
    const hillUndulation =
      (isStreet ? 0.45 : 1.65) *
      (0.5 * Math.sin(dist * 0.032 + sideSign) + 0.35 * Math.cos(dist * 0.068));

    const y1 = Math.max(groundY + 0.05, topY * 0.7 + groundY * 0.3 + hillUndulation * 0.55);
    const y2 = Math.max(groundY + 0.02, topY * 0.24 + groundY * 0.76 + hillUndulation * 0.3);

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
      // (not on the outer ring, which must match the plain it meets).
      const patch = r.col === colMeadow ? 1 : 0.94 + 0.08 * Math.sin(dist * 0.07 + c * 1.9);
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

export interface BarrierOptions {
  /** Lateral magnitude of the face looking at the track, per sample. */
  offset: (s: HighResTrackSample) => number;
  yBottom: number;
  yTop: number;
  thickness: number;
  metersPerTileU: number;
  /** Stretches to build (all of the lap by default). */
  include?: (s: HighResTrackSample) => boolean;
}

/**
 * Builds a solid barrier along the track: a face looking at the track, a top and a back, each
 * with its own flat normals. Texture `u` runs left to right as seen from in front of each
 * face, so lettering reads correctly on both sides of the track.
 */
export function buildBarrierGeometry(
  samples: HighResTrackSample[],
  sideSign: -1 | 1,
  { offset, yBottom, yTop, thickness, metersPerTileU, include }: BarrierOptions
): THREE.BufferGeometry {
  const n = samples.length;
  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const ROW = 6;

  const totalLoopDist =
    n > 1
      ? samples[n - 1].arcDist +
        Math.hypot(samples[0].x - samples[n - 1].x, samples[0].z - samples[n - 1].z)
      : 1;

  for (let i = 0; i <= n; i++) {
    const s = samples[i % n];
    const dist = i === n ? totalLoopDist : s.arcDist;
    const inner = clampLateralOffset(s, offset(s) * sideSign);
    const outer = inner + sideSign * thickness;
    const bankY = -inner * Math.sin(s.bankAngle);
    const lo = s.y + yBottom + bankY;
    const hi = s.y + yTop + bankY;
    // Seen from the track, forward is to the right on the left side and to the left on the right.
    const uFront = (-sideSign * dist) / metersPerTileU;
    const nx = -sideSign * s.rx;
    const nz = -sideSign * s.rz;

    // [offset, height, u, v, contact shade, normal]
    const pts: Array<[number, number, number, number, number, number, number, number]> = [
      [inner, lo, uFront, 0, 0.5, nx, 0, nz],
      [inner, hi, uFront, 1, 1, nx, 0, nz],
      [inner, hi, uFront, 0.985, 1, 0, 1, 0],
      [outer, hi, uFront, 0.985, 1, 0, 1, 0],
      [outer, hi, -uFront, 1, 0.95, -nx, 0, -nz],
      [outer, lo, -uFront, 0, 0.5, -nx, 0, -nz],
    ];
    for (const [off, py, u, v, ao, ax, ay, az] of pts) {
      positions.push(s.x + s.rx * off, py, s.z + s.rz * off);
      normals.push(ax, ay, az);
      colors.push(ao, ao, ao);
      uvs.push(u, v);
    }

    if (i < n && (!include || (include(s) && include(samples[(i + 1) % n])))) {
      for (let c = 0; c < ROW; c += 2) {
        const a = i * ROW + c;
        const b = a + 1;
        const d = a + ROW;
        const e = d + 1;
        if (sideSign > 0) indices.push(a, b, d, b, e, d);
        else indices.push(a, d, b, b, d, e);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

/** The Armco / concrete barrier that follows the organic outer edge of the circuit. */
export function build3DProfiledWallGeometry(
  samples: HighResTrackSample[],
  sideSign: -1 | 1,
  yBottom: number,
  yTop: number,
  thickness: number,
  metersPerTileU: number,
  include?: (s: HighResTrackSample) => boolean
): THREE.BufferGeometry {
  return buildBarrierGeometry(samples, sideSign, {
    offset: (s) => (sideSign > 0 ? s.wallOffR : s.wallOffL),
    yBottom,
    yTop,
    thickness,
    metersPerTileU,
    include,
  });
}

/**
 * Curved overhead sponsor fascia: one sheet on each side of the arch, so the lettering reads
 * correctly from both directions.
 */
export function buildCurvedArchBannerGeometry(
  halfSpan: number,
  baseY: number,
  archRise: number,
  height: number
): THREE.BufferGeometry {
  const segs = 20;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (const facing of [1, -1] as const) {
    const base = positions.length / 3;
    for (let i = 0; i <= segs; i++) {
      const t = i / segs; // 0..1
      const u = t * 2 - 1; // -1..1
      const yBot = baseY + (1 - u * u) * archRise;
      const zBow = facing * 0.76; // just outside the arch's twin ribs
      positions.push(u * halfSpan, yBot, zBow, u * halfSpan, yBot + height, zBow);
      const tu = facing > 0 ? t : 1 - t;
      uvs.push(tu, 0, tu, 1);
      if (i < segs) {
        const a = base + i * 2;
        if (facing > 0) indices.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
        else indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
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
 * Flat pavement strip just behind the wall, for circuits drawn inside a scenery model: it covers
 * the seam where the model's own roads and barriers were cut away along the track.
 */
export function buildWallSkirtGeometry(
  samples: HighResTrackSample[],
  sideSign: -1 | 1,
  widthM = 2.6
): THREE.BufferGeometry {
  const n = samples.length;
  const positions: number[] = [];
  const indices: number[] = [];
  for (let i = 0; i <= n; i++) {
    const s = samples[i % n];
    const wallMag = sideSign > 0 ? s.wallOffR : s.wallOffL;
    const inner = clampLateralOffset(s, (wallMag - 0.15) * sideSign);
    const outer = clampLateralOffset(s, (wallMag + widthM) * sideSign);
    for (const off of [inner, outer]) {
      const y = s.y - 0.05 - off * Math.sin(s.bankAngle);
      positions.push(s.x + s.rx * off, y, s.z + s.rz * off);
    }
    if (i < n) {
      const a = i * 2;
      // Winding so the strip faces up on either side.
      if (sideSign > 0) indices.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
      else indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}
