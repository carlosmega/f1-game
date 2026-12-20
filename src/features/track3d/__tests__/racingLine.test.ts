import { describe, expect, it } from 'vitest';
import { CIRCUITS, WORLD_TRACK_SCALE, circuitWorldScale } from '../../../domain/circuits/circuits';
import { getSimTrack2D, sampleSimTrack2D } from '../../../domain/race/simTrack2D';
import { solveOptimalRacingLine } from '../geometry/racingLine';
import { sampleRacingLineColor } from '../geometry/trackGeometry';
import { buildHighResTrackSamples, sampleHighResPose } from '../geometry/trackSamples';
import { getCircuitVisualTheme } from '../themes/circuitThemes';

describe('F1 optimal minimum-curvature racing line solver', () => {
  it.each(CIRCUITS.map((c) => [c.id, c] as const))(
    '%s: opens wide outside on entry, clips the inside apex, and cuts squared curvature by >25%%',
    (_id, circuit) => {
      const samples = buildHighResTrackSamples(circuit);
      const isStreet = Boolean(getCircuitVisualTheme(circuit.id).isStreetCircuit);
      const scaleRatio = circuitWorldScale(circuit) / WORLD_TRACK_SCALE;
      const sol = solveOptimalRacingLine(samples, { isStreet, scaleRatio });

      // Must substantially flatten corner curvature compared to the centerline (faster cornering speed)
      expect(sol.curvatureReductionPct).toBeGreaterThan(25);

      // Must produce all 3 F1 dynamic racing line zones: braking (red), apex/lift (yellow), throttle (green)
      let redCount = 0;
      let yellowCount = 0;
      let greenCount = 0;
      for (let i = 0; i < sol.signals.length; i++) {
        const s = sol.signals[i];
        if (s < -0.2) redCount++;
        else if (s < 0.35) yellowCount++;
        else greenCount++;
      }
      expect(redCount).toBeGreaterThan(samples.length * 0.06);
      expect(yellowCount).toBeGreaterThan(samples.length * 0.015);
      expect(greenCount).toBeGreaterThan(samples.length * 0.5);

      // Verify true Outside -> Inside Apex geometry at a sharp corner:
      // Turning toward +sign (right if +1, left if -1): apex must sit firmly on +inside,
      // and entry/exit must swing wide to -outside!
      const n = samples.length;
      let verifiedOutsideInsideCorner = false;
      for (let i = 0; i < n; i++) {
        const k = samples[i].signedCurvature;
        if (Math.abs(k) * scaleRatio < 0.02) continue;
        const prevK = Math.abs(samples[(i - 1 + n) % n].signedCurvature);
        const nextK = Math.abs(samples[(i + 1) % n].signedCurvature);
        if (Math.abs(k) < prevK || Math.abs(k) < nextK) continue;

        const dir = Math.sign(k); // +1 right turn (+lane is inside), -1 left turn (-lane is inside)
        const apexInside = sol.lanes[i] * dir;

        // Look ~30-75 m ahead of the apex for wide outside entry positioning
        let maxOutsideEntry = -Infinity;
        for (let d = 12; d <= 36; d++) {
          const entryOutside = -sol.lanes[(i - d + n) % n] * dir;
          if (entryOutside > maxOutsideEntry) maxOutsideEntry = entryOutside;
        }
        if (apexInside > 2.0 && maxOutsideEntry > 1.5) {
          verifiedOutsideInsideCorner = true;
          break;
        }
      }
      expect(verifiedOutsideInsideCorner).toBe(true);
    }
  );

  it('maps braking/apex/throttle signals to distinct Red, Yellow, and Green colors', () => {
    const red = sampleRacingLineColor(-1);
    const yellow = sampleRacingLineColor(0);
    const green = sampleRacingLineColor(1);

    // Red dominates red channel; green dominates green channel; yellow has high red & green
    expect(red.r).toBeGreaterThan(red.g * 3);
    expect(green.g).toBeGreaterThan(green.r * 3);
    expect(yellow.r).toBeGreaterThan(0.5);
    expect(yellow.g).toBeGreaterThan(0.4);
    expect(yellow.b).toBeLessThan(0.1);
  });

  it.each(CIRCUITS.map((c) => [c.id, c] as const))(
    '%s: simTrack2D racingLineLane matches trackSamples within 0.08 m around the full lap',
    (_id, circuit) => {
      const simTrack = getSimTrack2D(circuit);
      const samples = buildHighResTrackSamples(circuit);
      let maxDiff = 0;
      for (let i = 0; i < 240; i++) {
        const p = i / 240;
        const simLane = sampleSimTrack2D(simTrack, p).racingLineLane;
        const visLane = sampleHighResPose(samples, p).racingLineLane;
        maxDiff = Math.max(maxDiff, Math.abs(simLane - visLane));
      }
      expect(maxDiff).toBeLessThan(0.08);
    }
  );
});
