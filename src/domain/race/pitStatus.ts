export type PitBroadcastStage =
  | 'NONE'
  | 'SCHEDULED'
  | 'APPROACH'
  | 'ENTRY'
  | 'BOX_STOP'
  | 'EXIT';

export interface PitStageInfo {
  stage: PitBroadcastStage;
  progressPct: number;
}

/**
 * Pure F1 TV broadcast pit-stop phase classifier.
 * Breaks the pit stop into clear, human-readable stages instead of a bare timer.
 */
export function resolvePitStage(params: {
  inPitLane: boolean;
  pitRequested: boolean;
  lapProgress: number;
  pitTimer: number;
  initialPitTimer: number;
}): PitStageInfo {
  const { inPitLane, pitRequested, lapProgress, pitTimer, initialPitTimer } = params;
  if (inPitLane) {
    const denom = Math.max(pitTimer, initialPitTimer, 1);
    const u = Math.max(0, Math.min(1, 1 - pitTimer / denom));
    const progressPct = Math.round(u * 100);
    if (u < 0.28) return { stage: 'ENTRY', progressPct };
    if (u < 0.68) return { stage: 'BOX_STOP', progressPct };
    return { stage: 'EXIT', progressPct };
  }
  if (pitRequested) {
    if (lapProgress >= 0.84) {
      const approachPct = Math.round(Math.max(0, Math.min(1, (lapProgress - 0.84) / 0.1)) * 100);
      return { stage: 'APPROACH', progressPct: approachPct };
    }
    return { stage: 'SCHEDULED', progressPct: Math.round(lapProgress * 100) };
  }
  return { stage: 'NONE', progressPct: 0 };
}
