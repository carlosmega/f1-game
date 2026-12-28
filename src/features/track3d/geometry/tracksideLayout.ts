import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { HighResTrackSample } from './trackSamples';

/** Centre-side face of the pit wall, between the track edge (5.0 m) and the fast lane (5.6 m). */
export const PIT_WALL_OFFSET = 5.24;
/** Pit straight along the lap, in metres before and after the start line. */
const PIT_BEFORE = 48;
const PIT_AFTER = 34;

/** Is this sample on the stretch with the pit wall and the open pit apron? */
export function inPitStraight(s: { arcDist: number }, lapLength: number): boolean {
  return s.arcDist <= PIT_AFTER || s.arcDist >= lapLength - PIT_BEFORE;
}

export interface BankingRelicSite {
  /** Point where the old oval crosses the track, its height and the crossing direction. */
  x: number;
  y: number;
  z: number;
  heading: number;
  dirX: number;
  dirZ: number;
}

const DECK_HALF_LENGTH = 74;
const DECK_WIDTH = 9;
const DECK_CLEARANCE = 6.4;

/**
 * Finds where Monza's old banked oval can pass over the circuit: a straight stretch in the
 * second half of the lap (it crosses before Ascari) with no other leg of the track nearby.
 */
export function findBankingRelicSite(samples: HighResTrackSample[]): BankingRelicSite | null {
  const n = samples.length;
  let best: { i: number; score: number } | null = null;
  for (let i = Math.floor(n * 0.42); i < Math.floor(n * 0.86); i += 3) {
    const s = samples[i];
    const p = i / n;
    if (Math.abs(p - 0.68) < 0.03 || Math.abs(s.signedCurvature) > 0.004) continue; // gantry / corner
    let clear = Infinity;
    for (let j = 0; j < n; j += 3) {
      const gap = Math.min(Math.abs(j - i), n - Math.abs(j - i));
      if (gap < 30) continue;
      for (let k = -DECK_HALF_LENGTH; k <= DECK_HALF_LENGTH; k += 12) {
        clear = Math.min(clear, Math.hypot(samples[j].x - (s.x + s.rx * k), samples[j].z - (s.z + s.rz * k)));
      }
    }
    if (clear < 20) continue;
    const score = Math.min(clear, 60) - Math.abs(p - 0.62) * 120;
    if (!best || score > best.score) best = { i, score };
  }
  if (!best) return null;
  const s = samples[best.i];
  return { x: s.x, y: s.y, z: s.z, heading: s.heading, dirX: s.rx, dirZ: s.rz };
}

/** The crossing stretch of the old high-speed oval: a tilted concrete deck on raked piers. */
export function buildBankingRelicGeometry(site: BankingRelicSite): {
  deck: THREE.BufferGeometry;
  piers: THREE.BufferGeometry;
} {
  const fx = Math.sin(site.heading);
  const fz = Math.cos(site.heading);
  const segs = 40;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const piers: THREE.BufferGeometry[] = [];

  /** Point of the deck at `along` the crossing (−1..1), `across` its width (0..1). */
  const at = (t: number, across: number) => {
    const k = t * DECK_HALF_LENGTH;
    const bow = (1 - t * t) * 7 - 7; // gentle curve in plan
    // Level over the track, then down into the woods.
    const fall = THREE.MathUtils.smoothstep(Math.abs(t), 0.42, 1);
    const w = across * DECK_WIDTH - DECK_WIDTH / 2 + bow;
    const bank = Math.pow(across, 1.7) * 3.4 * (1 - fall * 0.35);
    return new THREE.Vector3(
      site.x + site.dirX * k + fx * w,
      site.y + (DECK_CLEARANCE + 0.9) * (1 - fall) - 0.6 * fall + bank,
      site.z + site.dirZ * k + fz * w
    );
  };

  // Cross-section, closed: road surface, outer parapet, underside.
  const section: Array<[number, number]> = [
    [0, 0],
    [0.25, 0],
    [0.5, 0],
    [0.75, 0],
    [1, 0],
    [1, 0.8],
    [1.03, 0.8],
    [1.03, -0.9],
    [0.5, -0.9],
    [0, -0.9],
    [0, 0],
  ];
  const row = section.length;
  for (let i = 0; i <= segs; i++) {
    const t = (i / segs) * 2 - 1;
    let v = 0;
    let prev: THREE.Vector3 | null = null;
    for (const [across, dy] of section) {
      const p = at(t, across);
      p.y += dy;
      if (prev) v += p.distanceTo(prev);
      prev = p;
      positions.push(p.x, p.y, p.z);
      uvs.push(v / 4, (t * DECK_HALF_LENGTH) / 4);
    }
    if (i < segs) {
      for (let c = 0; c < row - 1; c++) {
        const a = i * row + c;
        const d = a + row;
        indices.push(a, d, a + 1, a + 1, d, d + 1);
      }
    }
  }
  const smooth = new THREE.BufferGeometry();
  smooth.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  smooth.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  smooth.setIndex(indices);
  // Flat faces: it is cast concrete, with hard edges.
  const deck = smooth.toNonIndexed();
  deck.computeVertexNormals();
  smooth.dispose();

  // Piers either side of the track (never on it) and on through the woods.
  for (const k of [-60, -48, -36, -24, -13.5, 13.5, 24, 36, 48, 60]) {
    const t = k / DECK_HALF_LENGTH;
    for (const across of [0.12, 0.88]) {
      const top = at(t, across);
      const h = top.y - site.y + 1.5;
      if (h < 1.6) continue;
      const g = new THREE.BoxGeometry(0.8, h, 1.0);
      g.rotateY(site.heading);
      g.translate(top.x, top.y - h / 2 - 0.4, top.z);
      piers.push(g);
    }
  }
  const merged = piers.length > 0 ? mergeGeometries(piers) : new THREE.BufferGeometry();
  piers.forEach((g) => g.dispose());
  return { deck, piers: merged };
}

export interface StandPlacement {
  x: number;
  y: number;
  z: number;
  rotationY: number;
  length: number;
  tricolor?: boolean;
}

type StandSpec = [progress: number, side: -1 | 1, length: number, tricolor?: boolean];

const DEFAULT_STANDS: StandSpec[] = [
  // The main grandstand, facing the pits along the start and finish straight.
  [0.992, -1, 132],
  [0.36, -1, 36],
  [0.72, 1, 36],
];

const EXTRA_STANDS: Record<string, StandSpec[]> = {
  // Foro Sol
  mexico: [
    [0.815, -1, 38, true],
    [0.815, 1, 38, true],
    [0.855, -1, 34, true],
    [0.855, 1, 34, true],
  ],
  // Eau Rouge hillside
  spa: [[0.115, -1, 50]],
  // Main straight, Variante del Rettifilo, Ascari and Parabolica
  monza: [
    [0.952, -1, 48, true],
    [0.032, -1, 44, true],
    [0.115, 1, 34],
    [0.15, -1, 34],
    [0.755, -1, 34],
    [0.88, -1, 40, true],
  ],
};

/** Places the grandstands, dropping any whose footprint would touch another leg of the track. */
export function buildStandPlacements(
  samples: HighResTrackSample[],
  circuitId: string,
  isStreet: boolean
): StandPlacement[] {
  const n = samples.length;
  if (n < 10) return [];
  // The front row stands 5 m behind the barrier: 14.3 m from the centre line on an ordinary
  // straight. Anything stricter than that drops the stand in front of its own piece of track.
  const minClear = isStreet ? 10.5 : 13.4;
  const clearOfTrack = (x: number, z: number) =>
    samples.every((s) => (s.x - x) ** 2 + (s.z - z) ** 2 >= minClear * minClear);
  const out: StandPlacement[] = [];
  const specs = [...DEFAULT_STANDS, ...(EXTRA_STANDS[circuitId] ?? [])];
  for (const [prog, side, wanted, tricolor] of specs) {
    const s = samples[Math.floor((((prog % 1) + 1) % 1) * n) % n];
    const lateral = side * ((side > 0 ? s.wallOffR : s.wallOffL) + (isStreet ? 8.5 : circuitId === 'mexico' && prog > 0.8 && prog < 0.9 ? 8.8 : 9.5));
    const x = s.x + s.rx * lateral;
    const z = s.z + s.rz * lateral;
    // Seats face local +X, which is −r for this heading: turn the left-hand stands around.
    const rotationY = side > 0 ? s.heading : s.heading + Math.PI;
    const cos = Math.cos(rotationY);
    const sin = Math.sin(rotationY);
    const fits = (length: number) => {
      const along = Math.max(5, Math.ceil(length / 12));
      for (let k = 0; k <= along; k++) {
        const zf = k / along - 0.5;
        for (const xo of [-4, 0, 4.5]) {
          if (!clearOfTrack(x + sin * zf * length + cos * xo, z + cos * zf * length - sin * xo)) return false;
        }
      }
      // Never on top of a stand already placed.
      return out.every((o) => Math.hypot(o.x - x, o.z - z) > (o.length + length) / 2 + 1);
    };
    // A long stand is a straight box: where the track bends away it is built shorter.
    const length = [wanted, wanted * 0.7, Math.min(wanted, 48), 34].find((l) => l >= 30 && fits(l));
    if (length === undefined) continue;
    out.push({
      x,
      y: s.y - lateral * Math.sin(s.bankAngle) * 0.25,
      z,
      rotationY,
      length,
      tricolor: tricolor ?? (circuitId === 'mexico' && prog > 0.99),
    });
  }
  return out;
}

export interface FootprintBox {
  x: number;
  z: number;
  halfX: number;
  halfZ: number;
  rotationY: number;
}

/** Ground taken by buildings and structures: nothing grows there. */
export function buildFootprints(
  samples: HighResTrackSample[],
  stands: readonly StandPlacement[],
  circuitId: string,
  isStreet: boolean
): FootprintBox[] {
  const boxes: FootprintBox[] = stands.map((st) => ({
    x: st.x,
    z: st.z,
    halfX: 7,
    halfZ: st.length / 2 + 2,
    rotationY: st.rotationY,
  }));
  const s0 = samples[0];
  if (s0) {
    const depth = (isStreet ? 14.5 : 18.2) + 3;
    boxes.push({
      x: s0.x + s0.rx * depth - Math.sin(s0.heading) * 8,
      z: s0.z + s0.rz * depth - Math.cos(s0.heading) * 8,
      halfX: 13,
      halfZ: 44,
      rotationY: s0.heading,
    });
  }
  const relic = circuitId === 'monza' ? findBankingRelicSite(samples) : null;
  if (relic) {
    boxes.push({ x: relic.x, z: relic.z, halfX: DECK_HALF_LENGTH, halfZ: 9, rotationY: relic.heading });
  }
  return boxes;
}
