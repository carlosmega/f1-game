import { COMPOUND_SPECS, computeDamagePacePenaltySec } from '../physics/physics';
import type { SeededRNG } from '../rng';
import type {
  CarIncident,
  CarState,
  CircuitDefinition,
  DriverDefinition,
  TrackPoint,
} from '../types';

/**
 * Realistic F1 2026 racing incident & collision engine (pure TypeScript).
 *
 * Models authentic causes of on-track contact and solo mistakes:
 * 1. Wheel-to-wheel overtaking contact (dive-bombs in corners, Lap 1 Turn-1 funnel, wet battles,
 *    aggressive ATTACK mode, worn rubber, tight street circuits like Monaco).
 * 2. Solo mistakes (braking lockups, aquaplaning on slicks in rain, cliff-tyre spins / barrier hits).
 *
 * Produces concrete, visible outcomes:
 * - CONTACT: front-wing endplate / bargeboard touch (sparks, brief scrub, aerodynamic lap-time loss
 *   until repaired on a pit stop with +5.5s nose change).
 * - LOCKUP: tyre smoke & wide run-off (+5% flat-spot wear, ~2s loss).
 * - SPIN: 180–360° spin off the racing line into runoff, slows and recovers cleanly.
 * - CRASH: suspension / barrier impact → DNF, parks safely in the outside runoff, deploys SC or VSC.
 */

export const WING_REPAIR_EXTRA_SEC = 5.5;
export const INCIDENT_COOLDOWN_SEC = 45;

export interface ContactOutcome {
  attackerIncident: CarIncident;
  defenderIncident: CarIncident | null;
  attackerDamageAdd: number;
  defenderDamageAdd: number;
  attackerWearAdd: number;
  defenderWearAdd: number;
  attackerDnf: boolean;
  defenderDnf: boolean;
  deployFlag: 'SC' | 'VSC' | null;
  title: string;
  message: string;
  severity: 'warning' | 'critical';
}

export interface SoloIncidentOutcome {
  incident: CarIncident;
  damageAdd: number;
  wearAdd: number;
  dnf: boolean;
  deployFlag: 'SC' | 'VSC' | null;
  title: string;
  message: string;
  severity: 'warning' | 'critical';
}

export { computeDamagePacePenaltySec };

/**
 * Instantaneous pace multiplier during an active incident (0..1).
 * Keeps speed transitions smooth so cars visibly decelerate, spin/recover, or slide to a halt.
 */
export function incidentPaceFactor(elapsedTime: number, incident: CarIncident | undefined): number {
  if (!incident) return 1;
  const age = elapsedTime - incident.startedAt;
  if (age < 0) return 1;

  if (incident.kind === 'CRASH') {
    // Decelerate smoothly into the outside runoff/barrier over ~2.4s, then come to a full stop.
    const t = Math.min(1, age / Math.max(0.6, incident.durationSec));
    const ease = 1 - t;
    return ease * ease * 0.72;
  }

  if (age >= incident.durationSec) return 1;
  const u = age / incident.durationSec; // 0..1

  if (incident.kind === 'CONTACT') {
    // Brief momentum scrub (~68% speed dip recovering smoothly)
    const dip = Math.sin(u * Math.PI);
    return 1 - 0.32 * dip;
  }

  if (incident.kind === 'LOCKUP') {
    // Heavy braking lockup: dips to ~58% speed then accelerates out
    const dip = Math.sin(u * Math.PI);
    return 1 - 0.42 * dip;
  }

  // SPIN: sharp deceleration down to ~18% while rotating in runoff, then climbs back to full speed
  if (u < 0.35) {
    const k = u / 0.35;
    return 1 - 0.82 * (k * k * (3 - 2 * k));
  }
  const k = (u - 0.35) / 0.65;
  return 0.18 + 0.82 * (k * k * (3 - 2 * k));
}

/** Returns true if a non-DNF incident has finished and can be cleared. */
export function isIncidentExpired(elapsedTime: number, incident: CarIncident | undefined): boolean {
  if (!incident || incident.kind === 'CRASH') return false;
  return elapsedTime - incident.startedAt >= incident.durationSec + 0.25;
}

function paceAggressionMultiplier(mode: CarState['strategy']['paceMode']): number {
  switch (mode) {
    case 'ATTACK':
      return 1.85;
    case 'PUSH':
      return 1.28;
    case 'CONSERVE':
      return 0.62;
    default:
      return 1.0;
  }
}

/**
 * Evaluates wheel-to-wheel collision risk when two active cars are genuinely battling closely.
 * Scaled cleanly by `dtSec` so 1x / 2x / 4x / 16x simulation speeds have identical incident rates.
 */
export function evaluateWheelToWheelContact(params: {
  attacker: CarState;
  defender: CarState;
  attackerDriver: DriverDefinition;
  defenderDriver: DriverDefinition;
  circuit: CircuitDefinition;
  point: TrackPoint;
  trackWetness: number;
  elapsedTime: number;
  sinceStartSec: number;
  dtSec: number;
  rng: SeededRNG;
  activeDnfCount: number;
}): ContactOutcome | null {
  const {
    attacker,
    defender,
    attackerDriver,
    defenderDriver,
    circuit,
    point,
    trackWetness,
    elapsedTime,
    sinceStartSec,
    dtSec,
    rng,
    activeDnfCount,
  } = params;

  if (
    attacker.dnf ||
    defender.dnf ||
    attacker.inPitLane ||
    defender.inPitLane ||
    (attacker.incidentCooldownUntil !== undefined && elapsedTime < attacker.incidentCooldownUntil) ||
    (defender.incidentCooldownUntil !== undefined && elapsedTime < defender.incidentCooldownUntil)
  ) {
    return null;
  }

  const isStreet = Boolean(circuit.isStreetCircuit);
  const isLap1Funnel = sinceStartSec >= 2.5 && sinceStartSec <= 24;
  const cornerRisk = point.isStraight ? 0.28 : 0.9 + point.curvature * 1.45;
  const tightness = isStreet ? 1.75 : 1 + (1 - circuit.overtakingFactor) * 0.75;
  const wetMult = trackWetness > 45 ? 1.85 : trackWetness > 18 ? 1.35 : 1.0;
  const aggr = paceAggressionMultiplier(attacker.strategy.paceMode);
  const atkSpec = COMPOUND_SPECS[attacker.compound];
  const wearMult = attacker.tyreWear > atkSpec.cliffWear - 4 ? 1.45 : 1.0;
  // Elite racecraft (96+) rarely misjudges; rookies/lower racecraft make more mistakes
  const skillFactor =
    0.55 +
    Math.max(0, 98 - attackerDriver.racecraft) * 0.032 +
    Math.max(0, 96 - defenderDriver.racecraft) * 0.016;

  // Base per-second contact hazard while actively wheel-to-wheel (calibrated to real F1 averages:
  // ~1–2 DNFs and ~3–5 contacts/lockups in a dry GP; ~2–3 DNFs in Monaco or wet races).
  const baseHazardPerSec = isLap1Funnel ? 0.0038 : 0.0017;
  const hazardPerSec =
    baseHazardPerSec * cornerRisk * tightness * wetMult * aggr * wearMult * skillFactor;

  const pStep = 1 - Math.exp(-Math.min(0.2, hazardPerSec) * Math.max(0.01, dtSec));
  if (rng.next() >= pStep) return null;

  const side: -1 | 1 = rng.next() < 0.5 ? -1 : 1;
  const parkMag = isStreet ? 4.45 : 6.9;
  const severityRoll = rng.next();

  // Cap total race DNFs around 4 so the grid stays competitive
  const canCrashOut = activeDnfCount < 4;

  // 1) Heavy Crash (~11% of contacts dry, ~18% on Monaco / heavy rain)
  const crashThreshold = isStreet || trackWetness > 45 ? 0.18 : 0.11;
  if (canCrashOut && severityRoll < crashThreshold) {
    const bothOut =
      activeDnfCount < 3 && (isLap1Funnel || isStreet) && rng.next() < 0.25;
    const victimIsAttacker = rng.next() < 0.62;
    const attackerDnf = bothOut || victimIsAttacker;
    const defenderDnf = bothOut || !victimIsAttacker;

    const crashDir = side;
    const attackerIncident: CarIncident = attackerDnf
      ? {
          kind: 'CRASH',
          startedAt: elapsedTime,
          durationSec: 2.5,
          side: crashDir,
          parkLane: crashDir * parkMag,
          spinRad: crashDir * rng.range(1.6, 3.2),
          otherCode: defender.code,
        }
      : {
          kind: 'CONTACT',
          startedAt: elapsedTime,
          durationSec: 2.2,
          side: (-crashDir) as -1 | 1,
          parkLane: -crashDir * 1.4,
          spinRad: -crashDir * 0.24,
          otherCode: defender.code,
        };

    const defenderIncident: CarIncident = defenderDnf
      ? {
          kind: 'CRASH',
          startedAt: elapsedTime,
          durationSec: 2.5,
          side: (-crashDir) as -1 | 1,
          parkLane: -crashDir * parkMag,
          spinRad: -crashDir * rng.range(1.5, 3.1),
          otherCode: attacker.code,
        }
      : {
          kind: 'CONTACT',
          startedAt: elapsedTime,
          durationSec: 2.0,
          side: crashDir,
          parkLane: crashDir * 1.2,
          spinRad: crashDir * 0.2,
          otherCode: attacker.code,
        };

    const outCodes = bothOut
      ? `${attacker.code} y ${defender.code}`
      : attackerDnf
        ? attacker.code
        : defender.code;

    return {
      attackerIncident,
      defenderIncident,
      attackerDamageAdd: attackerDnf ? 100 : Math.round(rng.range(26, 44)),
      defenderDamageAdd: defenderDnf ? 100 : Math.round(rng.range(18, 36)),
      attackerWearAdd: attackerDnf ? 0 : 6,
      defenderWearAdd: defenderDnf ? 0 : 5,
      attackerDnf,
      defenderDnf,
      deployFlag: bothOut || isStreet || rng.next() < 0.68 ? 'SC' : 'VSC',
      title: `COLISIÓN Y ABANDONO — ${outCodes}`,
      message: bothOut
        ? `Fuerte choque entre ${attacker.code} y ${defender.code} en plena maniobra. Ambos fuera de carrera.`
        : `Toque duro entre ${attacker.code} y ${defender.code}: ${outCodes} impacta contra la escapatoria y abandona.`,
      severity: 'critical',
    };
  }

  // 2) Wheel-to-wheel Spin & Recovery (~28% of contacts)
  if (severityRoll < crashThreshold + 0.28) {
    const spinnerIsAttacker = rng.next() < 0.55;
    const spinMag = isStreet ? 3.5 : 5.4;
    const spinInc: CarIncident = {
      kind: 'SPIN',
      startedAt: elapsedTime,
      durationSec: 5.2,
      side,
      parkLane: side * spinMag,
      spinRad: side * rng.range(Math.PI * 1.15, Math.PI * 1.95),
      otherCode: spinnerIsAttacker ? defender.code : attacker.code,
    };
    const touchInc: CarIncident = {
      kind: 'CONTACT',
      startedAt: elapsedTime,
      durationSec: 1.8,
      side: (-side) as -1 | 1,
      parkLane: -side * 1.15,
      spinRad: -side * 0.18,
      otherCode: spinnerIsAttacker ? attacker.code : defender.code,
    };

    const spinnerCode = spinnerIsAttacker ? attacker.code : defender.code;
    const otherCode = spinnerIsAttacker ? defender.code : attacker.code;
    return {
      attackerIncident: spinnerIsAttacker ? spinInc : touchInc,
      defenderIncident: spinnerIsAttacker ? touchInc : spinInc,
      attackerDamageAdd: spinnerIsAttacker ? Math.round(rng.range(24, 42)) : Math.round(rng.range(10, 22)),
      defenderDamageAdd: spinnerIsAttacker ? Math.round(rng.range(10, 22)) : Math.round(rng.range(24, 42)),
      attackerWearAdd: spinnerIsAttacker ? 11 : 3,
      defenderWearAdd: spinnerIsAttacker ? 3 : 11,
      attackerDnf: false,
      defenderDnf: false,
      deployFlag: null,
      title: `Trompo tras contacto — ${spinnerCode}`,
      message: `${attacker.code} y ${defender.code} se tocan rueda con rueda; ${spinnerCode} trompea hacia la escapatoria y pierde varias posiciones (${otherCode} continúa con daños leves).`,
      severity: 'warning',
    };
  }

  // 3) Light Contact / Front Wing Endplate Damage (~60% of contacts)
  const atkDmg = Math.round(rng.range(18, 38));
  const defDmg = Math.round(rng.range(8, 22));
  return {
    attackerIncident: {
      kind: 'CONTACT',
      startedAt: elapsedTime,
      durationSec: 1.7,
      side,
      parkLane: side * 1.35,
      spinRad: side * 0.2,
      otherCode: defender.code,
    },
    defenderIncident: {
      kind: 'CONTACT',
      startedAt: elapsedTime,
      durationSec: 1.4,
      side: (-side) as -1 | 1,
      parkLane: -side * 0.9,
      spinRad: -side * 0.14,
      otherCode: attacker.code,
    },
    attackerDamageAdd: atkDmg,
    defenderDamageAdd: defDmg,
    attackerWearAdd: 4,
    defenderWearAdd: 2,
    attackerDnf: false,
    defenderDnf: false,
    deployFlag: null,
    title: `Toque en pista — ${attacker.code} / ${defender.code}`,
    message: `Contacto rueda con rueda entre ${attacker.code} y ${defender.code}. Daño en alerón delantero de ${attacker.code} (~+${computeDamagePacePenaltySec(atkDmg).toFixed(1)}s/V hasta reparar en boxes).`,
    severity: 'warning',
  };
}

/**
 * Evaluates solo driver mistakes: braking lockups, slick aquaplaning in rain, or cliff-tyre barrier crashes.
 */
export function evaluateSoloMistake(params: {
  car: CarState;
  driver: DriverDefinition;
  circuit: CircuitDefinition;
  point: TrackPoint;
  trackWetness: number;
  elapsedTime: number;
  dtSec: number;
  rng: SeededRNG;
  activeDnfCount: number;
}): SoloIncidentOutcome | null {
  const { car, driver, circuit, point, trackWetness, elapsedTime, dtSec, rng, activeDnfCount } = params;

  if (
    car.dnf ||
    car.inPitLane ||
    point.isStraight ||
    point.curvature < 0.28 ||
    (car.incidentCooldownUntil !== undefined && elapsedTime < car.incidentCooldownUntil)
  ) {
    return null;
  }

  const spec = COMPOUND_SPECS[car.compound];
  const wrongTyresInRain = !spec.isWet && trackWetness > 24;
  const overCliff = car.tyreWear > spec.cliffWear + 5;
  const isStreet = Boolean(circuit.isStreetCircuit);

  // Very rare on fresh tyres in dry, noticeably higher on slicks in rain / cliff tyres / Monaco
  let hazardPerSec = 0.000045;
  if (wrongTyresInRain) hazardPerSec += 0.0018 * ((trackWetness - 20) / 40);
  if (overCliff) hazardPerSec += 0.0009 * ((car.tyreWear - spec.cliffWear) / 15);
  if (isStreet) hazardPerSec *= 1.6;
  if (trackWetness > 45) hazardPerSec *= 1.4;

  hazardPerSec *= paceAggressionMultiplier(car.strategy.paceMode);
  hazardPerSec *= 0.65 + Math.max(0, 97 - driver.consistency) * 0.035;

  const pStep = 1 - Math.exp(-Math.min(0.1, hazardPerSec) * Math.max(0.01, dtSec));
  if (rng.next() >= pStep) return null;

  const side: -1 | 1 = rng.next() < 0.5 ? -1 : 1;
  const parkMag = isStreet ? 4.45 : 6.9;
  const roll = rng.next();
  const canCrashOut = activeDnfCount < 4;

  // Barrier crash (higher on Monaco or aquaplaning slicks)
  const wallProb = isStreet ? 0.24 : wrongTyresInRain ? 0.18 : 0.1;
  if (canCrashOut && roll < wallProb) {
    const reason = wrongTyresInRain
      ? 'aquaplaning con neumáticos lisos'
      : overCliff
        ? 'pérdida de agarre por desgaste extremo'
        : 'pérdida de control en la frenada';
    return {
      incident: {
        kind: 'CRASH',
        startedAt: elapsedTime,
        durationSec: 2.6,
        side,
        parkLane: side * parkMag,
        spinRad: side * rng.range(1.4, 3.0),
      },
      damageAdd: 100,
      wearAdd: 0,
      dnf: true,
      deployFlag: isStreet || rng.next() < 0.65 ? 'SC' : 'VSC',
      title: `ACCIDENTE CONTRA EL MURO — ${car.code}`,
      message: `${car.name} sufre ${reason} e impacta contra las barreras. Abandono inmediato.`,
      severity: 'critical',
    };
  }

  if (roll < wallProb + 0.34) {
    return {
      incident: {
        kind: 'SPIN',
        startedAt: elapsedTime,
        durationSec: 5.0,
        side,
        parkLane: side * (isStreet ? 3.4 : 5.2),
        spinRad: side * rng.range(Math.PI * 1.1, Math.PI * 1.9),
      },
      damageAdd: isStreet ? Math.round(rng.range(16, 30)) : Math.round(rng.range(0, 12)),
      wearAdd: 9,
      dnf: false,
      deployFlag: null,
      title: `Salida de pista y trompo — ${car.code}`,
      message: `${car.code} pierde la parte trasera en curva${wrongTyresInRain ? ' sobre pista mojada' : ''}, trompea en la escapatoria y logra reincorporarse.`,
      severity: 'warning',
    };
  }

  return {
    incident: {
      kind: 'LOCKUP',
      startedAt: elapsedTime,
      durationSec: 2.4,
      side,
      parkLane: side * (isStreet ? 2.5 : 3.7),
      spinRad: side * 0.14,
    },
    damageAdd: 0,
    wearAdd: 6,
    dnf: false,
    deployFlag: null,
    title: `Bloqueo de frenos — ${car.code}`,
    message: `${car.code} bloquea el neumático delantero en la frenada, se pasa largo en el vértice y plano en la goma (+6% desgaste).`,
    severity: 'warning',
  };
}
