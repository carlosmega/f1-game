/**
 * Lateral traffic solver for the 3D view.
 *
 * The race sim only knows how far along the lap each car is; it has no idea of width. Each car
 * used to pick its lane on its own (racing line, or an offset chosen by position parity), so two
 * cars at the same distance could sit inside each other. This keeps every pair of cars that is
 * nose-to-tail close (|Δs| < `overlapM`) at least `sepM` apart sideways, like real cars running
 * wheel-to-wheel: the car behind moves out beside the car ahead, on the side it is already on
 * (or the side it chose last time, so it doesn't swap sides every frame), and if the track is
 * too narrow there it goes to the other side, or both cars share the squeeze.
 */

export interface TrafficCar {
  /** Distance along the lap, metres (0..trackLength). */
  s: number;
  /** Lane the car wants (racing line / grid slot), metres from the centreline, +right. */
  lane: number;
  /** Excluded from the solver (pit lane, retired…). */
  ignore?: boolean;
  /** Side (−1 left / +1 right) this car took last time it had to make room, if any. */
  preferredSide?: number;
}

export interface TrafficParams {
  trackLength: number;
  /** Longitudinal distance under which two cars count as alongside / about to be. */
  overlapM: number;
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
        if (ds >= p.overlapM) continue;
        const gap = lanes[b] - lanes[a];
        if (Math.abs(gap) >= p.sepM) continue;

        let side = sides[b] || cars[b].preferredSide || Math.sign(gap) || (b % 2 === 0 ? 1 : -1);
        let target = lanes[a] + side * p.sepM;
        if (Math.abs(target) > p.maxLane) {
          side = -side;
          target = lanes[a] + side * p.sepM;
        }
        if (Math.abs(target) > p.maxLane) {
          // Too narrow for either side: split the difference around the middle.
          const mid = clamp((lanes[a] + lanes[b]) / 2, -p.maxLane + p.sepM / 2, p.maxLane - p.sepM / 2);
          lanes[a] = mid - (side * p.sepM) / 2;
          lanes[b] = mid + (side * p.sepM) / 2;
        } else {
          lanes[b] = target;
        }
        sides[b] = side;
      }
    }
  }
  return { lanes, sides };
}
