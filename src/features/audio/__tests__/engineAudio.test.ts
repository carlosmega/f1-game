import { describe, expect, it } from 'vitest';
import {
  type AudibleCar,
  type AudioListenerPose,
  distanceGain,
  dopplerFactor,
  pickAudibleCars,
  throttleFromAccel,
} from '../engineAudio';
import { F1Gearbox, F1_ENGINE } from '../engineSynth';

const listener: AudioListenerPose = { x: 0, y: 0, z: 0, vx: 0, vz: 0, rightX: 1, rightZ: 0 };

function car(id: string, x: number, focus = false): AudibleCar {
  return { id, x, y: 0, z: 0, vx: 0, vz: 0, speedMs: 60, longAccel: 0, focus };
}

describe('F1Gearbox', () => {
  it('climbs through all 8 gears on a full-throttle run and never passes the limiter', () => {
    const box = new F1Gearbox();
    let upshifts = 0;
    let maxRpm = 0;
    const dt = 1 / 20;
    for (let t = 0, v = 0; v < 95; t += dt) {
      v += 9 * dt;
      if (box.step(v, 1, t, dt).upshift) upshifts++;
      maxRpm = Math.max(maxRpm, box.rpm);
    }
    expect(box.gear).toBe(F1_ENGINE.ratios.length - 1);
    expect(upshifts).toBe(F1_ENGINE.ratios.length - 1);
    expect(maxRpm).toBeLessThanOrEqual(F1_ENGINE.limiterRpm);
    expect(box.rpm).toBeGreaterThan(9000);
  });

  it('starts in the right gear when it first hears a car at speed', () => {
    const box = new F1Gearbox();
    box.step(80, 1, 0, 0.05);
    expect(box.gear).toBeGreaterThanOrEqual(5);
    expect(box.rpm).toBeGreaterThan(9000);
  });

  it('downshifts through a braking zone', () => {
    const box = new F1Gearbox();
    box.step(85, 1, 0, 0.05);
    const top = box.gear;
    const dt = 1 / 20;
    for (let t = 0, v = 85; v > 25; t += dt) {
      v -= 40 * dt;
      box.step(v, 0, t + 1, dt);
    }
    expect(box.gear).toBeLessThan(top - 2);
  });
});

describe('engine audio helpers', () => {
  it('puts the focused car first, then the nearest ones', () => {
    const picked = pickAudibleCars([car('a', 50), car('b', 5), car('c', 300, true), car('d', 20)], listener, 3);
    expect(picked.map((c) => c.id)).toEqual(['c', 'b', 'd']);
  });

  it('gives no pitch shift when the camera travels with the car', () => {
    const c = { x: 10, z: 0, vx: 40, vz: 0 };
    expect(dopplerFactor(c, { x: 0, z: 0, vx: 40, vz: 0 }, 1)).toBeCloseTo(1, 6);
  });

  it('raises pitch as a car approaches and lowers it as it leaves', () => {
    const approaching = dopplerFactor({ x: 50, z: 0, vx: -80, vz: 0 }, listener, 1);
    const leaving = dopplerFactor({ x: 50, z: 0, vx: 80, vz: 0 }, listener, 1);
    expect(approaching).toBeGreaterThan(1.1);
    expect(leaving).toBeLessThan(0.9);
    expect(leaving).toBeGreaterThanOrEqual(0.85);
  });

  it('fades with distance and maps acceleration to throttle', () => {
    expect(distanceGain(0)).toBeCloseTo(1);
    expect(distanceGain(10)).toBeGreaterThan(distanceGain(50));
    expect(distanceGain(200)).toBeLessThan(0.05);
    expect(throttleFromAccel(-30)).toBe(0);
    expect(throttleFromAccel(8)).toBe(1);
  });
});
