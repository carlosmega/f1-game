/**
 * Streamlines for the 3D wind tunnel: not a fluid solve, but paths shaped by the car's real
 * outline (model space: length along z with the nose at +z, width along x, height along y,
 * ~5.4 m × 1.9 m × 1.15 m) and bent by the current aero numbers, so a change of wing or an
 * upgrade visibly changes the flow.
 */

export interface FlowParams {
  /** 0..1 — more downforce: stronger upwash behind the rear wing and faster underfloor flow. */
  downforce: number;
  /** 0..1 — more drag: a taller, more turbulent wake. */
  drag: number;
  /** -2..2 — rear wing setting, raises the rear wing deflection. */
  wing: number;
}

export interface StreamlineGeometry {
  /** xyz pairs for THREE.LineSegments. */
  positions: Float32Array;
  /** Position along its line, 0 at the inlet and 1 at the outlet (per vertex). */
  along: Float32Array;
  /** rgb per vertex: cyan free stream, orange where air piles up, bright blue where it speeds up. */
  colors: Float32Array;
  /** Random phase per line (per vertex), so streaks do not march in lockstep. */
  seeds: Float32Array;
  /** Every line as a polyline of STREAMLINE_STEPS points (xyz), for smoke particles. */
  points: Float32Array;
  /** rgb per polyline point. */
  pointColors: Float32Array;
  lineCount: number;
}

const Z_IN = 6.5;
const Z_OUT = -9;
const STEPS = 120;
export const STREAMLINE_STEPS = STEPS;

/** Height of the car's top surface at lateral offset x and position z (0 = no bodywork). */
export function bodyHeight(x: number, z: number): number {
  const ax = Math.abs(x);
  let h = 0;
  // Front wing: full width, low.
  if (z > 2.45 && z < 2.95 && ax < 0.95) h = Math.max(h, 0.24);
  // Nose and chassis: narrow, rising to the cockpit and airbox.
  if (ax < 0.42) {
    if (z <= 2.6 && z > 1.2) h = Math.max(h, lerp(0.32, 0.55, (2.6 - z) / 1.4));
    else if (z <= 1.2 && z > 0.2) h = Math.max(h, lerp(0.55, 0.98, (1.2 - z) / 1.0));
    else if (z <= 0.2 && z > -0.3) h = Math.max(h, 1.02);
    else if (z <= -0.3 && z > -2.0) h = Math.max(h, lerp(0.98, 0.62, (-0.3 - z) / 1.7));
  }
  // Sidepods.
  if (ax >= 0.3 && ax < 0.8 && z < 0.9 && z > -1.3) h = Math.max(h, 0.6 - Math.max(0, -z - 0.4) * 0.25);
  // Wheels (radius ~0.36 m), front at z≈1.8, rear at z≈-1.65.
  if (ax > 0.55 && ax < 0.98) {
    for (const wz of [1.8, -1.65]) {
      const d = Math.abs(z - wz);
      if (d < 0.36) h = Math.max(h, 0.36 + Math.sqrt(0.36 * 0.36 - d * d));
    }
  }
  // Rear wing: high, narrow-ish.
  if (z < -2.05 && z > -2.55 && ax < 0.55) h = Math.max(h, 1.14);
  return h;
}

/** True where a line at this height passes under the floor instead of over the car. */
function underFloor(x: number, h0: number): boolean {
  return h0 < 0.06 && Math.abs(x) < 0.7;
}

export function buildStreamlines(params: FlowParams, seed = 7): StreamlineGeometry {
  const rand = mulberry32(seed);
  const lanes: Array<{ x: number; h: number }> = [];
  for (const x of [-0.85, -0.42, 0, 0.42, 0.85]) {
    for (const h of [0.03, 0.3, 0.62, 0.92, 1.22, 1.5]) {
      lanes.push({ x: x + (rand() - 0.5) * 0.06, h: h + (rand() - 0.5) * 0.04 });
    }
  }
  const lineCount = lanes.length;
  const segs = lineCount * (STEPS - 1);
  const positions = new Float32Array(segs * 2 * 3);
  const along = new Float32Array(segs * 2);
  const colors = new Float32Array(segs * 2 * 3);
  const seeds = new Float32Array(segs * 2);
  const points = new Float32Array(lineCount * STEPS * 3);
  const pointColors = new Float32Array(lineCount * STEPS * 3);
  let line = 0;

  const ys = new Float32Array(STEPS);
  const xs = new Float32Array(STEPS);
  const kind = new Uint8Array(STEPS); // 0 free, 1 pile-up, 2 fast, 3 wake
  let v = 0;

  for (const { x, h } of lanes) {
    const lineSeed = rand();
    const under = underFloor(x, h);
    // 1. Clear the bodywork by a margin, then smooth so the line climbs before an obstacle.
    for (let i = 0; i < STEPS; i++) {
      const z = lerp(Z_IN, Z_OUT, i / (STEPS - 1));
      // Air spills outwards around the front wheels and sidepods.
      const ax = Math.abs(x);
      const spill = ax > 0.4 && ax < 1.1 ? 0.12 * gauss(z - 1.8, 0.5) + 0.06 * gauss(z - 0.6, 0.6) : 0;
      xs[i] = x + Math.sign(x) * spill;
      // Clear the bodywork found where the line actually is (after the spill).
      const top = Math.max(bodyHeight(x, z), bodyHeight(xs[i], z));
      ys[i] = under ? h : top > 0 && h < top + 0.1 ? top + 0.1 + (h / (top + 0.1)) * 0.06 : h;
    }
    smooth(ys, 8);
    smooth(ys, 8);
    smooth(ys, 8);

    // 2. Rear wing and diffuser: air thrown up (that reaction is the downforce), then a wake.
    const wingBand = !under && Math.abs(x) < 0.7 && h > 0.45 && h < 1.5;
    const upwash = (0.12 + 0.42 * params.downforce + 0.05 * params.wing) * (wingBand ? 1 : 0.35);
    for (let i = 0; i < STEPS; i++) {
      const z = lerp(Z_IN, Z_OUT, i / (STEPS - 1));
      if (z < -1.6) {
        const behind = Math.min(1, (-1.6 - z) / 2.2);
        ys[i] += upwash * behind * (under ? 0.5 : 1);
        // Wake: a slow swirl whose size grows with drag.
        const wake = (0.03 + 0.14 * params.drag) * behind * gauss(Math.abs(x), 0.9);
        ys[i] += wake * Math.sin(z * 1.3 + lineSeed * 6.28);
        xs[i] += wake * 0.5 * Math.cos(z * 1.1 + lineSeed * 4.1);
      }
      kind[i] = 0;
      if (under && z < 2.4 && z > -2.2) kind[i] = 2;
      else if (z < -2.3) kind[i] = 3;
    }
    // Pile-up where the line is pushed up hard just ahead of an obstacle; fast flow over the top.
    for (let i = 1; i < STEPS - 1; i++) {
      if (kind[i] !== 0) continue;
      const rise = ys[i + 1] - ys[i - 1];
      if (rise > 0.07) kind[i] = 1;
      else if (ys[i] > h + 0.12 && rise < 0.01) kind[i] = 2;
    }

    for (let j = 0; j < STEPS; j++) {
      const o = (line * STEPS + j) * 3;
      points[o] = xs[j];
      points[o + 1] = ys[j];
      points[o + 2] = lerp(Z_IN, Z_OUT, j / (STEPS - 1));
      const c = KIND_COLORS[kind[j]];
      pointColors[o] = c[0];
      pointColors[o + 1] = c[1];
      pointColors[o + 2] = c[2];
    }
    line++;

    for (let i = 0; i < STEPS - 1; i++) {
      for (let k = 0; k < 2; k++) {
        const j = i + k;
        const z = lerp(Z_IN, Z_OUT, j / (STEPS - 1));
        positions[v * 3] = xs[j];
        positions[v * 3 + 1] = ys[j];
        positions[v * 3 + 2] = z;
        along[v] = j / (STEPS - 1);
        seeds[v] = lineSeed;
        const c = KIND_COLORS[kind[j]];
        const lift = params.downforce * (kind[j] === 2 ? 0.25 : 0);
        colors[v * 3] = c[0];
        colors[v * 3 + 1] = c[1];
        colors[v * 3 + 2] = Math.min(1, c[2] + lift);
        v++;
      }
    }
  }

  return { positions, along, colors, seeds, points, pointColors, lineCount };
}

const KIND_COLORS: ReadonlyArray<readonly [number, number, number]> = [
  [0.55, 0.85, 1.0], // free stream
  [1.0, 0.55, 0.18], // pile-up (high pressure)
  [0.25, 0.65, 1.0], // accelerated (low pressure)
  [0.7, 0.62, 1.0], // wake
];

function smooth(a: Float32Array, r: number): void {
  const src = Float32Array.from(a);
  for (let i = 0; i < a.length; i++) {
    let s = 0;
    let n = 0;
    for (let j = Math.max(0, i - r); j <= Math.min(a.length - 1, i + r); j++) {
      s += src[j];
      n++;
    }
    // Never smooth a line down into the bodywork: keep the larger of raw and smoothed.
    a[i] = Math.max(src[i], s / n);
  }
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * Math.max(0, Math.min(1, t));
}

function gauss(d: number, w: number): number {
  return Math.exp(-(d * d) / (2 * w * w));
}

function mulberry32(a: number): () => number {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
