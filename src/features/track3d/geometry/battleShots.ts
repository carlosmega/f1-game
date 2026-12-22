import type { BattlePhase } from '../../../shared/battle/battleDirector';

/**
 * The camera work of a fight, as TV covers one:
 * - HUNT: a long lens from ahead. It flattens the distance, so the pair looks nose to tail.
 * - PULL_OUT: low behind the attacker, to see the move open up.
 * - WHEEL: close in front of the pair while they are side by side.
 */
export type BattleShot = 'HUNT' | 'PULL_OUT' | 'WHEEL';

/** Shortest time on a shot before the next cut (ms). */
export const MIN_BATTLE_SHOT_MS = 1300;

const SHOT_BY_PHASE: Record<BattlePhase, BattleShot> = {
  CHASE: 'HUNT',
  PEEK: 'HUNT',
  TOW: 'PULL_OUT',
  MOVE: 'PULL_OUT',
  SIDE: 'WHEEL',
  PASSED: 'HUNT',
  HELD: 'HUNT',
};

export interface ShotState {
  pair: string;
  shot: BattleShot;
  since: number;
}

/** The shot to be on now. A new pair cuts at once; the same pair waits for the shot to breathe. */
export function nextBattleShot(prev: ShotState | null, pair: string, phase: BattlePhase, now: number): ShotState {
  const shot = SHOT_BY_PHASE[phase];
  if (!prev || prev.pair !== pair) return { pair, shot, since: now };
  if (prev.shot === shot || now - prev.since < MIN_BATTLE_SHOT_MS) return prev;
  return { pair, shot, since: now };
}

export interface ShotInput {
  shot: BattleShot;
  /** Metres between the two cars along the track. */
  gapM: number;
  midLane: number;
  /** Metres between the two cars across the track. */
  lateralM: number;
  /** Width over height of the picture. */
  aspect: number;
  /** Largest |curvature| (1/m) between the camera and the cars. */
  curvature: number;
  /** Metres from the pair to the next car on the camera's side (Infinity when there is none). */
  clearM: number;
  /** Distance from the centreline to the wall on the −/+ side. */
  wallL: number;
  wallR: number;
}

export interface ShotPlacement {
  /** Metres ahead of the leading car (positive) or behind the trailing one (negative). */
  along: number;
  lane: number;
  height: number;
  /** Vertical field of view (degrees) on a landscape screen. */
  fov: number;
  /** Where to look between the trailing (0) and the leading car (1). */
  aim: number;
}

const DEG = 180 / Math.PI;
/** Field of view that makes `metres` fill the height of the picture at `distance`. */
export const framingFov = (metres: number, distance: number): number =>
  2 * Math.atan(metres / 2 / Math.max(1, distance)) * DEG;

/** Clear space the camera needs around it so a third car does not drive through the picture. */
const ELBOW_M = 5;

export function placeBattleCamera(input: ShotInput): ShotPlacement {
  const { shot, gapM, midLane, curvature, clearM } = input;
  // Over the road, on the emptier side, or the car in front would hide the other.
  const side = midLane > 0 ? -1 : 1;
  let along: number;
  let lane: number;
  let height: number;
  if (shot === 'HUNT') {
    // On a bend the line of sight cuts the inside: stay close enough not to look into the wall.
    const sight = curvature > 1e-4 ? Math.sqrt((8 * 2.2) / curvature) - gapM * 0.5 : Infinity;
    along = Math.max(12, Math.min(25, sight));
    lane = midLane + side * (2.6 + along * 0.05);
    height = 1.75 + (25 - along) * 0.06;
  } else if (shot === 'WHEEL') {
    along = 8.5;
    lane = midLane + side * 3.6;
    height = 1.3;
  } else {
    // Further back on a longer lens while there is a gap: that is what makes the hunt look close.
    along = 8 + Math.min(7, gapM * 0.45);
    lane = midLane + side * 1.3;
    height = 1.55 + along * 0.05;
  }
  // A third car where the camera would be: go in between if there is room, over it otherwise.
  if (clearM < along + ELBOW_M) {
    const between = clearM - ELBOW_M;
    if (between >= 6.5) along = Math.min(along, between);
    else {
      along = Math.max(8, Math.min(along, 11));
      height = 4.4;
    }
  }
  const wall = lane < 0 ? input.wallL : input.wallR;
  const limit = Math.max(1, wall - 1.1);
  lane = Math.max(-limit, Math.min(limit, lane));

  const aim = shot === 'HUNT' ? 0.72 : shot === 'WHEEL' ? 0.5 : 0.3;
  // Tangent of half the width both cars need, each with its own half width, off the aim point.
  const near = shot === 'PULL_OUT' ? aim : 1 - aim;
  const halfWidth =
    shot === 'WHEEL'
      ? (input.lateralM * 0.5 + 2.2) / (along + 1)
      : Math.max(
          (near * input.lateralM + 1.4) / along,
          ((1 - near) * input.lateralM + 1.4) / (along + gapM)
        );
  const fit = 2 * Math.atan(halfWidth / input.aspect) * DEG;
  const fov =
    shot === 'HUNT'
      ? Math.max(13, framingFov(6.2, along))
      : shot === 'WHEEL'
        ? 36 + Math.min(6, gapM)
        : framingFov(6.4, along + 2);
  return {
    along: shot === 'PULL_OUT' ? -along : along,
    lane,
    height,
    fov: Math.min(68, Math.max(fov, fit)),
    aim,
  };
}

/** Slow drift of a hand-operated camera, about ±1 on each axis. `t` in seconds. */
export function operatorSway(t: number, out: { x: number; y: number }): void {
  out.x = Math.sin(t * 1.13) * 0.55 + Math.sin(t * 2.71 + 1.9) * 0.3 + Math.sin(t * 5.3 + 0.4) * 0.15;
  out.y = Math.sin(t * 0.87 + 2.4) * 0.55 + Math.sin(t * 3.17 + 0.7) * 0.3 + Math.sin(t * 6.1) * 0.15;
}
