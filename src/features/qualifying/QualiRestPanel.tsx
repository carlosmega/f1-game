import { FastForward, Flag, Play } from 'lucide-react';
import { useState } from 'react';
import { COMPOUND_SPECS } from '../../domain/physics/physics';
import { suggestedStart, wetStart } from '../../domain/quali/grid';
import { currentSegment, cutSize, formatLap, type QualiOrder } from '../../domain/quali/qualifying';
import { isNewSet, TYRE_ALLOCATION } from '../../domain/quali/tyreSets';
import type { RaceState } from '../../domain/types';

interface Props {
  raceState: RaceState;
  onOrder: (order: QualiOrder) => void;
  onSimulate: (scope: 'SEGMENT' | 'ALL') => void;
  onFormGrid: (startSets: Record<string, number>) => void;
}

/** Panel shown while nobody is on track: before each segment and once the grid is known. */
export function QualiRestPanel({ raceState, onOrder, onSimulate, onFormGrid }: Props) {
  const quali = raceState.quali!;
  if (quali.phase === 'DONE') return <GridPanel raceState={raceState} onFormGrid={onFormGrid} />;
  const segment = currentSegment(quali);
  const mine = raceState.cars.filter((c) => c.isPlayer);

  if (quali.phase === 'BREAK') {
    const next = quali.segments[quali.index + 1];
    const alive = mine.filter((c) => !c.quali!.knockedOut);
    const gone = raceState.cars.filter((c) => c.quali!.knockedOut === segment);
    return (
      <div className="quali-panel">
        <span className="ov-kicker">Fin de la {segment}</span>
        <h2>
          {alive.length === mine.length
            ? `Tus autos pasan a la ${next}`
            : alive.length > 0
              ? `Solo ${alive[0].code} pasa a la ${next}`
              : `Tus autos se quedan en la ${segment}`}
        </h2>
        <ul className="qp-mine">
          {mine.map((c) => (
            <li key={c.driverId}>
              <b>P{c.position}</b> {c.code}
              <span>{c.quali!.best[segment] === undefined ? 'sin tiempo' : formatLap(c.quali!.best[segment]!)}</span>
            </li>
          ))}
        </ul>
        <p>Eliminados: {gone.map((c) => c.code).join(', ')}</p>
        <div className="ov-actions">
          {alive.length > 0 && (
            <button type="button" className="btn-start-gp" onClick={() => onOrder({ kind: 'OPEN' })}>
              <Play size={14} /> Empezar la {next}
            </button>
          )}
          <button
            type="button"
            className={alive.length > 0 ? 'btn-secondary' : 'btn-start-gp'}
            onClick={() => onSimulate('ALL')}
          >
            <FastForward size={14} /> Simular hasta la parrilla
          </button>
        </div>
      </div>
    );
  }

  const cut = cutSize(raceState);
  const racks = TYRE_ALLOCATION[raceState.raceFormat ?? 'GP'];
  return (
    <div className="quali-panel">
      <span className="ov-kicker">Clasificación</span>
      <h2>{segment === 'SQ' ? 'Una sola tanda decide la parrilla' : `${segment}: pasan los ${cut} primeros`}</h2>
      <ul className="qp-rules">
        <li>
          Cada auto tiene {racks.SOFT} juegos blandos, {racks.MEDIUM} medios y {racks.HARD}{' '}
          {racks.HARD === 1 ? 'duro' : 'duros'} para hoy y para la carrera.
        </li>
        <li>La pista gana agarre con cada vuelta, pero al final sale todo el mundo y hay tráfico.</li>
        <li>Tu vuelta debe empezar antes de que el reloj llegue a cero.</li>
      </ul>
      <div className="ov-actions">
        <button type="button" className="btn-start-gp" onClick={() => onOrder({ kind: 'OPEN' })}>
          <Play size={14} /> Abrir la pista
        </button>
        <button type="button" className="btn-secondary" onClick={() => onSimulate('ALL')}>
          <FastForward size={14} /> Simular hasta la parrilla
        </button>
      </div>
    </div>
  );
}

function GridPanel({ raceState, onFormGrid }: Pick<Props, 'raceState' | 'onFormGrid'>) {
  const quali = raceState.quali!;
  const mine = raceState.cars.filter((c) => c.isPlayer);
  const wet = wetStart(raceState);
  const [sets, setSets] = useState<Record<string, number>>(() =>
    Object.fromEntries(mine.flatMap((c) => {
      const set = suggestedStart(raceState, c);
      return set ? [[c.driverId, set.id]] : [];
    }))
  );
  const pole = raceState.cars[0];
  const poleSec = pole.quali!.best[quali.segments[quali.segments.length - 1]];

  return (
    <div className="quali-panel quali-grid-panel">
      <span className="ov-kicker">Parrilla de salida</span>
      <h2>
        Pole de {pole.code}
        {poleSec !== undefined && ` · ${formatLap(poleSec)}`}
      </h2>
      <ol className="qp-grid">
        {raceState.cars.map((c) => (
          <li key={c.driverId} className={c.isPlayer ? 'mine' : ''} style={{ borderLeftColor: c.teamColor }}>
            <b>{c.position}</b> {c.code}
          </li>
        ))}
      </ol>
      {wet ? (
        <p>La carrera empieza con lluvia: todos salen con {COMPOUND_SPECS[wet].label.toLowerCase()}.</p>
      ) : (
        <div className="qp-start">
          <span>¿Con qué gomas sales?</span>
          {mine.map((c) => (
            <div key={c.driverId} className="qp-start-row">
              <strong>
                P{c.position} {c.code}
              </strong>
              <div className="qc-sets">
                {c.tyreSets!.map((set) => {
                  const spec = COMPOUND_SPECS[set.compound];
                  const active = sets[c.driverId] === set.id;
                  return (
                    <button
                      key={set.id}
                      type="button"
                      className={active ? 'active' : ''}
                      style={active ? { borderColor: spec.color } : undefined}
                      onClick={() => setSets((prev) => ({ ...prev, [c.driverId]: set.id }))}
                      title={spec.label}
                    >
                      <b style={{ borderColor: spec.color, color: spec.color }}>{spec.shortLabel}</b>
                      <small>{isNewSet(set) ? 'nueva' : `${Math.round(set.wear)}%`}</small>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}
      <div className="ov-actions">
        <button type="button" className="btn-start-gp" onClick={() => onFormGrid(sets)}>
          <Flag size={14} /> Ir a la parrilla
        </button>
      </div>
    </div>
  );
}
