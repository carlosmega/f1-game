import * as THREE from 'three';
import type { ForestSpec, TreeSpecies } from '../themes/circuitThemes';
import type { GroundProbe } from './terrain';
import { stationCoverage } from './tracksideCameras';
import type { HighResTrackSample } from './trackSamples';

/** Small, fast, seedable PRNG (mulberry32): the same circuit always grows the same forest. */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Foliage atlas layout: 2 × 2 cells. Three leaf clusters and one opaque bark tile. */
export const FOLIAGE_CELLS = {
  leafA: [0, 0.5],
  leafB: [0.5, 0.5],
  needle: [0, 0],
  bark: [0.5, 0],
} as const;

interface CrownBlob {
  c: [number, number, number];
  r: [number, number, number];
  cards: number;
}

interface SpeciesShape {
  /** Nominal height in metres of the un-scaled model. */
  height: number;
  trunkTop: number;
  trunkRadius: number;
  card: number;
  cells: Array<keyof typeof FOLIAGE_CELLS>;
  blobs: CrownBlob[];
}

const SHAPES: Record<TreeSpecies, SpeciesShape> = {
  // Plane / oak: broad crown in overlapping masses
  broadleaf: {
    height: 11,
    trunkTop: 6.2,
    trunkRadius: 0.34,
    card: 3.1,
    cells: ['leafA', 'leafB'],
    blobs: [
      { c: [0, 7.6, 0], r: [3.4, 2.9, 3.4], cards: 34 },
      { c: [2.1, 5.9, 0.7], r: [2.3, 1.8, 2.2], cards: 15 },
      { c: [-1.7, 6.2, 1.5], r: [2.2, 1.9, 2.1], cards: 15 },
      { c: [-0.5, 5.6, -2.1], r: [2.3, 1.7, 2.1], cards: 15 },
    ],
  },
  // Lombardy poplar: the tall columns of the Po valley
  poplar: {
    height: 16,
    trunkTop: 11,
    trunkRadius: 0.24,
    card: 2.3,
    cells: ['leafB', 'leafA'],
    blobs: [
      { c: [0, 5.2, 0], r: [1.35, 3.6, 1.35], cards: 24 },
      { c: [0, 9.2, 0], r: [1.5, 3.9, 1.5], cards: 26 },
      { c: [0, 13.0, 0], r: [0.95, 3.0, 0.95], cards: 16 },
    ],
  },
  // Fir / spruce: stacked skirts, narrower towards the tip
  conifer: {
    height: 14,
    trunkTop: 11.5,
    trunkRadius: 0.26,
    card: 2.2,
    cells: ['needle'],
    blobs: [
      { c: [0, 2.3, 0], r: [2.9, 0.85, 2.9], cards: 17 },
      { c: [0, 4.0, 0], r: [2.45, 0.85, 2.45], cards: 15 },
      { c: [0, 5.7, 0], r: [2.0, 0.85, 2.0], cards: 13 },
      { c: [0, 7.4, 0], r: [1.55, 0.85, 1.55], cards: 11 },
      { c: [0, 9.1, 0], r: [1.1, 0.85, 1.1], cards: 9 },
      { c: [0, 10.8, 0], r: [0.65, 0.85, 0.65], cards: 7 },
      { c: [0, 12.6, 0], r: [0.2, 0.7, 0.2], cards: 5 },
    ],
  },
  shrub: {
    height: 1.9,
    trunkTop: 0,
    trunkRadius: 0,
    card: 1.25,
    cells: ['leafA', 'leafB'],
    blobs: [
      { c: [0, 0.75, 0], r: [1.1, 0.8, 1.1], cards: 20 },
      { c: [1.1, 0.55, 0.4], r: [0.8, 0.6, 0.8], cards: 11 },
      { c: [-0.9, 0.5, -0.5], r: [0.8, 0.55, 0.8], cards: 11 },
    ],
  },
};

export const speciesHeight = (s: TreeSpecies): number => SHAPES[s].height;

const CELL_INSET = 0.012;

/**
 * One tree as a single mesh: a tapered trunk plus a crown of alpha-tested leaf cards.
 * The cards' normals point away from the crown's heart instead of out of each card, so the
 * whole crown shades as one soft volume, and the vertex colours darken its inside and base.
 * `detail` thins the crown out (with larger cards) for distant trees.
 */
export function buildTreeGeometry(species: TreeSpecies, detail: 'near' | 'far', seed = 7): THREE.BufferGeometry {
  const shape = SHAPES[species];
  const rnd = seededRandom(seed * 7919 + species.length * 131);
  const keep = detail === 'near' ? 1 : 0.32;
  const cardSize = shape.card * (detail === 'near' ? 1 : 1.62);

  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];

  const [bu, bv] = FOLIAGE_CELLS.bark;
  if (shape.trunkRadius > 0) {
    const sides = detail === 'near' ? 7 : 4;
    const levels = [
      { y: -0.6, r: shape.trunkRadius * 1.5 },
      { y: 0.5, r: shape.trunkRadius },
      { y: shape.trunkTop, r: shape.trunkRadius * 0.32 },
    ];
    for (const [l, lv] of levels.entries()) {
      for (let s = 0; s <= sides; s++) {
        const a = (s / sides) * Math.PI * 2;
        pos.push(Math.cos(a) * lv.r, lv.y, Math.sin(a) * lv.r);
        nor.push(Math.cos(a), 0, Math.sin(a));
        uv.push(bu + CELL_INSET + (s / sides) * (0.5 - CELL_INSET * 2), bv + CELL_INSET + (l / 2) * (0.5 - CELL_INSET * 2));
        const shade = l === 2 ? 0.45 : 0.9;
        col.push(shade, shade, shade);
      }
    }
    const row = sides + 1;
    for (let l = 0; l < 2; l++) {
      for (let s = 0; s < sides; s++) {
        const a = l * row + s;
        idx.push(a, a + row, a + 1, a + 1, a + row, a + row + 1);
      }
    }
  }

  const crownLow = Math.min(...shape.blobs.map((b) => b.c[1] - b.r[1]));
  const crownHigh = Math.max(...shape.blobs.map((b) => b.c[1] + b.r[1]));
  const heart = new THREE.Vector3(0, crownLow + (crownHigh - crownLow) * 0.42, 0);
  const p = new THREE.Vector3();
  const n = new THREE.Vector3();
  const right = new THREE.Vector3();
  const up = new THREE.Vector3();
  const v = new THREE.Vector3();
  const vn = new THREE.Vector3();

  for (const blob of shape.blobs) {
    const count = Math.max(3, Math.round(blob.cards * keep));
    for (let i = 0; i < count; i++) {
      // Fibonacci sphere, jittered, on the outer 70–100% of the blob.
      const y = 1 - ((i + 0.5) / count) * 2;
      const phi = i * 2.399963 + rnd() * 0.7;
      const ring = Math.sqrt(Math.max(0, 1 - y * y));
      const depth = 0.68 + rnd() * 0.32;
      n.set(Math.cos(phi) * ring, y, Math.sin(phi) * ring);
      p.set(blob.c[0] + n.x * blob.r[0] * depth, blob.c[1] + n.y * blob.r[1] * depth, blob.c[2] + n.z * blob.r[2] * depth);

      // Card plane: facing outwards but tilted at random so no view sees it edge-on everywhere.
      v.set(rnd() - 0.5, (rnd() - 0.5) * 0.8, rnd() - 0.5).multiplyScalar(1.5);
      // Conifer boughs hang like shingles: outwards and slightly up.
      const face =
        species === 'conifer'
          ? n.clone().setY(0.75).addScaledVector(v, 0.35).normalize()
          : n.clone().add(v).normalize();
      right.crossVectors(new THREE.Vector3(0, 1, 0), face);
      if (right.lengthSq() < 1e-4) right.set(1, 0, 0);
      right.normalize();
      up.crossVectors(face, right).normalize();
      if (species !== 'conifer') {
        const roll = rnd() * Math.PI * 2;
        const r0 = right.clone();
        right.multiplyScalar(Math.cos(roll)).addScaledVector(up, Math.sin(roll));
        up.multiplyScalar(Math.cos(roll)).addScaledVector(r0, -Math.sin(roll));
      }

      const size = cardSize * (0.78 + rnd() * 0.44) * 0.5;
      const [cu, cv] = FOLIAGE_CELLS[shape.cells[Math.floor(rnd() * shape.cells.length)]];
      const flip = rnd() < 0.5;
      const base = pos.length / 3;
      for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
        v.copy(p).addScaledVector(right, sx * size).addScaledVector(up, sy * size);
        pos.push(v.x, v.y, v.z);
        vn.subVectors(v, heart);
        vn.y = vn.y * 0.8 + 1.1;
        vn.normalize();
        nor.push(vn.x, vn.y, vn.z);
        const tu = (flip ? -sx : sx) * 0.5 + 0.5;
        uv.push(cu + CELL_INSET + tu * (0.5 - CELL_INSET * 2), cv + CELL_INSET + (sy * 0.5 + 0.5) * (0.5 - CELL_INSET * 2));
        const heightT = THREE.MathUtils.clamp((v.y - crownLow) / (crownHigh - crownLow), 0, 1);
        const shade = (0.46 + 0.54 * heightT) * (0.62 + 0.38 * THREE.MathUtils.smoothstep(depth, 0.66, 0.95));
        col.push(shade, shade, shade * 0.94);
      }
      idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setIndex(idx);
  geo.computeBoundingSphere();
  return geo;
}

export interface TreeInstance {
  species: TreeSpecies;
  x: number;
  y: number;
  z: number;
  scale: number;
  rotY: number;
  /** 0..1 random used to vary the leaf tint. */
  tint: number;
  /** Distance to the track centreline: far trees use the light geometry. */
  trackDist: number;
}

export interface ForestObstacle {
  x: number;
  z: number;
  /** Half extents in the obstacle's own frame (x = depth, z = length). */
  halfX: number;
  halfZ: number;
  rotationY: number;
}

export interface ForestLayout {
  trees: TreeInstance[];
  /** Square world area covered by the canopy mask. */
  center: [number, number];
  halfSize: number;
}

/** Smooth value noise in [0, 1], used for clearings and species patches. */
export function patchNoise(x: number, z: number, seed: number): number {
  const xi = Math.floor(x);
  const zi = Math.floor(z);
  const fx = x - xi;
  const fz = z - zi;
  const h = (ix: number, iz: number) => {
    const s = Math.sin(ix * 127.1 + iz * 311.7 + seed * 74.7) * 43758.5453;
    return s - Math.floor(s);
  };
  const u = fx * fx * (3 - 2 * fx);
  const w = fz * fz * (3 - 2 * fz);
  return (h(xi, zi) * (1 - u) + h(xi + 1, zi) * u) * (1 - w) + (h(xi, zi + 1) * (1 - u) + h(xi + 1, zi + 1) * u) * w;
}

/**
 * The TV helicopter flies ~17 m to the side of the car and ~12 m up: only trees well below it
 * may stand inside its orbit; the tall ones start farther out.
 */
export const LOW_TREE_CLEARANCE = 16;
export const TALL_TREE_CLEARANCE = 25;
export const LOW_TREE_MAX_HEIGHT = 7.5;
const SHRUB_WALL_GAP = 2.4;

/**
 * Scatters a circuit's vegetation: a jittered grid over the whole park, thinned by the theme's
 * density and clearings, denser close to the track, and kept off every leg of the track,
 * buildings, stands and TV cameras.
 */
export function buildForestLayout(
  samples: HighResTrackSample[],
  spec: ForestSpec,
  {
    seed,
    densityScale = 1,
    obstacles = [],
    cameras = [],
    margin = 230,
    groundY = -0.34,
    ground,
  }: {
    seed: number;
    densityScale?: number;
    obstacles?: ForestObstacle[];
    /**
     * TV cameras. Nothing grows around the tripod, and with `y`, `progress` and `reach` nothing
     * tall grows between the lens and the stretch of track it covers either.
     */
    cameras?: ReadonlyArray<{ x: number; z: number; y?: number; progress?: number; reach?: number }>;
    margin?: number;
    groundY?: number;
    /** Terrain the trees stand on; without it, an estimate from the nearest stretch of track. */
    ground?: GroundProbe;
  }
): ForestLayout {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const s of samples) {
    minX = Math.min(minX, s.x);
    maxX = Math.max(maxX, s.x);
    minZ = Math.min(minZ, s.z);
    maxZ = Math.max(maxZ, s.z);
  }
  const center: [number, number] = [(minX + maxX) / 2, (minZ + maxZ) / 2];
  const halfSize = Math.max(maxX - minX, maxZ - minZ) / 2 + margin;
  const trees: TreeInstance[] = [];
  if (samples.length < 10) return { trees, center, halfSize };
  const rnd = seededRandom(seed);

  // Bucket the track samples so the nearest-track query stays cheap.
  const CELL = 40;
  const buckets = new Map<string, HighResTrackSample[]>();
  for (const s of samples) {
    const k = `${Math.floor(s.x / CELL)},${Math.floor(s.z / CELL)}`;
    const list = buckets.get(k);
    if (list) list.push(s);
    else buckets.set(k, [s]);
  }
  const nearest = (x: number, z: number): { s: HighResTrackSample; d: number } | null => {
    const bx = Math.floor(x / CELL);
    const bz = Math.floor(z / CELL);
    let best: HighResTrackSample | null = null;
    let bestSq = Infinity;
    for (let ix = -2; ix <= 2; ix++) {
      for (let iz = -2; iz <= 2; iz++) {
        for (const s of buckets.get(`${bx + ix},${bz + iz}`) ?? []) {
          const dSq = (s.x - x) ** 2 + (s.z - z) ** 2;
          if (dSq < bestSq) {
            bestSq = dSq;
            best = s;
          }
        }
      }
    }
    return best ? { s: best, d: Math.sqrt(bestSq) } : null;
  };

  const blocked = (x: number, z: number, pad: number): boolean => {
    for (const c of cameras) if ((c.x - x) ** 2 + (c.z - z) ** 2 < (pad + 5) ** 2) return true;
    for (const o of obstacles) {
      const dx = x - o.x;
      const dz = z - o.z;
      const cos = Math.cos(o.rotationY);
      const sin = Math.sin(o.rotationY);
      if (Math.abs(dx * cos - dz * sin) < o.halfX + pad && Math.abs(dx * sin + dz * cos) < o.halfZ + pad) return true;
    }
    return false;
  };

  // Lines of sight of the TV cameras: from each lens to the car, every few metres of the track
  // it covers. A long lens follows a car from 300 m away, and one tree on that line fills the
  // picture with leaves.
  const sights = cameras.flatMap((cam) => {
    if (cam.y === undefined || cam.progress === undefined || cam.reach === undefined) return [];
    const n = samples.length;
    const [from, to] = stationCoverage({ progress: cam.progress, reach: cam.reach });
    const stride = Math.max(1, Math.round(n / 480));
    const points: Array<{ x: number; y: number; z: number }> = [];
    let x0 = cam.x;
    let x1 = cam.x;
    let z0 = cam.z;
    let z1 = cam.z;
    for (let i = Math.round(from * n); i <= Math.round(to * n); i += stride) {
      const s = samples[((i % n) + n) % n];
      points.push({ x: s.x, y: s.y + 0.9, z: s.z });
      x0 = Math.min(x0, s.x);
      x1 = Math.max(x1, s.x);
      z0 = Math.min(z0, s.z);
      z1 = Math.max(z1, s.z);
    }
    return [{ x: cam.x, y: cam.y, z: cam.z, points, x0, x1, z0, z1 }];
  });
  /** Whether something `top` high and `radius` wide at (x, z) stands between a camera and the track. */
  const hidesTrack = (x: number, z: number, top: number, radius: number): boolean => {
    for (const cam of sights) {
      if (x < cam.x0 - radius || x > cam.x1 + radius || z < cam.z0 - radius || z > cam.z1 + radius) continue;
      const px = x - cam.x;
      const pz = z - cam.z;
      for (const p of cam.points) {
        const dx = p.x - cam.x;
        const dz = p.z - cam.z;
        const len2 = dx * dx + dz * dz;
        const t = (px * dx + pz * dz) / len2;
        if (t <= 0.03 || t >= 0.97) continue;
        if (Math.abs(px * dz - pz * dx) > radius * Math.sqrt(len2)) continue;
        if (top > cam.y + (p.y - cam.y) * t - 0.6) return true;
      }
    }
    return false;
  };
  const canopyRadius = (species: TreeSpecies, scale: number) =>
    (species === 'poplar' ? 2.4 : species === 'conifer' ? 3.2 : species === 'shrub' ? 1.6 : 5.2) * scale + 2.5;

  const mix = spec.species;
  const totalWeight = mix.reduce((sum, m) => sum + m.weight, 0);
  const pickSpecies = (x: number, z: number): TreeSpecies => {
    // Half random, half by patch, so species grow in stands rather than evenly shuffled.
    let r = (rnd() * 0.5 + patchNoise(x / 55, z / 55, seed + 3) * 0.5) * totalWeight;
    for (const m of mix) {
      r -= m.weight;
      if (r <= 0) return m.kind;
    }
    return mix[mix.length - 1].kind;
  };

  // Ground follows the embankment down from the track to the flat plain.
  const groundAt = (s: HighResTrackSample, d: number, wall: number): number => {
    const t = THREE.MathUtils.clamp((d - wall) / 40, 0, 1);
    return s.y * (1 - t) ** 2 + groundY * (1 - (1 - t) ** 2) - 0.25;
  };

  const step = spec.spacing / Math.sqrt(Math.max(0.05, densityScale));
  for (let gx = minX - margin; gx <= maxX + margin; gx += step) {
    for (let gz = minZ - margin; gz <= maxZ + margin; gz += step) {
      const x = gx + (rnd() - 0.5) * step * 0.95;
      const z = gz + (rnd() - 0.5) * step * 0.95;
      const near = nearest(x, z);
      const d = near?.d ?? 999;
      if (d < LOW_TREE_CLEARANCE) continue;
      // Clearings in the park, but the edge along the track keeps its trees.
      const cover = patchNoise(x / 70, z / 70, seed) * 0.7 + patchNoise(x / 24, z / 24, seed + 9) * 0.3;
      const edgeBoost = d < 60 ? 0.12 : 0;
      if (cover > spec.cover + edgeBoost) continue;
      // Thin the depths of the forest: only the canopy top shows there.
      if (d > 110 && rnd() < 0.42) continue;

      let species = pickSpecies(x, z);
      let scale = 1.0 + rnd() * 0.65;
      if (d < TALL_TREE_CLEARANCE) {
        if (species === 'poplar') species = 'broadleaf';
        scale = Math.min(scale * 0.55, LOW_TREE_MAX_HEIGHT / speciesHeight(species));
      }
      if (blocked(x, z, 4)) continue;
      const y = ground ? ground(x, z).y - 0.2 : near ? groundAt(near.s, d, Math.max(near.s.wallOffL, near.s.wallOffR)) : groundY - 0.25;
      if (hidesTrack(x, z, y + speciesHeight(species) * scale, canopyRadius(species, scale))) {
        // The two draws this tree would have made, so the rest of the forest stays where it was.
        rnd();
        rnd();
        continue;
      }
      trees.push({
        species,
        x,
        y,
        z,
        scale,
        rotY: rnd() * Math.PI * 2,
        tint: rnd(),
        trackDist: d,
      });
    }
  }

  // Hedges hugging the outside of the barriers: bushes grow in clumps of two or three, close to
  // the wall. One alone in the middle of a lawn reads as a fallen treetop.
  const shrubStride = Math.max(4, Math.round(11 / Math.max(0.2, densityScale * spec.shrubs)));
  for (let i = 0; i < samples.length; i += shrubStride) {
    for (const side of [-1, 1] as const) {
      if (rnd() > 0.72) continue;
      const s = samples[i];
      const off = side * ((side > 0 ? s.wallOffR : s.wallOffL) + SHRUB_WALL_GAP + rnd() * 2.2);
      const clump = 2 + (rnd() > 0.5 ? 1 : 0);
      const scale = 0.8 + rnd() * 0.6;
      for (let k = 0; k < clump; k++) {
        // Along the wall: the track's right vector turned a quarter.
        const along = (k - (clump - 1) / 2) * 1.7 * scale + (rnd() - 0.5) * 0.5;
        const out = off + side * (k === 1 ? 0.5 : 0) * scale;
        const x = s.x + s.rx * out - s.rz * along;
        const z = s.z + s.rz * out + s.rx * along;
        const near = nearest(x, z);
        if (!near || near.d < Math.abs(off) - 1.2 || blocked(x, z, 1.5)) continue;
        const y = ground ? ground(x, z).y - 0.12 : groundAt(s, Math.abs(off), Math.abs(off) - 2) - 0.1;
        const size = scale * (0.85 + rnd() * 0.3);
        if (hidesTrack(x, z, y + speciesHeight('shrub') * size, canopyRadius('shrub', size))) {
          rnd();
          rnd();
          continue;
        }
        trees.push({
          species: 'shrub',
          x,
          y,
          z,
          scale: size,
          rotY: rnd() * Math.PI * 2,
          tint: rnd(),
          trackDist: near.d,
        });
      }
    }
  }
  return { trees, center, halfSize };
}

/**
 * Rasterises the canopy into a small greyscale map (1 = open sky, lower = under trees), so the
 * ground shader can darken the forest floor without any shadow map.
 */
export function rasterizeCanopy(layout: ForestLayout, size: number): Uint8Array {
  const acc = new Float32Array(size * size);
  const px = (layout.halfSize * 2) / size;
  for (const t of layout.trees) {
    if (t.species === 'shrub') continue;
    const r = (t.species === 'poplar' ? 2.4 : 5.2) * t.scale + px * 0.5;
    const cx = (t.x - layout.center[0] + layout.halfSize) / px;
    const cz = (t.z - layout.center[1] + layout.halfSize) / px;
    const rp = r / px;
    for (let iz = Math.max(0, Math.floor(cz - rp)); iz <= Math.min(size - 1, Math.ceil(cz + rp)); iz++) {
      for (let ix = Math.max(0, Math.floor(cx - rp)); ix <= Math.min(size - 1, Math.ceil(cx + rp)); ix++) {
        const d = Math.hypot(ix + 0.5 - cx, iz + 0.5 - cz) / rp;
        if (d < 1) acc[iz * size + ix] += (1 - d * d) * 0.95;
      }
    }
  }
  const out = new Uint8Array(size * size);
  for (let i = 0; i < acc.length; i++) out[i] = Math.round(255 * Math.max(0.32, Math.exp(-acc[i])));
  return out;
}
