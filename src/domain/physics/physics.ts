import type {
  ActiveAeroState,
  AeroMode,
  CarState,
  CircuitDefinition,
  DifficultyLevel,
  DriverDefinition,
  ErsMode,
  FuelMode,
  PaceMode,
  RaceFormat,
  TeamDefinition,
  TrackFlag,
  TrackPoint,
  TyreCompound,
} from '../types';

export interface CompoundSpec {
  id: TyreCompound;
  label: string;
  shortLabel: string;
  color: string;
  /** Base lap-time offset in seconds vs reference Medium (negative = faster) */
  basePaceDelta: number;
  /** Base mechanical wear per lap at neutral pace on stress=1.0 track */
  mechWearPerLap: number;
  /** Optimal tyre operating temperature range [min, max] in °C */
  optTempMin: number;
  optTempMax: number;
  /** Lap time lost to worn rubber (s) if wear reached 100% with no cliff */
  wearCostSec: number;
  /** Wear percentage where rubber hits the performance cliff */
  cliffWear: number;
  /** Optimal track wetness range [min, max] (0..100) */
  optWetMin: number;
  optWetMax: number;
  isWet: boolean;
}

export const COMPOUND_SPECS: Record<TyreCompound, CompoundSpec> = {
  SOFT: {
    id: 'SOFT',
    label: 'Blando (C5)',
    shortLabel: 'S',
    color: '#ef4444',
    basePaceDelta: -0.9,
    mechWearPerLap: 5.4,
    optTempMin: 94,
    optTempMax: 112,
    wearCostSec: 5.2,
    cliffWear: 66,
    optWetMin: 0,
    optWetMax: 12,
    isWet: false,
  },
  MEDIUM: {
    id: 'MEDIUM',
    label: 'Medio (C3)',
    shortLabel: 'M',
    color: '#eab308',
    basePaceDelta: 0.0,
    mechWearPerLap: 3.3,
    optTempMin: 90,
    optTempMax: 108,
    wearCostSec: 4.4,
    cliffWear: 75,
    optWetMin: 0,
    optWetMax: 14,
    isWet: false,
  },
  HARD: {
    id: 'HARD',
    label: 'Duro (C1)',
    shortLabel: 'H',
    color: '#f1f5f9',
    basePaceDelta: 0.6,
    mechWearPerLap: 2.15,
    optTempMin: 85,
    optTempMax: 104,
    wearCostSec: 3.8,
    cliffWear: 84,
    optWetMin: 0,
    optWetMax: 15,
    isWet: false,
  },
  INTER: {
    id: 'INTER',
    label: 'Intermedio',
    shortLabel: 'I',
    color: '#22c55e',
    basePaceDelta: 2.8,
    mechWearPerLap: 3.1,
    optTempMin: 64,
    optTempMax: 88,
    wearCostSec: 1.65,
    cliffWear: 74,
    optWetMin: 14,
    optWetMax: 62,
    isWet: true,
  },
  WET: {
    id: 'WET',
    label: 'Lluvia Extrema',
    shortLabel: 'W',
    color: '#3b82f6',
    basePaceDelta: 5.4,
    mechWearPerLap: 2.4,
    optTempMin: 50,
    optTempMax: 76,
    wearCostSec: 1.65,
    cliffWear: 80,
    optWetMin: 52,
    optWetMax: 100,
    isWet: true,
  },
};

export const PACE_MODIFIERS: Record<
  PaceMode,
  { paceDelta: number; wearMult: number; heatDelta: number; fuelMult: number }
> = {
  CONSERVE: { paceDelta: 0.58, wearMult: 0.72, heatDelta: -6.5, fuelMult: 0.88 },
  NEUTRAL: { paceDelta: 0.0, wearMult: 1.0, heatDelta: 0.0, fuelMult: 1.0 },
  PUSH: { paceDelta: -0.44, wearMult: 1.32, heatDelta: 6.0, fuelMult: 1.09 },
  ATTACK: { paceDelta: -0.76, wearMult: 1.72, heatDelta: 12.5, fuelMult: 1.18 },
};

export const ERS_MODIFIERS: Record<
  ErsMode,
  { paceDelta: number; batteryPerLap: number }
> = {
  RECHARGE: { paceDelta: 0.42, batteryPerLap: 24 },
  BALANCED: { paceDelta: 0.0, batteryPerLap: 3.5 },
  DEPLOY: { paceDelta: -0.48, batteryPerLap: -20 },
};

export const FUEL_MODIFIERS: Record<
  FuelMode,
  { paceDelta: number; fuelMult: number; heatDelta: number; wearMult: number }
> = {
  SAVE: { paceDelta: 0.26, fuelMult: 0.78, heatDelta: -3.5, wearMult: 0.9 },
  BALANCED: { paceDelta: 0.0, fuelMult: 1.0, heatDelta: 0.0, wearMult: 1.0 },
  PUSH: { paceDelta: -0.34, fuelMult: 1.28, heatDelta: 3.5, wearMult: 1.06 },
};

/**
 * Resolves the instantaneous 2026 Active Aerodynamics state (Z-Mode cornering vs X-Mode low drag).
 * In heavy rain (wetness > 38), FIA 2026 disables automated X-Mode on straights for safety.
 */
export function resolveActiveAero(
  aeroMode: AeroMode,
  point: TrackPoint,
  trackWetness: number
): ActiveAeroState {
  if (aeroMode === 'Z_MODE') return 'Z';
  if (aeroMode === 'X_MODE') return 'X';
  // AUTO mode switches to X-Mode on straights only when track is safe enough
  if (point.isStraight && trackWetness <= 38) {
    return 'X';
  }
  return 'Z';
}

/**
 * Calculates wet/compound grip mismatch penalty in seconds per lap.
 */
export function computeWetnessPenalty(compound: TyreCompound, trackWetness: number): number {
  const spec = COMPOUND_SPECS[compound];
  if (!spec.isWet) {
    // Dry slicks on wet track
    if (trackWetness <= spec.optWetMax) {
      return trackWetness * 0.05;
    }
    const excess = trackWetness - spec.optWetMax;
    return 0.65 + excess * 0.22 + Math.pow(excess / 14, 2) * 1.1;
  }

  if (compound === 'INTER') {
    if (trackWetness < spec.optWetMin) {
      // Drying track — inters overheat and grain
      const dryExcess = spec.optWetMin - trackWetness;
      return dryExcess * 0.24;
    }
    if (trackWetness > spec.optWetMax) {
      // Standing water — aquaplaning risk
      const deepExcess = trackWetness - spec.optWetMax;
      return deepExcess * 0.26;
    }
    return 0;
  }

  // WET tyre
  if (trackWetness < spec.optWetMin) {
    const dryExcess = spec.optWetMin - trackWetness;
    return dryExcess * 0.16 + (trackWetness < 20 ? (20 - trackWetness) * 0.14 : 0);
  }
  return 0;
}

/**
 * Calculates tyre degradation lap-time penalty (smooth progression + steep cliff dropoff).
 */
export function computeTyreWearPenalty(compound: TyreCompound, wearPct: number): number {
  const spec = COMPOUND_SPECS[compound];
  const clamped = Math.max(0, Math.min(100, wearPct));
  const linear = (clamped / 100) * spec.wearCostSec;
  if (clamped <= spec.cliffWear) {
    return linear;
  }
  const overCliff = clamped - spec.cliffWear;
  // Non-linear cliff: a dead soft tyre loses about 11 s a lap
  return linear + Math.pow(overCliff / 10, 1.85) * 0.62;
}

/**
 * Calculates thermal grip penalty when tyre is outside its optimal temperature window.
 */
export function computeTyreThermalPenalty(compound: TyreCompound, tyreTemp: number): number {
  const spec = COMPOUND_SPECS[compound];
  if (tyreTemp < spec.optTempMin) {
    const deficit = spec.optTempMin - tyreTemp;
    return Math.min(2.8, deficit * 0.055);
  }
  if (tyreTemp > spec.optTempMax) {
    const excess = tyreTemp - spec.optTempMax;
    return Math.min(3.5, excess * 0.075 + Math.pow(excess / 10, 1.6) * 0.2);
  }
  return 0;
}

/**
 * Lap-time penalty (s/lap) from structural / front-wing damage (0..100).
 */
export function computeDamagePacePenaltySec(damage: number | undefined): number {
  if (!damage || damage <= 0) return 0;
  const d = Math.min(100, damage);
  // 25% endplate damage ≈ +0.92s/lap; 50% damaged wing ≈ +2.08s/lap; 75% severe ≈ +3.47s/lap
  return (d / 100) * 3.2 + Math.pow(d / 100, 2) * 1.9;
}

export interface PhysicsStepOutput {
  effectiveLapTimeSec: number;
  /** Lap time this car would do on its own: no dirty air and no difference between corner and straight. */
  freeLapTimeSec: number;
  speedKmh: number;
  activeAero: ActiveAeroState;
  overrideActive: boolean;
  mechWearDelta: number;
  thermalWearDelta: number;
  nextTyreTemp: number;
  batteryDelta: number;
  fuelDeltaKg: number;
}

/**
 * Evaluates one physics tick for a single F1 2026 car.
 * Pure function — deterministic and side-effect free for Web Worker & Vitest.
 */
export function evaluateCarPhysicsTick(params: {
  car: CarState;
  circuit: CircuitDefinition;
  team: TeamDefinition;
  driver: DriverDefinition;
  point: TrackPoint;
  trackTemp: number;
  trackWetness: number;
  flag: TrackFlag;
  dtSec: number;
  difficulty?: DifficultyLevel;
  raceFormat?: RaceFormat;
  totalLaps?: number;
}): PhysicsStepOutput {
  const {
    car,
    circuit,
    team,
    driver,
    point,
    trackTemp,
    trackWetness,
    flag,
    dtSec,
    difficulty = 'REALISTIC',
    raceFormat = 'GP',
    totalLaps,
  } = params;
  const spec = COMPOUND_SPECS[car.compound];
  const paceMod = PACE_MODIFIERS[car.strategy.paceMode];
  const ersMod = ERS_MODIFIERS[car.strategy.ersMode];
  const rawFuelMode = car.strategy.fuelMode ?? 'BALANCED';
  // Protect against running bone dry: auto-drop rich mix if fuel is critically low
  const effectiveFuelMode: FuelMode =
    rawFuelMode === 'PUSH' && car.fuelKg < 2.2 ? 'BALANCED' : rawFuelMode;
  const fuelMod = FUEL_MODIFIERS[effectiveFuelMode];
  const overtakeMode = car.strategy.overtakeMode ?? 'BALANCED';

  // 1. Active Aerodynamics (2026 Z-Mode / X-Mode)
  const activeAero = resolveActiveAero(car.strategy.aeroMode, point, trackWetness);
  let aeroPaceDelta = 0;
  let aeroHeatDelta = 0;
  let aeroWearMult = 1.0;

  if (point.isStraight) {
    if (activeAero === 'X') {
      // X-Mode cuts drag significantly on straights (up to -0.45s/lap equivalent)
      aeroPaceDelta = -0.38 * team.aeroEfficiency * circuit.straightRatio;
      if (trackWetness > 45) {
        // Forcing X-Mode in heavy rain destabilizes rear wing
        aeroPaceDelta += 0.9;
        aeroWearMult = 1.2;
      }
    } else {
      // Staying in Z-Mode on a straight adds drag penalty
      aeroPaceDelta = 0.42 * circuit.straightRatio;
    }
  } else {
    // Cornering zone
    if (activeAero === 'Z') {
      // High downforce stabilizes tyres and maximizes cornering speed
      aeroPaceDelta = -0.22 * team.aeroEfficiency * (1 - circuit.straightRatio);
      aeroWearMult = 0.95;
    } else {
      // Forcing X-Mode through corners causes sliding, pace loss & overheating
      aeroPaceDelta = 0.88 * (0.4 + point.curvature);
      aeroHeatDelta = 9.5;
      aeroWearMult = 1.38;
    }
  }

  // 2. Hybrid Energy + 2026 Manual Override Mode (350kW boost)
  const canOverride =
    flag === 'GREEN' &&
    car.overrideAvailable &&
    car.strategy.overrideArmed &&
    car.batteryPct > 5;
  const overrideActive = canOverride;

  let ersPaceDelta = ersMod.paceDelta;
  let batteryPerLap = ersMod.batteryPerLap * (ersMod.batteryPerLap > 0 ? team.ersEfficiency : 1 / team.ersEfficiency);

  if (car.strategy.ersMode === 'DEPLOY' && car.batteryPct <= 2) {
    // Depleted battery loses electrical deployment
    ersPaceDelta = 0.25;
    batteryPerLap = 4;
  }

  if (overrideActive) {
    // Full 350kW electrical deployment up to 337 km/h
    ersPaceDelta = -0.78 * team.ersEfficiency;
    batteryPerLap = -38;
  }

  // 3. Tyre, Fuel, Driver, Team, Dirty Air & Weather Pace Effects
  const driverPaceDelta = (95 - driver.pace) * 0.055;
  const wetDriverBonus =
    trackWetness > 20 ? (92 - driver.wetSkill) * 0.06 * Math.min(1, trackWetness / 60) : 0;
  const fuelPenalty = car.fuelKg * 0.032; // ~2.4s heavier at race start vs end
  const wearPenalty = computeTyreWearPenalty(car.compound, car.tyreWear);
  const thermalPenalty = computeTyreThermalPenalty(car.compound, car.tyreTemp);
  const wetPenalty = computeWetnessPenalty(car.compound, trackWetness);
  const damagePenalty = computeDamagePacePenaltySec(car.damage);

  // Dirty air reduces cornering grip & heats tyres when following within 1.5s
  const dirtyAirPacePenalty = point.isStraight
    ? -0.14 * car.dirtyAir // slight tow slipstream on straight
    : 0.48 * car.dirtyAir * (0.4 + point.curvature);

  // Fuel mixture & difficulty balance (zero-cost no-op when REALISTIC & BALANCED)
  const fuelMixPaceDelta = car.fuelKg <= 0.15 ? 2.8 : fuelMod.paceDelta;
  const difficultyPaceDelta =
    difficulty === 'ROOKIE'
      ? car.isPlayer
        ? -0.18
        : 0.42
      : difficulty === 'ELITE' && !car.isPlayer
        ? -0.18
        : 0;

  let effectiveLapTimeSec =
    circuit.baseLapTimeSec +
    team.carPaceDelta +
    driverPaceDelta +
    wetDriverBonus +
    spec.basePaceDelta +
    paceMod.paceDelta +
    ersPaceDelta +
    aeroPaceDelta +
    fuelPenalty +
    wearPenalty +
    thermalPenalty +
    wetPenalty +
    damagePenalty +
    dirtyAirPacePenalty +
    fuelMixPaceDelta +
    difficultyPaceDelta;

  const freeLapTimeSec = effectiveLapTimeSec - aeroPaceDelta - dirtyAirPacePenalty;

  // Track wetness naturally slows all cars slightly even on proper wet tyres
  effectiveLapTimeSec += (trackWetness / 100) * 5.8;

  // Flag speed limits (Safety Car / VSC / Yellow)
  if (flag === 'SC') {
    effectiveLapTimeSec = Math.max(effectiveLapTimeSec, circuit.baseLapTimeSec * 1.42);
  } else if (flag === 'VSC') {
    effectiveLapTimeSec = Math.max(effectiveLapTimeSec, circuit.baseLapTimeSec * 1.3);
  } else if (flag === 'YELLOW') {
    effectiveLapTimeSec += 2.2;
  }

  effectiveLapTimeSec = Math.max(circuit.baseLapTimeSec * 0.88, effectiveLapTimeSec);

  // Fractional lap progressed during dtSec
  const lapFraction = dtSec / effectiveLapTimeSec;

  // 4. Tyre Thermal Equilibrium & Thermal/Mechanical Degradation
  const targetTempBase = spec.isWet
    ? 62 + trackTemp * 0.42 - trackWetness * 0.24
    : 68 + trackTemp * 0.82 - trackWetness * 0.35;
  const dirtyAirHeat = car.dirtyAir * (overtakeMode === 'CAREFUL' ? 5.2 : 6.5);
  const cornerLoadHeat = point.curvature * 5.0;
  const scCooling = flag === 'SC' ? -14 : flag === 'VSC' ? -8 : 0;
  const targetTemp = Math.max(
    40,
    Math.min(
      138,
      targetTempBase +
        paceMod.heatDelta +
        fuelMod.heatDelta +
        aeroHeatDelta +
        dirtyAirHeat +
        cornerLoadHeat +
        scCooling
    )
  );
  // First-order thermal response
  const tempAlpha = Math.min(1, dtSec * 0.14);
  const nextTyreTemp = car.tyreTemp + (targetTemp - car.tyreTemp) * tempAlpha;

  // Mechanical wear per tick
  const driverTyreFactor = 1 + (92 - driver.tyreManagement) * 0.012;
  const fuelWearFactor = 0.92 + (car.fuelKg / 75) * 0.16;
  const flagWearMult = flag === 'SC' ? 0.35 : flag === 'VSC' ? 0.55 : 1.0;
  const damageWearMult = 1 + Math.min(100, car.damage ?? 0) * 0.003;
  const sprintWearMult = raceFormat === 'SPRINT' ? 1.55 : 1.0;
  const rookieWearMult = difficulty === 'ROOKIE' && car.isPlayer ? 0.88 : 1.0;
  const overtakeWearMult =
    overtakeMode === 'AGGRESSIVE' ? 1.08 : overtakeMode === 'CAREFUL' ? 0.93 : 1.0;

  const mechWearPerLap =
    spec.mechWearPerLap *
    circuit.tyreStress *
    team.tyreWearFactor *
    driverTyreFactor *
    paceMod.wearMult *
    fuelMod.wearMult *
    aeroWearMult *
    fuelWearFactor *
    damageWearMult *
    flagWearMult *
    sprintWearMult *
    rookieWearMult *
    overtakeWearMult;
  const mechWearDelta = mechWearPerLap * lapFraction;

  // Thermal wear per tick (spikes if overheating or driving wets on dry tarmac)
  let thermalWearPerLap = 0;
  if (nextTyreTemp > spec.optTempMax) {
    const overheat = nextTyreTemp - spec.optTempMax;
    thermalWearPerLap += overheat * 0.19 + Math.pow(overheat / 8, 1.7) * 0.45;
  } else if (nextTyreTemp < spec.optTempMin - 12) {
    // Cold graining wear
    thermalWearPerLap += (spec.optTempMin - 12 - nextTyreTemp) * 0.08;
  }
  if (spec.isWet && trackWetness < spec.optWetMin) {
    thermalWearPerLap += (spec.optWetMin - trackWetness) * 0.25;
  }
  const thermalWearDelta = thermalWearPerLap * lapFraction * flagWearMult * sprintWearMult;

  // 5. Battery & Fuel deltas
  const scBatteryBonus = flag === 'SC' || flag === 'VSC' ? 14 : 0;
  const batteryDelta = (batteryPerLap + scBatteryBonus) * lapFraction;

  const raceLaps = totalLaps ?? circuit.laps;
  const baseFuelLoad = raceFormat === 'SPRINT' ? 26 : 74;
  const baseFuelPerLap = baseFuelLoad / Math.max(1, raceLaps);
  const fuelDeltaKg =
    baseFuelPerLap * paceMod.fuelMult * fuelMod.fuelMult * flagWearMult * lapFraction;

  // 6. Instantaneous speed estimate (km/h) for HUD & visual motion feel
  const avgSpeedKmh = (circuit.lengthKm / effectiveLapTimeSec) * 3600;
  const straightBlend = Math.max(0, Math.min(1, 1 - point.curvature / 0.28));
  const smoothStraight = straightBlend * straightBlend * (3 - 2 * straightBlend);
  const aeroTopBoost = (activeAero === 'X' ? 1.27 : 1.17) + (point.isStraight ? 0.02 : 0);
  const cornerGripFactor = 0.86 - point.curvature * 0.28;
  const straightBoost = cornerGripFactor + (aeroTopBoost - cornerGripFactor) * smoothStraight;
  const overrideSpeedBoost = overrideActive ? 1.06 : 1.0;
  const speedKmh = Math.max(
    75,
    Math.min(352, avgSpeedKmh * straightBoost * overrideSpeedBoost * (flag === 'SC' ? 0.62 : 1))
  );

  return {
    effectiveLapTimeSec,
    freeLapTimeSec,
    speedKmh,
    activeAero,
    overrideActive,
    mechWearDelta,
    thermalWearDelta,
    nextTyreTemp,
    batteryDelta,
    fuelDeltaKg,
  };
}
