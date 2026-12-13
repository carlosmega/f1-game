import {
  Camera,
  CloudDrizzle,
  CloudRain,
  Database,
  FastForward,
  FlaskConical,
  HelpCircle,
  Layers,
  Pause,
  Play,
  Route,
  Save,
  Sparkles,
  Sun,
  Trophy,
} from 'lucide-react';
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
  const circuit = getCircuitById(raceState.circuitId);
  const quality = settings.graphicsQuality ?? (settings.batterySaver ? 'SAVER' : 'ULTRA');
  const qualityLabel = quality === 'ULTRA' ? 'Ultra' : quality === 'STANDARD' ? 'Std' : 'Eco';
  const showRacingLine = settings.showRacingLine ?? true;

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

  return (
    <header className="pitwall-header">
      <div className="header-left">
        <button type="button" className="brand-chip" onClick={onOpenSetup} title="Cambiar circuito o escudería">
          <span className="brand-mark">APEX 26</span>
          <span className="circuit-title">
            {circuit.flag} {circuit.city}
          </span>
        </button>

        <div className="lap-counter">
          <span className="lap-label">VUELTA</span>
          <span className="lap-value">
            {raceState.currentLap}
            <small>/{raceState.totalLaps}</small>
          </span>
        </div>

        <div className={`flag-pill ${flagClass}`}>{flagLabel}</div>

        <div className="weather-chip" title="Temperatura de pista y humedad">
          <WeatherIcon size={15} />
          <span>{Math.round(raceState.trackTemp)}°C</span>
          <span className="wet-pct">{Math.round(raceState.trackWetness)}% H₂O</span>
        </div>
      </div>

      <div className="header-right">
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
              title="Calidad 3D: Ultra (SMAA + HDRI + Sombras 2K) / Estándar / Eco"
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
    </header>
  );
}
