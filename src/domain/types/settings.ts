import type { DifficultyLevel, RaceFormat } from './primitives';

export interface AppSettings {
  renderMode: '3D' | '2D';
  cameraMode: 'TV_HELI' | 'TV_TRACKSIDE' | 'CHASE' | 'ONBOARD' | 'OVERVIEW';
  soundEnabled: boolean;
  batterySaver: boolean;
  graphicsQuality?: 'ULTRA' | 'STANDARD' | 'SAVER';
  /** 3D look: photographic PBR ('REALISTIC') or flat pastel diorama ('CLEAN'). */
  visualStyle?: 'REALISTIC' | 'CLEAN';
  /** Show the color-coded F1 optimal racing line (Green: throttle, Yellow: apex, Red: braking). */
  showRacingLine?: boolean;
  /** Show live Race Engineer advice & rookie visual explanations during the race. */
  showEngineerCoach?: boolean;
  /** Preferred race difficulty for new races. */
  difficulty?: DifficultyLevel;
  /** Preferred race format (Full GP vs 10-lap Sprint). */
  raceFormat?: RaceFormat;
  monteCarloIterations: number;
}
