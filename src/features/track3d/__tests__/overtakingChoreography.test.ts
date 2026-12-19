import { describe, expect, it } from 'vitest';
import { CIRCUITS } from '../../../domain/circuits/circuits';
import { createInitialRaceState, stepRaceSimulation } from '../../../domain/race/raceSimulator';
import { SeededRNG } from '../../../domain/rng';
import type { PassStyle } from '../../../domain/types';
import { buildHighResTrackSamples, sampleHighResPose } from '../geometry/trackSamples';
import {
  CAR_WIDTH_M,
  CarLayout,
  sampleUpcomingCorner,
  type LayoutCar,
} from '../geometry/carLayout';

function setupCircuit(circuitId = 'silverstone') {
  const circuit = CIRCUITS.find((c) => c.id === circuitId)!;
  const samples = buildHighResTrackSamples(circuit);
  const n = samples.length;
  const trackLength =
    samples[n - 1].arcDist + Math.hypot(samples[0].x - samples[n - 1].x, samples[0].z - samples[n - 1].z);
  return { circuit, samples, trackLength };
}

function findCornerApproachProg(
  samples: ReturnType<typeof buildHighResTrackSamples>,
  trackLength: number,
  wantInsideSide: -1 | 1
): number {
  for (let i = 0; i < 400; i++) {
    const p = i / 400;
    const pose = sampleHighResPose(samples, p);
    const info = sampleUpcomingCorner(samples, trackLength, p);
    if (
      Math.abs(pose.signedCurvature) < 0.005 &&
      info.insideSide === wantInsideSide &&
      info.cornerStrength > 0.35
    ) {
      return p;
    }
  }
  throw new Error(`No corner approach found for insideSide=${wantInsideSide}`);
}

function makeCar(overrides: Partial<LayoutCar> & { driverId: string }): LayoutCar {
  return {
    lapProgress: 0.2,
    totalProgress: 2.2,
    gridPosition: 1,
    inPitLane: false,
    dnf: false,
    incident: undefined,
    passTargetId: undefined,
    passStyle: undefined,
    defendingAgainstId: undefined,
    peekTargetId: undefined,
    speedKmh: 280,
    ...overrides,
  };
}

describe('organic F1 overtaking choreography', () => {
  it('detects upcoming corner inside direction via track lookahead', () => {
    const { samples, trackLength } = setupCircuit('silverstone');
    const rightCornerProg = findCornerApproachProg(samples, trackLength, 1);
    const leftCornerProg = findCornerApproachProg(samples, trackLength, -1);

    expect(sampleUpcomingCorner(samples, trackLength, rightCornerProg).insideSide).toBe(1);
    expect(sampleUpcomingCorner(samples, trackLength, leftCornerProg).insideSide).toBe(-1);
  });

  it('shifts defender toward the inside apex on one-move defence', () => {
    const { circuit, samples, trackLength } = setupCircuit('silverstone');
    const prog = findCornerApproachProg(samples, trackLength, 1);
    const attProg = (prog - 14 / trackLength + 1) % 1;

    const baseLayout = new CarLayout({
      samples,
      trackLength,
      isStreet: false,
      circuitLengthKm: circuit.lengthKm,
      driverLineBias: new Map(),
    });
    const defLayout = new CarLayout({
      samples,
      trackLength,
      isStreet: false,
      circuitLengthKm: circuit.lengthKm,
      driverLineBias: new Map(),
    });

    const normalCars = [
      makeCar({ driverId: 'def', lapProgress: prog, totalProgress: 2 + prog }),
      makeCar({ driverId: 'att', lapProgress: attProg, totalProgress: 2 + attProg }),
    ];
    const defendingCars = [
      makeCar({
        driverId: 'def',
        lapProgress: prog,
        totalProgress: 2 + prog,
        defendingAgainstId: 'att',
      }),
      makeCar({ driverId: 'att', lapProgress: attProg, totalProgress: 2 + attProg }),
    ];

    let normalLane = 0;
    let defendLane = 0;
    for (let f = 0; f < 45; f++) {
      normalLane = baseLayout.step(normalCars, [prog, attProg], 1 / 60, 1).lanes[0];
      defendLane = defLayout.step(defendingCars, [prog, attProg], 1 / 60, 1).lanes[0];
    }

    // Upcoming right-hand corner (+1 inside): defender must move clearly more positive than baseline
    expect(defendLane).toBeGreaterThan(normalLane + 0.35);
  });

  it('places DIVEBOMB on the inside and OUTSIDE on the outside of an upcoming corner', () => {
    const { circuit, samples, trackLength } = setupCircuit('silverstone');
    const prog = findCornerApproachProg(samples, trackLength, 1);
    const attProg = (prog - 6 / trackLength + 1) % 1;

    const runStyle = (style: PassStyle, defenderCoversInside: boolean) => {
      const layout = new CarLayout({
        samples,
        trackLength,
        isStreet: false,
        circuitLengthKm: circuit.lengthKm,
        driverLineBias: new Map(),
      });
      const defCar = makeCar({
        driverId: 'def',
        lapProgress: prog,
        totalProgress: 2 + prog,
        defendingAgainstId: defenderCoversInside ? 'att' : undefined,
      });
      const attCar = makeCar({
        driverId: 'att',
        lapProgress: attProg,
        totalProgress: 2 + attProg,
        passTargetId: defenderCoversInside ? undefined : 'def',
        passStyle: style,
      });
      // When defender covers the inside, let them move inside first before attacker commits outside
      if (defenderCoversInside) {
        for (let f = 0; f < 35; f++) {
          layout.step([defCar, attCar], [prog, attProg], 1 / 60, 1);
        }
        attCar.passTargetId = 'def';
      }
      let res = layout.step([defCar, attCar], [prog, attProg], 1 / 60, 1);
      for (let f = 0; f < 60; f++) {
        res = layout.step([defCar, attCar], [prog, attProg], 1 / 60, 1);
      }
      return { defLane: res.lanes[0], attLane: res.lanes[1] };
    };

    const dive = runStyle('DIVEBOMB', false);
    const outside = runStyle('OUTSIDE', true);

    // Inside of a right-hand corner is +1, outside is -1
    expect(dive.attLane).toBeGreaterThan(dive.defLane + CAR_WIDTH_M * 0.5);
    expect(outside.attLane).toBeLessThan(outside.defLane - CAR_WIDTH_M * 0.5);
  });

  it('shows a smooth slipstream peek when blocked and tucks back in once cleared', () => {
    const { circuit, samples, trackLength } = setupCircuit('monza');
    const prog = 0.06;
    const attProg = (prog - 12 / trackLength + 1) % 1;

    const layout = new CarLayout({
      samples,
      trackLength,
      isStreet: false,
      circuitLengthKm: circuit.lengthKm,
      driverLineBias: new Map(),
    });

    // Warm up on racing line
    const calmCars = [
      makeCar({ driverId: 'def', lapProgress: prog, totalProgress: 2 + prog }),
      makeCar({ driverId: 'att', lapProgress: attProg, totalProgress: 2 + attProg }),
    ];
    let baselineLane = 0;
    for (let f = 0; f < 40; f++) {
      baselineLane = layout.step(calmCars, [prog, attProg], 1 / 60, 1).lanes[1];
    }

    // Activate peek
    const peekCars = [
      calmCars[0],
      makeCar({
        driverId: 'att',
        lapProgress: attProg,
        totalProgress: 2 + attProg,
        peekTargetId: 'def',
      }),
    ];
    let peakDelta = 0;
    for (let f = 0; f < 50; f++) {
      const lane = layout.step(peekCars, [prog, attProg], 1 / 60, 1).lanes[1];
      peakDelta = Math.max(peakDelta, Math.abs(lane - baselineLane));
    }
    expect(peakDelta).toBeGreaterThan(0.5);

    // Clear peek and verify car tucks back toward the racing line
    let settledLane = 0;
    for (let f = 0; f < 80; f++) {
      settledLane = layout.step(calmCars, [prog, attProg], 1 / 60, 1).lanes[1];
    }
    expect(Math.abs(settledLane - baselineLane)).toBeLessThan(0.25);
  });

  it('produces varied pass styles, active defence, and peeks during a simulated race', () => {
    const state = createInitialRaceState({
      circuitId: 'silverstone',
      playerTeamId: 'redbull',
      seed: 2026,
      forceWeather: 'DRY',
    });
    state.status = 'RACING';
    const rng = new SeededRNG(2026);

    const seenStyles = new Set<PassStyle>();
    let sawDefence = false;
    let sawPeek = false;

    for (let i = 0; i < 1600; i++) {
      stepRaceSimulation(state, 0.2, rng);
      for (const car of state.cars) {
        if (car.passStyle) seenStyles.add(car.passStyle);
        if (car.defendingAgainstId) sawDefence = true;
        if (car.peekTargetId) sawPeek = true;
      }
    }

    expect(seenStyles.size).toBeGreaterThanOrEqual(2);
    expect(sawDefence).toBe(true);
    expect(sawPeek).toBe(true);
  });
});
