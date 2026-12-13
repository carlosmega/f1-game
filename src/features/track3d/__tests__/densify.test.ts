import { describe, expect, it } from 'vitest';
import { CIRCUITS } from '../../../domain/circuits/circuits';
import { buildHighResTrackSamples, densifyTrackSamples } from '../geometry/trackSamples';

describe('densifyTrackSamples (mesh resolution in corners)', () => {
  for (const circuit of CIRCUITS) {
    it(`${circuit.id}: no mesh segment turns more than a few degrees (was up to 14°), distances stay ordered`, () => {
      const dense = densifyTrackSamples(buildHighResTrackSamples(circuit));
      const n = dense.length;
      let worst = 0;
      for (let i = 0; i < n; i++) {
        const a = dense[i];
        const b = dense[(i + 1) % n];
        const d = Math.abs(Math.atan2(Math.sin(b.heading - a.heading), Math.cos(b.heading - a.heading)));
        worst = Math.max(worst, d);
        if (i < n - 1) expect(b.arcDist).toBeGreaterThan(a.arcDist);
      }
      expect((worst * 180) / Math.PI).toBeLessThan(4.5);
    });
  }
});
