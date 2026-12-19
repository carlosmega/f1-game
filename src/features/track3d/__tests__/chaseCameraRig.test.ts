import { describe, expect, it } from "vitest";
import {
  chaseRigOffsets,
  createChaseRig,
  lateralG,
  onboardRigOffsets,
  stepChaseRig,
} from "../scene/chaseCameraRig";

function run(
  latG: number,
  lonG: number,
  seconds: number,
  rig = createChaseRig(),
  dt = 1 / 60,
) {
  for (let t = 0; t < seconds; t += dt) stepChaseRig(rig, latG, lonG, dt);
  return rig;
}

describe("chase camera rig", () => {
  it("computes lateral g from speed and curvature", () => {
    // 180 km/h on a 100 m radius bend ≈ 2.55 g, whatever the world scale.
    expect(lateralG(180, 1 / (100 * 0.58), 0.58)).toBeCloseTo(2.55, 1);
    expect(lateralG(180, -1 / 100, 1)).toBeLessThan(0);
  });

  it("swings the camera to the outside of the bend and looks toward the apex", () => {
    const o = chaseRigOffsets(run(4, 0, 2));
    // Bend toward +right: outside is −right.
    expect(o.side).toBeLessThan(-0.5);
    expect(o.lookSide).toBeGreaterThan(0.3);
    expect(chaseRigOffsets(run(-4, 0, 2)).side).toBeGreaterThan(0.5);
  });

  it("overshoots once and settles back when the car straightens", () => {
    const rig = run(5.5, 0, 2);
    let minLat = Infinity;
    for (let t = 0; t < 3; t += 1 / 60) {
      stepChaseRig(rig, 0, 0, 1 / 60);
      minLat = Math.min(minLat, rig.lat);
    }
    expect(minLat).toBeLessThan(-0.02); // a gentle overshoot…
    expect(minLat).toBeGreaterThan(-0.2); // …not a wobble
    expect(Math.abs(rig.lat)).toBeLessThan(0.01);
  });

  it("dives under braking and lifts on throttle", () => {
    const brake = chaseRigOffsets(run(0, -5, 1.5));
    expect(brake.back).toBeLessThan(0);
    expect(brake.lift).toBeLessThan(0);
    expect(brake.lookLift).toBeLessThan(0);
    const accel = chaseRigOffsets(run(0, 1.2, 1.5));
    expect(accel.back).toBeGreaterThan(0);
    expect(accel.lookLift).toBeGreaterThan(0);
  });

  it("behaves the same at 30 and 144 fps and survives a long frame", () => {
    const a = run(3, -2, 1, createChaseRig(), 1 / 30);
    const b = run(3, -2, 1, createChaseRig(), 1 / 144);
    expect(a.lat).toBeCloseTo(b.lat, 1);
    const big = createChaseRig();
    stepChaseRig(big, 99, -99, 5);
    expect(Number.isFinite(big.lat) && Math.abs(big.lat) <= 1.2).toBe(true);
  });

  it("keeps the onboard head lean small", () => {
    const o = onboardRigOffsets(run(5.5, -5, 2));
    expect(Math.abs(o.side)).toBeLessThan(0.1);
    expect(o.side).toBeLessThan(0);
  });
});
