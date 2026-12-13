import { getCircuitById } from '../circuits/circuits';
import { COMPOUND_SPECS } from '../physics/physics';
import { findTeam } from '../roster/roster';
import type {
  CircuitCarSetup,
  CircuitDefinition,
  EngineeringState,
  Roster,
  TeamDefinition,
  UpgradeDepartmentId,
  UpgradeDepartmentSpec,
  WindTunnelSimulationResult,
  WingSetupLevel,
} from '../types';

export const UPGRADE_DEPARTMENTS: UpgradeDepartmentSpec[] = [
  {
    id: 'floor',
    name: 'Fondo Plano (Efecto Suelo)',
    shortName: 'Fondo Plano',
    tagline: 'Ritmo puro en todo el circuito',
    description:
      'Rediseña los túneles Venturi bajo el chasis para generar carga estable sin penalizar velocidad punta.',
    rookieTip:
      'La mejora más versátil: reduce el tiempo por vuelta en cualquier pista (rápida o lenta).',
    maxLevel: 5,
    baseCostM: 3.2,
    costStepM: 1.4,
    baseWindTunnelHours: 8,
    boostWindTunnelHours: 14,
    paceDeltaPerLevel: -0.12,
    aeroDeltaPerLevel: 0.005,
    ersDeltaPerLevel: 0,
    tyreWearDeltaPerLevel: -0.004,
    pitCrewDeltaPerLevel: 0,
  },
  {
    id: 'aero',
    name: 'Alerones Activos Z/X (Túnel de Viento)',
    shortName: 'Aero Z/X',
    tagline: 'Más velocidad en recta y agarre en curva',
    description:
      'Optimiza el perfil de los flaps móviles 2026 para recortar drag en Modo X y sellar carga en Modo Z.',
    rookieTip:
      'Ideal para pistas con rectas largas (Monza, México, Spa) o curvas rápidas (Silverstone).',
    maxLevel: 5,
    baseCostM: 2.8,
    costStepM: 1.2,
    baseWindTunnelHours: 10,
    boostWindTunnelHours: 16,
    paceDeltaPerLevel: -0.04,
    aeroDeltaPerLevel: 0.026,
    ersDeltaPerLevel: 0,
    tyreWearDeltaPerLevel: 0,
    pitCrewDeltaPerLevel: 0,
  },
  {
    id: 'powerUnit',
    name: 'Unidad de Potencia & MGU-K 350kW',
    shortName: 'Motor / ERS',
    tagline: 'Mayor cosecha eléctrica y Override letal',
    description:
      'Mejora la eficiencia térmica del motor híbrido y la recuperación eléctrica para desplegar más potencia al atacar.',
    rookieTip:
      'Hace que la batería ERS se recargue más rápido y que el botón Override sea mucho más efectivo para rebasar.',
    maxLevel: 5,
    baseCostM: 3.0,
    costStepM: 1.3,
    baseWindTunnelHours: 4,
    boostWindTunnelHours: 8,
    paceDeltaPerLevel: -0.05,
    aeroDeltaPerLevel: 0,
    ersDeltaPerLevel: 0.03,
    tyreWearDeltaPerLevel: 0,
    pitCrewDeltaPerLevel: 0,
  },
  {
    id: 'suspension',
    name: 'Suspensión y Refrigeración de Gomas',
    shortName: 'Suspensión',
    tagline: 'Stints más largos y menos sobrecalentamiento',
    description:
      'Refina la cinemática de suspensión y ductos de freno para proteger las llantas del desgaste y evitar el precipicio.',
    rookieTip:
      '¡Clave para principiantes! Te permite hacer stints más largos y evitar caídas bruscas de rendimiento por desgaste.',
    maxLevel: 5,
    baseCostM: 2.4,
    costStepM: 1.0,
    baseWindTunnelHours: 5,
    boostWindTunnelHours: 10,
    paceDeltaPerLevel: -0.02,
    aeroDeltaPerLevel: 0,
    ersDeltaPerLevel: 0,
    tyreWearDeltaPerLevel: -0.032,
    pitCrewDeltaPerLevel: 0,
  },
  {
    id: 'pitCrew',
    name: 'Equipo de Boxes y Gatos Rápidos',
    shortName: 'Pit Crew',
    tagline: 'Paradas más rápidas para ganar en boxes',
    description:
      'Entrenamiento de mecánicos y nuevas pistolas neumáticas para recortar décimas vitales en cada parada.',
    rookieTip:
      'Económica y muy útil para ganar posiciones haciendo "undercut" (parar antes que el rival).',
    maxLevel: 5,
    baseCostM: 1.6,
    costStepM: 0.7,
    baseWindTunnelHours: 0,
    boostWindTunnelHours: 4,
    paceDeltaPerLevel: 0,
    aeroDeltaPerLevel: 0,
    ersDeltaPerLevel: 0,
    tyreWearDeltaPerLevel: 0,
    pitCrewDeltaPerLevel: -0.11,
  },
];

export const DEPARTMENT_BY_ID: Record<UpgradeDepartmentId, UpgradeDepartmentSpec> =
  Object.fromEntries(UPGRADE_DEPARTMENTS.map((d) => [d.id, d])) as Record<
    UpgradeDepartmentId,
    UpgradeDepartmentSpec
  >;

export function createDefaultEngineeringState(): EngineeringState {
  return {
    budgetM: 18.0,
    windTunnelHours: 40,
    cfdTokens: 20,
    upgrades: {
      floor: { level: 0, windTunnelBoosted: 0 },
      aero: { level: 0, windTunnelBoosted: 0 },
      powerUnit: { level: 0, windTunnelBoosted: 0 },
      suspension: { level: 0, windTunnelBoosted: 0 },
      pitCrew: { level: 0, windTunnelBoosted: 0 },
    },
    setup: {
      wingSetup: 0,
      coolingSetup: 0,
    },
    totalUpgradesInstalled: 0,
    history: [],
  };
}

/** Ensures legacy SeasonSaveData records without `engineering` get a fresh state cleanly. */
export function normalizeEngineeringState(state?: EngineeringState): EngineeringState {
  if (!state) return createDefaultEngineeringState();
  const base = createDefaultEngineeringState();
  return {
    ...base,
    ...state,
    upgrades: {
      ...base.upgrades,
      ...state.upgrades,
    },
    setup: {
      ...base.setup,
      ...state.setup,
    },
    history: Array.isArray(state.history) ? state.history : [],
  };
}

export function getUpgradeCost(
  departmentId: UpgradeDepartmentId,
  currentLevel: number,
  useWindTunnelBoost: boolean
): { costM: number; windTunnelHours: number } {
  const spec = DEPARTMENT_BY_ID[departmentId];
  const costM = Number((spec.baseCostM + currentLevel * spec.costStepM).toFixed(1));
  const windTunnelHours = useWindTunnelBoost
    ? spec.boostWindTunnelHours
    : spec.baseWindTunnelHours;
  return { costM, windTunnelHours };
}

export function canAffordUpgrade(
  state: EngineeringState,
  departmentId: UpgradeDepartmentId,
  useWindTunnelBoost: boolean
): { ok: boolean; reason?: string; costM: number; windTunnelHours: number } {
  const spec = DEPARTMENT_BY_ID[departmentId];
  const prog = state.upgrades[departmentId];
  const { costM, windTunnelHours } = getUpgradeCost(departmentId, prog.level, useWindTunnelBoost);

  if (prog.level >= spec.maxLevel) {
    return { ok: false, reason: 'Nivel máximo alcanzado', costM, windTunnelHours };
  }
  if (state.budgetM + 1e-6 < costM) {
    return {
      ok: false,
      reason: `Faltan $${(costM - state.budgetM).toFixed(1)}M de presupuesto`,
      costM,
      windTunnelHours,
    };
  }
  if (state.windTunnelHours < windTunnelHours) {
    return {
      ok: false,
      reason: `Faltan ${windTunnelHours - state.windTunnelHours}h de Túnel de Viento`,
      costM,
      windTunnelHours,
    };
  }
  return { ok: true, costM, windTunnelHours };
}

/** Pure state transition: develops & installs the next upgrade level for a department. */
export function developUpgrade(
  state: EngineeringState,
  departmentId: UpgradeDepartmentId,
  useWindTunnelBoost: boolean,
  now = Date.now()
): EngineeringState {
  const check = canAffordUpgrade(state, departmentId, useWindTunnelBoost);
  if (!check.ok) return state;

  const prev = state.upgrades[departmentId];
  const nextLevel = prev.level + 1;
  return {
    ...state,
    budgetM: Number(Math.max(0, state.budgetM - check.costM).toFixed(2)),
    windTunnelHours: Math.max(0, state.windTunnelHours - check.windTunnelHours),
    upgrades: {
      ...state.upgrades,
      [departmentId]: {
        level: nextLevel,
        windTunnelBoosted: prev.windTunnelBoosted + (useWindTunnelBoost ? 1 : 0),
      },
    },
    totalUpgradesInstalled: state.totalUpgradesInstalled + 1,
    history: [
      {
        id: `upg-${departmentId}-${nextLevel}-${now}`,
        department: departmentId,
        level: nextLevel,
        usedWindTunnelBoost: useWindTunnelBoost,
        costM: check.costM,
        windTunnelHoursSpent: check.windTunnelHours,
        timestamp: now,
      },
      ...state.history.slice(0, 19),
    ],
  };
}

/** Updates circuit car setup (free between races). */
export function updateCarSetup(
  state: EngineeringState,
  patch: Partial<CircuitCarSetup>
): EngineeringState {
  return {
    ...state,
    setup: {
      ...state.setup,
      ...patch,
    },
  };
}

/**
 * Awards post-race prize money & FIA ATR wind tunnel hours when a Grand Prix finishes.
 * Mirrors real F1 ATR sliding scale: teams lower in the race get slightly more wind tunnel hours to catch up.
 */
export function awardPostRaceEngineeringResources(
  state: EngineeringState,
  playerResults: Array<{ position: number; points: number }>
): { nextState: EngineeringState; earnedBudgetM: number; earnedWindTunnelHours: number } {
  const totalPoints = playerResults.reduce((sum, r) => sum + r.points, 0);
  const bestPos =
    playerResults.length > 0 ? Math.min(...playerResults.map((r) => r.position)) : 12;

  // Base sponsor payout $2.6M + performance bonus from points & podiums
  const earnedBudgetM = Number((2.6 + totalPoints * 0.14 + (bestPos <= 3 ? 1.0 : 0)).toFixed(1));
  // Real F1 ATR sliding scale: P1-P3 gets 16h, midfield 20h, backmarkers 24h
  const earnedWindTunnelHours = bestPos <= 3 ? 16 : bestPos <= 8 ? 20 : 24;

  return {
    earnedBudgetM,
    earnedWindTunnelHours,
    nextState: {
      ...state,
      budgetM: Number((state.budgetM + earnedBudgetM).toFixed(2)),
      windTunnelHours: Math.min(80, state.windTunnelHours + earnedWindTunnelHours),
      cfdTokens: Math.min(40, state.cfdTokens + 10),
    },
  };
}

/** Ideal wing setup level (-2 low drag .. +2 high downforce) for a given circuit profile. */
export function recommendedWingForCircuit(circuit: CircuitDefinition): WingSetupLevel {
  if (circuit.straightRatio >= 0.66) return -2; // Monza
  if (circuit.straightRatio >= 0.57) return -1; // Mexico / Spa
  if (circuit.straightRatio <= 0.34) return 2; // Monaco
  if (circuit.straightRatio <= 0.48) return 1; // Silverstone
  return 0; // Interlagos / balanced
}

/** Returns true when engineering has zero upgrades and neutral setup (fast no-op for golden tests). */
export function isDefaultEngineering(state?: EngineeringState): boolean {
  if (!state) return true;
  if (state.setup.wingSetup !== 0 || state.setup.coolingSetup !== 0) return false;
  return UPGRADE_DEPARTMENTS.every((d) => (state.upgrades[d.id]?.level ?? 0) === 0);
}

/**
 * Computes the effective upgraded TeamDefinition for a specific circuit.
 * Pure & deterministic — used by both the Wind Tunnel Simulator and live race startup.
 */
export function applyEngineeringToTeam(
  baseTeam: TeamDefinition,
  engineering: EngineeringState | undefined,
  circuit: CircuitDefinition
): TeamDefinition {
  if (!engineering || isDefaultEngineering(engineering)) return baseTeam;

  let paceDelta = baseTeam.carPaceDelta;
  let aeroEfficiency = baseTeam.aeroEfficiency;
  let ersEfficiency = baseTeam.ersEfficiency;
  let tyreWearFactor = baseTeam.tyreWearFactor;
  let pitCrewTime = baseTeam.pitCrewTime;

  for (const spec of UPGRADE_DEPARTMENTS) {
    const prog = engineering.upgrades[spec.id];
    if (!prog || prog.level <= 0) continue;
    // Standard levels = 1.0x; Wind Tunnel Pro boosted levels = 1.25x effectiveness!
    const effectiveLevels = prog.level + prog.windTunnelBoosted * 0.25;
    paceDelta += spec.paceDeltaPerLevel * effectiveLevels;
    aeroEfficiency += spec.aeroDeltaPerLevel * effectiveLevels;
    ersEfficiency += spec.ersDeltaPerLevel * effectiveLevels;
    tyreWearFactor += spec.tyreWearDeltaPerLevel * effectiveLevels;
    pitCrewTime += spec.pitCrewDeltaPerLevel * effectiveLevels;
  }

  // Circuit-specific Wing Setup effect relative to neutral (0):
  // Moving toward the circuit's ideal wing earns up to -0.18s/lap; moving away penalizes pace.
  const idealWing = recommendedWingForCircuit(circuit);
  const neutralMismatch = Math.abs(idealWing);
  const wingMismatch = Math.abs(engineering.setup.wingSetup - idealWing);
  if (wingMismatch < neutralMismatch) {
    paceDelta -= (neutralMismatch - wingMismatch) * 0.09;
  } else if (wingMismatch > neutralMismatch) {
    paceDelta += (wingMismatch - neutralMismatch) * 0.11;
  }

  // Higher wing slightly protects tyres through corners (less sliding), lower wing increases aero straight efficiency
  tyreWearFactor -= engineering.setup.wingSetup * 0.012;
  aeroEfficiency += engineering.setup.wingSetup < 0 ? 0.012 * Math.abs(engineering.setup.wingSetup) : 0;

  // Cooling / Suspension Setup trade-off:
  // +1 Extra Cooling = kinder on tyres (-7% wear), tiny aero drag (+0.07s/lap)
  // -1 Aggressive = tighter bodywork (-0.08s/lap), +8% tyre wear
  if (engineering.setup.coolingSetup === 1) {
    tyreWearFactor -= 0.065;
    paceDelta += 0.06;
  } else if (engineering.setup.coolingSetup === -1) {
    tyreWearFactor += 0.075;
    paceDelta -= 0.08;
  }

  return {
    ...baseTeam,
    carPaceDelta: Number(Math.max(-0.95, Math.min(2.0, paceDelta)).toFixed(3)),
    aeroEfficiency: Number(Math.max(0.88, Math.min(1.22, aeroEfficiency)).toFixed(3)),
    ersEfficiency: Number(Math.max(0.88, Math.min(1.22, ersEfficiency)).toFixed(3)),
    tyreWearFactor: Number(Math.max(0.72, Math.min(1.2, tyreWearFactor)).toFixed(3)),
    pitCrewTime: Number(Math.max(1.85, Math.min(3.5, pitCrewTime)).toFixed(2)),
  };
}

/** Applies the player's R&D upgrades & setup to the race Roster before starting a GP. */
export function applyEngineeringToRoster(
  roster: Roster,
  engineering: EngineeringState | undefined,
  playerTeamId: string,
  circuitId: string
): Roster {
  if (!engineering || isDefaultEngineering(engineering)) return roster;
  const circuit = getCircuitById(circuitId);
  return {
    ...roster,
    teams: roster.teams.map((t) =>
      t.id === playerTeamId ? applyEngineeringToTeam(t, engineering, circuit) : t
    ),
  };
}

/** Estimates a team's dry reference lap time on a specific circuit (for Wind Tunnel comparison). */
function estimateCircuitLapSec(team: TeamDefinition, circuit: CircuitDefinition): number {
  const xAeroGain = -0.38 * team.aeroEfficiency * circuit.straightRatio;
  const zAeroGain = -0.22 * team.aeroEfficiency * (1 - circuit.straightRatio);
  const ersBenefit = -(team.ersEfficiency - 1.0) * 0.7;
  return circuit.baseLapTimeSec + team.carPaceDelta + xAeroGain + zAeroGain + ersBenefit;
}

/**
 * Runs a virtual Wind Tunnel & Circuit Performance Simulation comparing the baseline car
 * against the player's upgraded/previewed engineering & setup configuration.
 */
export function simulateCarOnCircuit(params: {
  roster: Roster;
  playerTeamId: string;
  circuitId: string;
  engineering: EngineeringState;
}): WindTunnelSimulationResult {
  const { roster, playerTeamId, circuitId, engineering } = params;
  const circuit = getCircuitById(circuitId);
  const baseTeam = findTeam(roster, playerTeamId);
  const upgradedTeam = applyEngineeringToTeam(baseTeam, engineering, circuit);

  const baseLapTimeSec = Number(estimateCircuitLapSec(baseTeam, circuit).toFixed(3));
  const projectedLapTimeSec = Number(estimateCircuitLapSec(upgradedTeam, circuit).toFixed(3));
  const lapDeltaSec = Number((projectedLapTimeSec - baseLapTimeSec).toFixed(3));

  // Top speed model (km/h): scales with straightRatio, aero efficiency, and wing drag
  const baseTopSpeedKmh = Math.round(
    308 + circuit.straightRatio * 34 + (baseTeam.aeroEfficiency - 1) * 42
  );
  const wingSpeedDelta = -engineering.setup.wingSetup * 3.8;
  const puSpeedBonus = engineering.upgrades.powerUnit.level * 1.4;
  const projectedTopSpeedKmh = Math.round(
    308 +
      circuit.straightRatio * 34 +
      (upgradedTeam.aeroEfficiency - 1) * 46 +
      wingSpeedDelta +
      puSpeedBonus
  );

  // Downforce & drag indices (0..100) for Wind Tunnel visualization
  const downforceIndex = Math.max(
    25,
    Math.min(
      100,
      Math.round(
        56 +
          engineering.upgrades.floor.level * 5.5 +
          engineering.upgrades.aero.level * 4.5 +
          engineering.setup.wingSetup * 7
      )
    )
  );
  const dragIndex = Math.max(
    20,
    Math.min(
      95,
      Math.round(
        52 +
          engineering.setup.wingSetup * 9 -
          engineering.upgrades.aero.level * 3.2 +
          (engineering.setup.coolingSetup === 1 ? 4 : engineering.setup.coolingSetup === -1 ? -3 : 0)
      )
    )
  );

  // Estimated laps on Medium tyres before hitting performance cliff
  const medSpec = COMPOUND_SPECS.MEDIUM;
  const baseWearPerLap = medSpec.mechWearPerLap * circuit.tyreStress * baseTeam.tyreWearFactor;
  const projWearPerLap = medSpec.mechWearPerLap * circuit.tyreStress * upgradedTeam.tyreWearFactor;
  const baseTyreLifeMediumLaps = Math.max(5, Math.round(medSpec.cliffWear / baseWearPerLap));
  const tyreLifeMediumLaps = Math.max(5, Math.round(medSpec.cliffWear / projWearPerLap));

  // Rank player's car among all 10 teams on this specific circuit
  const rankTeam = (target: TeamDefinition) => {
    const times = roster.teams
      .map((t) => ({
        id: t.id,
        time: estimateCircuitLapSec(t.id === playerTeamId ? target : t, circuit),
      }))
      .sort((a, b) => a.time - b.time);
    return times.findIndex((t) => t.id === playerTeamId) + 1;
  };

  const baseTeamRank = rankTeam(baseTeam);
  const projectedTeamRank = rankTeam(upgradedTeam);

  const idealWing = recommendedWingForCircuit(circuit);
  const diff = engineering.setup.wingSetup - idealWing;
  const setupSuitability =
    diff === 0 ? 'OPTIMAL' : Math.abs(diff) === 1 ? 'GOOD' : 'MISMATCH';

  const wingLabel = (w: WingSetupLevel) =>
    w === -2
      ? 'Muy Baja (-2)'
      : w === -1
        ? 'Baja (-1)'
        : w === 0
          ? 'Equilibrada (0)'
          : w === 1
            ? 'Alta (+1)'
            : 'Máxima (+2)';

  const setupFeedback =
    setupSuitability === 'OPTIMAL'
      ? `¡Puesta a punto ideal para ${circuit.city}! Ganancia extra de -0.14s/v por balance aerodinámico.`
      : diff > 0
        ? `Demasiada carga aerodinámica para ${circuit.city}: pierdes velocidad en recta. Recomendado: Ala ${wingLabel(idealWing)}.`
        : `Poca carga aerodinámica para ${circuit.city}: el auto derrapará en curvas. Recomendado: Ala ${wingLabel(idealWing)}.`;

  const aeroRecommendation =
    circuit.straightRatio >= 0.62
      ? `${circuit.city} tiene ${Math.round(circuit.straightRatio * 100)}% rectas: prioriza Alerones Z/X, Motor ERS y Ala Baja.`
      : circuit.tyreStress >= 1.2
        ? `${circuit.city} castiga mucho las llantas: prioriza Suspensión/Refrigeración y Refrigeración Alta.`
        : circuit.straightRatio <= 0.35
          ? `${circuit.city} es circuito lento y técnico: prioriza Fondo Plano y Ala Máxima (+2).`
          : `${circuit.city} es un trazado equilibrado: Fondo Plano y Aero Z/X te darán el mayor salto de ritmo.`;

  return {
    circuitId,
    baseLapTimeSec,
    projectedLapTimeSec,
    lapDeltaSec,
    baseTopSpeedKmh,
    projectedTopSpeedKmh,
    downforceIndex,
    dragIndex,
    tyreLifeMediumLaps,
    baseTyreLifeMediumLaps,
    pitStopSec: upgradedTeam.pitCrewTime,
    projectedTeamRank,
    baseTeamRank,
    setupSuitability,
    setupFeedback,
    aeroRecommendation,
  };
}
