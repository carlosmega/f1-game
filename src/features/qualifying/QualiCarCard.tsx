import { Bot, LogIn, Send } from 'lucide-react';
import { useState } from 'react';
import { COMPOUND_SPECS } from '../../domain/physics/physics';
import {
  cannotLeave,
  currentSegment,
  formatClock,
  formatLap,
  outLapSec,
  pitExitGapSec,
  PUSH_LEVELS,
  setPaceSec,
  type QualiOrder,
} from '../../domain/quali/qualifying';
import { isNewSet } from '../../domain/quali/tyreSets';
import { getCircuitById } from '../../domain/circuits/circuits';
import type { CarState, QualiPush, RaceState, TyreCompound } from '../../domain/types';
import { sectorColor } from './sectorColor';

const PUSHES: QualiPush[] = ['SAFE', 'PUSH', 'LIMIT'];
const PHASE_LABEL = {
  OUT: 'Vuelta de salida: calienta gomas',
  FLY: 'Vuelta rápida',
  COOL: 'Vuelta lenta antes de otro intento',
  IN: 'Vuelve a boxes',
} as const;
const LAST_NOTE = {
  DELETED: 'Última vuelta anulada: pisó fuera de los límites',
  ABORTED: 'Última vuelta abortada',
  LATE: 'No llegó a la línea antes de la bandera',
} as const;

type Choice = { compound: TyreCompound; setId?: number };

function PushPicker({ value, onPick }: { value: QualiPush; onPick: (push: QualiPush) => void }) {
  return (
    <div className="qc-seg" role="group" aria-label="Riesgo en la vuelta rápida">
      {PUSHES.map((p) => (
        <button
          key={p}
          type="button"
          className={value === p ? `active push-${p.toLowerCase()}` : ''}
          title={PUSH_LEVELS[p].hint}
          onClick={() => onPick(p)}
        >
          {PUSH_LEVELS[p].label}
        </button>
      ))}
    </div>
  );
}

function OnTrack({ state, car, onOrder }: CardProps) {
  const q = car.quali!;
  const phase = q.phase as keyof typeof PHASE_LABEL;
  const flying = phase === 'FLY' && q.lapStart !== undefined;
  const own = q.bestSectors;
  return (
    <>
      <div className="qc-lap">
        <span className={`qc-phase ${phase.toLowerCase()}`}>{PHASE_LABEL[phase]}</span>
        <strong>{flying ? formatLap(Math.max(0, state.elapsedTime - q.lapStart!)) : ''}</strong>
      </div>
      <div className="qc-progress" aria-hidden="true">
        <i style={{ width: `${Math.round(car.lapProgress * 100)}%` }} className={phase.toLowerCase()} />
      </div>
      {flying ? (
        <div className="qc-sectors">
          {[0, 1, 2].map((i) => {
            const sec = q.sectors[i];
            const color = sectorColor(state, car, i);
            const best = state.quali!.sectorBest[i];
            return (
              <span key={i} className={color ?? 'idle'}>
                <small>S{i + 1}</small>
                {sec === undefined ? '—' : sec.toFixed(3)}
                {sec !== undefined && best !== undefined && sec > best && <em>+{(sec - best).toFixed(3)}</em>}
              </span>
            );
          })}
        </div>
      ) : phase === 'IN' ? null : (
        <PushPicker value={q.push} onPick={(push) => onOrder({ kind: 'PUSH', driverId: car.driverId, push })} />
      )}
      <div className="qc-foot">
        <span>
          {q.trafficSec > 0.02
            ? `Tráfico: ${q.trafficSec.toFixed(2)} s perdidos`
            : flying && own.length === 0
              ? `${PUSH_LEVELS[q.push].label}, pista libre`
              : `Goma ${COMPOUND_SPECS[car.compound].shortLabel} · ${Math.round(car.tyreWear)}% gastada`}
        </span>
        {phase !== 'IN' && (
          <button type="button" className="qc-box" onClick={() => onOrder({ kind: 'BOX', driverId: car.driverId })}>
            <LogIn size={13} /> {flying ? 'Abortar vuelta' : 'Volver a boxes'}
          </button>
        )}
      </div>
    </>
  );
}

function InGarage({ state, car, onOrder }: CardProps) {
  const q = car.quali!;
  const quali = state.quali!;
  const wetTrack = state.trackWetness > 8 || state.weather !== 'DRY';
  const best = (car.tyreSets ?? []).filter((s) => s.compound === 'SOFT').sort((a, b) => a.wear - b.wear)[0];
  const rainTyre: TyreCompound = state.trackWetness >= 58 ? 'WET' : 'INTER';
  const fallback: Choice =
    state.trackWetness >= 17 ? { compound: rainTyre } : { compound: best?.compound ?? 'MEDIUM', setId: best?.id };
  const [picked, setPicked] = useState<Choice | null>(null);
  const [push, setPush] = useState<QualiPush>('PUSH');
  const [laps, setLaps] = useState<1 | 2>(1);
  const choice = picked ?? fallback;

  const blocked = cannotLeave(state, car);
  const slack = quali.clockSec - (outLapSec(getCircuitById(state.circuitId)) - 4);
  const gap = pitExitGapSec(state);
  const reference = setPaceSec('SOFT', 0);
  const button =
    blocked === 'WORK'
      ? `Listo en ${Math.max(1, Math.ceil(q.readyAt - quali.runSec))} s`
      : blocked === 'LATE'
        ? 'Ya no da tiempo'
        : blocked === 'CLOSED'
          ? 'Calle de boxes cerrada'
          : 'SALIR A PISTA';

  return (
    <>
      <div className="qc-sets" role="group" aria-label="Juegos de gomas disponibles">
        {(car.tyreSets ?? []).map((set) => {
          const spec = COMPOUND_SPECS[set.compound];
          const delta = setPaceSec(set.compound, set.wear) - reference;
          const active = choice.setId === set.id && choice.compound === set.compound;
          return (
            <button
              key={set.id}
              type="button"
              className={active ? 'active' : ''}
              style={active ? { borderColor: spec.color } : undefined}
              onClick={() => setPicked({ compound: set.compound, setId: set.id })}
              title={`${spec.label}: ${isNewSet(set) ? 'juego nuevo' : `${set.laps} vueltas, ${Math.round(set.wear)}% gastado`}`}
            >
              <b style={{ borderColor: spec.color, color: spec.color }}>{spec.shortLabel}</b>
              <small>{isNewSet(set) ? 'nueva' : `${Math.round(set.wear)}%`}</small>
              <small className="qc-delta">+{Math.max(0, delta).toFixed(1)} s</small>
            </button>
          );
        })}
        {(['INTER', 'WET'] as const).filter(() => wetTrack).map((compound) => {
          const spec = COMPOUND_SPECS[compound];
          const active = choice.compound === compound;
          return (
            <button
              key={compound}
              type="button"
              className={active ? 'active' : ''}
              style={active ? { borderColor: spec.color } : undefined}
              onClick={() => setPicked({ compound })}
              title={spec.label}
            >
              <b style={{ borderColor: spec.color, color: spec.color }}>{spec.shortLabel}</b>
              <small>{compound === 'INTER' ? 'inter' : 'lluvia'}</small>
              <small className="qc-delta">sin límite</small>
            </button>
          );
        })}
      </div>
      <div className="qc-options">
        <PushPicker value={push} onPick={setPush} />
        <div className="qc-seg qc-laps" role="group" aria-label="Vueltas rápidas de esta salida">
          {([1, 2] as const).map((n) => (
            <button key={n} type="button" className={laps === n ? 'active' : ''} onClick={() => setLaps(n)}>
              {n} {n === 1 ? 'intento' : 'intentos'}
            </button>
          ))}
        </div>
      </div>
      <div className="qc-foot">
        <span>
          {blocked === null || blocked === 'WORK'
            ? `Hueco al salir: ${gap > 30 ? 'libre' : `${gap.toFixed(0)} s`} · última salida en ${formatClock(slack)}`
            : q.last && q.last.status !== 'OK'
              ? LAST_NOTE[q.last.status]
              : ''}
        </span>
        <button
          type="button"
          className="qc-go"
          disabled={blocked !== null}
          onClick={() => {
            onOrder({ kind: 'SEND', driverId: car.driverId, ...choice, push, laps });
            setPicked(null);
          }}
        >
          <Send size={13} /> {button}
        </button>
      </div>
    </>
  );
}

interface CardProps {
  state: RaceState;
  car: CarState;
  onOrder: (order: QualiOrder) => void;
}

export function QualiCarCard({ state, car, onOrder, active }: CardProps & { active: boolean }) {
  const q = car.quali!;
  const segment = currentSegment(state.quali!);
  const best = q.best[segment];
  const out = q.knockedOut || q.crashed;
  return (
    <section className={`quali-card ${active ? 'is-active' : ''}`} style={{ borderTopColor: car.teamColor }}>
      <header>
        <strong>{car.code}</strong>
        {(best !== undefined || out) && <span className="qc-pos">P{car.position}</span>}
        <span className="qc-best">{best === undefined ? 'Sin tiempo' : formatLap(best)}</span>
        {!out && (
          <button
            type="button"
            className={`qc-auto ${q.auto ? 'on' : ''}`}
            aria-pressed={q.auto}
            onClick={() => onOrder({ kind: 'AUTO', driverId: car.driverId, on: !q.auto })}
            title="El equipo decide cuándo sale y con qué gomas"
          >
            <Bot size={13} /> {q.auto ? 'Decide el equipo' : 'Decides tú'}
          </button>
        )}
      </header>
      {out ? (
        <p className="qc-out">
          {q.crashed
            ? 'Fuera de la sesión por accidente. El auto estará listo para la carrera.'
            : `Eliminado en la ${q.knockedOut}: saldrá P${car.position}.`}
        </p>
      ) : car.inGarage ? (
        q.auto ? (
          <p className="qc-out">
            En el garaje. El equipo elegirá el momento{q.runs > 0 ? ' de volver a salir, si hace falta' : ''}.
          </p>
        ) : (
          <InGarage state={state} car={car} onOrder={onOrder} />
        )
      ) : (
        <OnTrack state={state} car={car} onOrder={onOrder} />
      )}
    </section>
  );
}
