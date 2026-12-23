import type { DuelState } from '../../domain/types';
import type { CarFrame, RaceFrame } from '../../sim/protocol';

/**
 * The TV director of the battles: picks the fight worth watching and says what is going on in it.
 * The on-screen label runs it a few times a second; the battle camera reads its choice.
 */

export type BattlePhase =
  /** Within a second, no move yet. */
  | 'CHASE'
  /** Feinting to one side. */
  | 'PEEK'
  /** Committed to a move, still in the slipstream. */
  | 'TOW'
  /** Pulled out, on the way alongside. */
  | 'MOVE'
  | 'SIDE'
  | 'PASSED'
  | 'HELD';

export interface Battle {
  attackerId: string;
  defenderId: string;
  phase: BattlePhase;
  /** Position they are fighting for. */
  place: number;
  /** Track metres between the two cars (never negative). */
  gapM: number;
  style?: DuelState['style'];
  covers: boolean;
  /** The attacker braked too late: it gets in front at the apex and cannot stay there. */
  deep?: boolean;
  /** The attacker is in front right now. */
  ahead?: boolean;
  /** When this battle came on screen and, once decided, when it was (ms). */
  since: number;
  endedAt?: number;
}

/** What the battle camera follows. */
export const battleFocus: { current: Battle | null } = { current: null };

/** How long the outcome stays on screen (ms). */
export const RESULT_MS = 2600;
/** Shortest time on one battle before cutting to a better one (ms). */
const MIN_SHOT_MS = 4500;
const CHASE_SEC = 1;
/** Closer than this (track m) the cars overlap. */
const SIDE_M = 6;
/** Lateral offset (m) that means the attacker has left the slipstream. */
const PULLED_OUT_M = 1.2;

const onTrack = (c: CarFrame) => !c.dnf && !c.inPitLane && !c.finished && !c.incident;

/** Every fight between neighbours right now. */
export function listBattles(frame: RaceFrame, lapKm: number, now: number): Battle[] {
  if (frame.quali || frame.status !== 'RACING' || frame.flag !== 'GREEN') return [];
  const byId = new Map(frame.cars.map((c) => [c.driverId, c]));
  const out: Battle[] = [];
  const busy = new Set<string>();
  const add = (attacker: CarFrame, defender: CarFrame, phase: BattlePhase) => {
    const metres = (defender.totalProgress - attacker.totalProgress) * lapKm * 1000;
    out.push({
      attackerId: attacker.driverId,
      defenderId: defender.driverId,
      phase,
      place: Math.min(attacker.position, defender.position),
      gapM: Math.max(0, metres),
      style: attacker.duel?.style,
      covers: attacker.duel?.covers ?? false,
      deep: attacker.duel?.deep,
      ahead: metres < 0,
      since: now,
    });
    busy.add(attacker.driverId).add(defender.driverId);
  };
  for (const car of frame.cars) {
    const target = car.duel && byId.get(car.duel.targetId);
    if (!target || !onTrack(car) || !onTrack(target)) continue;
    // Negative once the attacker is in front: still side by side until the move is settled.
    const metres = (target.totalProgress - car.totalProgress) * lapKm * 1000;
    const pulledOut = Math.abs((car.simLane ?? 0) - (target.simLane ?? 0)) > PULLED_OUT_M;
    add(car, target, metres < SIDE_M ? 'SIDE' : pulledOut ? 'MOVE' : 'TOW');
  }
  // The first seconds are a pack, not a chase.
  if (frame.lightsOutAt !== undefined && frame.elapsedTime < frame.lightsOutAt + 20) return out;
  for (let i = 1; i < frame.cars.length; i++) {
    const car = frame.cars[i];
    const ahead = frame.cars[i - 1];
    if (busy.has(car.driverId) || !onTrack(car) || !onTrack(ahead)) continue;
    if (car.interval > 0 && car.interval < CHASE_SEC) add(car, ahead, car.peekTargetId ? 'PEEK' : 'CHASE');
  }
  return out;
}

function interest(battle: Battle, frame: RaceFrame): number {
  const cars = frame.cars.filter((c) => c.driverId === battle.attackerId || c.driverId === battle.defenderId);
  const mine = cars.some((c) => c.isPlayer);
  const moving = battle.phase !== 'CHASE' && battle.phase !== 'PEEK';
  return (moving ? 60 : 0) + (mine ? 35 : 0) + 20 / battle.place + Math.max(0, 8 - battle.gapM / 8);
}

const samePair = (a: Battle, b: Battle) =>
  (a.attackerId === b.attackerId && a.defenderId === b.defenderId) ||
  (a.attackerId === b.defenderId && a.defenderId === b.attackerId);

/**
 * The battle to show. `scope` is a driver to stay with, or 'FIELD' to roam the whole race.
 * `prev` is what this returned last time.
 */
export function pickBattle(
  frame: RaceFrame,
  lapKm: number,
  scope: string,
  prev: Battle | null,
  now: number
): Battle | null {
  const inScope = (b: Battle) => scope === 'FIELD' || b.attackerId === scope || b.defenderId === scope;
  const current = prev && inScope(prev) ? prev : null;
  if (current?.endedAt !== undefined && now - current.endedAt < RESULT_MS) return current;

  const battles = listBattles(frame, lapKm, now).filter(inScope);
  if (current && current.endedAt === undefined) {
    const live = battles.find((b) => samePair(b, current));
    const wasMove = current.phase === 'TOW' || current.phase === 'MOVE' || current.phase === 'SIDE';
    if (wasMove && (!live || live.phase === 'CHASE' || live.phase === 'PEEK')) {
      const attacker = frame.cars.find((c) => c.driverId === current.attackerId);
      const defender = frame.cars.find((c) => c.driverId === current.defenderId);
      // A stop, a crash or a flag ends the battle without a winner.
      if (attacker && defender && onTrack(attacker) && onTrack(defender) && frame.flag === 'GREEN') {
        return {
          ...current,
          phase: attacker.position < defender.position ? 'PASSED' : 'HELD',
          place: Math.min(attacker.position, defender.position),
          endedAt: now,
        };
      }
    }
    if (live) {
      live.since = current.since;
      const better = battles.some((b) => b !== live && interest(b, frame) > interest(live, frame) + 15);
      const settled = live.phase === 'CHASE' || live.phase === 'PEEK';
      if (!better || !settled || now - current.since < MIN_SHOT_MS) return live;
    }
  }
  return battles.reduce<Battle | null>(
    (best, b) => (!best || interest(b, frame) > interest(best, frame) ? b : best),
    null
  );
}

/** One line on what is happening, with the driver codes. */
export function describeBattle(battle: Battle, attacker: string, defender: string): string {
  switch (battle.phase) {
    case 'CHASE':
      return `${attacker} presiona a ${defender}`;
    case 'PEEK':
      return `${attacker} amaga para ver si hay hueco`;
    case 'TOW':
      return battle.covers ? `${defender} cubre el interior` : `${attacker} toma el rebufo de ${defender}`;
    case 'MOVE':
      switch (battle.style) {
        case 'DIVEBOMB':
          return `${attacker} se lanza por dentro`;
        case 'OUTSIDE':
          return `${attacker} lo intenta por fuera`;
        case 'SWITCHBACK':
          return `${attacker} se abre para cruzar la trazada`;
        default:
          return `${attacker} sale del rebufo`;
      }
    case 'SIDE':
      return battle.deep && battle.ahead ? `¡${attacker} llega pasado de frenada!` : '¡Rueda a rueda!';
    case 'PASSED':
      return `¡${attacker} pasa a ${defender}!`;
    case 'HELD':
      return battle.deep ? `${defender} le devuelve el rebase por dentro` : `${defender} aguanta el ataque`;
  }
}
