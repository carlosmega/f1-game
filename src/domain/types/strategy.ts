import type { TyreCompound } from './primitives';

export interface MonteCarloLapScore {
  pitLap: number;
  compound: TyreCompound;
  expectedPosition: number;
  bestPosition: number;
  worstPosition: number;
  expectedTotalTime: number;
  deltaToBestSec: number;
  podiumProb: number;
  pointsProb: number;
}

export interface MonteCarloCompoundSummary {
  compound: TyreCompound;
  expectedPosition: number;
  expectedDeltaSec: number;
  viability: 'OPTIMAL' | 'VIABLE' | 'RISKY';
}

export interface MonteCarloResult {
  driverId: string;
  driverCode: string;
  rivalCode: string | null;
  iterations: number;
  computeTimeMs: number;
  currentLap: number;
  optimalPitLap: number;
  pitWindowStart: number;
  pitWindowEnd: number;
  recommendedCompound: TyreCompound;
  undercutProbability: number;
  overcutProbability: number;
  expectedFinishPosition: number;
  recommendation: string;
  lapScores: MonteCarloLapScore[];
  compoundComparison: MonteCarloCompoundSummary[];
}
