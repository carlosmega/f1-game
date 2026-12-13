import type * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { CIRCUITS } from '../../../domain/circuits/circuits';
import { HIGH_RES_TRACK_SAMPLES } from '../constants';
import {
  build3DBeveledKerbGeometry,
  build3DProfiledWallGeometry,
  buildApexRacingGrooveGeometry,
  buildDynamicBandGeometry,
  buildDynamicRacingLineGeometry,
  buildOrganicEmbankmentGeometry,
  buildTrackStripGeometry,
} from '../geometry/trackGeometry';
import {
  buildHighResTrackSamples,
  clampLateralOffset,
  sampleHighResPose,
} from '../geometry/trackSamples';

function assertFiniteGeometry(geo: THREE.BufferGeometry, requireColors = false) {
  const pos = geo.getAttribute('position');
  expect(pos.count).toBeGreaterThan(0);
  const arr = pos.array as ArrayLike<number>;
  for (let i = 0; i < arr.length; i++) {
    if (!Number.isFinite(arr[i])) throw new Error(`non-finite vertex component at ${i}`);
  }
  if (requireColors) {
    const col = geo.getAttribute('color');
    expect(col).toBeDefined();
    expect(col.count).toBe(pos.count);
    const carr = col.array as ArrayLike<number>;
    for (let i = 0; i < carr.length; i++) {
      if (!Number.isFinite(carr[i])) throw new Error(`non-finite color component at ${i}`);
    }
  }
}

describe.each(CIRCUITS.map((c) => [c.id, c] as const))('track geometry: %s', (_id, circuit) => {
  const samples = buildHighResTrackSamples(circuit);

  it('has no corner tighter than a car can take (clean arcs, no cusps)', () => {
    const n = samples.length;
    let maxTurnPerMetre = 0;
    for (let i = 0; i < n; i++) {
      const a = sampleHighResPose(samples, i / n);
      const b = sampleHighResPose(samples, (i + 0.5) / n);
      const step = Math.hypot(b.x - a.x, b.z - a.z);
      const turn = Math.abs(Math.atan2(Math.sin(b.heading - a.heading), Math.cos(b.heading - a.heading)));
      maxTurnPerMetre = Math.max(maxTurnPerMetre, turn / step);
    }
    expect(1 / maxTurnPerMetre).toBeGreaterThan(6.5); // radius in metres
  });

  it('keeps the interpolated heading tangent to the interpolated path', () => {
    let worst = 0;
    for (let k = 0; k < 4000; k++) {
      const p = k / 4000;
      const a = sampleHighResPose(samples, p);
      const b = sampleHighResPose(samples, p + 1e-5);
      const travel = Math.atan2(b.x - a.x, b.z - a.z);
      worst = Math.max(worst, Math.abs(Math.atan2(Math.sin(travel - a.heading), Math.cos(travel - a.heading))));
    }
    expect(worst).toBeLessThan(0.02); // ~1°
  });

  it('spaces samples evenly along the arc (progress maps to uniform visual speed)', () => {
    let minSeg = Infinity;
    let maxSeg = 0;
    for (let i = 1; i < samples.length; i++) {
      const seg = samples[i].arcDist - samples[i - 1].arcDist;
      minSeg = Math.min(minSeg, seg);
      maxSeg = Math.max(maxSeg, seg);
    }
    expect(maxSeg / minSeg).toBeLessThan(1.05);
  });

  it('precomputes a smooth full-width minimum-curvature Outside-Inside-Outside racing line', () => {
    let maxSlope = 0;
    let maxAbsLane = 0;
    for (let i = 0; i < samples.length; i++) {
      const a = samples[i];
      const b = samples[(i + 1) % samples.length];
      expect(Number.isFinite(a.racingLineLane)).toBe(true);
      expect(Number.isFinite(a.racingLineSlope)).toBe(true);
      expect(a.racingLineSignal).toBeGreaterThanOrEqual(-1);
      expect(a.racingLineSignal).toBeLessThanOrEqual(1);
      expect(Math.abs(a.racingLineLane)).toBeLessThanOrEqual(3.6);
      maxAbsLane = Math.max(maxAbsLane, Math.abs(a.racingLineLane));
      const ds = Math.max(0.5, Math.hypot(b.x - a.x, b.z - a.z));
      maxSlope = Math.max(maxSlope, Math.abs(b.racingLineLane - a.racingLineLane) / ds);
    }
    expect(maxAbsLane).toBeGreaterThan(2.4);
    expect(maxSlope).toBeLessThan(0.35);
  });

  it('samples the full loop with finite, increasing arc distance', () => {
    expect(samples.length).toBeGreaterThanOrEqual(HIGH_RES_TRACK_SAMPLES * 0.9);
    for (let i = 1; i < samples.length; i++) {
      expect(samples[i].arcDist).toBeGreaterThan(samples[i - 1].arcDist);
    }
    for (const s of samples) {
      expect(Number.isFinite(s.x + s.y + s.z + s.bankAngle + s.signedCurvature)).toBe(true);
      expect(s.maxLeftOffset).toBeGreaterThan(0);
      expect(s.maxRightOffset).toBeGreaterThan(0);
    }
  });

  it('interpolates poses continuously and wraps progress', () => {
    const a = sampleHighResPose(samples, 0.25);
    const b = sampleHighResPose(samples, 1.25);
    expect(b.x).toBeCloseTo(a.x, 5);
    expect(b.z).toBeCloseTo(a.z, 5);
    expect(b.racingLineLane).toBeCloseTo(a.racingLineLane, 5);
    expect(b.racingLineSlope).toBeCloseTo(a.racingLineSlope, 5);
    expect(b.racingLineSignal).toBeCloseTo(a.racingLineSignal, 5);
  });

  it('clamps lateral offsets inside the safe corner envelope', () => {
    const s = samples[Math.floor(samples.length / 3)];
    expect(clampLateralOffset(s, 1e6)).toBe(s.maxRightOffset);
    expect(clampLateralOffset(s, -1e6)).toBe(-s.maxLeftOffset);
    expect(clampLateralOffset(s, 0)).toBe(0);
  });

  it('builds finite track, kerb, groove, racing line, band, embankment and wall meshes with colors', () => {
    assertFiniteGeometry(buildTrackStripGeometry(samples, -5, 5, 0, 0, 12, 2, false, true, true), true);
    assertFiniteGeometry(build3DBeveledKerbGeometry(samples, 1, 5, 6.2, 4), true);
    assertFiniteGeometry(buildApexRacingGrooveGeometry(samples, 1.6, 3.65, 0.01, 10));
    assertFiniteGeometry(buildDynamicRacingLineGeometry(samples, 0.66, 0.096, 9.0), true);
    assertFiniteGeometry(
      buildDynamicBandGeometry(samples, 1, () => 6.1, (s) => s.wallOffR, 0.04, 0.02, 10, 5),
      true
    );
    assertFiniteGeometry(buildOrganicEmbankmentGeometry(samples, -1, circuit.id === 'monaco'), true);
    assertFiniteGeometry(build3DProfiledWallGeometry(samples, 1, 0, 1.2, 0.4, 4), true);
  });
});
