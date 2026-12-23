import { describe, expect, it } from 'vitest';
import { mirrorOffset } from '../scene/roadGlints';
import { sprayStrength } from '../scene/tyreSpray';
import { isNightRace } from '../themes/circuitThemes';

describe('night races', () => {
  it('only Singapore runs under floodlights', () => {
    expect(isNightRace('singapore')).toBe(true);
    for (const id of ['monza', 'mexico', 'monaco', 'spa', 'silverstone', 'interlagos']) {
      expect(isNightRace(id)).toBe(false);
    }
  });

  it('the flat style stays a daylight diorama', () => {
    expect(isNightRace('singapore', true)).toBe(false);
  });

  it('an unknown circuit is raced by day', () => {
    expect(isNightRace('nowhere')).toBe(false);
  });
});

describe('mirror image on a wet road', () => {
  it('lies between the object and the camera', () => {
    const offset = mirrorOffset(1, 3, 20);
    expect(offset).toBeGreaterThan(0);
    expect(offset).toBeLessThan(20);
    // Similar triangles: the image of a point 1 m up, seen from 3 m up and 20 m away.
    expect(offset).toBeCloseTo(5, 6);
  });

  it('slides towards the viewer as the camera comes down', () => {
    expect(mirrorOffset(1, 2, 20)).toBeGreaterThan(mirrorOffset(1, 40, 20));
  });

  it('is nothing for a point on the road or a camera below it', () => {
    expect(mirrorOffset(0, 3, 20)).toBe(0);
    expect(mirrorOffset(1, -1, 20)).toBe(0);
  });
});

describe('tyre spray', () => {
  it('needs both water and speed', () => {
    expect(sprayStrength(0, 300)).toBe(0);
    expect(sprayStrength(1, 40)).toBe(0);
    expect(sprayStrength(1, 300)).toBeGreaterThan(sprayStrength(0.4, 300));
  });
});
