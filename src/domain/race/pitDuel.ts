import type { CarState, CircuitDefinition, RaceState } from '../types';
import { PIT_CRAWL, PIT_FLAG_FACTOR, pitLossSec } from '../strategy/rivalWall';
import { getSpeedProfile, timeProgress } from './speedProfile';

/**
 * The race out of the pit lane. While one of the player's cars stops, somebody on the track is
 * heading for the same piece of road: this says who, and by how much the car rejoins in front of
 * them or behind. Afterwards it keeps watching the rivals that were close when the stops began,
 * and reports the moment a place changes hands through the pit lane.
 *
 * Read-only on the race: the interface calls it, the simulator does not.
 */

/** Rivals further than this from the rejoin point (s) are not a race to the line. */
const DUEL_WINDOW_SEC = 6;
/** A rival already chosen is kept until it is this far away (s). */
const DUEL_HOLD_SEC = 12;
/** Cars this close on track (s) when either one stops are fighting over that stop. */
const WATCH_WINDOW_SEC = 7;
/** Stops further apart than this are two different strategies, not a duel. */
const WATCH_MAX_LAPS = 8;
/** Closer than this at the pit exit (s) and it is anybody's. */
export const TOO_CLOSE_SEC = 0.4;

const lapSecOf = (state: RaceState, circuit: CircuitDefinition) =>
  circuit.baseLapTimeSec * (state.flag === 'SC' ? 1.42 : state.flag === 'VSC' ? 1.3 : 1);

const racing = (c: CarState) => !c.dnf && !c.finished;

/** Seconds `car` is ahead of `other` on the road right now (negative: behind). */
export function leadSec(state: RaceState, circuit: CircuitDefinition, car: CarState, other: CarState): number {
  const profile = getSpeedProfile(circuit);
  return (timeProgress(profile, car.totalProgress) - timeProgress(profile, other.totalProgress)) * lapSecOf(state, circuit);
}

/**
 * Seconds by which `car` will rejoin ahead of `rival` (negative: behind), with `rival` staying
 * out. Before the pit entry it counts the whole stop; in the pit lane, what is left of it.
 */
export function exitMarginSec(state: RaceState, circuit: CircuitDefinition, car: CarState, rival: CarState): number {
  const lead = leadSec(state, circuit, car, rival);
  if (car.inPitLane) {
    // In the lane the car still covers a little ground; the rival covers all of it.
    const lapSec = lapSecOf(state, circuit);
    return lead + car.pitTimer * ((PIT_CRAWL * lapSec) / circuit.baseLapTimeSec - 1);
  }
  const crew = state.roster.teams.find((t) => t.id === car.teamId)?.pitCrewTime;
  return lead - pitLossSec(circuit, crew) * PIT_FLAG_FACTOR[state.flag];
}

export interface PitExitDuel {
  driverId: string;
  rivalId: string;
  rivalCode: string;
  rivalColor: string;
  /** Seconds the car rejoins ahead of the rival (negative: behind). */
  marginSec: number;
  /** Seconds until the car is back on track; null before it has entered the pit lane. */
  rejoinInSec: number | null;
  /** Seconds until the rival goes past the pit exit. */
  rivalInSec: number | null;
}

/**
 * The rival the car is racing to the pit exit, or null if it rejoins on its own. Pass the rival
 * picked last time as `lockedRivalId` so the name does not flicker between two close cars.
 */
export function pickExitDuel(
  state: RaceState,
  circuit: CircuitDefinition,
  car: CarState,
  lockedRivalId?: string
): PitExitDuel | null {
  if (!racing(car) || (!car.inPitLane && !car.strategy.pitRequested)) return null;
  let best: { rival: CarState; margin: number } | null = null;
  for (const rival of state.cars) {
    if (rival.driverId === car.driverId || rival.teamId === car.teamId || !racing(rival) || rival.inPitLane) continue;
    const margin = exitMarginSec(state, circuit, car, rival);
    if (rival.driverId === lockedRivalId && Math.abs(margin) <= DUEL_HOLD_SEC) {
      best = { rival, margin };
      break;
    }
    if (Math.abs(margin) > DUEL_WINDOW_SEC) continue;
    if (!best || Math.abs(margin) < Math.abs(best.margin)) best = { rival, margin };
  }
  if (!best) return null;
  const rejoinInSec = car.inPitLane ? Math.max(0, car.pitTimer) : null;
  return {
    driverId: car.driverId,
    rivalId: best.rival.driverId,
    rivalCode: best.rival.code,
    rivalColor: best.rival.teamColor,
    marginSec: best.margin,
    rejoinInSec,
    rivalInSec: rejoinInSec === null ? null : Math.max(0, rejoinInSec + best.margin),
  };
}

// ---- Places won and lost through the pit lane ---------------------------------------------

export type PitMomentKind =
  /** Back on track just in front of a rival. */
  | 'EXIT_AHEAD'
  /** Back on track just behind one. */
  | 'EXIT_BEHIND'
  /** Back on track with nobody near. */
  | 'EXIT_CLEAR'
  /** Stopped first and came out ahead of a rival that was in front. */
  | 'UNDERCUT'
  /** Stayed out longer and came out ahead of a rival that was in front. */
  | 'OVERCUT'
  /** The rival stopped first to get by, and did not. */
  | 'DEFENDED'
  /** A rival that was behind is in front after the stops. */
  | 'LOST';

export interface PitMoment {
  id: string;
  kind: PitMomentKind;
  driverId: string;
  code: string;
  teamColor: string;
  position: number;
  rivalCode: string | null;
  rivalColor: string | null;
  /** Seconds to the rival where it applies: positive ahead of it. */
  marginSec: number | null;
  atSec: number;
}

interface Watch {
  driverId: string;
  rivalId: string;
  rivalAheadBefore: boolean;
  first: 'ME' | 'RIVAL';
  myStops: number;
  rivalStops: number;
  lap: number;
}

export interface PitWatchState {
  raceId: string;
  inLane: Record<string, boolean>;
  open: Watch[];
}

export const emptyPitWatch = (raceId: string): PitWatchState => ({ raceId, inLane: {}, open: [] });

/**
 * Advances the watch by one look at the race. Returns the new state and whatever just happened;
 * call it every time a new race state arrives.
 */
export function stepPitWatch(
  prev: PitWatchState | null,
  state: RaceState,
  circuit: CircuitDefinition
): { next: PitWatchState; moments: PitMoment[] } {
  const base = prev && prev.raceId === state.raceId ? prev : emptyPitWatch(state.raceId);
  if (state.status !== 'RACING') return { next: { ...base, open: [] }, moments: [] };
  const moments: PitMoment[] = [];
  const byId = new Map(state.cars.map((c) => [c.driverId, c]));
  const players = state.cars.filter((c) => c.isPlayer);
  const inLane: Record<string, boolean> = {};
  for (const c of state.cars) inLane[c.driverId] = c.inPitLane;
  let open = base.open;

  const moment = (kind: PitMomentKind, car: CarState, rival: CarState | null, marginSec: number | null): PitMoment => ({
    id: `${kind}-${car.driverId}-${rival?.driverId ?? 'x'}-${state.elapsedTime.toFixed(1)}`,
    kind,
    driverId: car.driverId,
    code: car.code,
    teamColor: car.teamColor,
    position: car.position,
    rivalCode: rival?.code ?? null,
    rivalColor: rival?.teamColor ?? null,
    marginSec,
    atSec: state.elapsedTime,
  });
  const watched = (a: string, b: string) => open.some((w) => w.driverId === a && w.rivalId === b);
  const nearby = (car: CarState, rival: CarState) =>
    rival.teamId !== car.teamId && racing(rival) && Math.abs(leadSec(state, circuit, car, rival)) <= WATCH_WINDOW_SEC;

  for (const car of players) {
    if (!racing(car)) continue;
    const was = base.inLane[car.driverId] ?? false;

    // Into the pit lane: note who was close, and on which side.
    if (car.inPitLane && !was) {
      const rivals = state.cars
        .filter((r) => !r.inPitLane && nearby(car, r) && !watched(car.driverId, r.driverId))
        .sort((a, b) => Math.abs(leadSec(state, circuit, car, a)) - Math.abs(leadSec(state, circuit, car, b)))
        .slice(0, 4);
      open = [
        ...open,
        ...rivals.map((r) => ({
          driverId: car.driverId,
          rivalId: r.driverId,
          rivalAheadBefore: r.totalProgress > car.totalProgress,
          first: 'ME' as const,
          myStops: car.pitStops,
          rivalStops: r.pitStops,
          lap: state.currentLap,
        })),
      ];
    }

    // Back on track: who is right there?
    if (!car.inPitLane && was) {
      let close: { rival: CarState; lead: number } | null = null;
      for (const r of state.cars) {
        if (r.driverId === car.driverId || r.teamId === car.teamId || !racing(r) || r.inPitLane) continue;
        const lead = leadSec(state, circuit, car, r);
        if (Math.abs(lead) > 4) continue;
        if (!close || Math.abs(lead) < Math.abs(close.lead)) close = { rival: r, lead };
      }
      // Waits its turn: a place won at the same moment is the better news.
      if (!close) moments.push(moment('EXIT_CLEAR', car, null, null));
      else moments.push(moment(close.lead >= 0 ? 'EXIT_AHEAD' : 'EXIT_BEHIND', car, close.rival, close.lead));
    }
  }

  // A rival stops while one of ours is close and staying out.
  for (const rival of state.cars) {
    if (rival.isPlayer || !rival.inPitLane || (base.inLane[rival.driverId] ?? false)) continue;
    for (const car of players) {
      if (!racing(car) || car.inPitLane || watched(car.driverId, rival.driverId) || !nearby(car, rival)) continue;
      open = [
        ...open,
        {
          driverId: car.driverId,
          rivalId: rival.driverId,
          rivalAheadBefore: rival.totalProgress > car.totalProgress,
          first: 'RIVAL',
          myStops: car.pitStops,
          rivalStops: rival.pitStops,
          lap: state.currentLap,
        },
      ];
    }
  }

  // Both have stopped: who is in front now?
  const still: Watch[] = [];
  for (const w of open) {
    const car = byId.get(w.driverId);
    const rival = byId.get(w.rivalId);
    if (!car || !rival || !racing(car) || !racing(rival) || state.currentLap - w.lap > WATCH_MAX_LAPS) continue;
    const meDone = car.pitStops > w.myStops && !car.inPitLane;
    const rivalDone = rival.pitStops > w.rivalStops && !rival.inPitLane;
    if (!meDone || !rivalDone) {
      still.push(w);
      continue;
    }
    const lead = leadSec(state, circuit, car, rival);
    const ahead = lead > 0;
    if (w.rivalAheadBefore && ahead) moments.push(moment(w.first === 'ME' ? 'UNDERCUT' : 'OVERCUT', car, rival, lead));
    else if (!w.rivalAheadBefore && !ahead) moments.push(moment('LOST', car, rival, lead));
    else if (!w.rivalAheadBefore && ahead && w.first === 'RIVAL') moments.push(moment('DEFENDED', car, rival, lead));
  }

  return { next: { raceId: state.raceId, inLane, open: still }, moments };
}

const RANK: Record<PitMomentKind, number> = {
  UNDERCUT: 6,
  OVERCUT: 6,
  LOST: 5,
  DEFENDED: 4,
  EXIT_AHEAD: 3,
  EXIT_BEHIND: 2,
  EXIT_CLEAR: 1,
};

/** The one worth showing when several things happen at once. */
export function headlineMoment(moments: readonly PitMoment[]): PitMoment | null {
  return moments.reduce<PitMoment | null>((best, m) => (!best || RANK[m.kind] > RANK[best.kind] ? m : best), null);
}

/** Whether the news is good, bad or neither for the player. */
export function momentTone(kind: PitMomentKind): 'good' | 'bad' | 'neutral' {
  if (kind === 'UNDERCUT' || kind === 'OVERCUT' || kind === 'DEFENDED' || kind === 'EXIT_AHEAD') return 'good';
  if (kind === 'LOST' || kind === 'EXIT_BEHIND') return 'bad';
  return 'neutral';
}
