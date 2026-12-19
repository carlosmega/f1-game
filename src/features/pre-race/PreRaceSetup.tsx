import { Flag, Play, Sparkles, Wind, X } from 'lucide-react';
import { useState } from 'react';
import { CIRCUITS, getCircuitById } from '../../domain/circuits/circuits';
import { COMPOUND_SPECS } from '../../domain/physics/physics';
import { SPRINT_LAPS } from '../../domain/race/raceSimulator';
import { findTeam } from '../../domain/roster/roster';
import type { DifficultyLevel, RaceFormat, Roster, TyreCompound } from '../../domain/types';
import { Garage3D } from '../garage/Garage3D';

interface PreRaceSetupProps {
  roster: Roster;
  initialCircuitId: string;
  initialTeamId: string;
  initialDifficulty?: DifficultyLevel;
  initialRaceFormat?: RaceFormat;
  onStartNewRace: (config: {
    circuitId: string;
    playerTeamId: string;
    forceWeather: 'AUTO' | 'DRY' | 'MIXED' | 'WET';
    startingCompounds: Record<string, TyreCompound>;
    difficulty: DifficultyLevel;
    raceFormat: RaceFormat;
  }) => void;
  onClose?: () => void;
}

const DRY_STARTS: TyreCompound[] = ['SOFT', 'MEDIUM', 'HARD'];

const DIFFICULTY_OPTIONS: Array<{ id: DifficultyLevel; label: string; desc: string }> = [
  { id: 'ROOKIE', label: 'Novato', desc: 'IA más justa y menos desgaste' },
  { id: 'REALISTIC', label: 'Realista', desc: 'Ritmo real F1 2026' },
  { id: 'ELITE', label: 'Élite', desc: 'IA agresiva y estrategia dura' },
];

const FORMAT_OPTIONS: Array<{ id: RaceFormat; label: string; desc: string }> = [
  { id: 'GP', label: 'Gran Premio', desc: 'Distancia completa y 1-2 paradas' },
  { id: 'SPRINT', label: '⚡ Sprint 10V', desc: '10 vueltas rápidas · acción pura' },
];

export function PreRaceSetup({
  initialCircuitId,
  roster,
  initialTeamId,
  initialDifficulty = 'ROOKIE',
  initialRaceFormat = 'GP',
  onStartNewRace,
  onClose,
}: PreRaceSetupProps) {
  const [circuitId, setCircuitId] = useState(initialCircuitId);
  const [teamId, setTeamId] = useState(initialTeamId);
  const [difficulty, setDifficulty] = useState<DifficultyLevel>(initialDifficulty);
  const [raceFormat, setRaceFormat] = useState<RaceFormat>(initialRaceFormat);
  const [weatherMode, setWeatherMode] = useState<'AUTO' | 'DRY' | 'MIXED' | 'WET'>('AUTO');
  const [aeroPreview, setAeroPreview] = useState<'Z' | 'X'>('Z');
  const [driverCompounds, setDriverCompounds] = useState<Record<string, TyreCompound>>({});

  const activeTeams = roster.teams;
  const activeDrivers = roster.drivers;
  const circuit = getCircuitById(circuitId);
  const team = findTeam(roster, teamId);
  const teamDrivers = activeDrivers.filter((d) => d.teamId === teamId);
  const displayLaps = raceFormat === 'SPRINT' ? SPRINT_LAPS : circuit.laps;

  const primaryCompound: TyreCompound =
    weatherMode === 'WET'
      ? 'WET'
      : driverCompounds[teamDrivers[0]?.id ?? ''] ?? 'MEDIUM';

  const handleStart = () => {
    const startingCompounds: Record<string, TyreCompound> = {};
    teamDrivers.forEach((d, idx) => {
      startingCompounds[d.id] =
        driverCompounds[d.id] ?? (raceFormat === 'SPRINT' ? 'SOFT' : idx === 0 ? 'MEDIUM' : 'SOFT');
    });
    onStartNewRace({
      circuitId,
      playerTeamId: teamId,
      forceWeather: weatherMode,
      startingCompounds,
      difficulty,
      raceFormat,
    });
  };

  return (
    <div className="modal-backdrop">
      <div className="setup-modal">
        <div className="modal-head">
          <div>
            <span className="kicker-tag">REGLAMENTO F1 2026 · MURO DE BOXES</span>
            <h2>Preparación de Gran Premio & Garaje 3D</h2>
          </div>
          {onClose && (
            <button type="button" className="btn-icon-close" onClick={onClose} aria-label="Cerrar">
              <X size={18} />
            </button>
          )}
        </div>

        <div className="setup-grid">
          {/* Left: 3D Garage Inspector with Theatre.js Z/X active aero */}
          <div className="setup-garage-col">
            <Garage3D team={team} compound={primaryCompound} aeroPreview={aeroPreview} />

            <div className="garage-controls">
              <div className="aero-toggle-bar">
                <button
                  type="button"
                  className={aeroPreview === 'Z' ? 'active-amber' : ''}
                  onClick={() => setAeroPreview('Z')}
                >
                  <Wind size={14} /> Probar Modo Z (Curvas)
                </button>
                <button
                  type="button"
                  className={aeroPreview === 'X' ? 'active-cyan' : ''}
                  onClick={() => setAeroPreview('X')}
                >
                  <Sparkles size={14} /> Probar Modo X (Rectas)
                </button>
              </div>

              <div className="team-specs-mini">
                <div>
                  <span>Eficiencia Aero Z/X</span>
                  <strong>{Math.round(team.aeroEfficiency * 100)}%</strong>
                </div>
                <div>
                  <span>Cosecha MGU-K 350kW</span>
                  <strong>{Math.round(team.ersEfficiency * 100)}%</strong>
                </div>
                <div>
                  <span>Pit Crew Promedio</span>
                  <strong>{team.pitCrewTime.toFixed(2)}s</strong>
                </div>
              </div>
            </div>
          </div>

          {/* Right: Mode, Circuit, Team, Weather & Starting Tyre Selection */}
          <div className="setup-config-col">
            <div className="setup-section">
              <div className="setup-mode-grid">
                <div className="setup-mode-col">
                  <label className="ctrl-title">Formato de Carrera</label>
                  <div className="mode-btn-group cols-2">
                    {FORMAT_OPTIONS.map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        className={`mode-pill-btn ${
                          raceFormat === f.id ? (f.id === 'SPRINT' ? 'active-amber' : 'active') : ''
                        }`}
                        onClick={() => setRaceFormat(f.id)}
                      >
                        <strong>{f.label}</strong>
                        <small>{f.desc}</small>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="setup-mode-col">
                  <label className="ctrl-title">Dificultad de IA</label>
                  <div className="mode-btn-group cols-3">
                    {DIFFICULTY_OPTIONS.map((d) => (
                      <button
                        key={d.id}
                        type="button"
                        className={`mode-pill-btn ${difficulty === d.id ? 'active' : ''}`}
                        onClick={() => setDifficulty(d.id)}
                      >
                        <strong>{d.label}</strong>
                        <small>{d.desc}</small>
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>

            <div className="setup-section">
              <label className="ctrl-title">1. Seleccionar Circuito ({CIRCUITS.length} trazados)</label>
              <div className="circuit-cards">
                {CIRCUITS.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    className={`circuit-card ${c.id === circuitId ? 'active' : ''}`}
                    onClick={() => setCircuitId(c.id)}
                  >
                    <div className="cc-top">
                      <span>{c.flag} {c.city}</span>
                      <small>{raceFormat === 'SPRINT' ? SPRINT_LAPS : c.laps}V</small>
                    </div>
                    <div className="cc-meta">
                      <span>Desgaste: {c.tyreStress > 1.2 ? 'Alto' : c.tyreStress < 0.9 ? 'Bajo' : 'Medio'}</span>
                      <span>Lluvia: {Math.round(c.rainChance * 100)}%</span>
                    </div>
                  </button>
                ))}
              </div>
            </div>

            <div className="setup-section">
              <label className="ctrl-title">2. Seleccionar Escudería F1 2026</label>
              <div className="team-chips">
                {activeTeams.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    className={`team-chip ${t.id === teamId ? 'active' : ''}`}
                    style={t.id === teamId ? { borderColor: t.primaryColor } : undefined}
                    onClick={() => setTeamId(t.id)}
                  >
                    <i style={{ backgroundColor: t.primaryColor }} />
                    <span>{t.shortName}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="setup-section">
              <label className="ctrl-title">3. Condiciones Meteorológicas</label>
              <div className="btn-row-4">
                {(
                  [
                    { id: 'AUTO', label: 'Realista' },
                    { id: 'DRY', label: 'Seco' },
                    { id: 'MIXED', label: 'Cambiante' },
                    { id: 'WET', label: 'Lluvia' },
                  ] as const
                ).map((w) => (
                  <button
                    key={w.id}
                    type="button"
                    className={`ctrl-btn ${weatherMode === w.id ? 'active-cyan' : ''}`}
                    onClick={() => setWeatherMode(w.id)}
                  >
                    {w.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="setup-section">
              <label className="ctrl-title">4. Compuesto Inicial de tus 2 Pilotos</label>
              <div className="drivers-start-grid">
                {teamDrivers.map((d, idx) => {
                  const chosen =
                    driverCompounds[d.id] ?? (raceFormat === 'SPRINT' ? 'SOFT' : idx === 0 ? 'MEDIUM' : 'SOFT');
                  return (
                    <div key={d.id} className="driver-start-card">
                      <div className="dsc-name">
                        <strong>{d.code}</strong>
                        <span>{d.name}</span>
                      </div>
                      <div className="dsc-tyres">
                        {DRY_STARTS.map((c) => {
                          const s = COMPOUND_SPECS[c];
                          return (
                            <button
                              key={c}
                              type="button"
                              disabled={weatherMode === 'WET'}
                              className={chosen === c && weatherMode !== 'WET' ? 'selected' : ''}
                              style={
                                chosen === c && weatherMode !== 'WET'
                                  ? { borderColor: s.color, color: s.color }
                                  : undefined
                              }
                              onClick={() =>
                                setDriverCompounds((prev) => ({ ...prev, [d.id]: c }))
                              }
                            >
                              {s.shortLabel}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="setup-footer">
              <div className="sf-info">
                <Flag size={14} />
                <span>
                  {circuit.name} · {displayLaps}V ({raceFormat === 'SPRINT' ? 'Sprint' : `${circuit.lengthKm} km`}) · Box ~{circuit.pitLaneLossSec}s
                </span>
              </div>
              <button type="button" className="btn-launch-race" onClick={handleStart}>
                <Play size={16} /> {raceFormat === 'SPRINT' ? 'IR A PARRILLA SPRINT' : 'IR A PARRILLA DE SALIDA'}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
