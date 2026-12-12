import {
  Battery,
  Download,
  FolderOpen,
  PencilRuler,
  Smartphone,
  Sparkles,
  Trash2,
  Trophy,
  Upload,
  X,
} from 'lucide-react';
import { useRef, useState } from 'react';
import { enableTheatreStudioInDev } from '../../shared/theatre/theatre';
import { getCircuitById } from '../../domain/circuits/circuits';
import type {
  AppSettings,
  CustomLeagueConfig,
  RaceState,
  SeasonSaveData,
} from '../../domain/types';
import {
  exportBackupJSON,
  importBackupJSON,
  type SavedRaceRecord,
} from '../../storage/db';
import { LeagueEditor } from './LeagueEditor';

interface SeasonManagerProps {
  season: SeasonSaveData;
  league: CustomLeagueConfig;
  savedRaces: SavedRaceRecord[];
  settings: AppSettings;
  onUpdateSettings: (next: AppSettings) => void;
  onSaveLeague: (next: CustomLeagueConfig, resetStandings: boolean) => void;
  onLoadRace: (state: RaceState) => void;
  onDeleteRace: (id: string) => void;
  onResetSeason: () => void;
  onImported: () => void;
  onClose: () => void;
}

export function SeasonManager({
  season,
  league,
  savedRaces,
  settings,
  onUpdateSettings,
  onSaveLeague,
  onLoadRace,
  onDeleteRace,
  onResetSeason,
  onImported,
  onClose,
}: SeasonManagerProps) {
  const [tab, setTab] = useState<'SEASON' | 'EDITOR' | 'SAVES' | 'SETTINGS'>('SEASON');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handleExport = async () => {
    try {
      const json = await exportBackupJSON();
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `apex26-f1-backup-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      setStatusMsg('Respaldo JSON exportado correctamente.');
    } catch {
      setStatusMsg('Error al exportar el respaldo JSON.');
    }
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const res = await importBackupJSON(text);
      setStatusMsg(
        `Importación exitosa: ${res.seasonsCount} temporada(s) y ${res.racesCount} carrera(s) restauradas.`
      );
      onImported();
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Archivo JSON inválido.');
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleEnableStudio = async () => {
    const ok = await enableTheatreStudioInDev();
    setStatusMsg(
      ok
        ? '@theatre/studio inicializado en modo desarrollo.'
        : '@theatre/studio está excluido del build de producción (licencia AGPL-3.0).'
    );
  };

  return (
    <div className="modal-backdrop">
      <div className="season-modal">
        <div className="modal-head">
          <div>
            <span className="kicker-tag">OFFLINE-FIRST · INDEXEDDB + JSON</span>
            <h2>Temporada, Guardado Local y Ajustes PWA</h2>
          </div>
          <button type="button" className="btn-icon-close" onClick={onClose} aria-label="Cerrar">
            <X size={18} />
          </button>
        </div>

        <div className="modal-tabs">
          <button
            type="button"
            className={tab === 'SEASON' ? 'active' : ''}
            onClick={() => setTab('SEASON')}
          >
            <Trophy size={14} /> Campeonato ({season.completedRaces.length} GP)
          </button>
          <button
            type="button"
            className={tab === 'EDITOR' ? 'active' : ''}
            onClick={() => setTab('EDITOR')}
          >
            <PencilRuler size={14} /> Editor Liga
          </button>
          <button
            type="button"
            className={tab === 'SAVES' ? 'active' : ''}
            onClick={() => setTab('SAVES')}
          >
            <FolderOpen size={14} /> Guardados & JSON ({savedRaces.length})
          </button>
          <button
            type="button"
            className={tab === 'SETTINGS' ? 'active' : ''}
            onClick={() => setTab('SETTINGS')}
          >
            <Battery size={14} /> Rendimiento iOS & PWA
          </button>
        </div>

        {statusMsg && <div className="status-banner">{statusMsg}</div>}

        <div className="modal-content-scroll">
          {tab === 'EDITOR' && (
            <LeagueEditor
              league={league}
              onSaveLeague={onSaveLeague}
              onStatusMessage={setStatusMsg}
            />
          )}

          {tab === 'SEASON' && (
            <div>
              <div className="season-summary-bar">
                <span>
                  Temporada: <strong>{season.name}</strong> · Rondas completadas:{' '}
                  <strong>
                    {season.completedRaces.length}/{season.calendarCircuitIds.length}
                  </strong>
                </span>
                <button type="button" className="btn-mini-danger" onClick={onResetSeason}>
                  Reiniciar Temporada
                </button>
              </div>

              <div className="standings-table">
                <div className="st-head">
                  <span>POS</span>
                  <span>PILOTO</span>
                  <span>ESCUDERÍA</span>
                  <span>VIC</span>
                  <span>POD</span>
                  <span>PTS</span>
                </div>
                {season.standings.map((row, idx) => (
                  <div
                    key={row.driverId}
                    className={`st-row ${row.teamId === season.playerTeamId ? 'highlight' : ''}`}
                  >
                    <span>{idx + 1}</span>
                    <span>
                      <i className="team-stripe" style={{ backgroundColor: row.teamColor }} />
                      <strong>{row.code}</strong> {row.name}
                    </span>
                    <span className="st-team">{row.teamName}</span>
                    <span>{row.wins}</span>
                    <span>{row.podiums}</span>
                    <strong>{row.points}</strong>
                  </div>
                ))}
              </div>
            </div>
          )}

          {tab === 'SAVES' && (
            <div className="saves-section">
              <div className="json-backup-box">
                <div>
                  <h4>Respaldo Portable JSON (Protección Caché Safari iOS)</h4>
                  <p>
                    Exporta tus temporadas y partidas guardadas en un archivo `.json` local o restaura una copia previa sin conexión.
                  </p>
                </div>
                <div className="json-actions">
                  <button type="button" className="btn-primary" onClick={handleExport}>
                    <Download size={14} /> Exportar JSON
                  </button>
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => fileInputRef.current?.click()}
                  >
                    <Upload size={14} /> Importar JSON
                  </button>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="application/json,.json"
                    style={{ display: 'none' }}
                    onChange={handleImportFile}
                  />
                </div>
              </div>

              <h4 className="sub-heading">Carreras Guardadas en IndexedDB (Dexie.js)</h4>
              {savedRaces.length === 0 ? (
                <p className="muted-note">
                  Aún no hay carreras guardadas. Usa el botón «Guardar» en la barra superior durante cualquier Gran Premio.
                </p>
              ) : (
                <div className="saved-race-list">
                  {savedRaces.map((rec) => {
                    const circuit = getCircuitById(rec.circuitId);
                    return (
                      <div key={rec.id} className="saved-race-card">
                        <div>
                          <strong>
                            {circuit.flag} {rec.label}
                          </strong>
                          <small>
                            Vuelta {rec.state.currentLap}/{rec.state.totalLaps} ·{' '}
                            {new Date(rec.updatedAt).toLocaleString('es-MX')}
                          </small>
                        </div>
                        <div className="sr-actions">
                          <button
                            type="button"
                            className="btn-primary"
                            onClick={() => {
                              onLoadRace(rec.state);
                              onClose();
                            }}
                          >
                            Reanudar
                          </button>
                          <button
                            type="button"
                            className="btn-mini-danger"
                            onClick={() => onDeleteRace(rec.id)}
                            aria-label="Eliminar partida"
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {tab === 'SETTINGS' && (
            <div className="settings-grid">
              <div className="setting-card">
                <div>
                  <h4>Modo de Visualización</h4>
                  <p>Alterna entre motor 3D (Three.js + Theatre.js) y mapa táctico ligero 2D (HTML5 Canvas).</p>
                </div>
                <div className="segmented-tabs">
                  <button
                    type="button"
                    className={settings.renderMode === '3D' ? 'active' : ''}
                    onClick={() => onUpdateSettings({ ...settings, renderMode: '3D' })}
                  >
                    Vista 3D
                  </button>
                  <button
                    type="button"
                    className={settings.renderMode === '2D' ? 'active' : ''}
                    onClick={() => onUpdateSettings({ ...settings, renderMode: '2D' })}
                  >
                    Táctica 2D
                  </button>
                </div>
              </div>

              <div className="setting-card">
                <div>
                  <h4>Ahorro de Batería (Safari iOS)</h4>
                  <p>Reduce el DPR máximo de WebGL de 2.0 a 1.35 y desactiva antialiasing para prolongar sesiones largas.</p>
                </div>
                <button
                  type="button"
                  className={`ctrl-btn ${settings.batterySaver ? 'active-cyan' : ''}`}
                  onClick={() =>
                    onUpdateSettings({ ...settings, batterySaver: !settings.batterySaver })
                  }
                >
                  {settings.batterySaver ? 'ACTIVADO' : 'DESACTIVADO'}
                </button>
              </div>

              <div className="setting-card">
                <div>
                  <h4>Precisión Monte Carlo (Web Worker)</h4>
                  <p>Número de escenarios aleatorios por cálculo predictivo en hilo separado.</p>
                </div>
                <div className="segmented-tabs">
                  {[160, 240, 420].map((n) => (
                    <button
                      key={n}
                      type="button"
                      className={settings.monteCarloIterations === n ? 'active' : ''}
                      onClick={() =>
                        onUpdateSettings({ ...settings, monteCarloIterations: n })
                      }
                    >
                      {n}
                    </button>
                  ))}
                </div>
              </div>

              <div className="setting-card">
                <div>
                  <h4>
                    <Smartphone size={14} /> Instalación PWA Sin Tiendas (iOS & Android)
                  </h4>
                  <p>
                    <strong>iPhone (Safari):</strong> Toca el botón Compartir → «Agregar a pantalla de inicio».{' '}
                    <strong>Android (Chrome):</strong> Menú ⋮ → «Instalar aplicación». Funciona 100% offline con Workbox.
                  </p>
                </div>
              </div>

              {import.meta.env.DEV && (
                <div className="setting-card">
                  <div>
                    <h4>
                      <Sparkles size={14} /> Theatre.js Studio (Solo Desarrollo)
                    </h4>
                    <p>
                      Carga dinámica exclusiva en DEV. Excluido del build final para cumplir licencia Apache-2.0 en producción.
                    </p>
                  </div>
                  <button type="button" className="btn-secondary" onClick={handleEnableStudio}>
                    Abrir @theatre/studio
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
