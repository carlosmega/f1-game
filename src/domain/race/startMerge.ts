/**
 * Where the field gives up its grid columns after the start. Off the line nobody files onto the
 * racing line: the cars run down to the first corner in their columns, fanning out around
 * slower starters, and only funnel together as its braking zone arrives.
 */
export interface StartMergeWindow {
  /** Distance past the start line where the columns begin to close on the racing line (m). */
  fromM: number;
  /** Distance by which every car is on it. */
  toM: number;
}

/** Shortest run on which the field can sort itself out, however near the first corner is. */
const MIN_MERGE_M = 140;
/** Longest stretch the columns are held: past this the run to the corner is just a straight. */
const MAX_HOLD_M = 560;
/** The funnel ends this far before the corner begins, and takes this long. */
const BEFORE_CORNER_M = 60;
const FUNNEL_M = 240;
/** Curvature (1/m) of a bend that needs the brakes; kinks taken flat do not count. */
const CORNER_CURVATURE = 0.012;

export const DEFAULT_START_MERGE: StartMergeWindow = { fromM: 0, toM: MIN_MERGE_M };

export function startMergeWindow(
  samples: readonly { signedCurvature: number }[],
  lapLengthM: number
): StartMergeWindow {
  const n = samples.length;
  let cornerM = MAX_HOLD_M + BEFORE_CORNER_M;
  for (let i = 0; i < n; i++) {
    const d = (i / n) * lapLengthM;
    if (d >= cornerM) break;
    if (Math.abs(samples[i].signedCurvature) > CORNER_CURVATURE) {
      cornerM = d;
      break;
    }
  }
  const toM = Math.max(MIN_MERGE_M, cornerM - BEFORE_CORNER_M);
  return { fromM: Math.max(0, toM - FUNNEL_M), toM };
}

/** 0 in the grid column, 1 on the racing line, eased in between. */
export function startMergeEase(w: StartMergeWindow, distM: number): number {
  const u = Math.min(1, Math.max(0, (distM - w.fromM) / (w.toM - w.fromM)));
  return u * u * (3 - 2 * u);
}
