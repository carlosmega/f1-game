import { useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, Lightbulb, RotateCcw, TriangleAlert, X } from 'lucide-react';
import { getCircuitById } from '../../domain/circuits/circuits';
import {
  checkpointBefore,
  divergenceLap,
  findStopDuels,
  isClear,
  planDebrief,
  stopsOf,
  type DebriefPlan,
  type PlannedStop,
} from '../../domain/strategy/debrief';
import { wallStyleOf } from '../../domain/strategy/rivalWall';
import { COMPOUND_SPECS } from '../../domain/physics/physics';
import type { CarState, RaceState } from '../../domain/types';
import { runDebrief, type DebriefProgress } from '../../sim/debriefRunner';
import type { SimWorkerClient } from '../../sim/simClient';
import { StintChart } from './StintChart';

interface DebriefModalProps {
  race: RaceState;
  simClient: SimWorkerClient;
  onReplayFrom: (checkpoint: RaceState, driverId: string) => void;
  onClose: () => void;
}

/** Laps the player gets before the changed stop when replaying. */
const REPLAY_LEAD_LAPS = 1;

const stopsText = (stops: readonly PlannedStop[]) =>
  stops.length === 0
    ? 'sin paradas'
    : stops.map((s) => `V${s.lap} ${COMPOUND_SPECS[s.compound].shortLabel}`).join(' · ');

const places = (n: number) => {
  const text = Math.abs(n).toFixed(1).replace('.', ',').replace(',0', '');
  return `${text} ${text === '1' ? 'puesto' : 'puestos'}`;
};

const median = (values: readonly number[]) =>
  [...values].sort((a, b) => a - b)[Math.floor((values.length - 1) / 2)];

function Verdict({
  car,
  plan,
  progress,
  error,
}: {
  car: CarState;
  plan: DebriefPlan | null | undefined;
  progress: DebriefProgress | undefined;
  error: string | null;
}) {
  if (car.disqualified) {
    return (
      <div className="db-verdict is-bad">
        <TriangleAlert size={20} />
        <div>
          <strong>{car.code} quedó fuera de la clasificación</strong>
          <p>Terminó la carrera sin usar dos compuestos de seco distintos. Una sola parada lo evitaba.</p>
        </div>
      </div>
    );
  }
  if (error || plan === null) {
    return (
      <div className="db-verdict">
        <Lightbulb size={20} />
        <div>
          <strong>No hay alternativas para repetir</strong>
          <p>
            {error
              ? `La simulación falló: ${error}`
              : car.dnf
                ? `${car.code} abandonó. Mira el otro coche.`
                : 'Hace falta haber corrido la carrera completa en esta sesión, sin cargarla de un guardado.'}
          </p>
        </div>
      </div>
    );
  }
  if (!plan || !progress || progress.done < progress.total) {
    const pct = progress ? (progress.done / progress.total) * 100 : 0;
    return (
      <div className="db-verdict" role="status">
        <Lightbulb size={20} />
        <div>
          <strong>Repitiendo la carrera con otras decisiones…</strong>
          <p>{progress ? `${progress.done} de ${progress.total} carreras simuladas` : 'Preparando'}</p>
          <span className="db-progress">
            <i style={{ width: `${pct}%` }} />
          </span>
        </div>
      </div>
    );
  }

  const best = plan.scenarios
    .map((s) => ({ scenario: s, result: progress.results[s.id] }))
    .filter((r) => r.result && isClear(r.result) === 'BETTER')
    .sort((a, b) => b.result.gain - a.result.gain)[0];
  const usual = median(progress.base);
  const luck =
    usual - car.position >= 2
      ? ` Además, con tu misma estrategia lo normal era P${usual}: hiciste una gran carrera.`
      : car.position - usual >= 2
        ? ` Con tu misma estrategia lo normal era P${usual}: esta vez la pista no acompañó.`
        : '';
  return best ? (
    <div className="db-verdict is-warn">
      <Lightbulb size={20} />
      <div>
        <strong>
          {best.scenario.label} te daba unos {places(best.result.gain)} más
        </strong>
        <p>
          Terminaste P{car.position}. Con ese cambio lo normal era P{best.result.position}.{luck}
        </p>
      </div>
    </div>
  ) : (
    <div className="db-verdict is-good">
      <CheckCircle2 size={20} />
      <div>
        <strong>Tu estrategia fue de las mejores</strong>
        <p>Ninguna de las alternativas probadas mejora tu resultado con claridad.{luck}</p>
      </div>
    </div>
  );
}

export function DebriefModal({ race, simClient, onReplayFrom, onClose }: DebriefModalProps) {
  // The cool-down lap keeps sending snapshots: analyse the race as it was when opened.
  const [final] = useState(race);
  const players = final.cars.filter((c) => c.isPlayer);
  const [driverId, setDriverId] = useState(
    () => (players.find((c) => c.driverId === final.selectedDriverId && !c.dnf) ?? players.find((c) => !c.dnf) ?? players[0]).driverId
  );
  const [checkpoints, setCheckpoints] = useState<RaceState[] | null>(null);
  const [progress, setProgress] = useState<Record<string, DebriefProgress>>({});
  const [error, setError] = useState<string | null>(null);
  const finished = useRef(new Set<string>());

  useEffect(() => {
    let live = true;
    void simClient.getCheckpoints().then((list) => {
      if (live) setCheckpoints(list);
    });
    return () => {
      live = false;
    };
  }, [simClient]);

  const car = players.find((c) => c.driverId === driverId)!;
  const plan = useMemo(
    () => (checkpoints ? planDebrief(final, checkpoints, driverId) : undefined),
    [checkpoints, final, driverId]
  );
  const duels = useMemo(() => findStopDuels(final, car, 3), [final, car]);

  useEffect(() => {
    if (!plan || finished.current.has(plan.driverId)) return;
    return runDebrief(
      plan,
      final,
      (p) => {
        if (p.done === p.total) finished.current.add(plan.driverId);
        setProgress((prev) => ({ ...prev, [plan.driverId]: p }));
      },
      setError
    );
  }, [plan, final]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const mine = progress[driverId];
  const chartCars = [
    car,
    ...duels.map((d) => final.cars.find((c) => c.code === d.rivalCode)!),
    final.cars[0],
  ].filter((c, i, all) => c && all.indexOf(c) === i);
  const circuit = getCircuitById(final.circuitId);
  const maxGain = Math.max(3, ...Object.values(mine?.results ?? {}).map((r) => Math.abs(r.gain)));

  return (
    <div className="modal-backdrop">
      <div className="debrief-modal" role="dialog" aria-modal="true" aria-label="Análisis de la carrera">
        <div className="modal-head">
          <div>
            <span className="kicker-tag">
              {circuit.flag} {circuit.name}
            </span>
            <h2>Análisis de la carrera</h2>
          </div>
          <button type="button" className="btn-icon-close" onClick={onClose} aria-label="Cerrar" autoFocus>
            <X size={18} />
          </button>
        </div>

        <div className="db-body">
          <div className="db-tabs" role="group" aria-label="Coche analizado">
            {players.map((c) => (
              <button
                key={c.driverId}
                type="button"
                aria-pressed={c.driverId === driverId}
                className={c.driverId === driverId ? 'active' : ''}
                onClick={() => {
                  setError(null);
                  setDriverId(c.driverId);
                }}
              >
                <b>{c.code}</b> {c.dnf ? 'DNF' : c.disqualified ? 'DSQ' : `P${c.position}`}
                <small>{stopsText(stopsOf(c))}</small>
              </button>
            ))}
          </div>

          <Verdict car={car} plan={plan} progress={mine} error={error} />

          {plan && (
            <section>
              <h3>¿Y si…?</h3>
              <ul className="db-scenarios">
                {plan.scenarios.map((s) => {
                  const r = mine?.results[s.id];
                  const verdict = r && mine.done === mine.total ? isClear(r) : null;
                  const lap = divergenceLap(plan.actual, s.stops);
                  const from =
                    checkpoints &&
                    (checkpointBefore(checkpoints, driverId, lap - REPLAY_LEAD_LAPS) ??
                      checkpointBefore(checkpoints, driverId, lap));
                  return (
                    <li key={s.id}>
                      <div className="db-sc-text">
                        <strong>{s.label}</strong>
                        <small>
                          {stopsText(s.stops)}
                          {r && ` · mejor en ${r.better} de ${r.runs}, peor en ${r.worse}`}
                        </small>
                      </div>
                      <div className="db-sc-result">
                        <span className="db-gain-bar" aria-hidden="true">
                          {r && (
                            <i
                              className={r.gain >= 0 ? 'up' : 'down'}
                              style={{ width: `${(Math.abs(r.gain) / maxGain) * 50}%` }}
                            />
                          )}
                        </span>
                        <span className="db-sc-num">
                          {r ? (
                            <>
                              <b>P{r.position}</b>
                              <small>
                                {r.gain === 0
                                  ? 'igual'
                                  : `${r.gain > 0 ? '+' : '−'}${places(r.gain)}`}
                                {verdict === 'BETTER' ? ' ▲' : verdict === 'WORSE' ? ' ▼' : ''}
                              </small>
                            </>
                          ) : (
                            <small>…</small>
                          )}
                        </span>
                      </div>
                      {from && (
                        <button type="button" className="btn-secondary" onClick={() => onReplayFrom(from, driverId)}>
                          <RotateCcw size={13} /> Jugar desde V{from.currentLap}
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
              <p className="db-note">
                P es la posición más habitual al repetir la carrera varias veces, con los mismos
                Safety Car y abandonos, y los rivales reaccionando. ▲ y ▼ marcan diferencias claras;
                el resto puede ser azar. Las carreras que juegues desde aquí no suman puntos.
              </p>
            </section>
          )}

          <section>
            <h3>Gomas usadas</h3>
            <StintChart race={final} cars={chartCars} />
          </section>

          {duels.length > 0 && (
            <section>
              <h3>Duelos en boxes</h3>
              <ul className="db-duels">
                {duels.map((d) => {
                  const rival = final.cars.find((c) => c.code === d.rivalCode)!;
                  return (
                    <li key={d.rivalCode}>
                      <i style={{ backgroundColor: d.rivalColor }} aria-hidden="true" />
                      <div>
                        <strong>
                          {d.swap === 'WON'
                            ? `Ganaste la posición a ${d.rivalCode}`
                            : d.swap === 'LOST'
                              ? `${d.rivalCode} te ganó la posición`
                              : `${d.gainSec >= 0 ? 'Ganaste tiempo' : 'Perdiste tiempo'} con ${d.rivalCode}`}
                        </strong>
                        <small>
                          Paraste en la V{d.myLap}; {d.rivalCode}, en la V{d.rivalLap}.{' '}
                          {d.gainSec >= 0 ? 'Ganaste' : 'Perdiste'}{' '}
                          {Math.abs(d.gainSec).toFixed(1).replace('.', ',')} s. Su muro:{' '}
                          {wallStyleOf(rival.teamId).label.toLowerCase()}.
                        </small>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
