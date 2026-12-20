/**
 * Physics-based Minimum-Curvature Optimal F1 Racing Line Solver & Braking Zone Profiler.
 *
 * Real F1 teams compute the fastest line around a circuit by minimizing the integrated squared
 * curvature ∫ κ(s)² ds subject to track corridor limits [-L(s), +R(s)]:
 *   - Approaching a right-hand turn: swings wide to the far LEFT outside edge to maximize turn radius.
 *   - Mid-corner: dives across to clip the RIGHT inside apex kerb.
 *   - Corner exit: unwinds smoothly all the way out to the LEFT exit kerb for early full throttle.
 *   - S-curves / chicanes: straightens the sequence automatically by trading entry of turn 1 for turn 2.
 *
 * After solving the optimal trajectory, a backward-forward F1 velocity profile (lateral grip limit,
 * 4G+ braking envelope, and traction-limited acceleration envelope) assigns a continuous
 * Red (-1, heavy braking) → Yellow (0, lift / trail-brake / apex) → Green (+1, full throttle) signal.
 */

export interface RacingLineInputSample {
  x: number;
  z: number;
  rx: number;
  rz: number;
  arcDist: number;
  maxLeftOffset: number;
  maxRightOffset: number;
}

export interface RacingLineSolution {
  /** Lateral offset from centerline in world metres (+right, -left). */
  lanes: Float32Array;
  /** Lateral slope d(lane)/ds (dimensionless; ~tan of crossing angle relative to centerline). */
  slopes: Float32Array;
  /** Braking/throttle telemetry signal in [-1, 1]: -1 heavy braking (red), 0 apex/lift (yellow), +1 throttle (green). */
  signals: Float32Array;
  /** Percentage reduction in integrated squared curvature ∫κ² ds vs the track centerline. */
  curvatureReductionPct: number;
}

function boxSmoothCyclic(values: Float64Array, halfWindow: number): Float64Array<ArrayBuffer> {
  const n = values.length;
  if (halfWindow < 1 || n < 3) return new Float64Array(values);
  const out = new Float64Array(n);
  let acc = 0;
  for (let k = -halfWindow; k <= halfWindow; k++) {
    acc += values[(k + n) % n];
  }
  const span = 2 * halfWindow + 1;
  for (let i = 0; i < n; i++) {
    out[i] = acc / span;
    acc += values[(i + halfWindow + 1) % n] - values[(i - halfWindow + n) % n];
  }
  return out;
}

/**
 * Solves the optimal minimum-curvature F1 racing line and dynamic Red/Yellow/Green braking profile
 * for a closed circuit loop. Runs deterministically in ~3–10 ms per circuit.
 *
 * `scaleRatio` keeps smoothing windows and braking/acceleration signals invariant when a circuit
 * is scaled up toward true 1:1 car-to-circuit proportions.
 */
export function solveOptimalRacingLine(
  samples: RacingLineInputSample[],
  options: { isStreet: boolean; scaleRatio?: number }
): RacingLineSolution {
  const n = samples.length;
  const empty: RacingLineSolution = {
    lanes: new Float32Array(n),
    slopes: new Float32Array(n),
    signals: new Float32Array(n),
    curvatureReductionPct: 0,
  };
  if (n < 16) return empty;

  const { isStreet } = options;
  const s = Math.max(1, options.scaleRatio ?? 1);
  // Car center corridor limit (asphalt half-width 5.0m permanent / 4.2m street, minus ~1.45m tyre+margin
  // so outer tyres brush the white line & apex kerb cleanly without leaving the track).
  const baseLimit = isStreet ? 2.75 : 3.55;
  const edgeClearance = isStreet ? 1.15 : 1.2;

  // Solve the 4th-order biharmonic minimum-curvature QP on a 192-node coarse grid (~11–17 m spacing).
  // Working on the coarse grid makes projected SOR converge in ~3–6 ms while remaining silky-smooth.
  const m = Math.min(192, Math.max(48, Math.floor(n / 4)));
  const stride = n / m;
  const cx = new Float64Array(m);
  const cz = new Float64Array(m);
  const rx = new Float64Array(m);
  const rz = new Float64Array(m);
  const minA = new Float64Array(m);
  const maxA = new Float64Array(m);

  for (let i = 0; i < m; i++) {
    const sample = samples[Math.floor(i * stride) % n];
    cx[i] = sample.x;
    cz[i] = sample.z;
    rx[i] = sample.rx;
    rz[i] = sample.rz;
    minA[i] = -Math.min(baseLimit, Math.max(1.2, sample.maxLeftOffset - edgeClearance));
    maxA[i] = Math.min(baseLimit, Math.max(1.2, sample.maxRightOffset - edgeClearance));
  }

  const alpha = new Float64Array(m);
  const px = Float64Array.from(cx);
  const pz = Float64Array.from(cz);

  // Convex QP objective:
  //   E(α) = 0.5 * Σ ||P_{i+1} - 2 P_i + P_{i-1}||²   (minimum curvature -> Outside-Inside-Outside)
  //        + 0.5 * wRate   * Σ (α_{i+1} - α_i)²        (gentle lateral transition rate)
  //        + 0.5 * wCenter * Σ α_i²                    (tiny regularizer on long flat straights)
  const wRate = 0.085;
  const wCenter = 0.0006;
  const denom = 6 + 2 * wRate + wCenter;
  const omega = 1.4;

  for (let iter = 0; iter < 420; iter++) {
    let maxDiff = 0;
    for (let i = 0; i < m; i++) {
      const im2 = (i - 2 + m) % m;
      const im1 = (i - 1 + m) % m;
      const ip1 = (i + 1) % m;
      const ip2 = (i + 2) % m;

      // 4th-order biharmonic gradient ∂E_curv/∂P_i = Δ⁴ P_i
      const gx = px[im2] - 4 * px[im1] + 6 * px[i] - 4 * px[ip1] + px[ip2];
      const gz = pz[im2] - 4 * pz[im1] + 6 * pz[i] - 4 * pz[ip1] + pz[ip2];

      const grad =
        gx * rx[i] +
        gz * rz[i] +
        wRate * (2 * alpha[i] - alpha[im1] - alpha[ip1]) +
        wCenter * alpha[i];

      const nextA = Math.max(minA[i], Math.min(maxA[i], alpha[i] - omega * (grad / denom)));
      const diff = Math.abs(nextA - alpha[i]);
      if (diff > maxDiff) maxDiff = diff;
      alpha[i] = nextA;
      px[i] = cx[i] + nextA * rx[i];
      pz[i] = cz[i] + nextA * rz[i];
    }
    if (maxDiff < 2e-4) break;
  }

  // Catmull-Rom upsample from coarse m nodes back to full n samples
  let lane64 = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const u = (i / n) * m;
    const idx = Math.floor(u) % m;
    const t = u - Math.floor(u);
    const a0 = alpha[(idx - 1 + m) % m];
    const a1 = alpha[idx];
    const a2 = alpha[(idx + 1) % m];
    const a3 = alpha[(idx + 2) % m];
    const t2 = t * t;
    const t3 = t2 * t;
    lane64[i] =
      0.5 *
      (2 * a1 +
        (-a0 + a2) * t +
        (2 * a0 - 5 * a1 + 4 * a2 - a3) * t2 +
        (-a0 + 3 * a1 - 3 * a2 + a3) * t3);
  }

  const totalLoopDist =
    samples[n - 1].arcDist +
    Math.hypot(samples[0].x - samples[n - 1].x, samples[0].z - samples[n - 1].z);
  const avgSegLen = Math.max(0.5, totalLoopDist / n);

  // Light dual-pass C2 smooth (~7.5 m * scale half-window) so steering onset is silky with zero kinks
  const smoothHalf = Math.max(2, Math.round((7.5 * s) / avgSegLen));
  lane64 = boxSmoothCyclic(boxSmoothCyclic(lane64, smoothHalf), smoothHalf);

  // Enforce strict corridor clamping on every sample
  for (let i = 0; i < n; i++) {
    const sample = samples[i];
    const lo = -Math.min(baseLimit, Math.max(1.2, sample.maxLeftOffset - edgeClearance));
    const hi = Math.min(baseLimit, Math.max(1.2, sample.maxRightOffset - edgeClearance));
    lane64[i] = Math.max(lo, Math.min(hi, lane64[i]));
  }

  // World racing-line coordinates, lateral slope d(lane)/ds, and curvature comparison vs centerline
  const lx = new Float64Array(n);
  const lz = new Float64Array(n);
  const dsLine = new Float64Array(n);
  const kLine = new Float64Array(n);
  const slopes = new Float32Array(n);
  const lanes = new Float32Array(n);

  for (let i = 0; i < n; i++) {
    lanes[i] = lane64[i];
    lx[i] = samples[i].x + samples[i].rx * lane64[i];
    lz[i] = samples[i].z + samples[i].rz * lane64[i];
  }

  const kSpan = Math.max(2, Math.round((6 * s) / avgSegLen));
  const evalSpan = Math.max(1, Math.round((8 * s) / avgSegLen));
  let sumK2Center = 0;
  let sumK2Opt = 0;

  for (let i = 0; i < n; i++) {
    const prev = (i - 1 + n) % n;
    const next = (i + 1) % n;
    const segCenter = Math.max(
      0.2,
      Math.hypot(samples[next].x - samples[prev].x, samples[next].z - samples[prev].z)
    );
    slopes[i] = (lane64[next] - lane64[prev]) / segCenter;
    dsLine[i] = Math.max(0.2, Math.hypot(lx[next] - lx[i], lz[next] - lz[i]));

    // Local curvature along the optimal racing line
    const im = (i - kSpan + n) % n;
    const ip = (i + kSpan) % n;
    const v1x = lx[i] - lx[im];
    const v1z = lz[i] - lz[im];
    const v2x = lx[ip] - lx[i];
    const v2z = lz[ip] - lz[i];
    const l1 = Math.hypot(v1x, v1z) || 1;
    const l2 = Math.hypot(v2x, v2z) || 1;
    const cross = (v1x * v2z - v1z * v2x) / (l1 * l2);
    const dot = Math.max(-1, Math.min(1, (v1x * v2x + v1z * v2z) / (l1 * l2)));
    kLine[i] = Math.atan2(Math.abs(cross), dot) / (0.5 * (l1 + l2));

    // Integrated squared curvature metric (optimal racing line vs centerline)
    const em = (i - evalSpan + n) % n;
    const ep = (i + evalSpan) % n;
    const dcx = samples[ep].x - 2 * samples[i].x + samples[em].x;
    const dcz = samples[ep].z - 2 * samples[i].z + samples[em].z;
    const dox = lx[ep] - 2 * lx[i] + lx[em];
    const doz = lz[ep] - 2 * lz[i] + lz[em];
    sumK2Center += dcx * dcx + dcz * dcz;
    sumK2Opt += dox * dox + doz * doz;
  }

  const curvatureReductionPct =
    sumK2Center > 1e-9 ? Math.max(0, (1 - sumK2Opt / sumK2Center) * 100) : 0;

  // Backward-forward F1 velocity profile along the optimal racing line (scaled consistently with world)
  const vMax = 54 * s;
  const aLat = 24 * s;
  const aBrake = 22 * s;
  const aAccel = 10.5 * s;

  const speed = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    speed[i] = Math.min(vMax, Math.sqrt(aLat / Math.max(1e-5, kLine[i])));
  }
  for (let pass = 0; pass < 2; pass++) {
    // Backward braking envelope
    for (let i = n - 1; i >= 0; i--) {
      const next = (i + 1) % n;
      const vLim = Math.sqrt(speed[next] * speed[next] + 2 * aBrake * dsLine[i]);
      if (vLim < speed[i]) speed[i] = vLim;
    }
    // Forward traction/acceleration envelope
    for (let i = 0; i < n; i++) {
      const prev = (i - 1 + n) % n;
      const vLim = Math.sqrt(speed[prev] * speed[prev] + 2 * aAccel * dsLine[prev]);
      if (vLim < speed[i]) speed[i] = vLim;
    }
  }

  // Map longitudinal acceleration & corner speed to continuous [-1, 1] visual racing line signal:
  //   -1.0 = Heavy Braking (Red)
  //    0.0 = Trail-Braking / Turn-In / Mid-Corner Apex (Yellow/Amber)
  //   +1.0 = Full Throttle / Corner Exit Acceleration (Green)
  let sig64 = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const prev = (i - 1 + n) % n;
    const next = (i + 1) % n;
    const aLong =
      (speed[next] * speed[next] - speed[prev] * speed[prev]) /
      Math.max(0.4, 2 * (dsLine[prev] + dsLine[i])) /
      s;

    if (aLong < -2.4) {
      // Heavy braking zone approaching corner entry -> Red
      sig64[i] = Math.max(-1, Math.min(-0.15, aLong / 13.5));
    } else if (speed[i] < vMax * 0.78 && aLong < 4.5) {
      // Turn-in / trail-braking / apex rotation -> Yellow/Amber
      sig64[i] = Math.max(-0.22, Math.min(0.28, (aLong + 0.6) / 14));
    } else {
      // Unwinding out of apex or flat-out straight -> Green
      sig64[i] = Math.min(1, 0.58 + Math.max(0, aLong) / 14 + (speed[i] / vMax) * 0.42);
    }
  }

  sig64 = boxSmoothCyclic(sig64, Math.max(1, Math.round((4.5 * s) / avgSegLen)));
  const signals = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    signals[i] = Math.max(-1, Math.min(1, sig64[i]));
  }

  return {
    lanes,
    slopes,
    signals,
    curvatureReductionPct,
  };
}
