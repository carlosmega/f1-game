import { getCircuitById, getTrackPointAt, gridSlotProgress, worldTrackLengthM } from '../circuits/circuits';
import {
  evaluateSoloMistake,
  evaluateWheelToWheelContact,
  INCIDENT_COOLDOWN_SEC,
  incidentPaceFactor,
  isIncidentExpired,
  WING_REPAIR_EXTRA_SEC,
} from './incidents';
import { launchPaceFactor, rollLaunchTraits, rollStartTiming } from './start';
import { COMPOUND_SPECS, evaluateCarPhysicsTick } from '../physics/physics';
import { SeededRNG } from '../rng';
import { findDriver, findTeam, normalizeRoster } from '../roster/roster';
import {
  SIM_CAR_WIDTH_M,
  findNearestAheadInCorridor,
  initialGridLane2D,
  stepLateralPhysics2D,
} from './lateralPhysics2D';
import { classificationProgress, stepCoolDown } from './coolDownLap';
import { getSimTrack2D } from './simTrack2D';
import { applyTyreRule, needsSecondCompound, TYRE_RULE_PENALTY_SEC } from './tyreRule';
import {
  decideRivalWall,
  isOverheard,
  PIT_CRAWL,
  PIT_FLAG_FACTOR,
  pitLossSec,
  slickFor,
} from '../strategy/rivalWall';
import type {
  CarState,
  CircuitDefinition,
  DifficultyLevel,
  DriverStrategyCommand,
  PassStyle,
  PitExitProjection,
  RaceEventLog,
  RaceFormat,
  RaceState,
  Roster,
  TyreCompound,
  WeatherCondition,
  WeatherForecastSlot,
} from '../types';

/** Closest following distance, centre to centre, in metres of the 3D world (~2.5 car lengths). */
const MIN_FOLLOW_M = 13;
/** Following distance right after the start, when the field is bunched up into turn 1. */
const MIN_FOLLOW_M_START = 8;
/** A move that hasn't completed in this many seconds is abandoned (the car drops back). */
const PASS_MAX_SEC = 8.5;
/**
 * A real overtake starts with the attacker pulling out of the slipstream. For this long after
 * committing it cannot close to less than PULL_OUT_GAP_M on the car ahead, so the 3D view has
 * time to move it aside before the cars are nose to tail (otherwise they are drawn inside each
 * other).
 */
const PULL_OUT_SEC = 0.95;
const PULL_OUT_GAP_M = 7;

/**
 * Longitudinal inertia (the slop-newyork / IDM idea): every pace rule above sets a
 * *desired* speed; the car's real speed then chases it with a short lag and F1-like
 * limits, so a pass, a tow or a check-up shows as a smooth surge or lift instead of a
 * jump. Behind another car the desired speed comes from a gap controller
 * (leader speed + gain × gap error), which starts easing off early rather than
 * clamping at the follow distance.
 */
const LONG_TAU_SEC = 0.35;
const LONG_TAU_BRAKE_SEC = 0.14;
const LONG_ACCEL_MAX = 14; // real m/s², about 1.4 g of traction
const LONG_BRAKE_MAX = 50; // real m/s², about 5 g of braking
const LONG_BRAKE_INCIDENT = 90;
const FOLLOW_GAIN = 1.2; // 1/s: how fast a car drops back when inside the follow distance
const FOLLOW_BRAKE = 22; // real m/s²: the braking a follower plans with when closing in
const FOLLOW_LOOKAHEAD_M = 70;
const HARD_GAP_M = 6.2;
const TOUCH_GAP_M = 4;

/** Within this many metres an attacker and its target count as side by side. */
const ALONGSIDE_M = 12;
/** Longitudinal distance within which a defender actively covers the inside line approaching a corner. */
const DEFEND_RANGE_M = 24;
/** Duration (s) of a blocked car's peek/feint before tucking back into the slipstream. */
const PEEK_DURATION_MIN = 1.25;
const PEEK_DURATION_MAX = 2.05;
/** Minimum cooldown (s) between consecutive peeks by the same car. */
const PEEK_COOLDOWN_SEC = 3.2;

/** True while `car` is attacking, or being attacked by, a car right alongside it. */
function isInWheelToWheelFight(ordered: CarState[], car: CarState, worldLenM: number): boolean {
  const near = (other: CarState) =>
    Math.abs(other.totalProgress - car.totalProgress) * worldLenM < ALONGSIDE_M && !other.inPitLane && !other.dnf;
  if (car.passTargetId) {
    const target = ordered.find((c) => c.driverId === car.passTargetId);
    if (target && near(target)) return true;
  }
  for (const other of ordered) {
    if (other.passTargetId === car.driverId && near(other)) return true;
  }
  return false;
}

/** Finds the closest active on-track car immediately ahead of `car` (skipping pit-lane, DNF, and finished cars). */
function findNearestOnTrackAhead(ordered: CarState[], car: CarState): CarState | null {
  for (let idx = car.position - 2; idx >= 0; idx--) {
    const cand = ordered[idx];
    if (cand && !cand.inPitLane && !cand.dnf && !cand.finished) {
      return cand;
    }
  }
  return null;
}

function applyLongitudinalInertia(
  car: CarState,
  ordered: CarState[],
  desiredDelta: number,
  o: {
    dtSec: number;
    worldLenM: number;
    realScale: number;
    followM: number;
    aheadDelta: Map<string, number>;
  }
): number {
  const { dtSec, worldLenM, realScale } = o;
  if (dtSec <= 0) return desiredDelta;
  let vDes = (desiredDelta * worldLenM) / dtSec;

  // Unified 2D car-following: only cars physically overlapping our lateral hull corridor
  // (1.74 m, matching CarLayout's holdBackOverlaps width) slow us down; cleanly side-by-side
  // cars (>= 1.74 m apart) never trigger false braking.
  const corridorHit = findNearestAheadInCorridor(ordered, car, worldLenM, SIM_CAR_WIDTH_M + 0.22);
  let ahead: CarState | null = corridorHit?.ahead ?? null;
  let gapM = corridorHit?.gapM ?? Infinity;

  // During the brief initial pull-out of a committed pass, respect the target if still aligned.
  if (!ahead && car.passTargetId && (car.passTimer ?? 0) < PULL_OUT_SEC) {
    const posAhead = findNearestOnTrackAhead(ordered, car);
    if (
      posAhead &&
      posAhead.driverId === car.passTargetId &&
      Math.abs((posAhead.simLane ?? 0) - (car.simLane ?? 0)) < SIM_CAR_WIDTH_M + 0.22
    ) {
      ahead = posAhead;
      gapM = (posAhead.totalProgress - car.totalProgress) * worldLenM;
    }
  }

  let aheadLeadV = 0;
  if (ahead && !ahead.incident) {
    if (gapM > -1 && gapM < FOLLOW_LOOKAHEAD_M) {
      const followM = car.passTargetId === ahead.driverId ? PULL_OUT_GAP_M : o.followM;
      const leadV = ((o.aheadDelta.get(ahead.driverId) ?? desiredDelta) * worldLenM) / dtSec;
      aheadLeadV = leadV;
      // Already overlapping (the pair is side by side after a pass): just do not gain.
      // Spare gap, minus what the speed lag will still eat up while closing.
      const closing = Math.max(0, (car.longSpeed ?? vDes) - leadV);
      const spare = gapM - followM - closing * LONG_TAU_BRAKE_SEC;
      // Close no faster than a firm brake can cancel within the spare gap (IDM-like
      // braking distance), and fall back gently when inside the follow distance.
      const brake = FOLLOW_BRAKE * o.realScale;
      // String-stable car-following: if already nose-to-tail side-by-side (< 2.7 m) simply do not gain;
      // if inside HARD_GAP_M (2.7..6.2 m) yield gently without ever cascading a pack down to 0 m/s.
      let vFollow: number;
      if (gapM < 2.7) {
        vFollow = leadV;
      } else if (gapM < HARD_GAP_M) {
        const backoff = Math.min(2.0, (HARD_GAP_M - gapM) * 0.45);
        vFollow = Math.max(leadV * 0.88, leadV - backoff);
      } else if (spare > 0) {
        vFollow = Math.max(0, leadV + Math.sqrt(2 * brake * spare));
      } else {
        vFollow = Math.max(leadV * 0.82, leadV + FOLLOW_GAIN * spare);
      }
      // Only ever slows the car: overtaking decisions stay with the pace rules above.
      if (vFollow < vDes) vDes = vFollow;
    }
  }

  const prevV = car.longSpeed;
  let v: number;
  if (prevV === undefined || !Number.isFinite(prevV)) {
    v = vDes;
  } else {
    // Drivers get on the brakes faster than the power comes in.
    const tau = vDes < prevV ? LONG_TAU_BRAKE_SEC : LONG_TAU_SEC;
    const lagged = prevV + (vDes - prevV) * (1 - Math.exp(-dtSec / tau));
    const up = LONG_ACCEL_MAX * realScale * dtSec;
    const down = (car.incident ? LONG_BRAKE_INCIDENT : LONG_BRAKE_MAX) * realScale * dtSec;
    v = Math.max(prevV - down, Math.min(prevV + up, lagged));
  }
  // Never drive into the car ahead (slop-newyork: ds = min(ds, gap - margin)).
  if (ahead && !ahead.incident && gapM >= HARD_GAP_M && gapM < FOLLOW_LOOKAHEAD_M) {
    const room = Math.max(0, aheadLeadV + (gapM - HARD_GAP_M) / dtSec);
    if (v > room) {
      const emergency =
        prevV === undefined ? 0 : prevV - LONG_BRAKE_INCIDENT * realScale * dtSec;
      const touch = Math.max(0, aheadLeadV + (gapM - TOUCH_GAP_M) / dtSec);
      v = Math.max(0, Math.min(Math.max(room, emergency), touch));
    }
  }
  car.longSpeed = v;
  return (v * dtSec) / worldLenM;
}

/** Active runners always classify ahead of DNF retirements (which order by distance covered). */
function compareCarsClassification(a: CarState, b: CarState): number {
  if (a.dnf !== b.dnf) return a.dnf ? 1 : -1;
  // Cars that have taken the flag are classified in the order they crossed the line, ahead
  // of everyone still racing; their cool-down lap never moves them.
  const ra = a.finishRank;
  const rb = b.finishRank;
  if (ra !== undefined || rb !== undefined) {
    if (ra === undefined) return 1;
    if (rb === undefined) return -1;
    return ra - rb;
  }
  return classificationProgress(b) - classificationProgress(a);
}

/** Gap in seconds between two classified cars, by the flag times when both have finished. */
function gapSeconds(ahead: CarState, car: CarState, refLap: number): number {
  if (ahead.finishTime !== undefined && car.finishTime !== undefined) {
    return Math.max(0, car.finishTime - ahead.finishTime);
  }
  return Math.max(0, (classificationProgress(ahead) - classificationProgress(car)) * refLap);
}

export const SPRINT_LAPS = 10;

export interface CreateRaceOptions {
  circuitId: string;
  playerTeamId: string;
  seed?: number;
  startingCompounds?: Record<string, TyreCompound>;
  forceWeather?: 'AUTO' | 'DRY' | 'MIXED' | 'WET';
  /** Teams & drivers to race with. Defaults to the official 2026 grid. */
  roster?: Roster;
  /** AI & tyre-wear difficulty (defaults to REALISTIC when omitted). */
  difficulty?: DifficultyLevel;
  /** Full GP or 10-lap Sprint shootout (defaults to GP when omitted). */
  raceFormat?: RaceFormat;
}

function generateWeatherForecast(
  circuit: CircuitDefinition,
  rng: SeededRNG,
  forceWeather: 'AUTO' | 'DRY' | 'MIXED' | 'WET' = 'AUTO',
  totalLapsOverride?: number
): WeatherForecastSlot[] {
  const laps = totalLapsOverride ?? circuit.laps;
  const slots: WeatherForecastSlot[] = [];
  const slotCount = 5;
  const span = Math.ceil(laps / slotCount);

  const willRain =
    forceWeather === 'WET' ||
    forceWeather === 'MIXED' ||
    (forceWeather === 'AUTO' && rng.next() < circuit.rainChance);

  const rainStartSlot =
    forceWeather === 'WET' ? 0 : willRain ? Math.floor(rng.range(1, 3.6)) : 99;
  const rainDuration = forceWeather === 'WET' ? 5 : willRain ? Math.floor(rng.range(1.5, 3.2)) : 0;

  for (let i = 0; i < slotCount; i++) {
    const fromLap = i * span + 1;
    const toLap = Math.min(laps, (i + 1) * span);
    let condition: WeatherCondition = 'DRY';
    let rainProbability = Math.round(circuit.rainChance * 25);
    let expectedWetness = 0;

    if (i >= rainStartSlot && i < rainStartSlot + rainDuration) {
      const isPeak = i === rainStartSlot + 1 || forceWeather === 'WET';
      condition = isPeak && rng.next() < 0.65 ? 'HEAVY_RAIN' : 'LIGHT_RAIN';
      rainProbability = condition === 'HEAVY_RAIN' ? 92 : 76;
      expectedWetness = condition === 'HEAVY_RAIN' ? 76 : 36;
    } else if (i === rainStartSlot + rainDuration) {
      condition = 'DRY';
      rainProbability = 30;
      expectedWetness = 8;
    }

    slots.push({ fromLap, toLap, condition, rainProbability, expectedWetness });
  }

  return slots;
}

function buildAiPitPlan(
  circuit: CircuitDefinition,
  startCompound: TyreCompound,
  rng: SeededRNG,
  raceFormat: RaceFormat = 'GP'
): { laps: number[]; compounds: TyreCompound[] } {
  if (raceFormat === 'SPRINT') {
    if (startCompound === 'SOFT') {
      return { laps: [Math.round(rng.range(5, 7))], compounds: ['MEDIUM'] };
    }
    return { laps: [], compounds: [] };
  }
  const total = circuit.laps;
  if (startCompound === 'INTER' || startCompound === 'WET') {
    return { laps: [Math.round(total * 0.55)], compounds: ['INTER'] };
  }
  const highWear = circuit.tyreStress > 1.15;
  if (highWear) {
    // 2-stop plan
    const lap1 = Math.max(6, Math.round(total * rng.range(0.28, 0.34)));
    const lap2 = Math.max(lap1 + 7, Math.round(total * rng.range(0.62, 0.7)));
    const c1: TyreCompound = startCompound === 'HARD' ? 'MEDIUM' : 'HARD';
    const c2: TyreCompound = startCompound === 'SOFT' ? 'MEDIUM' : 'SOFT';
    return { laps: [lap1, lap2], compounds: [c1, c2] };
  }
  // 1-stop plan
  const pitFrac = startCompound === 'SOFT' ? rng.range(0.32, 0.4) : startCompound === 'MEDIUM' ? rng.range(0.45, 0.54) : rng.range(0.58, 0.66);
  const pitLap = Math.max(6, Math.min(total - 4, Math.round(total * pitFrac)));
  const nextCompound: TyreCompound =
    startCompound === 'HARD' ? 'MEDIUM' : startCompound === 'MEDIUM' ? 'HARD' : 'HARD';
  return { laps: [pitLap], compounds: [nextCompound] };
}

export function createInitialRaceState(options: CreateRaceOptions): RaceState {
  const seed = options.seed ?? Math.floor(Date.now() % 1_000_000);
  const rng = new SeededRNG(seed);
  const circuit = getCircuitById(options.circuitId);
  const raceFormat: RaceFormat = options.raceFormat ?? 'GP';
  const difficulty: DifficultyLevel | undefined = options.difficulty;
  const totalLaps = raceFormat === 'SPRINT' ? SPRINT_LAPS : circuit.laps;
  const forecast = generateWeatherForecast(
    circuit,
    rng,
    options.forceWeather ?? 'AUTO',
    raceFormat === 'SPRINT' ? totalLaps : undefined
  );
  const startWeather = forecast[0].condition;
  const initialWetness =
    startWeather === 'HEAVY_RAIN' ? 72 : startWeather === 'LIGHT_RAIN' ? 32 : 0;

  // Simulate qualifying order based on car pace + driver pace + small randomness
  const roster = normalizeRoster(options.roster);
  const activeDrivers = roster.drivers;
  const qualiList = activeDrivers
    .map((driver) => {
      const team = findTeam(roster, driver.teamId);
      const qualiScore =
        team.carPaceDelta + (98 - driver.pace) * 0.06 + rng.gaussian() * 0.24;
      return { driver, team, qualiScore };
    })
    .sort((a, b) => a.qualiScore - b.qualiScore);

  const playerDrivers = activeDrivers.filter((d) => d.teamId === options.playerTeamId);
  const selectedDriverId = playerDrivers[0]?.id ?? activeDrivers[0].id;

  const cars: CarState[] = qualiList.map(({ driver, team }, idx) => {
    const isPlayer = driver.teamId === options.playerTeamId;
    let compound: TyreCompound;
    if (startWeather === 'HEAVY_RAIN') {
      compound = 'WET';
    } else if (startWeather === 'LIGHT_RAIN') {
      compound = 'INTER';
    } else if (options.startingCompounds?.[driver.id]) {
      compound = options.startingCompounds[driver.id];
    } else {
      // Top grid prefers Medium/Soft, midfield splits Medium/Hard
      const r = rng.next();
      if (idx < 6) compound = r < 0.35 ? 'SOFT' : 'MEDIUM';
      else if (idx < 14) compound = r < 0.25 ? 'SOFT' : r < 0.8 ? 'MEDIUM' : 'HARD';
      else compound = r < 0.55 ? 'HARD' : 'MEDIUM';
    }

    const aiPlan = buildAiPitPlan(circuit, compound, rng, raceFormat);
    const spec = COMPOUND_SPECS[compound];
    const startTemp = (spec.optTempMin + spec.optTempMax) * 0.5 - 4;
    // 2x2 staggered grid: 8 m between consecutive slots (16 m per row on each side), as in F1.
    const gridOffset = gridSlotProgress(circuit, idx);

    return {
      driverId: driver.id,
      code: driver.code,
      name: driver.name,
      number: driver.number,
      teamId: team.id,
      teamColor: team.primaryColor,
      teamAccent: team.accentColor,
      isPlayer,
      position: idx + 1,
      gridPosition: idx + 1,
      lap: 1,
      lapProgress: (1 - gridOffset) % 1,
      totalProgress: -gridOffset,
      totalTime: 0,
      currentLapTime: 0,
      lastLapTime: 0,
      bestLapTime: 0,
      gapToLeader: idx * 0.42,
      interval: idx === 0 ? 0 : 0.42,
      speedKmh: 0,
      compound,
      tyreWear: 0,
      tyreMechanicalDeg: 0,
      tyreThermalDeg: 0,
      tyreTemp: startTemp,
      tyreAge: 0,
      fuelKg: raceFormat === 'SPRINT' ? 26 : 74,
      batteryPct: 88,
      activeAero: 'Z',
      overrideActive: false,
      overrideAvailable: false,
      dirtyAir: 0,
      strategy: {
        paceMode: 'NEUTRAL',
        ersMode: 'BALANCED',
        aeroMode: 'AUTO',
        overrideArmed: false,
        pitRequested: false,
        nextCompound:
          startWeather === 'DRY'
            ? compound === 'HARD'
              ? 'MEDIUM'
              : 'HARD'
            : 'INTER',
      },
      inPitLane: false,
      pitTimer: 0,
      pitStops: 0,
      usedDryCompounds: spec.isWet ? [] : [compound],
      stints: [{ compound, fromLap: 1 }],
      finished: false,
      dnf: false,
      telemetry: [],
      aiPlannedPitLaps: aiPlan.laps,
      aiNextCompounds: aiPlan.compounds,
    };
  });

  // Start sequence: when the lights go out and how each driver gets away. Rolled after
  // everything else so the rest of the race set-up keeps its random draws.
  const simTrack = getSimTrack2D(circuit);
  const startTiming = rollStartTiming(rng);
  for (const car of cars) {
    const driver = findDriver(roster, car.driverId);
    Object.assign(car, rollLaunchTraits(rng, driver.consistency, startWeather !== 'DRY'));
    car.simLane = initialGridLane2D(simTrack, car.gridPosition);
    car.simDev = 0;
    car.simLatVel = 0;
    car.simSide = undefined;
  }

  const initialEvents: RaceEventLog[] = [
    {
      id: `evt-start-${seed}`,
      lap: 1,
      timestampSec: 0,
      type: 'RACE_CONTROL',
      severity: 'info',
      title:
        raceFormat === 'SPRINT'
          ? 'Parrilla Sprint Lista — 10 Vueltas'
          : 'Parrilla Lista — Reglamento F1 2026',
      message: `${circuit.name} (${totalLaps} vueltas). Aerodinámica Activa Z/X habilitada. Clima inicial: ${
        startWeather === 'DRY'
          ? 'Seco'
          : startWeather === 'LIGHT_RAIN'
            ? 'Lluvia Ligera'
            : 'Lluvia Intensa'
      }.`,
    },
  ];

  const state: RaceState = {
    raceId: `race-${circuit.id}-${seed}`,
    circuitId: circuit.id,
    playerTeamId: options.playerTeamId,
    selectedDriverId,
    totalLaps,
    currentLap: 1,
    elapsedTime: 0,
    flag: 'GREEN',
    scLapsRemaining: 0,
    weather: startWeather,
    trackWetness: initialWetness,
    trackTemp:
      startWeather === 'DRY'
        ? circuit.baseTrackTemp
        : Math.max(16, circuit.baseTrackTemp - 11),
    ambientTemp: Math.max(14, circuit.baseTrackTemp - 12),
    forecast,
    cars,
    events: initialEvents,
    pitProjections: {},
    lightsOutAt: startTiming.lightsOutAt,
    status: 'PRE_RACE',
    seed,
    chronicle: { flags: [], retirements: [], commands: [], calls: [] },
    ...(difficulty ? { difficulty } : {}),
    ...(options.raceFormat ? { raceFormat: options.raceFormat } : {}),
    roster,
  };

  state.pitProjections = computePitExitProjections(state, circuit);
  return state;
}

/**
 * Computes exact pit exit rejoin position and traffic gaps for player cars.
 */
export function computePitExitProjections(
  state: RaceState,
  circuit: CircuitDefinition
): Record<string, PitExitProjection> {
  const result: Record<string, PitExitProjection> = {};
  const flagMultiplier = state.flag === 'SC' ? 0.48 : state.flag === 'VSC' ? 0.62 : 1.0;
  const crewTime = state.roster.teams.find((t) => t.id === state.playerTeamId)?.pitCrewTime;
  const estPitLoss = pitLossSec(circuit, crewTime) * flagMultiplier;
  const refLap = circuit.baseLapTimeSec * (state.flag === 'SC' ? 1.42 : state.flag === 'VSC' ? 1.3 : 1.0);
  const progressLoss = estPitLoss / refLap;

  const sorted = [...state.cars].filter((c) => !c.dnf).sort((a, b) => b.totalProgress - a.totalProgress);

  for (const car of state.cars) {
    if (!car.isPlayer || car.dnf) continue;
    const projectedTotal = car.totalProgress - progressLoss;
    const projectedLapProg = ((projectedTotal % 1) + 1) % 1;

    let predictedPosition = 1;
    let ahead: CarState | null = null;
    let behind: CarState | null = null;

    for (const other of sorted) {
      if (other.driverId === car.driverId) continue;
      if (other.totalProgress > projectedTotal) {
        predictedPosition++;
        ahead = other;
      } else if (!behind) {
        behind = other;
      }
    }

    const gapToAheadSec = ahead ? Math.max(0, (ahead.totalProgress - projectedTotal) * refLap) : null;
    const gapToBehindSec = behind ? Math.max(0, (projectedTotal - behind.totalProgress) * refLap) : null;
    const inTraffic =
      (gapToAheadSec !== null && gapToAheadSec < 2.2) ||
      (gapToBehindSec !== null && gapToBehindSec < 1.8);

    result[car.driverId] = {
      driverId: car.driverId,
      predictedPosition,
      predictedLapProgress: projectedLapProg,
      carAheadCode: ahead?.code ?? null,
      gapToAheadSec,
      carBehindCode: behind?.code ?? null,
      gapToBehindSec,
      inTraffic,
      estimatedPitLossSec: Number(estPitLoss.toFixed(1)),
    };
  }

  return result;
}

function addEvent(state: RaceState, event: Omit<RaceEventLog, 'id' | 'lap' | 'timestampSec'>): void {
  state.events.unshift({
    ...event,
    id: `evt-${state.elapsedTime.toFixed(1)}-${state.events.length}`,
    lap: state.currentLap,
    timestampSec: state.elapsedTime,
  });
  if (state.events.length > 45) {
    state.events.length = 45;
  }
}

/** Records a neutralization so the debrief can replay it at the same point of the race. */
function recordFlag(state: RaceState, type: 'SC' | 'VSC'): void {
  const leader = state.cars.find((c) => c.position === 1) ?? state.cars[0];
  state.chronicle?.flags.push({
    type,
    atProgress: leader.totalProgress,
    lap: state.currentLap,
    laps: state.scLapsRemaining,
  });
}

function recordRetirement(state: RaceState, car: CarState): void {
  state.chronicle?.retirements.push({ driverId: car.driverId, atProgress: car.totalProgress });
}

/** The player's car closest to `car` on the road, if within `maxSec`. */
function playerNearby(state: RaceState, car: CarState, refLap: number, maxSec: number): CarState | null {
  let best: CarState | null = null;
  let bestGap = maxSec;
  for (const c of state.cars) {
    if (!c.isPlayer || c.dnf || c.finished || c.teamId === car.teamId) continue;
    const gap = Math.abs(c.totalProgress - car.totalProgress) * refLap;
    if (gap <= bestGap) {
      best = c;
      bestGap = gap;
    }
  }
  return best;
}

/** One reaction per lap of a rival's pit wall (undercut, cover, extend or bluff). */
function runRivalWall(car: CarState, state: RaceState, circuit: CircuitDefinition): void {
  const calls = state.chronicle?.calls;
  if (!calls || car.wallLap === car.lap || car.lapProgress < 0.55) return;
  car.wallLap = car.lap;

  // Last lap's bluff: did the player bite?
  const bluff = calls.find(
    (c) => c.driverId === car.driverId && c.kind === 'BLUFF' && c.fooled === undefined && c.lap < car.lap
  );
  if (bluff) {
    const prey = state.cars.find((c) => c.driverId === bluff.targetId);
    bluff.fooled = prey?.stints?.some((s) => s.fromLap === bluff.lap + 1) ?? false;
    addEvent(state, {
      type: 'STRATEGY',
      severity: bluff.fooled ? 'warning' : 'info',
      title: bluff.fooled ? `Era un amago de ${car.code}` : `Amago de ${car.code}: no paró`,
      message: bluff.fooled
        ? `${car.name} siguió en pista y ${prey?.code} adelantó su parada. Ahora tiene la pista libre.`
        : `${car.name} cantó parada por radio, pero siguió en pista. No picaste.`,
      driverCode: car.code,
    });
  }

  const decision = decideRivalWall(car, state, circuit);
  if (!decision) return;
  const { call } = decision;
  if (decision.pitFor) {
    car.strategy.pitRequested = true;
    car.strategy.nextCompound = decision.pitFor;
    call.onRadio = isOverheard(state, call);
  }
  if (decision.delayTo !== undefined) {
    car.aiPlannedPitLaps[0] = decision.delayTo;
    const until = (car.aiPlannedPitLaps[1] ?? state.totalLaps) - decision.delayTo;
    car.aiNextCompounds[0] = slickFor(state, car, circuit, until, car.compound);
  }
  calls.push(call);
  if (call.onRadio) {
    const team = findTeam(state.roster, car.teamId);
    addEvent(state, {
      type: 'RADIO',
      severity: 'warning',
      title: `Radio interceptada — ${team.name}`,
      message: `«Box, box, ${car.code}. Esta vuelta.» Puede ser verdad o un amago.`,
      driverCode: car.code,
    });
  }
}

/** Tells the player why a nearby rival has just stopped, in one line. */
function explainRivalStop(car: CarState, state: RaceState, circuit: CircuitDefinition): void {
  if (car.isPlayer || state.flag !== 'GREEN' || COMPOUND_SPECS[car.strategy.nextCompound].isWet) return;
  const mine = playerNearby(state, car, circuit.baseLapTimeSec, 5);
  if (!mine) return;
  const call = state.chronicle?.calls.findLast(
    (c) => c.driverId === car.driverId && c.lap === car.lap && c.kind !== 'BLUFF'
  );
  const fresh = COMPOUND_SPECS[car.strategy.nextCompound].label;
  const mineAhead = mine.totalProgress > car.totalProgress;
  const text =
    call?.kind === 'COVER' && call.targetId === mine.driverId
      ? `${car.code} responde a tu parada para no perder la posición con ${mine.code}. Monta ${fresh}.`
      : mineAhead
        ? `${car.code} para antes que ${mine.code} y busca ganarle la posición con goma fresca (${fresh}). Responde en esta vuelta o alarga tu tanda.`
        : `${car.code} deja libre la pista delante de ${mine.code}. Aprieta ahora: cada décima cuenta para salir delante cuando pares.`;
  addEvent(state, {
    type: 'STRATEGY',
    severity: mineAhead ? 'warning' : 'info',
    title: call?.kind === 'COVER' ? `${car.code} cubre la parada` : `${car.code} entra a boxes`,
    message: text,
    driverCode: car.code,
  });
}

/** Keeps rivals inside the two-compound rule whatever made them stop. */
function keepRivalLegal(car: CarState, state: RaceState, circuit: CircuitDefinition): void {
  if (!needsSecondCompound(state, car)) return;
  const lapsLeft = state.totalLaps - car.lap;
  const only = car.usedDryCompounds[0];
  const lastStop = car.aiPlannedPitLaps.length <= 1;
  if (car.strategy.pitRequested) {
    if (lastStop && car.strategy.nextCompound === only) {
      car.strategy.nextCompound = slickFor(state, car, circuit, lapsLeft, only);
    }
  } else if (lapsLeft <= 3 && lapsLeft >= 1 && state.trackWetness < 16) {
    car.strategy.pitRequested = true;
    car.strategy.nextCompound = slickFor(state, car, circuit, lapsLeft, only);
  }
}

function updateAiStrategy(
  car: CarState,
  state: RaceState,
  circuit: CircuitDefinition,
  rng: SeededRNG
): void {
  if (car.isPlayer || car.finished || car.dnf || car.inPitLane) return;

  const lapsLeft = state.totalLaps - car.lap;
  const spec = COMPOUND_SPECS[car.compound];

  // 0. Emergency front-wing repair pit stop if heavily damaged
  if (!car.strategy.pitRequested && (car.damage ?? 0) >= 34 && lapsLeft >= 2) {
    car.strategy.pitRequested = true;
    car.strategy.nextCompound =
      state.trackWetness >= 58
        ? 'WET'
        : state.trackWetness >= 22
          ? 'INTER'
          : lapsLeft <= 12
            ? 'SOFT'
            : lapsLeft <= 22
              ? 'MEDIUM'
              : 'HARD';
  }

  // 1. Weather crossover checks
  if (state.trackWetness >= 58 && car.compound !== 'WET' && lapsLeft >= 2) {
    car.strategy.pitRequested = true;
    car.strategy.nextCompound = 'WET';
  } else if (state.trackWetness >= 22 && state.trackWetness < 58 && car.compound !== 'INTER' && lapsLeft >= 2) {
    car.strategy.pitRequested = true;
    car.strategy.nextCompound = 'INTER';
  } else if (state.trackWetness <= 14 && spec.isWet && lapsLeft >= 2) {
    car.strategy.pitRequested = true;
    car.strategy.nextCompound = lapsLeft <= 12 ? 'SOFT' : lapsLeft <= 22 ? 'MEDIUM' : 'HARD';
  }

  // 2. Opportunistic Safety Car pit stop
  if (
    !car.strategy.pitRequested &&
    (state.flag === 'SC' || state.flag === 'VSC') &&
    car.tyreWear > 32 &&
    lapsLeft >= 4 &&
    car.lap >= 4
  ) {
    car.strategy.pitRequested = true;
    car.strategy.nextCompound =
      state.trackWetness > 55
        ? 'WET'
        : state.trackWetness > 20
          ? 'INTER'
          : lapsLeft <= 11
            ? 'SOFT'
            : lapsLeft <= 20
              ? 'MEDIUM'
              : 'HARD';
  }

  // 2b. Duel with the cars around
  if (!car.strategy.pitRequested) runRivalWall(car, state, circuit);

  // 3. Planned pit lap or cliff emergency
  const nextPlannedLap = car.aiPlannedPitLaps[0];
  if (
    !car.strategy.pitRequested &&
    lapsLeft >= 2 &&
    ((nextPlannedLap !== undefined && car.lap >= nextPlannedLap) ||
      car.tyreWear >= spec.cliffWear + 4)
  ) {
    car.strategy.pitRequested = true;
    const plannedCompound = car.aiNextCompounds[0];
    if (plannedCompound && state.trackWetness < 20) {
      car.strategy.nextCompound = plannedCompound;
    } else if (state.trackWetness >= 58) {
      car.strategy.nextCompound = 'WET';
    } else if (state.trackWetness >= 22) {
      car.strategy.nextCompound = 'INTER';
    } else {
      // Ensure 2 dry compounds rule
      const preferred: TyreCompound = lapsLeft <= 10 ? 'SOFT' : lapsLeft <= 20 ? 'MEDIUM' : 'HARD';
      car.strategy.nextCompound =
        preferred === car.compound && car.usedDryCompounds.length < 2
          ? preferred === 'HARD'
            ? 'MEDIUM'
            : 'HARD'
          : preferred;
    }
  }

  keepRivalLegal(car, state, circuit);

  // 4. Pace, ERS, and Override tactical AI
  if (car.tyreTemp > spec.optTempMax + 4 || car.tyreWear > spec.cliffWear - 5) {
    car.strategy.paceMode = 'CONSERVE';
  } else if (car.interval > 0 && car.interval < 1.2 && car.tyreWear < spec.cliffWear - 10) {
    car.strategy.paceMode = 'PUSH';
  } else {
    car.strategy.paceMode = 'NEUTRAL';
  }

  if (car.batteryPct < 24) {
    car.strategy.ersMode = 'RECHARGE';
    car.strategy.overrideArmed = false;
  } else if (car.overrideAvailable && car.batteryPct > 42 && state.flag === 'GREEN') {
    car.strategy.ersMode = 'DEPLOY';
    car.strategy.overrideArmed = rng.next() < 0.75;
  } else if (car.batteryPct > 78 && car.interval < 2.2) {
    car.strategy.ersMode = 'DEPLOY';
    car.strategy.overrideArmed = false;
  } else {
    car.strategy.ersMode = 'BALANCED';
    car.strategy.overrideArmed = false;
  }

  // Avoid unused circuit param warning while factoring circuit stress
  if (circuit.tyreStress > 1.25 && car.tyreWear > 45 && car.strategy.paceMode === 'PUSH') {
    car.strategy.paceMode = 'NEUTRAL';
  }
}

/**
 * Advances the race by `dtSec`. MUTATES `state` in place (hot path: avoids allocating
 * 20 cars per tick). Callers that need an immutable copy must clone first.
 */
export function stepRaceSimulation(state: RaceState, dtSec: number, rng: SeededRNG): void {
  if (state.status !== 'RACING') return;

  const circuit = getCircuitById(state.circuitId);
  state.elapsedTime += dtSec;

  // 1. Update Weather & Track Wetness from Forecast
  const activeSlot =
    state.forecast.find((f) => state.currentLap >= f.fromLap && state.currentLap <= f.toLap) ??
    state.forecast[state.forecast.length - 1];

  const prevWeather = state.weather;
  if (activeSlot) {
    const targetWet = activeSlot.expectedWetness;
    const wetRate = targetWet > state.trackWetness ? 0.55 : 0.35;
    state.trackWetness += Math.sign(targetWet - state.trackWetness) * Math.min(Math.abs(targetWet - state.trackWetness), wetRate * dtSec);

    state.weather =
      state.trackWetness >= 54
        ? 'HEAVY_RAIN'
        : state.trackWetness >= 16
          ? 'LIGHT_RAIN'
          : 'DRY';

    const targetTrackTemp =
      circuit.baseTrackTemp - (state.trackWetness / 100) * 14;
    state.trackTemp += (targetTrackTemp - state.trackTemp) * Math.min(1, dtSec * 0.05);
  }

  if (prevWeather !== state.weather) {
    const label =
      state.weather === 'HEAVY_RAIN'
        ? 'LLUVIA INTENSA — Ventana de neumáticos WET'
        : state.weather === 'LIGHT_RAIN'
          ? 'LLUVIA LIGERA — Ventana de neumáticos INTERMEDIOS'
          : 'PISTA SECÁNDOSE — Posible retorno a SLICKS';
    addEvent(state, {
      type: 'WEATHER',
      severity: state.weather === 'HEAVY_RAIN' ? 'critical' : 'warning',
      title: 'Cambio Meteorológico',
      message: label,
    });
  }

  // 2. Sort cars by current track position to compute gaps & dirty air
  const ordered = [...state.cars].sort(compareCarsClassification);
  const leader = ordered[0];
  const refLap = circuit.baseLapTimeSec;
  const worldLenM = worldTrackLengthM(circuit);
  const sinceStartSec =
    state.lightsOutAt === undefined ? Infinity : state.elapsedTime - state.lightsOutAt;
  let activeDnfCount = state.cars.filter((c) => c.dnf).length;

  for (let i = 0; i < ordered.length; i++) {
    const car = ordered[i];
    car.position = i + 1;
    if (car.dnf) {
      car.interval = 0;
      car.dirtyAir = 0;
      car.overrideAvailable = false;
      continue;
    }
    car.gapToLeader = gapSeconds(leader, car, refLap);
    if (i === 0) {
      car.interval = 0;
      car.dirtyAir = 0;
      car.overrideAvailable = false;
    } else {
      const ahead = ordered[i - 1];
      const intervalSec = ahead.dnf ? 99 : gapSeconds(ahead, car, refLap);
      car.interval = ahead.dnf ? 0 : intervalSec;
      car.dirtyAir = !car.inPitLane && intervalSec < 1.6 ? Math.max(0, 1 - intervalSec / 1.6) : 0;
      // 2026 Manual Override available within 1.0s of car ahead after lap 2 under Green flag
      car.overrideAvailable =
        state.flag === 'GREEN' && state.currentLap >= 2 && !car.inPitLane && intervalSec <= 1.05;
    }
  }

  // Helper to deploy a Safety Car or VSC from a real on-track crash
  const deployCrashNeutralization = (flagType: 'SC' | 'VSC' | null, reasonTitle: string) => {
    if (!flagType || state.flag !== 'GREEN' || state.currentLap >= state.totalLaps - 2) return;
    state.flag = flagType;
    state.scLapsRemaining = flagType === 'SC' ? 3 : 2;
    recordFlag(state, flagType);
    addEvent(state, {
      type: 'RACE_CONTROL',
      severity: flagType === 'SC' ? 'critical' : 'warning',
      title: flagType === 'SC' ? 'SAFETY CAR DESPLEGADO' : 'VIRTUAL SAFETY CAR (VSC)',
      message:
        flagType === 'SC'
          ? `${reasonTitle}. Safety Car en pista — ventana de parada rápida (~48% menos pérdida).`
          : `${reasonTitle}. Delta obligatorio activo para retirar restos de pista.`,
    });
  };

  // 3. Step each car
  let leaderLap = state.currentLap;
  const activePitTeams = new Set(state.cars.filter((c) => c.inPitLane).map((c) => c.teamId));
  const tickProgressDelta = new Map<string, number>();

  for (const car of ordered) {
    if (car.finished) continue;

    // Retired (DNF) car: decelerates smoothly into the runoff during the initial crash slide, then rests parked.
    if (car.dnf) {
      const inc = car.incident;
      if (inc && inc.kind === 'CRASH') {
        const slideFactor = incidentPaceFactor(state.elapsedTime, inc);
        if (slideFactor > 0.005) {
          const slideDelta = (dtSec / circuit.baseLapTimeSec) * 0.45 * slideFactor;
          car.totalProgress += slideDelta;
          car.lapProgress = ((car.totalProgress % 1) + 1) % 1;
          car.speedKmh = Math.round(140 * slideFactor);
        } else {
          car.speedKmh = 0;
        }
      } else {
        car.speedKmh = 0;
      }
      car.overrideActive = false;
      car.overrideAvailable = false;
      car.dirtyAir = 0;
      car.passTargetId = undefined;
      continue;
    }

    if (isIncidentExpired(state.elapsedTime, car.incident)) {
      car.incident = undefined;
    }

    // Standing start: on the grid until the lights go out and this driver reacts, then a
    // launch ramp from standstill. Race time starts counting at lights out, as in F1.
    const launch = launchPaceFactor(state.elapsedTime, state.lightsOutAt, car);
    if (launch === 0) {
      car.speedKmh = 0;
      car.longitudinalPace = 0.35;
      car.longSpeed = undefined;
      if (state.lightsOutAt !== undefined && state.elapsedTime >= state.lightsOutAt) {
        car.totalTime += dtSec;
        car.currentLapTime += dtSec;
      }
      continue;
    }

    updateAiStrategy(car, state, circuit, rng);

    const team = findTeam(state.roster, car.teamId);
    const driver = findDriver(state.roster, car.driverId);

    // Handle active Pit Stop
    if (car.inPitLane) {
      car.pitTimer -= dtSec;
      car.speedKmh = 80;
      car.longSpeed = undefined;
      car.currentLapTime += dtSec;
      car.totalTime += dtSec;
      // Crawl slowly through pit lane exit
      // Held just short of the line if a long stop would carry it across: laps are counted on track.
      const pitDelta = Math.min(
        (dtSec / circuit.baseLapTimeSec) * PIT_CRAWL,
        Math.max(0, 0.998 - car.lapProgress)
      );
      car.totalProgress += pitDelta;
      car.lapProgress = ((car.totalProgress % 1) + 1) % 1;
      tickProgressDelta.set(car.driverId, pitDelta);
      car.longitudinalPace = 0.45;

      if (car.pitTimer <= 0) {
        car.inPitLane = false;
        car.pitTimer = 0;
        const repairedWing = (car.damage ?? 0) >= 15;
        car.damage = 0;
        const newCompound = car.strategy.nextCompound;
        const newSpec = COMPOUND_SPECS[newCompound];
        car.compound = newCompound;
        car.tyreWear = 0;
        car.tyreMechanicalDeg = 0;
        car.tyreThermalDeg = 0;
        car.tyreAge = 0;
        car.tyreTemp = newSpec.optTempMin + 3;
        car.pitStops += 1;
        car.stints?.push({ compound: newCompound, fromLap: car.lap + 1 });
        car.strategy.pitRequested = false;
        if (!newSpec.isWet && !car.usedDryCompounds.includes(newCompound)) {
          car.usedDryCompounds.push(newCompound);
        }
        if (!car.isPlayer) {
          if (car.aiPlannedPitLaps.length > 0) car.aiPlannedPitLaps.shift();
          if (car.aiNextCompounds.length > 0) car.aiNextCompounds.shift();
        }
        if (car.isPlayer || car.position <= 6 || repairedWing) {
          addEvent(state, {
            type: 'PIT',
            severity: car.isPlayer || repairedWing ? 'warning' : 'info',
            title: `BOX Completado — ${car.code}`,
            message: `${car.name} monta ${newSpec.label}${
              repairedWing ? ' y repara el alerón delantero' : ''
            } (Parada #${car.pitStops}).`,
            driverCode: car.code,
          });
        }
      }
      continue;
    }

    const point = getTrackPointAt(circuit, car.lapProgress);
    const step = evaluateCarPhysicsTick({
      car,
      circuit,
      team,
      driver,
      point,
      trackTemp: state.trackTemp,
      trackWetness: state.trackWetness,
      flag: state.flag,
      dtSec,
      difficulty: state.difficulty,
      raceFormat: state.raceFormat,
      totalLaps: state.totalLaps,
    });

    // Small per-tick driver consistency jitter + continuous braking lookahead & acceleration inertia
    const consistencyNoise = (100 - driver.consistency) * 0.002 * rng.gaussian();
    const brakePt1 = getTrackPointAt(circuit, (car.lapProgress + 0.008) % 1);
    const brakePt2 = getTrackPointAt(circuit, (car.lapProgress + 0.017) % 1);
    const effectiveCurv = Math.min(
      1,
      Math.max(point.curvature, brakePt1.curvature * 0.88, brakePt2.curvature * 0.66)
    );
    const targetPace = 1.195 - 0.50 * Math.pow(effectiveCurv, 0.82);
    const prevPace = car.longitudinalPace ?? targetPace;
    const inertiaRate = targetPace < prevPace ? 6.2 : 1.85;
    const cornerSpeedCurve = prevPace + (targetPace - prevPace) * (1 - Math.exp(-dtSec * inertiaRate));
    car.longitudinalPace = cornerSpeedCurve;
    const incPace = incidentPaceFactor(state.elapsedTime, car.incident);
    let progressDelta =
      (dtSec / step.effectiveLapTimeSec) *
      cornerSpeedCurve *
      (1 - consistencyNoise) *
      launch *
      incPace;
    const unblockedDelta = progressDelta;

    // Team Order execution on the yielding / holding car:
    // - SWAP: lifts when teammate is right behind (<2.2s) to give clean track position; clears once teammate is ahead
    // - HOLD_UP: backs up non-teammate rivals behind (<1.4s) to create a pit-stop gap for the other player car
    if (car.isPlayer && (car.strategy.teamOrder === 'SWAP' || car.strategy.teamOrder === 'HOLD_UP')) {
      const orderIdx = ordered.indexOf(car);
      if (car.strategy.teamOrder === 'SWAP' && orderIdx > 0) {
        const ahead = ordered[orderIdx - 1];
        if (ahead && ahead.isPlayer && !ahead.inPitLane && !ahead.dnf) {
          car.strategy.teamOrder = 'NONE';
        }
      }
      if (state.flag === 'GREEN' && !car.incident && orderIdx >= 0 && orderIdx + 1 < ordered.length) {
        const behind = ordered[orderIdx + 1];
        if (behind && !behind.inPitLane && !behind.dnf) {
          const behindGapSec = (car.totalProgress - behind.totalProgress) * refLap;
          if (car.strategy.teamOrder === 'SWAP' && behind.isPlayer && behindGapSec < 2.2) {
            progressDelta *= 0.86;
          } else if (
            car.strategy.teamOrder === 'HOLD_UP' &&
            !behind.isPlayer &&
            behindGapSec < 1.4
          ) {
            progressDelta *= 0.965;
          }
        }
      }
    }

    // Safety Car bunching logic: trailing cars close smoothly while keeping realistic ~1.1s spacing
    if (state.flag === 'SC' && car.position > 1) {
      const ahead = findNearestOnTrackAhead(ordered, car);
      if (ahead) {
        const gap = (ahead.totalProgress - car.totalProgress) * refLap;
        if (gap > 1.6) {
          progressDelta *= 1.12;
        } else if (gap < 0.95) {
          progressDelta *= 0.86;
        }
      }
    }

    // Neutralized flags (SC / VSC / YELLOW): prevent faster cars from ghosting through slower cars ahead.
    if (state.flag !== 'GREEN' && car.position > 1 && !car.inPitLane && !car.dnf && !car.incident) {
      const ahead = findNearestOnTrackAhead(ordered, car);
      if (ahead) {
        const followM = state.flag === 'SC' ? 14 : MIN_FOLLOW_M;
        const minFollowProgress = followM / worldLenM;
        const nextProg = car.totalProgress + progressDelta;
        if (nextProg > ahead.totalProgress - minFollowProgress) {
          const aheadDelta = tickProgressDelta.get(ahead.driverId) ?? progressDelta * 0.85;
          const allowedDelta = ahead.totalProgress - minFollowProgress - car.totalProgress;
          if (allowedDelta >= 0) {
            progressDelta = Math.min(progressDelta, allowedDelta);
          } else {
            const hardFloor = Math.max(0, ahead.totalProgress - 6.5 / worldLenM - car.totalProgress);
            progressDelta = Math.min(progressDelta, hardFloor, aheadDelta * 0.94);
          }
          if (unblockedDelta > 1e-7 && progressDelta < unblockedDelta * 0.97) {
            const checkedPace = Math.max(0.45, cornerSpeedCurve * (progressDelta / unblockedDelta));
            car.longitudinalPace =
              car.longitudinalPace !== undefined
                ? car.longitudinalPace + (checkedPace - car.longitudinalPace) * 0.45
                : checkedPace;
          }
        }
      }
    }

    // Overtaking / Blocking & Realistic Wheel-to-Wheel Duel Dynamics
    let hadIncidentThisTick = false;
    let towFactor = 1.0;

    const lookaheadPoint = getTrackPointAt(circuit, (car.lapProgress + 0.025) % 1);
    const approachingCorner = lookaheadPoint.curvature > 0.28 && point.curvature < 0.26;
    const inCorner = point.curvature >= 0.25;

    // Active one-move defence & asymmetric wheel-to-wheel cornering drag
    car.defendingAgainstId = undefined;
    if (car.position < ordered.length && state.flag === 'GREEN' && !car.incident) {
      const behind = ordered[car.position];
      if (behind && !behind.inPitLane && !behind.dnf && !behind.incident) {
        const behindGapM = (car.totalProgress - behind.totalProgress) * worldLenM;
        const isDefendingSwap =
          car.isPlayer && behind.isPlayer && car.strategy.teamOrder === 'SWAP';

        if (
          !isDefendingSwap &&
          car.strategy.overtakeMode !== 'CAREFUL' &&
          behindGapM > -1.5 &&
          behindGapM < DEFEND_RANGE_M &&
          (behind.passTargetId === car.driverId ||
            behind.peekTargetId === car.driverId ||
            (approachingCorner && behindGapM < 18))
        ) {
          car.defendingAgainstId = behind.driverId;
        }

        if (behind.passTargetId === car.driverId && behindGapM > -1.5 && behindGapM < 6.5) {
          // Asymmetric cornering: defending tight inside loses slightly more mid-corner speed,
          // whereas defending on the outside against an inside divebomb preserves exit momentum.
          if (inCorner && behind.passStyle === 'OUTSIDE') {
            towFactor = 0.982;
          } else if (inCorner && behind.passStyle === 'DIVEBOMB') {
            towFactor = 0.996;
          } else {
            towFactor = 0.988;
          }
          progressDelta *= towFactor;
        }
      }
    }

    if (car.position === 1 || state.flag !== 'GREEN' || car.incident) {
      car.passTargetId = undefined;
      car.passStyle = undefined;
      car.peekTargetId = undefined;
      car.peekTimer = undefined;
    }
    if (car.position > 1 && state.flag === 'GREEN' && !car.incident) {
      const ahead = ordered[car.position - 2];
      if (!ahead.inPitLane && !ahead.finished && !ahead.dnf) {
        const followM =
          MIN_FOLLOW_M_START +
          (MIN_FOLLOW_M - MIN_FOLLOW_M_START) * Math.min(1, Math.max(0, (sinceStartSec - 10) / 15));
        const minFollowProgress = followM / worldLenM;
        if (car.passTargetId && car.passTargetId !== ahead.driverId) {
          car.passTargetId = undefined;
          car.passStyle = undefined;
        }
        if (car.passTargetId) {
          car.passTimer = (car.passTimer ?? 0) + dtSec;
          if (car.passTimer > PASS_MAX_SEC) {
            car.passTargetId = undefined;
            car.passStyle = undefined;
          }
        }
        const committed = car.passTargetId === ahead.driverId;
        const gapMPre = (ahead.totalProgress - car.totalProgress) * worldLenM;

        // Tick down active peek/feint timer and clear when expired or out of range
        if (car.peekTargetId) {
          car.peekTimer = (car.peekTimer ?? 0) - dtSec;
          if (
            committed ||
            car.peekTargetId !== ahead.driverId ||
            car.peekTimer <= 0 ||
            gapMPre > followM + 8
          ) {
            car.peekTargetId = undefined;
            car.peekTimer = undefined;
          }
        }

        // Progressive slipstream tow on straights while reeling in the car ahead before committing
        if (!committed && point.isStraight && gapMPre > followM && gapMPre < 30) {
          const towProximity = 1 - (gapMPre - followM) / (30 - followM);
          const slipstreamBoost = 0.008 + 0.014 * towProximity;
          towFactor = 1 + slipstreamBoost;
          progressDelta *= towFactor;
        }

        const isTeamSwapPass =
          car.isPlayer && ahead.isPlayer && ahead.strategy.teamOrder === 'SWAP';
        const isHeldUpByDefender =
          !car.isPlayer && ahead.isPlayer && ahead.strategy.teamOrder === 'HOLD_UP';
        const attMode = car.strategy.overtakeMode ?? 'BALANCED';
        const attBonus =
          attMode === 'AGGRESSIVE' ? 0.22 : attMode === 'CAREFUL' ? -0.16 : 0;
        const holdUpPenalty = isHeldUpByDefender ? -0.28 : 0;

        // Phase- and style-dependent wheel-to-wheel speed profile (no flat arcade nitro)
        if (committed && gapMPre > -4 && gapMPre < 24) {
          const t = car.passTimer ?? 0;
          const style: PassStyle = car.passStyle ?? 'STRAIGHT_TOW';
          let duelDelta = 0.014;

          if (t < PULL_OUT_SEC) {
            // Pull-out phase: gentle tow momentum as the attacker steps out of the draft
            duelDelta = point.isStraight ? 0.016 : 0.011;
          } else if (style === 'DIVEBOMB') {
            // Brakes later into corner entry, slightly compromised apex, then consolidates on exit
            if (approachingCorner) {
              duelDelta = 0.024;
            } else if (inCorner && gapMPre > -1.0) {
              duelDelta = -0.004;
            } else {
              duelDelta = 0.014;
            }
          } else if (style === 'OUTSIDE') {
            // Carries higher minimum speed around the outside arc of the corner
            duelDelta = inCorner ? 0.022 : 0.015;
          } else if (style === 'SWITCHBACK') {
            // Holds back fractionally before apex to square off the exit with superior traction
            if (t < 1.25 && (approachingCorner || inCorner)) {
              duelDelta = -0.004;
            } else if (!inCorner) {
              duelDelta = 0.026;
            } else {
              duelDelta = 0.012;
            }
          } else {
            // STRAIGHT_TOW: strongest while closing in the draft, tapers once alongside out of the slipstream
            duelDelta = 0.013 + 0.012 * Math.max(0, Math.min(1, gapMPre / 12));
          }

          const aeroSurge =
            step.overrideActive ? 0.02 : step.activeAero === 'X' && point.isStraight ? 0.01 : 0;
          // Taper positive surge to 0 once nose pulls ahead so cars don't rocket away right after passing
          const aheadTaper = Math.max(0, Math.min(1, (gapMPre + 2.5) / 4.5));
          const netBoost = duelDelta >= 0 ? (duelDelta + aeroSurge) * aheadTaper : duelDelta;
          towFactor = 1 + netBoost;
          progressDelta *= towFactor;
        }

        if (committed && (car.passTimer ?? 0) < PULL_OUT_SEC && !isTeamSwapPass) {
          if (gapMPre <= PULL_OUT_GAP_M) {
            const aheadDelta = tickProgressDelta.get(ahead.driverId) ?? progressDelta;
            progressDelta = Math.min(progressDelta, aheadDelta + (0.8 / worldLenM) * dtSec);
          } else {
            const aheadDelta = tickProgressDelta.get(ahead.driverId) ?? progressDelta * 0.9;
            const pullOutLimit = ahead.totalProgress - PULL_OUT_GAP_M / worldLenM - car.totalProgress;
            if (progressDelta > pullOutLimit) {
              progressDelta = Math.max(aheadDelta * 0.9, pullOutLimit);
            }
          }
        }

        // Defender fightback: if an attacker stalls behind an actively defending rival without pace edge, abort
        if (
          committed &&
          (car.passTimer ?? 0) > 3.6 &&
          gapMPre > 2.2 &&
          ahead.defendingAgainstId === car.driverId &&
          car.speedKmh <= ahead.speedKmh + 4 &&
          !step.overrideActive
        ) {
          const abortChance = 1 - Math.pow(1 - 0.06, Math.max(0.02, dtSec) / 0.05);
          if (rng.next() < abortChance) {
            car.passTargetId = undefined;
            car.passStyle = undefined;
          }
        }

        const nextProg = car.totalProgress + progressDelta;
        if (!committed && nextProg > ahead.totalProgress - minFollowProgress) {
          const paceAdv = (car.speedKmh - ahead.speedKmh) / 35;
          const overtakeBonus =
            (step.overrideActive ? 0.48 : 0) +
            (step.activeAero === 'X' && point.isStraight ? 0.2 : 0) +
            (driver.racecraft - 90) * 0.015 +
            attBonus +
            holdUpPenalty;
          const basePassRate = Math.max(
            0.05,
            Math.min(0.95, circuit.overtakingFactor * 0.55 + paceAdv * 0.25 + overtakeBonus)
          );
          const stepPassChance = 1 - Math.pow(1 - basePassRate, Math.max(0.02, dtSec) / 0.05);
          // Team swap passes cleanly without fighting; otherwise check pass probability
          const blocked = isTeamSwapPass
            ? false
            : paceAdv <= 0 ||
              isInWheelToWheelFight(ordered, ahead, worldLenM) ||
              rng.next() > stepPassChance;
          if (blocked) {
            const aheadDelta = tickProgressDelta.get(ahead.driverId) ?? progressDelta * 0.85;
            const sameCorridor =
              Math.abs((ahead.simLane ?? 0) - (car.simLane ?? 0)) < SIM_CAR_WIDTH_M + 0.5;
            const allowedDelta = ahead.totalProgress - minFollowProgress - car.totalProgress;
            if (allowedDelta >= 0) {
              progressDelta = Math.min(progressDelta, Math.max(aheadDelta * 0.88, allowedDelta));
            } else if (sameCorridor) {
              // Gently yield behind the blocking car in our lane without ever commanding a 0 m/s stop.
              progressDelta = Math.min(progressDelta, aheadDelta * 0.92);
            }
            // Sync longitudinal momentum when checked up behind a slower car so pull-out accelerates smoothly
            if (unblockedDelta > 1e-7 && progressDelta < unblockedDelta * 0.97) {
              const checkedPace = Math.max(0.48, cornerSpeedCurve * (progressDelta / unblockedDelta));
              car.longitudinalPace = car.longitudinalPace !== undefined
                ? car.longitudinalPace + (checkedPace - car.longitudinalPace) * 0.45
                : checkedPace;
            }
            // Blocked close behind on a straight or into braking: occasionally peek/feint alongside
            if (
              !isTeamSwapPass &&
              attMode !== 'CAREFUL' &&
              (point.isStraight || approachingCorner) &&
              gapMPre < followM + 5.5 &&
              !car.peekTargetId &&
              state.elapsedTime >= (car.peekCooldownUntil ?? 0)
            ) {
              const peekRate = attMode === 'AGGRESSIVE' ? 0.18 : 0.11;
              const peekChance = 1 - Math.pow(1 - peekRate, Math.max(0.02, dtSec) / 0.05);
              if (rng.next() < peekChance) {
                car.peekTargetId = ahead.driverId;
                car.peekTimer =
                  PEEK_DURATION_MIN + rng.next() * (PEEK_DURATION_MAX - PEEK_DURATION_MIN);
                car.peekCooldownUntil = state.elapsedTime + car.peekTimer + PEEK_COOLDOWN_SEC;
              }
            }
          } else {
            car.passTargetId = ahead.driverId;
            car.passTimer = 0;
            car.peekTargetId = undefined;
            car.peekTimer = undefined;

            // Choose tactical overtake style based on track context and defender positioning
            let chosenStyle: PassStyle;
            if (isTeamSwapPass) {
              chosenStyle = 'STRAIGHT_TOW';
            } else if (approachingCorner) {
              if (ahead.defendingAgainstId === car.driverId) {
                chosenStyle = rng.next() < 0.55 ? 'OUTSIDE' : 'SWITCHBACK';
              } else {
                chosenStyle =
                  attMode === 'AGGRESSIVE' || rng.next() < 0.62 ? 'DIVEBOMB' : 'OUTSIDE';
              }
            } else if (inCorner) {
              chosenStyle =
                ahead.defendingAgainstId === car.driverId || rng.next() < 0.5
                  ? 'SWITCHBACK'
                  : 'OUTSIDE';
            } else {
              chosenStyle = 'STRAIGHT_TOW';
            }
            car.passStyle = chosenStyle;

            // Subtle pull-out momentum instead of an arcade spike on commit
            towFactor = 1.008;
            progressDelta *= 1.008;
          }
          if (car.passTargetId === ahead.driverId && (car.isPlayer || ahead.isPlayer) && !committed) {
            addEvent(state, {
              type: isTeamSwapPass ? 'RADIO' : 'OVERTAKE',
              severity: 'info',
              title: isTeamSwapPass
                ? `Intercambio de Equipo — ${ahead.code} cede a ${car.code}`
                : `Adelantamiento — ${car.code} sobre ${ahead.code}`,
              message: isTeamSwapPass
                ? `${ahead.code} abre paso limpiamente a su compañero ${car.code} por P${ahead.position}.`
                : `${car.code} supera a ${ahead.code} por P${ahead.position}${
                    step.overrideActive ? ' usando Modo Override 350kW' : ''
                  }.`,
              driverCode: car.code,
            });
          }
        }

        // Wheel-to-wheel collision check when genuinely battling closely (active pass or Turn-1 funnel)
        const gapM = (ahead.totalProgress - car.totalProgress) * worldLenM;
        const battlingClosely =
          !isTeamSwapPass &&
          launch > 0.45 &&
          gapM >= -2 &&
          gapM < (car.passTargetId === ahead.driverId ? 12.5 : 9.5) &&
          (car.passTargetId === ahead.driverId || (sinceStartSec >= 2.5 && sinceStartSec <= 24));

        if (battlingClosely && !state.script) {
          const aheadDriver = findDriver(state.roster, ahead.driverId);
          const contact = evaluateWheelToWheelContact({
            attacker: car,
            defender: ahead,
            attackerDriver: driver,
            defenderDriver: aheadDriver,
            circuit,
            point,
            trackWetness: state.trackWetness,
            elapsedTime: state.elapsedTime,
            sinceStartSec,
            dtSec,
            rng,
            activeDnfCount,
          });
          if (contact) {
            hadIncidentThisTick = true;
            car.incident = contact.attackerIncident;
            car.damage = Math.min(100, (car.damage ?? 0) + contact.attackerDamageAdd);
            car.tyreMechanicalDeg = Math.min(100, car.tyreMechanicalDeg + contact.attackerWearAdd);
            car.tyreWear = Math.min(100, car.tyreMechanicalDeg + car.tyreThermalDeg);
            car.incidentCooldownUntil = state.elapsedTime + INCIDENT_COOLDOWN_SEC;
            car.passTargetId = undefined;
            car.passStyle = undefined;
            car.peekTargetId = undefined;
            if (contact.attackerDnf) {
              car.dnf = true;
              recordRetirement(state, car);
              activeDnfCount++;
            }

            if (contact.defenderIncident) {
              ahead.incident = contact.defenderIncident;
              ahead.damage = Math.min(100, (ahead.damage ?? 0) + contact.defenderDamageAdd);
              ahead.tyreMechanicalDeg = Math.min(100, ahead.tyreMechanicalDeg + contact.defenderWearAdd);
              ahead.tyreWear = Math.min(100, ahead.tyreMechanicalDeg + ahead.tyreThermalDeg);
              ahead.incidentCooldownUntil = state.elapsedTime + INCIDENT_COOLDOWN_SEC;
              ahead.passTargetId = undefined;
              ahead.passStyle = undefined;
              ahead.defendingAgainstId = undefined;
              if (contact.defenderDnf) {
                ahead.dnf = true;
                recordRetirement(state, ahead);
                activeDnfCount++;
              }
            }

            addEvent(state, {
              type: 'INCIDENT',
              severity: contact.severity,
              title: contact.title,
              message: contact.message,
              driverCode: car.code,
            });
            deployCrashNeutralization(contact.deployFlag, contact.title);
          }
        }
      }
    }

    // Solo mistake check (lockups, aquaplaning on slicks in rain, cliff-tyre barrier crashes)
    if (!state.script && !hadIncidentThisTick && !car.incident && !car.dnf && state.flag === 'GREEN' && sinceStartSec > 12) {
      const solo = evaluateSoloMistake({
        car,
        driver,
        circuit,
        point,
        trackWetness: state.trackWetness,
        elapsedTime: state.elapsedTime,
        dtSec,
        rng,
        activeDnfCount,
      });
      if (solo) {
        car.incident = solo.incident;
        car.damage = Math.min(100, (car.damage ?? 0) + solo.damageAdd);
        car.tyreMechanicalDeg = Math.min(100, car.tyreMechanicalDeg + solo.wearAdd);
        car.tyreWear = Math.min(100, car.tyreMechanicalDeg + car.tyreThermalDeg);
        car.incidentCooldownUntil = state.elapsedTime + INCIDENT_COOLDOWN_SEC;
        car.passTargetId = undefined;
        if (solo.dnf) {
          car.dnf = true;
          recordRetirement(state, car);
          activeDnfCount++;
        }
        addEvent(state, {
          type: 'INCIDENT',
          severity: solo.severity,
          title: solo.title,
          message: solo.message,
          driverCode: car.code,
        });
        deployCrashNeutralization(solo.deployFlag, solo.title);
      }
    }

    progressDelta = applyLongitudinalInertia(car, ordered, progressDelta, {
      dtSec,
      worldLenM,
      realScale: worldLenM / Math.max(100, circuit.lengthKm * 1000),
      followM:
        state.flag === 'SC'
          ? 14
          : state.flag !== 'GREEN'
            ? MIN_FOLLOW_M
            : MIN_FOLLOW_M_START +
              (MIN_FOLLOW_M - MIN_FOLLOW_M_START) * Math.min(1, Math.max(0, (sinceStartSec - 10) / 15)),
      aheadDelta: tickProgressDelta,
    });

    const prevCompletedLaps = Math.floor(Math.max(0, car.totalProgress));
    car.totalProgress += progressDelta;
    tickProgressDelta.set(car.driverId, progressDelta);
    car.lapProgress = ((car.totalProgress % 1) + 1) % 1;
    car.totalTime += dtSec;
    car.currentLapTime += dtSec;
    const achievedRatio =
      unblockedDelta > 1e-7 ? Math.min(1.06, Math.max(0.78, progressDelta / unblockedDelta)) : 1;
    const rawSpeedKmh =
      step.speedKmh * launch * incPace * (cornerSpeedCurve / Math.max(0.5, targetPace)) * achievedRatio;
    if (car.speedKmh < 5) {
      car.speedKmh = rawSpeedKmh;
    } else {
      const smoothed = car.speedKmh + (rawSpeedKmh - car.speedKmh) * (1 - Math.exp(-dtSec * 4.5));
      const maxDrop = 220 * dtSec;
      const maxGain = 180 * dtSec;
      car.speedKmh = Math.max(car.speedKmh - maxDrop, Math.min(car.speedKmh + maxGain, smoothed));
    }
    void towFactor;
    car.activeAero = step.activeAero;
    car.overrideActive = step.overrideActive && !car.incident;
    car.tyreMechanicalDeg = Math.min(100, car.tyreMechanicalDeg + step.mechWearDelta);
    car.tyreThermalDeg = Math.min(100, car.tyreThermalDeg + step.thermalWearDelta);
    car.tyreWear = Math.min(100, car.tyreMechanicalDeg + car.tyreThermalDeg);
    car.tyreTemp = step.nextTyreTemp;
    car.batteryPct = Math.max(0, Math.min(100, car.batteryPct + step.batteryDelta));
    car.fuelKg = Math.max(0.5, car.fuelKg - step.fuelDeltaKg);

    // Pit entry check near start/finish straight
    if (car.strategy.pitRequested && car.lapProgress >= 0.94 && car.lap < state.totalLaps && !car.dnf) {
      car.inPitLane = true;
      const doubleStackPenalty = activePitTeams.has(car.teamId) ? 3.2 : 0;
      const wingRepairPenalty = (car.damage ?? 0) >= 15 ? WING_REPAIR_EXTRA_SEC : 0;
      activePitTeams.add(car.teamId);
      const pitVariance = rng.gaussian() * 0.35;
      const flagFactor = PIT_FLAG_FACTOR[state.flag];
      explainRivalStop(car, state, circuit);
      // Stationary + pit lane delta + front wing replacement if damaged
      car.pitTimer = Math.max(
        7.5,
        ((pitLossSec(circuit, team.pitCrewTime) + pitVariance + doubleStackPenalty + wingRepairPenalty) /
          (1 - PIT_CRAWL)) *
          flagFactor
      );
      if (doubleStackPenalty > 0 && car.isPlayer) {
        addEvent(state, {
          type: 'RADIO',
          severity: 'warning',
          title: `Doble Parada — ${car.code}`,
          message: `Espera en boxes (+${doubleStackPenalty.toFixed(1)}s) por compañero en garaje.`,
          driverCode: car.code,
        });
      }
      if (wingRepairPenalty > 0 && car.isPlayer) {
        addEvent(state, {
          type: 'RADIO',
          severity: 'warning',
          title: `Cambio de Morro — ${car.code}`,
          message: `Los mecánicos reemplazan el alerón delantero dañado (+${WING_REPAIR_EXTRA_SEC.toFixed(1)}s).`,
          driverCode: car.code,
        });
      }
    }

    // Lap completion check
    const newCompletedLaps = Math.floor(Math.max(0, car.totalProgress));
    if (newCompletedLaps > prevCompletedLaps && car.totalProgress >= 1) {
      const completedLapNum = newCompletedLaps;
      if (car.currentLapTime > 30) {
        car.lastLapTime = Number(car.currentLapTime.toFixed(3));
        if (car.bestLapTime === 0 || car.lastLapTime < car.bestLapTime) {
          car.bestLapTime = car.lastLapTime;
        }
        car.telemetry.push({
          lap: completedLapNum,
          lapTime: car.lastLapTime,
          tyreWear: Number(car.tyreWear.toFixed(1)),
          tyreTemp: Number(car.tyreTemp.toFixed(1)),
          gapToLeader: Number(car.gapToLeader.toFixed(2)),
          position: car.position,
          compound: car.compound,
          batteryPct: Number(car.batteryPct.toFixed(1)),
        });
      }
      car.currentLapTime = 0;
      car.tyreAge += 1;
      car.lap = Math.min(state.totalLaps, completedLapNum + 1);

      if (completedLapNum >= state.totalLaps) {
        car.finished = true;
        car.finishRank = state.cars.filter((c) => c.finishRank !== undefined).length + 1;
        car.finishTime = state.elapsedTime;
      }
      if (car.position === 1) {
        leaderLap = car.lap;
      }

      // Player tyre cliff radio warning
      if (car.isPlayer) {
        const spec = COMPOUND_SPECS[car.compound];
        if (car.tyreWear >= spec.cliffWear - 4 && car.tyreWear < spec.cliffWear + 5 && !car.strategy.pitRequested) {
          addEvent(state, {
            type: 'RADIO',
            severity: 'warning',
            title: `Radio ${car.code}: Desgaste Crítico`,
            message: `Neumáticos ${spec.label} al ${Math.round(car.tyreWear)}% (${Math.round(car.tyreTemp)}°C). Acercándose al cliff.`,
            driverCode: car.code,
          });
        }
      }
    }
  }

  // 4. Advance Race Lap & Safety Car Countdown
  if (leaderLap > state.currentLap) {
    state.currentLap = leaderLap;

    if (state.flag === 'SC' || state.flag === 'VSC') {
      state.scLapsRemaining -= 1;
      if (state.scLapsRemaining <= 0) {
        state.flag = 'GREEN';
        addEvent(state, {
          type: 'RACE_CONTROL',
          severity: 'info',
          title: 'Bandera Verde — Relanzamiento',
          message: 'El Safety Car entra en boxes. Pista libre y Modo Override reactivado.',
        });
      }
    } else if (!state.script && state.currentLap >= 3 && state.currentLap <= state.totalLaps - 4) {
      // Rare debris/mechanical VSC fallback (most SC/VSCs now come directly from real on-track crashes)
      const debrisProb = 0.006 + (state.trackWetness > 30 ? 0.008 : 0);
      if (rng.next() < debrisProb) {
        state.flag = 'VSC';
        state.scLapsRemaining = 2;
        recordFlag(state, 'VSC');
        addEvent(state, {
          type: 'RACE_CONTROL',
          severity: 'warning',
          title: 'VIRTUAL SAFETY CAR (VSC)',
          message: 'Restos de fibra de carbono en pista. Delta obligatorio activo.',
        });
      }
    }
  }

  if (state.script) stepScript(state, state.script);

  // 4.4. Cars that have taken the flag drive their cool-down lap (never affects the result).
  stepCoolDown(state.cars, circuit, dtSec);

  // 4.5. Step unified 2D lateral physics (steering, anticipation, passing, and hull separation)
  stepLateralPhysics2D(state.cars, circuit, dtSec, state.elapsedTime);

  // 5. Re-sort standings & check race completion
  state.cars.sort(compareCarsClassification);
  const newLeader = state.cars[0];
  state.cars.forEach((car, idx) => {
    car.position = idx + 1;
    if (car.dnf) {
      car.gapToLeader = 0;
      car.interval = 0;
    } else {
      car.gapToLeader = gapSeconds(newLeader, car, refLap);
      car.interval =
        idx === 0 || state.cars[idx - 1].dnf ? 0 : gapSeconds(state.cars[idx - 1], car, refLap);
    }
  });

  const activeCount = state.cars.filter((c) => !c.dnf).length;
  const finishedCount = state.cars.filter((c) => c.finished).length;
  if (
    state.cars.every((c) => c.finished || c.dnf) ||
    (newLeader.finished && finishedCount >= Math.max(1, Math.floor(activeCount * 0.8)))
  ) {
    // Everyone still running is classified where they are and starts their cool-down lap.
    let rank = state.cars.filter((c) => c.finishRank !== undefined).length;
    state.cars.forEach((c) => {
      if (c.dnf) return;
      if (c.finishRank === undefined) c.finishRank = ++rank;
      c.finished = true;
    });
    state.status = 'FINISHED';
    const sanctioned = applyTyreRule(state, refLap);
    if (sanctioned.length > 0) {
      state.cars.sort(compareCarsClassification);
      state.cars.forEach((car, idx) => {
        car.position = idx + 1;
        car.gapToLeader = car.dnf ? 0 : gapSeconds(state.cars[0], car, refLap);
        car.interval = idx === 0 || car.dnf ? 0 : gapSeconds(state.cars[idx - 1], car, refLap);
      });
      for (const car of sanctioned) {
        addEvent(state, {
          type: 'RACE_CONTROL',
          severity: 'critical',
          title: car.disqualified
            ? `${car.code} descalificado`
            : `${car.code} recibe ${TYRE_RULE_PENALTY_SEC} s de sanción`,
          message: 'No usó dos compuestos de seco distintos durante la carrera.',
          driverCode: car.code,
        });
      }
    }
    addEvent(state, {
      type: 'RACE_CONTROL',
      severity: 'critical',
      title: `Bandera a Cuadros — Victoria de ${state.cars[0].code}`,
      message: `${state.cars[0].name} gana el GP en ${circuit.name}.`,
      driverCode: state.cars[0].code,
    });
  }

  // Replays have no pit wall to inform.
  if (!state.script) state.pitProjections = computePitExitProjections(state, circuit);
}

/** Replays the race's neutralizations and retirements at the point where they happened. */
function stepScript(state: RaceState, script: NonNullable<RaceState['script']>): void {
  const leader = state.cars.reduce((a, b) => (b.totalProgress > a.totalProgress ? b : a));
  const flag = script.flags[0];
  if (flag && leader.totalProgress >= flag.atProgress) {
    script.flags.shift();
    state.flag = flag.type;
    state.scLapsRemaining = flag.laps;
  }
  for (const out of script.retirements) {
    const car = state.cars.find((c) => c.driverId === out.driverId);
    if (car && !car.dnf && !car.finished && car.totalProgress >= out.atProgress) car.dnf = true;
  }
}

/** Applies a pit-wall command to one car. MUTATES `state` in place. */
export function applyDriverCommand(
  state: RaceState,
  driverId: string,
  patch: Partial<DriverStrategyCommand>
): void {
  const car = state.cars.find((c) => c.driverId === driverId);
  if (!car) return;
  if (car.isPlayer) {
    state.chronicle?.commands.push({ driverId, atProgress: car.totalProgress, patch });
  }

  // Smart SWAP: always instruct whichever player car is ahead to yield to the trailing teammate
  if (patch.teamOrder === 'SWAP') {
    const playerCars = state.cars.filter((c) => c.isPlayer && !c.dnf);
    if (playerCars.length === 2) {
      const [lead, trail] =
        playerCars[0].position < playerCars[1].position
          ? [playerCars[0], playerCars[1]]
          : [playerCars[1], playerCars[0]];
      lead.strategy = { ...lead.strategy, teamOrder: 'SWAP' };
      trail.strategy = { ...trail.strategy, teamOrder: 'NONE' };
      addEvent(state, {
        type: 'RADIO',
        severity: 'info',
        title: `Orden de Equipo — Intercambiar (${lead.code} ⇄ ${trail.code})`,
        message: `${lead.code} dejará pasar a ${trail.code} en cuanto se acerque a menos de 2.2s.`,
        driverCode: lead.code,
      });
      const { teamOrder: _to, ...rest } = patch;
      if (Object.keys(rest).length > 0) {
        car.strategy = { ...car.strategy, ...rest };
      }
      return;
    }
  }

  if (patch.teamOrder === 'HOLD_UP' && car.strategy.teamOrder !== 'HOLD_UP') {
    addEvent(state, {
      type: 'RADIO',
      severity: 'warning',
      title: `Orden de Equipo — ${car.code} retiene rivales`,
      message: `${car.code} defenderá al límite para frenar al grupo trasero y abrir ventana de boxes.`,
      driverCode: car.code,
    });
  }

  car.strategy = { ...car.strategy, ...patch };
}

/** Deploys a Safety Car / VSC. MUTATES `state` in place. */
export function triggerManualSafetyCar(state: RaceState, type: 'SC' | 'VSC'): void {
  state.flag = type;
  state.scLapsRemaining = type === 'SC' ? 3 : 2;
  recordFlag(state, type);
  addEvent(state, {
    type: 'RACE_CONTROL',
    severity: 'critical',
    title: type === 'SC' ? 'SAFETY CAR DESPLEGADO' : 'VIRTUAL SAFETY CAR',
    message:
      type === 'SC'
        ? 'Neutralización en pista. Revisa ventana óptima de parada inmediata.'
        : 'VSC activo. Pérdida reducida en pit lane.',
  });
}
