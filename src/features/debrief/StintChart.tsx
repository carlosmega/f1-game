import { COMPOUND_SPECS } from '../../domain/physics/physics';
import type { CarState, RaceState } from '../../domain/types';

/** Tyre sets of a few cars along the race, with the neutralizations behind them. */
export function StintChart({ race, cars }: { race: RaceState; cars: CarState[] }) {
  const total = race.totalLaps;
  const pct = (lap: number) => `${(Math.min(total, Math.max(0, lap)) / total) * 100}%`;
  const flags = race.chronicle?.flags ?? [];
  const ticks = [1, ...[0.25, 0.5, 0.75].map((s) => Math.round(total * s)), total];

  return (
    <div className="stint-chart">
      {cars.map((car) => {
        const stints = car.stints ?? [];
        return (
          <div key={car.driverId} className="stint-row">
            <span className="stint-name">
              <i style={{ backgroundColor: car.teamColor }} aria-hidden="true" />
              <b>{car.code}</b>
              <small>{car.dnf ? 'DNF' : car.disqualified ? 'DSQ' : `P${car.position}`}</small>
            </span>
            <div
              className="stint-track"
              role="img"
              aria-label={`${car.code}: ${stints
                .map((s) => `${COMPOUND_SPECS[s.compound].label} desde la vuelta ${s.fromLap}`)
                .join(', ')}`}
            >
              {flags.map((f, i) => (
                <span
                  key={i}
                  className="stint-flag"
                  style={{ left: pct(f.lap - 1), width: pct(f.laps) }}
                />
              ))}
              {stints.map((s, i) => {
                const from = s.fromLap - 1;
                const to = stints[i + 1] ? stints[i + 1].fromLap - 1 : car.dnf ? car.lap : total;
                const spec = COMPOUND_SPECS[s.compound];
                const laps = Math.max(0, to - from);
                return (
                  <span
                    key={i}
                    className="stint-seg"
                    title={`${spec.label}: vueltas ${s.fromLap}–${to} (${laps})`}
                    style={{ left: pct(from), width: `calc(${pct(laps)} - 2px)`, backgroundColor: spec.color }}
                  >
                    {laps / total >= 0.06 ? spec.shortLabel : ''}
                    {laps / total >= 0.18 ? <small>{laps} v</small> : null}
                  </span>
                );
              })}
            </div>
          </div>
        );
      })}
      <div className="stint-row stint-axis" aria-hidden="true">
        <span />
        <div className="stint-ticks">
          {ticks.map((lap, i) => (
            <span key={i} style={{ left: pct(i === 0 ? 0 : lap) }}>
              V{lap}
            </span>
          ))}
        </div>
      </div>
      <p className="stint-legend">
        <b>S</b> blando · <b>M</b> medio · <b>H</b> duro · <b>I</b> intermedio · <b>W</b> lluvia
        {flags.length > 0 && (
          <span>
            {' '}
            · <i className="stint-flag-key" aria-hidden="true" />{' '}
            {flags.map((f) => `${f.type} V${f.lap}`).join(', ')}
          </span>
        )}
      </p>
    </div>
  );
}
