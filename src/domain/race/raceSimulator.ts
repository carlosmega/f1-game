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
  wearFactorOf,
} from '../strategy/rivalWall';
import {
  duelGeometry,
  duelOutcome,
  duelSpeed,
  duelTargetGap,
  planAttack,
  planEasyPass,
  zoneAt,
} from './duels';
import { getSpeedProfile, progressAtTime, speedFactorAt, timeGapSec, timeProgress } from './speedProfile';
import { planDryStops } from '../strategy/stintModel';
import { bestSetOf, fitTyres } from '../quali/tyreSets';
import type {
  CarState,
  CircuitDefinition,
  DifficultyLevel,
  DriverStrategyCommand,
  DuelState,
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

/**
 * Following distance, centre to centre, in metres of the 3D world: a fixed part plus a time gap,
 * so a queue of cars closes up under braking and stretches out on the straights.
 */
const FOLLOW_BASE_M = 6.8;
const FOLLOW_HEADWAY_SEC = 0.2;
const FOLLOW_SC_M = 14;
/** Room a car leaves to one that is attacking it but still behind on the road. */
const FOLLOW_ATTACKER_M = 8;
/** Seconds after lights out during which cars pick any gap instead of queueing. */
const START_SCRAMBLE_SEC = 14;
/** From here on the start pack staggers out, so nobody turns in with a car on each side. */
const START_STAGGER_FROM_SEC = 5;
/** Settled into the staggered queue from here on. */
const START_STAGGERED_SEC = 10;
const START_STAGGER_SHARE = 0.3;
/** Launch grip advantage, and time after the start, that let a car carry on past the one ahead. */
const START_GRIP_EDGE = 0.02;
const START_MOMENTUM_SEC = 12;
/** Closest an attacker gets to its target while still in its slipstream. */
const TOW_GAP_M = 5.6;
/** Pace gained in the slipstream on the straights, right behind and at its limit of range. */
const TOW_BOOST = 0.03;
const TOW_RANGE_M = 45;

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
const LONG_ACCEL_MAX = 17; // real m/s², a little over what the profile asks for
const LONG_BRAKE_MAX = 60; // real m/s², about 5 g of braking
const LONG_BRAKE_INCIDENT = 90;
const FOLLOW_GAIN = 1.2; // 1/s: how fast a car drops back when inside the follow distance
const FOLLOW_BRAKE = 22; // real m/s²: the braking a follower plans with when closing in
const FOLLOW_LOOKAHEAD_M = 70;
const HARD_GAP_M = 6.2;
const TOUCH_GAP_M = 4;
/** World speed (m/s) under which a queue only matches the car ahead. */
const CRAWL_MPS = 7;

/** Duration (s) of a blocked car's look to one side before tucking back into the slipstream. */
const PEEK_DURATION_MIN = 1.25;
const PEEK_DURATION_MAX = 2.05;
/** How far ahead (s) drivers read the road, so the speed lag never makes them miss a braking point. */
const READ_AHEAD_SEC = 0.2;

function clearDuel(car: CarState): void {
  car.duel = undefined;
  car.passTargetId = undefined;
  car.passStyle = undefined;
  car.passTimer = undefined;
}

/** Spinning or crashed: others go round it instead of queueing behind. */
function outOfControl(car: CarState): boolean {
  return car.incident?.kind === 'SPIN' || car.incident?.kind === 'CRASH';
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
    aheadDelta: Map<string, number>;
    /** Following distance at a given speed (world m/s). */
    followM: (speed: number) => number;
    /** Car to stay behind whatever lane it is in. */
    queueBehind: CarState | null;
    /** Share of the following distance to keep while that car is still in another lane. */
    queueShare: number;
    /** Speed the current overtaking move asks for (world m/s). */
    duelSpeed?: number;
  }
): number {
  const { dtSec, worldLenM, realScale } = o;
  if (dtSec <= 0) return desiredDelta;
  let vDes = o.duelSpeed ?? (desiredDelta * worldLenM) / dtSec;

  // Unified 2D car-following: only cars physically overlapping our lateral hull corridor
  // (1.74 m, matching CarLayout's holdBackOverlaps width) slow us down; cleanly side-by-side
  // cars (>= 1.74 m apart) never trigger false braking.
  const corridorHit = findNearestAheadInCorridor(ordered, car, worldLenM, SIM_CAR_WIDTH_M + 0.22);
  let ahead: CarState | null = corridorHit?.ahead ?? null;
  let gapM = corridorHit?.gapM ?? Infinity;
  let beside = false;

  if (o.queueBehind) {
    const queueGapM = (o.queueBehind.totalProgress - car.totalProgress) * worldLenM;
    if (queueGapM < gapM) {
      beside = ahead !== o.queueBehind;
      ahead = o.queueBehind;
      gapM = queueGapM;
    }
  }

  // A rival that has poked its nose in front of a move that will fail is not worth braking for,
  // but whoever is up the road beyond it still is.
  if (ahead?.duel?.targetId === car.driverId && !ahead.duel.win) {
    const past = findNearestAheadInCorridor(ordered, car, worldLenM, SIM_CAR_WIDTH_M + 0.22, ahead.driverId);
    ahead = past?.ahead ?? null;
    gapM = past?.gapM ?? Infinity;
    beside = false;
  }
  // The car ahead has usually moved this tick already: measure from where it was.
  if (ahead) gapM -= (o.aheadDelta.get(ahead.driverId) ?? 0) * worldLenM;

  let aheadLeadV = 0;
  if (ahead && !outOfControl(ahead)) {
    if (gapM > -1 && gapM < FOLLOW_LOOKAHEAD_M) {
      const leadV = ((o.aheadDelta.get(ahead.driverId) ?? desiredDelta) * worldLenM) / dtSec;
      aheadLeadV = leadV;
      const followM =
        car.duel?.targetId === ahead.driverId
          ? TOW_GAP_M
          : ahead.duel?.targetId === car.driverId
            ? FOLLOW_ATTACKER_M
            : o.followM(leadV) * (beside ? o.queueShare : 1);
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
      if (ahead === o.queueBehind && spare < 0) {
        // Settled for the place behind: drop in line. Down at walking pace just match the car
        // ahead, or the back of a bunched field would grind to a halt.
        vFollow = Math.max(leadV * 0.88, leadV + FOLLOW_GAIN * spare, Math.min(leadV, CRAWL_MPS));
      } else if (gapM < 2.7) {
        vFollow = leadV;
      } else if (gapM < HARD_GAP_M) {
        const backoff = Math.min(2.0, (HARD_GAP_M - gapM) * 0.45);
        vFollow = Math.max(leadV * 0.88, leadV - backoff);
      } else if (spare > 0) {
        vFollow = Math.max(0, leadV + Math.sqrt(2 * brake * spare));
      } else {
        vFollow = Math.max(leadV * 0.88, leadV + FOLLOW_GAIN * spare);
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
  if (ahead && !outOfControl(ahead) && ahead !== o.queueBehind && gapM >= HARD_GAP_M && gapM < FOLLOW_LOOKAHEAD_M) {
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
function gapSeconds(ahead: CarState, car: CarState, circuit: CircuitDefinition): number {
  if (ahead.finishTime !== undefined && car.finishTime !== undefined) {
    return Math.max(0, car.finishTime - ahead.finishTime);
  }
  return Math.max(0, timeGapSec(circuit, classificationProgress(ahead), classificationProgress(car)));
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

/** Water on the track when the race starts under this sky. */
export function startingWetness(weather: WeatherCondition): number {
  return weather === 'HEAVY_RAIN' ? 72 : weather === 'LIGHT_RAIN' ? 32 : 0;
}

export function buildAiPitPlan(
  circuit: CircuitDefinition,
  startCompound: TyreCompound,
  rng: SeededRNG,
  raceFormat: RaceFormat = 'GP',
  wearFactor = 1,
  startWear?: (compound: TyreCompound) => number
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
  const plan = planDryStops(circuit, startCompound, total, rng, wearFactor, startWear);
  // Nobody stops exactly on the lap the numbers say.
  const jitter = Math.round(rng.range(-1.49, 1.49));
  return { laps: plan.laps.map((lap) => lap + jitter), compounds: plan.compounds };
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
  const initialWetness = startingWetness(startWeather);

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

    const aiPlan = buildAiPitPlan(circuit, compound, rng, raceFormat, wearFactorOf(team, driver));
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
  const profile = getSpeedProfile(circuit);

  const sorted = [...state.cars].filter((c) => !c.dnf).sort((a, b) => b.totalProgress - a.totalProgress);

  for (const car of state.cars) {
    if (!car.isPlayer || car.dnf) continue;
    const projectedTime = timeProgress(profile, car.totalProgress) - progressLoss;
    const projectedTotal = progressAtTime(profile, projectedTime);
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

    const gapToAheadSec = ahead ? Math.max(0, (timeProgress(profile, ahead.totalProgress) - projectedTime) * refLap) : null;
    const gapToBehindSec = behind ? Math.max(0, (projectedTime - timeProgress(profile, behind.totalProgress)) * refLap) : null;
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

const MOVE_TEXT: Record<PassStyle, string> = {
  STRAIGHT_TOW: 'aprovecha el rebufo y pasa antes de la frenada',
  DIVEBOMB: 'frena más tarde y se mete por dentro',
  OUTSIDE: 'aguanta en paralelo y pasa por fuera',
  SWITCHBACK: 'cruza la trazada y sale con mejor tracción',
};

/** One line per finished move: every one of the player's, and changes for the lead. */
function reportDuel(
  state: RaceState,
  car: CarState,
  target: CarState,
  duel: DuelState,
  outcome: 'WON' | 'LOST'
): void {
  const mine = car.isPlayer || target.isPlayer;
  const place = Math.min(car.position, target.position);
  if (outcome === 'WON') {
    if (car.isPlayer && target.isPlayer && target.strategy.teamOrder === 'SWAP') {
      addEvent(state, {
        type: 'RADIO',
        severity: 'info',
        title: `Intercambio de Equipo — ${target.code} cede a ${car.code}`,
        message: `${target.code} abre paso a ${car.code} por P${place}.`,
        driverCode: car.code,
      });
    } else if (mine || place === 1) {
      addEvent(state, {
        type: 'OVERTAKE',
        severity: target.isPlayer ? 'warning' : 'info',
        title: `Adelantamiento — ${car.code} sobre ${target.code}`,
        message: `${car.code} ${duel.zone < 0 ? 'pasa con mucho más ritmo' : MOVE_TEXT[duel.style]}. Ahora es P${place}${
          car.overrideActive ? ', con el Override 350kW' : ''
        }.`,
        driverCode: car.code,
      });
    }
  } else if (mine && duel.zone >= 0) {
    addEvent(state, {
      type: 'OVERTAKE',
      severity: 'info',
      title: `${target.code} aguanta el ataque de ${car.code}`,
      message: duel.deep
        ? `${car.code} llega pasado de frenada y se abre; ${target.code} cruza por dentro y conserva P${place}.`
        : duel.covers
          ? `${target.code} cubre el interior y conserva P${place}.`
          : `${car.code} se pone en paralelo, pero ${target.code} sale mejor de la curva y conserva P${place}.`,
      driverCode: car.code,
    });
  }
}

function recordRetirement(state: RaceState, car: CarState): void {
  state.chronicle?.retirements.push({ driverId: car.driverId, atProgress: car.totalProgress });
}

/** The player's car closest to `car` on the road, if within `maxSec`. */
function playerNearby(state: RaceState, car: CarState, circuit: CircuitDefinition, maxSec: number): CarState | null {
  let best: CarState | null = null;
  let bestGap = maxSec;
  for (const c of state.cars) {
    if (!c.isPlayer || c.dnf || c.finished || c.teamId === car.teamId) continue;
    const gap = Math.abs(timeGapSec(circuit, c.totalProgress, car.totalProgress));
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
  const mine = playerNearby(state, car, circuit, 5);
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
          : slickFor(state, car, circuit, lapsLeft);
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
    car.strategy.nextCompound = slickFor(state, car, circuit, lapsLeft);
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
          : slickFor(state, car, circuit, lapsLeft);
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
      const preferred: TyreCompound = slickFor(state, car, circuit, lapsLeft);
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
    car.gapToLeader = gapSeconds(leader, car, circuit);
    if (i === 0) {
      car.interval = 0;
      car.dirtyAir = 0;
      car.overrideAvailable = false;
    } else {
      const ahead = ordered[i - 1];
      const intervalSec = ahead.dnf ? 99 : gapSeconds(ahead, car, circuit);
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
  const tickLapTime = new Map<string, number>();
  const profile = getSpeedProfile(circuit);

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
      clearDuel(car);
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
        (dtSec / circuit.baseLapTimeSec) * PIT_CRAWL * speedFactorAt(profile, car.lapProgress),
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
        fitTyres(car, newCompound, bestSetOf(car, newCompound));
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
    const readAhead = ((car.longSpeed ?? 0) * READ_AHEAD_SEC) / worldLenM;
    const paceHere = speedFactorAt(profile, car.lapProgress + readAhead);
    car.longitudinalPace = paceHere;
    tickLapTime.set(car.driverId, step.freeLapTimeSec);
    const incPace = incidentPaceFactor(state.elapsedTime, car.incident);
    let progressDelta =
      (dtSec / step.effectiveLapTimeSec) *
      paceHere *
      (1 - consistencyNoise) *
      launch *
      incPace;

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
          const behindGapSec = timeGapSec(circuit, car.totalProgress, behind.totalProgress);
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
        const gap = timeGapSec(circuit, ahead.totalProgress, car.totalProgress);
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
        const followM = state.flag === 'SC' ? FOLLOW_SC_M : FOLLOW_BASE_M + 6;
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
        }
      }
    }

    // Overtaking: one decision per straight, then the move is acted out (see duels.ts)
    let hadIncidentThisTick = false;
    let duelV: number | undefined;
    let queueBehind: CarState | null = null;
    let queueShare = 1;
    // Distance to another car (world m) with both where they stood when this tick began.
    const gapNow = (other: CarState) =>
      (other.totalProgress - (tickProgressDelta.get(other.driverId) ?? 0) - car.totalProgress) * worldLenM;
    car.defendingAgainstId = undefined;

    let carAhead = car.position > 1 ? ordered[car.position - 2] : null;
    // The attacker of a move that will fail may be a nose ahead for a moment: the car to follow
    // is still the one beyond it, or the pair would drive through a queue as if it were not there.
    if (carAhead?.duel?.targetId === car.driverId && !carAhead.duel.win) {
      carAhead = car.position > 2 ? ordered[car.position - 3] : null;
    }
    const rival =
      carAhead && !carAhead.inPitLane && !carAhead.finished && !carAhead.dnf && !outOfControl(carAhead)
        ? carAhead
        : null;

    if (state.flag !== 'GREEN' || car.incident) {
      clearDuel(car);
      car.peekTargetId = undefined;
      car.peekTimer = undefined;
      if (!outOfControl(car)) queueBehind = rival;
    } else {
      const target = car.duel ? (ordered.find((c) => c.driverId === car.duel!.targetId) ?? null) : null;
      if (car.duel && (!target || target.inPitLane || target.finished || target.dnf || outOfControl(target))) {
        clearDuel(car);
      }

      if (rival && !car.duel) {
        const gapM = gapNow(rival);
        // Slipstream on the straights while reeling in the car ahead.
        if (point.isStraight && gapM > FOLLOW_BASE_M && gapM < TOW_RANGE_M) {
          progressDelta *= 1 + TOW_BOOST * (1 - gapM / TOW_RANGE_M);
        }
        const swap = car.isPlayer && rival.isPlayer && rival.strategy.teamOrder === 'SWAP';
        const edge =
          (tickLapTime.get(rival.driverId) ?? step.freeLapTimeSec) - step.freeLapTimeSec;
        const engaged =
          rival.duel !== undefined ||
          ordered.some((c) => c.duel && (c.duel.targetId === rival.driverId || c.duel.targetId === car.driverId));
        const zone = zoneAt(profile, car.lapProgress);
        const key = car.lap * 64 + zone;
        if (!engaged && !rival.incident && sinceStartSec > START_SCRAMBLE_SEC) {
          const clearRoad = point.isStraight && paceHere > 1.05;
          let move = swap || clearRoad ? planEasyPass(rival, gapM, edge, circuit, swap) : null;
          if (!move && zone >= 0 && car.duelKey !== key && !car.strategy.pitRequested) {
            car.duelKey = key;
            const plan = planAttack(
              {
                attacker: car,
                defender: rival,
                attackerDriver: driver,
                defenderDriver: findDriver(state.roster, rival.driverId),
                circuit,
                profile,
                worldLenM,
                gapM,
                paceEdgeSec: edge,
                holdUp: !car.isPlayer && rival.isPlayer && rival.strategy.teamOrder === 'HOLD_UP',
                rng,
              },
              zone
            );
            if (plan === 'PEEK') {
              car.peekTargetId = rival.driverId;
              car.peekTimer = PEEK_DURATION_MIN + rng.next() * (PEEK_DURATION_MAX - PEEK_DURATION_MIN);
            } else {
              move = plan;
            }
          }
          if (move) {
            car.duel = move;
            car.peekTargetId = undefined;
            car.peekTimer = undefined;
          }
        }
      }

      if (car.peekTargetId) {
        car.peekTimer = (car.peekTimer ?? 0) - dtSec;
        if (car.peekTimer <= 0 || car.peekTargetId !== rival?.driverId) {
          car.peekTargetId = undefined;
          car.peekTimer = undefined;
        } else {
          rival.defendingAgainstId ??= car.driverId;
        }
      }

      if (car.duel) {
        const duel = car.duel;
        const other = ordered.find((c) => c.driverId === duel.targetId)!;
        duel.sec += dtSec;
        car.passTargetId = duel.targetId;
        car.passStyle = duel.style;
        car.passTimer = duel.sec;
        const gapM = gapNow(other);
        const geo = duel.zone < 0 ? null : duelGeometry(profile.zones[duel.zone], car.lapProgress, worldLenM);
        const outcome = duelOutcome(duel, geo, gapM);
        if (outcome === 'RUNNING') {
          if (duel.covers) other.defendingAgainstId ??= car.driverId;
          const ownV = (progressDelta * worldLenM) / dtSec;
          const leadDelta = tickProgressDelta.get(other.driverId);
          const leadV = leadDelta === undefined ? (other.longSpeed ?? ownV) : (leadDelta * worldLenM) / dtSec;
          duelV = duelSpeed(duelTargetGap(duel, geo), gapM, leadV, ownV, duel.deep === true && geo !== null && geo.at < geo.apex);
        } else {
          reportDuel(state, car, other, duel, outcome);
          clearDuel(car);
        }
      } else if (rival && sinceStartSec > START_STAGGER_FROM_SEC) {
        // A clearly better getaway carries on past the car ahead.
        const momentum =
          sinceStartSec < START_MOMENTUM_SEC &&
          (car.launchGrip ?? 1) - (rival.launchGrip ?? 1) > START_GRIP_EDGE;
        if (!momentum) queueBehind = rival;
        if (sinceStartSec < START_SCRAMBLE_SEC) {
          const settled = Math.min(
            1,
            (sinceStartSec - START_STAGGER_FROM_SEC) / (START_STAGGERED_SEC - START_STAGGER_FROM_SEC)
          );
          queueShare = START_STAGGER_SHARE + (1 - START_STAGGER_SHARE) * settled;
        }
      }
    }

    {
      const duelTarget = car.duel ? ordered.find((c) => c.driverId === car.duel!.targetId) : undefined;
      const ahead = duelTarget ?? (car.position > 1 ? ordered[car.position - 2] : undefined);
      if (ahead && state.flag === 'GREEN' && !car.incident && !ahead.inPitLane && !ahead.finished && !ahead.dnf) {
        // Wheel-to-wheel collision check when genuinely battling closely (active pass or Turn-1 funnel)
        const gapM = (ahead.totalProgress - car.totalProgress) * worldLenM;
        const battlingClosely =
          car.duel?.zone !== -1 &&
          launch > 0.45 &&
          gapM >= -4.5 &&
          gapM < 9.5 &&
          (car.duel !== undefined || (sinceStartSec >= 2.5 && sinceStartSec <= 24));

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
            clearDuel(car);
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
              clearDuel(ahead);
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
        clearDuel(car);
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
      followM: (speed) => {
        if (state.flag === 'SC') return FOLLOW_SC_M;
        return FOLLOW_BASE_M + FOLLOW_HEADWAY_SEC * speed;
      },
      queueBehind,
      queueShare,
      duelSpeed: duelV,
      aheadDelta: tickProgressDelta,
    });

    const prevCompletedLaps = Math.floor(Math.max(0, car.totalProgress));
    car.totalProgress += progressDelta;
    tickProgressDelta.set(car.driverId, progressDelta);
    car.lapProgress = ((car.totalProgress % 1) + 1) % 1;
    car.totalTime += dtSec;
    car.currentLapTime += dtSec;
    // The speed on screen is the speed on the road.
    car.speedKmh = ((progressDelta / dtSec) * circuit.lengthKm) * 3600;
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
      car.gapToLeader = gapSeconds(newLeader, car, circuit);
      car.interval =
        idx === 0 || state.cars[idx - 1].dnf ? 0 : gapSeconds(state.cars[idx - 1], car, circuit);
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
        car.gapToLeader = car.dnf ? 0 : gapSeconds(state.cars[0], car, circuit);
        car.interval = idx === 0 || car.dnf ? 0 : gapSeconds(state.cars[idx - 1], car, circuit);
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
