import { getCircuitById } from '../circuits/circuits';
import { COMPOUND_SPECS, computeTyreWearPenalty, computeWetnessPenalty } from '../physics/physics';
import { getSimTrack2D, sampleSimTrack2D } from '../race/simTrack2D';
import { getSpeedProfile, progressAtTime, speedFactorAt, timeProgress } from '../race/speedProfile';
import { SeededRNG } from '../rng';
import { findDriver, findTeam } from '../roster/roster';
import { wearFactorOf } from '../strategy/rivalWall';
import { wearPerLap } from '../strategy/stintModel';
import type {
  CarState,
  CircuitDefinition,
  QualiCar,
  QualiPush,
  QualiSegmentId,
  QualiState,
  RaceState,
  TyreCompound,
  TyreSet,
} from '../types';
import { allocateTyreSets, bestSetOf, fitTyres, isNewSet, storeFittedSet } from './tyreSets';

/**
 * Playable qualifying. Every car really drives: a warm-up lap, a timed lap against the clock and
 * a slow lap home, among the other cars, on asphalt that gains grip with every lap and may get
 * wet. The state is a RaceState with `quali` set, so the 3D scene and the map draw it as they
 * draw a race.
 *
 * Random draws come from (seed, driver, segment, run), never from a shared stream: the result
 * depends on what each car does, not on the simulation speed.
 */

/** Lap time of each kind of slow lap, as a multiple of the circuit's lap time. */
const SLOW_LAP = { OUT: 1.28, COOL: 1.36, IN: 1.32 } as const;
/** Length of each segment, in laps at racing speed. */
const SEGMENT_LAPS: Record<QualiSegmentId, number> = { Q1: 7.6, Q2: 7.1, Q3: 7.1, SQ: 7.6 };
/** Cars that reach Q2 and Q3. */
const Q2_CARS = 15;
const Q3_CARS = 10;

/** Fast laps on a warm engine map with little fuel, against a race lap on fresh mediums. */
const QUALI_PACE_SEC = -1.35;
/** What a dirty track costs at the start, and laps of all cars that wear 63 % of it away. */
const GREEN_TRACK_SEC = 1.15;
const RUBBER_LAPS = 95;
/** Time a compound misses on its first fast lap because one warm-up lap is not enough. */
const WARM_UP_SEC: Partial<Record<TyreCompound, number>> = { MEDIUM: 0.18, HARD: 0.42 };
/** Wear of each kind of lap against a race lap. */
const FAST_WEAR = 1.35;
const SLOW_WEAR = 0.35;

export const PUSH_LEVELS: Record<
  QualiPush,
  { label: string; hint: string; paceSec: number; mistake: number; spreadSec: number }
> = {
  SAFE: { label: 'Segura', hint: 'Deja margen: casi nunca falla, cuesta un cuarto de segundo.', paceSec: 0.25, mistake: 0.015, spreadSec: 0.06 },
  PUSH: { label: 'A fondo', hint: 'El ritmo normal de clasificación.', paceSec: 0, mistake: 0.06, spreadSec: 0.09 },
  LIMIT: { label: 'Al límite', hint: 'Gana algo más de una décima, con riesgo de fallar, de perder el tiempo o de acabar en el muro.', paceSec: -0.14, mistake: 0.2, spreadSec: 0.13 },
};

/** Seconds a car spends in its garage between runs. */
const TURNAROUND_SEC = 25;
/** The session restarts this long after a red flag at the earliest. */
const RED_FLAG_SEC = 45;
const RED_FLAG_MAX_SEC = 110;
/** Pit-lane speed, m/s. */
const PIT_MS = 80 / 3.6;
/** World metres before the line where cars turn into the pit lane, and after it where they rejoin. */
const PIT_IN_M = 260;
const PIT_OUT_M = 95;
const LANE_CHANGE_M = 70;
/** Gap a driver opens to the car ahead before starting a timed lap, seconds. */
const LAUNCH_GAP_SEC = 4;
const SECTOR_ENDS = [1 / 3, 2 / 3];

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const wrap1 = (p: number) => ((p % 1) + 1) % 1;
const smoothstep = (t: number) => {
  const u = clamp(t, 0, 1);
  return u * u * (3 - 2 * u);
};

function drawFor(state: RaceState, driverId: string, tag: string): SeededRNG {
  let h = 2166136261 ^ state.seed;
  const text = `${driverId}|${tag}`;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  const rng = new SeededRNG(h >>> 0);
  rng.next();
  return rng;
}

function say(
  state: RaceState,
  severity: 'info' | 'warning' | 'critical',
  title: string,
  message: string,
  car?: CarState
): void {
  state.events.unshift({
    id: `quali-${state.quali!.index}-${state.events.length}-${Math.round(state.elapsedTime * 100)}`,
    lap: 0,
    timestampSec: state.elapsedTime,
    type: 'RACE_CONTROL',
    severity,
    title,
    message,
    driverCode: car?.code,
  });
  if (state.events.length > 60) state.events.length = 60;
}

export function currentSegment(quali: QualiState): QualiSegmentId {
  return quali.segments[quali.index];
}

/** Cars that survive the current segment (0 in the last one). */
export function cutSize(state: RaceState): number {
  const next = state.quali!.segments[state.quali!.index + 1];
  const limit = next === 'Q2' ? Q2_CARS : next === 'Q3' ? Q3_CARS : 0;
  return Math.min(limit, state.cars.length);
}

/** Seconds from leaving the garage to starting a timed lap. */
export function outLapSec(circuit: CircuitDefinition): number {
  return circuit.baseLapTimeSec * SLOW_LAP.OUT + 9;
}

export function segmentSeconds(circuit: CircuitDefinition, segment: QualiSegmentId): number {
  return Math.round((SEGMENT_LAPS[segment] * circuit.baseLapTimeSec) / 30) * 30;
}

/** 0 on a dusty track, towards 1 once rubbered in. */
export function trackEvolution(quali: QualiState): number {
  return 1 - Math.exp(-quali.rubberLaps / RUBBER_LAPS);
}

/** Distance (real m) of a team's garage before the start line. */
function garageM(state: RaceState, car: CarState): number {
  const idx = state.roster.teams.findIndex((t) => t.id === car.teamId);
  return 14 + Math.max(0, idx) * 11;
}

// ---- Setting up ---------------------------------------------------------------------------

/** Turns a race on the grid into its qualifying session. MUTATES `state`. */
export function beginQualifying(state: RaceState): void {
  const circuit = getCircuitById(state.circuitId);
  const sprint = state.raceFormat === 'SPRINT';
  const segments: QualiSegmentId[] = sprint
    ? ['SQ']
    : state.cars.length > Q3_CARS
      ? state.cars.length > Q2_CARS
        ? ['Q1', 'Q2', 'Q3']
        : ['Q2', 'Q3']
      : ['Q3'];

  // The sky of the race also threatens its qualifying: dry race, small chance; mixed, a real one.
  const rng = drawFor(state, 'sky', 'quali');
  const wetRace = state.forecast.some((f) => f.condition !== 'DRY');
  const totalSec = segments.reduce((sum, s) => sum + segmentSeconds(circuit, s), 0);
  const threat = rng.next();
  const chance = wetRace ? rng.range(0.55, 0.9) : rng.range(0.2, 0.5);
  const at = rng.range(0.12, 0.9) * totalSec;
  const lenSec = rng.range(130, 320);
  const peak = rng.range(24, 62);
  const real = rng.next() < chance;
  const threatened = state.trackWetness < 16 && threat < (wetRace ? 0.85 : circuit.rainChance * 0.6);

  state.quali = {
    segments,
    index: 0,
    phase: 'READY',
    clockSec: segmentSeconds(circuit, segments[0]),
    runSec: 0,
    redSec: 0,
    rubberLaps: 0,
    ...(threatened ? { rain: { at, lenSec, peak, chance, real } } : {}),
    sectorBest: [],
  };
  state.status = 'RACING';
  state.lightsOutAt = undefined;
  state.events = [];
  state.pitProjections = {};
  for (const car of state.cars) {
    car.tyreSets = allocateTyreSets(state.raceFormat ?? 'GP');
    car.tyreSetId = undefined;
    car.quali = {
      phase: 'GARAGE',
      push: 'PUSH',
      auto: !car.isPlayer,
      fastLeft: 0,
      runs: 0,
      totalRuns: 0,
      lapsThisRun: 0,
      nextLine: 0,
      readyAt: 0,
      best: {},
      sectors: [],
      bestSectors: [],
      lossSec: 0,
      trafficSec: 0,
      met: [],
      plan: { first: 0, lastMargin: 0 },
    };
    car.bestLapTime = 0;
    car.lastLapTime = 0;
    parkInGarage(state, car);
  }
  planSegment(state, circuit);
  rank(state);
}

function parkInGarage(state: RaceState, car: CarState): void {
  const circuit = getCircuitById(state.circuitId);
  const track = getSimTrack2D(circuit);
  const q = car.quali!;
  if (car.tyreSetId !== undefined) storeFittedSet(car);
  q.phase = 'GARAGE';
  q.fastLeft = 0;
  q.lossSec = 0;
  q.lapStart = undefined;
  q.mistake = undefined;
  q.readyAt = state.quali!.runSec + TURNAROUND_SEC;
  car.inGarage = true;
  car.totalProgress = 2 - garageM(state, car) / (circuit.lengthKm * 1000);
  car.lapProgress = wrap1(car.totalProgress);
  car.speedKmh = 0;
  car.longSpeed = 0;
  car.dirtyAir = 0;
  car.simLane = track.pitLane;
  car.simDev = track.pitLane - sampleSimTrack2D(track, car.lapProgress).racingLineLane;
  if (!car.dnf) car.incident = undefined;
}

/** Each wall decides when it wants to run in the segment that is about to start. */
function planSegment(state: RaceState, circuit: CircuitDefinition): void {
  const quali = state.quali!;
  const segment = currentSegment(quali);
  const length = segmentSeconds(circuit, segment);
  for (const car of state.cars) {
    const q = car.quali!;
    const rng = drawFor(state, car.driverId, `plan-${segment}`);
    // Weak cars start early to bank a time; strong ones wait for a better track.
    const strength = 1 - expectedRank(state, car) / Math.max(1, state.cars.length);
    q.runs = 0;
    q.readyAt = 0;
    q.last = undefined;
    q.sectors = [];
    q.bestSectors = [];
    q.bestOn = undefined;
    q.trafficSec = 0;
    const lastMargin = rng.range(6, 24) + rng.next() ** 2 * 55;
    const wish = rng.range(2, 30) + strength * rng.range(0.02, 0.3) * length;
    // Never so late that a second run no longer fits.
    const latest = length - 2 * outLapSec(circuit) - circuit.baseLapTimeSec * (1 + SLOW_LAP.IN) - TURNAROUND_SEC - 8;
    q.plan = { first: quali.runSec + clamp(Math.min(wish, latest - rng.range(0, 40)), 1, length), lastMargin };
  }
}

/** Where the car should be on pure pace, 0 = quickest. */
function expectedRank(state: RaceState, car: CarState): number {
  const own = basePace(state, car);
  let rank = 0;
  for (const other of state.cars) if (basePace(state, other) < own) rank++;
  return rank;
}

/** Lap time of car and driver against the reference, seconds. */
function basePace(state: RaceState, car: CarState): number {
  const driver = findDriver(state.roster, car.driverId);
  const help =
    state.difficulty === 'ROOKIE'
      ? car.isPlayer
        ? -0.1
        : 0.12
      : state.difficulty === 'ELITE' && !car.isPlayer
        ? -0.1
        : 0;
  return findTeam(state.roster, car.teamId).carPaceDelta + (95 - driver.pace) * 0.055 + help;
}

// ---- What a lap is worth ------------------------------------------------------------------

/** Lap time lost to water on the track, seconds. */
function waterSec(state: RaceState, car: CarState): number {
  const wet = state.trackWetness;
  const driver = findDriver(state.roster, car.driverId);
  const skill = wet > 20 ? (92 - driver.wetSkill) * 0.06 * Math.min(1, wet / 60) : 0;
  return computeWetnessPenalty(car.compound, wet) + (wet / 100) * 5.8 + skill;
}

/** Tyre part of a fast lap on a set: compound, wear and how many warm-up laps it has had. */
export function setPaceSec(compound: TyreCompound, wear: number, fastLapsDone = 0): number {
  const warm = fastLapsDone === 0 ? (WARM_UP_SEC[compound] ?? 0) : 0;
  return COMPOUND_SPECS[compound].basePaceDelta + computeTyreWearPenalty(compound, wear) + warm;
}

/** Wear a set takes in a run with `fastLaps` timed laps, in %. */
export function runWear(state: RaceState, car: CarState, compound: TyreCompound, fastLaps: number): number {
  const circuit = getCircuitById(state.circuitId);
  const factor = wearFactorOf(findTeam(state.roster, car.teamId), findDriver(state.roster, car.driverId));
  const laps = fastLaps * FAST_WEAR + (fastLaps + 1) * SLOW_WEAR;
  return wearPerLap(circuit, compound, factor) * laps;
}

function startFastLap(state: RaceState, circuit: CircuitDefinition, car: CarState, at: number): void {
  const quali = state.quali!;
  const q = car.quali!;
  const level = PUSH_LEVELS[q.push];
  const rng = drawFor(state, car.driverId, `lap-${q.totalRuns}-${q.lapsThisRun}`);
  const driver = findDriver(state.roster, car.driverId);
  const spread = level.spreadSec * (1 + (92 - driver.consistency) * 0.05);
  q.phase = 'FLY';
  q.lapStart = at;
  q.sectors = [];
  q.met = [];
  q.trafficSec = 0;
  q.lossSec = 0;
  q.paceSec =
    circuit.baseLapTimeSec +
    QUALI_PACE_SEC +
    basePace(state, car) +
    setPaceSec(car.compound, car.tyreWear, q.lapsThisRun) +
    (1 - trackEvolution(quali)) * GREEN_TRACK_SEC +
    level.paceSec +
    // A great lap is rarer than an ordinary one: most of the spread is time lost.
    clamp(rng.gaussian(), -1.6, 2.6) * spread;

  const slippery = 1 + Math.min(1.6, waterSec(state, car) / 9);
  const odds = level.mistake * (1 + (92 - driver.consistency) * 0.06) * slippery * (circuit.isStreetCircuit ? 1.15 : 1);
  const roll = rng.next();
  const kindRoll = rng.next();
  const where = rng.range(0.12, 0.93);
  const cost = rng.range(0.3, 1.5);
  q.mistake = undefined;
  if (roll < odds) {
    const wall = (q.push === 'LIMIT' ? 0.13 : q.push === 'PUSH' ? 0.07 : 0) * (circuit.isStreetCircuit ? 1.9 : 1);
    // Rookie walls never lose a player car to the barriers.
    const crash = kindRoll < wall && !(car.isPlayer && state.difficulty === 'ROOKIE');
    q.mistake = crash
      ? { kind: 'CRASH', at: where, sec: 0 }
      : kindRoll < 0.55
        ? { kind: 'LIMITS', at: where, sec: 0 }
        : { kind: 'LOCKUP', at: where, sec: cost };
  }
  q.lapsThisRun += 1;
}

// ---- Orders -------------------------------------------------------------------------------

export type QualiOrder =
  | { kind: 'OPEN' }
  | { kind: 'SEND'; driverId: string; setId?: number; compound: TyreCompound; push: QualiPush; laps: 1 | 2 }
  | { kind: 'PUSH'; driverId: string; push: QualiPush }
  | { kind: 'BOX'; driverId: string }
  | { kind: 'AUTO'; driverId: string; on: boolean };

/** Why a car cannot leave its garage now, or null when it can. */
export function cannotLeave(state: RaceState, car: CarState): 'OUT' | 'CLOSED' | 'WORK' | 'LATE' | null {
  const quali = state.quali;
  const q = car.quali;
  if (!quali || !q || q.knockedOut || q.crashed) return 'OUT';
  if (quali.phase !== 'RUNNING' || q.phase !== 'GARAGE') return 'CLOSED';
  if (quali.clockSec < outLapSec(getCircuitById(state.circuitId)) - 4) return 'LATE';
  return quali.runSec < q.readyAt ? 'WORK' : null;
}

function sendOut(
  car: CarState,
  compound: TyreCompound,
  set: TyreSet | undefined,
  push: QualiPush,
  laps: number
): void {
  const q = car.quali!;
  fitTyres(car, compound, set);
  const spec = COMPOUND_SPECS[compound];
  car.tyreTemp = spec.optTempMin - 6;
  q.phase = 'OUT';
  q.push = push;
  q.fastLeft = laps;
  q.runs += 1;
  q.totalRuns += 1;
  q.lapsThisRun = 0;
  // The line right after the garage is crossed in the pit lane: the timed lap starts at the next.
  q.nextLine = 3;
  car.inGarage = false;
}

/** Applies a pit-wall order. Returns false when it makes no sense now. MUTATES `state`. */
export function orderQuali(state: RaceState, order: QualiOrder): boolean {
  const quali = state.quali;
  if (!quali) return false;
  if (order.kind === 'OPEN') return openSegment(state);
  const car = state.cars.find((c) => c.driverId === order.driverId);
  if (!car?.isPlayer || !car.quali) return false;
  const q = car.quali;
  switch (order.kind) {
    case 'SEND': {
      if (cannotLeave(state, car)) return false;
      const wet = COMPOUND_SPECS[order.compound].isWet;
      const set = car.tyreSets?.find((s) => s.id === order.setId && s.compound === order.compound);
      if (!wet && !set) return false;
      sendOut(car, order.compound, set, order.push, order.laps);
      return true;
    }
    case 'PUSH':
      if (q.phase === 'FLY') return false;
      q.push = order.push;
      return true;
    case 'BOX':
      if (q.phase === 'GARAGE' || q.phase === 'IN') return false;
      if (q.phase === 'FLY') q.last = { sec: 0, status: 'ABORTED' };
      headHome(car);
      return true;
    case 'AUTO':
      q.auto = order.on;
      return true;
  }
}

/** Opens the pit lane for the segment that is waiting, or moves on to the next one. */
function openSegment(state: RaceState): boolean {
  const quali = state.quali!;
  if (quali.phase === 'BREAK') {
    quali.index += 1;
    quali.clockSec = segmentSeconds(getCircuitById(state.circuitId), currentSegment(quali));
    quali.sectorBest = [];
    planSegment(state, getCircuitById(state.circuitId));
    rank(state);
  } else if (quali.phase !== 'READY') return false;
  quali.phase = 'RUNNING';
  state.flag = 'GREEN';
  say(state, 'info', `Comienza la ${currentSegment(quali)}`, 'Semáforo verde al final de la calle de boxes.');
  return true;
}

/** Plays the rest of the current segment at once, with the walls in charge of every car. */
export function simulateSegment(state: RaceState): void {
  const quali = state.quali;
  if (!quali) return;
  if (quali.phase === 'READY' || quali.phase === 'BREAK') openSegment(state);
  const manual = state.cars.filter((c) => c.isPlayer && !c.quali!.auto);
  for (const car of manual) car.quali!.auto = true;
  for (let i = 0; i < 20_000 && !atRest(quali); i++) stepQualifying(state, 0.2);
  for (const car of manual) car.quali!.auto = false;
}

/** True while nothing moves until the player gives an order. */
export function atRest(quali: QualiState): boolean {
  return quali.phase === 'READY' || quali.phase === 'BREAK' || quali.phase === 'DONE';
}

function headHome(car: CarState): void {
  const q = car.quali!;
  q.phase = 'IN';
  q.fastLeft = 0;
  q.lapStart = undefined;
  q.mistake = undefined;
  q.lossSec = 0;
  // Too close to the pit entry to take it: one more lap.
  q.nextLine = Math.ceil(car.totalProgress + 0.08);
}

// ---- Rival walls --------------------------------------------------------------------------

function decideRun(state: RaceState, circuit: CircuitDefinition, car: CarState): void {
  const quali = state.quali!;
  const q = car.quali!;
  if (!q.auto || cannotLeave(state, car)) return;
  const segment = currentSegment(quali);
  const wet = state.trackWetness;
  const own = q.best[segment];
  const late = outLapSec(circuit) + q.plan.lastMargin;

  let go: boolean;
  if (own === undefined) {
    const rainSoon = quali.rain && quali.rain.chance > 0.5 && quali.rain.at > quali.runSec && wet < 10;
    go = q.runs > 0 || rainSoon || quali.runSec >= q.plan.first || quali.clockSec <= late;
  } else {
    if (q.runs >= 3 || !inDanger(state, car) || quali.clockSec > late) return;
    // On a track much wetter than when the time was set there is nothing to gain.
    if (wet > 16 && COMPOUND_SPECS[q.bestOn ?? 'SOFT'].isWet === false) return;
    go = true;
  }
  if (!go) return;
  // Leave a gap to a car just gone out.
  const lineM = circuit.lengthKm * 1000;
  if (state.cars.some((c) => c !== car && !c.inGarage && c.quali!.phase === 'OUT' && (c.totalProgress - car.totalProgress) * lineM < 90)) return;

  const [compound, set] = pickSet(state, car, segment);
  const rank = expectedRank(state, car);
  const risk = drawFor(state, car.driverId, `risk-${q.totalRuns}`).next();
  const last = quali.clockSec <= late + 5;
  const push: QualiPush =
    segment === 'Q1' && rank < 6 && own === undefined && risk < 0.5
      ? 'SAFE'
      : last && risk < 0.4
        ? 'LIMIT'
        : 'PUSH';
  sendOut(car, compound, set, push, wet >= 17 ? 2 : 1);
}

/** Whether a wall thinks its time will not be enough. */
function inDanger(state: RaceState, car: CarState): boolean {
  const cut = cutSize(state);
  if (cut === 0) return true;
  if (car.position > cut - 2) return true;
  const segment = currentSegment(state.quali!);
  const line = state.cars[cut]?.quali!.best[segment];
  if (line === undefined) return car.position > cut - 5;
  return line - car.quali!.best[segment]! < 0.3;
}

function pickSet(state: RaceState, car: CarState, segment: QualiSegmentId): [TyreCompound, TyreSet | undefined] {
  const wet = state.trackWetness;
  if (wet >= 58) return ['WET', undefined];
  if (wet >= 17) return ['INTER', undefined];
  const rank = expectedRank(state, car);
  const fresh = (car.tyreSets ?? []).filter((s) => s.compound === 'SOFT' && isNewSet(s)).length;
  // Cars that expect to go through keep new softs for later, unless they are about to go out.
  const again = car.quali!.runs > 0;
  const desperate = again && car.position > cutSize(state);
  const keep =
    segment === 'Q1'
      ? desperate ? 0 : rank < 10 ? 2 : rank < 14 ? 1 : 0
      : segment === 'Q2'
        ? !desperate && rank < 11 ? 1 : 0
        : // The last run of the day is the one that deserves the new set.
          !again && fresh === 1 ? 1 : 0;
  if (segment === 'Q1' && rank < 5 && drawFor(state, car.driverId, 'save').next() < 0.25 && car.quali!.runs === 0) {
    return ['MEDIUM', bestSetOf(car, 'MEDIUM')];
  }
  const soft = bestSetOf(car, 'SOFT');
  if (fresh > keep) return ['SOFT', soft];
  const used = (car.tyreSets ?? [])
    .filter((s) => s.compound === 'SOFT' && !isNewSet(s))
    .sort((a, b) => a.wear - b.wear)[0];
  return ['SOFT', used && setPaceSec('SOFT', used.wear) < 0.3 ? used : soft];
}

// ---- One step -----------------------------------------------------------------------------

/** Advances qualifying by `dtSec`. MUTATES `state`. */
export function stepQualifying(state: RaceState, dtSec: number): void {
  const quali = state.quali;
  if (!quali || atRest(quali)) return;
  const circuit = getCircuitById(state.circuitId);
  state.elapsedTime += dtSec;

  if (quali.phase === 'RUNNING') {
    quali.clockSec -= dtSec;
    quali.runSec += dtSec;
    if (quali.clockSec <= 0) {
      quali.clockSec = 0;
      quali.phase = 'CHECKERED';
      say(state, 'info', 'Bandera a cuadros', 'Solo cuentan las vueltas que ya están en marcha.');
    }
  } else if (quali.phase === 'RED') {
    quali.redSec += dtSec;
    const clear = state.cars.every((c) => c.inGarage || c.dnf);
    if ((clear && quali.redSec > RED_FLAG_SEC) || quali.redSec > RED_FLAG_MAX_SEC) {
      for (const c of state.cars) if (!c.inGarage && !c.dnf) parkInGarage(state, c);
      quali.phase = 'RUNNING';
      state.flag = 'GREEN';
      say(state, 'info', 'Se reanuda la sesión', `Quedan ${formatClock(quali.clockSec)}.`);
    }
  }
  stepSky(state, dtSec);

  if (quali.phase === 'RUNNING') for (const car of state.cars) decideRun(state, circuit, car);
  moveCars(state, circuit, dtSec);
  rank(state);

  if (
    quali.phase === 'CHECKERED' &&
    state.cars.every((c) => c.quali!.phase !== 'FLY' || c.dnf)
  ) {
    closeSegment(state);
  }
}

export function formatClock(sec: number): string {
  const s = Math.max(0, Math.ceil(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function stepSky(state: RaceState, dtSec: number): void {
  const { rain, runSec } = state.quali!;
  const raining = Boolean(rain?.real && runSec >= rain.at && runSec < rain.at + rain.lenSec);
  const before = state.weather;
  if (rain && raining) {
    state.trackWetness = Math.min(rain.peak, state.trackWetness + (dtSec * rain.peak) / 75);
    state.quali!.rubberLaps *= 1 - dtSec / 900;
  } else {
    state.trackWetness = Math.max(0, state.trackWetness - dtSec * 0.055);
  }
  state.weather = raining
    ? 'LIGHT_RAIN'
    : state.trackWetness > 55
      ? 'HEAVY_RAIN'
      : state.trackWetness > 16
        ? 'LIGHT_RAIN'
        : 'DRY';
  if (raining && before === 'DRY') {
    say(state, 'warning', 'Empieza a llover', 'Los lisos pierden agarre por momentos.');
  }
}

function moveCars(state: RaceState, circuit: CircuitDefinition, dtSec: number): void {
  const quali = state.quali!;
  const track = getSimTrack2D(circuit);
  const profile = getSpeedProfile(circuit);
  const L = track.worldLenM;
  const realM = circuit.lengthKm * 1000;
  const base = circuit.baseLapTimeSec;
  const running = state.cars.filter((c) => !c.inGarage && !c.dnf);
  const speeds = new Map(running.map((c) => [c, c.speedKmh]));

  for (const car of running) {
    const q = car.quali!;
    const from = car.totalProgress;
    const here = wrap1(from);
    const fly = q.phase === 'FLY';
    // Metres of the 3D world travelled in the pit lane, before and after the garage.
    const leaving = q.phase === 'OUT' && from < 2 + PIT_OUT_M / L;
    const toPit = q.phase === 'IN' ? (q.nextLine - from) * L : Infinity;
    const arriving = toPit < PIT_IN_M - LANE_CHANGE_M;

    // --- Pace
    let lapSec: number = fly ? q.paceSec! + waterSec(state, car) : base * SLOW_LAP[q.phase as 'OUT' | 'COOL' | 'IN'] + state.trackWetness * 0.04;
    if (quali.phase === 'RED') lapSec *= 1.15;
    let rate = 1;
    let slowAhead = false;
    for (const other of running) {
      if (other === car) continue;
      let ds = (wrap1(other.totalProgress) - here) * L;
      if (ds < -L / 2) ds += L;
      if (ds > L / 2) ds -= L;
      const oq = other.quali!;
      const otherPit = (oq.phase === 'OUT' && other.totalProgress < 2 + PIT_OUT_M / L) || (oq.phase === 'IN' && (oq.nextLine - other.totalProgress) * L < PIT_IN_M - LANE_CHANGE_M);
      if (otherPit !== (leaving || arriving)) continue;
      if (oq.phase === 'FLY' && !fly && ds < 0 && ds > -110) slowAhead = true;
      if (ds <= 0 || ds > 320) continue;
      const gapSec = ds / Math.max(8, ((car.speedKmh / 3.6) * L) / realM);
      if (fly && oq.phase === 'FLY') {
        const straight = speedFactorAt(profile, here) > 1.12;
        if (ds < 11) rate = Math.min(rate, 0.97 * Math.min(1, speeds.get(other)! / Math.max(1, car.speedKmh)));
        else if (gapSec < 1.4 && !straight) rate = Math.min(rate, 0.992);
        else if (gapSec > 0.6 && gapSec < 4 && straight) rate = Math.max(rate, 1 + 0.009 * (1 - gapSec / 4));
      } else if (fly) {
        if (oq.phase !== 'GARAGE' && gapSec < 2 && !q.met.includes(other.driverId)) {
          q.met.push(other.driverId);
          const luck = drawFor(state, car.driverId, `met-${q.totalRuns}-${q.lapsThisRun}-${other.driverId}`).range(0.4, 1.3);
          const lost = (0.04 + 0.24 * sampleSimTrack2D(track, here).cornerStrength) * luck;
          q.lossSec += lost;
          q.trafficSec += lost;
        }
      } else if (oq.phase !== 'FLY' && ds < 16) {
        rate = Math.min(rate, ds < 9 ? 0.55 : 0.9 * Math.min(1, speeds.get(other)! / Math.max(1, car.speedKmh)));
      }
      // Backing off at the end of the warm-up lap to start with clean air, if there is time.
      if ((q.phase === 'OUT' || q.phase === 'COOL') && here > 0.84 && gapSec < LAUNCH_GAP_SEC && oq.phase !== 'IN') {
        const toLine = (1 - (timeProgress(profile, from) - Math.floor(from))) * lapSec;
        if (quali.clockSec > toLine * 1.7 + 6) rate = Math.min(rate, 0.58);
      }
    }
    if (q.lossSec > 0) {
      const slow = 0.3;
      rate *= 1 - slow;
      q.lossSec = Math.max(0, q.lossSec - dtSec * slow);
    }

    // --- Errors
    if (fly && q.mistake && !q.mistake.done && here >= q.mistake.at) {
      q.mistake.done = true;
      const side = Math.floor(q.mistake.at * 1000) % 2 === 0 ? 1 : -1;
      if (q.mistake.kind === 'CRASH') {
        crash(state, car, side, circuit);
        continue;
      }
      if (q.mistake.kind === 'LOCKUP') {
        q.lossSec += q.mistake.sec;
        car.incident = { kind: 'LOCKUP', startedAt: state.elapsedTime, durationSec: 1.4, side, parkLane: 0, spinRad: 0 };
      }
    }
    if (car.incident && state.elapsedTime - car.incident.startedAt > car.incident.durationSec) car.incident = undefined;

    // --- Movement
    let to: number;
    if (leaving || arriving) {
      const pitMs = arriving ? PIT_MS + smoothstep((toPit - 150) / 60) * 25 : PIT_MS;
      to = from + (pitMs * dtSec) / realM;
    } else {
      to = progressAtTime(profile, timeProgress(profile, from) + (dtSec * rate) / lapSec);
    }
    const speedKmh = ((to - from) * realM * 3.6) / Math.max(1e-6, dtSec);
    car.speedKmh = Math.min(355, speedKmh);
    car.longSpeed = ((to - from) * L) / Math.max(1e-6, dtSec);
    car.totalProgress = to;
    car.lapProgress = wrap1(to);
    car.activeAero = fly && speedFactorAt(profile, car.lapProgress) > 1.15 ? 'X' : 'Z';

    // --- Tyres
    const factor = wearFactorOf(findTeam(state.roster, car.teamId), findDriver(state.roster, car.driverId));
    const lapWear = wearPerLap(circuit, car.compound, factor) * (fly ? FAST_WEAR : SLOW_WEAR);
    car.tyreWear = Math.min(100, car.tyreWear + lapWear * (to - from));
    car.tyreMechanicalDeg = car.tyreWear;
    const spec = COMPOUND_SPECS[car.compound];
    const wantTemp = fly ? (spec.optTempMin + spec.optTempMax) / 2 : spec.optTempMin - 3;
    car.tyreTemp += (wantTemp - car.tyreTemp) * Math.min(1, dtSec * 0.08);

    placeAcross(car, track, { slowAhead, leaving, toPit, dtSec });

    // --- Clock
    const now = state.elapsedTime;
    const lineAt = (progress: number) => now - (dtSec * (to - progress)) / Math.max(1e-9, to - from);
    if (fly) {
      for (const [i, end] of SECTOR_ENDS.entries()) {
        const at = q.nextLine - 1 + (progressAtTime(profile, end) % 1);
        if (from < at && to >= at) closeSector(quali, q, lineAt(at), i);
      }
    }
    if (q.phase === 'IN') {
      if (to >= q.nextLine - garageM(state, car) / realM) {
        car.tyreAge += 1;
        parkInGarage(state, car);
      }
    } else if (to >= q.nextLine) {
      car.tyreAge += 1;
      crossLine(state, circuit, car, lineAt(q.nextLine));
    }
  }
}

/** Where the car is across the track: fast laps on the racing line, slow cars out of the way. */
function placeAcross(
  car: CarState,
  track: ReturnType<typeof getSimTrack2D>,
  s: { slowAhead: boolean; leaving: boolean; toPit: number; dtSec: number }
): void {
  const line = sampleSimTrack2D(track, car.lapProgress).racingLineLane;
  const L = track.worldLenM;
  const prev = car.simDev ?? 0;
  let dev: number;
  if (s.leaving || car.totalProgress < 2 + (PIT_OUT_M + LANE_CHANGE_M) / L) {
    const t = smoothstep(((car.totalProgress - 2) * L - PIT_OUT_M) / LANE_CHANGE_M);
    dev = (track.pitLane - line) * (1 - t);
  } else if (s.toPit < PIT_IN_M) {
    dev = (track.pitLane - line) * smoothstep((PIT_IN_M - s.toPit) / LANE_CHANGE_M);
  } else {
    let want = 0;
    if (car.quali!.phase !== 'FLY' && s.slowAhead) {
      const away = line > 0 ? -1 : 1;
      want = away * track.maxPassLane * 0.8 - line;
    }
    dev = prev + clamp((want - prev) * Math.min(1, s.dtSec * 1.6), -s.dtSec * 4.5, s.dtSec * 4.5);
  }
  car.simDev = dev;
  car.simLane = line + dev;
  car.simLatVel = 0;
}

function closeSector(quali: QualiState, q: QualiCar, at: number, index: number): void {
  const before = q.sectors.reduce((a, b) => a + b, 0);
  const sec = at - q.lapStart! - before;
  q.sectors[index] = sec;
  if (q.mistake?.kind === 'LIMITS' && q.mistake.done) return;
  if (!(quali.sectorBest[index] <= sec)) quali.sectorBest[index] = sec;
  if (!(q.bestSectors[index] <= sec)) q.bestSectors[index] = sec;
}

function crossLine(state: RaceState, circuit: CircuitDefinition, car: CarState, at: number): void {
  const quali = state.quali!;
  const q = car.quali!;
  if (q.phase === 'FLY') {
    finishLap(state, car, at);
    q.fastLeft -= 1;
    const again = q.fastLeft > 0 && quali.phase === 'RUNNING' && quali.clockSec > circuit.baseLapTimeSec * SLOW_LAP.COOL;
    if (again) {
      q.phase = 'COOL';
      q.nextLine += 1;
    } else {
      headHome(car);
    }
    return;
  }
  // End of a warm-up or slow lap.
  if (quali.phase === 'RUNNING') {
    startFastLap(state, circuit, car, at);
    q.nextLine += 1;
    return;
  }
  if (quali.phase === 'CHECKERED') {
    lateFor(state, car);
  }
  headHome(car);
}

function lateFor(state: RaceState, car: CarState): void {
  car.quali!.last = { sec: 0, status: 'LATE' };
  if (!car.isPlayer) return;
  say(state, 'warning', `${car.code} no llega a tiempo`, 'La bandera a cuadros cayó antes de que empezara su vuelta rápida.', car);
}

function finishLap(state: RaceState, car: CarState, at: number): void {
  const quali = state.quali!;
  const q = car.quali!;
  const segment = currentSegment(quali);
  const sec = at - q.lapStart!;
  quali.rubberLaps += 1;
  const deleted = q.mistake?.kind === 'LIMITS';
  closeSector(quali, q, at, 2);
  q.last = { sec, status: deleted ? 'DELETED' : 'OK' };
  car.lastLapTime = sec;
  if (deleted) {
    if (car.isPlayer) say(state, 'warning', `Vuelta anulada — ${car.code}`, 'Pisó fuera de los límites de la pista.', car);
    return;
  }
  const previous = q.best[segment];
  if (previous !== undefined && previous <= sec) return;
  const wasBest = state.cars.every((c) => !((c.quali!.best[segment] ?? Infinity) <= sec));
  q.best[segment] = sec;
  q.bestOn = car.compound;
  car.bestLapTime = sec;
  if (wasBest) say(state, 'info', `${car.code} marca el mejor tiempo`, formatLap(sec), car);
}

export function formatLap(sec: number): string {
  const ms = Math.round(sec * 1000);
  const rest = ms % 60_000;
  return `${Math.floor(ms / 60_000)}:${String(Math.floor(rest / 1000)).padStart(2, '0')}.${String(rest % 1000).padStart(3, '0')}`;
}

function crash(state: RaceState, car: CarState, side: -1 | 1, circuit: CircuitDefinition): void {
  const quali = state.quali!;
  const q = car.quali!;
  q.crashed = true;
  q.phase = 'IN';
  q.last = { sec: 0, status: 'ABORTED' };
  car.dnf = true;
  car.speedKmh = 0;
  car.longSpeed = 0;
  const park = circuit.isStreetCircuit ? 4.45 : 6.9;
  car.incident = { kind: 'CRASH', startedAt: state.elapsedTime, durationSec: 2.6, side, parkLane: side * park, spinRad: side * 2.2 };
  storeFittedSet(car);
  if (quali.phase === 'CHECKERED') {
    say(state, 'critical', `Accidente de ${car.code}`, 'La sesión ya había terminado.', car);
    return;
  }
  quali.phase = 'RED';
  quali.redSec = 0;
  state.flag = 'YELLOW';
  say(state, 'critical', `Bandera roja — ${car.code} contra el muro`, 'El reloj se detiene y todos vuelven a boxes.', car);
  for (const other of state.cars) {
    if (other.inGarage || other.dnf) continue;
    if (other.quali!.phase === 'FLY') other.quali!.last = { sec: 0, status: 'ABORTED' };
    if (other.quali!.phase !== 'IN') headHome(other);
  }
}

// ---- Results ------------------------------------------------------------------------------

/** Order of the session so far: who is still in, then each knocked-out group. MUTATES positions. */
function rank(state: RaceState): void {
  const { segments, index } = state.quali!;
  const reached = (car: CarState) => {
    const out = car.quali!.knockedOut;
    return out ? segments.indexOf(out) : index;
  };
  const value = (car: CarState, at: number) => car.quali!.best[segments[at]] ?? Infinity;
  const compare = (a: CarState, b: CarState): number => {
    const ra = reached(a);
    const rb = reached(b);
    if (ra !== rb) return rb - ra;
    // Without a time in this segment, the previous one decides.
    for (let at = ra; at >= 0; at--) {
      const ta = value(a, at);
      const tb = value(b, at);
      if (ta !== tb) return ta - tb;
    }
    return a.gridPosition - b.gridPosition;
  };
  state.cars.sort(compare);
  state.cars.forEach((car, i) => {
    car.position = i + 1;
  });
}

function closeSegment(state: RaceState): void {
  const quali = state.quali!;
  const segment = currentSegment(quali);
  for (const car of state.cars) {
    if (car.inGarage) continue;
    if (car.isPlayer && (car.quali!.phase === 'OUT' || car.quali!.phase === 'COOL')) lateFor(state, car);
    if (car.dnf) car.inGarage = true;
    else parkInGarage(state, car);
  }
  rank(state);
  const cut = cutSize(state);
  state.flag = 'GREEN';
  if (cut === 0) {
    quali.phase = 'DONE';
    const pole = state.cars[0];
    say(state, 'info', `Pole position para ${pole.code}`, `${formatLap(pole.quali!.best[segment] ?? 0)}. La parrilla está formada.`, pole);
    return;
  }
  for (const car of state.cars) {
    if (car.position > cut && !car.quali!.knockedOut) car.quali!.knockedOut = segment;
  }
  quali.phase = 'BREAK';
  const out = state.cars.filter((c) => c.quali!.knockedOut === segment).map((c) => c.code);
  say(state, 'info', `Fin de la ${segment}`, `Eliminados: ${out.join(', ')}.`);
}

// ---- What the pit wall can read ------------------------------------------------------------

/** Clear road at the pit exit if a car left now: seconds to the nearest car on track. */
export function pitExitGapSec(state: RaceState): number {
  const circuit = getCircuitById(state.circuitId);
  const joinSec = 9;
  const join = (PIT_OUT_M + LANE_CHANGE_M) / getSimTrack2D(circuit).worldLenM;
  let best = 99;
  for (const car of state.cars) {
    if (car.inGarage || car.dnf || !car.quali) continue;
    const { phase } = car.quali;
    const lapSec = circuit.baseLapTimeSec * (phase === 'FLY' || phase === 'GARAGE' ? 1 : SLOW_LAP[phase]);
    let away = wrap1(car.totalProgress + joinSec / lapSec - join);
    if (away > 0.5) away -= 1;
    best = Math.min(best, Math.abs(away) * lapSec);
  }
  return best;
}

/** Rain the forecast still sees coming, or null. */
export function rainThreat(quali: QualiState): { inSec: number; chance: number } | null {
  if (!quali.rain) return null;
  const inSec = quali.rain.at - quali.runSec;
  return inSec > 0 && inSec < 900 ? { inSec, chance: quali.rain.chance } : null;
}
