import type { EngineeringState, WindTunnelSimulationResult } from '../types';

/** Air density at sea level, 20 °C (kg/m³). */
const RHO = 1.2;
const G = 9.81;

/**
 * The figures an F1 aero department reports from the wind tunnel, derived from the simulator's
 * downforce/drag indices so they move with setup and upgrades. Magnitudes are tuned to a 2026
 * car (≈1,300 kg of downforce at 250 km/h, ≈400 kW to push through the air at 300 km/h); the
 * relative changes are what matter to the player.
 */
export interface AeroMetrics {
  /** Lift coefficient × frontal area (m²), sign flipped: bigger = more downforce. */
  clA: number;
  /** Drag coefficient × frontal area (m²). */
  cdA: number;
  /** Aerodynamic efficiency L/D (downforce per unit of drag). */
  efficiency: number;
  /** Downforce at 250 km/h, the speed of a fast corner (kgf). */
  downforceKg250: number;
  /** Drag at 300 km/h (kgf). */
  dragKg300: number;
  /** Power spent overcoming drag at 300 km/h (kW). */
  dragPowerKw300: number;
  /** Share of the downforce on the front axle (%). */
  frontBalancePct: number;
  /** Balance window in which the car is neither understeering nor oversteering (%). */
  balanceWindow: readonly [number, number];
  topSpeedKmh: number;
  lapTimeSec: number;
}

export const BALANCE_WINDOW = [41, 44] as const;

/** Aero force in newtons at `kmh` for a coefficient × area of `coefA`. */
export function aeroForceN(coefA: number, kmh: number): number {
  const v = kmh / 3.6;
  return 0.5 * RHO * v * v * coefA;
}

export function deriveAeroMetrics(
  engineering: EngineeringState,
  sim: WindTunnelSimulationResult
): AeroMetrics {
  const clA = 3.6 + ((sim.downforceIndex - 25) / 75) * 1.6;
  const cdA = 0.95 + ((sim.dragIndex - 20) / 75) * 0.45;
  const drag300 = aeroForceN(cdA, 300);
  // A taller rear wing moves the centre of pressure back; front wing work moves it forward and
  // the floor (centred under the car) moves it slightly back.
  const frontBalancePct =
    42.5 -
    engineering.setup.wingSetup * 0.9 +
    engineering.upgrades.aero.level * 0.35 -
    engineering.upgrades.floor.level * 0.25;
  return {
    clA: round(clA, 2),
    cdA: round(cdA, 2),
    efficiency: round(clA / cdA, 2),
    downforceKg250: Math.round(aeroForceN(clA, 250) / G),
    dragKg300: Math.round(drag300 / G),
    dragPowerKw300: Math.round((drag300 * (300 / 3.6)) / 1000),
    frontBalancePct: round(Math.max(36, Math.min(49, frontBalancePct)), 1),
    balanceWindow: BALANCE_WINDOW,
    topSpeedKmh: sim.projectedTopSpeedKmh,
    lapTimeSec: sim.projectedLapTimeSec,
  };
}

function round(v: number, digits: number): number {
  const f = 10 ** digits;
  return Math.round(v * f) / f;
}

/** Minimum 2026 car mass with driver (kg): the yardstick for "enough downforce to drive upside down". */
export const CAR_MIN_MASS_KG = 768;

export interface AeroLoads {
  downforceKg: number;
  frontKg: number;
  rearKg: number;
  dragKg: number;
  /** Power spent pushing through the air at this speed (kW). */
  dragPowerKw: number;
  /** Downforce as a share of the car's weight (1 = could stick to a ceiling). */
  weightRatio: number;
}

/** The forces the tunnel balance reads at `kmh`: both grow with the square of the air speed. */
export function aeroLoadsAt(metrics: Pick<AeroMetrics, 'clA' | 'cdA' | 'frontBalancePct'>, kmh: number): AeroLoads {
  const downN = aeroForceN(metrics.clA, kmh);
  const dragN = aeroForceN(metrics.cdA, kmh);
  const downforceKg = downN / G;
  const front = metrics.frontBalancePct / 100;
  return {
    downforceKg: Math.round(downforceKg),
    frontKg: Math.round(downforceKg * front),
    rearKg: Math.round(downforceKg * (1 - front)),
    dragKg: Math.round(dragN / G),
    dragPowerKw: Math.round((dragN * (kmh / 3.6)) / 1000),
    weightRatio: round(downforceKg / CAR_MIN_MASS_KG, 2),
  };
}
