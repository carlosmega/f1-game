import { describe, expect, it } from 'vitest';
import { CIRCUITS } from '../circuits/circuits';
import { getSimTrack2D } from '../race/simTrack2D';
import { DEFAULT_START_MERGE, startMergeEase, startMergeWindow } from '../race/startMerge';

describe('start merge', () => {
  it('holds the grid columns down a long run and funnels before the first corner', () => {
    const monza = getSimTrack2D(CIRCUITS.find((c) => c.id === 'monza')!);
    expect(monza.startMerge.fromM).toBeGreaterThan(120);
    expect(monza.startMerge.toM).toBeGreaterThan(350);
    expect(startMergeEase(monza.startMerge, 100)).toBe(0);
    expect(startMergeEase(monza.startMerge, monza.startMerge.toM)).toBe(1);
  });

  it('always leaves room to sort out, and never holds the columns for ever', () => {
    for (const c of CIRCUITS) {
      const w = getSimTrack2D(c).startMerge;
      expect(w.toM).toBeGreaterThanOrEqual(DEFAULT_START_MERGE.toM);
      expect(w.toM).toBeLessThanOrEqual(560);
      expect(w.toM - w.fromM).toBeGreaterThanOrEqual(140);
    }
  });

  it('eases monotonically and stays in range', () => {
    const w = startMergeWindow([], 4000);
    let last = 0;
    for (let d = -200; d < 900; d += 7) {
      const e = startMergeEase(w, d);
      expect(e).toBeGreaterThanOrEqual(last);
      expect(e).toBeLessThanOrEqual(1);
      last = e;
    }
  });
});
