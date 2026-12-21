import {
  CheckCircle2,
  Coins,
  Eye,
  FlaskConical,
  Gauge,
  Pin,
  PinOff,
  Sparkles,
  Timer,
  TrendingUp,
  Wind,
  Wrench,
  X,
} from 'lucide-react';
import { lazy, Suspense, useMemo, useState } from 'react';
import { CIRCUITS } from '../../domain/circuits/circuits';
import { aeroLoadsAt, deriveAeroMetrics, type AeroMetrics } from '../../domain/engineering/aeroMetrics';
import {
  canAffordUpgrade,
  createDefaultEngineeringState,
  developUpgrade,
  normalizeEngineeringState,
  simulateCarOnCircuit,
  UPGRADE_DEPARTMENTS,
} from '../../domain/engineering/engineering';
import { findTeam } from '../../domain/roster/roster';
import type {
  CircuitCarSetup,
  CoolingSetupLevel,
  EngineeringState,
  RaceState,
  Roster,
  UpgradeDepartmentId,
  WingSetupLevel,
} from '../../domain/types';

import type { WindTunnelLayers } from './windTunnel/WindTunnel3D';
import { WindTunnelLab, type WingSweepPoint } from './windTunnel/WindTunnelLab';

// three.js scene: loaded only when the modal opens.
const WindTunnel3D = lazy(() => import('./windTunnel/WindTunnel3D'));

const WING_LEVELS: WingSetupLevel[] = [-2, -1, 0, 1, 2];

interface EngineeringModalProps {
  roster: Roster;
  playerTeamId: string;
  initialCircuitId: string;
  raceStatus: RaceState['status'];
  engineering?: EngineeringState;
  onDevelopUpgrade: (departmentId: UpgradeDepartmentId, useWindTunnelBoost: boolean) => void;
  onUpdateSetup: (patch: Partial<CircuitCarSetup>) => void;
  onApplyAndClose: (circuitId: string) => void;
  onClose: () => void;
}

function formatLapTime(sec: number): string {
  const mins = Math.floor(sec / 60);
  const rem = sec - mins * 60;
  return `${mins}:${rem < 10 ? '0' : ''}${rem.toFixed(2)}`;
}

const WING_OPTIONS: Array<{ val: WingSetupLevel; label: string; short: string }> = [
  { val: -2, label: 'Muy Baja', short: '-2' },
  { val: -1, label: 'Baja', short: '-1' },
  { val: 0, label: 'Media', short: '0' },
  { val: 1, label: 'Alta', short: '+1' },
  { val: 2, label: 'Máxima', short: '+2' },
];

const COOLING_OPTIONS: Array<{ val: CoolingSetupLevel; label: string; desc: string }> = [
  { val: -1, label: 'Agresiva', desc: '-0.08s/v · +desgaste' },
  { val: 0, label: 'Balanceada', desc: 'Equilibrio base' },
  { val: 1, label: 'Alta Refrig.', desc: 'Cuida gomas (-6.5%)' },
];

export function EngineeringModal({
  roster,
  playerTeamId,
  initialCircuitId,
  raceStatus,
  engineering: rawEngineering,
  onDevelopUpgrade,
  onUpdateSetup,
  onApplyAndClose,
  onClose,
}: EngineeringModalProps) {
  const engineering = useMemo(() => normalizeEngineeringState(rawEngineering), [rawEngineering]);
  const [circuitId, setCircuitId] = useState(initialCircuitId);
  const [previewTarget, setPreviewTarget] = useState<{
    dept: UpgradeDepartmentId;
    boost: boolean;
  } | null>(null);

  const team = useMemo(() => findTeam(roster, playerTeamId), [roster, playerTeamId]);
  // Tunnel desk: fan speed and visible layers are tunnel-only; the wing is the real setup.
  const [airSpeedKmh, setAirSpeedKmh] = useState(250);
  const [layers, setLayers] = useState<WindTunnelLayers>({ smoke: true, lines: true, forces: true });
  const [previousWing, setPreviousWing] = useState<WingSetupLevel | null>(null);
  // The 3D view stays pinned at the top while the player scrolls through the controls.
  const [tunnelPinned, setTunnelPinned] = useState(true);
  const changeWing = (w: WingSetupLevel) => {
    if (w === engineering.setup.wingSetup) return;
    setPreviousWing(engineering.setup.wingSetup);
    onUpdateSetup({ wingSetup: w });
  };

  // Build simulated state (either current installed state, or a "what-if" preview of an upgrade)
  const simulatedEngineering = useMemo(() => {
    if (!previewTarget) return engineering;
    const prev = engineering.upgrades[previewTarget.dept];
    if (prev.level >= 5) return engineering;
    // Preview directly even if budget is low so players can compare before saving up
    return {
      ...engineering,
      upgrades: {
        ...engineering.upgrades,
        [previewTarget.dept]: {
          level: prev.level + 1,
          windTunnelBoosted: prev.windTunnelBoosted + (previewTarget.boost ? 1 : 0),
        },
      },
    };
  }, [engineering, previewTarget]);

  const currentSim = useMemo(
    () =>
      simulateCarOnCircuit({
        roster,
        playerTeamId,
        circuitId,
        engineering,
      }),
    [roster, playerTeamId, circuitId, engineering]
  );

  const previewSim = useMemo(
    () =>
      simulateCarOnCircuit({
        roster,
        playerTeamId,
        circuitId,
        engineering: simulatedEngineering,
      }),
    [roster, playerTeamId, circuitId, simulatedEngineering]
  );

  const activeSim = previewTarget ? previewSim : currentSim;
  const activeEngineering = previewTarget ? simulatedEngineering : engineering;

  // Reference for the metric deltas: the installed car while previewing an upgrade, otherwise
  // the car with no upgrades and a neutral setup.
  const baseEngineering = useMemo(() => createDefaultEngineeringState(), []);
  const baseSim = useMemo(
    () => simulateCarOnCircuit({ roster, playerTeamId, circuitId, engineering: baseEngineering }),
    [roster, playerTeamId, circuitId, baseEngineering]
  );
  const activeAero = useMemo(() => deriveAeroMetrics(activeEngineering, activeSim), [activeEngineering, activeSim]);
  const refAero = useMemo(
    () =>
      previewTarget ? deriveAeroMetrics(engineering, currentSim) : deriveAeroMetrics(baseEngineering, baseSim),
    [previewTarget, engineering, currentSim, baseEngineering, baseSim]
  );
  const flow = useMemo(
    () => ({
      downforce: (activeSim.downforceIndex - 25) / 75,
      drag: (activeSim.dragIndex - 20) / 75,
      wing: activeEngineering.setup.wingSetup,
    }),
    [activeSim.downforceIndex, activeSim.dragIndex, activeEngineering.setup.wingSetup]
  );
  const loads = useMemo(() => aeroLoadsAt(activeAero, airSpeedKmh), [activeAero, airSpeedKmh]);
  // Every wing level on this circuit, so the lab can show which one wins and what each step costs.
  const wingSweep = useMemo<WingSweepPoint[]>(
    () =>
      WING_LEVELS.map((w) => {
        const eng = { ...activeEngineering, setup: { ...activeEngineering.setup, wingSetup: w } };
        const sim = simulateCarOnCircuit({ roster, playerTeamId, circuitId, engineering: eng });
        const m = deriveAeroMetrics(eng, sim);
        return {
          wing: w,
          lapTimeSec: sim.projectedLapTimeSec,
          topSpeedKmh: sim.projectedTopSpeedKmh,
          downforceKg250: m.downforceKg250,
          dragKg300: m.dragKg300,
        };
      }),
    [activeEngineering, roster, playerTeamId, circuitId]
  );
  const circuitName = CIRCUITS.find((c) => c.id === circuitId)?.city ?? circuitId;
  const previewGainSec = previewTarget
    ? Number((previewSim.projectedLapTimeSec - currentSim.projectedLapTimeSec).toFixed(3))
    : 0;

  const isPreviewing = previewTarget !== null;
  const specVersion = `26.${engineering.totalUpgradesInstalled}`;

  const handleDevelop = (dept: UpgradeDepartmentId, boost: boolean) => {
    const test = developUpgrade(engineering, dept, boost);
    if (test === engineering) return;
    setPreviewTarget(null);
    onDevelopUpgrade(dept, boost);
  };

  return (
    <div className="modal-backdrop">
      <div className="eng-modal" role="dialog" aria-label="Ingeniería I+D y Túnel de Viento">
        {/* Header */}
        <div className="modal-head">
          <div>
            <span className="kicker-tag">
              FÁBRICA F1 2026 · {team.name.toUpperCase()} · SPEC {specVersion}
            </span>
            <h2>Ingeniería, I+D y Túnel de Viento</h2>
          </div>

          <div className="eng-resources">
            <div className="eng-res-pill res-budget" title="Presupuesto disponible para mejoras (ganas más tras cada carrera)">
              <Coins size={14} />
              <div>
                <small>Presupuesto</small>
                <strong>${engineering.budgetM.toFixed(1)}M</strong>
              </div>
            </div>
            <div className="eng-res-pill res-tunnel" title="Horas de Túnel de Viento FIA (ATR) para calibrar aerodinámica">
              <Wind size={14} />
              <div>
                <small>Túnel ATR</small>
                <strong>{engineering.windTunnelHours}h</strong>
              </div>
            </div>
            <div className="eng-res-pill res-spec" title="Total de paquetes evolutivos instalados en el monoplaza">
              <FlaskConical size={14} />
              <div>
                <small>Evoluciones</small>
                <strong>{engineering.totalUpgradesInstalled}/25</strong>
              </div>
            </div>
            <button type="button" className="btn-icon-close" onClick={onClose} aria-label="Cerrar">
              <X size={18} />
            </button>
          </div>
        </div>

        {/* Main 2-column body */}
        <div className="eng-grid">
          {/* LEFT: Wind Tunnel Visualizer + Circuit Simulator + Free Setup */}
          <div className="eng-left-col">
            <div className="eng-card">
              <div className="eng-card-head">
                <span>
                  <Wind size={14} /> Simulador de Túnel de Viento (CFD)
                </span>
                {isPreviewing && (
                  <button
                    type="button"
                    className="eng-preview-badge"
                    onClick={() => setPreviewTarget(null)}
                  >
                    <Eye size={12} /> Previsualizando mejora ({previewGainSec.toFixed(2)}s/v) · Quitar
                  </button>
                )}
              </div>

              {/* Circuit Selector */}
              <div className="eng-circuit-tabs">
                {CIRCUITS.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    className={c.id === circuitId ? 'active' : ''}
                    onClick={() => setCircuitId(c.id)}
                  >
                    {c.flag} {c.city}
                  </button>
                ))}
              </div>
            </div>

            {/* 3D wind tunnel: pinned (sticky) so it stays in view while the values below change */}
            <div className={`wind-tunnel-stage wt-3d${tunnelPinned ? ' wt-pinned' : ''}`}>
              <Suspense fallback={<div className="wt-3d-loading">Encendiendo túnel…</div>}>
                <WindTunnel3D
                  team={team}
                  flow={flow}
                  airSpeedKmh={airSpeedKmh}
                  highlight={previewTarget?.dept ?? null}
                  loads={loads}
                  layers={layers}
                />
              </Suspense>
              <div className="wt-hud" aria-hidden="true">
                <span>
                  <b>{airSpeedKmh}</b> km/h
                </span>
                <span className="wt-hud-down" title="Carga en el eje delantero">↓ Del {loads.frontKg}</span>
                <span className="wt-hud-down" title="Carga en el eje trasero">↓ Tras {loads.rearKg}</span>
                <span className="wt-hud-drag" title="Resistencia al avance">→ {loads.dragKg} kg</span>
              </div>
              <button
                type="button"
                className="wt-pin-btn"
                onClick={() => setTunnelPinned((p) => !p)}
                aria-pressed={tunnelPinned}
                title={tunnelPinned ? 'Soltar: el túnel se desplaza con la página' : 'Fijar el túnel arriba mientras cambias valores'}
              >
                {tunnelPinned ? <Pin size={12} /> : <PinOff size={12} />}
                <span>{tunnelPinned ? 'Fijo' : 'Fijar'}</span>
              </button>
              <div className="wt-legend">
                <span><i className="wt-dot free" /> Flujo libre</span>
                <span><i className="wt-dot fast" /> Aire acelerado (baja presión)</span>
                <span><i className="wt-dot high" /> Alta presión</span>
                <span><i className="wt-dot wake" /> Estela</span>
              </div>
            </div>

            <div className="eng-card">
              <WindTunnelLab
                wing={engineering.setup.wingSetup}
                onWing={changeWing}
                previousWing={previousWing}
                airSpeedKmh={airSpeedKmh}
                onAirSpeed={setAirSpeedKmh}
                loads={loads}
                frontBalancePct={activeAero.frontBalancePct}
                balanceWindow={activeAero.balanceWindow}
                sweep={wingSweep}
                circuitName={circuitName}
                layers={layers}
                onLayers={setLayers}
              />

              <AeroMetricsTable
                current={activeAero}
                reference={refAero}
                referenceLabel={isPreviewing ? 'vs actual' : 'vs coche base'}
              />

              {/* Telemetry Simulation Results */}
              <div className="eng-sim-metrics">
                <div className="eng-metric-box">
                  <small><Timer size={12} /> Vuelta Simulada</small>
                  <strong>{formatLapTime(activeSim.projectedLapTimeSec)}</strong>
                  <em className={activeSim.lapDeltaSec <= 0 ? 'delta-good' : 'delta-bad'}>
                    {activeSim.lapDeltaSec <= 0 ? '' : '+'}
                    {activeSim.lapDeltaSec.toFixed(2)}s vs base
                  </em>
                </div>
                <div className="eng-metric-box">
                  <small><Gauge size={12} /> Velocidad Punta</small>
                  <strong>{activeSim.projectedTopSpeedKmh} km/h</strong>
                  <em className={activeSim.projectedTopSpeedKmh >= activeSim.baseTopSpeedKmh ? 'delta-good' : 'delta-bad'}>
                    {activeSim.projectedTopSpeedKmh - activeSim.baseTopSpeedKmh >= 0 ? '+' : ''}
                    {activeSim.projectedTopSpeedKmh - activeSim.baseTopSpeedKmh} km/h
                  </em>
                </div>
                <div className="eng-metric-box">
                  <small><TrendingUp size={12} /> Vida Goma Media</small>
                  <strong>~{activeSim.tyreLifeMediumLaps} vueltas</strong>
                  <em className={activeSim.tyreLifeMediumLaps >= activeSim.baseTyreLifeMediumLaps ? 'delta-good' : 'delta-bad'}>
                    {activeSim.tyreLifeMediumLaps - activeSim.baseTyreLifeMediumLaps >= 0 ? '+' : ''}
                    {activeSim.tyreLifeMediumLaps - activeSim.baseTyreLifeMediumLaps}V antes de cliff
                  </em>
                </div>
                <div className="eng-metric-box">
                  <small><Wrench size={12} /> Parada Boxes</small>
                  <strong>{activeSim.pitStopSec.toFixed(2)}s</strong>
                  <em className="delta-neutral">
                    Rank: P{activeSim.baseTeamRank} → P{activeSim.projectedTeamRank}
                  </em>
                </div>
              </div>
            </div>

            {/* Free Pre-Race Circuit Setup */}
            <div className="eng-card">
              <div className="eng-card-head">
                <span>
                  <Wrench size={14} /> Puesta a Punto del Circuito (Gratis)
                </span>
                <span className={`setup-fit-pill fit-${activeSim.setupSuitability.toLowerCase()}`}>
                  {activeSim.setupSuitability === 'OPTIMAL'
                    ? 'Balance Óptimo'
                    : activeSim.setupSuitability === 'GOOD'
                      ? 'Aceptable'
                      : 'Desajustado'}
                </span>
              </div>

              <div className="eng-setup-group">
                <label>Carga Aerodinámica (Alerones)</label>
                <div className="eng-wing-row">
                  {WING_OPTIONS.map((w) => (
                    <button
                      key={w.val}
                      type="button"
                      className={engineering.setup.wingSetup === w.val ? 'active' : ''}
                      onClick={() => changeWing(w.val)}
                    >
                      <b>{w.short}</b>
                      <small>{w.label}</small>
                    </button>
                  ))}
                </div>
              </div>

              <div className="eng-setup-group">
                <label>Refrigeración y Cuidado de Neumáticos</label>
                <div className="eng-cool-row">
                  {COOLING_OPTIONS.map((c) => (
                    <button
                      key={c.val}
                      type="button"
                      className={engineering.setup.coolingSetup === c.val ? 'active' : ''}
                      onClick={() => onUpdateSetup({ coolingSetup: c.val })}
                    >
                      <b>{c.label}</b>
                      <small>{c.desc}</small>
                    </button>
                  ))}
                </div>
              </div>

              <div className="eng-advice-box">
                <p><strong>Ingeniero Jefe:</strong> {activeSim.setupFeedback}</p>
                <p className="eng-advice-sub">{activeSim.aeroRecommendation}</p>
              </div>
            </div>
          </div>

          {/* RIGHT: 5 Upgrade Departments */}
          <div className="eng-right-col">
            <div className="eng-dept-header">
              <h3>Paquetes de Actualización (I+D)</h3>
              <small>
                Usa <b>Simular</b> para ver el efecto en el túnel antes de gastar presupuesto. El modo{' '}
                <b>Túnel Pro</b> usa horas ATR extra para ganar +25% de rendimiento.
              </small>
            </div>

            <div className="eng-dept-list">
              {UPGRADE_DEPARTMENTS.map((dept) => {
                const prog = engineering.upgrades[dept.id];
                const stdCheck = canAffordUpgrade(engineering, dept.id, false);
                const proCheck = canAffordUpgrade(engineering, dept.id, true);
                const maxed = prog.level >= dept.maxLevel;
                const isPrevStd =
                  previewTarget?.dept === dept.id && !previewTarget.boost;
                const isPrevPro =
                  previewTarget?.dept === dept.id && previewTarget.boost;

                return (
                  <div key={dept.id} className={`eng-dept-card ${maxed ? 'maxed' : ''}`}>
                    <div className="edc-top">
                      <div>
                        <strong>{dept.name}</strong>
                        <span className="edc-tag">{dept.tagline}</span>
                      </div>
                      <span className="edc-lvl">
                        Nv. {prog.level}/{dept.maxLevel}
                        {prog.windTunnelBoosted > 0 && (
                          <em title="Mejoras calibradas en Túnel de Viento Pro">
                            {' '}· {prog.windTunnelBoosted} ATR+
                          </em>
                        )}
                      </span>
                    </div>

                    {/* Level segments */}
                    <div className="edc-bars" aria-hidden="true">
                      {Array.from({ length: dept.maxLevel }, (_, idx) => (
                        <span
                          key={idx}
                          className={
                            idx < prog.level
                              ? 'filled'
                              : idx === prog.level && previewTarget?.dept === dept.id
                                ? 'previewing'
                                : ''
                          }
                        />
                      ))}
                    </div>

                    <p className="edc-desc">{dept.description}</p>
                    <p className="edc-tip">💡 {dept.rookieTip}</p>

                    {maxed ? (
                      <div className="edc-max-pill">
                        <CheckCircle2 size={14} /> Desarrollo completo al máximo nivel
                      </div>
                    ) : (
                      <div className="edc-actions">
                        <button
                          type="button"
                          className={`edc-btn-sim ${isPrevStd || isPrevPro ? 'active' : ''}`}
                          onClick={() =>
                            setPreviewTarget(
                              isPrevStd || isPrevPro ? null : { dept: dept.id, boost: true }
                            )
                          }
                          title="Simula el impacto de esta mejora en el túnel sin gastar recursos"
                        >
                          <Eye size={13} />
                          <span>{isPrevStd || isPrevPro ? 'Quit. Sim' : 'Simular'}</span>
                        </button>

                        <button
                          type="button"
                          className="edc-btn-buy"
                          disabled={!stdCheck.ok}
                          title={stdCheck.ok ? 'Fabricar e instalar mejora estándar' : stdCheck.reason}
                          onClick={() => handleDevelop(dept.id, false)}
                        >
                          <strong>Estándar</strong>
                          <small>
                            ${stdCheck.costM.toFixed(1)}M
                            {stdCheck.windTunnelHours > 0 ? ` · ${stdCheck.windTunnelHours}h` : ''}
                          </small>
                        </button>

                        <button
                          type="button"
                          className="edc-btn-pro"
                          disabled={!proCheck.ok}
                          title={
                            proCheck.ok
                              ? 'Calibrar en Túnel de Viento Pro (+25% más ganancia)'
                              : proCheck.reason
                          }
                          onClick={() => handleDevelop(dept.id, true)}
                        >
                          <strong>
                            <Sparkles size={11} /> Túnel Pro +25%
                          </strong>
                          <small>
                            ${proCheck.costM.toFixed(1)}M · {proCheck.windTunnelHours}h
                          </small>
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="eng-footer">
          <span className="eng-footer-note">
            {raceStatus === 'RACING'
              ? 'Carrera en curso: tus nuevas mejoras y puesta a punto se instalarán automáticamente en el próximo GP.'
              : 'Todas las mejoras y la puesta a punto se aplicarán de inmediato al monoplaza en parrilla.'}
          </span>
          <div className="eng-footer-actions">
            <button type="button" className="btn-secondary" onClick={onClose}>
              Cerrar
            </button>
            <button
              type="button"
              className="btn-launch-race"
              onClick={() => onApplyAndClose(circuitId)}
            >
              <CheckCircle2 size={15} />
              {raceStatus === 'RACING'
                ? 'GUARDAR PARA PRÓXIMO GP'
                : 'APLICAR AL AUTO Y VOLVER A PISTA'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

const fmtDelta = (d: number, digits: number) => `${d > 0 ? '+' : ''}${d.toFixed(digits)}`;

/** The aero department's read-out: each figure now, and its change against the reference car. */
function AeroMetricsTable({
  current,
  reference,
  referenceLabel,
}: {
  current: AeroMetrics;
  reference: AeroMetrics;
  referenceLabel: string;
}) {
  const [lo, hi] = current.balanceWindow;
  const balanceOk = current.frontBalancePct >= lo && current.frontBalancePct <= hi;
  const rows: Array<{
    label: string;
    hint: string;
    value: string;
    delta: number;
    digits: number;
    unit: string;
    /** +1 if a higher value is better, -1 if lower is better, 0 if neither. */
    better: 1 | -1 | 0;
  }> = [
    { label: 'Carga 250 km/h', hint: 'Agarre en curva rápida', value: `${current.downforceKg250} kg`, delta: current.downforceKg250 - reference.downforceKg250, digits: 0, unit: ' kg', better: 1 },
    { label: 'Resist. 300 km/h', hint: 'Freno del aire en recta', value: `${current.dragKg300} kg`, delta: current.dragKg300 - reference.dragKg300, digits: 0, unit: ' kg', better: -1 },
    { label: 'Eficiencia L/D', hint: 'Carga por cada kg de resistencia', value: current.efficiency.toFixed(2), delta: current.efficiency - reference.efficiency, digits: 2, unit: '', better: 1 },
    { label: 'Balance delantero', hint: `Ventana ${lo}–${hi} %`, value: `${current.frontBalancePct.toFixed(1)} %`, delta: current.frontBalancePct - reference.frontBalancePct, digits: 1, unit: ' pts', better: 0 },
    { label: 'ClA / CdA', hint: 'Coeficientes × área frontal', value: `${current.clA.toFixed(2)} / ${current.cdA.toFixed(2)} m²`, delta: current.clA - reference.clA, digits: 2, unit: ' ClA', better: 1 },
    { label: 'Potencia contra el aire', hint: 'A 300 km/h', value: `${current.dragPowerKw300} kW`, delta: current.dragPowerKw300 - reference.dragPowerKw300, digits: 0, unit: ' kW', better: -1 },
  ];
  return (
    <div className="wt-metrics" aria-label="Métricas aerodinámicas">
      {rows.map((r) => {
        const tone =
          Math.abs(r.delta) < 10 ** -r.digits / 2 || r.better === 0
            ? 'delta-neutral'
            : r.delta * r.better > 0
              ? 'delta-good'
              : 'delta-bad';
        return (
          <div key={r.label} className="wt-metric">
            <small title={r.hint}>{r.label}</small>
            <strong className={r.label === 'Balance delantero' && !balanceOk ? 'delta-bad' : undefined}>{r.value}</strong>
            <em className={tone}>
              {fmtDelta(r.delta, r.digits)}
              {r.unit} {referenceLabel}
            </em>
          </div>
        );
      })}
    </div>
  );
}
