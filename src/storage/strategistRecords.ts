import type { GradeLetter, StrategistGrade } from '../domain/strategy/strategistGrade';

/** Best mark as a strategist at each circuit, kept on this device across seasons. */
const KEY = 'apex26:strategist-records';

type Records = Record<string, { letter: GradeLetter; score: number }>;

function read(): Records {
  try {
    const raw: unknown = JSON.parse(window.localStorage.getItem(KEY) ?? '{}');
    return raw && typeof raw === 'object' ? (raw as Records) : {};
  } catch {
    return {};
  }
}

export function bestGrade(circuitId: string): { letter: GradeLetter; score: number } | null {
  const best = read()[circuitId];
  return best && typeof best.score === 'number' ? best : null;
}

/** Stores the mark if it is the best at this circuit; true when it beats an earlier one. */
export function recordGrade(circuitId: string, grade: StrategistGrade): boolean {
  const before = bestGrade(circuitId);
  if (before && before.score >= grade.score) return false;
  try {
    const { letter, score } = grade;
    window.localStorage.setItem(KEY, JSON.stringify({ ...read(), [circuitId]: { letter, score } }));
  } catch {
    // Private browsing or a full disk: the mark is still shown, just not remembered.
  }
  return before !== null;
}
