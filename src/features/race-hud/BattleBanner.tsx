import { useEffect, useRef, useState } from 'react';
import { Swords } from 'lucide-react';
import { COMPOUND_SPECS } from '../../domain/physics/physics';
import {
  battleFocus,
  describeBattle,
  pickBattle,
  type Battle,
} from '../../shared/battle/battleDirector';
import type { SimWorkerClient } from '../../sim/simClient';
import type { CarFrame } from '../../sim/protocol';

const REFRESH_MS = 120;
/** Gap (m) at the far end of the strip. */
const STRIP_M = 70;

interface View {
  battle: Battle;
  attacker: CarFrame;
  defender: CarFrame;
}

/**
 * TV lower third for the battle on screen: who attacks whom, how close they are and what the
 * move is. With the battle camera it covers the whole race, otherwise the followed driver.
 */
export function BattleBanner({
  simClient,
  lapKm,
  selectedDriverId,
  wholeField,
  onWatch,
}: {
  simClient: SimWorkerClient;
  lapKm: number;
  selectedDriverId: string;
  wholeField: boolean;
  /** Switches to the battle camera; absent when it is already on or there is none. */
  onWatch?: () => void;
}) {
  const [view, setView] = useState<View | null>(null);
  const last = useRef<Battle | null>(null);
  const scope = wholeField ? 'FIELD' : selectedDriverId;

  useEffect(() => {
    const tick = () => {
      const frame = simClient.latestFrame;
      const battle = frame ? pickBattle(frame, lapKm, scope, last.current, performance.now()) : null;
      last.current = battle;
      battleFocus.current = battle;
      const attacker = frame?.cars.find((c) => c.driverId === battle?.attackerId);
      const defender = frame?.cars.find((c) => c.driverId === battle?.defenderId);
      setView(battle && attacker && defender ? { battle, attacker, defender } : null);
    };
    tick();
    const id = window.setInterval(tick, REFRESH_MS);
    return () => {
      window.clearInterval(id);
      battleFocus.current = null;
    };
  }, [simClient, lapKm, scope]);

  if (!view) return null;
  const { battle, attacker, defender } = view;
  const passed = battle.phase === 'PASSED';
  const front = passed ? attacker : defender;
  const back = passed ? defender : attacker;
  const near = 1 - Math.min(1, battle.gapM / STRIP_M);
  const gapSec = Math.max(0, back.gapToLeader - front.gapToLeader);
  return (
    <div className={`battle-banner phase-${battle.phase.toLowerCase()}`} data-phase={battle.phase}>
      <BattleCar car={back} place={battle.place + 1} />
      <div className="bb-mid">
        <strong>{describeBattle(battle, attacker.code, defender.code)}</strong>
        <div className="bb-strip" aria-hidden="true">
          <i style={{ left: `${near * 82}%`, backgroundColor: back.teamColor }} />
          <i style={{ left: '88%', backgroundColor: front.teamColor }} />
        </div>
        <span>
          Por P{battle.place} · {battle.phase === 'SIDE' ? 'en paralelo' : `${gapSec.toFixed(1)} s`}
        </span>
      </div>
      <BattleCar car={front} place={battle.place} />
      {onWatch && (
        <button type="button" className="bb-watch" onClick={onWatch} title="Ver con la cámara de batallas">
          <Swords size={13} />
          <span>Ver</span>
        </button>
      )}
    </div>
  );
}

function BattleCar({ car, place }: { car: CarFrame; place: number }) {
  const tyre = COMPOUND_SPECS[car.compound];
  return (
    <div className="bb-car" style={{ borderColor: car.teamColor }}>
      <b>P{place}</b>
      <strong>{car.code}</strong>
      <small style={{ color: tyre.color }} title={`${tyre.label}, ${car.tyreAge} vueltas`}>
        {tyre.shortLabel}
        {car.tyreAge}
      </small>
    </div>
  );
}
