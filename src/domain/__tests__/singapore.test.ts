import { describe, expect, it } from 'vitest';
import { getCircuitById, worldTrackLengthM } from '../circuits/circuits';

describe('Marina Bay (Singapore)', () => {
  const c = getCircuitById('singapore');

  it('is a playable street circuit', () => {
    expect(c.id).toBe('singapore');
    expect(c.isStreetCircuit).toBe(true);
    expect(c.controlPoints).toHaveLength(180);
  });

  it('runs anticlockwise like the real race', () => {
    // Game x = east, z = south: signed area in (east, north) > 0 means anticlockwise.
    const p = c.controlPoints;
    let area = 0;
    for (let i = 0; i < p.length; i++) {
      const a = p[i];
      const b = p[(i + 1) % p.length];
      area += a.x * -b.z - b.x * -a.z;
    }
    expect(area).toBeGreaterThan(0);
  });

  it('has a world lap in line with the other circuits', () => {
    const m = worldTrackLengthM(c);
    expect(m).toBeGreaterThan(2400);
    expect(m).toBeLessThan(3400);
  });
});
