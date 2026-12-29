import { lazy, Suspense } from 'react';
import { leagueRoster } from '../../domain/league/league';
import { EngineeringModal } from '../../features/engineering/EngineeringModal';
import { PreRaceSetup } from '../../features/pre-race/PreRaceSetup';
import { RookieGuideModal } from '../../features/race-hud/RookieGuideModal';
import { SeasonManager } from '../../features/season/SeasonManager';
import {
  applyEngineeringToPreRace,
  deleteRace,
  developCarUpgrade,
  loadRace,
  refreshFromStorage,
  replayFrom,
  resetSeason,
  saveLeagueConfig,
  startNewRace,
  toggleEngineerCoach,
  toggleObjectives,
  updateCircuitCarSetup,
  updateSettings,
} from '../actions';
import { getSimClient } from '../simClient';
import { useCampaignStore } from '../stores/campaignStore';
import { useRaceStore } from '../stores/raceStore';
import { ui, useUiStore } from '../stores/uiStore';
import { analyse, carToAnalyse, useDebriefAnalysis } from '../../features/debrief/debriefAnalysis';

const CarPrototypeModal = lazy(() =>
  import('../../features/garage/CarPrototypeModal').then((m) => ({ default: m.CarPrototypeModal }))
);

const DebriefModal = lazy(() =>
  import('../../features/debrief/DebriefModal').then((m) => ({ default: m.DebriefModal }))
);
const closeDebrief = () => ui.set({ showDebrief: false });

function SetupModal() {
  const raceState = useRaceStore((s) => s.raceState!);
  const league = useCampaignStore((s) => s.league);
  const settings = useCampaignStore((s) => s.settings);
  return (
    <PreRaceSetup
      roster={leagueRoster(league)}
      initialCircuitId={raceState.circuitId}
      initialTeamId={raceState.playerTeamId}
      initialDifficulty={raceState.difficulty ?? settings.difficulty ?? 'ROOKIE'}
      initialRaceFormat={raceState.raceFormat ?? settings.raceFormat ?? 'GP'}
      onStartNewRace={startNewRace}
      onClose={() => ui.set({ showSetup: false })}
    />
  );
}

function SeasonModal() {
  const { season, league, savedRaces, settings } = useCampaignStore();
  return (
    <SeasonManager
      season={season}
      league={league}
      savedRaces={savedRaces}
      settings={settings}
      onUpdateSettings={updateSettings}
      onSaveLeague={saveLeagueConfig}
      onLoadRace={loadRace}
      onDeleteRace={(id) => void deleteRace(id)}
      onResetSeason={() => void resetSeason()}
      onImported={() => void refreshFromStorage()}
      onClose={() => ui.set({ showSeason: false })}
    />
  );
}

function PrototypeModal() {
  const playerTeamId = useRaceStore((s) => s.raceState!.playerTeamId);
  const league = useCampaignStore((s) => s.league);
  return (
    <Suspense fallback={null}>
      <CarPrototypeModal
        roster={leagueRoster(league)}
        initialTeamId={playerTeamId}
        onClose={() => ui.set({ showPrototype: false })}
      />
    </Suspense>
  );
}

function EngineeringOverlay() {
  const raceState = useRaceStore((s) => s.raceState!);
  const { season, league } = useCampaignStore();
  return (
    <EngineeringModal
      roster={leagueRoster(league)}
      playerTeamId={raceState.playerTeamId}
      initialCircuitId={raceState.circuitId}
      raceStatus={raceState.qualified && raceState.status === 'PRE_RACE' ? 'RACING' : raceState.status}
      engineering={season.engineering}
      onDevelopUpgrade={developCarUpgrade}
      onUpdateSetup={updateCircuitCarSetup}
      onApplyAndClose={(circuitId) => {
        applyEngineeringToPreRace(circuitId);
        ui.set({ showEngineering: false });
      }}
      onClose={() => ui.set({ showEngineering: false })}
    />
  );
}

function RookieGuideOverlay() {
  const showCoach = useCampaignStore((s) => s.settings.showEngineerCoach ?? true);
  const showObjectives = useCampaignStore((s) => s.settings.showObjectives ?? true);
  return (
    <RookieGuideModal
      showObjectives={showObjectives}
      onToggleObjectives={toggleObjectives}
      showCoach={showCoach}
      onToggleCoach={toggleEngineerCoach}
      onOpenEngineering={() => ui.set({ showEngineering: true })}
      onClose={() => ui.set({ showRookieGuide: false })}
    />
  );
}

function DebriefOverlay() {
  const race = useRaceStore((s) => s.raceState!);
  const driverId = useDebriefAnalysis((s) => s.driverId) ?? carToAnalyse(race);
  const analysis = useDebriefAnalysis((s) => s.byDriver[driverId]);
  if (race.status !== 'FINISHED') return null;
  return (
    <Suspense fallback={null}>
      <DebriefModal
        race={race}
        analysis={analysis}
        driverId={driverId}
        onSelectDriver={(id) => void analyse(race, id, getSimClient())}
        onReplayFrom={replayFrom}
        onClose={closeDebrief}
      />
    </Suspense>
  );
}

export function Modals() {
  const { showSetup, showSeason, showPrototype, showEngineering, showRookieGuide, showDebrief } =
    useUiStore();
  return (
    <>
      {showSetup && <SetupModal />}
      {showSeason && <SeasonModal />}
      {showPrototype && <PrototypeModal />}
      {showEngineering && <EngineeringOverlay />}
      {showRookieGuide && <RookieGuideOverlay />}
      {showDebrief && <DebriefOverlay />}
    </>
  );
}
