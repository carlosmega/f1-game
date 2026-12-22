import {
  Activity,
  AlertTriangle,
  BatteryCharging,
  ChevronDown,
  ChevronUp,
  Cpu,
  Flame,
  Fuel,
  Gauge,
  Radio,
  SlidersHorizontal,
  Swords,
  Users,
  Wind,
  Wrench,
  X,
  Zap,
} from 'lucide-react';
import { useState } from 'react';
import { bestSetOf, isNewSet } from '../../domain/quali/tyreSets';
import { COMPOUND_SPECS } from '../../domain/physics/physics';
import type {
  AeroMode,
  DriverStrategyCommand,
  ErsMode,
  FuelMode,
  MonteCarloResult,
  OvertakeMode,
  PaceMode,
  RaceState,
  TeamOrderMode,
  TyreCompound,
} from '../../domain/types';
import { MonteCarloPanel } from './MonteCarloPanel';
import { RivalWatch } from './RivalWatch';
import { RaceControlFeed } from './RaceControlFeed';
import { TelemetryPanel } from './TelemetryPanel';

type ActivePopover =
  | null
  | 'PACE'
  | 'ERS'
  | 'AERO'
  | 'TACTICS'
  | 'PIT'
  | 'MONTE_CARLO'
  | 'TELEMETRY'
  | 'FEED';

interface CompactPitWallDockProps {
  /** Folded down to a one-line tab (player choice, or a start/finish banner is showing). */
  collapsed?: boolean;
  onToggleCollapsed?: () => void;
  raceState: RaceState;
  selectedDriverId: string;
  mcResult: MonteCarloResult | null;
  mcLoading: boolean;
  onSelectDriver: (driverId: string) => void;
  onUpdateCommand: (driverId: string, patch: Partial<DriverStrategyCommand>) => void;
  onRunMonteCarlo: () => void;
  onApplyMonteCarlo: (compound: TyreCompound, pitNow: boolean) => void;
  onTriggerSafetyCar: (type: 'SC' | 'VSC') => void;
}

const PACE_OPTIONS: Array<{ id: PaceMode; label: string; desc: string }> = [
  { id: 'CONSERVE', label: 'Conservar', desc: '-28% desgaste · enfría goma' },
  { id: 'NEUTRAL', label: 'Neutro', desc: 'Ritmo equilibrado base' },
  { id: 'PUSH', label: 'Empujar', desc: '-0.44s/V · +32% desgaste' },
  { id: 'ATTACK', label: 'Ataque', desc: '-0.76s/V · alto calor térmico' },
];

const ERS_OPTIONS: Array<{ id: ErsMode; label: string; desc: string }> = [
  { id: 'RECHARGE', label: 'Recarga', desc: '+24% batería/V' },
  { id: 'BALANCED', label: 'Balance', desc: 'Mantiene carga' },
  { id: 'DEPLOY', label: 'Desplegar', desc: '-0.48s/V · -20% bat' },
];

const AERO_OPTIONS: Array<{ id: AeroMode; label: string; desc: string }> = [
  { id: 'AUTO', label: 'AUTO Z/X', desc: 'Cambia automático en rectas' },
  { id: 'Z_MODE', label: 'MODO Z', desc: 'Alta carga · cuida gomas' },
  { id: 'X_MODE', label: 'MODO X', desc: 'Máxima velocidad en recta' },
];

const FUEL_OPTIONS: Array<{ id: FuelMode; label: string; desc: string }> = [
  { id: 'SAVE', label: 'Ahorro L&C', desc: '-24% consumo · enfría goma' },
  { id: 'BALANCED', label: 'Estándar', desc: 'Mezcla balanceada' },
  { id: 'PUSH', label: 'Mezcla Rica', desc: '-0.24s/V · +24% consumo' },
];

const OVERTAKE_OPTIONS: Array<{ id: OvertakeMode; label: string; desc: string }> = [
  { id: 'CAREFUL', label: 'Cuidadoso', desc: 'Evita toques y aire sucio' },
  { id: 'BALANCED', label: 'Normal', desc: 'Adelantamiento estándar' },
  { id: 'AGGRESSIVE', label: 'Agresivo', desc: '+42% pase · +riesgo/goma' },
];

const TACTICAL_PLANS: Array<{
  id: string;
  label: string;
  desc: string;
  patch: Partial<DriverStrategyCommand>;
}> = [
  {
    id: 'UNDERCUT',
    label: '⚡ Undercut',
    desc: 'Empujar + ERS + Mezcla Rica antes de boxes',
    patch: {
      paceMode: 'PUSH',
      ersMode: 'DEPLOY',
      fuelMode: 'PUSH',
      overtakeMode: 'AGGRESSIVE',
      aeroMode: 'AUTO',
    },
  },
  {
    id: 'FULL_ATTACK',
    label: '🔥 Ataque Total',
    desc: 'Máximo ritmo + Override armado para pasar YA',
    patch: {
      paceMode: 'ATTACK',
      ersMode: 'DEPLOY',
      overrideArmed: true,
      fuelMode: 'PUSH',
      overtakeMode: 'AGGRESSIVE',
      aeroMode: 'AUTO',
    },
  },
  {
    id: 'EXTEND_STINT',
    label: '🧊 Alargar Stint',
    desc: 'Lift & Coast + Conservar + Recarga para 1 parada',
    patch: {
      paceMode: 'CONSERVE',
      ersMode: 'RECHARGE',
      fuelMode: 'SAVE',
      overtakeMode: 'CAREFUL',
      overrideArmed: false,
    },
  },
  {
    id: 'CRUISE',
    label: '⚖️ Crucero Óptimo',
    desc: 'Equilibrio seguro para consolidar posición',
    patch: {
      paceMode: 'NEUTRAL',
      ersMode: 'BALANCED',
      fuelMode: 'BALANCED',
      overtakeMode: 'BALANCED',
      aeroMode: 'AUTO',
      overrideArmed: false,
    },
  },
];

const COMPOUNDS: TyreCompound[] = ['SOFT', 'MEDIUM', 'HARD', 'INTER', 'WET'];

const PACE_PILLS: Array<{ id: PaceMode; short: string; tone: string; title: string }> = [
  { id: 'CONSERVE', short: 'Cons', tone: 'tone-cool', title: 'Conservar: -28% desgaste · enfría goma' },
  { id: 'NEUTRAL', short: 'Neut', tone: 'tone-neutral', title: 'Neutro: ritmo equilibrado base' },
  { id: 'PUSH', short: 'Emp', tone: 'tone-push', title: 'Empujar: -0.44s/V · +32% desgaste' },
  { id: 'ATTACK', short: 'Ataq', tone: 'tone-attack', title: 'Ataque: -0.76s/V · alto calor térmico' },
];

const ERS_PILLS: Array<{ id: ErsMode; short: string; tone: string; title: string }> = [
  { id: 'RECHARGE', short: 'Rec', tone: 'tone-recharge', title: 'Recarga: +24% batería/V' },
  { id: 'BALANCED', short: 'Bal', tone: 'tone-balanced', title: 'Balance: mantiene carga' },
  { id: 'DEPLOY', short: 'Desp', tone: 'tone-deploy', title: 'Desplegar: -0.48s/V · -20% batería' },
];

export function CompactPitWallDock({
  collapsed = false,
  onToggleCollapsed,
  raceState,
  selectedDriverId,
  mcResult,
  mcLoading,
  onSelectDriver,
  onUpdateCommand,
  onRunMonteCarlo,
  onApplyMonteCarlo,
  onTriggerSafetyCar,
}: CompactPitWallDockProps) {
  const [popover, setPopover] = useState<ActivePopover>(null);

  const playerCars = raceState.cars.filter((c) => c.isPlayer);
  const activeCar =
    playerCars.find((c) => c.driverId === selectedDriverId) ?? playerCars[0];

  if (!activeCar) return null;

  const spec = COMPOUND_SPECS[activeCar.compound];
  const proj = raceState.pitProjections[activeCar.driverId];
  const lifePct = Math.max(0, Math.round(100 - activeCar.tyreWear));
  const nearCliff = activeCar.tyreWear >= spec.cliffWear - 8;
  const isOverheating = activeCar.tyreTemp > spec.optTempMax;
  const fuelMode: FuelMode = activeCar.strategy.fuelMode ?? 'BALANCED';
  const overtakeMode: OvertakeMode = activeCar.strategy.overtakeMode ?? 'BALANCED';
  const teamOrder: TeamOrderMode = activeCar.strategy.teamOrder ?? 'NONE';
  const teammate = playerCars.find((c) => c.driverId !== activeCar.driverId && !c.dnf);

  const tacticsSummary =
    teamOrder === 'SWAP'
      ? 'Swap'
      : teamOrder === 'HOLD_UP'
        ? 'Retener'
        : fuelMode === 'PUSH'
          ? 'M. Rica'
          : fuelMode === 'SAVE'
            ? 'Ahorro'
            : overtakeMode === 'AGGRESSIVE'
              ? 'Agresivo'
              : overtakeMode === 'CAREFUL'
                ? 'Cuidado'
                : 'Planes';
  const tacticsHighlight =
    teamOrder !== 'NONE' || fuelMode !== 'BALANCED' || overtakeMode !== 'BALANCED';

  const toggle = (key: Exclude<ActivePopover, null>) => {
    setPopover((prev) => (prev === key ? null : key));
  };

  if (collapsed) {
    return (
      <div className="pitwall-dock-layer">
        <button
          type="button"
          className="dock-collapsed-tab"
          onClick={onToggleCollapsed}
          aria-expanded={false}
          title="Mostrar herramientas de carrera"
        >
          <Wrench size={13} />
          <span className="dct-label">Herramientas</span>
          {playerCars.map((c) => (
            <span key={c.driverId} className="dct-driver" style={{ borderColor: c.teamColor }}>
              {c.dnf ? 'OUT' : `P${c.position}`} <b>{c.code}</b>
            </span>
          ))}
          {activeCar.strategy.pitRequested && <em className="dct-flag">BOX</em>}
          <ChevronUp size={14} />
        </button>
      </div>
    );
  }

  return (
    <div className="pitwall-dock-layer">
      {/* Contextual Floating Popover Above Dock (only shown when a pill is tapped) */}
      {popover && (
        <div
          className={`dock-popover ${
            popover === 'MONTE_CARLO' || popover === 'TELEMETRY' || popover === 'FEED'
              ? 'dock-popover-wide'
              : 'dock-popover-compact'
          }`}
          role="dialog"
          aria-label="Panel táctico contextual"
        >
          <div className="popover-top-bar">
            <span className="popover-driver-tag">
              <i style={{ backgroundColor: activeCar.teamColor }} />
              P{activeCar.position} {activeCar.code} · {Math.round(activeCar.speedKmh)} km/h ·{' '}
              {Math.round(activeCar.tyreTemp)}°C ({lifePct}%)
            </span>
            <button
              type="button"
              className="popover-close-btn"
              onClick={() => setPopover(null)}
              aria-label="Cerrar panel"
            >
              <X size={15} />
            </button>
          </div>

          {popover === 'PACE' && (
            <div className="pop-content">
              <div className="pop-stats-strip">
                <span>
                  Compuesto: <b style={{ color: spec.color }}>{spec.label}</b>
                </span>
                <span>
                  Mecánico: <b>{activeCar.tyreMechanicalDeg.toFixed(0)}%</b> · Térmico:{' '}
                  <b>{activeCar.tyreThermalDeg.toFixed(0)}%</b>
                </span>
                <span>
                  Combustible: <b>{activeCar.fuelKg.toFixed(1)} kg</b>
                </span>
              </div>
              <div className="pop-option-grid-2">
                {PACE_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    className={`pop-choice-btn ${
                      activeCar.strategy.paceMode === opt.id ? 'active' : ''
                    }`}
                    onClick={() => onUpdateCommand(activeCar.driverId, { paceMode: opt.id })}
                  >
                    <strong>{opt.label}</strong>
                    <small>{opt.desc}</small>
                  </button>
                ))}
              </div>
              <div className="pop-rookie-tip">
                💡 <b>Tip novato:</b> Ventana ideal de {spec.label}: {spec.optTempMin}–{spec.optTempMax}°C.
                Si pasa de {spec.optTempMax}°C o baja del {100 - spec.cliffWear}% de vida, usa <b>Conservar</b> o para en boxes.
              </div>
            </div>
          )}

          {popover === 'ERS' && (
            <div className="pop-content">
              <div className="pop-battery-head">
                <span>
                  Batería MGU-K 350kW: <strong>{Math.round(activeCar.batteryPct)}%</strong>
                </span>
                <small>
                  {activeCar.overrideAvailable
                    ? 'Rival a <1.0s — Override LISTO'
                    : 'Acércate a <1.0s para activar Override'}
                </small>
              </div>
              <div className="battery-bar-wrap">
                <div
                  className="battery-bar-fill"
                  style={{
                    width: `${Math.round(activeCar.batteryPct)}%`,
                    backgroundColor: activeCar.overrideActive ? '#38bdf8' : '#22c55e',
                  }}
                />
              </div>
              <div className="pop-option-grid-3">
                {ERS_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    className={`pop-choice-btn ${
                      activeCar.strategy.ersMode === opt.id ? 'active' : ''
                    }`}
                    onClick={() => onUpdateCommand(activeCar.driverId, { ersMode: opt.id })}
                  >
                    <strong>{opt.label}</strong>
                    <small>{opt.desc}</small>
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
                <Zap size={15} />
                <span>
                  {activeCar.overrideActive
                    ? 'OVERRIDE 350kW DESPLEGANDO'
                    : activeCar.strategy.overrideArmed
                      ? 'OVERRIDE ARMADO (Click para desarmar)'
                      : 'ARMAR BOTÓN OVERRIDE 350kW'}
                </span>
              </button>
              <div className="pop-rookie-tip">
                💡 <b>Tip novato:</b> Deja en <b>Balance</b>, recarga si baja de 25% y arma{' '}
                <b>Override</b> solo cuando estés a menos de 1.0s para adelantar en la recta.
              </div>
            </div>
          )}

          {popover === 'AERO' && (
            <div className="pop-content">
              <div className="pop-stats-strip">
                <span>
                  Estado en pista: <b>Modo {activeCar.activeAero}</b>
                </span>
                <span>
                  Humedad pista: <b>{Math.round(raceState.trackWetness)}%</b>
                </span>
              </div>
              <div className="pop-option-grid-3">
                {AERO_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    className={`pop-choice-btn ${
                      activeCar.strategy.aeroMode === opt.id ? 'active-cyan' : ''
                    }`}
                    onClick={() => onUpdateCommand(activeCar.driverId, { aeroMode: opt.id })}
                  >
                    <strong>{opt.label}</strong>
                    <small>{opt.desc}</small>
                  </button>
                ))}
              </div>
              <div className="pop-rookie-tip">
                💡 <b>Tip novato:</b> Recomendado dejar en <b>AUTO Z/X</b>. Forzar Modo X en curvas
                o lluvia quema las gomas y te hace perder casi 1 segundo por vuelta.
              </div>
            </div>
          )}

          {popover === 'TACTICS' && (
            <div className="pop-content pop-tactics-content">
              <div className="tactics-section-label">
                <span>Planes Tácticos 1-Clic (configuran ritmo + ERS + combustible + duelos)</span>
              </div>
              <div className="tactics-plan-grid">
                {TACTICAL_PLANS.map((plan) => (
                  <button
                    key={plan.id}
                    type="button"
                    className="pop-choice-btn tactics-plan-btn"
                    onClick={() => {
                      onUpdateCommand(activeCar.driverId, plan.patch);
                      setPopover(null);
                    }}
                  >
                    <strong>{plan.label}</strong>
                    <small>{plan.desc}</small>
                  </button>
                ))}
              </div>

              <div className="tactics-section-label">
                <span>
                  <Fuel size={12} /> Mezcla de Combustible
                </span>
                <b className={activeCar.fuelKg < 4 ? 'text-danger' : ''}>
                  {activeCar.fuelKg.toFixed(1)} kg restantes
                </b>
              </div>
              <div className="pop-option-grid-3">
                {FUEL_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    className={`pop-choice-btn ${fuelMode === opt.id ? 'active-cyan' : ''}`}
                    onClick={() => onUpdateCommand(activeCar.driverId, { fuelMode: opt.id })}
                  >
                    <strong>{opt.label}</strong>
                    <small>{opt.desc}</small>
                  </button>
                ))}
              </div>

              <div className="tactics-section-label">
                <span>
                  <Swords size={12} /> Actitud de Adelantamiento
                </span>
              </div>
              <div className="pop-option-grid-3">
                {OVERTAKE_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    className={`pop-choice-btn ${overtakeMode === opt.id ? 'active' : ''}`}
                    onClick={() => onUpdateCommand(activeCar.driverId, { overtakeMode: opt.id })}
                  >
                    <strong>{opt.label}</strong>
                    <small>{opt.desc}</small>
                  </button>
                ))}
              </div>

              <div className="tactics-section-label">
                <span>
                  <Users size={12} /> Órdenes de Equipo ({activeCar.code}
                  {teammate ? ` ↔ ${teammate.code}` : ''})
                </span>
              </div>
              <div className="pop-option-grid-3 team-order-row">
                <button
                  type="button"
                  className={`pop-choice-btn ${teamOrder === 'NONE' ? 'active-cyan' : ''}`}
                  onClick={() => onUpdateCommand(activeCar.driverId, { teamOrder: 'NONE' })}
                >
                  <strong>Libre</strong>
                  <small>Correr normal</small>
                </button>
                <button
                  type="button"
                  disabled={!teammate || activeCar.dnf}
                  className={`pop-choice-btn ${teamOrder === 'SWAP' ? 'active' : ''}`}
                  onClick={() =>
                    onUpdateCommand(activeCar.driverId, {
                      teamOrder: teamOrder === 'SWAP' ? 'NONE' : 'SWAP',
                    })
                  }
                >
                  <strong>Swap</strong>
                  <small>{teammate ? `Ceder a ${teammate.code}` : 'Sin compañero'}</small>
                </button>
                <button
                  type="button"
                  disabled={activeCar.dnf}
                  className={`pop-choice-btn ${teamOrder === 'HOLD_UP' ? 'active' : ''}`}
                  onClick={() =>
                    onUpdateCommand(activeCar.driverId, {
                      teamOrder: teamOrder === 'HOLD_UP' ? 'NONE' : 'HOLD_UP',
                    })
                  }
                >
                  <strong>Retener</strong>
                  <small>Frena rivales detrás</small>
                </button>
              </div>

              <div className="pop-rookie-tip">
                💡 <b>Tip de Muro:</b> Usa <b>Undercut</b> 2 vueltas antes de parar en boxes,{' '}
                <b>Swap</b> si tu 2º piloto viene con gomas nuevas, y <b>Retener</b> con tu otro auto
                para abrir hueco al líder.
              </div>
            </div>
          )}

          {popover === 'PIT' && (
            <div className="pop-content">
              {proj && (
                <div className="pop-stats-strip">
                  <span className={`proj-pill ${proj.inTraffic ? 'proj-traffic' : 'proj-clean'}`}>
                    Salida Box Est.: <b>P{proj.predictedPosition}</b> (-{proj.estimatedPitLossSec}s)
                  </span>
                  <span>
                    Delante: <b>{proj.carAheadCode ?? 'Líder'}</b>
                    {proj.gapToAheadSec !== null ? ` (+${proj.gapToAheadSec.toFixed(1)}s)` : ''}
                  </span>
                  {proj.inTraffic && (
                    <span className="proj-warn-txt">
                      <AlertTriangle size={12} /> Tráfico
                    </span>
                  )}
                </div>
              )}
              <div className="compound-picker">
                {COMPOUNDS.map((c) => {
                  const s = COMPOUND_SPECS[c];
                  const selected = activeCar.strategy.nextCompound === c;
                  const nextSet = bestSetOf(activeCar, c);
                  return (
                    <button
                      key={c}
                      type="button"
                      className={`comp-btn ${selected ? 'selected' : ''}`}
                      style={
                        selected ? { borderColor: s.color, backgroundColor: `${s.color}22` } : undefined
                      }
                      onClick={() => onUpdateCommand(activeCar.driverId, { nextCompound: c })}
                    >
                      <span className="comp-ring" style={{ borderColor: s.color, color: s.color }}>
                        {s.shortLabel}
                      </span>
                      <small>
                        {c === 'SOFT'
                          ? 'Blando'
                          : c === 'MEDIUM'
                            ? 'Medio'
                            : c === 'HARD'
                              ? 'Duro'
                              : c === 'INTER'
                                ? 'Inter'
                                : 'Lluvia'}
                      </small>
                      {nextSet && (
                        <small className="comp-wear">
                          {isNewSet(nextSet) ? 'nueva' : `usada ${Math.round(nextSet.wear)}%`}
                        </small>
                      )}
                    </button>
                  );
                })}
              </div>
              <button
                type="button"
                className={`btn-pit-call ${activeCar.strategy.pitRequested ? 'cancel' : ''}`}
                disabled={activeCar.inPitLane || activeCar.dnf || raceState.status === 'FINISHED'}
                onClick={() =>
                  onUpdateCommand(activeCar.driverId, {
                    pitRequested: !activeCar.strategy.pitRequested,
                  })
                }
              >
                {activeCar.dnf
                  ? 'AUTO RETIRADO (DNF)'
                  : activeCar.inPitLane
                    ? `EN BOXES (${activeCar.pitTimer.toFixed(1)}s)...`
                    : activeCar.strategy.pitRequested
                      ? `CANCELAR BOX (${COMPOUND_SPECS[activeCar.strategy.nextCompound].shortLabel})`
                      : (activeCar.damage ?? 0) >= 15
                        ? `BOX + REPARAR ALERÓN (+5.5s) — ${COMPOUND_SPECS[activeCar.strategy.nextCompound].shortLabel}`
                        : `LLAMAR A BOXES — ${COMPOUND_SPECS[activeCar.strategy.nextCompound].label.toUpperCase()}`}
              </button>
              <div className="pop-rookie-tip">
                💡 <b>Tip novato:</b> Al parar perderás ~21s (es normal bajar puestos temporalmente).
                Si hay <b>Safety Car / VSC</b> ahorras casi 10s. Con humedad ≥20% usa <b>Inter</b> y ≥54% <b>Lluvia</b>.
              </div>
            </div>
          )}

          {popover === 'MONTE_CARLO' && (
            <div className="pop-scroll-body">
              <RivalWatch race={raceState} car={activeCar} />
              <MonteCarloPanel
                result={mcResult}
                loading={mcLoading}
                onRunSimulation={onRunMonteCarlo}
                onApplyRecommendation={(c, pitNow) => {
                  onApplyMonteCarlo(c, pitNow);
                  setPopover(null);
                }}
              />
            </div>
          )}

          {popover === 'TELEMETRY' && (
            <div className="pop-scroll-body">
              <TelemetryPanel raceState={raceState} selectedDriverId={selectedDriverId} />
            </div>
          )}

          {popover === 'FEED' && (
            <div className="pop-scroll-body">
              <RaceControlFeed
                raceState={raceState}
                onTriggerSafetyCar={onTriggerSafetyCar}
              />
            </div>
          )}
        </div>
      )}

      {/* Compact 2-Row Bottom Command Bar (Zero horizontal scroll, instant 1-click access) */}
      <div className="compact-command-bar" role="toolbar" aria-label="Controles rápidos del Muro de Boxes">
        {onToggleCollapsed && (
          <button
            type="button"
            className="dock-hide-handle"
            onClick={() => {
              setPopover(null);
              onToggleCollapsed();
            }}
            aria-expanded={true}
            title="Ocultar herramientas de carrera"
          >
            <ChevronDown size={13} />
            <span>Ocultar</span>
          </button>
        )}
        {/* Row 1: Driver selector + Live Vitals + Analytics Popovers */}
        <div className="dock-top-row">
          <div className="dock-drivers">
            {playerCars.map((c) => {
              const cSpec = COMPOUND_SPECS[c.compound];
              const active = c.driverId === activeCar.driverId;
              const dmg = Math.round(c.damage ?? 0);
              const order = c.strategy.teamOrder ?? 'NONE';
              return (
                <button
                  key={c.driverId}
                  type="button"
                  className={`dock-driver-chip ${active ? 'active' : ''}`}
                  style={active ? { borderColor: c.teamColor } : undefined}
                  onClick={() => onSelectDriver(c.driverId)}
                >
                  <span className="ddc-pos">{c.dnf ? 'OUT' : `P${c.position}`}</span>
                  <strong>{c.code}</strong>
                  {c.dnf ? (
                    <span className="ddc-tyre" style={{ color: '#f87171' }}>
                      DNF
                    </span>
                  ) : (
                    <span className="ddc-tyre" style={{ color: cSpec.color }}>
                      {cSpec.shortLabel} {Math.max(0, Math.round(100 - c.tyreWear))}%
                    </span>
                  )}
                  {!c.dnf && dmg >= 15 && (
                    <em className="dp-box-flag" style={{ background: '#f59e0b', color: '#090c12' }}>
                      ⚠{dmg}%
                    </em>
                  )}
                  {!c.dnf && order !== 'NONE' && (
                    <em className="dp-box-flag" style={{ background: '#38bdf8', color: '#090c12' }}>
                      {order === 'SWAP' ? 'SWAP' : 'HOLD'}
                    </em>
                  )}
                  {!c.dnf && c.strategy.pitRequested && <em className="dp-box-flag">BOX</em>}
                </button>
              );
            })}
          </div>

          <div className="dock-vitals hide-md">
            <span>
              <Gauge size={12} /> {Math.round(activeCar.speedKmh)} <small>km/h</small>
            </span>
            <span className={isOverheating ? 'text-danger' : nearCliff ? 'text-amber' : ''}>
              {Math.round(activeCar.tyreTemp)}°C
            </span>
            <span className={activeCar.fuelKg < 4 ? 'text-danger' : ''}>
              <Fuel size={11} /> {activeCar.fuelKg.toFixed(1)} <small>kg</small>
            </span>
          </div>

          <div className="dock-analytics">
            <button
              type="button"
              className={`dock-icon-pill ${popover === 'MONTE_CARLO' ? 'open' : ''}`}
              onClick={() => toggle('MONTE_CARLO')}
              title="Predictor Monte Carlo"
            >
              <Cpu size={13} />
              <span>Estrategia</span>
            </button>
            <button
              type="button"
              className={`dock-icon-pill ${popover === 'TELEMETRY' ? 'open' : ''}`}
              onClick={() => toggle('TELEMETRY')}
              title="Telemetría uPlot en vivo"
            >
              <Activity size={13} />
              <span>Datos</span>
            </button>
            <button
              type="button"
              className={`dock-icon-pill ${popover === 'FEED' ? 'open' : ''}`}
              onClick={() => toggle('FEED')}
              title="Clima y Radio de Boxes"
            >
              <Radio size={13} />
              <span>Clima</span>
            </button>
          </div>
        </div>

        {/* Row 2: All Strategy Controls Visible Simultaneously (1-Click Ritmo, ERS, OVR + Quick Triggers) */}
        <div className="dock-strategy-row">
          {/* Ritmo Inline Segmented Group */}
          <div className={`dock-seg-group dock-seg-pace ${popover === 'PACE' ? 'open' : ''} ${nearCliff || isOverheating ? 'seg-warn' : ''}`}>
            <button
              type="button"
              className="dock-seg-head"
              onClick={() => toggle('PACE')}
              title="Abrir detalles de Ritmo y degradación de neumáticos"
            >
              <span className="dsh-label">
                <Flame size={11} />
                <span>Ritmo</span>
              </span>
              <b className={isOverheating ? 'text-danger' : nearCliff ? 'text-amber' : ''}>
                {lifePct}%
              </b>
            </button>
            <div className="dock-seg-btns cols-4">
              {PACE_PILLS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  title={opt.title}
                  className={`dock-seg-btn ${opt.tone} ${activeCar.strategy.paceMode === opt.id ? 'active' : ''}`}
                  onClick={() => onUpdateCommand(activeCar.driverId, { paceMode: opt.id })}
                >
                  {opt.short}
                </button>
              ))}
            </div>
          </div>

          {/* ERS Inline Segmented Group */}
          <div className={`dock-seg-group dock-seg-ers ${popover === 'ERS' ? 'open' : ''}`}>
            <button
              type="button"
              className="dock-seg-head"
              onClick={() => toggle('ERS')}
              title="Abrir detalles de batería MGU-K y ERS"
            >
              <span className="dsh-label">
                <BatteryCharging size={11} />
                <span>ERS</span>
              </span>
              <span className="dsh-bat-wrap">
                <span className="dock-mini-bat" aria-hidden="true">
                  <i
                    style={{
                      width: `${Math.round(activeCar.batteryPct)}%`,
                      backgroundColor: activeCar.overrideActive ? '#38bdf8' : activeCar.batteryPct < 20 ? '#f59e0b' : '#22c55e',
                    }}
                  />
                </span>
                <b>{Math.round(activeCar.batteryPct)}%</b>
              </span>
            </button>
            <div className="dock-seg-btns cols-3">
              {ERS_PILLS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  title={opt.title}
                  className={`dock-seg-btn ${opt.tone} ${activeCar.strategy.ersMode === opt.id ? 'active' : ''}`}
                  onClick={() => onUpdateCommand(activeCar.driverId, { ersMode: opt.id })}
                >
                  {opt.short}
                </button>
              ))}
            </div>
          </div>

          {/* 1-Click Override Toggle */}
          <button
            type="button"
            className={`dock-quick-btn dock-ovr-btn ${
              activeCar.overrideActive
                ? 'ovr-firing'
                : activeCar.strategy.overrideArmed
                  ? 'ovr-armed'
                  : activeCar.overrideAvailable
                    ? 'ovr-ready'
                    : ''
            }`}
            onClick={() =>
              onUpdateCommand(activeCar.driverId, {
                overrideArmed: !activeCar.strategy.overrideArmed,
              })
            }
            title={
              activeCar.overrideAvailable
                ? 'Rival a <1.0s — Click para armar/desarmar Override 350kW'
                : 'Arma Override 350kW para desplegar automáticamente al estar a <1.0s'
            }
          >
            <Zap size={13} />
            <div className="dp-txt">
              <small>OVR 350kW</small>
              <strong>
                {activeCar.overrideActive
                  ? 'ACTIVO'
                  : activeCar.strategy.overrideArmed
                    ? 'ARMADO'
                    : activeCar.overrideAvailable
                      ? 'LISTO'
                      : 'OFF'}
              </strong>
            </div>
          </button>

          {/* Tactics Popover Trigger */}
          <button
            type="button"
            className={`dock-quick-btn ${popover === 'TACTICS' ? 'open' : ''} ${
              tacticsHighlight ? 'pill-ovr' : ''
            }`}
            onClick={() => toggle('TACTICS')}
            title="Planes 1-clic, Combustible, Duelos y Órdenes de Equipo"
          >
            <SlidersHorizontal size={13} />
            <div className="dp-txt">
              <small>Táctica</small>
              <strong>{tacticsSummary}</strong>
            </div>
          </button>

          {/* Aero 26 Popover Trigger */}
          <button
            type="button"
            className={`dock-quick-btn ${popover === 'AERO' ? 'open' : ''}`}
            onClick={() => toggle('AERO')}
            title="Aero Activa Z/X 2026"
          >
            <Wind size={13} />
            <div className="dp-txt">
              <small>Aero 26</small>
              <strong>
                {activeCar.strategy.aeroMode === 'AUTO'
                  ? `Auto (${activeCar.activeAero})`
                  : activeCar.strategy.aeroMode === 'X_MODE'
                    ? 'Modo X'
                    : 'Modo Z'}
              </strong>
            </div>
          </button>

          {/* Pit Stop Popover Trigger */}
          <button
            type="button"
            className={`dock-quick-btn dock-pit-btn ${popover === 'PIT' ? 'open' : ''} ${
              activeCar.strategy.pitRequested ? 'pill-pit-armed' : nearCliff ? 'pill-warn' : ''
            }`}
            onClick={() => toggle('PIT')}
            title="Elegir compuesto y llamar a boxes"
          >
            <Wrench size={13} />
            <div className="dp-txt">
              <small>Boxes{proj ? ` →P${proj.predictedPosition}` : ''}</small>
              <strong>
                {activeCar.strategy.pitRequested
                  ? `BOX (${COMPOUND_SPECS[activeCar.strategy.nextCompound].shortLabel})`
                  : 'Parada'}
              </strong>
            </div>
          </button>
        </div>
      </div>
    </div>
  );
}
