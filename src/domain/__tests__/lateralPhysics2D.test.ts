import { describe, expect, it } from 'vitest';
import {
  WORLD_TRACK_SCALE,
  circuitWorldScale,
  getCircuitById,
  worldTrackLengthM,
} from '../circuits/circuits';
import {
  SIM_CAR_WIDTH_M,
  driverLineBias2D,
  findNearestAheadInCorridor,
  stepLateralPhysics2D,
} from '../race/lateralPhysics2D';
import { getSimTrack2D, sampleSimTrack2D } from '../race/simTrack2D';
import { createInitialRaceState } from '../race/raceSimulator';

describe('circuitWorldScale & unified 2D lateral physics', () => {
  it('scales procedural circuits up toward 0.76x while locking Singapore to 7.4 for its GLB scenery', () => {
    const singapore = getCircuitById('singapore');
    expect(circuitWorldScale(singapore)).toBe(WORLD_TRACK_SCALE);

    for (const id of ['mexico', 'silverstone', 'monza', 'spa'] as const) {
      const c = getCircuitById(id);
      const ratio = worldTrackLengthM(c) / (c.lengthKm * 1000);
      expect(circuitWorldScale(c)).toBeGreaterThan(WORLD_TRACK_SCALE);
      expect(ratio).toBeGreaterThan(0.65);
      expect(ratio).toBeLessThanOrEqual(0.8);
    }
  });

  it('ignores cars in clear adjacent lanes during 2D corridor car-following', () => {
    const state = createInitialRaceState({
      circuitId: 'monza',
      playerTeamId: 'redbull',
      seed: 101,
      forceWeather: 'DRY',
    });
    const [lead, chaser] = state.cars;
    lead.lapProgress = 0.25;
    lead.totalProgress = 1.25;
    lead.simLane = -1.5;

    chaser.lapProgress = 0.25 - 10 / worldTrackLengthM(getCircuitById('monza'));
    chaser.totalProgress = 1.25 - 10 / worldTrackLengthM(getCircuitById('monza'));

    // Same lane -> blocked
    chaser.simLane = -1.2;
    const blocked = findNearestAheadInCorridor(
      state.cars.slice(0, 2),
      chaser,
      worldTrackLengthM(getCircuitById('monza')),
      SIM_CAR_WIDTH_M + 0.5
    );
    expect(blocked?.ahead.driverId).toBe(lead.driverId);

    // Adjacent lane -> clear
    chaser.simLane = 1.2;
    const clear = findNearestAheadInCorridor(
      state.cars.slice(0, 2),
      chaser,
      worldTrackLengthM(getCircuitById('monza')),
      SIM_CAR_WIDTH_M + 0.5
    );
    expect(clear).toBeNull();
  });

  it('smoothly steers a fast-closing car around a slower leader inside the simulator without shoving the leader', () => {
    const circuit = getCircuitById('monza');
    const track = getSimTrack2D(circuit);
    const L = worldTrackLengthM(circuit);
    const state = createInitialRaceState({
      circuitId: 'monza',
      playerTeamId: 'redbull',
      seed: 2026,
      forceWeather: 'DRY',
    });
    const cars = state.cars.slice(0, 2);
    const [lead, att] = cars;
    lead.lapProgress = 0.03;
    lead.totalProgress = 2.03;
    lead.simLane = sampleSimTrack2D(track, lead.lapProgress).racingLineLane;
    lead.simLatVel = 0;
    lead.speedKmh = 230;
    lead.longSpeed = 48;

    att.lapProgress = 0.03 - 18 / L;
    att.totalProgress = 2.03 - 18 / L;
    att.simLane = lead.simLane;
    att.simLatVel = 0;
    att.speedKmh = 320;
    att.longSpeed = 67;
    att.passTargetId = lead.driverId;
    att.passStyle = 'STRAIGHT_TOW';

    const soloLead = { ...lead };
    let maxLeadMove = 0;
    let maxStep = 0;
    let prevAttLane = att.simLane;

    for (let f = 0; f < 90; f++) {
      lead.lapProgress = (lead.lapProgress + (lead.longSpeed * (1 / 60)) / L) % 1;
      att.lapProgress = (att.lapProgress + (att.longSpeed * (1 / 60)) / L) % 1;
      lead.totalProgress += (lead.longSpeed * (1 / 60)) / L;
      att.totalProgress += (att.longSpeed * (1 / 60)) / L;
      soloLead.lapProgress = lead.lapProgress;
      soloLead.totalProgress = lead.totalProgress;
      stepLateralPhysics2D(cars, circuit, 1 / 60, f / 60);
      stepLateralPhysics2D([soloLead], circuit, 1 / 60, f / 60);
      maxLeadMove = Math.max(maxLeadMove, Math.abs((lead.simLane ?? 0) - (soloLead.simLane ?? 0)));
      maxStep = Math.max(maxStep, Math.abs((att.simLane ?? 0) - prevAttLane));
      prevAttLane = att.simLane ?? 0;
    }

    expect(Math.abs((att.simLane ?? 0) - (lead.simLane ?? 0))).toBeGreaterThan(SIM_CAR_WIDTH_M + 0.5);
    expect(maxLeadMove).toBeLessThan(0.25);
    expect(maxStep).toBeLessThan(0.12);
  });

  it('tracks racingLineLane + bias with zero spring lag around corners and straights after grid merge', () => {
    for (const id of ['mexico', 'monza'] as const) {
      const circuit = getCircuitById(id);
      const track = getSimTrack2D(circuit);
      const L = worldTrackLengthM(circuit);
      const state = createInitialRaceState({
        circuitId: id,
        playerTeamId: 'redbull',
        seed: 2026,
        forceWeather: 'DRY',
      });
      const car = state.cars[0];
      car.lapProgress = 0.08;
      car.totalProgress = 2.08;
      const startSample = sampleSimTrack2D(track, car.lapProgress);
      const rawBias = driverLineBias2D(car.driverId, 0, 1);
      const startFade = Math.max(0.12, 1 - Math.abs(startSample.signedCurvature * track.scaleRatio) * 32);
      car.simDev = rawBias * startFade;
      car.simLane = startSample.racingLineLane + car.simDev;
      car.simLatVel = 0;
      car.speedKmh = 260;
      car.longSpeed = (260 / 3.6) * track.scaleRatio * 0.76;

      let maxErr = 0;
      const dt = 0.05;
      const lapSteps = Math.ceil(L / (car.longSpeed * dt));
      for (let step = 0; step < lapSteps; step++) {
        car.lapProgress = (car.lapProgress + (car.longSpeed * dt) / L) % 1;
        car.totalProgress += (car.longSpeed * dt) / L;
        stepLateralPhysics2D([car], circuit, dt, step * dt);
        const s = sampleSimTrack2D(track, car.lapProgress);
        const fade = Math.max(0.12, 1 - Math.abs(s.signedCurvature * track.scaleRatio) * 32);
        const target = Math.max(
          -track.maxPassLane + 0.45,
          Math.min(track.maxPassLane - 0.45, s.racingLineLane + rawBias * fade)
        );
        maxErr = Math.max(maxErr, Math.abs((car.simLane ?? 0) - target));
      }
      expect(maxErr).toBeLessThan(0.18);
    }
  });
});
