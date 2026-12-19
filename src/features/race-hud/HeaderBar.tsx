import {
  Camera,
  CloudDrizzle,
  CloudRain,
  Database,
  FastForward,
  FlaskConical,
  HelpCircle,
  Layers,
  Menu,
  Pause,
  Play,
  Route,
  Save,
  Sparkles,
  Sun,
  Trophy,
  X,
} from 'lucide-react';
import { useState } from 'react';
import { getCircuitById } from '../../domain/circuits/circuits';
import type { AppSettings, RaceState, SimSpeed } from '../../domain/types';

interface HeaderBarProps {
  raceState: RaceState;
  simSpeed: SimSpeed;
  settings: AppSettings;
  engineeringBudgetM: number;
  onSetSpeed: (speed: SimSpeed) => void;
  onStartRace: () => void;
  onToggleRenderMode: () => void;
  onToggleRacingLine: () => void;
  onCycleQuality: () => void;
  onToggleStyle: () => void;
  onChangeCamera: (mode: AppSettings['cameraMode']) => void;
  onQuickSave: () => void;
  onOpenSetup: () => void;
  onOpenSeason: () => void;
  onOpenPrototype: () => void;
  onOpenEngineering: () => void;
  onOpenGuide: () => void;
  saveFlash: boolean;
}

const SPEEDS: Array<{ val: SimSpeed; label: string }> = [
  { val: 0, label: '❚❚' },
  { val: 1, label: '1x' },
  { val: 2, label: '2x' },
  { val: 4, label: '4x' },
  { val: 16, label: '16x' },
];

const NEXT_SPEED: Record<SimSpeed, SimSpeed> = {
  0: 1,
  1: 2,
  2: 4,
  4: 16,
  16: 1,
};

export function HeaderBar({
  raceState,
  simSpeed,
  settings,
  engineeringBudgetM,
  onSetSpeed,
  onStartRace,
  onToggleRenderMode,
  onToggleRacingLine,
  onCycleQuality,
  onToggleStyle,
  onChangeCamera,
  onQuickSave,
  onOpenSetup,
  onOpenSeason,
  onOpenPrototype,
  onOpenEngineering,
  onOpenGuide,
  saveFlash,
}: HeaderBarProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const circuit = getCircuitById(raceState.circuitId);
  const quality = settings.graphicsQuality ?? (settings.batterySaver ? 'SAVER' : 'ULTRA');
  const qualityLabel = quality === 'ULTRA' ? 'Ultra' : quality === 'STANDARD' ? 'Std' : 'Eco';
  const showRacingLine = settings.showRacingLine ?? true;
  const isSprint = raceState.raceFormat === 'SPRINT';

  const WeatherIcon =
    raceState.weather === 'HEAVY_RAIN'
      ? CloudRain
      : raceState.weather === 'LIGHT_RAIN'
        ? CloudDrizzle
        : Sun;

  const flagClass =
    raceState.flag === 'SC'
      ? 'flag-sc'
      : raceState.flag === 'VSC'
        ? 'flag-vsc'
        : raceState.flag === 'YELLOW'
          ? 'flag-yellow'
          : 'flag-green';

  const flagLabel =
    raceState.flag === 'SC'
      ? `SAFETY CAR (${raceState.scLapsRemaining}V)`
      : raceState.flag === 'VSC'
        ? `VSC (${raceState.scLapsRemaining}V)`
        : raceState.flag === 'YELLOW'
          ? 'AMARILLA'
          : raceState.status === 'FINISHED'
            ? 'FINALIZADA'
            : raceState.status === 'PRE_RACE'
              ? 'PARRILLA'
              : 'BANDERA VERDE';

  const flagShort =
    raceState.flag === 'SC'
      ? 'SC'
      : raceState.flag === 'VSC'
        ? 'VSC'
        : raceState.flag === 'YELLOW'
          ? 'AMA'
          : raceState.status === 'FINISHED'
            ? 'FIN'
            : 'VER';

  const runAndClose = (fn: () => void) => {
    setMobileMenuOpen(false);
    fn();
  };

  return (
    <header className="pitwall-header">
      <div className="header-left">
        <button type="button" className="brand-chip" onClick={onOpenSetup} title="Cambiar circuito, dificultad, Sprint o escudería">
          <span className="brand-mark">APEX 26</span>
          <span className="circuit-title">
            {circuit.flag} {circuit.city}
            {isSprint && <em className="sprint-mini-tag">SPRINT</em>}
          </span>
        </button>

        <div className="lap-counter">
          <span className="lap-label hide-sm">VUELTA</span>
          <span className="lap-value">
            V{raceState.currentLap}
            <small>/{raceState.totalLaps}</small>
          </span>
        </div>

        <div className={`flag-pill ${flagClass}`}>
          <span className="hide-sm">{flagLabel}</span>
          <span className="show-sm-inline">{flagShort}</span>
        </div>

        <div className="weather-chip hide-sm" title="Temperatura de pista y humedad">
          <WeatherIcon size={15} />
          <span>{Math.round(raceState.trackTemp)}°C</span>
          <span className="wet-pct">{Math.round(raceState.trackWetness)}% H₂O</span>
        </div>
      </div>

      {/* Desktop full toolbar */}
      <div className="header-right desktop-header-controls">
        {raceState.status === 'PRE_RACE' ? (
          <button type="button" className="btn-start-gp" onClick={onStartRace}>
            <Play size={14} /> LARGADA GP
          </button>
        ) : (
          <div className="speed-group" aria-label="Velocidad de simulación">
            {SPEEDS.map((s) => (
              <button
                key={s.val}
                type="button"
                className={simSpeed === s.val ? 'active' : ''}
                onClick={() => onSetSpeed(s.val)}
                title={s.val === 0 ? 'Pausar' : `Velocidad ${s.label}`}
              >
                {s.val === 0 ? <Pause size={12} /> : s.val === 16 ? <><FastForward size={11} />16x</> : s.label}
              </button>
            ))}
          </div>
        )}

        <button
          type="button"
          className="btn-toolbar"
          onClick={onToggleRenderMode}
          title="Alternar entre Vista 3D y Vista Táctica 2D (ahorro de batería)"
        >
          <Layers size={14} />
          <span>{settings.renderMode === '3D' ? '3D' : '2D'}</span>
        </button>

        <button
          type="button"
          className={`btn-toolbar ${showRacingLine ? 'active-toggle' : ''}`}
          onClick={onToggleRacingLine}
          aria-pressed={showRacingLine}
          title="Mostrar/ocultar línea óptima de carrera F1 (Verde: gas · Amarillo: vértice · Rojo: frenada)"
        >
          <Route size={14} />
          <span>Línea</span>
        </button>

        {settings.renderMode === '3D' && (
          <>
            <button
              type="button"
              className="btn-toolbar"
              onClick={onCycleQuality}
              title="Calidad 3D: Ultra / Std (rápido y nítido) / Eco"
            >
              <span>{qualityLabel}</span>
            </button>
            <button
              type="button"
              className="btn-toolbar"
              onClick={onToggleStyle}
              title="Estilo visual: Limpio (colores planos tipo maqueta) / Realista (texturas fotográficas)"
            >
              <span>{settings.visualStyle === 'CLEAN' ? 'Limpio' : 'Real'}</span>
            </button>
            <label className="cam-select-wrap" title="Cámara 3D">
              <Camera size={13} />
              <select
                value={settings.cameraMode}
                onChange={(e) => onChangeCamera(e.target.value as AppSettings['cameraMode'])}
              >
                <option value="TV_HELI">TV Heli</option>
                <option value="TV_TRACKSIDE">F1 TV (Pista)</option>
                <option value="CHASE">Chase</option>
                <option value="ONBOARD">T-Cam</option>
                <option value="OVERVIEW">Aérea</option>
              </select>
            </label>
          </>
        )}

        <button
          type="button"
          className="btn-toolbar btn-eng-highlight"
          onClick={onOpenEngineering}
          title="Ingeniería I+D, Presupuesto y Simulador de Túnel de Viento"
        >
          <FlaskConical size={14} />
          <span>Ingeniería</span>
          <em className="btn-eng-budget-tag">${engineeringBudgetM.toFixed(0)}M</em>
        </button>

        <button
          type="button"
          className="btn-toolbar"
          onClick={onOpenGuide}
          title="Guía rápida para novatos: qué hace cada herramienta y cómo ganar"
        >
          <HelpCircle size={14} />
          <span className="hide-sm">Guía</span>
        </button>

        <button
          type="button"
          className="btn-toolbar btn-proto-highlight"
          onClick={onOpenPrototype}
          title="Abrir Prototipo 3D Realista (GLB + Patrocinadores + Bloom)"
        >
          <Sparkles size={14} />
          <span className="hide-sm">Prototipo 3D</span>
        </button>

        <button
          type="button"
          className={`btn-toolbar ${saveFlash ? 'saved-ok' : ''}`}
          onClick={onQuickSave}
          title="Guardar carrera en IndexedDB (Offline)"
        >
          <Save size={14} />
          <span className="hide-sm">{saveFlash ? 'Guardado' : 'Guardar'}</span>
        </button>

        <button
          type="button"
          className="btn-toolbar"
          onClick={onOpenSeason}
          title="Temporada, Respaldos JSON y Ajustes"
        >
          <Trophy size={14} />
          <Database size={13} className="hide-sm" />
        </button>
      </div>

      {/* Ultra-compact single-row mobile controls (leaves ~90% of screen height to the live track!) */}
      <div className="mobile-header-controls">
        {raceState.status === 'PRE_RACE' ? (
          <button type="button" className="btn-start-gp mobile-start-btn" onClick={onStartRace}>
            <Play size={12} /> GO
          </button>
        ) : (
          <div className="mobile-speed-mini">
            <button
              type="button"
              className={`btn-toolbar mini-sq ${simSpeed === 0 ? 'active-red' : ''}`}
              onClick={() => onSetSpeed(simSpeed === 0 ? 1 : 0)}
              aria-label={simSpeed === 0 ? 'Reanudar' : 'Pausar'}
            >
              {simSpeed === 0 ? <Play size={12} /> : <Pause size={12} />}
            </button>
            <button
              type="button"
              className="btn-toolbar mini-spd"
              onClick={() => onSetSpeed(NEXT_SPEED[simSpeed])}
              title="Cambiar velocidad de simulación"
            >
              {simSpeed === 0 ? '1x' : `${simSpeed}x`}
            </button>
          </div>
        )}

        <button
          type="button"
          className="btn-toolbar btn-eng-highlight mini-eng"
          onClick={onOpenEngineering}
          title="Ingeniería I+D"
          aria-label="Ingeniería"
        >
          <FlaskConical size={13} />
          <em className="btn-eng-budget-tag">${engineeringBudgetM.toFixed(0)}M</em>
        </button>

        <button
          type="button"
          className={`btn-toolbar mini-sq ${mobileMenuOpen ? 'active-toggle' : ''}`}
          onClick={() => setMobileMenuOpen((v) => !v)}
          aria-expanded={mobileMenuOpen}
          aria-label="Más opciones de vista y carrera"
        >
          {mobileMenuOpen ? <X size={15} /> : <Menu size={15} />}
        </button>
      </div>

      {/* Slide-down mobile quick drawer (keeps the top bar 44px tall at all times!) */}
      {mobileMenuOpen && (
        <div className="mobile-header-drawer" role="dialog" aria-label="Menú rápido de carrera">
          <div className="mhd-meta">
            <span>
              <WeatherIcon size={13} /> {Math.round(raceState.trackTemp)}°C ·{' '}
              {Math.round(raceState.trackWetness)}% H₂O
            </span>
            <span>
              {raceState.difficulty === 'ROOKIE'
                ? 'Modo Novato'
                : raceState.difficulty === 'ELITE'
                  ? 'Modo Élite'
                  : 'Modo Realista'}
              {isSprint ? ' · Sprint 10V' : ''}
            </span>
          </div>

          <div className="mhd-grid">
            <button type="button" className="btn-toolbar" onClick={onToggleRenderMode}>
              <Layers size={14} /> Vista: {settings.renderMode === '3D' ? '3D' : '2D'}
            </button>
            <button
              type="button"
              className={`btn-toolbar ${showRacingLine ? 'active-toggle' : ''}`}
              onClick={onToggleRacingLine}
            >
              <Route size={14} /> Línea: {showRacingLine ? 'ON' : 'OFF'}
            </button>
            {settings.renderMode === '3D' && (
              <>
                <button type="button" className="btn-toolbar" onClick={onCycleQuality}>
                  Calidad: {qualityLabel}
                </button>
                <button type="button" className="btn-toolbar" onClick={onToggleStyle}>
                  Estilo: {settings.visualStyle === 'CLEAN' ? 'Limpio' : 'Real'}
                </button>
                <label className="cam-select-wrap mhd-full">
                  <Camera size={13} />
                  <span>Cámara:</span>
                  <select
                    value={settings.cameraMode}
                    onChange={(e) => onChangeCamera(e.target.value as AppSettings['cameraMode'])}
                  >
                    <option value="TV_HELI">TV Heli</option>
                <option value="TV_TRACKSIDE">F1 TV (Pista)</option>
                    <option value="CHASE">Chase</option>
                    <option value="ONBOARD">T-Cam</option>
                    <option value="OVERVIEW">Aérea</option>
                  </select>
                </label>
              </>
            )}
            <button type="button" className="btn-toolbar" onClick={() => runAndClose(onOpenSetup)}>
              <Play size={14} /> Nuevo GP / Sprint
            </button>
            <button type="button" className="btn-toolbar" onClick={() => runAndClose(onOpenGuide)}>
              <HelpCircle size={14} /> Guía Novatos
            </button>
            <button
              type="button"
              className="btn-toolbar btn-proto-highlight"
              onClick={() => runAndClose(onOpenPrototype)}
            >
              <Sparkles size={14} /> Prototipo 3D
            </button>
            <button
              type="button"
              className={`btn-toolbar ${saveFlash ? 'saved-ok' : ''}`}
              onClick={() => runAndClose(onQuickSave)}
            >
              <Save size={14} /> {saveFlash ? 'Guardado' : 'Guardar'}
            </button>
            <button type="button" className="btn-toolbar mhd-full" onClick={() => runAndClose(onOpenSeason)}>
              <Trophy size={14} /> Clasificación, Temporada y Ajustes
            </button>
          </div>
        </div>
      )}
    </header>
  );
}
