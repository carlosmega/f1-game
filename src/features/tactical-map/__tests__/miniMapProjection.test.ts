import { describe, expect, it } from 'vitest';
import {
  computeTrackBounds,
  createMiniMapProjector,
  findClosestDriverHit,
} from '../miniMapProjection';

describe('miniMapProjection', () => {
  describe('computeTrackBounds', () => {
    it('computes safe fallback bounds for an empty point array', () => {
      expect(computeTrackBounds([])).toEqual({
        minX: 0,
        maxX: 1,
        minZ: 0,
        maxZ: 1,
        spanX: 1,
        spanZ: 1,
      });
    });

    it('computes bounds across negative and positive coordinates', () => {
      const bounds = computeTrackBounds([
        { x: -120, z: -40 },
        { x: 80, z: 60 },
        { x: 10, z: -90 },
      ]);
      expect(bounds).toEqual({
        minX: -120,
        maxX: 80,
        minZ: -90,
        maxZ: 60,
        spanX: 200,
        spanZ: 150,
      });
    });

    it('enforces a minimum span of 1 for degenerate single-point loops', () => {
      const bounds = computeTrackBounds([{ x: 42, z: -15 }]);
      expect(bounds.spanX).toBe(1);
      expect(bounds.spanZ).toBe(1);
    });
  });

  describe('createMiniMapProjector', () => {
    it('preserves aspect ratio, respects padding, and centers along the non-limiting axis', () => {
      const bounds = computeTrackBounds([
        { x: 0, z: 0 },
        { x: 200, z: 50 },
      ]);
      const project = createMiniMapProjector(bounds, 220, 120, 10, 10);
      // availW = 200, availH = 100 -> scale = min(200/200, 100/50) = 1.0
      const topLeft = project(0, 0);
      const bottomRight = project(200, 50);

      expect(topLeft.sx).toBeCloseTo(10, 5);
      expect(bottomRight.sx).toBeCloseTo(210, 5);
      // Centered vertically: 10 + (100 - 50) / 2 = 35
      expect(topLeft.sy).toBeCloseTo(35, 5);
      expect(bottomRight.sy).toBeCloseTo(85, 5);
      // Aspect ratio preserved (4:1)
      expect((bottomRight.sx - topLeft.sx) / (bottomRight.sy - topLeft.sy)).toBeCloseTo(4, 5);
    });
  });

  describe('findClosestDriverHit', () => {
    const boxes = [
      { driverId: 'ver', x: 100, y: 100 },
      { driverId: 'ham', x: 108, y: 104 },
      { driverId: 'lec', x: 180, y: 160 },
    ];

    it('returns the closest driver within the distance threshold', () => {
      expect(findClosestDriverHit(boxes, 107, 103, 16)).toBe('ham');
      expect(findClosestDriverHit(boxes, 98, 99, 16)).toBe('ver');
    });

    it('returns null when no driver is within the distance threshold', () => {
      expect(findClosestDriverHit(boxes, 150, 150, 16)).toBeNull();
    });
  });
});
