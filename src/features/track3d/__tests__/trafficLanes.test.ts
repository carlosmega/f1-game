import { describe, expect, it } from 'vitest';
import { solveTrafficLanes, type TrafficCar } from '../geometry/trafficLanes';

const P = { trackLength: 1700, overlapM: 9, sepM: 2.4, maxLane: 4.1 };

function minSeparation(cars: TrafficCar[], lanes: number[]) {
  let worst = Infinity;
  for (let i = 0; i < cars.length; i++)
    for (let j = i + 1; j < cars.length; j++) {
      if (cars[i].ignore || cars[j].ignore) continue;
      let ds = Math.abs(cars[i].s - cars[j].s);
      ds = Math.min(ds, P.trackLength - ds);
      if (ds < P.overlapM) worst = Math.min(worst, Math.abs(lanes[i] - lanes[j]));
    }
  return worst;
}

describe('solveTrafficLanes', () => {
  it('leaves spread-out cars on the line they want', () => {
    const cars = [
      { s: 100, lane: 1 },
      { s: 130, lane: 1 },
      { s: 160, lane: -2 },
    ];
    expect(solveTrafficLanes(cars, P).lanes).toEqual([1, 1, -2]);
  });

  it('puts two cars at the same spot side by side, leader keeps its line', () => {
    const cars = [
      { s: 500, lane: 0.5 },
      { s: 496, lane: 0.5 },
    ];
    const { lanes, sides } = solveTrafficLanes(cars, P);
    expect(lanes[0]).toBe(0.5);
    expect(Math.abs(lanes[1] - lanes[0])).toBeGreaterThanOrEqual(P.sepM - 1e-9);
    expect(sides[1]).not.toBe(0);
  });

  it('goes to the other side when the track edge is in the way', () => {
    const cars = [
      { s: 500, lane: 3.5 },
      { s: 495, lane: 3.4 },
    ];
    const { lanes } = solveTrafficLanes(cars, P);
    expect(lanes[1]).toBeCloseTo(3.5 - P.sepM);
  });

  it('keeps a three-wide bunch apart and inside the track', () => {
    const cars = [
      { s: 800, lane: 0 },
      { s: 797, lane: 0 },
      { s: 794, lane: 0 },
    ];
    const { lanes } = solveTrafficLanes(cars, P);
    expect(minSeparation(cars, lanes)).toBeGreaterThanOrEqual(P.sepM - 1e-9);
    for (const l of lanes) expect(Math.abs(l)).toBeLessThanOrEqual(P.maxLane + 1e-9);
  });

  it('handles cars either side of the start/finish line', () => {
    const cars = [
      { s: 2, lane: 0 },
      { s: 1697, lane: 0 },
    ];
    expect(minSeparation(cars, solveTrafficLanes(cars, P).lanes)).toBeGreaterThanOrEqual(P.sepM - 1e-9);
  });

  it('ignores pit-lane cars', () => {
    const cars = [
      { s: 300, lane: 0 },
      { s: 299, lane: 0, ignore: true },
    ];
    expect(solveTrafficLanes(cars, P).lanes).toEqual([0, 0]);
  });
});
