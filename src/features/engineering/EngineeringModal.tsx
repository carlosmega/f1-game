import {
  CheckCircle2,
  Coins,
  Eye,
  FlaskConical,
  Gauge,
  Sparkles,
  Timer,
  TrendingUp,
  Wind,
  Wrench,
  X,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { CIRCUITS } from '../../domain/circuits/circuits';
import {
  canAffordUpgrade,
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
  const previewGainSec = previewTarget
    ? Number((previewSim.projectedLapTimeSec - currentSim.projectedLapTimeSec).toFixed(3))
    : 0;

  const isPreviewing = previewTarget !== null;
  const specVersion = `26.${engineering.totalUpgradesInstalled}`;
  const flowSpeedSec = Math.max(0.55, 1.45 - activeSim.projectedTopSpeedKmh / 480);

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

              {/* Animated Wind Tunnel Airflow SVG */}
              <div className="wind-tunnel-stage">
                <svg viewBox="0 0 460 155" className="wind-tunnel-svg" aria-label="Flujo aerodinámico del túnel de viento">
                  <defs>
                    <linearGradient id="wtFlowCyan" x1="0" y1="0" x2="1" y2="0">
                      <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.1" />
                      <stop offset="45%" stopColor="#38bdf8" stopOpacity="0.88" />
                      <stop offset="100%" stopColor={activeSim.dragIndex > 62 ? '#f59e0b' : '#22c55e'} stopOpacity="0.35" />
                    </linearGradient>
                    <linearGradient id="wtFloorGlow" x1="0" y1="0" x2="1" y2="0">
                      <stop offset="0%" stopColor="#22c55e" stopOpacity="0" />
                      <stop offset="50%" stopColor="#22c55e" stopOpacity="0.45" />
                      <stop offset="100%" stopColor="#38bdf8" stopOpacity="0" />
                    </linearGradient>
                  </defs>

                  {/* Tunnel grid lines */}
                  <line x1="12" y1="132" x2="448" y2="132" stroke="rgba(148,163,184,0.28)" strokeWidth="1.5" />
                  <rect x="90" y="126" width="245" height="6" fill="url(#wtFloorGlow)" />

                  {/* Animated aerodynamic streamlines reacting to wing setup */}
                  {[
                    `M 10 34 Q 145 ${30 - engineering.setup.wingSetup * 2} 245 ${42 - engineering.setup.wingSetup * 2} T 450 ${28 - engineering.setup.wingSetup * 4}`,
                    `M 10 56 Q 130 50 225 ${54 - engineering.setup.wingSetup * 1.5} T 450 ${44 - engineering.setup.wingSetup * 3}`,
                    `M 10 78 Q 115 76 198 62 T 345 ${60 - engineering.setup.wingSetup * 2} T 450 ${58 - engineering.setup.wingSetup * 2}`,
                    `M 10 98 Q 105 96 168 82 T 335 76 T 450 ${76 - engineering.setup.wingSetup * 2}`,
                    `M 10 116 Q 110 118 210 120 T 355 112 T 450 98`,
                  ].map((d, idx) => (
                    <path
                      key={idx}
                      d={d}
                      fill="none"
                      stroke="url(#wtFlowCyan)"
                      strokeWidth={idx === 2 || idx === 3 ? 2.2 : 1.5}
                      strokeDasharray="18 14"
                      className="wt-streamline"
                      style={{ animationDuration: `${flowSpeedSec + idx * 0.08}s` }}
                    />
                  ))}

                  {/* Sleek F1 2026 side-profile car silhouette tinted in team colors */}
                  <g transform="translate(86, 56)">
                    {/* Rear Wing (tilts visually with wingSetup!) */}
                    <path
                      d={`M 236 ${14 - engineering.setup.wingSetup * 2} L 266 ${10 - engineering.setup.wingSetup * 3} L 268 38 L 244 40 Z`}
                      fill={team.accentColor}
                      opacity="0.95"
                    />
                    {/* Main chassis & engine cover */}
                    <path
                      d="M 18 58 L 78 44 L 128 32 L 176 22 L 236 32 L 248 56 L 234 66 L 24 66 Z"
                      fill={team.primaryColor}
                      stroke="rgba(255,255,255,0.28)"
                      strokeWidth="1.2"
                    />
                    {/* Halo & cockpit */}
                    <path
                      d="M 118 35 Q 146 18 172 30"
                      fill="none"
                      stroke="#e2e8f0"
                      strokeWidth="3.2"
                      strokeLinecap="round"
                    />
                    {/* Driver helmet */}
                    <circle cx="152" cy="34" r="6.5" fill={team.accentColor} />
                    {/* Accent stripe */}
                    <path d="M 65 54 L 228 46 L 234 54 L 62 60 Z" fill={team.accentColor} opacity="0.9" />
                    {/* Front Wing */}
                    <path d="M 0 62 L 32 56 L 34 67 L 2 69 Z" fill={team.accentColor} />
                    {/* Floor / Venturi underbody */}
                    <rect x="44" y="64" width="178" height="5" rx="2" fill="#0f172a" />
                    {/* Wheels */}
                    <circle cx="58" cy="60" r="16" fill="#111827" stroke="#475569" strokeWidth="3" />
                    <circle cx="58" cy="60" r="7" fill="#1e293b" stroke={team.accentColor} strokeWidth="2" />
                    <circle cx="218" cy="60" r="17" fill="#111827" stroke="#475569" strokeWidth="3" />
                    <circle cx="218" cy="60" r="7.5" fill="#1e293b" stroke={team.accentColor} strokeWidth="2" />
                  </g>
                </svg>

                <div className="wt-hud-pills">
                  <span>
                    Carga Aero: <b>{activeSim.downforceIndex}/100</b>
                  </span>
                  <span>
                    Resistencia (Drag): <b>{activeSim.dragIndex}/100</b>
                  </span>
                  <span>
                    Auto vs Parrilla: <b>P{activeSim.projectedTeamRank}/10</b>
                  </span>
                </div>
              </div>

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
                      onClick={() => onUpdateSetup({ wingSetup: w.val })}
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
