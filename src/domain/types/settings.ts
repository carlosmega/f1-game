export interface AppSettings {
  renderMode: '3D' | '2D';
  cameraMode: 'TV_HELI' | 'CHASE' | 'ONBOARD' | 'OVERVIEW';
  soundEnabled: boolean;
  batterySaver: boolean;
  graphicsQuality?: 'ULTRA' | 'STANDARD' | 'SAVER';
  monteCarloIterations: number;
}
