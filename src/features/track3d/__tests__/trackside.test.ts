import { describe, expect, it } from 'vitest';
import { CIRCUITS, getCircuitById } from '../../../domain/circuits/circuits';
import { hasCircuitScenery } from '../scene/CircuitScenery';
import { buildBarrierGeometry } from '../geometry/trackGeometry';
import { buildHighResTrackSamples, type HighResTrackSample } from '../geometry/trackSamples';
import { buildFootprints, buildStandPlacements, findBankingRelicSite } from '../geometry/tracksideLayout';
import { buildTracksideCameras, stationCoverage } from '../geometry/tracksideCameras';
import {
  buildForestLayout,
  buildTreeGeometry,
  LOW_TREE_CLEARANCE,
  LOW_TREE_MAX_HEIGHT,
  rasterizeCanopy,
  speciesHeight,
  TALL_TREE_CLEARANCE,
} from '../geometry/vegetation';
import { getCircuitVisualTheme } from '../themes/circuitThemes';
import { buildCoverageMips } from '../textures/foliageTexture';

const nearest = (samples: HighResTrackSample[], x: number, z: number) =>
  Math.sqrt(samples.reduce((m, s) => Math.min(m, (s.x - x) ** 2 + (s.z - z) ** 2), Infinity));

const planted = CIRCUITS.filter((c) => getCircuitVisualTheme(c.id).forest && !hasCircuitScenery(c.id));

function plant(id: string, densityScale = 0.4) {
  const circuit = getCircuitById(id);
  const isStreet = Boolean(circuit.isStreetCircuit);
  const samples = buildHighResTrackSamples(circuit);
  const stands = buildStandPlacements(samples, id, isStreet);
  const cameras = buildTracksideCameras(samples, isStreet);
  const obstacles = buildFootprints(samples, stands, id, isStreet);
  const layout = buildForestLayout(samples, getCircuitVisualTheme(id).forest!, { seed: 3, densityScale, obstacles, cameras });
  return { samples, stands, cameras, layout };
}

describe('grandstands', () => {
  it.each(planted.map((c) => c.id))('%s: a full grandstand faces the pits, clear of the track', (id) => {
    const { samples, stands } = plant(id);
    const n = samples.length;
    const line = samples[Math.floor(0.992 * n)];
    // The stand across the road from the start and finish line, on the side without the pit lane.
    const main = stands.find((st) => Math.hypot(st.x - line.x, st.z - line.z) < 30);
    expect(main).toBeDefined();
    expect((main!.x - line.x) * line.rx + (main!.z - line.z) * line.rz).toBeLessThan(0);
    expect(main!.length).toBeGreaterThanOrEqual(getCircuitById(id).isStreetCircuit ? 48 : 90);
    for (const st of stands) {
      // The front row, along the whole stand, stays behind the barrier of every leg of the track.
      for (let k = -4; k <= 4; k++) {
        const x = st.x + Math.sin(st.rotationY) * (k / 8) * st.length + Math.cos(st.rotationY) * 4.5;
        const z = st.z + Math.cos(st.rotationY) * (k / 8) * st.length - Math.sin(st.rotationY) * 4.5;
        expect(nearest(samples, x, z)).toBeGreaterThan(10);
      }
    }
  });
});

describe('TV cameras and the forest', () => {
  it.each(planted.map((c) => c.id))('%s: no tree stands between a camera and the track it covers', (id) => {
    const { samples, cameras, layout } = plant(id);
    const n = samples.length;
    let inTheWay = 0;
    for (const cam of cameras) {
      const [from, to] = stationCoverage(cam);
      for (let i = Math.round(from * n); i <= Math.round(to * n); i += Math.max(1, Math.round(n / 300))) {
        const s = samples[((i % n) + n) % n];
        const dx = s.x - cam.x;
        const dz = s.z - cam.z;
        const len = Math.hypot(dx, dz);
        for (const t of layout.trees) {
          const px = t.x - cam.x;
          const pz = t.z - cam.z;
          const along = (px * dx + pz * dz) / (len * len);
          if (along <= 0.05 || along >= 0.95) continue;
          // The trunk and the heart of the crown: two metres either side of the line.
          if (Math.abs(px * dz - pz * dx) / len > 2) continue;
          if (t.y + speciesHeight(t.species) * t.scale > cam.y + (s.y + 0.9 - cam.y) * along) inTheWay++;
        }
      }
    }
    expect(inTheWay).toBe(0);
  });

  it.each(planted.map((c) => c.id))('%s: clearing the lines of sight costs few trees', (id) => {
    const { samples, stands, cameras, layout } = plant(id);
    const isStreet = Boolean(getCircuitVisualTheme(id).isStreetCircuit);
    const blind = buildForestLayout(samples, getCircuitVisualTheme(id).forest!, {
      seed: 3,
      densityScale: 0.4,
      obstacles: buildFootprints(samples, stands, id, isStreet),
      cameras: cameras.map((c) => ({ x: c.x, z: c.z })),
    });
    expect(layout.trees.length).toBeLessThanOrEqual(blind.trees.length);
    expect(layout.trees.length).toBeGreaterThan(blind.trees.length * 0.85);
  });
});

describe('forest layout', () => {
  it.each(planted.map((c) => c.id))('%s: trees stay clear of the asphalt and the cameras', (id) => {
    const { samples, cameras, layout } = plant(id);
    expect(layout.trees.length).toBeGreaterThan(100);
    let tooClose = 0;
    let tooTall = 0;
    let onCamera = 0;
    for (const t of layout.trees) {
      const d = nearest(samples, t.x, t.z);
      if (d < (t.species === 'shrub' ? 7 : LOW_TREE_CLEARANCE - 0.5)) tooClose++;
      if (t.species !== 'shrub' && d < TALL_TREE_CLEARANCE - 1 && speciesHeight(t.species) * t.scale > LOW_TREE_MAX_HEIGHT + 0.1) tooTall++;
      if (cameras.some((c) => Math.hypot(c.x - t.x, c.z - t.z) < 4)) onCamera++;
    }
    expect({ tooClose, tooTall, onCamera }).toEqual({ tooClose: 0, tooTall: 0, onCamera: 0 });
  });

  it('is the same on every load', () => {
    expect(plant('monza').layout.trees).toEqual(plant('monza').layout.trees);
  });

  it('darkens the ground under the trees only', () => {
    const { layout } = plant('monza', 1);
    const size = 128;
    const map = rasterizeCanopy(layout, size);
    expect(map.length % (size * size)).toBe(0);
    expect(Math.min(...map)).toBeLessThan(160);
    expect(Math.max(...map)).toBe(255);
  });
});

describe('trees', () => {
  it.each(['broadleaf', 'poplar', 'conifer', 'shrub'] as const)('%s: far crowns are much lighter', (sp) => {
    const near = buildTreeGeometry(sp, 'near').index!.count;
    const far = buildTreeGeometry(sp, 'far').index!.count;
    expect(far).toBeLessThan(near * 0.6);
  });

  it('mipmaps keep the leaf coverage, so crowns do not thin out with distance', () => {
    const size = 64;
    const data = new Uint8ClampedArray(size * size * 4);
    for (let i = 0; i < size * size; i++) {
      // Leaf-sized specks, a few texels across.
      const on = Math.sin((i % size) * 1.3) * Math.sin(Math.floor(i / size) * 1.1) > 0.12;
      data.set([120, 160, 90, on ? 255 : 0], i * 4);
    }
    const share = (d: Uint8Array | Uint8ClampedArray) => {
      let n = 0;
      for (let i = 3; i < d.length; i += 4) if (d[i] / 255 > 0.42) n++;
      return n / (d.length / 4);
    };
    const mips = buildCoverageMips(data, size, 0.42);
    // Alpha takes few distinct values in a pattern this small, so it may round up, never down.
    const full = share(mips[0].data);
    expect(share(mips[2].data)).toBeGreaterThanOrEqual(full - 0.02);
    expect(share(mips[2].data)).toBeLessThan(full + 0.25);
  });
});

describe('trackside structures', () => {
  it.each(CIRCUITS.map((c) => c.id))('%s: grandstands do not stand on the track', (id) => {
    const circuit = getCircuitById(id);
    const samples = buildHighResTrackSamples(circuit);
    for (const st of buildStandPlacements(samples, id, Boolean(circuit.isStreetCircuit))) {
      expect(nearest(samples, st.x, st.z)).toBeGreaterThan(9);
    }
  });

  it('puts the relic of the old banking only where Monza has room for it', () => {
    expect(findBankingRelicSite(buildHighResTrackSamples(getCircuitById('monza')))).not.toBeNull();
  });

  it('barrier boards read left to right from the track on both sides', () => {
    const samples = buildHighResTrackSamples(getCircuitById('monza')).slice(0, 12);
    for (const side of [-1, 1] as const) {
      const geo = buildBarrierGeometry(samples, side, {
        offset: () => 10,
        yBottom: 0,
        yTop: 1,
        thickness: 0.2,
        metersPerTileU: 4,
      });
      const pos = geo.getAttribute('position');
      const uv = geo.getAttribute('uv');
      const s = samples[0];
      // A viewer on the centreline facing the wall: right = forward × up.
      const out = [s.rx * side, s.rz * side];
      const right = [-out[1], out[0]];
      // Two front vertices a sample apart along the wall.
      const ring = 6;
      const along = (pos.getX(ring) - pos.getX(0)) * right[0] + (pos.getZ(ring) - pos.getZ(0)) * right[1];
      expect(Math.sign(uv.getX(ring) - uv.getX(0))).toBe(Math.sign(along));
    }
  });
});
