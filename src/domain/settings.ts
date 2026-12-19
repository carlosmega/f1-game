import type { AppSettings } from './types';

function detectDefaultQuality(): 'ULTRA' | 'STANDARD' {
  if (typeof window === 'undefined') return 'ULTRA';
  const narrow = window.innerWidth <= 900;
  const coarse = typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
  return narrow || coarse ? 'STANDARD' : 'ULTRA';
}

export const DEFAULT_SETTINGS: AppSettings = {
  renderMode: '3D',
  cameraMode: 'TV_HELI',
  soundEnabled: true,
  batterySaver: false,
  graphicsQuality: detectDefaultQuality(),
  visualStyle: 'REALISTIC',
  showRacingLine: true,
  showEngineerCoach: true,
  difficulty: 'ROOKIE',
  raceFormat: 'GP',
  monteCarloIterations: 240,
};
