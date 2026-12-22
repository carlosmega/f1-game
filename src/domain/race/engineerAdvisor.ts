import { getCircuitById } from '../circuits/circuits';
import { COMPOUND_SPECS } from '../physics/physics';
import { findTeam } from '../roster/roster';
import { justStopped, marginIfPitNow, radioRecord, wallStyleOf } from '../strategy/rivalWall';
import { needsSecondCompound, TYRE_RULE_PENALTY_SEC } from './tyreRule';
import type {
  CarState,
  DriverStrategyCommand,
  RaceState,
  TyreCompound,
} from '../types';

export type AdviceSeverity = 'critical' | 'warning' | 'opportunity' | 'info' | 'ok';

export interface EngineerAdvice {
  id: string;
  severity: AdviceSeverity;
  driverId: string;
  driverCode: string;
  title: string;
  reason: string;
  /** Optional 1-click tactical fix button shown right inside the coach banner. */
  actionLabel?: string;
  actionPatch?: Partial<DriverStrategyCommand>;
  /** Optional: switch focus to the other teammate who needs attention. */
  switchDriverId?: string;
}

function chooseOptimalNextCompound(car: CarState, state: RaceState): TyreCompound {
  if (state.trackWetness >= 54) return 'WET';
  if (state.trackWetness >= 18) return 'INTER';
  const lapsLeft = Math.max(1, state.totalLaps - car.lap);
  const preferred: TyreCompound =
    lapsLeft <= 10 ? 'SOFT' : lapsLeft <= 20 ? 'MEDIUM' : 'HARD';
  // Respect FIA 2-dry-compounds rule when possible
  if (
    car.usedDryCompounds.length < 2 &&
    car.usedDryCompounds.includes(preferred)
  ) {
    return preferred === 'HARD' ? 'MEDIUM' : 'HARD';
  }
  return preferred;
}

/** The answer to a rival's stop, or to a stop called on the radio, near this car. */
function duelAdvice(car: CarState, state: RaceState): EngineerAdvice | null {
  const lapsLeft = state.totalLaps - car.lap;
  if (
    state.flag !== 'GREEN' ||
    state.trackWetness > 10 ||
    car.strategy.pitRequested ||
    car.tyreAge < 6 ||
    lapsLeft < 4
  ) {
    return null;
  }
  const circuit = getCircuitById(state.circuitId);
  const crew = findTeam(state.roster, car.teamId).pitCrewTime;
  const base = { driverId: car.driverId, driverCode: car.code };
  const rec = chooseOptimalNextCompound(car, state);
  const box = {
    actionLabel: `Responder: Box (${COMPOUND_SPECS[rec].shortLabel})`,
    actionPatch: { nextCompound: rec, pitRequested: true },
  };

  // Someone behind has just stopped: does it get past if I answer now?
  let threat: { rival: CarState; margin: number } | null = null;
  for (const rival of state.cars) {
    if (rival.teamId === car.teamId || rival.dnf || rival.finished) continue;
    if (!justStopped(rival) || rival.totalProgress >= car.totalProgress) continue;
    const margin = marginIfPitNow(car, rival, circuit, crew);
    if (margin < -3 || margin > 4) continue;
    if (!threat || Math.abs(margin) < Math.abs(threat.margin)) threat = { rival, margin };
  }
  if (threat) {
    const { rival, margin } = threat;
    const sec = Math.abs(margin).toFixed(1).replace('.', ',');
    const worn = car.tyreWear > COMPOUND_SPECS[car.compound].cliffWear - 15;
    return margin >= 0
      ? {
          ...base,
          id: 'undercut-answer',
          severity: 'warning',
          title: `${rival.code} ya paró: responde ahora`,
          reason: `Si respondes en esta vuelta, sales unos ${sec} s por delante. Cada vuelta que esperes le das más ventaja con goma fresca.`,
          ...box,
        }
      : {
          ...base,
          id: 'undercut-lost',
          severity: 'info',
          title: `${rival.code} te gana la posición en boxes`,
          reason: worn
            ? `Si paras ahora sales unos ${sec} s por detrás, pero tus gomas ya están gastadas: esperar te cuesta más.`
            : `Si paras ahora sales unos ${sec} s por detrás. Mejor alarga la tanda: al final tendrás goma más fresca para atacar.`,
          ...(worn ? box : {}),
        };
  }

  // A stop overheard on the radio this lap. The engineer only knows how that wall behaves.
  const call = state.chronicle?.calls.findLast((c) => {
    if (!c.onRadio || c.targetId !== car.driverId || c.fooled !== undefined) return false;
    const rival = state.cars.find((r) => r.driverId === c.driverId);
    return rival !== undefined && rival.lap === c.lap && !rival.inPitLane;
  });
  if (call) {
    const rival = state.cars.find((r) => r.driverId === call.driverId)!;
    const { heard, bluffs } = radioRecord(state, call.teamId);
    const history =
      heard === 0
        ? 'Es la primera vez que los oímos hoy.'
        : `Hoy ${bluffs} de ${heard} avisos fueron amagos.`;
    return {
      ...base,
      id: 'radio-box',
      severity: 'warning',
      title: `Radio de ${rival.code}: «box esta vuelta»`,
      reason: `Puede ser un amago. Su muro: ${wallStyleOf(call.teamId).hint} ${history}`,
      ...box,
      actionLabel: `Adelantarme: Box (${COMPOUND_SPECS[rec].shortLabel})`,
    };
  }
  return null;
}

/**
 * Evaluates the live race state for a rookie/pit-wall player and returns the single
 * highest-priority Race Engineer diagnosis + optional 1-click tactical fix.
 */
export function evaluateEngineerAdvice(
  state: RaceState,
  selectedDriverId: string
): EngineerAdvice | null {
  const playerCars = state.cars.filter((c) => c.isPlayer);
  if (playerCars.length === 0) return null;

  const car =
    playerCars.find((c) => c.driverId === selectedDriverId) ?? playerCars[0];
  const teammate = playerCars.find((c) => c.driverId !== car.driverId);

  if (state.status === 'PRE_RACE') {
    return {
      id: 'pre-race-tip',
      severity: 'info',
      driverId: car.driverId,
      driverCode: car.code,
      title: 'Consejo de salida',
      reason:
        'Antes de largar puedes mejorar tu monoplaza en Ingeniería (arriba) o ajustar gomas en Garaje 3D. Al iniciar, deja Aero en AUTO Z/X y vigila la temperatura de gomas.',
    };
  }

  if (state.status === 'FINISHED') {
    return {
      id: 'post-race-tip',
      severity: 'ok',
      driverId: car.driverId,
      driverCode: car.code,
      title: 'Carrera finalizada — Premio recibido',
      reason:
        'Ganaste presupuesto y horas de Túnel de Viento para tu equipo. Entra a Ingeniería antes del próximo GP para mejorar tu auto.',
    };
  }

  if (car.dnf) {
    if (teammate && !teammate.dnf) {
      return {
        id: 'car-dnf-switch',
        severity: 'warning',
        driverId: car.driverId,
        driverCode: car.code,
        title: `${car.code} fuera de carrera (DNF)`,
        reason: `Cambia la atención a ${teammate.code} (P${teammate.position}) para rescatar puntos del equipo.`,
        actionLabel: `Ver a ${teammate.code}`,
        switchDriverId: teammate.driverId,
      };
    }
    return null;
  }

  const spec = COMPOUND_SPECS[car.compound];
  const lifePct = Math.max(0, Math.round(100 - car.tyreWear));
  const lapsLeft = Math.max(0, state.totalLaps - car.lap);

  // 1. Currently in pit lane — reassure player why positions drop temporarily!
  if (car.inPitLane) {
    return {
      id: 'in-pit-reassure',
      severity: 'info',
      driverId: car.driverId,
      driverCode: car.code,
      title: `${car.code} en Boxes (caída temporal normal)`,
      reason:
        'Parar cuesta ~20-23s y te hace bajar varios puestos de golpe, pero saldrás con goma nueva más rápida y recuperarás posiciones cuando los rivales paren.',
    };
  }

  // 2. CRITICAL: Wrong compound for wet/dry track (huge time loss — +3 to +10s/lap!)
  if (!spec.isWet && state.trackWetness >= 22 && !car.strategy.pitRequested && lapsLeft >= 2) {
    const rec = state.trackWetness >= 54 ? 'WET' : 'INTER';
    return {
      id: 'wrong-tyre-wet',
      severity: 'critical',
      driverId: car.driverId,
      driverCode: car.code,
      title: `¡Lluvia (${Math.round(state.trackWetness)}%) con slicks!`,
      reason: `${car.code} está perdiendo varios segundos por vuelta por falta de agarre en mojado. Cambia ya a ${COMPOUND_SPECS[rec].label}.`,
      actionLabel: `Pedir Box (${COMPOUND_SPECS[rec].shortLabel})`,
      actionPatch: { nextCompound: rec, pitRequested: true },
    };
  }
  if (spec.isWet && state.trackWetness <= 10 && !car.strategy.pitRequested && lapsLeft >= 2) {
    const rec = chooseOptimalNextCompound(car, state);
    return {
      id: 'wrong-tyre-dry',
      severity: 'critical',
      driverId: car.driverId,
      driverCode: car.code,
      title: 'Pista seca con gomas de lluvia',
      reason: `${car.code} está sobrecalentando las ${spec.label} en seco y perdiendo mucho ritmo. Pasa a slicks (${COMPOUND_SPECS[rec].label}).`,
      actionLabel: `Pedir Box (${COMPOUND_SPECS[rec].shortLabel})`,
      actionPatch: { nextCompound: rec, pitRequested: true },
    };
  }

  // 2b. The two-compound rule, while there is still time to comply
  if (needsSecondCompound(state, car) && lapsLeft >= 1 && lapsLeft <= 8 && !car.strategy.pitRequested) {
    const rec = chooseOptimalNextCompound(car, state);
    const cost =
      state.difficulty === 'ROOKIE' ? `${TYRE_RULE_PENALTY_SEC} s de sanción` : 'la descalificación';
    return {
      id: 'two-compounds',
      severity: lapsLeft <= 3 ? 'critical' : 'warning',
      driverId: car.driverId,
      driverCode: car.code,
      title:
        lapsLeft === 1
          ? '¡Última vuelta para parar!'
          : `Falta usar otro compuesto (quedan ${lapsLeft} vueltas)`,
      reason: `En seco es obligatorio usar dos compuestos distintos. Si ${car.code} no para, le cuesta ${cost}.`,
      actionLabel: `Pedir Box (${COMPOUND_SPECS[rec].shortLabel})`,
      actionPatch: { nextCompound: rec, pitRequested: true },
    };
  }

  // 3. CRITICAL: Tyre cliff reached or imminent (main reason cars suddenly plummet!)
  if (car.tyreWear >= spec.cliffWear - 4 && !car.strategy.pitRequested && lapsLeft >= 2) {
    const rec = chooseOptimalNextCompound(car, state);
    const overCliff = car.tyreWear >= spec.cliffWear;
    return {
      id: 'tyre-cliff',
      severity: 'critical',
      driverId: car.driverId,
      driverCode: car.code,
      title: overCliff
        ? `¡Gomas destruidas (${lifePct}% vida)!`
        : `Gomas al límite (${lifePct}% vida)`,
      reason: overCliff
        ? `${car.code} cayó en el "precipicio" de agarre y pierde +2 a +4s/v (por eso te rebasan rápido). Entra a boxes ahora.`
        : `Las ${spec.label} están por perder agarre drásticamente. Programa parada con ${COMPOUND_SPECS[rec].label}.`,
      actionLabel: `Pedir Box (${COMPOUND_SPECS[rec].shortLabel})`,
      actionPatch: { nextCompound: rec, pitRequested: true },
    };
  }

  // 4. OPPORTUNITY: Cheap pit stop under Safety Car or VSC (~48% less time lost!)
  if (
    (state.flag === 'SC' || state.flag === 'VSC') &&
    car.tyreWear >= 26 &&
    !car.strategy.pitRequested &&
    lapsLeft >= 3
  ) {
    const rec = chooseOptimalNextCompound(car, state);
    return {
      id: 'sc-free-stop',
      severity: 'opportunity',
      driverId: car.driverId,
      driverCode: car.code,
      title: `¡Oportunidad de ${state.flag}! Parada barata`,
      reason:
        'Con el pelotón lento pierdes ~10s menos al parar en boxes. Aprovecha para montar gomas frescas sin caer tantos lugares.',
      actionLabel: `Box en ${state.flag} (${COMPOUND_SPECS[rec].shortLabel})`,
      actionPatch: { nextCompound: rec, pitRequested: true },
    };
  }

  // 5. CRITICAL: Severe front-wing damage slowing the car every lap
  if ((car.damage ?? 0) >= 25 && !car.strategy.pitRequested && lapsLeft >= 4) {
    const rec = chooseOptimalNextCompound(car, state);
    return {
      id: 'wing-damage',
      severity: 'critical',
      driverId: car.driverId,
      driverCode: car.code,
      title: `Alerón dañado (${Math.round(car.damage ?? 0)}%)`,
      reason: `${car.code} pierde más de 1s por vuelta por falta de carga aerodinámica. Entra a boxes para reparar alerón y cambiar gomas.`,
      actionLabel: `Box + Reparar (${COMPOUND_SPECS[rec].shortLabel})`,
      actionPatch: { nextCompound: rec, pitRequested: true },
    };
  }

  // 5b. The duel with the walls around: it only lasts a lap or two
  const duel = duelAdvice(car, state);
  if (duel) return duel;

  // 6. WARNING: Aero X-Mode forced manually (hurts corners & overheats tyres!)
  if (car.strategy.aeroMode === 'X_MODE') {
    return {
      id: 'aero-x-forced',
      severity: 'warning',
      driverId: car.driverId,
      driverCode: car.code,
      title: 'Aero Modo X forzado en curvas',
      reason:
        'Mantener Modo X fuera de rectas hace deslizar el auto (+0.9s/v y +38% desgaste). Usa AUTO Z/X para que abra solo en rectas.',
      actionLabel: 'Poner Aero AUTO',
      actionPatch: { aeroMode: 'AUTO' },
    };
  }

  // 7. WARNING: Tyre overheating (especially on ATTACK / PUSH)
  if (car.tyreTemp > spec.optTempMax + 1.5 && car.strategy.paceMode !== 'CONSERVE') {
    return {
      id: 'tyre-overheat',
      severity: 'warning',
      driverId: car.driverId,
      driverCode: car.code,
      title: `Sobrecalentamiento (${Math.round(car.tyreTemp)}°C)`,
      reason: `Superaste el límite óptimo (${spec.optTempMax}°C): las gomas se degradan rápido y pierden tracción. Baja el ritmo para enfriarlas.`,
      actionLabel: 'Ritmo: Conservar',
      actionPatch: { paceMode: 'CONSERVE' },
    };
  }

  // 8. WARNING: ERS Deploy with empty battery (actually costs pace!)
  if (car.strategy.ersMode === 'DEPLOY' && car.batteryPct <= 14) {
    return {
      id: 'ers-empty',
      severity: 'warning',
      driverId: car.driverId,
      driverCode: car.code,
      title: `Batería ERS agotada (${Math.round(car.batteryPct)}%)`,
      reason:
        'Sin carga eléctrica en modo Desplegar pierdes +0.25s/v en rectas. Cambia a Recarga unas vueltas para recuperar potencia.',
      actionLabel: 'ERS: Recarga',
      actionPatch: { ersMode: 'RECHARGE', overrideArmed: false },
    };
  }

  // 8b. WARNING: Low fuel while pushing rich fuel mixture
  const estLapsLeft = Math.max(1, state.totalLaps - car.lap + 1);
  const fuelPerLap = (state.raceFormat === 'SPRINT' ? 26 : 74) / Math.max(1, state.totalLaps);
  if (
    car.fuelKg < estLapsLeft * fuelPerLap * 0.88 &&
    (car.strategy.fuelMode ?? 'BALANCED') !== 'SAVE' &&
    lapsLeft >= 2
  ) {
    return {
      id: 'fuel-low',
      severity: 'warning',
      driverId: car.driverId,
      driverCode: car.code,
      title: `Combustible justo (${car.fuelKg.toFixed(1)} kg)`,
      reason: `${car.code} consume más rápido de lo proyectado. Activa Ahorro (Lift & Coast) unas vueltas para no quedarte sin potencia al final.`,
      actionLabel: 'Combustible: Ahorro',
      actionPatch: { fuelMode: 'SAVE' },
    };
  }

  // 9. OPPORTUNITY: Manual Override 350kW available to overtake car ahead!
  if (
    car.overrideAvailable &&
    !car.strategy.overrideArmed &&
    car.batteryPct >= 28 &&
    state.flag === 'GREEN'
  ) {
    return {
      id: 'override-ready',
      severity: 'opportunity',
      driverId: car.driverId,
      driverCode: car.code,
      title: '¡Rival a menos de 1.0s — Override listo!',
      reason: `${car.code} puede activar el impulso eléctrico de 350kW para atacar en la siguiente recta y ganar posición.`,
      actionLabel: 'Armar Override 350kW',
      actionPatch: { overrideArmed: true },
    };
  }

  // 10. Check if teammate needs urgent help while focused on car #1
  if (teammate && !teammate.dnf && !teammate.inPitLane && !teammate.strategy.pitRequested) {
    const tSpec = COMPOUND_SPECS[teammate.compound];
    if (teammate.tyreWear >= tSpec.cliffWear - 4 && lapsLeft >= 2) {
      return {
        id: 'teammate-cliff',
        severity: 'warning',
        driverId: teammate.driverId,
        driverCode: teammate.code,
        title: `¡Atención a ${teammate.code} (P${teammate.position})!`,
        reason: `Tu segundo piloto tiene las gomas al ${Math.max(0, Math.round(100 - teammate.tyreWear))}% de vida y podría desplomarse si no entra a boxes.`,
        actionLabel: `Ir a ${teammate.code}`,
        switchDriverId: teammate.driverId,
      };
    }
  }

  // 11. Recently pitted explanation (if car has pitted and is currently behind cars on older tyres)
  if (car.pitStops > 0 && car.tyreAge <= 2 && car.position > 6) {
    const rivalsUnpittedAhead = state.cars.filter(
      (c) => !c.dnf && c.position < car.position && c.pitStops < car.pitStops
    ).length;
    if (rivalsUnpittedAhead >= 3) {
      return {
        id: 'post-pit-undercut',
        severity: 'info',
        driverId: car.driverId,
        driverCode: car.code,
        title: `Estrategia en curso (P${car.position} provisional)`,
        reason: `Hay ${rivalsUnpittedAhead} rivales delante que aún no paran en boxes. Aprovecha tus gomas nuevas en aire limpio para hacerles undercut.`,
      };
    }
  }

  // 12. All good — calm live coaching readout
  const tempStatus =
    car.tyreTemp < spec.optTempMin
      ? 'gomas algo frías (puedes Empujar)'
      : 'gomas en temperatura ideal';
  return {
    id: 'all-good',
    severity: 'ok',
    driverId: car.driverId,
    driverCode: car.code,
    title: `${car.code} P${car.position} · Ritmo estable`,
    reason: `${spec.label} al ${lifePct}% de vida (${Math.round(car.tyreTemp)}°C, ${tempStatus}). Batería ERS al ${Math.round(car.batteryPct)}%.`,
  };
}
