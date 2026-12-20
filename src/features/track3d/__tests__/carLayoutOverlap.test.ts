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

function runRace(
  circuitId: string,
  speed: number,
  seconds: number,
  seed: number,
  opts: {
    skipInitialSec?: number;
    checkPitLane?: boolean;
    setup?: (state: ReturnType<typeof createInitialRaceState>) => void;
    onTick?: (state: ReturnType<typeof createInitialRaceState>) => void;
  } = {}
) {
  const skipInitialSec = opts.skipInitialSec ?? 6;
  const checkPitLane = opts.checkPitLane ?? false;
  const circuit = CIRCUITS.find((c) => c.id === circuitId)!;
  const samples = buildHighResTrackSamples(circuit);
  const n = samples.length;
  const trackLength = samples[n - 1].arcDist + Math.hypot(samples[0].x - samples[n - 1].x, samples[0].z - samples[n - 1].z);
  const bias = new Map<string, number>();
  const state = createInitialRaceState({ circuitId, playerTeamId: 'redbull', seed, forceWeather: 'DRY' });
  state.status = 'RACING';
  state.cars.forEach((c, i) => bias.set(c.driverId, ((i * 37) % 11) / 10 * 0.5 - 0.25));
  opts.setup?.(state);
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
      opts.onTick?.(state);
      frame = toRaceFrame(state);
      interp.push(frame, nextTick);
      nextTick += TICK_MS;
    }
    interp.advance(now);
    const cars = frame.cars;
    raw.length = cars.length;
    const simLanes: Array<number | undefined> = new Array(cars.length);
    for (let i = 0; i < cars.length; i++) {
      const id = cars[i].driverId;
      raw[i] = interp.lapProgressOf(id) ?? cars[i].lapProgress;
      simLanes[i] = interp.laneOf(id) ?? cars[i].simLane;
    }
    const res = layout.step(cars, raw, renderDtMs / 1000, speed, frame.elapsedTime, simLanes);
    const L = trackLength;
    const boxes: (Box | null)[] = cars.map((c, i) => {
      if (c.dnf || c.incident) return null;
      if (!checkPitLane && c.inPitLane) return null;
      let p = res.rawProgs[i] - res.holds[i] / L;
      if (p < 0) p += 1;
      const pose = sampleHighResPose(samples, p);
      const lane = res.lanes[i];
      return { x: pose.x + pose.rx * lane, z: pose.z + pose.rz * lane, h: pose.heading + res.steerYaws[i] };
    });
    if (frame.elapsedTime < skipInitialSec) continue;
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

  it('keeps cars clear from lights out through Turn 1 (0-60s)', () => {
    const r = runRace('mexico', 1, 60, 101, { skipInitialSec: 0 });
    expect(r.deepShare).toBe(0);
    expect(r.overlapShare).toBeLessThan(0.02);
  });

  it('queues simultaneous multi-car pit stops without overlap', () => {
    const r = runRace('silverstone', 1, 45, 7, {
      skipInitialSec: 0,
      checkPitLane: true,
      setup: (state) => {
        state.lightsOutAt = 0;
        for (let i = 0; i < 4; i++) {
          const car = state.cars[i];
          car.inPitLane = true;
          car.pitTimer = 18;
          car.lapProgress = 0.96 + i * 0.0005;
          car.totalProgress = 1 + car.lapProgress;
          car.speedKmh = 80;
        }
      },
    });
    expect(r.deepShare).toBe(0);
  });

  it('prevents overlaps under Safety Car and Virtual Safety Car', () => {
    const sc = runRace('monza', 1, 45, 101, {
      skipInitialSec: 2,
      setup: (state) => {
        state.lightsOutAt = 0;
        state.flag = 'SC';
        state.scLapsRemaining = 3;
        state.cars.forEach((c, i) => {
          c.lapProgress = 0.25 - i * 0.005;
          c.totalProgress = 2 + c.lapProgress;
          c.speedKmh = 140 + (i % 3) * 35;
        });
      },
      onTick: (state) => {
        state.flag = 'SC';
        state.scLapsRemaining = 3;
      },
    });
    const vsc = runRace('spa', 1, 45, 101, {
      skipInitialSec: 2,
      setup: (state) => {
        state.lightsOutAt = 0;
        state.flag = 'VSC';
        state.scLapsRemaining = 2;
        state.cars.forEach((c, i) => {
          c.lapProgress = 0.35 - i * 0.005;
          c.totalProgress = 2 + c.lapProgress;
          c.speedKmh = 160 + (i % 4) * 40;
        });
      },
      onTick: (state) => {
        state.flag = 'VSC';
        state.scLapsRemaining = 2;
      },
    });
    expect(sc.deepShare).toBe(0);
    expect(vsc.deepShare).toBe(0);
  });

  it('handles lapped traffic overtaking without deep overlaps', () => {
    const r = runRace('interlagos', 1, 45, 42, {
      skipInitialSec: 1,
      setup: (state) => {
        state.lightsOutAt = 0;
        // Put leaders right behind slow lapped backmarkers at the same lapProgress
        state.cars.forEach((c, i) => {
          if (i < 6) {
            c.lapProgress = 0.48 - i * 0.004;
            c.totalProgress = 5 + c.lapProgress;
            c.speedKmh = 290;
          } else if (i >= 14) {
            c.lapProgress = 0.495 - (i - 14) * 0.004;
            c.totalProgress = 4 + c.lapProgress;
            c.speedKmh = 210;
          } else {
            c.lapProgress = 0.1 + i * 0.02;
            c.totalProgress = 4.5 + c.lapProgress;
            c.speedKmh = 250;
          }
        });
      },
    });
    expect(r.deepShare).toBe(0);
  });
});
