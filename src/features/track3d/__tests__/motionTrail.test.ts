import { describe, expect, it } from "vitest";
import { smoothTotalProgress } from "../geometry/carLayout";
import {
  clearMotionTrail,
  createMotionTrail,
  pushTrail,
  trailReference,
  TRAIL_WINDOW_SEC,
} from "../geometry/motionTrail";

describe("motion trail", () => {
  it("hands back the position about one sim tick ago", () => {
    const trail = createMotionTrail();
    const ref = { x: 0, z: 0, poseHeading: 0, heading: 0 };
    const dt = 1 / 60;
    expect(trailReference(trail, dt, ref)).toBe(false);
    for (let f = 0; f < 10; f++) {
      const has = trailReference(trail, dt, ref);
      if (f >= 3) {
        expect(has).toBe(true);
        // At 60 fps the window (52 ms) reaches three frames back.
        expect(ref.x).toBe(f - 3);
        expect(ref.heading).toBe((f - 3) * 0.1);
      }
      pushTrail(trail, f, 0, 0, f * 0.1);
    }
    expect(TRAIL_WINDOW_SEC).toBeGreaterThan(0.05);
  });

  it("falls back to the previous frame at low frame rates and forgets on clear", () => {
    const trail = createMotionTrail();
    const ref = { x: 0, z: 0, poseHeading: 0, heading: 0 };
    for (let f = 0; f < 5; f++) {
      const has = trailReference(trail, 0.1, ref);
      if (f > 0) {
        expect(has).toBe(true);
        expect(ref.x).toBe(f - 1);
      }
      pushTrail(trail, f, 0, 0, 0);
    }
    clearMotionTrail(trail);
    expect(trailReference(trail, 0.016, ref)).toBe(false);
  });

  it("never overflows however many frames fit in the window", () => {
    const trail = createMotionTrail();
    const ref = { x: 0, z: 0, poseHeading: 0, heading: 0 };
    for (let f = 0; f < 100; f++) {
      trailReference(trail, 1 / 480, ref);
      pushTrail(trail, f, 0, 0, 0);
    }
    expect(trail.count).toBeLessThanOrEqual(8);
    expect(ref.x).toBeGreaterThan(90);
  });
});

describe("smoothTotalProgress", () => {
  it("advances with the interpolated lap progress between sim ticks", () => {
    const car = { totalProgress: 2.4, lapProgress: 0.4 };
    expect(smoothTotalProgress(car, 0.4)).toBeCloseTo(2.4, 9);
    expect(smoothTotalProgress(car, 0.401)).toBeCloseTo(2.401, 9);
    expect(smoothTotalProgress(car, 0.399)).toBeCloseTo(2.399, 9);
  });

  it("handles the start/finish line wrap", () => {
    expect(
      smoothTotalProgress({ totalProgress: 1.999, lapProgress: 0.999 }, 0.001),
    ).toBeCloseTo(2.001, 9);
    expect(
      smoothTotalProgress({ totalProgress: 2.001, lapProgress: 0.001 }, 0.999),
    ).toBeCloseTo(1.999, 9);
  });
});
