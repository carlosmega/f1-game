import { describe, expect, it } from 'vitest';
import { getCircuitById } from '../circuits/circuits';
import {
  computeTyreThermalPenalty,
  computeTyreWearPenalty,
  computeWetnessPenalty,
  evaluateCarPhysicsTick,
  resolveActiveAero,
} from '../physics/physics';
import { createInitialRaceState } from '../race/raceSimulator';
import { findDriver, findTeam } from '../roster/roster';
import type { TrackPoint } from '../types';

const STRAIGHT_POINT: TrackPoint = { x: 0, y: 0, z: 0, isStraight: true, curvature: 0.02, sector: 1 };
const CORNER_POINT: TrackPoint = { x: 10, y: 0, z: 10, isStraight: false, curvature: 0.85, sector: 2 };

describe('F1 2026 Physics Engine', () => {
  it('switches Active Aero between X-Mode on dry straights and Z-Mode in corners or heavy rain', () => {
    expect(resolveActiveAero('AUTO', STRAIGHT_POINT, 0)).toBe('X');
    expect(resolveActiveAero('AUTO', CORNER_POINT, 0)).toBe('Z');
    // FIA 2026 safety rule: AUTO disables X-Mode in heavy rain
    expect(resolveActiveAero('AUTO', STRAIGHT_POINT, 55)).toBe('Z');
    // Manual override respected
    expect(resolveActiveAero('Z_MODE', STRAIGHT_POINT, 0)).toBe('Z');
    expect(resolveActiveAero('X_MODE', CORNER_POINT, 0)).toBe('X');
  });

  it('gives X-Mode faster straight pace and Z-Mode faster cornering with lower corner heat', () => {
    const state = createInitialRaceState({ circuitId: 'monza', playerTeamId: 'mclaren', seed: 42, forceWeather: 'DRY' });
    const circuit = getCircuitById('monza');
    const car = state.cars[0];
    const team = findTeam(state.roster, car.teamId);
    const driver = findDriver(state.roster, car.driverId);

    const straightX = evaluateCarPhysicsTick({
      car: { ...car, strategy: { ...car.strategy, aeroMode: 'X_MODE' } },
      circuit,
      team,
      driver,
      point: STRAIGHT_POINT,
      trackTemp: 35,
      trackWetness: 0,
      flag: 'GREEN',
      dtSec: 1.0,
    });
    const straightZ = evaluateCarPhysicsTick({
      car: { ...car, strategy: { ...car.strategy, aeroMode: 'Z_MODE' } },
      circuit,
      team,
      driver,
      point: STRAIGHT_POINT,
      trackTemp: 35,
      trackWetness: 0,
      flag: 'GREEN',
      dtSec: 1.0,
    });

    expect(straightX.effectiveLapTimeSec).toBeLessThan(straightZ.effectiveLapTimeSec);
    expect(straightX.speedKmh).toBeGreaterThan(straightZ.speedKmh);

    const cornerZ = evaluateCarPhysicsTick({
      car: { ...car, strategy: { ...car.strategy, aeroMode: 'Z_MODE' } },
      circuit,
      team,
      driver,
      point: CORNER_POINT,
      trackTemp: 35,
      trackWetness: 0,
      flag: 'GREEN',
      dtSec: 1.0,
    });
    const cornerX = evaluateCarPhysicsTick({
      car: { ...car, strategy: { ...car.strategy, aeroMode: 'X_MODE' } },
      circuit,
      team,
      driver,
      point: CORNER_POINT,
      trackTemp: 35,
      trackWetness: 0,
      flag: 'GREEN',
      dtSec: 1.0,
    });

    expect(cornerZ.effectiveLapTimeSec).toBeLessThan(cornerX.effectiveLapTimeSec);
    expect(cornerX.nextTyreTemp).toBeGreaterThan(cornerZ.nextTyreTemp);
  });

  it('activates 2026 Manual Override 350kW boost when available and armed, increasing speed while draining battery', () => {
    const state = createInitialRaceState({ circuitId: 'mexico', playerTeamId: 'mclaren', seed: 101, forceWeather: 'DRY' });
    const circuit = getCircuitById('mexico');
    const baseCar = { ...state.cars[1], overrideAvailable: true, batteryPct: 80 };
    const team = findTeam(state.roster, baseCar.teamId);
    const driver = findDriver(state.roster, baseCar.driverId);

    const normal = evaluateCarPhysicsTick({
      car: { ...baseCar, strategy: { ...baseCar.strategy, overrideArmed: false } },
      circuit,
      team,
      driver,
      point: STRAIGHT_POINT,
      trackTemp: 36,
      trackWetness: 0,
      flag: 'GREEN',
      dtSec: 1.0,
    });

    const boosted = evaluateCarPhysicsTick({
      car: { ...baseCar, strategy: { ...baseCar.strategy, overrideArmed: true } },
      circuit,
      team,
      driver,
      point: STRAIGHT_POINT,
      trackTemp: 36,
      trackWetness: 0,
      flag: 'GREEN',
      dtSec: 1.0,
    });

    expect(boosted.overrideActive).toBe(true);
    expect(boosted.effectiveLapTimeSec).toBeLessThan(normal.effectiveLapTimeSec - 0.5);
    expect(boosted.batteryDelta).toBeLessThan(normal.batteryDelta);
  });

  it('models non-linear tyre wear cliff, thermal overheating, and wet/slick mismatch penalties', () => {
    const preCliff = computeTyreWearPenalty('SOFT', 60);
    const postCliff = computeTyreWearPenalty('SOFT', 86);
    expect(postCliff - preCliff).toBeGreaterThan(2.5);

    expect(computeTyreThermalPenalty('MEDIUM', 98)).toBe(0);
    expect(computeTyreThermalPenalty('MEDIUM', 124)).toBeGreaterThan(1.2);

    expect(computeWetnessPenalty('SOFT', 65)).toBeGreaterThan(10);
    expect(computeWetnessPenalty('WET', 70)).toBe(0);
    expect(computeWetnessPenalty('INTER', 35)).toBe(0);
  });

  it('increases tyre heat and corner lap time penalty in dirty air', () => {
    const state = createInitialRaceState({ circuitId: 'silverstone', playerTeamId: 'ferrari', seed: 7, forceWeather: 'DRY' });
    const circuit = getCircuitById('silverstone');
    const car = state.cars[0];
    const team = findTeam(state.roster, car.teamId);
    const driver = findDriver(state.roster, car.driverId);

    const clean = evaluateCarPhysicsTick({
      car: { ...car, dirtyAir: 0 },
      circuit,
      team,
      driver,
      point: CORNER_POINT,
      trackTemp: 30,
      trackWetness: 0,
      flag: 'GREEN',
      dtSec: 2.0,
    });
    const dirty = evaluateCarPhysicsTick({
      car: { ...car, dirtyAir: 0.9 },
      circuit,
      team,
      driver,
      point: CORNER_POINT,
      trackTemp: 30,
      trackWetness: 0,
      flag: 'GREEN',
      dtSec: 2.0,
    });

    expect(dirty.effectiveLapTimeSec).toBeGreaterThan(clean.effectiveLapTimeSec);
    expect(dirty.nextTyreTemp).toBeGreaterThan(clean.nextTyreTemp);
  });
});
