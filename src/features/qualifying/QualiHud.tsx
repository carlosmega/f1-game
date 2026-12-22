import { CloudRain, FastForward } from 'lucide-react';
import {
  atRest,
  currentSegment,
  formatClock,
  rainThreat,
  trackEvolution,
  type QualiOrder,
} from '../../domain/quali/qualifying';
import type { RaceState } from '../../domain/types';
import { qualiFocus } from '../../shared/battle/qualiDirector';
import { QualiCarCard } from './QualiCarCard';
import { QualiRestPanel } from './QualiRestPanel';

interface Props {
  raceState: RaceState;
  is3D: boolean;
  onOrder: (order: QualiOrder) => void;
  onSimulate: (scope: 'SEGMENT' | 'ALL') => void;
  onFormGrid: (startSets: Record<string, number>) => void;
  onSelectDriver: (driverId: string) => void;
}

/** Session clock, conditions and the wall's controls while qualifying is being played. */
export function QualiHud({ raceState, is3D, onOrder, onSimulate, onFormGrid, onSelectDriver }: Props) {
  const quali = raceState.quali!;
  const resting = atRest(quali);
  const mine = raceState.cars
    .filter((c) => c.isPlayer)
    .sort((a, b) => a.number - b.number);
  const activeId = mine.some((c) => c.driverId === raceState.selectedDriverId)
    ? raceState.selectedDriverId
    : mine[0]?.driverId;
  const onTrack = raceState.cars.filter((c) => !c.inGarage && !c.dnf).length;
  const rain = rainThreat(quali);
  const watched = is3D ? raceState.cars.find((c) => c.driverId === qualiFocus.driverId && !c.inGarage) : undefined;
  const news = raceState.events[0];
  const fresh = news && raceState.elapsedTime - news.timestampSec < 9;

  return (
    <>
      <div className={`quali-bar phase-${quali.phase.toLowerCase()}`}>
        <span className="qb-segment">{currentSegment(quali)}</span>
        <strong className="qb-clock">{formatClock(quali.clockSec)}</strong>
        {quali.phase === 'RED' && <span className="qb-flag red">Bandera roja</span>}
        {quali.phase === 'CHECKERED' && <span className="qb-flag">Bandera a cuadros</span>}
        <span className="qb-chip" title="Goma depositada en la pista: cuanta más, más agarre">
          Agarre {Math.round(trackEvolution(quali) * 100)}%
        </span>
        {raceState.trackWetness > 3 && (
          <span className="qb-chip wet">
            <CloudRain size={12} /> Agua {Math.round(raceState.trackWetness)}%
          </span>
        )}
        {rain && (
          <span className="qb-chip wet">
            <CloudRain size={12} /> {Math.round(rain.chance * 100)}% en {formatClock(rain.inSec)}
          </span>
        )}
        {!resting && <span className="qb-chip">{onTrack} en pista</span>}
      </div>

      {!resting && (
        <div className="quali-dock">
          {(fresh || (watched && !watched.isPlayer)) && (
            <div className={`quali-news ${fresh ? news.severity : ''}`} role="status">
              {fresh ? (
                <>
                  <b>{news.title}</b> {news.message}
                </>
              ) : (
                <>En cámara: {watched!.name}</>
              )}
            </div>
          )}
          <div className="quali-tabs">
            {mine.map((c) => (
              <button
                key={c.driverId}
                type="button"
                className={c.driverId === activeId ? 'active' : ''}
                onClick={() => onSelectDriver(c.driverId)}
              >
                {c.code}
                {c.quali!.best[currentSegment(quali)] !== undefined && ` · P${c.position}`}
              </button>
            ))}
            <button type="button" className="qt-skip" onClick={() => onSimulate('SEGMENT')} title="El equipo termina esta tanda por ti">
              <FastForward size={13} /> Simular tanda
            </button>
          </div>
          <div className="quali-cards">
            {mine.map((c) => (
              <QualiCarCard key={c.driverId} state={raceState} car={c} onOrder={onOrder} active={c.driverId === activeId} />
            ))}
          </div>
        </div>
      )}
      {resting && (
        <QualiRestPanel
          key={quali.phase + quali.index}
          raceState={raceState}
          onOrder={onOrder}
          onSimulate={onSimulate}
          onFormGrid={onFormGrid}
        />
      )}
    </>
  );
}
