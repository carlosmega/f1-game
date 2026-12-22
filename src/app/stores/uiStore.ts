import { create } from 'zustand';

/** Transient UI state: which panels/modals are open. */
interface UiStoreState {
  showTower: boolean;
  showMiniMap: boolean;
  showSetup: boolean;
  showSeason: boolean;
  showPrototype: boolean;
  showEngineering: boolean;
  showRookieGuide: boolean;
  showDebrief: boolean;
  saveFlash: boolean;
  /**
   * Race tools dock: 'auto' folds it while a start/finish banner is on screen and opens it
   * during the race; 'open' / 'closed' are the player's explicit choice.
   */
  dockPref: 'auto' | 'open' | 'closed';
}

export const useUiStore = create<UiStoreState>()(() => ({
  showTower: typeof window !== 'undefined' ? window.innerWidth >= 768 : true,
  showMiniMap: true,
  showSetup: false,
  showSeason: false,
  showPrototype:
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('prototype') === '1',
  showEngineering: false,
  showRookieGuide: false,
  showDebrief: false,
  saveFlash: false,
  dockPref: 'auto',
}));

/** Whether the race tools dock is folded down to its single-line tab. */
export function isDockCollapsed(pref: UiStoreState['dockPref'], hasBanner: boolean): boolean {
  return pref === 'closed' || (pref === 'auto' && hasBanner);
}

export const ui = {
  set: (patch: Partial<UiStoreState>) => useUiStore.setState(patch),
  toggleTower: () => useUiStore.setState((s) => ({ showTower: !s.showTower })),
  toggleMiniMap: () => useUiStore.setState((s) => ({ showMiniMap: !s.showMiniMap })),
  setDockCollapsed: (collapsed: boolean) =>
    useUiStore.setState({ dockPref: collapsed ? 'closed' : 'open' }),
};
