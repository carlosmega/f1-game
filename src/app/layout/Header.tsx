import { HeaderBar } from '../../features/race-hud/HeaderBar';
import {
  cycleGraphicsQuality,
  quickSave,
  setSimSpeed,
  startRace,
  toggleRacingLine,
  toggleRenderMode,
  toggleVisualStyle,
  updateSettings,
} from '../actions';
import { useCampaignStore } from '../stores/campaignStore';
import { useRaceStore } from '../stores/raceStore';
import { ui, useUiStore } from '../stores/uiStore';

export function Header() {
  const raceState = useRaceStore((s) => s.raceState);
  const simSpeed = useRaceStore((s) => s.simSpeed);
  const settings = useCampaignStore((s) => s.settings);
  const saveFlash = useUiStore((s) => s.saveFlash);
  if (!raceState) return null;

  return (
    <HeaderBar
      raceState={raceState}
      simSpeed={simSpeed}
      settings={settings}
      onSetSpeed={setSimSpeed}
      onStartRace={startRace}
      onToggleRenderMode={toggleRenderMode}
      onToggleRacingLine={toggleRacingLine}
      onCycleQuality={cycleGraphicsQuality}
      onToggleStyle={toggleVisualStyle}
      onChangeCamera={(cameraMode) => updateSettings({ cameraMode })}
      onQuickSave={() => void quickSave()}
      onOpenSetup={() => ui.set({ showSetup: true })}
      onOpenSeason={() => ui.set({ showSeason: true })}
      onOpenPrototype={() => ui.set({ showPrototype: true })}
      saveFlash={saveFlash}
    />
  );
}
