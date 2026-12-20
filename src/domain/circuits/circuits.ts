import { REAL_CIRCUIT_GPS_POINTS } from './circuitGpsData';
import type { CircuitDefinition, TrackPoint } from '../types';

function catmullRom(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    0.5 *
    (2 * p1 +
      (-p0 + p2) * t +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
      (-p0 + 3 * p1 - 3 * p2 + p3) * t3)
  );
}

/**
 * Generates an evenly parameterized dense track loop (default 480 samples)
 * from high-resolution 180-point FIA GPS coordinates with curvature, elevation, and X-Mode annotations.
 */
export function sampleCircuitTrack(circuit: CircuitDefinition, samples = 480): TrackPoint[] {
  const pts = circuit.controlPoints;
  const n = pts.length;
  const raw: Array<{ x: number; y: number; z: number; isStraightHint: boolean }> = [];

  for (let i = 0; i < samples; i++) {
    const u = (i / samples) * n;
    const seg = Math.floor(u) % n;
    const localT = u - Math.floor(u);

    const p0 = pts[(seg - 1 + n) % n];
    const p1 = pts[seg];
    const p2 = pts[(seg + 1) % n];
    const p3 = pts[(seg + 2) % n];

    raw.push({
      x: catmullRom(p0.x, p1.x, p2.x, p3.x, localT),
      y: catmullRom(p0.y, p1.y, p2.y, p3.y, localT),
      z: catmullRom(p0.z, p1.z, p2.z, p3.z, localT),
      isStraightHint: Boolean(p1.isStraight && p2.isStraight),
    });
  }

  // Re-sample by arc length so lapProgress maps linearly to physical distance
  const cumLen: number[] = [0];
  let totalLen = 0;
  for (let i = 1; i <= samples; i++) {
    const a = raw[i - 1];
    const b = raw[i % samples];
    totalLen += Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
    cumLen.push(totalLen);
  }

  const uniform: Array<{ x: number; y: number; z: number; isStraightHint: boolean }> = [];
  let cursor = 0;
  for (let i = 0; i < samples; i++) {
    const targetDist = (i / samples) * totalLen;
    while (cursor < samples - 1 && cumLen[cursor + 1] < targetDist) {
      cursor++;
    }
    const segLen = Math.max(1e-5, cumLen[cursor + 1] - cumLen[cursor]);
    const frac = (targetDist - cumLen[cursor]) / segLen;
    const a = raw[cursor];
    const b = raw[(cursor + 1) % samples];
    uniform.push({
      x: a.x + (b.x - a.x) * frac,
      y: a.y + (b.y - a.y) * frac,
      z: a.z + (b.z - a.z) * frac,
      isStraightHint: a.isStraightHint || b.isStraightHint,
    });
  }

  // Compute curvature and sector assignments
  return uniform.map((p, i) => {
    const prev = uniform[(i - 3 + samples) % samples];
    const next = uniform[(i + 3) % samples];
    const v1x = p.x - prev.x;
    const v1z = p.z - prev.z;
    const v2x = next.x - p.x;
    const v2z = next.z - p.z;
    const m1 = Math.hypot(v1x, v1z) || 1;
    const m2 = Math.hypot(v2x, v2z) || 1;
    const dot = Math.max(-1, Math.min(1, (v1x * v2x + v1z * v2z) / (m1 * m2)));
    const angle = Math.acos(dot);
    const curvature = Math.min(1, angle / 0.55);
    const isStraight = p.isStraightHint || curvature < 0.14;
    const frac = i / samples;
    const sector: 1 | 2 | 3 = frac < 0.333 ? 1 : frac < 0.666 ? 2 : 3;

    return {
      x: p.x,
      y: p.y,
      z: p.z,
      isStraight,
      curvature,
      sector,
    };
  });
}

const RAW_CIRCUITS: CircuitDefinition[] = [
  {
    id: 'mexico',
    name: 'Autódromo Hermanos Rodríguez',
    country: 'México',
    city: 'Ciudad de México',
    flag: '🇲🇽',
    laps: 36,
    lengthKm: 4.304,
    baseLapTimeSec: 78.8,
    pitLaneLossSec: 21.5,
    tyreStress: 0.96,
    straightRatio: 0.58,
    overtakingFactor: 0.78,
    baseTrackTemp: 39,
    rainChance: 0.25,
    controlPoints: REAL_CIRCUIT_GPS_POINTS.mexico,
  },
  {
    id: 'silverstone',
    name: 'Silverstone Grand Prix Circuit',
    country: 'Reino Unido',
    city: 'Northamptonshire',
    flag: '🇬🇧',
    laps: 32,
    lengthKm: 5.891,
    baseLapTimeSec: 88.4,
    pitLaneLossSec: 20.8,
    tyreStress: 1.38,
    straightRatio: 0.46,
    overtakingFactor: 0.68,
    baseTrackTemp: 28,
    rainChance: 0.62,
    controlPoints: REAL_CIRCUIT_GPS_POINTS.silverstone,
  },
  {
    id: 'monza',
    name: 'Autodromo Nazionale Monza',
    country: 'Italia',
    city: 'Monza',
    flag: '🇮🇹',
    laps: 34,
    lengthKm: 5.793,
    baseLapTimeSec: 81.2,
    pitLaneLossSec: 23.6,
    tyreStress: 0.88,
    straightRatio: 0.72,
    overtakingFactor: 0.92,
    baseTrackTemp: 37,
    rainChance: 0.22,
    controlPoints: REAL_CIRCUIT_GPS_POINTS.monza,
  },
  {
    id: 'spa',
    name: 'Circuit de Spa-Francorchamps',
    country: 'Bélgica',
    city: 'Stavelot',
    flag: '🇧🇪',
    laps: 28,
    lengthKm: 7.004,
    baseLapTimeSec: 104.5,
    pitLaneLossSec: 22.0,
    tyreStress: 1.24,
    straightRatio: 0.56,
    overtakingFactor: 0.82,
    baseTrackTemp: 25,
    rainChance: 0.74,
    controlPoints: REAL_CIRCUIT_GPS_POINTS.spa,
  },
  {
    id: 'interlagos',
    name: 'Autódromo José Carlos Pace',
    country: 'Brasil',
    city: 'São Paulo',
    flag: '🇧🇷',
    laps: 36,
    lengthKm: 4.309,
    baseLapTimeSec: 72.4,
    pitLaneLossSec: 20.2,
    tyreStress: 1.15,
    straightRatio: 0.5,
    overtakingFactor: 0.84,
    baseTrackTemp: 35,
    rainChance: 0.68,
    controlPoints: REAL_CIRCUIT_GPS_POINTS.interlagos,
  },
  {
    id: 'monaco',
    name: 'Circuit de Monaco',
    country: 'Mónaco',
    city: 'Monte Carlo',
    flag: '🇲🇨',
    laps: 38,
    lengthKm: 3.337,
    baseLapTimeSec: 73.6,
    pitLaneLossSec: 19.4,
    tyreStress: 0.72,
    straightRatio: 0.28,
    overtakingFactor: 0.22,
    baseTrackTemp: 34,
    rainChance: 0.3,
    controlPoints: REAL_CIRCUIT_GPS_POINTS.monaco,
    isStreetCircuit: true,
  },
  {
    id: 'singapore',
    name: 'Marina Bay Street Circuit',
    country: 'Singapur',
    city: 'Singapur',
    flag: '🇸🇬',
    laps: 32,
    lengthKm: 4.94,
    baseLapTimeSec: 94.6,
    pitLaneLossSec: 26.5,
    tyreStress: 1.08,
    straightRatio: 0.36,
    overtakingFactor: 0.4,
    baseTrackTemp: 36,
    rainChance: 0.45,
    controlPoints: REAL_CIRCUIT_GPS_POINTS.singapore,
    isStreetCircuit: true,
  },
];

export const CIRCUITS: CircuitDefinition[] = RAW_CIRCUITS.map((c) => ({
  ...c,
  sampledPoints: sampleCircuitTrack(c, 320),
}));

/** Baseline scale from control-point units to metres of the 3D world (locked for Singapore's GLB scenery). */
export const WORLD_TRACK_SCALE = 7.4;

/** Target ratio of world lap length to real circuit lengthKm (matches CAR_SCALE = 0.76). */
export const TARGET_CIRCUIT_WORLD_RATIO = 0.76;

const worldScaleCache = new WeakMap<CircuitDefinition, number>();
const worldLengthCache = new WeakMap<CircuitDefinition, number>();

function rawControlLoopLength(circuit: CircuitDefinition): number {
  const pts = circuit.controlPoints.length >= 16 ? circuit.controlPoints : (circuit.sampledPoints ?? []);
  let len = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    len += Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
  }
  return len;
}

/**
 * Per-circuit control-point -> world-metre scale so procedural circuits match CAR_SCALE (0.76)
 * instead of packing 20 cars into a 3× compressed loop. Singapore stays locked to 7.4 so its
 * fitted Marina Bay scenery GLB remains aligned to the millimetre.
 */
export function circuitWorldScale(circuit: CircuitDefinition): number {
  const cached = worldScaleCache.get(circuit);
  if (cached) return cached;
  let scale = WORLD_TRACK_SCALE;
  if (circuit.id !== 'singapore') {
    const rawLen = rawControlLoopLength(circuit);
    if (rawLen > 0) {
      scale = Math.min(
        15.5,
        Math.max(WORLD_TRACK_SCALE, (circuit.lengthKm * 1000 * TARGET_CIRCUIT_WORLD_RATIO) / rawLen)
      );
    }
  }
  worldScaleCache.set(circuit, scale);
  return scale;
}

/**
 * Lap length in metres of the 3D world, where cars are drawn at 0.76× scale.
 */
export function worldTrackLengthM(circuit: CircuitDefinition): number {
  const cached = worldLengthCache.get(circuit);
  if (cached) return cached;
  const len = rawControlLoopLength(circuit);
  const metres = len > 0 ? len * circuitWorldScale(circuit) : circuit.lengthKm * 1000;
  worldLengthCache.set(circuit, metres);
  return metres;
}

/** Distance between consecutive grid slots (staggered 2x2 grid: 16 m per row on each side). */
export const GRID_SLOT_M = 8;

/** Lap fraction behind the start line of grid slot `idx` (0 = pole). */
export function gridSlotProgress(circuit: CircuitDefinition, idx: number): number {
  return (idx * GRID_SLOT_M) / worldTrackLengthM(circuit);
}

export function getCircuitById(id: string): CircuitDefinition {
  return CIRCUITS.find((c) => c.id === id) ?? CIRCUITS[0];
}

export function getTrackPointAt(circuit: CircuitDefinition, lapProgress: number): TrackPoint {
  const pts = circuit.sampledPoints ?? sampleCircuitTrack(circuit, 320);
  const wrapped = ((lapProgress % 1) + 1) % 1;
  const idx = Math.floor(wrapped * pts.length) % pts.length;
  return pts[idx];
}

export function getInterpolatedTrackPose(
  circuit: CircuitDefinition,
  lapProgress: number
): { x: number; y: number; z: number; heading: number; point: TrackPoint } {
  const pts = circuit.sampledPoints ?? sampleCircuitTrack(circuit, 320);
  const n = pts.length;
  const wrapped = ((lapProgress % 1) + 1) % 1;
  const exact = wrapped * n;
  const i0 = Math.floor(exact) % n;
  const i1 = (i0 + 1) % n;
  const t = exact - Math.floor(exact);
  const p0 = pts[i0];
  const p1 = pts[i1];
  const x = p0.x + (p1.x - p0.x) * t;
  const y = p0.y + (p1.y - p0.y) * t;
  const z = p0.z + (p1.z - p0.z) * t;
  const heading = Math.atan2(p1.x - p0.x, p1.z - p0.z);
  return { x, y, z, heading, point: p0 };
}
