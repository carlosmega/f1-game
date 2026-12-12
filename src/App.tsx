import {
  ChevronLeft,
  ChevronRight,
  Flag,
  ListOrdered,
  Sparkles,
  Trophy,
} from 'lucide-react';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CompactPitWallDock } from './components/CompactPitWallDock';
import { HeaderBar } from './components/HeaderBar';
import { PreRaceSetup } from './components/PreRaceSetup';
import { SeasonManager } from './components/SeasonManager';
import { TacticalMap2D } from './components/TacticalMap2D';
import { TimingTower } from './components/TimingTower';
import { TrackScene3D } from './components/TrackScene3D';
import { getCircuitById } from './engine/circuits';
import type {
  AppSettings,
  CustomLeagueConfig,
  DriverStrategyCommand,
  MonteCarloResult,
  RaceState,
  SeasonSaveData,
  SimSpeed,
  TyreCompound,
} from './engine/types';
import {
  applyRaceResultToSeason,
  createDefaultLeague,
  createDefaultSeason,
  DEFAULT_SETTINGS,
  deleteSavedRace,
  listSavedRaces,
  loadActiveLeague,
  loadActiveSeason,
  loadSettings,
  saveLeague,
  saveRaceSnapshot,
  saveSeason,
  saveSettings,
  type SavedRaceRecord,
} from './storage/db';
import { triggerHaptic } from './utils/haptics';
import { SimWorkerClient } from './worker/simClient';

const CarPrototypeModal = lazy(() =>
  import('./prototype/CarPrototypeModal').then((m) => ({ default: m.CarPrototypeModal }))
);

export function App() {
  const simClientRef = useRef<SimWorkerClient | null>(null);
  if (!simClientRef.current) {
    simClientRef.current = new SimWorkerClient();
  }
  const simClient = simClientRef.current;

  const [raceState, setRaceState] = useState<RaceState | null>(null);
  const [simSpeed, setSimSpeed] = useState<SimSpeed>(1);
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [league, setLeague] = useState<CustomLeagueConfig>(() => createDefaultLeague());
  const [season, setSeason] = useState<SeasonSaveData>(() => createDefaultSeason());
  const [savedRaces, setSavedRaces] = useState<SavedRaceRecord[]>([]);
  const [mcResult, setMcResult] = useState<MonteCarloResult | null>(null);
  const [mcLoading, setMcLoading] = useState(false);

  const [showTower, setShowTower] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 768 : true
  );
  const [showSetup, setShowSetup] = useState(false);
  const [showSeason, setShowSeason] = useState(false);
  const [showPrototype, setShowPrototype] = useState(() =>
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('prototype') === '1'
  );
  const [saveFlash, setSaveFlash] = useState(false);
  const recordedRaceIdsRef = useRef<Set<string>>(new Set());

  // Initialize worker subscription and load Dexie offline persistence
  useEffect(() => {
    let mounted = true;

    const unsubscribe = simClient.subscribe((nextState) => {
      if (!mounted) return;
      setRaceState(nextState);
    });

    (async () => {
      const [loadedSettings, loadedLeague, races] = await Promise.all([
        loadSettings(),
        loadActiveLeague(),
        listSavedRaces(),
      ]);
      const loadedSeason = await loadActiveSeason('redbull', loadedLeague);
      if (!mounted) return;
      setSettings(loadedSettings);
      setLeague(loadedLeague);
      setSeason(loadedSeason);
      setSavedRaces(races);

      simClient.setRoster(loadedLeague.teams, loadedLeague.drivers);

      const initialCircuit =
        loadedSeason.calendarCircuitIds[loadedSeason.currentRound] ??
        loadedLeague.calendarCircuitIds[0] ??
        'mexico';
      simClient.initRace({
        circuitId: initialCircuit,
        playerTeamId: loadedSeason.playerTeamId,
        forceWeather: 'AUTO',
      });
    })();

    return () => {
      mounted = false;
      unsubscribe();
    };
  }, [simClient]);

  useEffect(() => {
    return () => {
      simClientRef.current?.dispose();
      simClientRef.current = null;
    };
  }, []);

  // Auto-record finished race points into Dexie season standings
  useEffect(() => {
    if (!raceState || raceState.status !== 'FINISHED') return;
    if (recordedRaceIdsRef.current.has(raceState.raceId)) return;
    recordedRaceIdsRef.current.add(raceState.raceId);

    setSimSpeed(0);
    setSeason((prev) => {
      const updated = applyRaceResultToSeason(prev, raceState);
      void saveSeason(updated);
      return updated;
    });
  }, [raceState]);

  const selectedDriverId = raceState?.selectedDriverId ?? '';

  const runMonteCarlo = useCallback(
    async (driverIdOverride?: string) => {
      const targetId = driverIdOverride ?? raceState?.selectedDriverId;
      if (!targetId) return;
      setMcLoading(true);
      try {
        const res = await simClient.runMonteCarlo(targetId, settings.monteCarloIterations);
        setMcResult(res);
      } finally {
        setMcLoading(false);
      }
    },
    [raceState?.selectedDriverId, settings.monteCarloIterations, simClient]
  );

  const raceId = raceState?.raceId;
  useEffect(() => {
    if (!raceId || !selectedDriverId) return;
    void runMonteCarlo(selectedDriverId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [raceId]);

  const handleUpdateSettings = useCallback((next: AppSettings) => {
    setSettings(next);
    void saveSettings(next);
  }, []);

  const handleSetSpeed = useCallback(
    (speed: SimSpeed) => {
      setSimSpeed(speed);
      simClient.setSpeed(speed);
    },
    [simClient]
  );

  const handleStartRace = useCallback(() => {
    triggerHaptic('heavy');
    setSimSpeed(1);
    simClient.startRace();
  }, [simClient]);

  const handleUpdateCommand = useCallback(
    (driverId: string, patch: Partial<DriverStrategyCommand>) => {
      if (patch.pitRequested !== undefined) {
        triggerHaptic(patch.pitRequested ? 'warning' : 'light');
      } else if (patch.overrideArmed !== undefined) {
        triggerHaptic('medium');
      } else {
        triggerHaptic('light');
      }
      simClient.updateCommand(driverId, patch);
    },
    [simClient]
  );

  const handleSelectDriver = useCallback(
    (driverId: string) => {
      simClient.selectDriver(driverId);
    },
    [simClient]
  );

  const handleSaveLeague = useCallback(
    (nextLeague: CustomLeagueConfig, resetStandings: boolean) => {
      setLeague(nextLeague);
      void saveLeague(nextLeague);
      simClient.setRoster(nextLeague.teams, nextLeague.drivers);

      if (resetStandings) {
        const freshSeason = createDefaultSeason(season.playerTeamId, nextLeague);
        setSeason(freshSeason);
        void saveSeason(freshSeason);
        simClient.initRace({
          circuitId: nextLeague.calendarCircuitIds[0] ?? 'mexico',
          playerTeamId: freshSeason.playerTeamId,
          forceWeather: 'AUTO',
        });
      } else {
        setSeason((prev) => {
          const updated: SeasonSaveData = {
            ...prev,
            name: nextLeague.name,
            calendarCircuitIds: nextLeague.calendarCircuitIds,
          };
          void saveSeason(updated);
          return updated;
        });
      }
      triggerHaptic('success');
    },
    [season.playerTeamId, simClient]
  );

  const handleStartNewRace = useCallback(
    (config: {
      circuitId: string;
      playerTeamId: string;
      forceWeather: 'AUTO' | 'DRY' | 'MIXED' | 'WET';
      startingCompounds: Record<string, TyreCompound>;
    }) => {
      setShowSetup(false);
      setSimSpeed(1);
      setMcResult(null);
      simClient.initRace({
        circuitId: config.circuitId,
        playerTeamId: config.playerTeamId,
        forceWeather: config.forceWeather,
        startingCompounds: config.startingCompounds,
      });
      setSeason((prev) => {
        if (prev.playerTeamId === config.playerTeamId) return prev;
        const updated = { ...prev, playerTeamId: config.playerTeamId };
        void saveSeason(updated);
        return updated;
      });
    },
    [simClient]
  );

  const handleQuickSave = useCallback(async () => {
    if (!raceState) return;
    const circuit = getCircuitById(raceState.circuitId);
    await saveRaceSnapshot(raceState, `${circuit.city} — V${raceState.currentLap}`);
    const list = await listSavedRaces();
    setSavedRaces(list);
    triggerHaptic('success');
    setSaveFlash(true);
    setTimeout(() => setSaveFlash(false), 1600);
  }, [raceState]);

  const handleLoadRace = useCallback(
    (loaded: RaceState) => {
      setSimSpeed(0);
      simClient.loadRace(loaded);
    },
    [simClient]
  );

  const handleDeleteRace = useCallback(async (id: string) => {
    await deleteSavedRace(id);
    setSavedRaces(await listSavedRaces());
  }, []);

  const handleResetSeason = useCallback(async () => {
    const fresh = createDefaultSeason(season.playerTeamId, league);
    await saveSeason(fresh);
    setSeason(fresh);
  }, [season.playerTeamId, league]);

  const handleRefreshStorage = useCallback(async () => {
    const [s, l, r] = await Promise.all([
      loadSettings(),
      loadActiveLeague(),
      listSavedRaces(),
    ]);
    const se = await loadActiveSeason(season.playerTeamId, l);
    setSettings(s);
    setLeague(l);
    setSeason(se);
    setSavedRaces(r);
    simClient.setRoster(l.teams, l.drivers);
  }, [season.playerTeamId, simClient]);

  const handleApplyMc = useCallback(
    (compound: TyreCompound, pitNow: boolean) => {
      if (!raceState) return;
      const target =
        raceState.cars.find((c) => c.driverId === raceState.selectedDriverId && c.isPlayer) ??
        raceState.cars.find((c) => c.isPlayer);
      if (!target) return;
      simClient.updateCommand(target.driverId, {
        nextCompound: compound,
        pitRequested: pitNow,
      });
    },
    [raceState, simClient]
  );

  const podium = useMemo(() => {
    if (!raceState || raceState.status !== 'FINISHED') return [];
    return raceState.cars.slice(0, 3);
  }, [raceState]);

  if (!raceState) {
    return (
      <div className="boot-screen">
        <h1>APEX 26</h1>
        <p>Inicializando motor físico F1 2026 en Web Worker...</p>
      </div>
    );
  }

  const circuit = getCircuitById(raceState.circuitId);

  return (
    <div className="app-shell">
      <h1 className="sr-only">APEX 26 — Simulador de Estrategia de Fórmula 1 Reglamento 2026</h1>

      <HeaderBar
        raceState={raceState}
        simSpeed={simSpeed}
        settings={settings}
        onSetSpeed={handleSetSpeed}
        onStartRace={handleStartRace}
        onToggleRenderMode={() =>
          handleUpdateSettings({
            ...settings,
            renderMode: settings.renderMode === '3D' ? '2D' : '3D',
          })
        }
        onCycleQuality={() => {
          const cur = settings.graphicsQuality ?? (settings.batterySaver ? 'SAVER' : 'ULTRA');
          const next = cur === 'ULTRA' ? 'STANDARD' : cur === 'STANDARD' ? 'SAVER' : 'ULTRA';
          handleUpdateSettings({
            ...settings,
            graphicsQuality: next,
            batterySaver: next === 'SAVER',
          });
        }}
        onChangeCamera={(cameraMode) => handleUpdateSettings({ ...settings, cameraMode })}
        onQuickSave={handleQuickSave}
        onOpenSetup={() => setShowSetup(true)}
        onOpenSeason={() => setShowSeason(true)}
        onOpenPrototype={() => setShowPrototype(true)}
        saveFlash={saveFlash}
      />

      {/* Full-Bleed Cinema Race Stage (90%+ screen visibility with floating broadcast HUD) */}
      <main className="cinema-stage">
        {/* Background Full-Viewport 3D / 2D Track */}
        <section className="stage-viewport" aria-label="Visualización de Carrera a Pantalla Completa">
          {showPrototype || showSetup ? (
            <div className="webgl-fallback">
              <span>Vista de pista pausada mientras inspeccionas el monoplaza 3D</span>
            </div>
          ) : settings.renderMode === '3D' ? (
            <TrackScene3D
              simClient={simClient}
              circuitId={raceState.circuitId}
              selectedDriverId={selectedDriverId}
              cameraMode={settings.cameraMode}
              simSpeed={simSpeed}
              batterySaver={settings.batterySaver}
              graphicsQuality={settings.graphicsQuality ?? (settings.batterySaver ? 'SAVER' : 'ULTRA')}
              paused={simSpeed === 0 && raceState.status === 'RACING'}
              onFallback2D={() => handleUpdateSettings({ ...settings, renderMode: '2D' })}
            />
          ) : (
            <TacticalMap2D
              simClient={simClient}
              circuitId={raceState.circuitId}
              selectedDriverId={selectedDriverId}
              onSelectDriver={handleSelectDriver}
            />
          )}
        </section>

        {/* Floating Collapsible F1 TV Left Timing Tower Overlay */}
        <div className={`floating-tower-wrap ${showTower ? 'expanded' : 'collapsed'}`}>
          <button
            type="button"
            className="tower-toggle-chip"
            onClick={() => setShowTower((v) => !v)}
            title={showTower ? 'Ocultar torre de tiempos para vista completa' : 'Mostrar torre de tiempos'}
          >
            <ListOrdered size={13} />
            <span>Tiempos</span>
            {showTower ? <ChevronLeft size={13} /> : <ChevronRight size={13} />}
          </button>

          {showTower && (
            <div className="floating-tower-body">
              <TimingTower
                raceState={raceState}
                selectedDriverId={selectedDriverId}
                onSelectDriver={handleSelectDriver}
              />
            </div>
          )}
        </div>

        {/* Pre-Race Floating Hero Launch Banner */}
        {raceState.status === 'PRE_RACE' && (
          <div className="stage-banner">
            <div>
              <span className="ov-kicker">
                {circuit.flag} {circuit.name} · {circuit.laps} VUELTAS
              </span>
              <strong>Parrilla formada — Ajusta estrategia o arranca el Gran Premio</strong>
            </div>
            <div className="ov-actions">
              <button
                type="button"
                className="btn-secondary"
                onClick={() => setShowSetup(true)}
              >
                <Sparkles size={14} /> Garaje 3D
              </button>
              <button type="button" className="btn-start-gp" onClick={handleStartRace}>
                <Flag size={14} /> INICIAR CARRERA
              </button>
            </div>
          </div>
        )}

        {/* Post-Race Checkered Flag Podium Banner */}
        {raceState.status === 'FINISHED' && (
          <div className="stage-banner finish-banner">
            <div>
              <span className="ov-kicker">BANDERA A CUADROS · PUNTOS GUARDADOS EN TEMPORADA</span>
              <div className="podium-strip">
                {podium.map((c, i) => (
                  <span key={c.driverId} className="podium-chip">
                    <b>P{i + 1}</b> {c.code}
                  </span>
                ))}
              </div>
            </div>
            <div className="ov-actions">
              <button
                type="button"
                className="btn-secondary"
                onClick={() => setShowSeason(true)}
              >
                <Trophy size={14} /> Clasificación
              </button>
              <button
                type="button"
                className="btn-start-gp"
                onClick={() => setShowSetup(true)}
              >
                Siguiente GP
              </button>
            </div>
          </div>
        )}

        {/* Bottom Compact F1 Manager Command Dock + Contextual Floating Popovers */}
        <CompactPitWallDock
          raceState={raceState}
          selectedDriverId={selectedDriverId}
          mcResult={mcResult}
          mcLoading={mcLoading}
          onSelectDriver={handleSelectDriver}
          onUpdateCommand={handleUpdateCommand}
          onRunMonteCarlo={() => void runMonteCarlo()}
          onApplyMonteCarlo={handleApplyMc}
          onTriggerSafetyCar={(type) => simClient.triggerSafetyCar(type)}
        />
      </main>

      {/* Modals */}
      {showSetup && (
        <PreRaceSetup
          initialCircuitId={raceState.circuitId}
          initialTeamId={raceState.playerTeamId}
          onStartNewRace={handleStartNewRace}
          onClose={() => setShowSetup(false)}
        />
      )}

      {showSeason && (
        <SeasonManager
          season={season}
          league={league}
          savedRaces={savedRaces}
          settings={settings}
          onUpdateSettings={handleUpdateSettings}
          onSaveLeague={handleSaveLeague}
          onLoadRace={handleLoadRace}
          onDeleteRace={handleDeleteRace}
          onResetSeason={handleResetSeason}
          onImported={() => void handleRefreshStorage()}
          onClose={() => setShowSeason(false)}
        />
      )}

      {showPrototype && (
        <Suspense fallback={null}>
          <CarPrototypeModal
            initialTeamId={raceState.playerTeamId}
            onClose={() => setShowPrototype(false)}
          />
        </Suspense>
      )}
    </div>
  );
}

export default App;
