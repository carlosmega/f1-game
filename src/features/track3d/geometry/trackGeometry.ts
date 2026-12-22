import * as THREE from 'three';
import { type HighResTrackSample, clampLateralOffset } from './trackSamples';

/** Quads across the road. The rubbered groove and the racing line share these very vertices. */
const ROAD_COLUMNS = 8;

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
  applyBanking = true,
  applyBrakingTint = false
): THREE.BufferGeometry {
  const n = samples.length;
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  // The asphalt has several columns: they carry the edge occlusion and the braking-zone darkening,
  // and keep each quad close to flat where the banking changes (two 5 m wide halves bent by 3 cm).
  const cols = applyBrakingTint ? ROAD_COLUMNS + 1 : 2;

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
      const brakeShade = 1.0 - s.brakingWeight * 0.1;
      for (let c = 0; c < cols; c++) {
        const t = c / (cols - 1);
        const off = effA + (effB - effA) * t;
        positions.push(s.x + s.rx * off, s.y + yA + (yB - yA) * t - off * bankSin, s.z + s.rz * off);
        normals.push(0, 1, 0);
        uvs.push(uTilesAcross * t, v);
        const shade = (1.0 - 0.09 * Math.abs(t * 2 - 1)) * brakeShade;
        colors.push(shade, shade, shade);
      }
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
      // The kerb grows out of the road's edge and tapers back into it: no square-cut ends.
      const taper = Math.min(1, kw / 0.35);
      const eff = clampLateralOffset(s, sideSign * (innerMag + (mag - innerMag) * taper * (2 - taper)));
      const py = 0.086 + (pyFull - 0.086) * kw;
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
 * A band painted on the asphalt. It reuses the road's own vertices, lifted a few millimetres, and
 * only slides its texture sideways: a separate, narrower strip bends differently wherever the
 * banking changes, sinks under the road and comes out cut into triangles.
 */
function buildRoadDecal(
  samples: HighResTrackSample[],
  roadHalf: number,
  halfWidth: number,
  yOff: number,
  metersPerTileV: number,
  centerOf: (s: HighResTrackSample) => number,
  colorOf?: (s: HighResTrackSample) => THREE.Color
): THREE.BufferGeometry {
  const n = samples.length;
  const cols = ROAD_COLUMNS + 1;
  const positions: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  const lapLen =
    samples[n - 1].arcDist + Math.hypot(samples[0].x - samples[n - 1].x, samples[0].z - samples[n - 1].z);

  for (let i = 0; i <= n; i++) {
    const s = samples[i % n];
    const v = (i === n ? lapLen : s.arcDist) / metersPerTileV;
    const effB = clampLateralOffset(s, roadHalf);
    const effA = Math.min(clampLateralOffset(s, -roadHalf), effB - 0.04);
    const center = centerOf(s);
    const bankSin = Math.sin(s.bankAngle);
    const col = colorOf?.(s);
    for (let c = 0; c < cols; c++) {
      const off = effA + ((effB - effA) * c) / ROAD_COLUMNS;
      positions.push(s.x + s.rx * off, s.y + yOff - off * bankSin, s.z + s.rz * off);
      uvs.push((off - center + halfWidth) / (2 * halfWidth), v);
      if (col) colors.push(col.r, col.g, col.b);
    }
    if (i === n) break;
    const next = centerOf(samples[(i + 1) % n]);
    const from = Math.min(center, next) - halfWidth;
    const to = Math.max(center, next) + halfWidth;
    for (let c = 0; c < ROAD_COLUMNS; c++) {
      const left = -roadHalf + (2 * roadHalf * c) / ROAD_COLUMNS;
      if (left > to || left + (2 * roadHalf) / ROAD_COLUMNS < from) continue;
      const a = i * cols + c;
      const d = a + cols;
      indices.push(a, a + 1, d, a + 1, d + 1, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  if (colorOf) geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/** Rubber laid down along the racing line that the cars follow. */
export function buildApexRacingGrooveGeometry(
  samples: HighResTrackSample[],
  roadHalf: number,
  halfWidth: number,
  maxShift: number,
  yOff: number,
  metersPerTileV: number
): THREE.BufferGeometry {
  return buildRoadDecal(samples, roadHalf, halfWidth, yOff, metersPerTileV, (s) =>
    Math.max(-maxShift, Math.min(maxShift, s.racingLineLane))
  );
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

/** Driving aid along the ideal line: green on the throttle, yellow at the apex, red on the brakes. */
export function buildDynamicRacingLineGeometry(
  samples: HighResTrackSample[],
  roadHalf: number,
  halfWidth: number,
  yOff: number,
  metersPerTileV: number
): THREE.BufferGeometry {
  const col = new THREE.Color();
  return buildRoadDecal(
    samples,
    roadHalf,
    halfWidth,
    yOff,
    metersPerTileV,
    (s) => s.racingLineLane,
    (s) => sampleRacingLineColor(s.racingLineSignal, col)
  );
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
