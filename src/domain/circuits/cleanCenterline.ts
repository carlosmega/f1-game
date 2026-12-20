/**
 * Rebuilds a circuit centreline as clean straights and constant-radius arcs.
 *
 * Circuits are authored as control points joined by a Catmull-Rom spline, which follows the
 * real layout but leaves noisy, wobbling curvature and, at tight corners, near-cusps (Monaco's
 * hairpin turned >20° per metre: a radius no car can take, so any car following it looked
 * wrong). Tile-based racing games stay clean because every corner is a true arc; this does the
 * same while keeping each real layout recognisable:
 *
 * 1. measure the signed curvature along the (evenly spaced) spline;
 * 2. split it into straights and corners; every corner becomes ONE constant-curvature arc with
 *    the same total turning angle as the original corner (so headings, and therefore the shape,
 *    are preserved), sweeping gently curved "straights" into long arcs as well;
 * 3. widen any arc tighter than `minRadius` into its neighbours (turning angle conserved);
 * 4. ease arc entries/exits over a few metres, integrate the path, close the loop, and pull it
 *    back onto the original layout with a slowly varying correction.
 */
export interface CleanCenterlineOptions {
  /** Smallest allowed corner radius (world metres). */
  minRadius: number;
  /** Curvature below this (1/m) is treated as straight. */
  straightCurvature?: number;
  /** Length of the curvature ease at arc entry/exit (m). */
  easeMetres?: number;
  /** Half-window of the low-frequency re-anchoring onto the original layout (m). */
  anchorMetres?: number;
}

export interface CleanCenterlineResult {
  x: Float64Array;
  z: Float64Array;
  /** Largest distance between a cleaned point and the original point at the same index (m). */
  maxDeviation: number;
}

function wrap(a: number): number {
  return Math.atan2(Math.sin(a), Math.cos(a));
}

function boxSmoothLoop(values: Float64Array, radius: number): Float64Array {
  const n = values.length;
  const out = new Float64Array(n);
  if (radius < 1) return values.slice();
  let acc = 0;
  for (let k = -radius; k <= radius; k++) acc += values[(k + n) % n];
  const w = 2 * radius + 1;
  for (let i = 0; i < n; i++) {
    out[i] = acc / w;
    acc += values[(i + radius + 1) % n] - values[(i - radius + n) % n];
  }
  return out;
}

/** `xs`/`zs`: a closed loop of evenly spaced points (the last point is NOT a repeat of the first). */
export function cleanCenterline(
  xs: ArrayLike<number>,
  zs: ArrayLike<number>,
  opts: CleanCenterlineOptions
): CleanCenterlineResult {
  const n = xs.length;
  let perimeter = 0;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    perimeter += Math.hypot(xs[j] - xs[i], zs[j] - zs[i]);
  }
  const ds = perimeter / n;
  const kMax = 1 / opts.minRadius;
  const kStraight = opts.straightCurvature ?? 0.002;
  const samplesFor = (m: number) => Math.max(1, Math.round(m / ds));

  // 1. Signed curvature (dθ/ds) from segment headings, lightly de-noised.
  const heading = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    heading[i] = Math.atan2(xs[j] - xs[i], zs[j] - zs[i]);
  }
  const rawK = new Float64Array(n);
  for (let i = 0; i < n; i++) rawK[i] = wrap(heading[i] - heading[(i - 1 + n) % n]) / ds;
  const totalTurn = rawK.reduce((a, b) => a + b, 0) * ds; // ±2π for a simple loop
  const k = boxSmoothLoop(boxSmoothLoop(rawK, samplesFor(3)), samplesFor(3));

  // 2. Straights vs corners. Start scanning at a straight so no corner wraps the seam.
  let start = 0;
  let bestAbs = Infinity;
  for (let i = 0; i < n; i++) {
    if (Math.abs(k[i]) < bestAbs) {
      bestAbs = Math.abs(k[i]);
      start = i;
    }
  }
  const target = new Float64Array(n);
  const sign = (v: number) => (Math.abs(v) < kStraight ? 0 : Math.sign(v));
  let a = 0;
  while (a < n) {
    const s = sign(k[(start + a) % n]);
    let b = a;
    while (b < n && sign(k[(start + b) % n]) === s) b++;
    if (s !== 0) {
      let angle = 0;
      for (let t = a; t < b; t++) angle += k[(start + t) % n] * ds;
      const kc = angle / ((b - a) * ds);
      for (let t = a; t < b; t++) target[(start + t) % n] = kc;
    }
    a = b;
  }

  // Turning dropped with the "straight" samples is handed back to the corners, so the loop
  // still turns by exactly the original total and keeps its orientation.
  let kept = 0;
  let weight = 0;
  for (let i = 0; i < n; i++) {
    kept += target[i] * ds;
    weight += Math.abs(target[i]);
  }
  if (weight > 0) {
    const fix = (totalTurn - kept) / (weight * ds);
    for (let i = 0; i < n; i++) target[i] += Math.abs(target[i]) * fix;
  }

  // 3. Widen arcs tighter than minRadius: push the excess curvature into the neighbours
  // (conserves the corner's turning angle) until every sample is within the limit.
  for (let iter = 0; iter < 20000; iter++) {
    let worst = 0;
    for (let i = 0; i < n; i++) {
      const excess = Math.abs(target[i]) - kMax;
      if (excess <= 0) continue;
      worst = Math.max(worst, excess);
      const moved = Math.sign(target[i]) * excess;
      target[i] -= moved;
      target[(i - 1 + n) % n] += moved / 2;
      target[(i + 1) % n] += moved / 2;
    }
    if (worst < kMax * 0.01) break;
  }

  // 4. Ease entries/exits with a smooth C2 clothoid-like double ramp, then integrate.
  const halfEase = samplesFor((opts.easeMetres ?? 16) / 3);
  const eased = boxSmoothLoop(boxSmoothLoop(target, halfEase), halfEase);
  const h0 = heading[start];
  const px = new Float64Array(n);
  const pz = new Float64Array(n);
  let h = h0;
  let cx = 0;
  let cz = 0;
  for (let t = 0; t < n; t++) {
    const i = (start + t) % n;
    px[i] = cx;
    pz[i] = cz;
    const hm = h + eased[(i + 1) % n] * ds * 0.5; // midpoint heading
    cx += Math.sin(hm) * ds;
    cz += Math.cos(hm) * ds;
    h += eased[(i + 1) % n] * ds;
  }
  // Close the loop: spread the end-point gap linearly (straights stay straight lines).
  for (let t = 0; t < n; t++) {
    const i = (start + t) % n;
    px[i] -= (cx * t) / n;
    pz[i] -= (cz * t) / n;
  }

  // Re-anchor onto the real layout with a low-frequency correction: the drift between the
  // rebuilt and the original path varies slowly along the lap, so smoothing it over long
  // windows and adding it back pulls the track onto the original course while leaving the
  // local shape of each arc and straight intact.
  let dx: Float64Array = new Float64Array(n);
  let dz: Float64Array = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    dx[i] = xs[i] - px[i];
    dz[i] = zs[i] - pz[i];
  }
  const anchorRadius = samplesFor(opts.anchorMetres ?? 45);
  for (let p = 0; p < 3; p++) {
    dx = boxSmoothLoop(dx, anchorRadius);
    dz = boxSmoothLoop(dz, anchorRadius);
  }
  const x = new Float64Array(n);
  const z = new Float64Array(n);
  let maxDeviation = 0;
  for (let i = 0; i < n; i++) {
    x[i] = px[i] + dx[i];
    z[i] = pz[i] + dz[i];
    maxDeviation = Math.max(maxDeviation, Math.hypot(x[i] - xs[i], z[i] - zs[i]));
  }
  return { x, z, maxDeviation };
}

export interface SplinePoint3D {
  x: number;
  y: number;
  z: number;
}

function evalNonuniformCatmullRom(
  x0: number,
  x1: number,
  x2: number,
  x3: number,
  dt0: number,
  dt1: number,
  dt2: number,
  t: number
): number {
  let t1 = (x1 - x0) / dt0 - (x2 - x0) / (dt0 + dt1) + (x2 - x1) / dt1;
  let t2 = (x2 - x1) / dt1 - (x3 - x1) / (dt1 + dt2) + (x3 - x2) / dt2;
  t1 *= dt1;
  t2 *= dt1;
  const c0 = x1;
  const c1 = t1;
  const c2 = -3 * x1 + 3 * x2 - 2 * t1 - t2;
  const c3 = 2 * x1 - 2 * x2 + t1 + t2;
  const t2p = t * t;
  return c0 + c1 * t + c2 * t2p + c3 * t2p * t;
}

function evalClosedCentripetalCatmullRom(points: readonly SplinePoint3D[], u: number): SplinePoint3D {
  const l = points.length;
  const p = l * u;
  let intPoint = Math.floor(p);
  const weight = p - intPoint;
  intPoint += intPoint > 0 ? 0 : (Math.floor(Math.abs(intPoint) / l) + 1) * l;

  const p0 = points[(intPoint - 1) % l];
  const p1 = points[intPoint % l];
  const p2 = points[(intPoint + 1) % l];
  const p3 = points[(intPoint + 2) % l];

  const dSq = (a: SplinePoint3D, b: SplinePoint3D) => {
    const dx = a.x - b.x;
    const dy = a.y - b.y;
    const dz = a.z - b.z;
    return dx * dx + dy * dy + dz * dz;
  };
  let dt0 = Math.pow(dSq(p0, p1), 0.25);
  let dt1 = Math.pow(dSq(p1, p2), 0.25);
  let dt2 = Math.pow(dSq(p2, p3), 0.25);
  if (dt1 < 1e-4) dt1 = 1.0;
  if (dt0 < 1e-4) dt0 = dt1;
  if (dt2 < 1e-4) dt2 = dt1;

  return {
    x: evalNonuniformCatmullRom(p0.x, p1.x, p2.x, p3.x, dt0, dt1, dt2, weight),
    y: evalNonuniformCatmullRom(p0.y, p1.y, p2.y, p3.y, dt0, dt1, dt2, weight),
    z: evalNonuniformCatmullRom(p0.z, p1.z, p2.z, p3.z, dt0, dt1, dt2, weight),
  };
}

/**
 * Pure-TS equivalent of `THREE.CatmullRomCurve3(points, true, 'centripetal', 0.5).getSpacedPoints(divisions)`
 * with `arcLengthDivisions = divisions * 8`. Shared by `simTrack2D` and `trackSamples` so all
 * circuits match bit-for-bit across the sim worker and 3D scene.
 */
export function sampleClosedCentripetalSpaced(
  points: readonly SplinePoint3D[],
  divisions: number
): SplinePoint3D[] {
  const arcDivs = divisions * 8;
  const cacheLengths = new Float64Array(arcDivs + 1);
  cacheLengths[0] = 0;
  let last = evalClosedCentripetalCatmullRom(points, 0);
  let sum = 0;
  for (let p = 1; p <= arcDivs; p++) {
    const cur = evalClosedCentripetalCatmullRom(points, p / arcDivs);
    const dx = cur.x - last.x;
    const dy = cur.y - last.y;
    const dz = cur.z - last.z;
    sum += Math.sqrt(dx * dx + dy * dy + dz * dz);
    cacheLengths[p] = sum;
    last = cur;
  }

  const out: SplinePoint3D[] = new Array(divisions);
  let low = 0;
  for (let d = 0; d < divisions; d++) {
    const targetArc = (d / divisions) * sum;
    while (low < arcDivs - 1 && cacheLengths[low + 1] < targetArc) low++;
    const lengthBefore = cacheLengths[low];
    let t: number;
    if (lengthBefore === targetArc) {
      t = low / arcDivs;
    } else {
      const lengthAfter = cacheLengths[low + 1];
      const segLen = lengthAfter - lengthBefore;
      const frac = segLen > 0 ? (targetArc - lengthBefore) / segLen : 0;
      t = (low + frac) / arcDivs;
    }
    out[d] = evalClosedCentripetalCatmullRom(points, t);
  }
  return out;
}
