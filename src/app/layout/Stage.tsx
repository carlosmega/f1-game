import { useEffect } from 'react';
import { Camera, Timer, ChevronLeft, ChevronRight, Flag, FlaskConical, History, ListOrdered, Map as MapIcon, Maximize2, Sparkles, Target, Trophy } from 'lucide-react';
import { getCircuitById } from '../../domain/circuits/circuits';
import { createDefaultRoster } from '../../domain/roster/roster';
import { playCue } from '../../features/audio/cues';
import { analyse, carToAnalyse, stopAnalysis, useDebriefAnalysis } from '../../features/debrief/debriefAnalysis';
import { StrategistCard } from '../../features/debrief/StrategistCard';
import { BattleBanner } from '../../features/race-hud/BattleBanner';
import { CompactPitWallDock } from '../../features/race-hud/CompactPitWallDock';
import { EngineerCoachBanner } from '../../features/race-hud/EngineerCoachBanner';
import { ObjectiveStrip } from '../../features/race-hud/ObjectiveStrip';
import { PitStopOverlay } from '../../features/race-hud/PitStopOverlay';
import { TimingTower } from '../../features/race-hud/TimingTower';
import { StartLightsOverlay } from '../../features/race-hud/StartLightsOverlay';
import { TrackStatusBanner } from '../../features/race-hud/TrackStatusBanner';
import { QualiHud } from '../../features/qualifying/QualiHud';
import { QualiTower } from '../../features/qualifying/QualiTower';
import { TacticalMap2D } from '../../features/tactical-map/TacticalMap2D';
import { TrackMiniMap } from '../../features/tactical-map/TrackMiniMap';
import { TrackScene3D } from '../../features/track3d/TrackScene3D';
import { triggerHaptic } from '../../shared/haptics';
import {
  applyMonteCarloRecommendation,
  formGridFromQuali,
  orderQuali,
  runMonteCarlo,
  selectDriver,
  simulateQuali,
  startQualifying,
  startRace,
  toggleEngineerCoach,
  toggleObjectives,
  triggerSafetyCar,
  updateCommand,
  updateSettings,
} from '../actions';
import { getSimClient } from '../simClient';
import { useCampaignStore } from '../stores/campaignStore';
import { useObjectivesStore } from '../stores/objectivesStore';
import { usePitMomentStore } from '../stores/pitMomentStore';
import { useRaceStore } from '../stores/raceStore';
import { isDockCollapsed, ui, useUiStore } from '../stores/uiStore';

const CAM_ORDER = ['BATTLE', 'TV_HELI', 'TV_TRACKSIDE', 'CHASE', 'ONBOARD'] as const;
const CAM_SHORT: Record<(typeof CAM_ORDER)[number], string> = {
  BATTLE: 'Batallas',
  TV_HELI: 'TV Heli',
  TV_TRACKSIDE: 'F1 TV',
  CHASE: 'Chase',
  ONBOARD: 'T-Cam',
};

function MobileCameraChip() {
  const renderMode = useCampaignStore((s) => s.settings.renderMode);
  const cameraMode = useCampaignStore((s) => s.settings.cameraMode);
  if (renderMode !== '3D') return null;
  const idx = CAM_ORDER.indexOf(cameraMode);
  const nextCam = CAM_ORDER[((idx >= 0 ? idx : 0) + 1) % CAM_ORDER.length];
  return (
    <button
      type="button"
      className="mobile-cam-chip"
      onClick={() => updateSettings({ cameraMode: nextCam })}
      title="Cambiar cámara 3D"
    >
      <Camera size={13} />
      <span>{CAM_SHORT[cameraMode] ?? CAM_SHORT.TV_HELI}</span>
    </button>
  );
}

/** Only used before the first snapshot arrives (the viewport is not mounted then anyway). */
const FALLBACK_ROSTER = createDefaultRoster();

/**
 * Background 3D/2D track. Subscribes only to primitives / stable references so it does NOT
 * re-render on every worker snapshot; renderers read live positions by ref from the sim client.
 */
function Viewport() {
  const circuitId = useRaceStore((s) => s.raceState!.circuitId);
  const status = useRaceStore((s) => s.raceState!.status);
  const selectedDriverId = useRaceStore((s) => s.raceState!.selectedDriverId);
  const roster = useRaceStore((s) => s.roster);
  const simSpeed = useRaceStore((s) => s.simSpeed);
  const settings = useCampaignStore((s) => s.settings);
  const covered = useUiStore(
    (s) =>
      s.showPrototype || s.showSetup || s.showEngineering || s.showRookieGuide || s.showDebrief
  );

  if (covered) {
    return (
      <div className="webgl-fallback">
        <span>Vista de pista pausada mientras revisas el panel de ingeniería o estrategia</span>
      </div>
    );
  }

  const showRacingLine = settings.showRacingLine ?? true;

  if (settings.renderMode === '3D') {
    return (
      <TrackScene3D
        simClient={getSimClient()}
        circuitId={circuitId}
        selectedDriverId={selectedDriverId}
        cameraMode={settings.cameraMode}
        simSpeed={simSpeed}
        batterySaver={settings.batterySaver}
        graphicsQuality={settings.graphicsQuality ?? (settings.batterySaver ? 'SAVER' : 'ULTRA')}
        visualStyle={settings.visualStyle ?? 'REALISTIC'}
        showRacingLine={showRacingLine}
        soundEnabled={settings.soundEnabled}
        paused={simSpeed === 0 && status === 'RACING'}
        roster={roster ?? FALLBACK_ROSTER}
        onFallback2D={() => updateSettings({ renderMode: '2D' })}
      />
    );
  }

  return (
    <TacticalMap2D
      simClient={getSimClient()}
      circuitId={circuitId}
      selectedDriverId={selectedDriverId}
      showRacingLine={showRacingLine}
      onSelectDriver={selectDriver}
    />
  );
}

function TowerOverlay() {
  const showTower = useUiStore((s) => s.showTower);
  const raceState = useRaceStore((s) => s.raceState!);

  return (
    <div className={`floating-tower-wrap ${showTower ? 'expanded' : 'collapsed'}`}>
      <button
        type="button"
        className="tower-toggle-chip"
        onClick={ui.toggleTower}
        title={showTower ? 'Ocultar torre de tiempos para vista completa' : 'Mostrar torre de tiempos'}
      >
        <ListOrdered size={13} />
        <span>Tiempos</span>
        {showTower ? <ChevronLeft size={13} /> : <ChevronRight size={13} />}
      </button>

      {showTower && (
        <div className="floating-tower-body">
          {raceState.quali ? (
            <QualiTower
              raceState={raceState}
              selectedDriverId={raceState.selectedDriverId}
              onSelectDriver={selectDriver}
            />
          ) : (
            <TimingTower
              raceState={raceState}
              selectedDriverId={raceState.selectedDriverId}
              onSelectDriver={selectDriver}
            />
          )}
        </div>
      )}
    </div>
  );
}

function MiniMapOverlay() {
  const renderMode = useCampaignStore((s) => s.settings.renderMode);
  const circuitId = useRaceStore((s) => s.raceState!.circuitId);
  const selectedDriverId = useRaceStore((s) => s.raceState!.selectedDriverId);
  const status = useRaceStore((s) => s.raceState!.status);
  const showMiniMap = useUiStore((s) => s.showMiniMap);
  const covered = useUiStore(
    (s) =>
      s.showPrototype || s.showSetup || s.showEngineering || s.showRookieGuide || s.showDebrief
  );

  if (renderMode !== '3D' || covered) return null;

  const circuit = getCircuitById(circuitId);
  const hasBanner = status === 'PRE_RACE' || status === 'FINISHED';

  return (
    <div
      className={`floating-minimap-wrap ${showMiniMap ? 'expanded' : 'collapsed'}${
        hasBanner ? ' has-stage-banner' : ''
      }`}
    >
      <button
        type="button"
        className="minimap-toggle-chip"
        onClick={ui.toggleMiniMap}
        title={showMiniMap ? 'Ocultar minimapa' : 'Mostrar minimapa'}
      >
        <MapIcon size={13} />
        <span>Mapa</span>
        {showMiniMap ? <ChevronRight size={13} /> : <ChevronLeft size={13} />}
      </button>

      {showMiniMap && (
        <div className="floating-minimap-body">
          <div className="minimap-header">
            <span className="minimap-title" title={circuit.name}>
              {circuit.flag} {circuit.name}
            </span>
            <button
              type="button"
              className="minimap-expand-btn"
              onClick={() => updateSettings({ renderMode: '2D' })}
              title="Ver mapa 2D completo"
              aria-label="Ver mapa 2D completo"
            >
              <Maximize2 size={11} />
              <span>2D</span>
            </button>
          </div>
          <div className="minimap-canvas-wrap">
            <TrackMiniMap
              simClient={getSimClient()}
              circuitId={circuitId}
              selectedDriverId={selectedDriverId}
              onSelectDriver={selectDriver}
            />
          </div>
        </div>
      )}
    </div>
  );
}

function PreRaceBanner() {
  const raceState = useRaceStore((s) => s.raceState!);
  const circuit = getCircuitById(raceState.circuitId);
  const modeTags: string[] = [];
  if (raceState.raceFormat === 'SPRINT') modeTags.push('⚡ SPRINT');
  if (raceState.difficulty === 'ROOKIE') modeTags.push('NOVATO');
  else if (raceState.difficulty === 'ELITE') modeTags.push('ÉLITE');

  return (
    <div className="stage-banner">
      <div>
        <span className="ov-kicker">
          {circuit.flag} {circuit.name} · {raceState.totalLaps} VUELTAS
          {modeTags.length > 0 ? ` · ${modeTags.join(' · ')}` : ''}
        </span>
        <strong>
          {raceState.qualified
            ? `Sales ${raceState.cars
                .filter((c) => c.isPlayer)
                .map((c) => `P${c.gridPosition} con ${c.code}`)
                .join(' y ')}. Autos en parque cerrado.`
            : 'Gánate la parrilla en la clasificación o sal con la prevista'}
        </strong>
      </div>
      <div className="ov-actions">
        {!raceState.qualified && (
          <button
            type="button"
            className="btn-secondary"
            onClick={() => ui.set({ showEngineering: true })}
          >
            <FlaskConical size={14} /> Ingeniería I+D
          </button>
        )}
        <button type="button" className="btn-secondary" onClick={() => ui.set({ showSetup: true })}>
          <Sparkles size={14} /> Modo / Garaje
        </button>
        {!raceState.qualified && (
          <button type="button" className="btn-secondary btn-quali" onClick={startQualifying}>
            <Timer size={14} /> Clasificación
          </button>
        )}
        <button type="button" className="btn-start-gp" onClick={startRace}>
          <Flag size={14} /> INICIAR CARRERA
        </button>
      </div>
    </div>
  );
}

function FinishBanner() {
  const raceState = useRaceStore((s) => s.raceState!);
  const podium = raceState.cars.slice(0, 3);
  const driverId = useDebriefAnalysis((s) => s.driverId);
  const analysis = useDebriefAnalysis((s) => (s.driverId ? s.byDriver[s.driverId] : undefined));
  const letter = analysis?.grade?.letter;
  const goals = useObjectivesStore((s) => s.goals);
  const goalsSet = goals ? goals.done + goals.failed : 0;

  // Works out the player's mark as soon as the flag falls, on the race as it ended.
  useEffect(() => {
    const race = useRaceStore.getState().raceState!;
    void analyse(race, carToAnalyse(race), getSimClient());
    return stopAnalysis;
  }, [raceState.raceId]);

  useEffect(() => {
    if (!letter) return;
    triggerHaptic(letter === 'S' || letter === 'A' ? 'success' : 'medium');
    if (!useCampaignStore.getState().settings.soundEnabled) return;
    if (letter === 'S' || letter === 'A') playCue('great');
    else if (letter === 'B') playCue('good');
  }, [letter]);

  return (
    <div className="stage-banner finish-banner">
      {driverId && (
        <StrategistCard
          code={raceState.cars.find((c) => c.driverId === driverId)?.code ?? ''}
          analysis={analysis}
          onOpen={() => ui.set({ showDebrief: true })}
        />
      )}
      <div>
        <span className="ov-kicker">
          {raceState.exhibition
            ? 'BANDERA A CUADROS · REPETICIÓN: NO SUMA PUNTOS'
            : 'BANDERA A CUADROS · PUNTOS, PRESUPUESTO Y HORAS DE TÚNEL GUARDADOS'}
        </span>
        <div className="podium-strip">
          {podium.map((c, i) => (
            <span key={c.driverId} className="podium-chip">
              <b>P{i + 1}</b> {c.code}
            </span>
          ))}
        </div>
        {goals && goalsSet > 0 && (
          <p className="goals-summary">
            <Target size={14} aria-hidden="true" /> Objetivos: <b>{goals.done} de {goalsSet}</b>
            {goals.bestStreak >= 2 && ` · racha de ${goals.bestStreak}`}
            {goals.earnedM > 0 && ` · +$${goals.earnedM.toFixed(1).replace('.', ',')}M de presupuesto`}
          </p>
        )}
      </div>
      <div className="ov-actions">
        <button
          type="button"
          className="btn-secondary btn-debrief"
          onClick={() => ui.set({ showDebrief: true })}
        >
          <History size={14} /> Analizar carrera
        </button>
        <button
          type="button"
          className="btn-secondary"
          onClick={() => ui.set({ showEngineering: true })}
        >
          <FlaskConical size={14} /> Ingeniería I+D
        </button>
        <button type="button" className="btn-secondary" onClick={() => ui.set({ showSeason: true })}>
          <Trophy size={14} /> Clasificación
        </button>
        <button type="button" className="btn-start-gp" onClick={() => ui.set({ showSetup: true })}>
          Siguiente GP
        </button>
      </div>
    </div>
  );
}

function CoachOverlay() {
  const showCoach = useCampaignStore((s) => s.settings.showEngineerCoach ?? true);
  const raceState = useRaceStore((s) => s.raceState!);
  const showObjectives = useCampaignStore((s) => s.settings.showObjectives ?? true);
  const objective = useObjectivesStore((s) => s.goals?.active ?? null);
  const news = useObjectivesStore((s) => s.news);
  const goal = showObjectives && raceState.status === 'RACING' && (objective !== null || news !== null);
  if (!showCoach && !goal) return null;
  return (
    <div className="engineer-stack">
      {goal && (
        <ObjectiveStrip
          raceState={raceState}
          objective={objective}
          news={news}
          onSelectDriver={selectDriver}
          onHide={toggleObjectives}
        />
      )}
      {showCoach && (
        <EngineerCoachBanner
          onlyNews={goal}
          raceState={raceState}
          selectedDriverId={raceState.selectedDriverId}
          onUpdateCommand={updateCommand}
          onSelectDriver={selectDriver}
          onOpenGuide={() => ui.set({ showRookieGuide: true })}
          onHideCoach={toggleEngineerCoach}
        />
      )}
    </div>
  );
}

function PitWall({ collapsed }: { collapsed: boolean }) {
  const raceState = useRaceStore((s) => s.raceState!);
  const mcResult = useRaceStore((s) => s.mcResult);
  const mcLoading = useRaceStore((s) => s.mcLoading);
  return (
    <CompactPitWallDock
      collapsed={collapsed}
      onToggleCollapsed={() => ui.setDockCollapsed(!collapsed)}
      raceState={raceState}
      selectedDriverId={raceState.selectedDriverId}
      mcResult={mcResult}
      mcLoading={mcLoading}
      onSelectDriver={selectDriver}
      onUpdateCommand={updateCommand}
      onRunMonteCarlo={() => void runMonteCarlo()}
      onApplyMonteCarlo={applyMonteCarloRecommendation}
      onTriggerSafetyCar={triggerSafetyCar}
    />
  );
}

function PitStopStatus() {
  const raceState = useRaceStore((s) => s.raceState!);
  const duels = usePitMomentStore((s) => s.duels);
  const moment = usePitMomentStore((s) => s.moment);
  return (
    <PitStopOverlay
      duels={duels}
      moment={moment}
      raceState={raceState}
      selectedDriverId={raceState.selectedDriverId}
      onSelectDriver={selectDriver}
      onUpdateCommand={updateCommand}
    />
  );
}

function BattleOverlay() {
  const circuitId = useRaceStore((s) => s.raceState!.circuitId);
  const selectedDriverId = useRaceStore((s) => s.raceState!.selectedDriverId);
  const cameraMode = useCampaignStore((s) => s.settings.cameraMode);
  const is3D = useCampaignStore((s) => s.settings.renderMode === '3D');
  const simSpeed = useRaceStore((s) => s.simSpeed);
  // At 16× a whole move lasts half a second: nothing to follow.
  if (simSpeed > 4) return null;
  const wholeField = is3D && cameraMode === 'BATTLE';
  return (
    <BattleBanner
      simClient={getSimClient()}
      lapKm={getCircuitById(circuitId).lengthKm}
      selectedDriverId={selectedDriverId}
      wholeField={wholeField}
      onWatch={is3D && !wholeField ? () => updateSettings({ cameraMode: 'BATTLE' }) : undefined}
    />
  );
}

function TrackStatusOverlay() {
  const raceState = useRaceStore((s) => s.raceState!);
  return <TrackStatusBanner raceState={raceState} />;
}

function Qualifying() {
  const raceState = useRaceStore((s) => s.raceState!);
  const is3D = useCampaignStore((s) => s.settings.renderMode === '3D');
  return (
    <QualiHud
      raceState={raceState}
      is3D={is3D}
      onOrder={orderQuali}
      onSimulate={simulateQuali}
      onFormGrid={formGridFromQuali}
      onSelectDriver={selectDriver}
    />
  );
}

/** Full-bleed race stage: track viewport with floating broadcast HUD. */
export function Stage() {
  const status = useRaceStore((s) => s.raceState!.status);
  const qualifying = useRaceStore((s) => s.raceState!.quali !== undefined);
  const dockPref = useUiStore((s) => s.dockPref);
  const hasBanner = status === 'PRE_RACE' || status === 'FINISHED';
  const dockCollapsed = isDockCollapsed(dockPref, hasBanner);

  // A new grid or the chequered flag hands the dock back to the automatic layout, so the
  // start / finish banner is never hidden behind the race tools.
  useEffect(() => {
    if (status === 'PRE_RACE' || status === 'FINISHED') ui.set({ dockPref: 'auto' });
  }, [status]);

  if (qualifying) {
    return (
      <main className="cinema-stage quali-stage">
        <section className="stage-viewport" aria-label="Clasificación en pista">
          <Viewport />
        </section>
        <TowerOverlay />
        <MiniMapOverlay />
        <MobileCameraChip />
        <Qualifying />
      </main>
    );
  }

  return (
    <main className={`cinema-stage${dockCollapsed ? ' dock-collapsed' : ''}`}>
      <section className="stage-viewport" aria-label="Visualización de Carrera a Pantalla Completa">
        <Viewport />
      </section>
      <TrackStatusOverlay />
      <TowerOverlay />
      <MiniMapOverlay />
      <MobileCameraChip />
      <CoachOverlay />
      {status === 'PRE_RACE' && <PreRaceBanner />}
      {status === 'RACING' && <StartLightsOverlay simClient={getSimClient()} />}
      {status === 'RACING' && <BattleOverlay />}
      {status === 'RACING' && <PitStopStatus />}
      {status === 'FINISHED' && <FinishBanner />}
      <PitWall collapsed={dockCollapsed} />
    </main>
  );
}
