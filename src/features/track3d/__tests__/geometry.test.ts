import type * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { CIRCUITS } from '../../../domain/circuits/circuits';
import { HIGH_RES_TRACK_SAMPLES } from '../constants';
import {
  build3DBeveledKerbGeometry,
  build3DProfiledWallGeometry,
  buildApexRacingGrooveGeometry,
  buildOrganicEmbankmentGeometry,
  buildTrackStripGeometry,
} from '../geometry/trackGeometry';
import {
  buildHighResTrackSamples,
  clampLateralOffset,
  sampleHighResPose,
} from '../geometry/trackSamples';

function assertFiniteGeometry(geo: THREE.BufferGeometry) {
  const pos = geo.getAttribute('position');
  expect(pos.count).toBeGreaterThan(0);
  const arr = pos.array as ArrayLike<number>;
  for (let i = 0; i < arr.length; i++) {
    if (!Number.isFinite(arr[i])) throw new Error(`non-finite vertex component at ${i}`);
  }
}

describe.each(CIRCUITS.map((c) => [c.id, c] as const))('track geometry: %s', (_id, circuit) => {
  const samples = buildHighResTrackSamples(circuit);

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
  });

  it('clamps lateral offsets inside the safe corner envelope', () => {
    const s = samples[Math.floor(samples.length / 3)];
    expect(clampLateralOffset(s, 1e6)).toBe(s.maxRightOffset);
    expect(clampLateralOffset(s, -1e6)).toBe(-s.maxLeftOffset);
    expect(clampLateralOffset(s, 0)).toBe(0);
  });

  it('builds finite track, kerb, groove, embankment and wall meshes', () => {
    assertFiniteGeometry(buildTrackStripGeometry(samples, -7, 7, 0, 0, 12));
    assertFiniteGeometry(build3DBeveledKerbGeometry(samples, 1, 7, 8.2, 4));
    assertFiniteGeometry(buildApexRacingGrooveGeometry(samples, 1.6, 3, 0.01, 10));
    assertFiniteGeometry(buildOrganicEmbankmentGeometry(samples, -1, circuit.id === 'monaco'));
    assertFiniteGeometry(build3DProfiledWallGeometry(samples, 1, 0, 1.2, 0.4, 4));
  });
});
