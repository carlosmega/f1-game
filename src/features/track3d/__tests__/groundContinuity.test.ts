import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { CIRCUITS } from '../../../domain/circuits/circuits';
import { getCircuitVisualTheme } from '../themes/circuitThemes';
import { buildHighResTrackSamples, densifyTrackSamples } from '../geometry/trackSamples';
import {
  build3DBeveledKerbGeometry,
  buildApexRacingGrooveGeometry,
  buildDynamicBandGeometry,
  buildDynamicRacingLineGeometry,
  buildTrackStripGeometry,
} from '../geometry/trackGeometry';
import { buildTerrainGeometry, buildTerrainLipGeometry, createGroundProbe } from '../geometry/terrain';

/** Triangles that fold back over themselves (they face down) and the largest one's area. */
function folded(geo: THREE.BufferGeometry): { count: number; area: number } {
  const p = geo.attributes.position;
  const ix = geo.index!;
  let count = 0;
  let area = 0;
  for (let t = 0; t < ix.count; t += 3) {
    const [a, b, c] = [ix.getX(t), ix.getX(t + 1), ix.getX(t + 2)];
    const up =
      (p.getZ(b) - p.getZ(a)) * (p.getX(c) - p.getX(a)) - (p.getX(b) - p.getX(a)) * (p.getZ(c) - p.getZ(a));
    if (up < -1e-4) {
      count++;
      area = Math.max(area, -up / 2);
    }
  }
  return { count, area };
}

/** Smallest height of `upper` over `lower`, probed all over the triangles of `upper`. */
function clearance(upper: THREE.BufferGeometry, lower: THREE.BufferGeometry): number {
  const G = 4;
  const lp = lower.attributes.position;
  const li = lower.index!;
  const grid = new Map<string, number[]>();
  for (let t = 0; t < li.count; t += 3) {
    const v = [li.getX(t), li.getX(t + 1), li.getX(t + 2)];
    const xs = v.map((i) => lp.getX(i));
    const zs = v.map((i) => lp.getZ(i));
    for (let a = Math.floor(Math.min(...xs) / G); a <= Math.floor(Math.max(...xs) / G); a++) {
      for (let b = Math.floor(Math.min(...zs) / G); b <= Math.floor(Math.max(...zs) / G); b++) {
        const k = `${a},${b}`;
        const list = grid.get(k);
        if (list) list.push(t);
        else grid.set(k, [t]);
      }
    }
  }
  const up = upper.attributes.position;
  const ui = upper.index!;
  let min = Infinity;
  for (let t = 0; t < ui.count; t += 3) {
    const v = [ui.getX(t), ui.getX(t + 1), ui.getX(t + 2)];
    for (const [a, b] of [[0.34, 0.33], [0.1, 0.1], [0.8, 0.1], [0.1, 0.8], [0.48, 0.48]]) {
      const c = 1 - a - b;
      const x = a * up.getX(v[0]) + b * up.getX(v[1]) + c * up.getX(v[2]);
      const y = a * up.getY(v[0]) + b * up.getY(v[1]) + c * up.getY(v[2]);
      const z = a * up.getZ(v[0]) + b * up.getZ(v[1]) + c * up.getZ(v[2]);
      for (const l of grid.get(`${Math.floor(x / G)},${Math.floor(z / G)}`) ?? []) {
        const [i, j, k] = [li.getX(l), li.getX(l + 1), li.getX(l + 2)];
        const d =
          (lp.getZ(j) - lp.getZ(k)) * (lp.getX(i) - lp.getX(k)) + (lp.getX(k) - lp.getX(j)) * (lp.getZ(i) - lp.getZ(k));
        if (Math.abs(d) < 1e-6) continue;
        const u = ((lp.getZ(j) - lp.getZ(k)) * (x - lp.getX(k)) + (lp.getX(k) - lp.getX(j)) * (z - lp.getZ(k))) / d;
        const w = ((lp.getZ(k) - lp.getZ(i)) * (x - lp.getX(k)) + (lp.getX(i) - lp.getX(k)) * (z - lp.getZ(k))) / d;
        if (u < 0 || w < 0 || u + w > 1) continue;
        min = Math.min(min, y - (u * lp.getY(i) + w * lp.getY(j) + (1 - u - w) * lp.getY(k)));
      }
    }
  }
  return min;
}

describe.each(CIRCUITS.map((c) => [c.id, c] as const))('ground around %s', (id, circuit) => {
  const isStreet = Boolean(getCircuitVisualTheme(id).isStreetCircuit);
  const half = isStreet ? 4.2 : 5;
  const samples = buildHighResTrackSamples(circuit);
  const mesh = densifyTrackSamples(samples);
  const asphalt = buildTrackStripGeometry(mesh, -half, half, 0.08, 0.08, 9, 2, true, true);

  it('keeps the rubber and the racing line on top of the asphalt all the way round', () => {
    const groove = buildApexRacingGrooveGeometry(mesh, half, isStreet ? 1.75 : 2.05, isStreet ? 2.85 : 3.65, 0.088, 12);
    const line = buildDynamicRacingLineGeometry(mesh, half, 0.66, 0.096, 9);
    expect(clearance(groove, asphalt)).toBeGreaterThan(0.007);
    expect(clearance(line, asphalt)).toBeGreaterThan(0.015);
    const white = buildTrackStripGeometry(mesh, half - 0.28, half - 0.04, 0.095, 0.095, 10, 1);
    expect(clearance(white, asphalt)).toBeGreaterThan(0.007);
  });

  it('has no surface folded over itself', () => {
    const probe = createGroundProbe(samples, isStreet);
    const surfaces = [
      asphalt,
      buildTerrainGeometry(samples, probe, isStreet),
      ...([-1, 1] as const).flatMap((side) => [
        buildTerrainLipGeometry(mesh, probe, side, isStreet),
        build3DBeveledKerbGeometry(mesh, side, half, half + 1.1, 2.8),
        // Street circuits have no grass verge: their walls stand next to the kerbs.
        ...(isStreet
          ? []
          : [
              buildDynamicBandGeometry(
                mesh,
                side,
                () => half + 1.1,
                (s) => (side > 0 ? s.wallOffR : s.wallOffL) + 0.25,
                0.024,
                0.015,
                14,
                14
              ),
            ]),
      ]),
    ];
    expect(surfaces.map(folded)).toEqual(surfaces.map(() => ({ count: 0, area: 0 })));
  });

  it('never lets the terrain come up through the road or the run-off', () => {
    const terrain = buildTerrainGeometry(samples, createGroundProbe(samples, isStreet), isStreet);
    expect(clearance(asphalt, terrain)).toBeGreaterThan(0.2);
    for (const side of [-1, 1] as const) {
      const verge = buildDynamicBandGeometry(
        mesh,
        side,
        () => half,
        (s) => (side > 0 ? s.wallOffR : s.wallOffL) - 0.2,
        0.024,
        0.015,
        14,
        14
      );
      expect(clearance(verge, terrain)).toBeGreaterThan(0.05);
    }
  });
});
