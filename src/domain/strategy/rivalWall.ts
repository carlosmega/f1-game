import { COMPOUND_SPECS } from '../physics/physics';
import { SeededRNG } from '../rng';
import { findDriver, findTeam } from '../roster/roster';
import { timeGapSec } from '../race/speedProfile';
import { bestSetOf } from '../quali/tyreSets';
import { bestSlickFor, wearPerLap } from './stintModel';
import type {
  CarState,
  CircuitDefinition,
  DriverDefinition,
  RaceState,
  TeamDefinition,
  TyreCompound,
  WallCall,
  WallCallKind,
} from '../types';

/**
 * Rival pit walls. Each team has a style; once per lap every rival looks at the cars around it
 * and may bring its stop forward (undercut), answer a rival's stop (cover), stay out on purpose
 * (extend) or call a stop on the radio that never comes (bluff).
 *
 * Decisions use their own random draws (seed + driver + lap), so they never shift the draws of
 * the rest of the simulation.
 */

export interface WallStyle {
  id: 'ATTACK' | 'COPY' | 'PATIENT' | 'GAMBLE' | 'BLUFF' | 'BALANCED';
  label: string;
  /** One line for the player: what to expect from this wall. */
  hint: string;
  /** Chance per opportunity (one per lap) of each move, 0..1. */
  undercut: number;
  cover: number;
  extend: number;
  bluff: number;
}

export const WALL_STYLES: Record<WallStyle['id'], WallStyle> = {
  ATTACK: {
    id: 'ATTACK',
    label: 'Ataca',
    hint: 'Para antes que tú en cuanto te tiene a tiro.',
    undercut: 0.42,
    cover: 0.55,
    extend: 0.25,
    bluff: 0.06,
  },
  COPY: {
    id: 'COPY',
    label: 'Te copia',
    hint: 'Si paras, casi siempre responde en la vuelta siguiente.',
    undercut: 0.12,
    cover: 0.9,
    extend: 0.1,
    bluff: 0.05,
  },
  PATIENT: {
    id: 'PATIENT',
    label: 'Espera',
    hint: 'Prefiere alargar y salir con goma más fresca al final.',
    undercut: 0.07,
    cover: 0.25,
    extend: 0.85,
    bluff: 0.05,
  },
  GAMBLE: {
    id: 'GAMBLE',
    label: 'Arriesga',
    hint: 'Imprevisible: puede parar muy pronto o muy tarde.',
    undercut: 0.3,
    cover: 0.45,
    extend: 0.55,
    bluff: 0.14,
  },
  BLUFF: {
    id: 'BLUFF',
    label: 'Engaña',
    hint: 'Canta paradas por radio que no siempre hace.',
    undercut: 0.18,
    cover: 0.45,
    extend: 0.4,
    bluff: 0.3,
  },
  BALANCED: {
    id: 'BALANCED',
    label: 'Equilibrado',
    hint: 'Sigue su plan y responde solo si la amenaza es clara.',
    undercut: 0.18,
    cover: 0.5,
    extend: 0.35,
    bluff: 0.08,
  },
};

const TEAM_STYLE: Record<string, WallStyle['id']> = {
  mclaren: 'COPY',
  ferrari: 'GAMBLE',
  redbull: 'ATTACK',
  mercedes: 'PATIENT',
  aston: 'BLUFF',
  williams: 'BALANCED',
  alpine: 'GAMBLE',
  rb: 'ATTACK',
  haas: 'BLUFF',
  audi: 'COPY',
};

function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** Style of a team's wall. Teams of custom leagues get a fixed one from their id. */
export function wallStyleOf(teamId: string): WallStyle {
  const ids = Object.keys(WALL_STYLES) as WallStyle['id'][];
  return WALL_STYLES[TEAM_STYLE[teamId] ?? ids[hash(teamId) % ids.length]];
}

/** Share of a stop's time during which the car still advances along the lap. */
export const PIT_CRAWL = 0.14;
/** Time in the pits under each flag, relative to a stop under green. */
export const PIT_FLAG_FACTOR = { GREEN: 1, YELLOW: 1, VSC: 0.7, SC: 0.55 } as const;

/** Race time a green-flag stop costs a team, seconds. */
export function pitLossSec(circuit: CircuitDefinition, pitCrewTime = 2.5): number {
  return circuit.pitLaneLossSec + (pitCrewTime - 2.5);
}

/** How hard a car and its driver are on the tyres (1 = average). */
export function wearFactorOf(team: TeamDefinition, driver: DriverDefinition): number {
  return team.tyreWearFactor * (1 + (92 - driver.tyreManagement) * 0.012);
}

/** Racing laps a new set lasts before its cliff, for this car. */
export function tyreLifeLaps(
  state: RaceState,
  car: CarState,
  circuit: CircuitDefinition,
  compound: TyreCompound
): number {
  const factor = wearFactorOf(findTeam(state.roster, car.teamId), findDriver(state.roster, car.driverId));
  return Math.floor((COMPOUND_SPECS[compound].cliffWear - 3) / wearPerLap(circuit, compound, factor));
}

/** Fastest slick for the next `laps`, avoiding `avoid`. */
export function slickFor(
  state: RaceState,
  car: CarState,
  circuit: CircuitDefinition,
  laps: number,
  avoid?: TyreCompound
): TyreCompound {
  const factor = wearFactorOf(findTeam(state.roster, car.teamId), findDriver(state.roster, car.driverId));
  return bestSlickFor(circuit, laps, factor, avoid, (compound) => bestSetOf(car, compound)?.wear ?? 0);
}

/** True on the lap a car stopped and on its out-lap. */
export function justStopped(car: CarState): boolean {
  return car.inPitLane || (car.pitStops > 0 && car.tyreAge <= 1);
}

/**
 * Seconds `car` would come out ahead of `rival` if it stopped now, once `rival` has completed
 * the stop it is making. Negative: it would come out behind (the undercut has worked).
 */
export function marginIfPitNow(
  car: CarState,
  rival: CarState,
  circuit: CircuitDefinition,
  pitCrewTime?: number
): number {
  const gap = timeGapSec(circuit, car.totalProgress, rival.totalProgress);
  const rivalStillToLose = rival.inPitLane ? rival.pitTimer * (1 - PIT_CRAWL) : 0;
  return gap + rivalStillToLose - pitLossSec(circuit, pitCrewTime);
}

const DIFFICULTY_FACTOR = { ROOKIE: 0.6, REALISTIC: 1, ELITE: 1.25 } as const;
/** Decision window within the lap: leaves the player time to answer before the pit entry. */
const DECIDE_FROM = 0.55;
const DECIDE_TO = 0.9;
/** A stop may be brought forward at most this many laps from the plan. */
const EARLY_LAPS = 8;
const MIN_STINT_LAPS = 6;
/** Rivals within this gap of the player are close enough for the radio to matter. */
const RADIO_RANGE_SEC = 3.5;
const MAX_BLUFFS_PER_TEAM = 3;

export interface WallDecision {
  call: WallCall;
  /** Set when the car must stop this lap. */
  pitFor?: TyreCompound;
  /** Set when the planned stop moves back to this lap. */
  delayTo?: number;
}

/**
 * This lap's decision of one rival car, or null to carry on with its plan. Pure: the caller
 * applies it. Only for dry races under green; rain and safety cars have their own rules.
 */
export function decideRivalWall(
  car: CarState,
  state: RaceState,
  circuit: CircuitDefinition
): WallDecision | null {
  if (car.lapProgress < DECIDE_FROM || car.lapProgress > DECIDE_TO) return null;
  if (state.raceFormat === 'SPRINT' || state.flag !== 'GREEN' || state.trackWetness > 10) return null;
  const planned = car.aiPlannedPitLaps[0];
  const lapsLeft = state.totalLaps - car.lap;
  if (planned === undefined || COMPOUND_SPECS[car.compound].isWet || lapsLeft < 4) return null;

  const team = findTeam(state.roster, car.teamId);
  const style = wallStyleOf(car.teamId);
  const factor = DIFFICULTY_FACTOR[state.difficulty ?? 'REALISTIC'];
  const rng = new SeededRNG((state.seed ^ hash(car.driverId)) + car.lap * 7919);
  const roll = (chance: number) => rng.next() < Math.min(0.97, chance * factor);
  const make = (kind: WallCallKind, target: CarState): WallCall => ({
    lap: car.lap,
    kind,
    driverId: car.driverId,
    teamId: car.teamId,
    targetId: target.driverId,
  });

  // The next set must reach the following stop (or the flag), and the current one be used up
  // enough for the change to be worth it.
  const until = (car.aiPlannedPitLaps[1] ?? state.totalLaps) - car.lap;
  const onlyDry = car.usedDryCompounds.length < 2 ? car.usedDryCompounds[0] : undefined;
  const plannedNext = car.aiNextCompounds[0];
  const next =
    plannedNext && tyreLifeLaps(state, car, circuit, plannedNext) >= until
      ? plannedNext
      : slickFor(state, car, circuit, until, car.aiPlannedPitLaps.length > 1 ? undefined : onlyDry);
  const canStop =
    car.tyreAge >= MIN_STINT_LAPS &&
    car.lap >= planned - EARLY_LAPS &&
    tyreLifeLaps(state, car, circuit, next) >= until;

  const others = state.cars.filter((c) => !c.dnf && !c.finished && c.teamId !== car.teamId);
  const gapTo = (o: CarState) => timeGapSec(circuit, o.totalProgress, car.totalProgress);

  // 1. Someone behind has just stopped and would get past: answer or stay out on purpose.
  let threat: CarState | null = null;
  let threatMargin = Infinity;
  for (const o of others) {
    if (!justStopped(o) || o.totalProgress > car.totalProgress) continue;
    const margin = marginIfPitNow(car, o, circuit, team.pitCrewTime);
    if (margin < -1.5 || margin > 2.5) continue;
    if (Math.abs(margin) < Math.abs(threatMargin)) {
      threat = o;
      threatMargin = margin;
    }
  }
  if (threat) {
    if (canStop && roll(style.cover)) return { call: make('COVER', threat), pitFor: next };
    const lapWear = car.tyreWear / Math.max(1, car.tyreAge);
    const cliffLaps = Math.floor((COMPOUND_SPECS[car.compound].cliffWear - car.tyreWear) / Math.max(0.5, lapWear));
    const delayTo = Math.min(planned + 5, car.lap + cliffLaps, state.totalLaps - 5);
    if (delayTo > planned && roll(style.extend)) return { call: make('EXTEND', threat), delayTo };
  }

  // 2. Stuck behind a rival that has not stopped: go first.
  const ahead = others
    .filter((o) => gapTo(o) > 0)
    .reduce<CarState | null>((best, o) => (!best || gapTo(o) < gapTo(best) ? o : best), null);
  if (
    canStop &&
    ahead &&
    !ahead.inPitLane &&
    gapTo(ahead) < 2.6 &&
    ahead.pitStops <= car.pitStops &&
    ahead.tyreAge >= MIN_STINT_LAPS
  ) {
    const loss = pitLossSec(circuit, team.pitCrewTime);
    const traffic = state.cars.some((o) => {
      if (o === car || o.dnf || o.finished) return false;
      const g = gapTo(o) + loss; // > 0: ahead of where this car rejoins
      return g > 0 && g < 1.3;
    });
    if (roll(style.undercut * (traffic ? 0.25 : 1))) {
      return { call: make('UNDERCUT', ahead), pitFor: next };
    }
  }

  // 3. A stop called on the radio for the player to hear.
  const prey = state.cars
    .filter((c) => c.isPlayer && !c.dnf && !c.inPitLane && Math.abs(gapTo(c)) <= RADIO_RANGE_SEC)
    .sort((a, b) => Math.abs(gapTo(a)) - Math.abs(gapTo(b)))[0];
  if (
    prey &&
    canStop &&
    car.lap < planned &&
    prey.tyreAge >= MIN_STINT_LAPS &&
    prey.pitStops <= car.pitStops &&
    !prey.strategy.pitRequested
  ) {
    const mine = (state.chronicle?.calls ?? []).filter(
      (c) => c.teamId === car.teamId && c.kind === 'BLUFF'
    );
    const recent = mine.some((c) => car.lap - c.lap < 3);
    if (!recent && mine.length < MAX_BLUFFS_PER_TEAM && roll(style.bluff)) {
      return { call: { ...make('BLUFF', prey), onRadio: true } };
    }
  }
  return null;
}

/** Whether a real stop aimed at the player is overheard (so the radio is not always a lie). */
export function isOverheard(state: RaceState, call: WallCall): boolean {
  const target = state.cars.find((c) => c.driverId === call.targetId);
  const car = state.cars.find((c) => c.driverId === call.driverId);
  if (!target?.isPlayer || !car) return false;
  const rng = new SeededRNG((state.seed ^ hash(`${call.driverId}-radio`)) + call.lap * 104729);
  return rng.next() < 0.6;
}

/** How a team's radio has behaved so far: times heard, and how many were bluffs. */
export function radioRecord(state: RaceState, teamId: string): { heard: number; bluffs: number } {
  const calls = (state.chronicle?.calls ?? []).filter((c) => c.teamId === teamId && c.onRadio);
  // A call still in the air is not counted: that would give it away.
  const settled = calls.filter((c) => c.kind !== 'BLUFF' || c.fooled !== undefined).filter((c) => {
    const car = state.cars.find((k) => k.driverId === c.driverId);
    return !car || car.lap > c.lap || car.inPitLane;
  });
  return { heard: settled.length, bluffs: settled.filter((c) => c.kind === 'BLUFF').length };
}
