import { describe, expect, it } from 'vitest';
import { bodyHeight, buildStreamlines } from '../streamlines';

describe('wind tunnel streamlines', () => {
  it('never pass through the bodywork', () => {
    const s = buildStreamlines({ downforce: 0.5, drag: 0.5, wing: 0 });
    let inside = 0;
    for (let v = 0; v < s.positions.length / 3; v++) {
      const x = s.positions[v * 3];
      const y = s.positions[v * 3 + 1];
      const z = s.positions[v * 3 + 2];
      const top = bodyHeight(x, z);
      // Underfloor lines run below the floor and on under the rear wing (whose lowest element is
      // ~0.75 m up); everything else must clear the top of the bodywork.
      const underRearWing = top > 1.1 && y < 0.7;
      if (top > 0 && y > 0.06 && y < top && !underRearWing) inside++;
    }
    expect(inside).toBe(0);
  });

  it('throw more air upwards behind the car with more downforce', () => {
    const maxY = (downforce: number) => {
      const s = buildStreamlines({ downforce, drag: 0.3, wing: 0 });
      let m = 0;
      for (let v = 0; v < s.positions.length / 3; v++) {
        if (s.positions[v * 3 + 2] < -4) m = Math.max(m, s.positions[v * 3 + 1]);
      }
      return m;
    };
    expect(maxY(1)).toBeGreaterThan(maxY(0) + 0.2);
  });
});
