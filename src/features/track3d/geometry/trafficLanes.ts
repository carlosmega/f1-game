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

export interface HoldBackCar {
  /** Distance along the lap, metres (0..trackLength), before any hold-back. */
  s: number;
  /** Actual lateral position on screen this frame, metres from the centreline. */
  lane: number;
  /** Excluded (pit lane, retired, spinning…). */
  ignore?: boolean;
  /** Arc-length factor at the car's lane (1 − lane × curvature): < 1 on the inside of a bend. */
  arc?: number;
}

export interface HoldBackParams {
  trackLength: number;
  /** Nose-to-tail distance two cars in the same lane must keep (car length + margin). */
  lengthM: number;
  /** Lateral distance below which two cars would touch (car width + margin). */
  widthM: number;
  /** Most a hold-back may shrink this frame (release speed × dt), so cars ease back to sync. */
  releaseM: number;
  /**
   * Largest hold-back allowed. Past it the cars may touch rather than drift away from where the
   * race actually has them (which would also jam everyone behind).
   */
  maxHoldM: number;
}

/**
 * Last line of defence against cars drawn inside each other. The lateral solver only says where
 * cars *want* to be; their real sideways motion is rate-limited, so a faster car can reach the
 * one ahead before it has finished moving aside. Real cars cannot drive through each other: while
 * two cars are not yet clear sideways, the one behind is held back along the track (render only)
 * so its nose stays behind the other's gearbox. The hold eases off at `releaseM` per frame once
 * the way is clear.
 *
 * @param prevHold metres each car was held back last frame (same order as `cars`).
 * @returns metres to hold each car back this frame.
 */
export function holdBackOverlaps(cars: HoldBackCar[], prevHold: number[], p: HoldBackParams): number[] {
  const n = cars.length;
  const half = p.trackLength / 2;
  const wrap = (d: number) => (d > half ? d - p.trackLength : d < -half ? d + p.trackLength : d);
  // Start from last frame's hold, feathered gently toward 0 so cars accelerate smoothly back into
  // sync instead of rubber-band lunging past the car ahead once clear sideways.
  const drawn = cars.map((c, i) => {
    const h = prevHold[i] ?? 0;
    const ease = Math.min(1, h / 2.2);
    const surge = 1 + Math.min(0.85, h / 7.5);
    const step = p.releaseM * (0.28 + 0.72 * ease) * surge;
    return c.s - Math.min(p.maxHoldM, Math.max(0, h - step));
  });
  const active = cars.map((_, i) => i).filter((i) => !cars[i].ignore);

  // Whoever is drawn behind yields, by the least distance that clears the car ahead. A few
  // passes settle chains (pushing one car back can bring it up against the one behind it).
  for (let pass = 0; pass < 4; pass++) {
    const order = [...active].sort((a, b) => drawn[b] - drawn[a]);
    let moved = false;
    for (let oi = 0; oi < order.length; oi++) {
      const b = order[oi];
      for (let oj = 0; oj < order.length; oj++) {
        if (oj === oi) continue;
        const a = order[oj];
        if (Math.abs(cars[a].lane - cars[b].lane) >= p.widthM) continue;
        const ds = wrap(drawn[a] - drawn[b]);
        // On the inside of a bend the same centreline gap is a shorter real gap.
        const arc = Math.min(1, Math.max(0.5, Math.min(cars[a].arc ?? 1, cars[b].arc ?? 1)));
        const needM = p.lengthM / arc;
        // Pair handled from the car behind (ties: the later index yields).
        if (ds < 0 || (ds === 0 && b < a) || ds >= needM) continue;
        const limit = cars[b].s - p.maxHoldM;
        const next = Math.max(drawn[a] - needM, limit);
        if (next < drawn[b] - 1e-6) {
          drawn[b] = next;
          moved = true;
        }
      }
    }
    if (!moved) break;
  }

  const hold = new Array<number>(n).fill(0);
  for (const i of active) hold[i] = Math.max(0, wrap(cars[i].s - drawn[i]));
  return hold;
}
