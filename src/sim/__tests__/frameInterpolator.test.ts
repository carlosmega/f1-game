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

describe('cubic interpolation between ticks', () => {
  /** Speed the renderer sees (laps per sim second) at 240 samples per tick, across 10 ticks. */
  function velocities(progressAt: (t: number) => number) {
    const tick = TICK_MS / 1000;
    const out: number[] = [];
    let prev: number | undefined;
    const dtMs = TICK_MS / 240;
    // Drive the render clock directly through the buffered window (10 frames: ticks 3..12).
    const probe = new FrameInterpolator();
    for (let k = 0; k <= 12; k++) probe.push(frame(k * tick, progressAt(k * tick)), 0);
    for (let ms = 4 * TICK_MS; ms <= 11 * TICK_MS; ms += dtMs) {
      (probe as unknown as { renderT: number }).renderT = ms / 1000;
      const p = probe.totalProgressOf('a')!;
      if (prev !== undefined) out.push((p - prev) / (dtMs / 1000));
      prev = p;
    }
    return out;
  }

  it('keeps speed continuous across ticks while braking', () => {
    // Braking hard: speed falls linearly, so true speed has no steps at all.
    const v = velocities((t) => 0.02 * t - 0.004 * t * t);
    let maxJump = 0;
    for (let i = 1; i < v.length; i++) maxJump = Math.max(maxJump, Math.abs(v[i] - v[i - 1]));
    // Linear interpolation jumps by 0.008·0.05 = 4e-4 laps/s at every tick boundary.
    expect(maxJump).toBeLessThan(5e-5);
  });

  it('never moves a car backwards, even when it stops dead', () => {
    const v = velocities((t) => Math.min(t, 0.25) * 0.02);
    for (const s of v) expect(s).toBeGreaterThanOrEqual(-1e-12);
  });
});
