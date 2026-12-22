import type { CarState, CircuitDefinition, DriverDefinition, DuelState, PassStyle } from '../types';
import type { SeededRNG } from '../rng';
import type { PassingZone, SpeedProfile } from './speedProfile';
import type { SimTrack2D } from './simTrack2D';

/**
 * Overtaking moves, the way they happen in F1. A car that reaches a straight close behind
 * another decides once whether to attack into the next braking zone. The outcome is rolled when
 * the move starts, from the pace difference and the track, and then acted out: sit in the
 * slipstream, pull out, brake side by side, and either complete the move or tuck back in.
 */

/** A car further back than this (world m) at the start of the straight cannot make a move. */
const ATTACK_RANGE_M = 25;
/** The attacker leaves the slipstream this far (world m) before the braking point. */
const PULL_OUT_M = 135;
/** Clear gap (world m) after which a completed move is over. */
const CLEAR_GAP_M = 6.2;
const MAX_DUEL_SEC = 16;
/** Pace advantage (s/lap) above which a car goes by on any straight, where passing is easy and where it is impossible. */
const EASY_PASS_SEC = [3.4, 6] as const;
/** Lateral room between two cars side by side, centre to centre (world m). */
export const DUEL_ROOM_M = 2.67;

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const sigmoid = (x: number) => 1 / (1 + Math.exp(-x));

export interface DuelGeometry {
  /** Attacker's distance past the braking point (world m, negative before it). */
  at: number;
  apex: number;
  exit: number;
}

export function duelGeometry(zone: PassingZone, lapProgress: number, worldLenM: number): DuelGeometry {
  const from = (p: number) => {
    const d = (((p - zone.brake) % 1) + 1) % 1;
    return d * worldLenM;
  };
  const at = from(lapProgress);
  return { at: at > worldLenM / 2 ? at - worldLenM : at, apex: from(zone.apex), exit: from(zone.exit) };
}

/** Gap to the target (world m, negative once ahead) at the braking point, apex, exit and after. */
const SCRIPT: Record<PassStyle, { win: number[]; lose: number[]; tail: number }> = {
  // Passes in the slipstream before the brakes, or only gets to show the nose.
  STRAIGHT_TOW: { win: [-2.5, -6.5, -9, -10], lose: [4.6, 8, 11, 13], tail: 60 },
  // Brakes later on the inside; when it fails, the outside car holds on and drives away.
  DIVEBOMB: { win: [2.2, -2.8, -6.5, -10], lose: [2.4, 2, 7, 13], tail: 90 },
  // Side by side all the way round the outside.
  OUTSIDE: { win: [1.2, -1.2, -5, -10], lose: [1.8, 2.8, 8, 13], tail: 110 },
  // Lets the defender run deep, crosses behind and gets a better exit.
  SWITCHBACK: { win: [5.4, 7.2, 1.5, -10], lose: [5.4, 7.2, 5.5, 13], tail: 170 },
};
const PULL_OUT_GAP_M = 8;

/** Gap the attacker aims for at this point of the move, and how fast it changes per metre. */
export function duelTargetGap(duel: DuelState, geo: DuelGeometry | null): { gap: number; slope: number } {
  if (!geo) {
    const gap = Math.max(-CLEAR_GAP_M - 2, duel.startGapM - 6 * duel.sec);
    return { gap, slope: 0 };
  }
  const script = SCRIPT[duel.style];
  const gaps = duel.win ? script.win : script.lose;
  const pull = Math.max(duel.startAtM + 1, -PULL_OUT_M);
  const xs = [duel.startAtM, pull, 0, geo.apex, geo.exit, geo.exit + script.tail];
  const ys = [duel.startGapM, Math.min(duel.startGapM, PULL_OUT_GAP_M), ...gaps];
  if (geo.at <= xs[0]) return { gap: ys[0], slope: 0 };
  for (let i = 1; i < xs.length; i++) {
    if (geo.at > xs[i]) continue;
    const slope = (ys[i] - ys[i - 1]) / Math.max(1, xs[i] - xs[i - 1]);
    return { gap: ys[i] + slope * (geo.at - xs[i]), slope };
  }
  return { gap: ys[ys.length - 1], slope: 0 };
}

/** Speed (world m/s) that keeps the attacker on the script. */
export function duelSpeed(target: { gap: number; slope: number }, gapM: number, leadV: number, ownV: number): number {
  const v = leadV / (1 + clamp(target.slope, -0.2, 0.2)) + 1.5 * (gapM - target.gap);
  return clamp(v, ownV * 0.55, ownV * 1.13);
}

export type DuelOutcome = 'RUNNING' | 'WON' | 'LOST';

export function duelOutcome(duel: DuelState, geo: DuelGeometry | null, gapM: number): DuelOutcome {
  if (gapM < -CLEAR_GAP_M) return 'WON';
  if (gapM > 48) return 'LOST';
  if (!duel.win && geo && geo.at > geo.exit && gapM > 5) return 'LOST';
  if (duel.sec > MAX_DUEL_SEC) return gapM < -4.5 ? 'WON' : 'LOST';
  return 'RUNNING';
}

/** Zone whose approach the car is on, or -1. */
export function zoneAt(profile: SpeedProfile, lapProgress: number): number {
  return profile.zones.findIndex((z) => {
    const span = (((z.brake - z.attackFrom) % 1) + 1) % 1;
    const into = (((lapProgress - z.attackFrom) % 1) + 1) % 1;
    return into < span * 0.45;
  });
}

export interface AttackInput {
  attacker: CarState;
  defender: CarState;
  attackerDriver: DriverDefinition;
  defenderDriver: DriverDefinition;
  circuit: CircuitDefinition;
  profile: SpeedProfile;
  worldLenM: number;
  gapM: number;
  /** How much faster the attacker is on its own, seconds a lap. */
  paceEdgeSec: number;
  /** Extra pace a defender who is holding rivals up asks for. */
  holdUp: boolean;
  rng: SeededRNG;
}

/**
 * The attack decision of one car on one straight. Returns the move, 'PEEK' for a look that
 * comes to nothing, or null to stay in line. Call it once per car and zone.
 */
export function planAttack(o: AttackInput, zoneIndex: number): DuelState | 'PEEK' | null {
  if (o.gapM > ATTACK_RANGE_M || o.gapM < 4.5) return null;
  const zone = o.profile.zones[zoneIndex];
  const attack = o.attacker.strategy.overtakeMode ?? 'BALANCED';
  const defence = o.defender.strategy.overtakeMode ?? 'BALANCED';
  const skill = (o.attackerDriver.racecraft - o.defenderDriver.racecraft) * 0.03;
  // Pace needed for an even chance: about 1.7 s a lap at Monza, near 3 s at Monaco.
  const needed =
    3.2 -
    1.55 * o.circuit.overtakingFactor +
    0.5 * (0.8 - zone.quality) +
    (o.holdUp ? 0.9 : 0) +
    (defence === 'AGGRESSIVE' ? 0.2 : defence === 'CAREFUL' ? -0.45 : 0) -
    skill;
  const edge = o.paceEdgeSec - needed;
  const daring = attack === 'AGGRESSIVE' ? 0.35 : attack === 'CAREFUL' ? -0.5 : 0;
  const tries = 0.6 * sigmoid((edge + 0.45 + daring) / 0.28);
  const roll = o.rng.next();
  if (roll > tries) {
    return attack !== 'CAREFUL' && o.gapM < 19 && roll < tries + 0.15 ? 'PEEK' : null;
  }
  const win = o.rng.next() < clamp(sigmoid((edge + 0.12 + daring * 0.3) / 0.3), 0.06, 0.95);
  const covers =
    defence !== 'CAREFUL' && o.rng.next() < (defence === 'AGGRESSIVE' ? 0.65 : 0.42) - Math.max(0, edge) * 0.25;
  const pick = o.rng.next();
  let style: PassStyle;
  if (covers) style = pick < 0.5 ? 'OUTSIDE' : 'SWITCHBACK';
  else if (edge > 0.35 && zone.quality > 0.6 && pick < 0.6) style = 'STRAIGHT_TOW';
  else style = pick < 0.8 ? 'DIVEBOMB' : 'OUTSIDE';
  const outside: -1 | 1 = zone.inside === 1 ? -1 : 1;
  return {
    targetId: o.defender.driverId,
    zone: zoneIndex,
    style,
    win,
    covers,
    side: style === 'OUTSIDE' || style === 'SWITCHBACK' ? outside : zone.inside,
    sec: 0,
    startGapM: o.gapM,
    startAtM: duelGeometry(zone, o.attacker.lapProgress, o.worldLenM).at,
  };
}

/** A move that needs no corner: team orders, or a car in another league of pace. */
export function planEasyPass(
  target: CarState,
  gapM: number,
  paceEdgeSec: number,
  circuit: CircuitDefinition,
  ordered: boolean
): DuelState | null {
  const [easy, hard] = EASY_PASS_SEC;
  const needed = hard + (easy - hard) * circuit.overtakingFactor;
  if (gapM > 22 || gapM < 4.5 || (!ordered && paceEdgeSec < needed)) return null;
  return {
    targetId: target.driverId,
    zone: -1,
    style: 'STRAIGHT_TOW',
    win: true,
    covers: false,
    side: (target.simLane ?? 0) > 0 ? -1 : 1,
    sec: 0,
    startGapM: gapM,
    startAtM: 0,
  };
}

/**
 * Lanes (world m, + right) both cars want during a move. `defender` is null while the car ahead
 * keeps to its own line.
 */
export function duelLanes(
  duel: DuelState,
  zone: PassingZone | undefined,
  geo: DuelGeometry | null,
  gapM: number,
  attackerLine: number,
  defenderLane: number,
  track: SimTrack2D
): { attacker: number; defender: number | null } {
  const max = track.maxPassLane;
  const alongside = Math.abs(gapM) < 9;
  if (!zone || !geo) {
    const lane = clamp(defenderLane + duel.side * DUEL_ROOM_M, -max, max);
    return { attacker: gapM < -CLEAR_GAP_M + 1 ? attackerLine : lane, defender: null };
  }
  const inLane = zone.inside * (max - 0.5);
  const beside = inLane - zone.inside * (DUEL_ROOM_M + 0.25);
  const wide = -zone.inside * (max - 0.9);
  const covering = duel.covers && geo.at > -PULL_OUT_M - 25 && geo.at < geo.apex ? inLane : null;

  // In the slipstream, right behind the gearbox.
  if (geo.at < -PULL_OUT_M && gapM > 6) return { attacker: defenderLane, defender: covering };
  // The move is done or given up: back to the racing line.
  if (geo.at > geo.apex && gapM > 6.5) {
    const crossing = duel.style === 'SWITCHBACK' && duel.win;
    return { attacker: crossing ? inLane : attackerLine, defender: crossing ? wide : null };
  }

  if (duel.style === 'SWITCHBACK') {
    if (geo.at < geo.apex) return { attacker: wide, defender: covering };
    return { attacker: duel.win ? inLane : attackerLine, defender: duel.win ? wide : null };
  }
  if (duel.style === 'OUTSIDE') {
    return {
      attacker: geo.at < -20 ? defenderLane - zone.inside * DUEL_ROOM_M : beside,
      defender: covering ?? (alongside ? inLane : null),
    };
  }
  // Inside line: next to the target first, then down to the apex.
  const dive = clamp((geo.at + PULL_OUT_M) / PULL_OUT_M, 0, 1);
  const next = clamp(defenderLane + zone.inside * DUEL_ROOM_M, -max, max);
  return {
    attacker: next + (inLane - next) * dive,
    defender: alongside ? (geo.at < -20 ? wide : beside) : null,
  };
}
