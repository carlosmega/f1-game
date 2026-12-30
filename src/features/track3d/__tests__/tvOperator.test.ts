import { describe, expect, it } from 'vitest';
import {
  createHeli,
  createPan,
  heliFrame,
  heliShot,
  hotAir,
  lensBlur,
  settlePan,
  stepHeli,
  stepPan,
} from '../geometry/tvOperator';

const DT = 1 / 60;

describe('tv operator', () => {
  it('keeps a steady pan centred', () => {
    const s = createPan();
    settlePan(s, 0.4);
    for (let i = 0; i < 120; i++) expect(Math.abs(stepPan(s, 0.4, 0.1, DT))).toBeLessThan(1e-9);
  });

  it('falls behind when the car whips past and then catches it', () => {
    const s = createPan();
    settlePan(s, 0.1);
    const slip = Array.from({ length: 240 }, () => stepPan(s, 0.5, 0.1, DT));
    expect(Math.max(...slip)).toBeGreaterThan(0.01);
    expect(Math.abs(slip[239])).toBeLessThan(0.001);
  });

  it('never loses the car', () => {
    const s = createPan();
    for (let i = 0; i < 200; i++) expect(Math.abs(stepPan(s, i % 40 < 20 ? 9 : -9, 0.05, DT))).toBeLessThanOrEqual(0.05);
    stepPan(s, Number.NaN, 0.05, DT);
    expect(Number.isFinite(s.slip)).toBe(true);
  });
});

describe('helicopter', () => {
  const lap = (sec: number, turn: (t: number) => number, speed = 48) => {
    const heli = createHeli();
    const car = { x: 0, y: 0, z: 0, heading: 0, vx: 0, vz: speed };
    const out: { off: number; step: number }[] = [];
    let px = 0;
    let pz = 0;
    for (let t = 0; t < sec; t += DT) {
      car.heading += turn(t) * DT;
      car.vx = Math.sin(car.heading) * speed;
      car.vz = Math.cos(car.heading) * speed;
      car.x += car.vx * DT;
      car.z += car.vz * DT;
      const shot = heliShot(t, false, 0);
      stepHeli(heli, car, shot, DT);
      out.push({
        off: Math.hypot(heli.x - car.x, heli.z - car.z),
        step: t === 0 ? 0 : Math.hypot(heli.x - px, heli.z - pz) / DT,
      });
      px = heli.x;
      pz = heli.z;
    }
    return out;
  };

  it('stays with the car through hairpins, well clear of it', () => {
    for (const { off } of lap(20, (t) => (t % 6 > 4.5 ? 2.1 : 0))) {
      expect(off).toBeGreaterThan(12);
      expect(off).toBeLessThan(75);
    }
  });

  it('flies smoothly: no jumps in its speed', () => {
    const run = lap(20, (t) => Math.sin(t) * 0.6).slice(2);
    for (let i = 1; i < run.length; i++) expect(Math.abs(run[i].step - run[i - 1].step)).toBeLessThan(3);
  });

  it('holds station on a straight and lets the car close up under braking', () => {
    const heli = createHeli();
    const car = { x: 0, y: 0, z: 0, heading: 0, vx: 0, vz: 50 };
    const shot = heliShot(0, false, 0);
    const behind: number[] = [];
    for (let i = 0; i < 480; i++) {
      if (i >= 300) car.vz = Math.max(14, car.vz - 24 * DT);
      car.z += car.vz * DT;
      stepHeli(heli, car, shot, DT);
      behind.push(car.z - heli.z);
    }
    expect(Math.abs(behind[299] - behind[60])).toBeLessThan(0.5);
    expect(behind[299] - Math.min(...behind.slice(300))).toBeGreaterThan(3);
  });

  it('starts in place and jumps when another car is selected', () => {
    const heli = createHeli();
    const shot = heliShot(0, false, 0);
    stepHeli(heli, { x: 0, y: 0, z: 0, heading: 0, vx: 0, vz: 0 }, shot, DT);
    expect(Math.hypot(heli.x, heli.z)).toBeCloseTo(shot.radius, 5);
    stepHeli(heli, { x: 900, y: 0, z: 0, heading: 0, vx: 0, vz: 0 }, shot, DT);
    expect(Math.hypot(heli.x - 900, heli.z)).toBeCloseTo(shot.radius, 5);
  });

  it('frames the car wide enough on an upright phone', () => {
    expect(heliFrame(0.5, 0, 0) * 0.5).toBeGreaterThanOrEqual(10);
    expect(heliFrame(1.78, 1, 10)).toBeGreaterThan(heliFrame(1.78, 0, 0));
  });
});

describe('lens', () => {
  it('blurs the background more the tighter the shot, up to a limit', () => {
    expect(lensBlur(7)).toBeGreaterThanOrEqual(lensBlur(15));
    expect(lensBlur(1)).toBeLessThanOrEqual(0.0075);
    expect(lensBlur(0)).toBe(0);
  });

  it('has hot air on a dry day only', () => {
    expect(hotAir(42, 0, false)).toBe(1);
    expect(hotAir(42, 0, true)).toBe(0);
    expect(hotAir(42, 0.4, false)).toBe(0);
    expect(hotAir(10, 0, false)).toBe(0);
  });
});
