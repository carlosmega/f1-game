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
          const damagePct = Math.round(car.damage ?? 0);

          return (
            <button
              key={car.driverId}
              type="button"
              className={`tower-row ${car.isPlayer ? 'is-player' : ''} ${
                isSelected ? 'is-selected' : ''
              } ${car.dnf ? 'is-dnf' : ''}`}
              onClick={() => onSelectDriver(car.driverId)}
            >
              <span className="pos-col">{car.dnf || car.disqualified ? '—' : car.position}</span>

              <span className="driver-col">
                <i className="team-stripe" style={{ backgroundColor: car.teamColor }} />
                <strong>{car.code}</strong>
                {car.dnf ? (
                  <em className="dnf-tag">OUT</em>
                ) : car.disqualified ? (
                  <em className="dnf-tag" title="No usó dos compuestos de seco">
                    DSQ
                  </em>
                ) : car.penaltySec ? (
                  <em className="dmg-tag" title="Sanción por no usar dos compuestos de seco">
                    +{car.penaltySec}s
                  </em>
                ) : car.inPitLane ? (
                  <em className="pit-tag">BOX</em>
                ) : car.duel ? (
                  <em className="duel-tag" title="Atacando al coche de delante">
                    ⚔
                  </em>
                ) : damagePct >= 15 ? (
                  <em className="dmg-tag" title={`Daño estructural: ${damagePct}%`}>
                    ⚠{damagePct}%
                  </em>
                ) : null}
              </span>

              <span className="gap-col">
                {car.dnf
                  ? 'DNF'
                  : car.position === 1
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
                {car.dnf ? (
                  <span className="badge-aero">OUT</span>
                ) : car.overrideActive ? (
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
