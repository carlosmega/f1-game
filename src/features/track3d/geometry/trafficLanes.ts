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
  /** Optional unwrapped race distance (metres) so start/finish wrap never inverts leader order. */
  totalS?: number;
  /** Lane the car wants (racing line / grid slot), metres from the centreline, +right. */
  lane: number;
  /** Current physical lateral position (m), used for hysteresis tie-breaking across ds = 0. */
  currentLane?: number;
  /** Excluded from the solver (pit lane, retired…). */
  ignore?: boolean;
  /** Side (−1 left / +1 right) this car took last time it had to make room, if any. */
  preferredSide?: number;
  /** Arc-length factor at the car's lane (1 − lane × curvature): < 1 on the inside of a bend. */
  arc?: number;
  /** Optional forward speed in world m/s for closing-speed-aware anticipatory lane separation. */
  speedMps?: number;
  /** True for stationary/spinning on-track hazards: other cars steer around them without pushing them. */
  pinned?: boolean;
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
  const wrap = (d: number) => (d > half ? d - p.trackLength : d < -half ? d + p.trackLength : d);
  const rampM = Math.max(0, p.rampM ?? 0);

  // Front-to-back so the leader of each bunch keeps its line and the pack fans out behind it.
  const active = cars
    .map((_, i) => i)
    .filter((i) => !cars[i].ignore)
    .sort((a, b) => (cars[b].totalS ?? cars[b].s) - (cars[a].totalS ?? cars[a].s));

  for (let pass = 0; pass < 3; pass++) {
    for (let oi = 0; oi < active.length; oi++) {
      for (let oj = 0; oj < active.length; oj++) {
        if (oi === oj) continue;
        const a = active[oi]; // candidate car ahead
        const b = active[oj]; // candidate car behind
        const ds = wrap(cars[a].s - cars[b].s);
        // Handle each pair once, from the car that is (marginally) ahead.
        if (ds < 0 || (ds === 0 && oi > oj)) continue;
        const minArc = Math.min(1, Math.max(0.5, Math.min(cars[a].arc ?? 1, cars[b].arc ?? 1)));
        const effDs = ds * minArc;
        const closingMps =
          cars[a].speedMps !== undefined && cars[b].speedMps !== undefined
            ? Math.max(0, cars[b].speedMps! - cars[a].speedMps!)
            : 0;
        // Anticipatory lookahead (slop-newyork): fast-closing cars pull out ~1.15 s early instead of
        // waiting until they reach a slower car's rear wing; equal-speed draft trains stay untouched.
        const extraLookahead = Math.min(16, closingMps * 1.15);
        const pairOverlapM = p.overlapM + extraLookahead * 0.45;
        const pairRampM = rampM + extraLookahead * 0.55;
        const pairInfluenceM = pairOverlapM + pairRampM;
        if (effDs >= pairInfluenceM) continue;

        let reqSep = p.sepM;
        if (effDs > pairOverlapM && pairRampM > 0) {
          const u = 1 - (effDs - pairOverlapM) / pairRampM;
          reqSep = p.sepM * (u * u * (3 - 2 * u));
        }
        if (reqSep < 1e-4) continue;

        const aPinned = Boolean(cars[a].pinned);
        const bPinned = Boolean(cars[b].pinned);
        if (aPinned && bPinned) continue;

        const gap = lanes[b] - lanes[a];
        if (Math.abs(gap) >= reqSep) continue;

        const hasPhys = cars[b].currentLane !== undefined && cars[a].currentLane !== undefined;
        const physGap = hasPhys ? cars[b].currentLane! - cars[a].currentLane! : gap;
        const committedAlongside = hasPhys && effDs < p.overlapM + 1.5 && Math.abs(physGap) >= 0.72;

        if (committedAlongside) {
          // FIA racing-room lock: never command a side-flip across a rival's chassis while alongside.
          const lockedSide = Math.sign(physGap);
          if (aPinned) {
            let target = lanes[a] + lockedSide * reqSep;
            if (Math.abs(target) > p.maxLane) target = clamp(lanes[a] - lockedSide * reqSep, -p.maxLane, p.maxLane);
            lanes[b] = target;
            sides[b] = Math.sign(target - lanes[a]) || lockedSide;
            continue;
          }
          if (bPinned) {
            let target = lanes[b] - lockedSide * reqSep;
            if (Math.abs(target) > p.maxLane) target = clamp(lanes[b] + lockedSide * reqSep, -p.maxLane, p.maxLane);
            lanes[a] = target;
            sides[a] = Math.sign(target - lanes[b]) || -lockedSide;
            continue;
          }
          const target = lanes[a] + lockedSide * reqSep;
          if (Math.abs(target) > p.maxLane) {
            lanes[b] = clamp(target, -p.maxLane, p.maxLane);
            lanes[a] = clamp(lanes[b] - lockedSide * reqSep, -p.maxLane, p.maxLane);
          } else {
            lanes[b] = target;
          }
          sides[b] = lockedSide;
          continue;
        }

        // Stable side commitment: honour current side/preferred side/actual physical lane first
        // so cars never snap across each other's nose mid-pass.
        const physSign = Math.abs(physGap) > 0.25 ? Math.sign(physGap) : 0;

        if (aPinned) {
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
          lanes[b] = clamp(target, -p.maxLane, p.maxLane);
          if (reqSep >= p.sepM * 0.2) sides[b] = side;
          continue;
        }
        if (bPinned) {
          let side =
            sides[a] ||
            cars[a].preferredSide ||
            (physSign !== 0 ? -physSign : 0) ||
            (gap !== 0 ? -Math.sign(gap) : 0) ||
            (a % 2 === 0 ? 1 : -1);
          let target = lanes[b] + side * reqSep;
          if (Math.abs(target) > p.maxLane) {
            side = -side;
            target = lanes[b] + side * reqSep;
          }
          lanes[a] = clamp(target, -p.maxLane, p.maxLane);
          if (reqSep >= p.sepM * 0.2) sides[a] = side;
          continue;
        }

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
  /** Optional unwrapped race distance (metres) so start/finish wrap never inverts leader order. */
  totalS?: number;
  /** Optional metres this car advanced since the previous frame (caps hold growth to prevent reverse teleports). */
  rawAdvanceM?: number;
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
 * Last line of defence against cars drawn inside each other. Operates directly in hold-back
 * space (`0 <= hold[i] <= maxHoldM`) with wrapped modular gaps so crossing the start/finish line
 * (`s = 0 / trackLength`) can never teleport a car backwards or forwards.
 *
 * @param prevHold metres each car was held back last frame (same order as `cars`).
 * @returns metres to hold each car back this frame.
 */
export function holdBackOverlaps(cars: HoldBackCar[], prevHold: number[], p: HoldBackParams): number[] {
  const half = p.trackLength / 2;
  const wrap = (d: number) => (d > half ? d - p.trackLength : d < -half ? d + p.trackLength : d);

  // Decay previous hold smoothly for ALL cars (even newly ignored ones, preventing 1-frame release surges).
  const hold = cars.map((_, i) => {
    const h = Math.min(p.maxHoldM, Math.max(0, prevHold[i] ?? 0));
    if (h <= 0) return 0;
    const ease = Math.min(1, h / 2.5);
    const surge = 1 + Math.min(0.35, h / 10);
    const step = p.releaseM * (0.25 + 0.75 * ease) * surge;
    return Math.max(0, h - step);
  });

  const active = cars
    .map((_, i) => i)
    .filter((i) => !cars[i].ignore)
    .sort((a, b) => (cars[b].totalS ?? cars[b].s) - (cars[a].totalS ?? cars[a].s));

  for (let pass = 0; pass < 5; pass++) {
    let moved = false;
    for (let oi = 0; oi < active.length; oi++) {
      for (let oj = 0; oj < active.length; oj++) {
        if (oi === oj) continue;
        const a = active[oi];
        const b = active[oj];
        if (Math.abs(cars[a].lane - cars[b].lane) >= p.widthM) continue;
        const ds = wrap((cars[a].s - hold[a]) - (cars[b].s - hold[b]));
        if (ds < 0 || (ds === 0 && oi > oj)) continue;
        const arc = Math.min(1, Math.max(0.5, Math.min(cars[a].arc ?? 1, cars[b].arc ?? 1)));
        const needM = p.lengthM / arc;
        if (ds >= needM) continue;

        let wanted = Math.min(p.maxHoldM, hold[b] + (needM - ds));
        if (cars[b].rawAdvanceM !== undefined) {
          const maxNoReverse = Math.min(
            p.maxHoldM,
            (prevHold[b] ?? 0) + Math.max(0.015, cars[b].rawAdvanceM * 0.94)
          );
          wanted = Math.min(wanted, maxNoReverse);
        }
        if (wanted > hold[b] + 1e-6) {
          hold[b] = wanted;
          moved = true;
        }
      }
    }
    if (!moved) break;
  }

  return hold;
}
