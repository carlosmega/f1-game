import { getCircuitById, getTrackPointAt, gridSlotProgress, worldTrackLengthM } from '../circuits/circuits';
import { launchPaceFactor, rollLaunchTraits, rollStartTiming } from './start';
import { COMPOUND_SPECS, evaluateCarPhysicsTick } from '../physics/physics';
import { SeededRNG } from '../rng';
import { findDriver, findTeam, normalizeRoster } from '../roster/roster';
import type {
  CarState,
  CircuitDefinition,
  DriverStrategyCommand,
  PitExitProjection,
  RaceEventLog,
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
const PASS_MAX_SEC = 6;

export interface CreateRaceOptions {
  circuitId: string;
  playerTeamId: string;
  seed?: number;
  startingCompounds?: Record<string, TyreCompound>;
  forceWeather?: 'AUTO' | 'DRY' | 'MIXED' | 'WET';
  /** Teams & drivers to race with. Defaults to the official 2026 grid. */
  roster?: Roster;
}

function generateWeatherForecast(
  circuit: CircuitDefinition,
  rng: SeededRNG,
  forceWeather: 'AUTO' | 'DRY' | 'MIXED' | 'WET' = 'AUTO'
): WeatherForecastSlot[] {
  const laps = circuit.laps;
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
  rng: SeededRNG
): { laps: number[]; compounds: TyreCompound[] } {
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
  const forecast = generateWeatherForecast(circuit, rng, options.forceWeather ?? 'AUTO');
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

    const aiPlan = buildAiPitPlan(circuit, compound, rng);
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
      fuelKg: 74,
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
      finished: false,
      dnf: false,
      telemetry: [],
      aiPlannedPitLaps: aiPlan.laps,
      aiNextCompounds: aiPlan.compounds,
    };
  });

  // Start sequence: when the lights go out and how each driver gets away. Rolled after
  // everything else so the rest of the race set-up keeps its random draws.
  const startTiming = rollStartTiming(rng);
  for (const car of cars) {
    const driver = findDriver(roster, car.driverId);
    Object.assign(car, rollLaunchTraits(rng, driver.consistency, startWeather !== 'DRY'));
  }

  const initialEvents: RaceEventLog[] = [
    {
      id: `evt-start-${seed}`,
      lap: 1,
      timestampSec: 0,
      type: 'RACE_CONTROL',
      severity: 'info',
      title: 'Parrilla Lista — Reglamento F1 2026',
      message: `${circuit.name} (${circuit.laps} vueltas). Aerodinámica Activa Z/X habilitada. Clima inicial: ${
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
    totalLaps: circuit.laps,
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
  const estPitLoss = circuit.pitLaneLossSec * flagMultiplier;
  const refLap = circuit.baseLapTimeSec * (state.flag === 'SC' ? 1.42 : state.flag === 'VSC' ? 1.3 : 1.0);
  const progressLoss = estPitLoss / refLap;

  const sorted = [...state.cars].sort((a, b) => b.totalProgress - a.totalProgress);

  for (const car of state.cars) {
    if (!car.isPlayer) continue;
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

function updateAiStrategy(
  car: CarState,
  state: RaceState,
  circuit: CircuitDefinition,
  rng: SeededRNG
): void {
  if (car.isPlayer || car.finished || car.inPitLane) return;

  const lapsLeft = state.totalLaps - car.lap;
  const spec = COMPOUND_SPECS[car.compound];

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
  const ordered = [...state.cars].sort((a, b) => b.totalProgress - a.totalProgress);
  const leader = ordered[0];
  const refLap = circuit.baseLapTimeSec;

  for (let i = 0; i < ordered.length; i++) {
    const car = ordered[i];
    car.position = i + 1;
    const progGapToLeader = Math.max(0, leader.totalProgress - car.totalProgress);
    car.gapToLeader = progGapToLeader * refLap;
    if (i === 0) {
      car.interval = 0;
      car.dirtyAir = 0;
      car.overrideAvailable = false;
    } else {
      const ahead = ordered[i - 1];
      const intervalSec = Math.max(0, (ahead.totalProgress - car.totalProgress) * refLap);
      car.interval = intervalSec;
      car.dirtyAir = !car.inPitLane && intervalSec < 1.6 ? Math.max(0, 1 - intervalSec / 1.6) : 0;
      // 2026 Manual Override available within 1.0s of car ahead after lap 2 under Green flag
      car.overrideAvailable =
        state.flag === 'GREEN' && state.currentLap >= 2 && !car.inPitLane && intervalSec <= 1.05;
    }
  }

  // 3. Step each car
  let leaderLap = state.currentLap;
  const activePitTeams = new Set(state.cars.filter((c) => c.inPitLane).map((c) => c.teamId));

  for (const car of ordered) {
    if (car.finished) continue;

    // Standing start: on the grid until the lights go out and this driver reacts, then a
    // launch ramp from standstill. Race time starts counting at lights out, as in F1.
    const launch = launchPaceFactor(state.elapsedTime, state.lightsOutAt, car);
    if (launch === 0) {
      car.speedKmh = 0;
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
      car.currentLapTime += dtSec;
      car.totalTime += dtSec;
      // Crawl slowly through pit lane exit
      car.totalProgress += (dtSec / circuit.baseLapTimeSec) * 0.14;
      car.lapProgress = ((car.totalProgress % 1) + 1) % 1;

      if (car.pitTimer <= 0) {
        car.inPitLane = false;
        car.pitTimer = 0;
        const newCompound = car.strategy.nextCompound;
        const newSpec = COMPOUND_SPECS[newCompound];
        car.compound = newCompound;
        car.tyreWear = 0;
        car.tyreMechanicalDeg = 0;
        car.tyreThermalDeg = 0;
        car.tyreAge = 0;
        car.tyreTemp = newSpec.optTempMin + 3;
        car.pitStops += 1;
        car.strategy.pitRequested = false;
        if (!newSpec.isWet && !car.usedDryCompounds.includes(newCompound)) {
          car.usedDryCompounds.push(newCompound);
        }
        if (!car.isPlayer) {
          if (car.aiPlannedPitLaps.length > 0) car.aiPlannedPitLaps.shift();
          if (car.aiNextCompounds.length > 0) car.aiNextCompounds.shift();
        }
        if (car.isPlayer || car.position <= 6) {
          addEvent(state, {
            type: 'PIT',
            severity: car.isPlayer ? 'warning' : 'info',
            title: `BOX Completado — ${car.code}`,
            message: `${car.name} monta ${newSpec.label} (Parada #${car.pitStops}).`,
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
    });

    // Small per-tick driver consistency jitter + realistic straight acceleration vs corner braking
    const consistencyNoise = (100 - driver.consistency) * 0.002 * rng.gaussian();
    const cornerSpeedCurve = point.isStraight
      ? 1.15
      : Math.max(0.68, 0.94 - point.curvature * 0.28);
    let progressDelta =
      (dtSec / step.effectiveLapTimeSec) * cornerSpeedCurve * (1 - consistencyNoise) * launch;

    // Safety Car bunching logic: trailing cars close smoothly while keeping realistic ~1.1s spacing
    if (state.flag === 'SC' && car.position > 1) {
      const ahead = ordered[car.position - 2];
      const gap = (ahead.totalProgress - car.totalProgress) * refLap;
      if (gap > 1.6) {
        progressDelta *= 1.12;
      } else if (gap < 0.95) {
        progressDelta *= 0.86;
      }
    }

    // Overtaking / Blocking physics against car directly ahead (realistic minimum physical clearance)
    if (car.position === 1 || state.flag !== 'GREEN') car.passTargetId = undefined;
    if (car.position > 1 && state.flag === 'GREEN') {
      const ahead = ordered[car.position - 2];
      if (!ahead.inPitLane && !ahead.finished) {
        // Closest a car follows another, in metres of the 3D world where cars are drawn at real
        // size (~2.5 car lengths centre to centre). As a fixed lap fraction it came out at ~7 m
        // on screen: cars sat almost on each other's gearbox.
        // Opening seconds: the pack runs nose-to-tail into turn 1, then spreads to normal gaps.
        const sinceStart = state.lightsOutAt === undefined ? Infinity : state.elapsedTime - state.lightsOutAt;
        const followM = MIN_FOLLOW_M_START + (MIN_FOLLOW_M - MIN_FOLLOW_M_START) * Math.min(1, Math.max(0, (sinceStart - 10) / 15));
        const minFollowProgress = followM / worldTrackLengthM(circuit);
        // A committed move ends once the order changed (done) or someone else is now ahead.
        if (car.passTargetId && car.passTargetId !== ahead.driverId) car.passTargetId = undefined;
        if (car.passTargetId) {
          car.passTimer = (car.passTimer ?? 0) + dtSec;
          if (car.passTimer > PASS_MAX_SEC) car.passTargetId = undefined;
        }
        const committed = car.passTargetId === ahead.driverId;
        const nextProg = car.totalProgress + progressDelta;
        if (!committed && nextProg > ahead.totalProgress - minFollowProgress) {
          const paceAdv = (car.speedKmh - ahead.speedKmh) / 35;
          const overtakeBonus =
            (step.overrideActive ? 0.48 : 0) +
            (step.activeAero === 'X' && point.isStraight ? 0.2 : 0) +
            (driver.racecraft - 90) * 0.015;
          const basePassRate = Math.max(
            0.05,
            Math.min(0.95, circuit.overtakingFactor * 0.55 + paceAdv * 0.25 + overtakeBonus)
          );
          // Scale probability cleanly with dtSec so 1x, 2x, 4x, and 16x have identical overtaking dynamics
          const stepPassChance = 1 - Math.pow(1 - basePassRate, Math.max(0.02, dtSec) / 0.05);
          // Only a car that is actually quicker right now can launch a move; otherwise two
          // evenly matched cars would swap places back and forth.
          if (paceAdv <= 0 || rng.next() > stepPassChance) {
            // Hold the following gap behind the car ahead (dirty air). Lifting to no less than
            // 80 % pace instead of stopping dead keeps the motion smooth if the gap was undercut
            // (e.g. right after being overtaken).
            progressDelta = Math.max(
              progressDelta * 0.8,
              Math.min(progressDelta, ahead.totalProgress - minFollowProgress - car.totalProgress)
            );
          } else {
            // Committed: the move plays out over the next ticks instead of being re-rolled
            // (and possibly cancelled) every 50 ms while the cars are alongside.
            car.passTargetId = ahead.driverId;
            car.passTimer = 0;
          }
          if (car.passTargetId === ahead.driverId && (car.isPlayer || ahead.isPlayer) && !committed) {
            addEvent(state, {
              type: 'OVERTAKE',
              severity: 'info',
              title: `Adelantamiento — ${car.code} sobre ${ahead.code}`,
              message: `${car.code} supera a ${ahead.code} por P${ahead.position}${
                step.overrideActive ? ' usando Modo Override 350kW' : ''
              }.`,
              driverCode: car.code,
            });
          }
        }
      }
    }

    const prevCompletedLaps = Math.floor(Math.max(0, car.totalProgress));
    car.totalProgress += progressDelta;
    car.lapProgress = ((car.totalProgress % 1) + 1) % 1;
    car.totalTime += dtSec;
    car.currentLapTime += dtSec;
    car.speedKmh = step.speedKmh * launch;
    car.activeAero = step.activeAero;
    car.overrideActive = step.overrideActive;
    car.tyreMechanicalDeg = Math.min(100, car.tyreMechanicalDeg + step.mechWearDelta);
    car.tyreThermalDeg = Math.min(100, car.tyreThermalDeg + step.thermalWearDelta);
    car.tyreWear = Math.min(100, car.tyreMechanicalDeg + car.tyreThermalDeg);
    car.tyreTemp = step.nextTyreTemp;
    car.batteryPct = Math.max(0, Math.min(100, car.batteryPct + step.batteryDelta));
    car.fuelKg = Math.max(0.5, car.fuelKg - step.fuelDeltaKg);

    // Pit entry check near start/finish straight
    if (car.strategy.pitRequested && car.lapProgress >= 0.94 && car.lap < state.totalLaps) {
      car.inPitLane = true;
      const doubleStackPenalty = activePitTeams.has(car.teamId) ? 3.2 : 0;
      activePitTeams.add(car.teamId);
      const pitVariance = rng.gaussian() * 0.35;
      const flagFactor = state.flag === 'SC' ? 0.55 : state.flag === 'VSC' ? 0.7 : 1.0;
      // Stationary + pit lane delta
      car.pitTimer = Math.max(
        7.5,
        (circuit.pitLaneLossSec * 0.72 + team.pitCrewTime + pitVariance + doubleStackPenalty) * flagFactor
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

  // 4. Advance Race Lap & Safety Car Logic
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
    } else if (state.currentLap >= 3 && state.currentLap <= state.totalLaps - 4) {
      // Dynamic SC / VSC probability (higher in rain or Monaco)
      const incidentProb =
        0.022 + (state.trackWetness > 25 ? 0.035 : 0) + (circuit.id === 'monaco' ? 0.03 : 0);
      const roll = rng.next();
      if (roll < incidentProb * 0.55) {
        state.flag = 'SC';
        state.scLapsRemaining = 3;
        addEvent(state, {
          type: 'RACE_CONTROL',
          severity: 'critical',
          title: 'SAFETY CAR DESPLEGADO',
          message: 'Incidente en pista. Ventana de parada gratuita (~48% menos pérdida en boxes).',
        });
      } else if (roll < incidentProb) {
        state.flag = 'VSC';
        state.scLapsRemaining = 2;
        addEvent(state, {
          type: 'RACE_CONTROL',
          severity: 'warning',
          title: 'VIRTUAL SAFETY CAR (VSC)',
          message: 'Delta obligatorio activo. Oportunidad táctica de parada reducida.',
        });
      }
    }
  }

  // 5. Re-sort standings & check race completion
  state.cars.sort((a, b) => b.totalProgress - a.totalProgress);
  const newLeader = state.cars[0];
  state.cars.forEach((car, idx) => {
    car.position = idx + 1;
    car.gapToLeader = Math.max(0, (newLeader.totalProgress - car.totalProgress) * refLap);
    car.interval =
      idx === 0 ? 0 : Math.max(0, (state.cars[idx - 1].totalProgress - car.totalProgress) * refLap);
  });

  if (state.cars.every((c) => c.finished) || (newLeader.finished && state.cars.filter((c) => c.finished).length >= 16)) {
    state.cars.forEach((c) => {
      c.finished = true;
    });
    state.status = 'FINISHED';
    addEvent(state, {
      type: 'RACE_CONTROL',
      severity: 'critical',
      title: `Bandera a Cuadros — Victoria de ${newLeader.code}`,
      message: `${newLeader.name} gana el GP en ${circuit.name}.`,
      driverCode: newLeader.code,
    });
  }

  state.pitProjections = computePitExitProjections(state, circuit);
}

/** Applies a pit-wall command to one car. MUTATES `state` in place. */
export function applyDriverCommand(
  state: RaceState,
  driverId: string,
  patch: Partial<DriverStrategyCommand>
): void {
  const car = state.cars.find((c) => c.driverId === driverId);
  if (!car) return;
  car.strategy = { ...car.strategy, ...patch };
}

/** Deploys a Safety Car / VSC. MUTATES `state` in place. */
export function triggerManualSafetyCar(state: RaceState, type: 'SC' | 'VSC'): void {
  state.flag = type;
  state.scLapsRemaining = type === 'SC' ? 3 : 2;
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
