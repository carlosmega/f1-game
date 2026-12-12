import {
  Activity,
  Cpu,
  Flag,
  ListOrdered,
  Radio,
  Sliders,
  Sparkles,
  Trophy,
} from 'lucide-react';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { HeaderBar } from './components/HeaderBar';
import { MonteCarloPanel } from './components/MonteCarloPanel';
import { PreRaceSetup } from './components/PreRaceSetup';
import { RaceControlFeed } from './components/RaceControlFeed';
import { SeasonManager } from './components/SeasonManager';
import { StrategyDeck } from './components/StrategyDeck';
import { TacticalMap2D } from './components/TacticalMap2D';
import { TelemetryPanel } from './components/TelemetryPanel';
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

type CenterAnalyticsTab = 'MONTE_CARLO' | 'TELEMETRY' | 'FEED';
type MobileTab = 'STRATEGY' | 'MONTE_CARLO' | 'TELEMETRY' | 'TIMING' | 'FEED';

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

  const [centerTab, setCenterTab] = useState<CenterAnalyticsTab>('MONTE_CARLO');
  const [mobileTab, setMobileTab] = useState<MobileTab>('STRATEGY');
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
      const loadedSeason = await loadActiveSeason('mclaren', loadedLeague);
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

  // Clean up Web Worker on full unmount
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

  // Trigger initial Monte Carlo snapshot whenever a new race initializes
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
        onChangeCamera={(cameraMode) => handleUpdateSettings({ ...settings, cameraMode })}
        onQuickSave={handleQuickSave}
        onOpenSetup={() => setShowSetup(true)}
        onOpenSeason={() => setShowSeason(true)}
        onOpenPrototype={() => setShowPrototype(true)}
        saveFlash={saveFlash}
      />

      {/* Main Pit Wall Workspace */}
      <main className="pitwall-grid">
        {/* Column 1: Live 20-Car Timing Tower (always visible on desktop, tab on mobile) */}
        <div className={`col-timing ${mobileTab === 'TIMING' ? 'mobile-show' : ''}`}>
          <TimingTower
            raceState={raceState}
            selectedDriverId={selectedDriverId}
            onSelectDriver={handleSelectDriver}
          />
        </div>

        {/* Column 2: 3D/2D Track Viewport + Analytics Deck */}
        <div className="col-center">
          <section className="track-viewport-card" aria-label="Visualización de Carrera">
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
                batterySaver={settings.batterySaver}
                onFallback2D={() =>
                  handleUpdateSettings({ ...settings, renderMode: '2D' })
                }
              />
            ) : (
              <TacticalMap2D
                simClient={simClient}
                circuitId={raceState.circuitId}
                selectedDriverId={selectedDriverId}
                onSelectDriver={handleSelectDriver}
              />
            )}

            {/* Floating Pre-Race Overlay CTA */}
            {raceState.status === 'PRE_RACE' && (
              <div className="viewport-overlay-banner">
                <div>
                  <span className="ov-kicker">
                    {circuit.flag} {circuit.name} · {circuit.laps} VUELTAS
                  </span>
                  <strong>Parrilla formada — Ajusta tu estrategia o inspecciona el monoplaza 2026</strong>
                </div>
                <div className="ov-actions">
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => setShowSetup(true)}
                  >
                    <Sparkles size={14} /> Garaje 3D / Configurar
                  </button>
                  <button type="button" className="btn-start-gp" onClick={handleStartRace}>
                    <Flag size={14} /> INICIAR CARRERA
                  </button>
                </div>
              </div>
            )}

            {/* Post-Race Checkered Flag Podium Banner */}
            {raceState.status === 'FINISHED' && (
              <div className="viewport-overlay-banner finish-banner">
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
                    Siguiente Gran Premio
                  </button>
                </div>
              </div>
            )}
          </section>

          {/* Desktop Analytics Tabs below the 3D/2D viewport */}
          <section className="analytics-dock">
            <div className="dock-tabs">
              <button
                type="button"
                className={centerTab === 'MONTE_CARLO' ? 'active' : ''}
                onClick={() => setCenterTab('MONTE_CARLO')}
              >
                <Cpu size={14} /> Monte Carlo
              </button>
              <button
                type="button"
                className={centerTab === 'TELEMETRY' ? 'active' : ''}
                onClick={() => setCenterTab('TELEMETRY')}
              >
                <Activity size={14} /> Telemetría uPlot
              </button>
              <button
                type="button"
                className={centerTab === 'FEED' ? 'active' : ''}
                onClick={() => setCenterTab('FEED')}
              >
                <Radio size={14} /> Clima & Radio ({raceState.events.length})
              </button>
            </div>

            <div className="dock-body">
              {centerTab === 'MONTE_CARLO' && (
                <MonteCarloPanel
                  result={mcResult}
                  loading={mcLoading}
                  onRunSimulation={() => void runMonteCarlo()}
                  onApplyRecommendation={handleApplyMc}
                />
              )}
              {centerTab === 'TELEMETRY' && (
                <TelemetryPanel raceState={raceState} selectedDriverId={selectedDriverId} />
              )}
              {centerTab === 'FEED' && (
                <RaceControlFeed
                  raceState={raceState}
                  onTriggerSafetyCar={(type) => simClient.triggerSafetyCar(type)}
                />
              )}
            </div>
          </section>
        </div>

        {/* Column 3: Mobile-First Strategy Deck */}
        <div className={`col-strategy ${mobileTab === 'STRATEGY' ? 'mobile-show' : ''}`}>
          <StrategyDeck
            raceState={raceState}
            selectedDriverId={selectedDriverId}
            onSelectDriver={handleSelectDriver}
            onUpdateCommand={handleUpdateCommand}
          />
        </div>

        {/* Mobile-only conditional secondary panels */}
        {mobileTab === 'MONTE_CARLO' && (
          <div className="mobile-only-panel">
            <MonteCarloPanel
              result={mcResult}
              loading={mcLoading}
              onRunSimulation={() => void runMonteCarlo()}
              onApplyRecommendation={handleApplyMc}
            />
          </div>
        )}
        {mobileTab === 'TELEMETRY' && (
          <div className="mobile-only-panel">
            <TelemetryPanel raceState={raceState} selectedDriverId={selectedDriverId} />
          </div>
        )}
        {mobileTab === 'FEED' && (
          <div className="mobile-only-panel">
            <RaceControlFeed
              raceState={raceState}
              onTriggerSafetyCar={(type) => simClient.triggerSafetyCar(type)}
            />
          </div>
        )}
      </main>

      {/* Mobile Bottom Navigation Bar (iOS Safe-Area Aware) */}
      <nav className="mobile-bottom-nav" aria-label="Navegación táctil del muro de boxes">
        <button
          type="button"
          className={mobileTab === 'STRATEGY' ? 'active' : ''}
          onClick={() => setMobileTab('STRATEGY')}
        >
          <Sliders size={18} />
          <span>Estrategia</span>
        </button>
        <button
          type="button"
          className={mobileTab === 'MONTE_CARLO' ? 'active' : ''}
          onClick={() => setMobileTab('MONTE_CARLO')}
        >
          <Cpu size={18} />
          <span>Monte Carlo</span>
        </button>
        <button
          type="button"
          className={mobileTab === 'TELEMETRY' ? 'active' : ''}
          onClick={() => setMobileTab('TELEMETRY')}
        >
          <Activity size={18} />
          <span>Telemetría</span>
        </button>
        <button
          type="button"
          className={mobileTab === 'TIMING' ? 'active' : ''}
          onClick={() => setMobileTab('TIMING')}
        >
          <ListOrdered size={18} />
          <span>Tiempos</span>
        </button>
        <button
          type="button"
          className={mobileTab === 'FEED' ? 'active' : ''}
          onClick={() => setMobileTab('FEED')}
        >
          <Radio size={18} />
          <span>Clima</span>
        </button>
      </nav>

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
