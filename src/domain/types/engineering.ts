export type UpgradeDepartmentId =
  | 'floor'
  | 'aero'
  | 'powerUnit'
  | 'suspension'
  | 'pitCrew';

export type WingSetupLevel = -2 | -1 | 0 | 1 | 2;
export type CoolingSetupLevel = -1 | 0 | 1;

export interface DepartmentUpgradeProgress {
  /** Current installed upgrade level (0..5). */
  level: number;
  /** Number of levels developed using extra Wind Tunnel (ATR) calibration (+25% effect). */
  windTunnelBoosted: number;
}

export interface CircuitCarSetup {
  /** -2 Low Drag (Monza) .. 0 Balanced .. +2 High Downforce (Monaco). */
  wingSetup: WingSetupLevel;
  /** -1 Aggressive pace/hotter tyres, 0 Balanced, +1 Extra cooling/longer tyre life. */
  coolingSetup: CoolingSetupLevel;
}

export interface EngineeringState {
  /** Remaining R&D development budget in USD millions. */
  budgetM: number;
  /** Remaining FIA ATR wind tunnel hours. */
  windTunnelHours: number;
  /** Remaining CFD aerodynamic simulation runs. */
  cfdTokens: number;
  /** Installed upgrade levels per department. */
  upgrades: Record<UpgradeDepartmentId, DepartmentUpgradeProgress>;
  /** Car setup chosen for the upcoming Grand Prix. */
  setup: CircuitCarSetup;
  /** Total upgrades installed this season. */
  totalUpgradesInstalled: number;
  /** Recent development log entries. */
  history: Array<{
    id: string;
    department: UpgradeDepartmentId;
    level: number;
    usedWindTunnelBoost: boolean;
    costM: number;
    windTunnelHoursSpent: number;
    timestamp: number;
  }>;
}

export interface UpgradeDepartmentSpec {
  id: UpgradeDepartmentId;
  name: string;
  shortName: string;
  tagline: string;
  description: string;
  rookieTip: string;
  maxLevel: number;
  baseCostM: number;
  costStepM: number;
  baseWindTunnelHours: number;
  boostWindTunnelHours: number;
  /** Primary metric delta per standard level. */
  paceDeltaPerLevel: number;
  aeroDeltaPerLevel: number;
  ersDeltaPerLevel: number;
  tyreWearDeltaPerLevel: number;
  pitCrewDeltaPerLevel: number;
}

export interface WindTunnelSimulationResult {
  circuitId: string;
  baseLapTimeSec: number;
  projectedLapTimeSec: number;
  /** Negative = faster lap time (e.g. -0.45s/lap). */
  lapDeltaSec: number;
  baseTopSpeedKmh: number;
  projectedTopSpeedKmh: number;
  downforceIndex: number;
  dragIndex: number;
  tyreLifeMediumLaps: number;
  baseTyreLifeMediumLaps: number;
  pitStopSec: number;
  projectedTeamRank: number;
  baseTeamRank: number;
  setupSuitability: 'OPTIMAL' | 'GOOD' | 'MISMATCH';
  setupFeedback: string;
  aeroRecommendation: string;
}
