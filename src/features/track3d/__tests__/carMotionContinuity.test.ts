import { describe, expect, it } from 'vitest';
import { CIRCUITS } from '../../../domain/circuits/circuits';
import { createInitialRaceState, stepRaceSimulation } from '../../../domain/race/raceSimulator';
import { SeededRNG } from '../../../domain/rng';
import { TICK_MS, toRaceFrame } from '../../../sim/protocol';
import { FrameInterpolator } from '../../../sim/frameInterpolator';
import { getCircuitVisualTheme } from '../themes/circuitThemes';
import { buildHighResTrackSamples, sampleHighResPose } from '../geometry/trackSamples';
import { CAR_LENGTH_M, CAR_WIDTH_M, CarLayout } from '../geometry/carLayout';

interface Box {
  x: number;
  z: number;
  h: number;
}

/** Penetration depth of two oriented car footprints (separating-axis test). */
function overlapDepth(a: Box, b: Box): number {
  const hl = CAR_LENGTH_M / 2;
  const hw = CAR_WIDTH_M / 2;
  const axes = [a.h, a.h + Math.PI / 2, b.h, b.h + Math.PI / 2];
  let min = Infinity;
  for (const ang of axes) {
    const ax = Math.sin(ang);
    const az = Math.cos(ang);
    const proj = (c: Box) => {
      const f = Math.abs(Math.cos(c.h - ang)) * hl + Math.abs(Math.sin(c.h - ang)) * hw;
      const m = c.x * ax + c.z * az;
      return [m - f, m + f];
    };
    const [a0, a1] = proj(a);
    const [b0, b1] = proj(b);
    const o = Math.min(a1, b1) - Math.max(a0, b0);
    if (o <= 0) return 0;
    min = Math.min(min, o);
  }
  return min;
}

function measureContinuity(circuitId: string, seconds = 90, seed = 2026) {
  const circuit = CIRCUITS.find((c) => c.id === circuitId)!;
  const samples = buildHighResTrackSamples(circuit);
  const n = samples.length;
  const trackLength =
    samples[n - 1].arcDist + Math.hypot(samples[0].x - samples[n - 1].x, samples[0].z - samples[n - 1].z);
  const worldScaleRatio = trackLength / Math.max(100, circuit.lengthKm * 1000);
  const bias = new Map<string, number>();
  const state = createInitialRaceState({ circuitId, playerTeamId: 'redbull', seed, forceWeather: 'DRY' });
  state.status = 'RACING';
  state.cars.forEach((c, i) => bias.set(c.driverId, (((i * 37) % 11) / 10) * 0.5 - 0.25));

  const layout = new CarLayout({
    samples,
    trackLength,
    isStreet: Boolean(getCircuitVisualTheme(circuit.id).isStreetCircuit),
    circuitLengthKm: circuit.lengthKm,
    driverLineBias: bias,
  });

  const rng = new SeededRNG(seed ^ 0x9e3779b9);
  const interp = new FrameInterpolator();
  let frame = toRaceFrame(state);
  interp.push(frame, 0);

  const renderDtMs = 1000 / 60;
  let nextTick = TICK_MS;
  const prevDrawn = new Map<string, number>();
  const raw: number[] = [];

  let backwardsCount = 0;
  let surgeCount = 0;
  let maxHold = 0;
  let frames = 0;
  let overlapFrames = 0;
  let deepOverlapFrames = 0;

  for (let now = 0; now < seconds * 1000; now += renderDtMs) {
    while (now >= nextTick) {
      stepRaceSimulation(state, TICK_MS / 1000, rng);
      frame = toRaceFrame(state);
      interp.push(frame, nextTick);
      nextTick += TICK_MS;
    }
    interp.advance(now);

    const cars = frame.cars;
    raw.length = cars.length;
    for (let i = 0; i < cars.length; i++) {
      raw[i] = interp.lapProgressOf(cars[i].driverId) ?? cars[i].lapProgress;
    }

    const res = layout.step(cars, raw, renderDtMs / 1000, 1);
    const activeBoxes: (Box | null)[] = new Array(cars.length).fill(null);

    for (let i = 0; i < cars.length; i++) {
      const c = cars[i];
      const spinningOrCrashed =
        c.incident?.kind === 'SPIN' || c.incident?.kind === 'CRASH';
      if (c.dnf || c.inPitLane || spinningOrCrashed) {
        prevDrawn.delete(c.driverId);
        continue;
      }

      let p = res.rawProgs[i] - res.holds[i] / trackLength;
      if (p < 0) p += 1;
      const s = p * trackLength;
      const prev = prevDrawn.get(c.driverId);
      prevDrawn.set(c.driverId, s);

      if (frame.elapsedTime < 6) continue;
      maxHold = Math.max(maxHold, res.holds[i]);

      if (prev !== undefined) {
        let ds = s - prev;
        if (ds < -trackLength / 2) ds += trackLength;
        if (ds > trackLength / 2) ds -= trackLength;
        const expectedM = (c.speedKmh / 3.6) * worldScaleRatio * (renderDtMs / 1000);
        if (ds < -0.05) backwardsCount++;
        if (ds > Math.max(1.2, expectedM * 2.2)) surgeCount++;
      }

      const pose = sampleHighResPose(samples, p);
      const lane = res.lanes[i];
      activeBoxes[i] = {
        x: pose.x + pose.rx * lane,
        z: pose.z + pose.rz * lane,
        h: pose.heading + res.steerYaws[i],
      };
    }

    if (frame.elapsedTime < 6) continue;
    frames++;
    let hasOverlap = false;
    let hasDeep = false;
    for (let i = 0; i < activeBoxes.length; i++) {
      const a = activeBoxes[i];
      if (!a) continue;
      for (let j = i + 1; j < activeBoxes.length; j++) {
        const b = activeBoxes[j];
        if (!b) continue;
        if (Math.abs(a.x - b.x) > 8 || Math.abs(a.z - b.z) > 8) continue;
        const d = overlapDepth(a, b);
        if (d > 0.05) {
          hasOverlap = true;
          if (d > 0.35) hasDeep = true;
        }
      }
    }
    if (hasOverlap) overlapFrames++;
    if (hasDeep) deepOverlapFrames++;
  }

  return {
    backwardsCount,
    surgeCount,
    maxHold,
    overlapShare: overlapFrames / Math.max(1, frames),
    deepOverlapFrames,
  };
}

describe('60 FPS car motion continuity & anti-overlap', () => {
  for (const circuitId of ['mexico', 'monza', 'silverstone', 'monaco'] as const) {
    it(`${circuitId} has zero backwards jumps, zero teleport surges, and clean wheel-to-wheel spacing`, () => {
      const r = measureContinuity(circuitId, 90, 2026);
      expect(r.backwardsCount).toBe(0);
      expect(r.surgeCount).toBe(0);
      expect(r.maxHold).toBeLessThan(18);
      expect(r.overlapShare).toBeLessThan(0.02);
      expect(r.deepOverlapFrames).toBe(0);
    });
  }

  it('transitions smoothly between corners and straights with no single-tick speed spikes', () => {
    const state = createInitialRaceState({
      circuitId: 'monza',
      playerTeamId: 'redbull',
      seed: 2026,
      forceWeather: 'DRY',
    });
    state.status = 'RACING';
    const rng = new SeededRNG(2026);
    const prevSpeed = new Map<string, number>();
    let maxTickDeltaKmh = 0;

    for (let i = 0; i < 1800; i++) {
      stepRaceSimulation(state, 0.05, rng);
      if (state.elapsedTime < 10) continue;
      for (const car of state.cars) {
        if (car.dnf || car.inPitLane || car.incident) {
          prevSpeed.delete(car.driverId);
          continue;
        }
        const prev = prevSpeed.get(car.driverId);
        if (prev !== undefined) {
          maxTickDeltaKmh = Math.max(maxTickDeltaKmh, Math.abs(car.speedKmh - prev));
        }
        prevSpeed.set(car.driverId, car.speedKmh);
      }
    }

    expect(maxTickDeltaKmh).toBeLessThanOrEqual(22);
  });
});
