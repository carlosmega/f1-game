import { describe, expect, it } from 'vitest';
import { createRide, kerbContact, RIDE, type RideOffsets, stepRide } from '../geometry/rideDynamics';

const ride = (kmh: number, kerb: number, sec = 4, dt = 1 / 60) => {
  const s = createRide(3);
  const trace: RideOffsets[] = [];
  for (let t = 0; t < sec; t += dt) trace.push({ ...stepRide(s, kmh, kerb, dt, { heave: 0, pitch: 0, roll: 0 }) });
  return trace.slice(Math.floor(trace.length / 3));
};
const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;

describe('rideDynamics', () => {
  it('sits still when stopped', () => {
    for (const o of ride(0, 0)) {
      expect(Math.abs(o.heave)).toBeLessThan(1e-4);
      expect(Math.abs(o.pitch)).toBeLessThan(1e-4);
      expect(Math.abs(o.roll)).toBe(0);
    }
  });

  it('is pressed lower the faster it goes', () => {
    const slow = mean(ride(90, 0, 12).map((o) => o.heave));
    const fast = mean(ride(320, 0, 12).map((o) => o.heave));
    expect(fast).toBeLessThan(slow - 0.008);
  });

  it('bobs by millimetres on the straight, without jumping between frames or trembling', () => {
    const t = ride(320, 0);
    const h = t.map((o) => o.heave);
    const span = Math.max(...h) - Math.min(...h);
    expect(span).toBeGreaterThan(0.002);
    expect(span).toBeLessThan(0.025);
    let turns = 0;
    for (let i = 2; i < h.length; i++) {
      expect(Math.abs(h[i] - h[i - 1])).toBeLessThan(0.003);
      if ((h[i] - h[i - 1]) * (h[i - 1] - h[i - 2]) < 0) turns++;
    }
    // Swings per second, two turns each: slow enough for the eye to follow.
    expect(turns / 2 / (h.length / 60)).toBeLessThan(8);
  });

  it('shakes on a kerb and lifts the side that is on it, within a couple of centimetres', () => {
    const calm = ride(200, 0).map((o) => o.heave);
    const kerb = ride(200, 1);
    const h = kerb.map((o) => o.heave);
    expect(Math.max(...h) - Math.min(...h)).toBeGreaterThan(Math.max(...calm) - Math.min(...calm));
    expect(Math.max(...h.map(Math.abs))).toBeLessThan(0.035);
    expect(mean(kerb.map((o) => o.roll))).toBeGreaterThan(RIDE.kerbLift * 0.7);
    expect(mean(ride(200, -1).map((o) => o.roll))).toBeLessThan(-RIDE.kerbLift * 0.7);
  });

  it('feels a kerb only where there is one and a tyre reaches it', () => {
    expect(kerbContact(0, 5, 0.65, 1, 1)).toBe(0);
    expect(kerbContact(4.7, 5, 0.65, 1, 0)).toBe(0);
    expect(kerbContact(4.7, 5, 0.65, 0, 1)).toBe(1);
    expect(kerbContact(-4.7, 5, 0.65, 1, 0)).toBe(-1);
  });

  it('stays bounded at any frame time', () => {
    for (const dt of [1 / 240, 1 / 30, 0.1]) {
      for (const o of ride(350, 1, 5, dt)) expect(Math.abs(o.heave)).toBeLessThan(0.04);
    }
  });
});
