import { describe, expect, it } from 'vitest';
import { CIRCUITS } from '../../../domain/circuits/circuits';
import { createInitialRaceState, stepRaceSimulation } from '../../../domain/race/raceSimulator';
import { SeededRNG } from '../../../domain/rng';
import { TICK_MS, toRaceFrame } from '../../../sim/protocol';
import { FrameInterpolator } from '../../../sim/frameInterpolator';
import { getCircuitVisualTheme } from '../themes/circuitThemes';
import { buildHighResTrackSamples, sampleHighResPose } from '../geometry/trackSamples';
import { CAR_LENGTH_M, CAR_WIDTH_M, CarLayout } from '../geometry/carLayout';

interface Box { x: number; z: number; h: number }

/** Penetration depth of two car footprints (separating-axis test on oriented rectangles). */
function overlapDepth(a: Box, b: Box): number {
  const hl = CAR_LENGTH_M / 2, hw = CAR_WIDTH_M / 2;
  const axes = [a.h, a.h + Math.PI / 2, b.h, b.h + Math.PI / 2];
  let min = Infinity;
  for (const ang of axes) {
    const ax = Math.sin(ang), az = Math.cos(ang);
    const proj = (c: Box) => {
      const f = Math.abs(Math.cos(c.h - ang)) * hl + Math.abs(Math.sin(c.h - ang)) * hw;
      const m = c.x * ax + c.z * az;
      return [m - f, m + f];
    };
    const [a0, a1] = proj(a), [b0, b1] = proj(b);
    const o = Math.min(a1, b1) - Math.max(a0, b0);
    if (o <= 0) return 0;
    min = Math.min(min, o);
  }
  return min;
}

function runRace(circuitId: string, speed: number, seconds: number, seed: number) {
  const circuit = CIRCUITS.find((c) => c.id === circuitId)!;
  const samples = buildHighResTrackSamples(circuit);
  const n = samples.length;
  const trackLength = samples[n - 1].arcDist + Math.hypot(samples[0].x - samples[n - 1].x, samples[0].z - samples[n - 1].z);
  const bias = new Map<string, number>();
  const state = createInitialRaceState({ circuitId, playerTeamId: 'redbull', seed, forceWeather: 'DRY' });
  state.status = 'RACING';
  state.cars.forEach((c, i) => bias.set(c.driverId, ((i * 37) % 11) / 10 * 0.5 - 0.25));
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
  let frames = 0, overlapFrames = 0, deepFrames = 0, maxDepth = 0, maxHold = 0, holdSum = 0, holdN = 0, bigHold = 0;
  const raw: number[] = [];
  for (let now = 0; now < seconds * 1000; now += renderDtMs) {
    while (now >= nextTick) {
      const total = (TICK_MS / 1000) * speed;
      const sub = speed >= 4 ? 2 : 1;
      for (let k = 0; k < sub; k++) stepRaceSimulation(state, total / sub, rng);
      frame = toRaceFrame(state);
      interp.push(frame, nextTick);
      nextTick += TICK_MS;
    }
    interp.advance(now);
    const cars = frame.cars;
    raw.length = cars.length;
    for (let i = 0; i < cars.length; i++) raw[i] = interp.lapProgressOf(cars[i].driverId) ?? cars[i].lapProgress;
    const res = layout.step(cars, raw, renderDtMs / 1000, speed);
    const L = trackLength;
    const boxes: (Box | null)[] = cars.map((c, i) => {
      if (c.inPitLane || c.dnf || c.incident) return null;
      let p = res.rawProgs[i] - res.holds[i] / L;
      if (p < 0) p += 1;
      const pose = sampleHighResPose(samples, p);
      const lane = res.lanes[i];
      return { x: pose.x + pose.rx * lane, z: pose.z + pose.rz * lane, h: pose.heading + res.steerYaws[i] };
    });
    if (frame.elapsedTime < 6) continue;
    frames++;
    let any = false;
    let deep = false;
    for (let i = 0; i < boxes.length; i++) {
      const a = boxes[i];
      if (!a) continue;
      holdSum += res.holds[i]; holdN++;
      maxHold = Math.max(maxHold, res.holds[i]);
      if (res.holds[i] > 8) bigHold++;
      for (let j = i + 1; j < boxes.length; j++) {
        const b = boxes[j];
        if (!b) continue;
        if (Math.abs(a.x - b.x) > 8 || Math.abs(a.z - b.z) > 8) continue;
        const d = overlapDepth(a, b);
        if (d > 0.05) {
          any = true;
          if (d > 0.3) deep = true;
          maxDepth = Math.max(maxDepth, d);
        }
      }
    }
    if (any) overlapFrames++;
    if (deep) deepFrames++;
  }
  return {
    overlapShare: overlapFrames / Math.max(1, frames),
    deepShare: deepFrames / Math.max(1, frames),
    maxDepth,
    maxHold,
    meanHold: holdSum / Math.max(1, holdN),
    bigHoldShare: bigHold / Math.max(1, holdN),
  };
}

describe.runIf(Boolean(import.meta.env.VITE_LAYOUT_SWEEP))('car layout sweep', () => {
  for (const id of ['mexico', 'silverstone', 'monza', 'spa', 'interlagos', 'monaco']) {
    for (const seed of [7, 101, 4242]) {
      for (const speed of [1, 4]) {
        it(`${id} seed ${seed} ${speed}x`, () => {
          const r = runRace(id, speed, 90, seed);
          console.info(`SWEEP ${id} ${seed} ${speed} ${(r.overlapShare * 100).toFixed(1)}% deep ${(r.deepShare * 100).toFixed(1)}% maxHold ${r.maxHold.toFixed(1)} mean ${r.meanHold.toFixed(2)} >8m ${(r.bigHoldShare * 100).toFixed(1)}%`);
        });
      }
    }
  }
});

describe('car layout keeps cars apart', () => {
  for (const [id, speed] of [['mexico', 1], ['mexico', 4], ['monaco', 1], ['monza', 4]] as const) {
    it(`${id} at ${speed}x`, () => {
      const r = runRace(id, speed, 60, 101);
      // Before this harness existed 20–40 % of frames had two cars drawn inside each other.
      expect(r.overlapShare).toBeLessThan(0.1);
      expect(r.meanHold).toBeLessThan(3);
    });
  }
});
