import { describe, expect, it } from 'vitest';
import { getCircuitById, getTrackPointAt } from '../circuits/circuits';
import { evaluateCarPhysicsTick } from '../physics/physics';
import { evaluateEngineerAdvice } from '../race/engineerAdvisor';
import { resolvePitStage } from '../race/pitStatus';
import {
  applyDriverCommand,
  createInitialRaceState,
  SPRINT_LAPS,
  stepRaceSimulation,
} from '../race/raceSimulator';
import { SeededRNG } from '../rng';
import { createDefaultRoster, findDriver, findTeam } from '../roster/roster';

describe('Difficulty levels, Sprint format & Pit Wall tactics', () => {
  const roster = createDefaultRoster();

  it('configures 10-lap Sprint format with lighter fuel load and accelerated tyre wear', () => {
    const sprint = createInitialRaceState({
      circuitId: 'mexico',
      playerTeamId: 'redbull',
      seed: 4242,
      forceWeather: 'DRY',
      raceFormat: 'SPRINT',
      difficulty: 'REALISTIC',
    });
    const gp = createInitialRaceState({
      circuitId: 'mexico',
      playerTeamId: 'redbull',
      seed: 4242,
      forceWeather: 'DRY',
      raceFormat: 'GP',
      difficulty: 'REALISTIC',
    });

    expect(sprint.totalLaps).toBe(SPRINT_LAPS);
    expect(sprint.raceFormat).toBe('SPRINT');
    expect(sprint.cars[0].fuelKg).toBeLessThan(35);
    expect(gp.cars[0].fuelKg).toBeGreaterThan(60);

    const circuit = getCircuitById('mexico');
    const point = getTrackPointAt(circuit, 0.25);
    const carS = sprint.cars[0];
    const carG = gp.cars[0];
    const team = findTeam(roster, carS.teamId);
    const driver = findDriver(roster, carS.driverId);

    const sprintTick = evaluateCarPhysicsTick({
      car: carS,
      circuit,
      team,
      driver,
      point,
      trackTemp: 38,
      trackWetness: 0,
      flag: 'GREEN',
      dtSec: 2,
      difficulty: 'REALISTIC',
      raceFormat: 'SPRINT',
      totalLaps: sprint.totalLaps,
    });
    const gpTick = evaluateCarPhysicsTick({
      car: carG,
      circuit,
      team,
      driver,
      point,
      trackTemp: 38,
      trackWetness: 0,
      flag: 'GREEN',
      dtSec: 2,
      difficulty: 'REALISTIC',
      raceFormat: 'GP',
      totalLaps: gp.totalLaps,
    });

    const sprintWear = sprintTick.mechWearDelta + sprintTick.thermalWearDelta;
    const gpWear = gpTick.mechWearDelta + gpTick.thermalWearDelta;
    expect(sprintWear).toBeGreaterThan(gpWear);
  });

  it('scales player & AI pace cleanly across ROOKIE, REALISTIC, and ELITE difficulties', () => {
    const state = createInitialRaceState({
      circuitId: 'monza',
      playerTeamId: 'aston',
      seed: 1001,
      forceWeather: 'DRY',
    });
    const circuit = getCircuitById('monza');
    const point = getTrackPointAt(circuit, 0.4);
    const playerCar = state.cars.find((c) => c.isPlayer)!;
    const aiCar = state.cars.find((c) => !c.isPlayer)!;

    const pBase = {
      car: playerCar,
      circuit,
      team: findTeam(roster, playerCar.teamId),
      driver: findDriver(roster, playerCar.driverId),
      point,
      trackTemp: 36,
      trackWetness: 0,
      flag: 'GREEN' as const,
      dtSec: 1,
    };
    const aiBase = {
      car: aiCar,
      circuit,
      team: findTeam(roster, aiCar.teamId),
      driver: findDriver(roster, aiCar.driverId),
      point,
      trackTemp: 36,
      trackWetness: 0,
      flag: 'GREEN' as const,
      dtSec: 1,
    };

    const pRookie = evaluateCarPhysicsTick({ ...pBase, difficulty: 'ROOKIE' });
    const pReal = evaluateCarPhysicsTick({ ...pBase, difficulty: 'REALISTIC' });
    const aiRookie = evaluateCarPhysicsTick({ ...aiBase, difficulty: 'ROOKIE' });
    const aiReal = evaluateCarPhysicsTick({ ...aiBase, difficulty: 'REALISTIC' });
    const aiElite = evaluateCarPhysicsTick({ ...aiBase, difficulty: 'ELITE' });

    expect(pRookie.effectiveLapTimeSec).toBeLessThan(pReal.effectiveLapTimeSec);
    expect(pRookie.mechWearDelta + pRookie.thermalWearDelta).toBeLessThan(
      pReal.mechWearDelta + pReal.thermalWearDelta
    );
    expect(aiRookie.effectiveLapTimeSec).toBeGreaterThan(aiReal.effectiveLapTimeSec);
    expect(aiElite.effectiveLapTimeSec).toBeLessThan(aiReal.effectiveLapTimeSec);
  });

  it('applies FuelMode (SAVE vs BALANCED vs PUSH) and triggers low-fuel coach advice', () => {
    const state = createInitialRaceState({
      circuitId: 'silverstone',
      playerTeamId: 'ferrari',
      seed: 777,
      forceWeather: 'DRY',
    });
    const circuit = getCircuitById('silverstone');
    const point = getTrackPointAt(circuit, 0.3);
    const car = state.cars.find((c) => c.isPlayer)!;
    const base = {
      car,
      circuit,
      team: findTeam(roster, car.teamId),
      driver: findDriver(roster, car.driverId),
      point,
      trackTemp: 36,
      trackWetness: 0,
      flag: 'GREEN' as const,
      dtSec: 2,
    };

    car.strategy.fuelMode = 'SAVE';
    const saveTick = evaluateCarPhysicsTick(base);
    car.strategy.fuelMode = 'BALANCED';
    const balTick = evaluateCarPhysicsTick(base);
    car.strategy.fuelMode = 'PUSH';
    const pushTick = evaluateCarPhysicsTick(base);

    expect(pushTick.effectiveLapTimeSec).toBeLessThan(balTick.effectiveLapTimeSec);
    expect(balTick.effectiveLapTimeSec).toBeLessThan(saveTick.effectiveLapTimeSec);
    expect(Math.abs(pushTick.fuelDeltaKg)).toBeGreaterThan(Math.abs(balTick.fuelDeltaKg));
    expect(Math.abs(saveTick.fuelDeltaKg)).toBeLessThan(Math.abs(balTick.fuelDeltaKg));

    // Low fuel warning triggers coach advice to switch to SAVE
    state.status = 'RACING';
    state.currentLap = 10;
    car.fuelKg = 3.2;
    car.strategy.fuelMode = 'PUSH';
    const advice = evaluateEngineerAdvice(state, car.driverId);
    expect(advice?.id).toBe('fuel-low');
  });

  it('executes Team Orders (SWAP and HOLD_UP) and logs radio confirmations', () => {
    const state = createInitialRaceState({
      circuitId: 'mexico',
      playerTeamId: 'redbull',
      seed: 2026,
      forceWeather: 'DRY',
    });
    state.status = 'RACING';
    state.elapsedTime = 10;
    state.lightsOutAt = 1;

    const playerCars = state.cars.filter((c) => c.isPlayer);
    expect(playerCars.length).toBe(2);
    const [lead, trail] =
      playerCars[0].position < playerCars[1].position
        ? [playerCars[0], playerCars[1]]
        : [playerCars[1], playerCars[0]];

    // Position the 2 teammates right together on track
    lead.totalProgress = 1.402;
    lead.lapProgress = 0.402;
    lead.lap = 2;
    trail.totalProgress = 1.4;
    trail.lapProgress = 0.4;
    trail.lap = 2;

    applyDriverCommand(state, lead.driverId, { teamOrder: 'SWAP' });
    expect(state.events.some((e) => e.title.includes('Orden de Equipo'))).toBe(true);

    const rng = new SeededRNG(2026);
    for (let i = 0; i < 40 && lead.strategy.teamOrder === 'SWAP'; i++) {
      stepRaceSimulation(state, 0.25, rng);
    }

    // After swap completes, trail should now be ahead of lead and SWAP order cleared
    expect(lead.strategy.teamOrder).toBe('NONE');
    expect(trail.totalProgress).toBeGreaterThan(lead.totalProgress);

    // Verify HOLD_UP command & radio message
    applyDriverCommand(state, lead.driverId, { teamOrder: 'HOLD_UP' });
    expect(lead.strategy.teamOrder).toBe('HOLD_UP');
    expect(state.events.some((e) => e.title.includes('retiene rivales'))).toBe(true);
  });

  it('applies OvertakeMode wear/dirty-air differences cleanly', () => {
    const state = createInitialRaceState({
      circuitId: 'spa',
      playerTeamId: 'mclaren',
      seed: 99,
      forceWeather: 'DRY',
    });
    const circuit = getCircuitById('spa');
    const point = getTrackPointAt(circuit, 0.5);
    const car = state.cars.find((c) => c.isPlayer)!;
    car.dirtyAir = 1.0;

    const base = {
      car,
      circuit,
      team: findTeam(roster, car.teamId),
      driver: findDriver(roster, car.driverId),
      point,
      trackTemp: 36,
      trackWetness: 0,
      flag: 'GREEN' as const,
      dtSec: 2,
    };

    car.strategy.overtakeMode = 'CAREFUL';
    const careful = evaluateCarPhysicsTick(base);
    car.strategy.overtakeMode = 'AGGRESSIVE';
    const aggr = evaluateCarPhysicsTick(base);

    expect(aggr.mechWearDelta + aggr.thermalWearDelta).toBeGreaterThan(
      careful.mechWearDelta + careful.thermalWearDelta
    );
    expect(aggr.nextTyreTemp).toBeGreaterThan(careful.nextTyreTemp);
  });

  it('classifies F1 TV pit-stop broadcast stages from scheduled through box stop and exit', () => {
    expect(
      resolvePitStage({ inPitLane: false, pitRequested: false, lapProgress: 0.5, pitTimer: 0, initialPitTimer: 0 }).stage
    ).toBe('NONE');
    expect(
      resolvePitStage({ inPitLane: false, pitRequested: true, lapProgress: 0.5, pitTimer: 0, initialPitTimer: 0 }).stage
    ).toBe('SCHEDULED');
    expect(
      resolvePitStage({ inPitLane: false, pitRequested: true, lapProgress: 0.9, pitTimer: 0, initialPitTimer: 0 }).stage
    ).toBe('APPROACH');
    expect(
      resolvePitStage({ inPitLane: true, pitRequested: true, lapProgress: 0.96, pitTimer: 14, initialPitTimer: 16 }).stage
    ).toBe('ENTRY');
    expect(
      resolvePitStage({ inPitLane: true, pitRequested: true, lapProgress: 0.99, pitTimer: 8, initialPitTimer: 16 }).stage
    ).toBe('BOX_STOP');
    expect(
      resolvePitStage({ inPitLane: true, pitRequested: true, lapProgress: 0.02, pitTimer: 2, initialPitTimer: 16 }).stage
    ).toBe('EXIT');
  });
});
