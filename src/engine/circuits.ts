import type { CircuitDefinition, TrackPoint } from './types';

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
 * Generates an evenly parameterized dense track loop (default 240 samples)
 * with curvature and X-Mode straight zone annotations.
 */
export function sampleCircuitTrack(circuit: CircuitDefinition, samples = 240): TrackPoint[] {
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
    const prev = uniform[(i - 2 + samples) % samples];
    const next = uniform[(i + 2) % samples];
    const v1x = p.x - prev.x;
    const v1z = p.z - prev.z;
    const v2x = next.x - p.x;
    const v2z = next.z - p.z;
    const m1 = Math.hypot(v1x, v1z) || 1;
    const m2 = Math.hypot(v2x, v2z) || 1;
    const dot = Math.max(-1, Math.min(1, (v1x * v2x + v1z * v2z) / (m1 * m2)));
    const angle = Math.acos(dot); // radians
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
    controlPoints: [
      { x: -38, y: 0, z: 22, isStraight: true },
      { x: 34, y: 0, z: 22, isStraight: true },
      { x: 44, y: 0.2, z: 18 },
      { x: 42, y: 0.4, z: 6 },
      { x: 30, y: 0.3, z: 2 },
      { x: 18, y: 0.2, z: -12, isStraight: true },
      { x: 4, y: 0.2, z: -28, isStraight: true },
      { x: -12, y: 0.5, z: -30 },
      { x: -24, y: 0.8, z: -18 },
      { x: -16, y: 0.6, z: -6 },
      { x: -30, y: 0.4, z: -2 },
      { x: -42, y: 0.2, z: 8 },
      { x: -44, y: 0, z: 18 },
    ],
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
    controlPoints: [
      { x: -32, y: 0, z: 26, isStraight: true },
      { x: 20, y: 0.2, z: 26, isStraight: true },
      { x: 38, y: 0.5, z: 18 },
      { x: 42, y: 0.8, z: 4 },
      { x: 26, y: 1.0, z: -4 },
      { x: 34, y: 0.9, z: -16 },
      { x: 18, y: 0.6, z: -30, isStraight: true },
      { x: -16, y: 0.4, z: -30, isStraight: true },
      { x: -34, y: 0.6, z: -22 },
      { x: -26, y: 0.8, z: -10 },
      { x: -42, y: 0.4, z: -2 },
      { x: -42, y: 0.2, z: 16 },
    ],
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
    controlPoints: [
      { x: -42, y: 0, z: 24, isStraight: true },
      { x: 36, y: 0, z: 24, isStraight: true },
      { x: 44, y: 0.1, z: 20 },
      { x: 38, y: 0.2, z: 10 },
      { x: 44, y: 0.3, z: -6, isStraight: true },
      { x: 38, y: 0.4, z: -24 },
      { x: 20, y: 0.3, z: -28 },
      { x: 4, y: 0.2, z: -18 },
      { x: -22, y: 0.1, z: -24, isStraight: true },
      { x: -40, y: 0.2, z: -18 },
      { x: -44, y: 0.1, z: 2, isStraight: true },
      { x: -46, y: 0, z: 16 },
    ],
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
    controlPoints: [
      { x: -34, y: 0.2, z: 28, isStraight: true },
      { x: 8, y: 0.0, z: 28, isStraight: true },
      { x: 22, y: 1.8, z: 18 },
      { x: 38, y: 3.4, z: 4, isStraight: true },
      { x: 44, y: 3.6, z: -16, isStraight: true },
      { x: 30, y: 2.8, z: -28 },
      { x: 10, y: 2.0, z: -22 },
      { x: -4, y: 1.2, z: -30 },
      { x: -24, y: 0.8, z: -20 },
      { x: -38, y: 0.5, z: -8, isStraight: true },
      { x: -44, y: 0.3, z: 14, isStraight: true },
      { x: -42, y: 0.2, z: 24 },
    ],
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
    controlPoints: [
      { x: -36, y: 1.2, z: 24, isStraight: true },
      { x: 26, y: 0.8, z: 24, isStraight: true },
      { x: 38, y: 0.2, z: 14 },
      { x: 28, y: 0.0, z: 2, isStraight: true },
      { x: 38, y: 0.4, z: -16 },
      { x: 22, y: 1.0, z: -26 },
      { x: 6, y: 0.6, z: -14 },
      { x: -10, y: 0.8, z: -24 },
      { x: -26, y: 1.4, z: -16 },
      { x: -18, y: 1.6, z: -2 },
      { x: -34, y: 1.8, z: 8 },
      { x: -42, y: 1.5, z: 18 },
    ],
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
    controlPoints: [
      { x: -30, y: 0, z: 24, isStraight: true },
      { x: 14, y: 0.3, z: 22 },
      { x: 28, y: 1.6, z: 14 },
      { x: 40, y: 2.2, z: 2 },
      { x: 32, y: 1.4, z: -10 },
      { x: 40, y: 0.8, z: -20 },
      { x: 24, y: 0.4, z: -26 },
      { x: 6, y: 0.2, z: -20, isStraight: true },
      { x: -18, y: 0.1, z: -22, isStraight: true },
      { x: -34, y: 0.0, z: -14 },
      { x: -28, y: 0.0, z: -2 },
      { x: -40, y: 0.0, z: 12 },
    ],
  },
];

export const CIRCUITS: CircuitDefinition[] = RAW_CIRCUITS.map((c) => ({
  ...c,
  sampledPoints: sampleCircuitTrack(c, 240),
}));

export function getCircuitById(id: string): CircuitDefinition {
  return CIRCUITS.find((c) => c.id === id) ?? CIRCUITS[0];
}

export function getTrackPointAt(circuit: CircuitDefinition, lapProgress: number): TrackPoint {
  const pts = circuit.sampledPoints ?? sampleCircuitTrack(circuit, 240);
  const wrapped = ((lapProgress % 1) + 1) % 1;
  const idx = Math.floor(wrapped * pts.length) % pts.length;
  return pts[idx];
}

export function getInterpolatedTrackPose(
  circuit: CircuitDefinition,
  lapProgress: number
): { x: number; y: number; z: number; heading: number; point: TrackPoint } {
  const pts = circuit.sampledPoints ?? sampleCircuitTrack(circuit, 240);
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
