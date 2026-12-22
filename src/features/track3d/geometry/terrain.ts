import * as THREE from 'three';
import type { HighResTrackSample } from './trackSamples';

/** How far past a barrier the ground keeps falling from the road's height to the plain (m). */
const BANK_REACH = 48;
const BANK_REACH_STREET = 29;
/** Inside the barriers the terrain dips under the track's own surfaces. */
const CORRIDOR_SINK = 0.75;
/** Reach around a road within which the ground may not stand higher than its edge (m). */
const ROAD_GUARD = 3.6;
const CELL = 24;
/** Metres of pavement per texture tile. */
const PAVING_TILE = 4;

export interface GroundPoint {
  /** Height of the visible ground. */
  y: number;
  /** Metres past the nearest barrier; negative inside them. */
  beyond: number;
}

export type GroundProbe = (x: number, z: number, out?: GroundPoint) => GroundPoint;

/**
 * Height of the land around the circuit as one single-valued function of (x, z). Near a barrier
 * it equals the banked road edge; between two stretches of track it blends their heights, and
 * from there it rolls down to the plain. Sweeping strips out from the track instead made them
 * fold over themselves inside every corner and cut through each other between hairpin legs.
 */
export function createGroundProbe(samples: HighResTrackSample[], isStreet: boolean, groundY = -0.34): GroundProbe {
  const reach = isStreet ? BANK_REACH_STREET : BANK_REACH;
  const wave = isStreet ? 0.25 : 0.9;
  let widest = 0;
  const buckets = new Map<string, HighResTrackSample[]>();
  for (const s of samples) {
    widest = Math.max(widest, s.wallOffL, s.wallOffR);
    const key = `${Math.floor(s.x / CELL)},${Math.floor(s.z / CELL)}`;
    const list = buckets.get(key);
    if (list) list.push(s);
    else buckets.set(key, [s]);
  }
  const radius = Math.ceil((reach + widest) / CELL);

  return (x, z, out = { y: 0, beyond: 0 }) => {
    const bx = Math.floor(x / CELL);
    const bz = Math.floor(z / CELL);
    let beyond = Infinity;
    let sum = 0;
    let total = 0;
    let lowest = Infinity;
    for (let ix = -radius; ix <= radius; ix++) {
      for (let iz = -radius; iz <= radius; iz++) {
        const list = buckets.get(`${bx + ix},${bz + iz}`);
        if (!list) continue;
        for (const s of list) {
          const dx = x - s.x;
          const dz = z - s.z;
          const d = Math.sqrt(dx * dx + dz * dz);
          const lateral = dx * s.rx + dz * s.rz;
          const wall = lateral > 0 ? s.wallOffR : s.wallOffL;
          const past = d - wall;
          if (past < beyond) beyond = past;
          // Weighted by the distance past each stretch's own barrier, so next to one of them
          // the ground follows that stretch alone.
          const w = 1 / (Math.max(0, past) + 0.6) ** 3;
          const held = Math.max(-s.wallOffL, Math.min(s.wallOffR, lateral));
          const edge = s.y - 0.04 - held * Math.sin(s.bankAngle);
          sum += w * edge;
          total += w;
          // Two stretches side by side at different heights: the ground stays under the lower one.
          if (past < ROAD_GUARD && d * d - lateral * lateral < ROAD_GUARD * ROAD_GUARD) {
            lowest = Math.min(lowest, edge + 0.04 + 2 * smooth(0.5, ROAD_GUARD, past));
          }
        }
      }
    }
    out.beyond = beyond;
    if (total === 0 || beyond >= reach) {
      out.y = groundY;
      return out;
    }
    const t = Math.max(0, beyond) / reach;
    const fall = (1 - t) * (1 - t);
    // Gentle rolls that vanish at the barrier and at the plain.
    const roll =
      wave * 4 * t * (1 - t) * (0.5 + 0.3 * Math.sin(x * 0.043 + z * 0.021) + 0.2 * Math.cos(z * 0.057 - x * 0.018));
    out.y = Math.max(groundY, groundY + (sum / total - groundY) * fall + roll * 0.6);
    if (lowest < out.y) out.y = lowest;
    return out;
  };
}

/**
 * Regular grid over the probe, only where it differs from the flat plain. Normals come from the
 * height function itself, so the light runs smoothly across every triangle.
 */
export function buildTerrainGeometry(
  samples: HighResTrackSample[],
  probe: GroundProbe,
  isStreet: boolean,
  cell = 3.5
): THREE.BufferGeometry {
  const reach = isStreet ? BANK_REACH_STREET : BANK_REACH;
  const margin = reach + 20;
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
  const x0 = minX - margin;
  const z0 = minZ - margin;
  const nx = Math.ceil((maxX + margin - x0) / cell) + 1;
  const nz = Math.ceil((maxZ + margin - z0) / cell) + 1;
  const h = new Float32Array(nx * nz);
  const beyond = new Float32Array(nx * nz);
  const p: GroundPoint = { y: 0, beyond: 0 };
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      probe(x0 + i * cell, z0 + j * cell, p);
      h[j * nx + i] = p.y;
      beyond[j * nx + i] = Math.min(p.beyond, 1e6);
    }
  }

  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  const color = new THREE.Color();
  const slot = new Int32Array(nx * nz).fill(-1);
  const normal = new THREE.Vector3();
  const vertex = (i: number, j: number): number => {
    const k = j * nx + i;
    if (slot[k] >= 0) return slot[k];
    const west = h[j * nx + Math.max(0, i - 1)];
    const east = h[j * nx + Math.min(nx - 1, i + 1)];
    const north = h[Math.max(0, j - 1) * nx + i];
    const south = h[Math.min(nz - 1, j + 1) * nx + i];
    normal.set(west - east, 2 * cell, north - south).normalize();
    // Under the track's surfaces, and just under the plain past the end of the banks.
    const sink = CORRIDOR_SINK * smooth(2.4, -2.2, beyond[k]) + 0.12 * smooth(reach - 3, reach, beyond[k]);
    slot[k] = positions.length / 3;
    positions.push(x0 + i * cell, h[k] - sink, z0 + j * cell);
    normals.push(normal.x, normal.y, normal.z);
    const c = groundTint(beyond[k], color);
    colors.push(c.r, c.g, c.b);
    return slot[k];
  };
  // Cells wholly under the asphalt are never seen, neither are those past the banks.
  const hidden = (k: number) => beyond[k] < -7.5 || beyond[k] >= reach;
  for (let j = 0; j < nz - 1; j++) {
    for (let i = 0; i < nx - 1; i++) {
      const k = j * nx + i;
      if (hidden(k) && hidden(k + 1) && hidden(k + nx) && hidden(k + nx + 1)) continue;
      const a = vertex(i, j);
      const b = vertex(i + 1, j);
      const c = vertex(i, j + 1);
      const d = vertex(i + 1, j + 1);
      // Split along the flatter diagonal, so slopes do not show a saw-tooth ridge.
      if (Math.abs(h[k] - h[k + nx + 1]) < Math.abs(h[k + 1] - h[k + nx])) indices.push(a, c, d, a, d, b);
      else indices.push(a, c, b, b, c, d);
    }
  }
  return finish(positions, normals, colors, indices);
}

/**
 * What lies right behind each barrier and joins it to the terrain: a short grass lip that melts
 * into the slope, or a pavement with its kerb on street circuits.
 */
export function buildTerrainLipGeometry(
  samples: HighResTrackSample[],
  probe: GroundProbe,
  sideSign: -1 | 1,
  isStreet: boolean
): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  const uvs: number[] = [];
  const color = new THREE.Color();
  const n = samples.length;
  const p: GroundPoint = { y: 0, beyond: 0 };
  const lapLen =
    samples[n - 1].arcDist + Math.hypot(samples[0].x - samples[n - 1].x, samples[0].z - samples[n - 1].z);
  /** Metres past the barrier, and height over the ground there. */
  const rings = isStreet
    ? [
        // Level with the road's edge, then a retaining wall down past whatever ground is below.
        [0.1, 0.1],
        [2.2, 0.14],
        [2.24, -1.4],
      ]
    : [
        [0.1, 0.03],
        [1.5, 0.02],
        [2.9, -0.3],
      ];
  const cols = rings.length;
  const step = 0.8;
  for (let i = 0; i <= n; i++) {
    const s = samples[i % n];
    const wall = sideSign > 0 ? s.wallOffR : s.wallOffL;
    const edge = s.y - 0.04 - sideSign * wall * Math.sin(s.bankAngle);
    const along = i === n ? lapLen : s.arcDist;
    let across = 0;
    let above = 0;
    for (const [r, [out, lift]] of rings.entries()) {
      const off = sideSign * (wall + out);
      const x = s.x + s.rx * off;
      const z = s.z + s.rz * off;
      const y = (isStreet && lift > 0 ? Math.max(edge, probe(x, z, p).y) : probe(x, z, p).y) + lift;
      if (r > 0) across += Math.hypot(out - rings[r - 1][0], y - above);
      above = y;
      const c = groundTint(isStreet ? 1.5 : p.beyond, color);
      const nx = probe(x - step, z, p).y - probe(x + step, z, p).y;
      const nz = probe(x, z - step, p).y - probe(x, z + step, p).y;
      const len = Math.hypot(nx, 2 * step, nz);
      positions.push(x, y, z);
      normals.push(nx / len, (2 * step) / len, nz / len);
      colors.push(c.r, c.g, c.b);
      uvs.push(along / PAVING_TILE, across / PAVING_TILE);
    }
    if (i === n) break;
    for (let c = 0; c < cols - 1; c++) {
      const a = i * cols + c;
      const b = a + 1;
      const d = a + cols;
      if (sideSign > 0) indices.push(a, b, d, b, d + 1, d);
      else indices.push(a, d, b, b, d, d + 1);
    }
  }
  const geo = finish(positions, normals, colors, indices);
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  return geo;
}

const FOOT = new THREE.Color('#c4c4c4');
const SLOPE = new THREE.Color('#f2f2f2');
const MEADOW = new THREE.Color('#ffffff');

/** Contact shade at the foot of the barrier, opening up to full light on the slope. */
function groundTint(beyond: number, out: THREE.Color): THREE.Color {
  if (beyond < 9) return out.copy(FOOT).lerp(SLOPE, smooth(0, 9, beyond));
  return out.copy(SLOPE).lerp(MEADOW, smooth(9, 40, beyond));
}

function smooth(from: number, to: number, v: number): number {
  const t = Math.max(0, Math.min(1, (v - from) / (to - from)));
  return t * t * (3 - 2 * t);
}

function finish(positions: number[], normals: number[], colors: number[], indices: number[]): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  return geo;
}
