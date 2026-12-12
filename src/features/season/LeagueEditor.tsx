import {
  ArrowDown,
  ArrowUp,
  Check,
  Download,
  Plus,
  RotateCcw,
  Trash2,
  Upload,
} from 'lucide-react';
import { useRef, useState } from 'react';
import { CIRCUITS, getCircuitById } from '../../domain/circuits/circuits';
import type { CustomLeagueConfig, DriverDefinition, TeamDefinition } from '../../domain/types';
import {
  createDefaultLeague,
  parseLeagueJSON,
  serializeLeagueJSON,
} from '../../domain/league/league';

interface LeagueEditorProps {
  league: CustomLeagueConfig;
  onSaveLeague: (next: CustomLeagueConfig, resetStandings: boolean) => void;
  onStatusMessage: (msg: string) => void;
}

export function LeagueEditor({
  league,
  onSaveLeague,
  onStatusMessage,
}: LeagueEditorProps) {
  const [draft, setDraft] = useState<CustomLeagueConfig>(() => ({
    ...league,
    calendarCircuitIds: [...league.calendarCircuitIds],
    teams: league.teams.map((t) => ({ ...t })),
    drivers: league.drivers.map((d) => ({ ...d })),
  }));
  const [selectedTeamId, setSelectedTeamId] = useState<string>(league.teams[0]?.id ?? 'mclaren');
  const [addCircuitId, setAddCircuitId] = useState<string>(CIRCUITS[0].id);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const selectedTeam = draft.teams.find((t) => t.id === selectedTeamId) ?? draft.teams[0];
  const teamDrivers = draft.drivers.filter((d) => d.teamId === selectedTeam.id);

  const updateTeam = (patch: Partial<TeamDefinition>) => {
    setDraft((prev) => ({
      ...prev,
      teams: prev.teams.map((t) => (t.id === selectedTeam.id ? { ...t, ...patch } : t)),
    }));
  };

  const updateDriver = (driverId: string, patch: Partial<DriverDefinition>) => {
    setDraft((prev) => ({
      ...prev,
      drivers: prev.drivers.map((d) => (d.id === driverId ? { ...d, ...patch } : d)),
    }));
  };

  const moveRound = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= draft.calendarCircuitIds.length) return;
    setDraft((prev) => {
      const next = [...prev.calendarCircuitIds];
      const [item] = next.splice(index, 1);
      next.splice(target, 0, item);
      return { ...prev, calendarCircuitIds: next };
    });
  };

  const removeRound = (index: number) => {
    if (draft.calendarCircuitIds.length <= 1) return;
    setDraft((prev) => ({
      ...prev,
      calendarCircuitIds: prev.calendarCircuitIds.filter((_, i) => i !== index),
    }));
  };

  const addRound = () => {
    setDraft((prev) => ({
      ...prev,
      calendarCircuitIds: [...prev.calendarCircuitIds, addCircuitId],
    }));
  };

  const handleExportLeague = () => {
    const json = serializeLeagueJSON(draft);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const slug = draft.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '');
    a.download = `apex26-liga-${slug || 'custom'}.json`;
    a.click();
    URL.revokeObjectURL(url);
    onStatusMessage('Archivo JSON de liga exportado.');
  };

  const handleImportLeague = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = parseLeagueJSON(await file.text());
      setDraft(parsed);
      setSelectedTeamId(parsed.teams[0]?.id ?? 'mclaren');
      onSaveLeague(parsed, true);
      onStatusMessage(`Liga "${parsed.name}" importada y aplicada (${parsed.calendarCircuitIds.length} rondas).`);
    } catch (err) {
      onStatusMessage(err instanceof Error ? err.message : 'Error al importar JSON de liga.');
    } finally {
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const handleResetDefault = () => {
    const fresh = createDefaultLeague();
    setDraft(fresh);
    setSelectedTeamId(fresh.teams[0].id);
    onSaveLeague(fresh, true);
    onStatusMessage('Parrilla y calendario oficial F1 2026 restaurados.');
  };

  return (
    <div className="league-editor">
      {/* Top Action Bar */}
      <div className="league-toolbar">
        <div className="league-name-field">
          <label htmlFor="league-name-input">Nombre de la Temporada / Liga</label>
          <input
            id="league-name-input"
            type="text"
            value={draft.name}
            maxLength={48}
            onChange={(e) => setDraft((prev) => ({ ...prev, name: e.target.value }))}
          />
        </div>
        <div className="league-actions">
          <button type="button" className="btn-secondary" onClick={handleExportLeague}>
            <Download size={13} /> Exportar Liga
          </button>
          <button
            type="button"
            className="btn-secondary"
            onClick={() => fileRef.current?.click()}
          >
            <Upload size={13} /> Importar Liga
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="application/json,.json"
            style={{ display: 'none' }}
            onChange={handleImportLeague}
          />
          <button type="button" className="btn-mini-danger" onClick={handleResetDefault}>
            <RotateCcw size={13} /> Oficial 2026
          </button>
        </div>
      </div>

      <div className="league-split-grid">
        {/* Left: Custom Calendar Builder */}
        <div className="league-card">
          <h4>Calendario de Rondas ({draft.calendarCircuitIds.length} GP)</h4>
          <div className="calendar-list">
            {draft.calendarCircuitIds.map((cid, idx) => {
              const c = getCircuitById(cid);
              return (
                <div key={`${cid}-${idx}`} className="calendar-row">
                  <span className="cal-idx">R{idx + 1}</span>
                  <span className="cal-name">
                    {c.flag} {c.city} <small>({c.laps}V)</small>
                  </span>
                  <div className="cal-btns">
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() => moveRound(idx, -1)}
                      aria-label="Subir ronda"
                    >
                      <ArrowUp size={12} />
                    </button>
                    <button
                      type="button"
                      disabled={idx === draft.calendarCircuitIds.length - 1}
                      onClick={() => moveRound(idx, 1)}
                      aria-label="Bajar ronda"
                    >
                      <ArrowDown size={12} />
                    </button>
                    <button
                      type="button"
                      disabled={draft.calendarCircuitIds.length <= 1}
                      onClick={() => removeRound(idx)}
                      aria-label="Quitar ronda"
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
          <div className="calendar-add-row">
            <select
              value={addCircuitId}
              onChange={(e) => setAddCircuitId(e.target.value)}
              aria-label="Circuito para agregar"
            >
              {CIRCUITS.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.flag} {c.city} ({c.laps}V)
                </option>
              ))}
            </select>
            <button type="button" className="btn-secondary" onClick={addRound}>
              <Plus size={13} /> Añadir Ronda
            </button>
          </div>
        </div>

        {/* Right: Team & Drivers Rating / Livery Editor */}
        <div className="league-card">
          <h4>Escuderías y Pilotos (Balance & Livery)</h4>
          <div className="league-team-pills">
            {draft.teams.map((t) => (
              <button
                key={t.id}
                type="button"
                className={`team-chip ${t.id === selectedTeam.id ? 'active' : ''}`}
                style={t.id === selectedTeam.id ? { borderColor: t.primaryColor } : undefined}
                onClick={() => setSelectedTeamId(t.id)}
              >
                <i style={{ backgroundColor: t.primaryColor }} />
                <span>{t.shortName}</span>
              </button>
            ))}
          </div>

          <div className="team-edit-form">
            <div className="field-row-2">
              <label>
                <span>Nombre Escudería</span>
                <input
                  type="text"
                  value={selectedTeam.name}
                  onChange={(e) => updateTeam({ name: e.target.value })}
                />
              </label>
              <label>
                <span>Color Primario</span>
                <div className="color-pick-row">
                  <input
                    type="color"
                    value={selectedTeam.primaryColor}
                    onChange={(e) => updateTeam({ primaryColor: e.target.value })}
                  />
                  <code>{selectedTeam.primaryColor}</code>
                </div>
              </label>
            </div>

            <div className="field-row-2">
              <label>
                <span>Déficit Ritmo Chasis: +{selectedTeam.carPaceDelta.toFixed(2)}s/V</span>
                <input
                  type="range"
                  min={0}
                  max={1.2}
                  step={0.02}
                  value={selectedTeam.carPaceDelta}
                  onChange={(e) => updateTeam({ carPaceDelta: Number(e.target.value) })}
                />
              </label>
              <label>
                <span>Pit Stop Promedio: {selectedTeam.pitCrewTime.toFixed(2)}s</span>
                <input
                  type="range"
                  min={2.0}
                  max={3.6}
                  step={0.05}
                  value={selectedTeam.pitCrewTime}
                  onChange={(e) => updateTeam({ pitCrewTime: Number(e.target.value) })}
                />
              </label>
            </div>

            <div className="drivers-edit-list">
              {teamDrivers.map((d) => (
                <div key={d.id} className="driver-edit-box">
                  <div className="de-top">
                    <input
                      type="text"
                      className="code-inp"
                      maxLength={3}
                      value={d.code}
                      onChange={(e) =>
                        updateDriver(d.id, { code: e.target.value.toUpperCase() })
                      }
                      aria-label="Código piloto"
                    />
                    <input
                      type="text"
                      className="name-inp"
                      value={d.name}
                      onChange={(e) => updateDriver(d.id, { name: e.target.value })}
                      aria-label="Nombre piloto"
                    />
                  </div>
                  <div className="de-sliders">
                    <label>
                      <span>Ritmo ({d.pace})</span>
                      <input
                        type="range"
                        min={75}
                        max={99}
                        value={d.pace}
                        onChange={(e) => updateDriver(d.id, { pace: Number(e.target.value) })}
                      />
                    </label>
                    <label>
                      <span>Gomas ({d.tyreManagement})</span>
                      <input
                        type="range"
                        min={75}
                        max={99}
                        value={d.tyreManagement}
                        onChange={(e) =>
                          updateDriver(d.id, { tyreManagement: Number(e.target.value) })
                        }
                      />
                    </label>
                    <label>
                      <span>Lluvia ({d.wetSkill})</span>
                      <input
                        type="range"
                        min={75}
                        max={99}
                        value={d.wetSkill}
                        onChange={(e) =>
                          updateDriver(d.id, { wetSkill: Number(e.target.value) })
                        }
                      />
                    </label>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      <div className="league-footer">
        <button
          type="button"
          className="btn-primary"
          onClick={() => {
            onSaveLeague(draft, false);
            onStatusMessage(`Liga "${draft.name}" guardada en IndexedDB y aplicada al motor.`);
          }}
        >
          <Check size={14} /> Guardar Cambios en Liga Actual
        </button>
        <button
          type="button"
          className="btn-secondary"
          onClick={() => {
            onSaveLeague(draft, true);
            onStatusMessage(`Nueva temporada "${draft.name}" iniciada con parrilla personalizada.`);
          }}
        >
          Guardar e Iniciar Temporada Nueva
        </button>
      </div>
    </div>
  );
}
