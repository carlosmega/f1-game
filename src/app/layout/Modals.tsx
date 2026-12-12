import { lazy, Suspense } from 'react';
import { leagueRoster } from '../../domain/league/league';
import { PreRaceSetup } from '../../features/pre-race/PreRaceSetup';
import { SeasonManager } from '../../features/season/SeasonManager';
import {
  deleteRace,
  loadRace,
  refreshFromStorage,
  resetSeason,
  saveLeagueConfig,
  startNewRace,
  updateSettings,
} from '../actions';
import { useCampaignStore } from '../stores/campaignStore';
import { useRaceStore } from '../stores/raceStore';
import { ui, useUiStore } from '../stores/uiStore';

const CarPrototypeModal = lazy(() =>
  import('../../features/garage/CarPrototypeModal').then((m) => ({ default: m.CarPrototypeModal }))
);

function SetupModal() {
  const circuitId = useRaceStore((s) => s.raceState!.circuitId);
  const playerTeamId = useRaceStore((s) => s.raceState!.playerTeamId);
  const league = useCampaignStore((s) => s.league);
  return (
    <PreRaceSetup
      roster={leagueRoster(league)}
      initialCircuitId={circuitId}
      initialTeamId={playerTeamId}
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

export function Modals() {
  const { showSetup, showSeason, showPrototype } = useUiStore();
  return (
    <>
      {showSetup && <SetupModal />}
      {showSeason && <SeasonModal />}
      {showPrototype && <PrototypeModal />}
    </>
  );
}
