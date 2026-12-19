import { describe, expect, it } from 'vitest';
import {
  BODY_SPRING,
  createBodySpring,
  drawnLateralAccel,
  kickBodySpring,
  stepBodySpring,
} from '../geometry/carBodyDynamics';

const run = (sec: number, f: (t: number) => [number, number], dt = 1 / 60) => {
  const s = createBodySpring();
  const trace: number[][] = [];
  for (let t = 0; t < sec; t += dt) {
    const [a, lat] = f(t);
    stepBodySpring(s, a, lat, dt);
    trace.push([s.pitch, s.roll]);
  }
  return { s, trace };
};

describe('carBodyDynamics', () => {
  it('dives under braking and leans with the turn, settling at the target', () => {
    const { s } = run(3, () => [-40, 30]);
    expect(s.pitch).toBeCloseTo(BODY_SPRING.pitchPerAccel * 40, 3);
    expect(s.roll).toBeCloseTo(BODY_SPRING.rollPerLatAccel * 30, 3);
  });

  it('is underdamped: overshoots slightly, then settles without ringing on', () => {
    const { trace } = run(3, () => [0, 30]);
    const target = BODY_SPRING.rollPerLatAccel * 30;
    const peak = Math.max(...trace.map((p) => p[1]));
    expect(peak).toBeGreaterThan(target * 1.02);
    expect(peak).toBeLessThan(target * 1.25);
    const tail = trace.slice(-30).map((p) => Math.abs(p[1] - target));
    expect(Math.max(...tail)).toBeLessThan(target * 0.01);
  });

  it('stays within limits for absurd inputs and any frame time', () => {
    for (const dt of [1 / 240, 1 / 60, 0.05]) {
      const { trace } = run(2, (t) => [Math.sin(t * 40) * 1e4, Number.NaN], dt);
      for (const [p, r] of trace) {
        expect(Math.abs(p)).toBeLessThanOrEqual(BODY_SPRING.maxPitch * 1.6 + 1e-9);
        expect(Number.isFinite(r)).toBe(true);
      }
    }
  });

  it('a kick gives a brief jolt that dies away', () => {
    const s = createBodySpring();
    kickBodySpring(s, 0.4, 1, 1.3);
    let peak = 0;
    for (let i = 0; i < 120; i++) {
      stepBodySpring(s, 0, 0, 1 / 60);
      peak = Math.max(peak, Math.abs(s.roll));
    }
    expect(peak).toBeGreaterThan(0.005);
    expect(Math.abs(s.roll)).toBeLessThan(0.0005);
  });

  it('lateral acceleration from the drawn motion is v² × curvature in real metres', () => {
    // A 100 m radius bend at 50 m/s → 25 m/s², drawn at half scale and 2x time-lapse.
    const worldPerReal = 0.5;
    const drawnSpeed = 50 * worldPerReal * 2;
    const yawRate = drawnSpeed / (100 * worldPerReal);
    expect(drawnLateralAccel(yawRate, drawnSpeed, 50, worldPerReal)).toBeCloseTo(25, 6);
    expect(drawnLateralAccel(1, 0.1, 50, worldPerReal)).toBe(0);
  });
});

describe('rearLightIntensity', () => {
  it('rain light when wet, harvest flash when braking hard, off otherwise', async () => {
    const { rearLightIntensity } = await import('../scene/rearLightFlares');
    const lit = (wetness: number, longAccel: number) =>
      Math.max(
        ...Array.from({ length: 16 }, (_, k) =>
          rearLightIntensity({ wetness, longAccel, timeSec: k / 64, phase: 0 })
        )
      );
    expect(lit(0, 0)).toBe(0);
    expect(lit(0, -5)).toBe(0);
    expect(lit(0, -40)).toBeGreaterThan(0.5);
    expect(lit(60, 0)).toBeGreaterThan(0.5);
  });
});
