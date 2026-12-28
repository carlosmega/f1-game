import { Trophy } from 'lucide-react';
import type { DebriefAnalysis } from './debriefAnalysis';

/**
 * The player's mark as a strategist, on the finish banner: the wait while the race is repeated
 * with other calls, then the letter. Opens the full analysis.
 */
export function StrategistCard({
  code,
  analysis,
  onOpen,
}: {
  code: string;
  analysis: DebriefAnalysis | undefined;
  onOpen: () => void;
}) {
  const grade = analysis?.grade;
  // Loaded from a save, retired, or the replays failed: there is nothing honest to say.
  if (grade === null || analysis?.error) return null;
  if (!grade) {
    const p = analysis?.progress;
    const pct = p ? Math.round((p.done / p.total) * 100) : 0;
    return (
      <div className="sg-card is-waiting" role="status">
        <span className="sg-letter" aria-hidden="true">
          ?
        </span>
        <div className="sg-text">
          <strong>Calculando tu nota de estratega…</strong>
          <span>Repitiendo la carrera con el plan del ingeniero y otras opciones</span>
          <span className="sg-bar" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
            <i style={{ width: `${pct}%` }} />
          </span>
        </div>
      </div>
    );
  }
  return (
    <button type="button" className={`sg-card is-done grade-${grade.letter.toLowerCase()}`} onClick={onOpen}>
      <span className="sg-letter" aria-label={`Nota ${grade.letter}`}>
        {grade.letter}
      </span>
      <span className="sg-text">
        <strong>{grade.headline}</strong>
        {grade.bestCall && (
          <span>
            <b>Tu mejor decisión:</b> {grade.bestCall}
          </span>
        )}
        {analysis?.record && (
          <span className="sg-record">
            <Trophy size={13} aria-hidden="true" /> ¡Tu mejor nota en este circuito!
          </span>
        )}
        <small>
          Estrategia de {code} · {grade.score}/100 · Ver por qué
        </small>
      </span>
    </button>
  );
}
