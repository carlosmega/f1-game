import { ArrowDown, ArrowRight, Fan, Layers, Lightbulb, Plane } from 'lucide-react';
import type { AeroLoads } from '../../../domain/engineering/aeroMetrics';
import type { WingSetupLevel } from '../../../domain/types';
import type { WindTunnelLayers } from './WindTunnel3D';

/** What the car does with each rear-wing level, measured on the selected circuit. */
export interface WingSweepPoint {
  wing: WingSetupLevel;
  lapTimeSec: number;
  topSpeedKmh: number;
  downforceKg250: number;
  dragKg300: number;
}

interface WindTunnelLabProps {
  wing: WingSetupLevel;
  onWing: (w: WingSetupLevel) => void;
  /** Wing level before the last change, for the "what changed" read-out (null = none yet). */
  previousWing: WingSetupLevel | null;
  airSpeedKmh: number;
  onAirSpeed: (kmh: number) => void;
  loads: AeroLoads;
  frontBalancePct: number;
  balanceWindow: readonly [number, number];
  sweep: WingSweepPoint[];
  circuitName: string;
  layers: WindTunnelLayers;
  onLayers: (l: WindTunnelLayers) => void;
}

const WING_LABELS: Record<WingSetupLevel, string> = {
  [-2]: 'Muy baja',
  [-1]: 'Baja',
  0: 'Media',
  1: 'Alta',
  2: 'Máxima',
};

const AIR_SPEED_MIN = 80;
const AIR_SPEED_MAX = 340;

const fmtSigned = (v: number, digits = 0) => `${v > 0 ? '+' : v < 0 ? '−' : '±'}${Math.abs(v).toFixed(digits)}`;

/**
 * The tunnel's control desk: two knobs (rear wing, fan speed) with a plain-language read-out of
 * what each one does to the car, and which wing wins on the selected circuit.
 */
export function WindTunnelLab({
  wing,
  onWing,
  previousWing,
  airSpeedKmh,
  onAirSpeed,
  loads,
  frontBalancePct,
  balanceWindow,
  sweep,
  circuitName,
  layers,
  onLayers,
}: WindTunnelLabProps) {
  const current = sweep.find((p) => p.wing === wing) ?? sweep[0];
  const prev = previousWing !== null ? sweep.find((p) => p.wing === previousWing) : undefined;
  const best = sweep.reduce((a, b) => (b.lapTimeSec < a.lapTimeSec ? b : a), sweep[0]);
  const worstLoss = Math.max(0.001, ...sweep.map((p) => p.lapTimeSec - best.lapTimeSec));
  const [lo, hi] = balanceWindow;
  const balanceMsg =
    frontBalancePct > hi
      ? 'Demasiada carga delante: el coche gira rápido pero la trasera se escapa (sobreviraje).'
      : frontBalancePct < lo
        ? 'Demasiada carga atrás: estable, pero el morro no quiere girar (subviraje).'
        : 'Balance dentro de la ventana: el coche gira y tracciona sin sorpresas.';

  const toggle = (key: keyof WindTunnelLayers) => onLayers({ ...layers, [key]: !layers[key] });

  return (
    <div className="wt-lab" aria-label="Laboratorio del túnel de viento">
      {/* Knob 1: rear wing — a real setup change that goes to the race */}
      <div className="wt-lab-control">
        <div className="wt-lab-head">
          <span>
            <Plane size={13} /> Ángulo del alerón
          </span>
          <b>{WING_LABELS[wing]}</b>
        </div>
        <input
          type="range"
          min={-2}
          max={2}
          step={1}
          value={wing}
          onChange={(e) => onWing(Number(e.target.value) as WingSetupLevel)}
          aria-label="Ángulo del alerón"
          className="wt-range"
        />
        <div className="wt-range-ticks" aria-hidden="true">
          <span>Monza</span>
          <span>Media</span>
          <span>Mónaco</span>
        </div>
        <p className="wt-lab-explain">
          {prev && prev.wing !== current.wing ? (
            <>
              De <b>{WING_LABELS[prev.wing]}</b> a <b>{WING_LABELS[current.wing]}</b>: carga{' '}
              <b className={current.downforceKg250 >= prev.downforceKg250 ? 'delta-good' : 'delta-bad'}>
                {fmtSigned(current.downforceKg250 - prev.downforceKg250)} kg
              </b>
              , resistencia{' '}
              <b className={current.dragKg300 <= prev.dragKg300 ? 'delta-good' : 'delta-bad'}>
                {fmtSigned(current.dragKg300 - prev.dragKg300)} kg
              </b>
              , punta{' '}
              <b className={current.topSpeedKmh >= prev.topSpeedKmh ? 'delta-good' : 'delta-bad'}>
                {fmtSigned(current.topSpeedKmh - prev.topSpeedKmh)} km/h
              </b>
              , vuelta{' '}
              <b className={current.lapTimeSec <= prev.lapTimeSec ? 'delta-good' : 'delta-bad'}>
                {fmtSigned(current.lapTimeSec - prev.lapTimeSec, 3)} s
              </b>
              .
            </>
          ) : (
            <>
              Más ala = el aire empuja el coche contra el suelo (más agarre en curva) pero también lo
              frena en recta. Mueve el control y mira cómo cambian las flechas y el humo.
            </>
          )}
        </p>
      </div>

      {/* Knob 2: fan speed — tunnel only, shows the v² law */}
      <div className="wt-lab-control">
        <div className="wt-lab-head">
          <span>
            <Fan size={13} /> Velocidad del viento
          </span>
          <b>{airSpeedKmh} km/h</b>
        </div>
        <input
          type="range"
          min={AIR_SPEED_MIN}
          max={AIR_SPEED_MAX}
          step={10}
          value={airSpeedKmh}
          onChange={(e) => onAirSpeed(Number(e.target.value))}
          aria-label="Velocidad del viento del túnel"
          className="wt-range"
        />
        <div className="wt-loads">
          <span title="Carga aerodinámica total (eje delantero + trasero)">
            <ArrowDown size={12} className="wt-ic-down" /> <b>{loads.downforceKg} kg</b> carga
          </span>
          <span title="Resistencia al avance">
            <ArrowRight size={12} className="wt-ic-drag" /> <b>{loads.dragKg} kg</b> resistencia
          </span>
          <span title="Potencia que el motor gasta solo en empujar el aire">
            <b>{loads.dragPowerKw} kW</b> contra el aire
          </span>
        </div>
        <p className="wt-lab-explain">
          Las fuerzas crecen con el <b>cuadrado</b> de la velocidad: al doble de velocidad, cuatro
          veces más carga. A {airSpeedKmh} km/h la carga equivale al{' '}
          <b>{Math.round(loads.weightRatio * 100)}%</b> del peso del coche
          {loads.weightRatio >= 1 ? ' — ¡podría rodar pegado al techo de un túnel!' : '.'}
        </p>
      </div>

      {/* Balance read-out */}
      <div className="wt-lab-control wt-lab-wide">
        <div className="wt-lab-head">
          <span>Reparto de carga</span>
          <b>
            {loads.frontKg} kg delante · {loads.rearKg} kg detrás
          </b>
        </div>
        <div
          className="wt-balance-bar"
          role="img"
          aria-label={`Balance delantero ${frontBalancePct.toFixed(1)} %, ventana ${lo}–${hi} %`}
        >
          <span className="wt-balance-window" style={{ left: `${lo}%`, width: `${hi - lo}%` }} />
          <span className="wt-balance-marker" style={{ left: `${frontBalancePct}%` }} />
        </div>
        <p className="wt-lab-explain">{balanceMsg}</p>
      </div>

      {/* Which wing wins here */}
      <div className="wt-lab-control wt-lab-wide">
        <div className="wt-lab-head">
          <span>
            <Lightbulb size={13} /> Tiempo perdido por vuelta en {circuitName}
          </span>
          <b>Mejor: {WING_LABELS[best.wing]}</b>
        </div>
        <div className="wt-sweep" role="list">
          {sweep.map((p) => {
            const loss = p.lapTimeSec - best.lapTimeSec;
            const h = 8 + (loss / worstLoss) * 92;
            return (
              <button
                key={p.wing}
                type="button"
                role="listitem"
                className={`wt-sweep-col${p.wing === wing ? ' current' : ''}${p.wing === best.wing ? ' best' : ''}`}
                onClick={() => onWing(p.wing)}
                title={`Ala ${WING_LABELS[p.wing]}: ${loss < 0.0005 ? 'la más rápida' : `+${loss.toFixed(3)} s por vuelta`} · punta ${p.topSpeedKmh} km/h`}
              >
                <span className="wt-sweep-val">{loss < 0.0005 ? 'mejor' : `+${loss.toFixed(2)}s`}</span>
                <span className="wt-sweep-track">
                  <span className="wt-sweep-bar" style={{ height: `${h}%` }} />
                </span>
                <span className="wt-sweep-lbl">{WING_LABELS[p.wing]}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="wt-layer-chips" role="group" aria-label="Capas del túnel">
        <Layers size={12} />
        {(
          [
            ['smoke', 'Humo'],
            ['lines', 'Líneas'],
            ['forces', 'Fuerzas'],
          ] as const
        ).map(([k, label]) => (
          <button
            key={k}
            type="button"
            className={layers[k] ? 'on' : ''}
            aria-pressed={layers[k]}
            onClick={() => toggle(k)}
          >
            {label}
          </button>
        ))}
      </div>
    </div>
  );
}
