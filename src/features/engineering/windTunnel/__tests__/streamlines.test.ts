import { describe, expect, it } from 'vitest';
import { bodyHeight, buildStreamlines, STREAMLINE_STEPS } from '../streamlines';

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

describe('streamline polylines (smoke paths)', () => {
  it('match the drawn segments point for point', () => {
    const s = buildStreamlines({ downforce: 0.4, drag: 0.4, wing: 1 });
    expect(s.points.length).toBe(s.lineCount * STREAMLINE_STEPS * 3);
    for (let line = 0; line < s.lineCount; line++) {
      for (let j = 0; j < STREAMLINE_STEPS - 1; j++) {
        const seg = (line * (STREAMLINE_STEPS - 1) + j) * 2 * 3;
        const pt = (line * STREAMLINE_STEPS + j) * 3;
        for (let k = 0; k < 3; k++) expect(s.points[pt + k]).toBe(s.positions[seg + k]);
      }
    }
  });
});
