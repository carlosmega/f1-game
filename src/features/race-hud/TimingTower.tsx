import { COMPOUND_SPECS } from '../../domain/physics/physics';
import type { RaceState } from '../../domain/types';

interface TimingTowerProps {
  raceState: RaceState;
  selectedDriverId: string;
  onSelectDriver: (driverId: string) => void;
}

export function TimingTower({
  raceState,
  selectedDriverId,
  onSelectDriver,
}: TimingTowerProps) {
  return (
    <aside className="timing-tower" aria-label="Torre de Tiempos en Vivo">
      <div className="tower-header">
        <span>POS</span>
        <span>PILOTO</span>
        <span>GAP</span>
        <span>GOMA</span>
        <span>AERO</span>
      </div>

      <div className="tower-list">
        {raceState.cars.map((car) => {
          const spec = COMPOUND_SPECS[car.compound];
          const lifePct = Math.max(0, Math.round(100 - car.tyreWear));
          const isSelected = car.driverId === selectedDriverId;

          return (
            <button
              key={car.driverId}
              type="button"
              className={`tower-row ${car.isPlayer ? 'is-player' : ''} ${
                isSelected ? 'is-selected' : ''
              }`}
              onClick={() => onSelectDriver(car.driverId)}
            >
              <span className="pos-col">{car.position}</span>

              <span className="driver-col">
                <i className="team-stripe" style={{ backgroundColor: car.teamColor }} />
                <strong>{car.code}</strong>
                {car.inPitLane && <em className="pit-tag">BOX</em>}
              </span>

              <span className="gap-col">
                {car.position === 1
                  ? 'LÍDER'
                  : `+${car.gapToLeader.toFixed(1)}s`}
              </span>

              <span className="tyre-col">
                <i
                  className="tyre-dot"
                  style={{ borderColor: spec.color, color: spec.color }}
                  title={spec.label}
                >
                  {spec.shortLabel}
                </i>
                <small className={lifePct < 30 ? 'wear-danger' : ''}>{lifePct}%</small>
              </span>

              <span className="aero-col">
                {car.overrideActive ? (
                  <span className="badge-ovr">OVR</span>
                ) : (
                  <span className={`badge-aero ${car.activeAero === 'X' ? 'aero-x' : 'aero-z'}`}>
                    {car.activeAero}
                  </span>
                )}
                {car.pitStops > 0 && <small className="stops-cnt">{car.pitStops}P</small>}
              </span>
            </button>
          );
        })}
      </div>
    </aside>
  );
}
