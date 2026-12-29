import { CheckCircle2, CircleSlash, Flame, Target, X, XCircle } from 'lucide-react';
import {
  objectiveProgress,
  STREAK_FROM,
  type ObjectiveEvent,
  type RaceObjective,
} from '../../domain/race/objectives';
import type { RaceState } from '../../domain/types';

const dec = (v: number, digits = 1) => v.toFixed(digits).replace('.', ',');
const money = (m: number) => `+$${dec(m)}M`;
const lapTime = (s: number) => `${Math.floor(s / 60)}:${dec(s % 60, 3).padStart(6, '0')}`;

function goalText(o: RaceObjective): { title: string; hint: string } {
  switch (o.kind) {
    case 'CATCH':
      return { title: `Alcanza a ${o.rivalCode}`, hint: 'Ponte a menos de 1 s' };
    case 'PASS':
      return { title: `Adelanta a ${o.rivalCode}`, hint: 'Ataca y usa el Override' };
    case 'HOLD':
      return { title: `Mantén detrás a ${o.rivalCode}`, hint: 'No dejes que te pase' };
    case 'FINISH':
      return { title: `Termina delante de ${o.rivalCode}`, hint: 'Aguanta hasta la bandera' };
    case 'TYRES':
      return { title: `Llega con ${o.goal} % de goma`, hint: 'Baja el ritmo' };
    case 'FASTEST':
      return { title: 'Haz la vuelta rápida', hint: `Baja de ${lapTime(o.goal!)}` };
  }
}

function outcomeText({ type, objective: o }: ObjectiveEvent): string {
  const done = type === 'DONE';
  switch (o.kind) {
    case 'CATCH':
      return done ? `${o.code} alcanzó a ${o.rivalCode}` : `${o.rivalCode} sigue lejos de ${o.code}`;
    case 'PASS':
      return done ? `${o.code} adelantó a ${o.rivalCode}` : `${o.rivalCode} sigue por delante de ${o.code}`;
    case 'HOLD':
    case 'FINISH':
      return done ? `${o.code} aguantó a ${o.rivalCode}` : `${o.rivalCode} pasó a ${o.code}`;
    case 'TYRES':
      return done ? `${o.code} cuidó las gomas` : `${o.code} gastó más goma de la cuenta`;
    case 'FASTEST':
      return done ? `${o.code} marcó la mejor vuelta` : `${o.code} no bajó el tiempo`;
  }
}

function News({ event }: { event: ObjectiveEvent }) {
  const Icon = event.type === 'DONE' ? CheckCircle2 : event.type === 'FAILED' ? XCircle : CircleSlash;
  return (
    <div className={`objective-strip is-${event.type.toLowerCase()}`} role="status" aria-live="polite">
      <Icon size={18} className="obj-icon" />
      <div className="obj-text">
        <strong>
          {event.type === 'DONE' ? '¡Objetivo cumplido!' : event.type === 'FAILED' ? 'Objetivo fallado' : 'Objetivo anulado'}
        </strong>
        <span>{event.type === 'VOID' ? 'Cambió la situación. No cuenta.' : outcomeText(event)}</span>
      </div>
      {event.type === 'DONE' && event.streak >= 2 && (
        <span className={`obj-streak${event.streak >= STREAK_FROM ? ' is-hot' : ''}`}>
          <Flame size={13} aria-hidden="true" /> {event.streak} seguidos
        </span>
      )}
      {event.earnedM > 0 && <b className="obj-value">{money(event.earnedM)}</b>}
    </div>
  );
}

/** The engineer's current goal: what to do, how it is going, and how long is left. */
export function ObjectiveStrip({
  raceState,
  objective,
  news,
  onSelectDriver,
  onHide,
}: {
  raceState: RaceState;
  objective: RaceObjective | null;
  news: ObjectiveEvent | null;
  onSelectDriver: (driverId: string) => void;
  onHide: () => void;
}) {
  if (news) return <News key={news.objective.id} event={news} />;
  if (!objective) return null;
  const { title, hint } = goalText(objective);
  const { ratio, value, lapsLeft, atRisk } = objectiveProgress(raceState, objective);
  const reading =
    objective.kind === 'TYRES'
      ? `${Math.max(0, Math.round(value))} %`
      : objective.kind === 'FASTEST'
        ? null
        : `${dec(value)}\u00a0s`;
  return (
    <div key={objective.id} className={`objective-strip is-active${atRisk ? ' is-risk' : ''}`}>
      <Target size={18} className="obj-icon" />
      <button
        type="button"
        className="obj-text"
        onClick={() => onSelectDriver(objective.driverId)}
        title={`Ver a ${objective.code}`}
      >
        <strong>
          <i>{objective.code}</i> {title}
        </strong>
        <span>
          {hint} · {lapsLeft <= 1 ? 'última vuelta' : `${lapsLeft} vueltas`}
          {objective.rewardM > 0 && ` · ${money(objective.rewardM)}`}
        </span>
      </button>
      {reading && <b className="obj-value">{reading}</b>}
      <button type="button" className="ec-icon-btn" onClick={onHide} title="Ocultar objetivos" aria-label="Ocultar objetivos">
        <X size={14} />
      </button>
      <span
        className="obj-bar"
        role="progressbar"
        aria-label="Avance del objetivo"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(ratio * 100)}
      >
        <i style={{ width: `${ratio * 100}%` }} />
      </span>
    </div>
  );
}
