import { describe, expect, it } from 'vitest';
import { FrameInterpolator } from '../frameInterpolator';
import { TICK_MS, type RaceFrame } from '../protocol';

function frame(elapsedTime: number, totalProgress: number): RaceFrame {
  return { elapsedTime, cars: [{ driverId: 'a', totalProgress }] } as unknown as RaceFrame;
}

/** Deterministic pseudo-random in [0,1). */
function lcg(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

/**
 * Plays a car through the interpolator: the sim ticks at 20 Hz (arrivals jittered like a real
 * worker → main-thread hop), the display renders at `fps`. Returns per-display-frame advances
 * (in laps) once the clock has settled.
 */
function simulate(opts: { fps: number; simSpeed: number; lapsPerSimSec: (t: number) => number }) {
  const interp = new FrameInterpolator();
  const rand = lcg(7);
  const arrivals: Array<{ at: number; t: number; p: number }> = [];
  let simT = 0;
  let prog = 0;
  for (let k = 0; k < 400; k++) {
    simT += (TICK_MS / 1000) * opts.simSpeed;
    prog += opts.lapsPerSimSec(simT) * (TICK_MS / 1000) * opts.simSpeed;
    arrivals.push({ at: (k + 1) * TICK_MS + rand() * 12, t: simT, p: prog });
  }

  const steps: number[] = [];
  let next = 0;
  let prev: number | undefined;
  const frameMs = 1000 / opts.fps;
  for (let now = 0; now < 400 * TICK_MS; now += frameMs) {
    while (next < arrivals.length && arrivals[next].at <= now) {
      interp.push(frame(arrivals[next].t, arrivals[next].p), arrivals[next].at);
      next++;
    }
    interp.advance(now);
    const p = interp.totalProgressOf('a');
    if (p !== undefined && prev !== undefined && now > 2000) steps.push(p - prev);
    prev = p;
  }
  return steps;
}

describe('FrameInterpolator', () => {
  it.each([
    [60, 1],
    [120, 1],
    [30, 1],
    [60, 4],
    [60, 16],
  ])('gives uniform per-frame motion at %i fps, sim speed x%i', (fps, simSpeed) => {
    const lapsPerSimSec = 0.012;
    const steps = simulate({ fps, simSpeed, lapsPerSimSec: () => lapsPerSimSec });
    const ideal = (lapsPerSimSec * simSpeed) / fps;
    expect(steps.length).toBeGreaterThan(100);
    for (const s of steps) {
      expect(s).toBeGreaterThan(ideal * 0.85);
      expect(s).toBeLessThan(ideal * 1.15);
    }
  });

  it('follows braking and acceleration without overshoot or reversal', () => {
    // Speed swings between 30% and 100% every ~3 s, like a corner sequence.
    const steps = simulate({
      fps: 60,
      simSpeed: 1,
      lapsPerSimSec: (t) => 0.012 * (0.65 + 0.35 * Math.sin(t * 2)),
    });
    for (let i = 1; i < steps.length; i++) {
      expect(steps[i]).toBeGreaterThan(0);
      // consecutive display frames never differ by more than a few percent of cruise speed
      expect(Math.abs(steps[i] - steps[i - 1])).toBeLessThan((0.012 / 60) * 0.12);
    }
  });

  it('stops exactly on the last frame when the sim pauses', () => {
    const interp = new FrameInterpolator();
    for (let k = 1; k <= 20; k++) interp.push(frame(k * 0.05, k * 0.001), k * 50);
    for (let now = 1000; now < 2000; now += 16) interp.advance(now);
    expect(interp.totalProgressOf('a')).toBeCloseTo(0.02, 9);
  });

  it('restarts cleanly on a new race and wraps lap progress', () => {
    const interp = new FrameInterpolator();
    interp.push(frame(500, 12.4), 0);
    interp.push(frame(0, -0.05), 50);
    interp.advance(60);
    expect(interp.totalProgressOf('a')).toBeCloseTo(-0.05, 9);
    expect(interp.lapProgressOf('a')).toBeCloseTo(0.95, 9);
    expect(interp.lapProgressOf('missing')).toBeUndefined();
  });
});
