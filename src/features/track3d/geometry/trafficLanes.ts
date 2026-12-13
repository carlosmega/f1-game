/**
 * Lateral traffic solver for the 3D view.
 *
 * Keeps every pair of cars that is nose-to-tail close (|Δs| < `overlapM`) at least `sepM` apart
 * sideways (wheel-to-wheel), AND ramps the separation smoothly over an optional `rampM` approach
 * envelope so cars pull out of the slipstream and merge back in gradually instead of snapping
 * laterally when crossing `overlapM`.
 */

export interface TrafficCar {
  /** Distance along the lap, metres (0..trackLength). */
  s: number;
  /** Lane the car wants (racing line / grid slot), metres from the centreline, +right. */
  lane: number;
  /** Current physical lateral position (m), used for hysteresis tie-breaking across ds = 0. */
  currentLane?: number;
  /** Excluded from the solver (pit lane, retired…). */
  ignore?: boolean;
  /** Side (−1 left / +1 right) this car took last time it had to make room, if any. */
  preferredSide?: number;
}

export interface TrafficParams {
  trackLength: number;
  /** Longitudinal distance under which two cars must hold full `sepM` lateral spacing. */
  overlapM: number;
  /**
   * Optional smooth lead-in/lead-out ramp distance (m) beyond `overlapM`.
   * Between `overlapM` and `overlapM + rampM`, required lateral separation tapers smoothly
   * from `sepM` down to 0 via cubic smoothstep, eliminating step-function lane snaps.
   */
  rampM?: number;
  /** Minimum centre-to-centre lateral spacing between two alongside cars. */
  sepM: number;
  /** Max |lane| a car centre may use (half track width minus half a car). */
  maxLane: number;
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Returns resolved lanes plus the side each displaced car took (0 = undisturbed). */
export function solveTrafficLanes(
  cars: TrafficCar[],
  p: TrafficParams
): { lanes: number[]; sides: number[] } {
  const n = cars.length;
  const lanes = cars.map((c) => clamp(c.lane, -p.maxLane, p.maxLane));
  const sides = new Array<number>(n).fill(0);
  const half = p.trackLength / 2;
  const rampM = Math.max(0, p.rampM ?? 0);
  const influenceM = p.overlapM + rampM;

  // Front-to-back so the leader of each bunch keeps its line and the pack fans out behind it.
  const order = cars
    .map((_, i) => i)
    .filter((i) => !cars[i].ignore)
    .sort((a, b) => cars[b].s - cars[a].s);

  for (let pass = 0; pass < 3; pass++) {
    for (let oi = 0; oi < order.length; oi++) {
      for (let oj = 0; oj < order.length; oj++) {
        if (oi === oj) continue;
        const a = order[oi]; // candidate car ahead
        const b = order[oj]; // candidate car behind
        let ds = cars[a].s - cars[b].s;
        if (ds > half) ds -= p.trackLength;
        if (ds < -half) ds += p.trackLength;
        // Handle each pair once, from the car that is (marginally) ahead.
        if (ds < 0 || (ds === 0 && a > b)) continue;
        if (ds >= influenceM) continue;

        let reqSep = p.sepM;
        if (ds > p.overlapM && rampM > 0) {
          const u = 1 - (ds - p.overlapM) / rampM;
          reqSep = p.sepM * (u * u * (3 - 2 * u));
        }
        if (reqSep < 1e-4) continue;

        const gap = lanes[b] - lanes[a];
        if (Math.abs(gap) >= reqSep) continue;

        // Stable side commitment: honour current side/preferred side/actual physical lane first
        // so cars never snap across each other's nose mid-pass.
        const physGap =
          cars[b].currentLane !== undefined && cars[a].currentLane !== undefined
            ? cars[b].currentLane! - cars[a].currentLane!
            : gap;
        const physSign = Math.abs(physGap) > 0.25 ? Math.sign(physGap) : 0;

        let side =
          sides[b] ||
          cars[b].preferredSide ||
          physSign ||
          Math.sign(gap) ||
          (b % 2 === 0 ? 1 : -1);

        let target = lanes[a] + side * reqSep;
        if (Math.abs(target) > p.maxLane) {
          side = -side;
          target = lanes[a] + side * reqSep;
        }
        if (Math.abs(target) > p.maxLane) {
          // Too narrow for either side: split the difference around the middle.
          const mid = clamp((lanes[a] + lanes[b]) / 2, -p.maxLane + reqSep / 2, p.maxLane - reqSep / 2);
          lanes[a] = mid - (side * reqSep) / 2;
          lanes[b] = mid + (side * reqSep) / 2;
        } else {
          lanes[b] = target;
        }
        if (reqSep >= p.sepM * 0.2) {
          sides[b] = side;
        }
      }
    }
  }
  return { lanes, sides };
}
