import { describe, expect, it } from 'vitest';
import {
  MIN_BATTLE_SHOT_MS,
  type ShotInput,
  nextBattleShot,
  operatorSway,
  placeBattleCamera,
} from '../geometry/battleShots';

const input = (over: Partial<ShotInput> = {}): ShotInput => ({
  shot: 'HUNT',
  gapM: 10,
  midLane: 1,
  lateralM: 2,
  aspect: 16 / 9,
  curvature: 0,
  clearM: Infinity,
  wallL: 9.8,
  wallR: 9.8,
  ...over,
});
/** Horizontal half angle covered by the picture. */
const halfH = (fov: number, aspect: number) => Math.tan((fov * Math.PI) / 360) * aspect;

describe('battle shots', () => {
  it('cuts at once to a new pair but lets a shot breathe within the same one', () => {
    const a = nextBattleShot(null, 'ham|lec', 'CHASE', 0);
    expect(a.shot).toBe('HUNT');
    expect(nextBattleShot(a, 'ham|lec', 'TOW', MIN_BATTLE_SHOT_MS - 1)).toBe(a);
    const b = nextBattleShot(a, 'ham|lec', 'TOW', MIN_BATTLE_SHOT_MS);
    expect(b.shot).toBe('PULL_OUT');
    expect(nextBattleShot(b, 'nor|rus', 'SIDE', MIN_BATTLE_SHOT_MS + 1).shot).toBe('WHEEL');
  });

  it('films the hunt and the duel from ahead, the pull-out from behind', () => {
    expect(placeBattleCamera(input()).along).toBeGreaterThan(10);
    expect(placeBattleCamera(input({ shot: 'WHEEL', gapM: 2 })).along).toBeGreaterThan(6);
    expect(placeBattleCamera(input({ shot: 'PULL_OUT' })).along).toBeLessThan(-6);
  });

  it('stays inside the walls and off the road surface', () => {
    for (const shot of ['HUNT', 'PULL_OUT', 'WHEEL'] as const) {
      for (const midLane of [-4.5, 0, 4.5]) {
        for (const wall of [6.1, 9.8]) {
          const p = placeBattleCamera(input({ shot, midLane, wallL: wall, wallR: wall }));
          expect(Math.abs(p.lane)).toBeLessThanOrEqual(wall - 1);
          expect(p.height).toBeGreaterThan(1);
        }
      }
    }
  });

  it('comes closer in a bend, where a long shot would look into the wall', () => {
    expect(placeBattleCamera(input({ curvature: 1 / 25 })).along).toBeLessThan(
      placeBattleCamera(input()).along
    );
  });

  it('rises over a third car when there is no room in front of it', () => {
    const crowded = placeBattleCamera(input({ clearM: 6 }));
    expect(crowded.height).toBeGreaterThan(4);
    const between = placeBattleCamera(input({ clearM: 18 }));
    expect(between.along).toBeLessThanOrEqual(13);
  });

  it('keeps both cars in the picture on a phone held upright', () => {
    const aspect = 390 / 700;
    for (const lateralM of [0, 3, 6]) {
      const p = placeBattleCamera(input({ shot: 'PULL_OUT', gapM: 9, lateralM, aspect }));
      const d = Math.abs(p.along);
      expect(halfH(p.fov, aspect)).toBeGreaterThanOrEqual((p.aim * lateralM + 1) / d);
      expect(halfH(p.fov, aspect)).toBeGreaterThanOrEqual(((1 - p.aim) * lateralM + 1) / (d + 9));
    }
  });

  it('sways gently and without jumps', () => {
    const a = { x: 0, y: 0 };
    const b = { x: 0, y: 0 };
    for (let t = 0; t < 60; t += 1 / 60) {
      operatorSway(t, a);
      operatorSway(t + 1 / 60, b);
      expect(Math.abs(a.x)).toBeLessThanOrEqual(1);
      expect(Math.abs(b.x - a.x)).toBeLessThan(0.05);
      expect(Math.abs(b.y - a.y)).toBeLessThan(0.05);
    }
  });
});
