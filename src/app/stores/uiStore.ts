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
  saveFlash: boolean;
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
  saveFlash: false,
}));

export const ui = {
  set: (patch: Partial<UiStoreState>) => useUiStore.setState(patch),
  toggleTower: () => useUiStore.setState((s) => ({ showTower: !s.showTower })),
  toggleMiniMap: () => useUiStore.setState((s) => ({ showMiniMap: !s.showMiniMap })),
};
