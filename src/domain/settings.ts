import type { AppSettings } from './types';

function detectDefaultQuality(): 'ULTRA' | 'STANDARD' {
  if (typeof window === 'undefined') return 'ULTRA';
  const narrow = window.innerWidth <= 900;
  const coarse = typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
  return narrow || coarse ? 'STANDARD' : 'ULTRA';
}

export const VALID_CAMERA_MODES = ['BATTLE', 'TV_HELI', 'TV_TRACKSIDE', 'CHASE', 'ONBOARD'] as const;

export const DEFAULT_SETTINGS: AppSettings = {
  renderMode: '3D',
  cameraMode: 'TV_HELI',
  soundEnabled: true,
  batterySaver: false,
  graphicsQuality: detectDefaultQuality(),
  visualStyle: 'REALISTIC',
  showRacingLine: true,
  showEngineerCoach: true,
  showObjectives: true,
  difficulty: 'ROOKIE',
  raceFormat: 'GP',
  monteCarloIterations: 240,
};

export function normalizeSettings(raw?: Partial<AppSettings>): AppSettings {
  const merged = { ...DEFAULT_SETTINGS, ...raw };
  const cam = merged.cameraMode as string;
  if (!(VALID_CAMERA_MODES as readonly string[]).includes(cam)) {
    merged.cameraMode = 'TV_HELI';
  }
  return merged;
}
