export interface TrackPoint {
  x: number;
  y: number;
  z: number;
  /** True on high-speed straights where X-Mode active aero is optimal */
  isStraight: boolean;
  /** Corner severity 0 (straight) to 1 (hairpin) */
  curvature: number;
  /** Sector index: 1, 2, or 3 */
  sector: 1 | 2 | 3;
}

export interface CircuitDefinition {
  id: string;
  name: string;
  country: string;
  city: string;
  flag: string;
  laps: number;
  lengthKm: number;
  baseLapTimeSec: number;
  pitLaneLossSec: number;
  /** Multiplier for mechanical/thermal tyre wear (0.7 low .. 1.45 high) */
  tyreStress: number;
  /** Fraction of lap spent in X-Mode straights (0.25 .. 0.72) */
  straightRatio: number;
  /** Overtaking ease 0.2 (Monaco) to 0.95 (Monza) */
  overtakingFactor: number;
  /** Base dry track temp in °C */
  baseTrackTemp: number;
  /** Probability of dynamic rain during the GP (0..1) */
  rainChance: number;
  /** Street circuit: walls right at the edge, narrower track, less forgiving. */
  isStreetCircuit?: boolean;
  /** Normalized 2D/3D track control points */
  controlPoints: Array<{ x: number; y: number; z: number; isStraight?: boolean }>;
  /** Pre-sampled dense loop points */
  sampledPoints?: TrackPoint[];
}
