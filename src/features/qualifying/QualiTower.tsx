import { Fragment } from 'react';
import { COMPOUND_SPECS } from '../../domain/physics/physics';
import { currentSegment, cutSize, formatLap } from '../../domain/quali/qualifying';
import type { CarState, RaceState } from '../../domain/types';
import { sectorColor } from './sectorColor';

function Status({ state, car }: { state: RaceState; car: CarState }) {
  const q = car.quali!;
  if (car.dnf) return <em className="dnf-tag">OUT</em>;
  if (q.knockedOut) return <small className="qt-status">{q.knockedOut}</small>;
  if (q.phase === 'FLY') {
    return (
      <span className="qt-sectors" title="Vuelta rápida en marcha">
        {[0, 1, 2].map((i) => (
          <i key={i} className={sectorColor(state, car, i) ?? 'idle'} />
        ))}
      </span>
    );
  }
  const label = { GARAGE: 'BOX', OUT: 'Sale', COOL: 'Enfría', IN: 'Vuelve' }[q.phase];
  return <small className={`qt-status ${q.phase === 'OUT' ? 'on' : ''}`}>{label}</small>;
}

interface Props {
  raceState: RaceState;
  selectedDriverId: string;
  onSelectDriver: (driverId: string) => void;
}

export function QualiTower({ raceState, selectedDriverId, onSelectDriver }: Props) {
  const quali = raceState.quali!;
  const segment = currentSegment(quali);
  const cut = quali.phase === 'BREAK' ? 0 : cutSize(raceState);
  const leader = raceState.cars[0]?.quali!.best[segment];

  return (
    <aside className="timing-tower quali-tower" aria-label="Tiempos de la clasificación">
      <div className="tower-list">
        {raceState.cars.map((car, i) => {
          const q = car.quali!;
          const shown = q.knockedOut ?? segment;
          const best = q.best[shown];
          const spec = q.bestOn ? COMPOUND_SPECS[q.bestOn] : null;
          return (
            <Fragment key={car.driverId}>
              {cut > 0 && i === cut && (
                <div className="qt-cut">
                  <span>Eliminados</span>
                </div>
              )}
              <button
                type="button"
                className={`tower-row ${car.isPlayer ? 'is-player' : ''} ${
                  car.driverId === selectedDriverId ? 'is-selected' : ''
                } ${car.dnf || q.knockedOut ? 'is-dnf' : ''}`}
                onClick={() => onSelectDriver(car.driverId)}
              >
                <span className="pos-col">{i + 1}</span>
                <span className="driver-col">
                  <i className="team-stripe" style={{ backgroundColor: car.teamColor }} />
                  <strong>{car.code}</strong>
                  {spec && !q.knockedOut && (
                    <i className="qt-dot" style={{ backgroundColor: spec.color }} title={spec.label} />
                  )}
                </span>
                <span className="gap-col">
                  {best === undefined
                    ? '—'
                    : i === 0 || leader === undefined || q.knockedOut
                      ? formatLap(best)
                      : `+${(best - leader).toFixed(3)}`}
                </span>
                <span className="qt-state">
                  <Status state={raceState} car={car} />
                </span>
              </button>
            </Fragment>
          );
        })}
      </div>
    </aside>
  );
}
