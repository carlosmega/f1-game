import { Eye } from 'lucide-react';
import { COMPOUND_SPECS } from '../../domain/physics/physics';
import { radioRecord, wallStyleOf } from '../../domain/strategy/rivalWall';
import type { CarState, RaceState } from '../../domain/types';

/** The rivals just ahead and behind, and how their pit walls usually play. */
export function RivalWatch({ race, car }: { race: RaceState; car: CarState }) {
  if (race.status !== 'RACING' || race.raceFormat === 'SPRINT' || car.dnf) return null;
  const rivals = race.cars.filter((c) => !c.dnf && c.teamId !== car.teamId);
  const ahead = rivals.filter((c) => c.position < car.position).at(-1);
  const behind = rivals.find((c) => c.position > car.position);
  const rows = [
    { rival: ahead, where: 'Delante' },
    { rival: behind, where: 'Detrás' },
  ];
  return (
    <div className="rival-watch">
      <h4>
        <Eye size={13} /> Muros rivales junto a {car.code}
      </h4>
      {rows.map(({ rival, where }) => {
        if (!rival) return null;
        const style = wallStyleOf(rival.teamId);
        const { heard, bluffs } = radioRecord(race, rival.teamId);
        const gap = Math.abs(rival.gapToLeader - car.gapToLeader);
        return (
          <div key={where} className="rw-row">
            <i style={{ backgroundColor: rival.teamColor }} aria-hidden="true" />
            <div>
              <strong>
                {where}: {rival.code} <small>a {gap.toFixed(1)} s</small>
                <em>{style.label}</em>
              </strong>
              <span>
                {COMPOUND_SPECS[rival.compound].label} con {rival.tyreAge} vueltas · {style.hint}
                {heard > 0 && ` Radio: ${bluffs} de ${heard} avisos fueron amagos.`}
              </span>
            </div>
          </div>
        );
      })}
    </div>
  );
}
