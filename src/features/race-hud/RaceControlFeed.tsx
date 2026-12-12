import { CloudDrizzle, CloudRain, Radio, ShieldAlert, Sun } from 'lucide-react';
import type { RaceState } from '../../domain/types';

interface RaceControlFeedProps {
  raceState: RaceState;
  onTriggerSafetyCar: (type: 'SC' | 'VSC') => void;
}

export function RaceControlFeed({ raceState, onTriggerSafetyCar }: RaceControlFeedProps) {
  return (
    <div className="panel-card feed-panel">
      <div className="panel-header">
        <div>
          <h3>
            <Radio size={14} /> Radar Climático & Radio de Boxes
          </h3>
          <span className="panel-sub">Pronóstico por tramos y Dirección de Carrera</span>
        </div>
        <div className="sc-sim-actions">
          <button
            type="button"
            className="btn-mini-warn"
            onClick={() => onTriggerSafetyCar('VSC')}
            disabled={raceState.status !== 'RACING'}
            title="Simular evento de Virtual Safety Car para entrenar reacciones"
          >
            <ShieldAlert size={12} /> VSC
          </button>
          <button
            type="button"
            className="btn-mini-warn"
            onClick={() => onTriggerSafetyCar('SC')}
            disabled={raceState.status !== 'RACING'}
            title="Simular despliegue de Safety Car"
          >
            <ShieldAlert size={12} /> SC
          </button>
        </div>
      </div>

      {/* Weather Forecast Timeline */}
      <div className="forecast-strip">
        {raceState.forecast.map((slot, idx) => {
          const isCurrent =
            raceState.currentLap >= slot.fromLap && raceState.currentLap <= slot.toLap;
          const Icon =
            slot.condition === 'HEAVY_RAIN'
              ? CloudRain
              : slot.condition === 'LIGHT_RAIN'
                ? CloudDrizzle
                : Sun;
          return (
            <div key={idx} className={`forecast-slot ${isCurrent ? 'current' : ''}`}>
              <span className="fs-laps">
                V{slot.fromLap}–{slot.toLap}
              </span>
              <Icon
                size={16}
                className={
                  slot.condition === 'HEAVY_RAIN'
                    ? 'text-blue'
                    : slot.condition === 'LIGHT_RAIN'
                      ? 'text-cyan'
                      : 'text-amber'
                }
              />
              <strong>{slot.rainProbability}%</strong>
              <small>
                {slot.condition === 'HEAVY_RAIN'
                  ? 'Intensa'
                  : slot.condition === 'LIGHT_RAIN'
                    ? 'Ligera'
                    : 'Seco'}
              </small>
            </div>
          );
        })}
      </div>

      {/* Event & Radio Log */}
      <div className="event-log-list">
        {raceState.events.slice(0, 14).map((evt) => (
          <div key={evt.id} className={`event-item sev-${evt.severity}`}>
            <div className="evt-meta">
              <span className="evt-lap">V{evt.lap}</span>
              <span className="evt-type">{evt.type}</span>
              <strong className="evt-title">{evt.title}</strong>
            </div>
            <p className="evt-msg">{evt.message}</p>
          </div>
        ))}
      </div>
    </div>
  );
}
