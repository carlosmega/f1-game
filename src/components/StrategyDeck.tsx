import { AlertTriangle, BatteryCharging, Flame, Gauge, Wind, Wrench, Zap } from 'lucide-react';
import { COMPOUND_SPECS } from '../engine/physics';
import type {
  AeroMode,
  DriverStrategyCommand,
  ErsMode,
  PaceMode,
  RaceState,
  TyreCompound,
} from '../engine/types';

interface StrategyDeckProps {
  raceState: RaceState;
  selectedDriverId: string;
  onSelectDriver: (driverId: string) => void;
  onUpdateCommand: (driverId: string, patch: Partial<DriverStrategyCommand>) => void;
}

const PACE_OPTIONS: Array<{ id: PaceMode; label: string }> = [
  { id: 'CONSERVE', label: 'Conservar' },
  { id: 'NEUTRAL', label: 'Neutro' },
  { id: 'PUSH', label: 'Empujar' },
  { id: 'ATTACK', label: 'Ataque' },
];

const ERS_OPTIONS: Array<{ id: ErsMode; label: string }> = [
  { id: 'RECHARGE', label: 'Recarga' },
  { id: 'BALANCED', label: 'Balance' },
  { id: 'DEPLOY', label: 'Desplegar' },
];

const AERO_OPTIONS: Array<{ id: AeroMode; label: string; hint: string }> = [
  { id: 'AUTO', label: 'AUTO Z/X', hint: 'Óptimo por sector' },
  { id: 'Z_MODE', label: 'MODO Z', hint: 'Alta carga' },
  { id: 'X_MODE', label: 'MODO X', hint: 'Baja resistencia' },
];

const COMPOUNDS: TyreCompound[] = ['SOFT', 'MEDIUM', 'HARD', 'INTER', 'WET'];

export function StrategyDeck({
  raceState,
  selectedDriverId,
  onSelectDriver,
  onUpdateCommand,
}: StrategyDeckProps) {
  const playerCars = raceState.cars.filter((c) => c.isPlayer);
  const activeCar =
    playerCars.find((c) => c.driverId === selectedDriverId) ?? playerCars[0];

  if (!activeCar) return null;

  const spec = COMPOUND_SPECS[activeCar.compound];
  const proj = raceState.pitProjections[activeCar.driverId];
  const lifePct = Math.max(0, Math.round(100 - activeCar.tyreWear));
  const isOverheating = activeCar.tyreTemp > spec.optTempMax;
  const isCold = activeCar.tyreTemp < spec.optTempMin - 4;
  const nearCliff = activeCar.tyreWear >= spec.cliffWear - 8;

  return (
    <section className="panel-card strategy-deck" aria-label="Muro de Boxes — Estrategia">
      {/* Player Dual-Driver Switcher */}
      <div className="driver-switcher">
        {playerCars.map((c) => {
          const cSpec = COMPOUND_SPECS[c.compound];
          const active = c.driverId === activeCar.driverId;
          return (
            <button
              key={c.driverId}
              type="button"
              className={`driver-pill ${active ? 'active' : ''}`}
              style={active ? { borderColor: c.teamColor } : undefined}
              onClick={() => onSelectDriver(c.driverId)}
            >
              <span className="dp-pos">P{c.position}</span>
              <span className="dp-code">{c.code}</span>
              <span className="dp-tyre" style={{ color: cSpec.color }}>
                {cSpec.shortLabel} {Math.max(0, Math.round(100 - c.tyreWear))}%
              </span>
              {c.strategy.pitRequested && <span className="dp-box-flag">BOX</span>}
            </button>
          );
        })}
      </div>

      {/* Live Car Telemetry Summary Strip */}
      <div className="car-vitals-grid">
        <div className="vital-box">
          <span className="vital-label">
            <Gauge size={12} /> Velocidad / Aero
          </span>
          <strong>
            {Math.round(activeCar.speedKmh)} <small>km/h</small>
          </strong>
          <span className="vital-sub">
            Activa: <b>Modo {activeCar.activeAero}</b> · Comb: {activeCar.fuelKg.toFixed(1)}kg
          </span>
        </div>

        <div className={`vital-box ${nearCliff ? 'vital-warn' : ''}`}>
          <span className="vital-label">
            <Flame size={12} /> Goma ({spec.shortLabel}) · Vida {lifePct}%
          </span>
          <strong>
            {Math.round(activeCar.tyreTemp)}°C{' '}
            <small className={isOverheating ? 'text-danger' : isCold ? 'text-cyan' : 'text-ok'}>
              {isOverheating ? 'CALIENTE' : isCold ? 'FRÍA' : 'ÓPTIMA'}
            </small>
          </strong>
          <span className="vital-sub">
            Mec: {activeCar.tyreMechanicalDeg.toFixed(0)}% · Térm: {activeCar.tyreThermalDeg.toFixed(0)}%
            {activeCar.dirtyAir > 0.25 ? ' · Aire Sucio' : ''}
          </span>
        </div>

        <div className="vital-box">
          <span className="vital-label">
            <BatteryCharging size={12} /> Batería MGU-K 350kW
          </span>
          <div className="battery-bar-wrap">
            <div
              className="battery-bar-fill"
              style={{
                width: `${Math.round(activeCar.batteryPct)}%`,
                backgroundColor:
                  activeCar.overrideActive
                    ? '#38bdf8'
                    : activeCar.batteryPct < 20
                      ? '#ef4444'
                      : '#22c55e',
              }}
            />
          </div>
          <span className="vital-sub">
            <b>{Math.round(activeCar.batteryPct)}%</b> ·{' '}
            {activeCar.overrideAvailable ? 'Override (<1.0s) LISTO' : 'Sin rival <1.0s'}
          </span>
        </div>
      </div>

      {/* Control Groups */}
      <div className="controls-stack">
        {/* 1. Pace Mode */}
        <div className="ctrl-group">
          <div className="ctrl-title">Ritmo de Neumáticos</div>
          <div className="btn-row-4">
            {PACE_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                className={`ctrl-btn ${activeCar.strategy.paceMode === opt.id ? 'active' : ''}`}
                onClick={() => onUpdateCommand(activeCar.driverId, { paceMode: opt.id })}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {/* 2. Hybrid Energy + Manual Override 2026 */}
        <div className="ctrl-group">
          <div className="ctrl-title">Energía Híbrida 2026 & Override</div>
          <div className="ers-override-row">
            <div className="btn-row-3">
              {ERS_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  className={`ctrl-btn ${activeCar.strategy.ersMode === opt.id ? 'active' : ''}`}
                  onClick={() => onUpdateCommand(activeCar.driverId, { ersMode: opt.id })}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              className={`btn-override ${activeCar.strategy.overrideArmed ? 'armed' : ''} ${
                activeCar.overrideActive ? 'firing' : ''
              }`}
              onClick={() =>
                onUpdateCommand(activeCar.driverId, {
                  overrideArmed: !activeCar.strategy.overrideArmed,
                })
              }
            >
              <Zap size={14} />
              <span>
                {activeCar.overrideActive
                  ? 'OVERRIDE ACTIVO'
                  : activeCar.strategy.overrideArmed
                    ? 'OVERRIDE ARMADO'
                    : 'OVERRIDE 350kW'}
              </span>
            </button>
          </div>
        </div>

        {/* 3. Active Aero Z/X */}
        <div className="ctrl-group">
          <div className="ctrl-title">
            <Wind size={12} /> Aerodinámica Activa (Modo Z / Modo X)
          </div>
          <div className="btn-row-3">
            {AERO_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                className={`ctrl-btn ${activeCar.strategy.aeroMode === opt.id ? 'active-cyan' : ''}`}
                onClick={() => onUpdateCommand(activeCar.driverId, { aeroMode: opt.id })}
                title={opt.hint}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {/* 4. Pit Box Call & Pit Exit Projection */}
        <div className="ctrl-group pit-control-box">
          <div className="pit-header-row">
            <span className="ctrl-title">
              <Wrench size={12} /> Parada en Boxes & Compuesto Siguiente
            </span>
            {proj && (
              <span className={`proj-pill ${proj.inTraffic ? 'proj-traffic' : 'proj-clean'}`}>
                Salida Est.: <strong>P{proj.predictedPosition}</strong> (-{proj.estimatedPitLossSec}s)
                {proj.inTraffic ? ' · Tráfico' : ' · Aire Limpio'}
              </span>
            )}
          </div>

          <div className="compound-picker">
            {COMPOUNDS.map((c) => {
              const s = COMPOUND_SPECS[c];
              const selected = activeCar.strategy.nextCompound === c;
              return (
                <button
                  key={c}
                  type="button"
                  className={`comp-btn ${selected ? 'selected' : ''}`}
                  style={selected ? { borderColor: s.color, backgroundColor: `${s.color}22` } : undefined}
                  onClick={() => onUpdateCommand(activeCar.driverId, { nextCompound: c })}
                >
                  <span className="comp-ring" style={{ borderColor: s.color, color: s.color }}>
                    {s.shortLabel}
                  </span>
                  <small>{c === 'SOFT' ? 'Blando' : c === 'MEDIUM' ? 'Medio' : c === 'HARD' ? 'Duro' : c === 'INTER' ? 'Inter' : 'Lluvia'}</small>
                </button>
              );
            })}
          </div>

          <div className="pit-action-row">
            <button
              type="button"
              className={`btn-pit-call ${activeCar.strategy.pitRequested ? 'cancel' : ''}`}
              disabled={activeCar.inPitLane || raceState.status === 'FINISHED'}
              onClick={() =>
                onUpdateCommand(activeCar.driverId, {
                  pitRequested: !activeCar.strategy.pitRequested,
                })
              }
            >
              {activeCar.inPitLane
                ? `EN BOXES (${activeCar.pitTimer.toFixed(1)}s)...`
                : activeCar.strategy.pitRequested
                  ? `CANCELAR BOX (${COMPOUND_SPECS[activeCar.strategy.nextCompound].shortLabel})`
                  : `LLAMAR A BOXES — ${COMPOUND_SPECS[activeCar.strategy.nextCompound].label.toUpperCase()}`}
            </button>
          </div>

          {proj && (
            <div className="proj-details">
              <span>
                Delante: <b>{proj.carAheadCode ?? 'Líder'}</b>
                {proj.gapToAheadSec !== null ? ` (+${proj.gapToAheadSec.toFixed(1)}s)` : ''}
              </span>
              <span>
                Detrás: <b>{proj.carBehindCode ?? 'Fondo'}</b>
                {proj.gapToBehindSec !== null ? ` (-${proj.gapToBehindSec.toFixed(1)}s)` : ''}
              </span>
              {proj.inTraffic && (
                <span className="proj-warn-txt">
                  <AlertTriangle size={12} /> Riesgo aire sucio al salir
                </span>
              )}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
