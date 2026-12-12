import { describe, expect, it } from 'vitest';
import { cleanCenterline } from '../geometry/cleanCenterline';

/** A rounded rectangle whose corners are sharp 90° kinks (a cusp-like worst case). */
function kinkedLoop(): { x: number[]; z: number[] } {
  const x: number[] = [];
  const z: number[] = [];
  const side = 200;
  const step = 2;
  const corners: Array<[number, number]> = [[0, 0], [side, 0], [side, side], [0, side]];
  for (let c = 0; c < 4; c++) {
    const [ax, az] = corners[c];
    const [bx, bz] = corners[(c + 1) % 4];
    for (let d = 0; d < side; d += step) {
      x.push(ax + ((bx - ax) * d) / side);
      z.push(az + ((bz - az) * d) / side);
    }
  }
  return { x, z };
}

describe('cleanCenterline', () => {
  const { x, z } = kinkedLoop();
  const out = cleanCenterline(x, z, { minRadius: 10 });

  it('turns kinks into arcs no tighter than the minimum radius', () => {
    const n = out.x.length;
    let maxK = 0;
    for (let i = 0; i < n; i++) {
      const p = (i - 1 + n) % n;
      const q = (i + 1) % n;
      const h1 = Math.atan2(out.x[i] - out.x[p], out.z[i] - out.z[p]);
      const h2 = Math.atan2(out.x[q] - out.x[i], out.z[q] - out.z[i]);
      const seg = Math.hypot(out.x[q] - out.x[i], out.z[q] - out.z[i]);
      maxK = Math.max(maxK, Math.abs(Math.atan2(Math.sin(h2 - h1), Math.cos(h2 - h1))) / seg);
    }
    expect(1 / maxK).toBeGreaterThan(8);
  });

  it('stays on the original layout and closes the loop', () => {
    expect(out.maxDeviation).toBeLessThan(12);
    const n = out.x.length;
    expect(Math.hypot(out.x[0] - out.x[n - 1], out.z[0] - out.z[n - 1])).toBeLessThan(4);
  });
});
