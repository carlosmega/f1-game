export type TyreCompound = 'SOFT' | 'MEDIUM' | 'HARD' | 'INTER' | 'WET';

export type PaceMode = 'CONSERVE' | 'NEUTRAL' | 'PUSH' | 'ATTACK';

export type ErsMode = 'RECHARGE' | 'BALANCED' | 'DEPLOY';

export type AeroMode = 'AUTO' | 'Z_MODE' | 'X_MODE';

export type ActiveAeroState = 'Z' | 'X';

export type WeatherCondition = 'DRY' | 'LIGHT_RAIN' | 'HEAVY_RAIN';

export type TrackFlag = 'GREEN' | 'YELLOW' | 'VSC' | 'SC';

export type SimSpeed = 0 | 1 | 2 | 4 | 16;

export interface TrackPoint {
  x: number;
  y: number;
  z: number;
  /** True on high-speed straights where X-Mode active aero is optimal */
  isStraight: boolean;
  /** Corner severity 0 (straight) to 1 (hairpin) */
  curvature: number;
  /** Sector index: 1, 2, or 3 */
  sector: 1 | 2 | 3;
}

export interface CircuitDefinition {
  id: string;
  name: string;
  country: string;
  city: string;
  flag: string;
  laps: number;
  lengthKm: number;
  baseLapTimeSec: number;
  pitLaneLossSec: number;
  /** Multiplier for mechanical/thermal tyre wear (0.7 low .. 1.45 high) */
  tyreStress: number;
  /** Fraction of lap spent in X-Mode straights (0.25 .. 0.72) */
  straightRatio: number;
  /** Overtaking ease 0.2 (Monaco) to 0.95 (Monza) */
  overtakingFactor: number;
  /** Base dry track temp in °C */
  baseTrackTemp: number;
  /** Probability of dynamic rain during the GP (0..1) */
  rainChance: number;
  /** Normalized 2D/3D track control points */
  controlPoints: Array<{ x: number; y: number; z: number; isStraight?: boolean }>;
  /** Pre-sampled dense loop points */
  sampledPoints?: TrackPoint[];
}

export interface TeamDefinition {
  id: string;
  name: string;
  shortName: string;
  primaryColor: string;
  secondaryColor: string;
  accentColor: string;
  /** Base chassis & PU performance offset in seconds per lap (0.0 = fastest) */
  carPaceDelta: number;
  /** Active aero efficiency (0.95..1.06) */
  aeroEfficiency: number;
  /** 2026 MGU-K hybrid harvesting efficiency (0.94..1.06) */
  ersEfficiency: number;
  /** Tyre cooling / management factor (0.92..1.08, lower = kinder on tyres) */
  tyreWearFactor: number;
  /** Average stationary pit crew time (s) */
  pitCrewTime: number;
}

export interface DriverDefinition {
  id: string;
  code: string;
  name: string;
  number: number;
  teamId: string;
  /** Driver raw pace skill (80..99) */
  pace: number;
  /** Tyre preservation skill (80..99) */
  tyreManagement: number;
  /** Wet weather skill (80..99) */
  wetSkill: number;
  /** Racecraft / overtaking skill (80..99) */
  racecraft: number;
  /** Consistency (80..99) */
  consistency: number;
}

export interface DriverStrategyCommand {
  paceMode: PaceMode;
  ersMode: ErsMode;
  aeroMode: AeroMode;
  overrideArmed: boolean;
  pitRequested: boolean;
  nextCompound: TyreCompound;
}

export interface LapTelemetryPoint {
  lap: number;
  lapTime: number;
  tyreWear: number;
  tyreTemp: number;
  gapToLeader: number;
  position: number;
  compound: TyreCompound;
  batteryPct: number;
}

export interface CarState {
  driverId: string;
  code: string;
  name: string;
  number: number;
  teamId: string;
  teamColor: string;
  teamAccent: string;
  isPlayer: boolean;
  position: number;
  gridPosition: number;
  lap: number;
  /** Normalized progress along current lap [0, 1) */
  lapProgress: number;
  /** Total race distance completed in laps (e.g., 14.32) */
  totalProgress: number;
  /** Cumulative race time in seconds */
  totalTime: number;
  /** Elapsed time in current lap */
  currentLapTime: number;
  lastLapTime: number;
  bestLapTime: number;
  gapToLeader: number;
  interval: number;
  /** Instantaneous speed in km/h */
  speedKmh: number;
  compound: TyreCompound;
  /** 0 (brand new) to 100 (puncture/cliff) */
  tyreWear: number;
  /** Mechanical wear component (0..100) */
  tyreMechanicalDeg: number;
  /** Thermal wear component (0..100) */
  tyreThermalDeg: number;
  /** Surface/core tyre temp in °C */
  tyreTemp: number;
  /** Laps run on current set */
  tyreAge: number;
  /** Remaining fuel in kg (starts ~75kg under 2026 lighter-car rules) */
  fuelKg: number;
  /** Hybrid battery state of charge (0..100%) */
  batteryPct: number;
  /** Currently active aero flap state ('Z' cornering / 'X' straight) */
  activeAero: ActiveAeroState;
  /** Whether 2026 Manual Override is actively deploying extra 350kW power */
  overrideActive: boolean;
  /** Whether car is within 1.0s of car ahead to legally trigger Override */
  overrideAvailable: boolean;
  /** Dirty air exposure 0..1 */
  dirtyAir: number;
  /** Strategy settings */
  strategy: DriverStrategyCommand;
  /** Pit lane state */
  inPitLane: boolean;
  pitTimer: number;
  pitStops: number;
  usedDryCompounds: TyreCompound[];
  finished: boolean;
  dnf: boolean;
  /** Per-lap history for uPlot charts */
  telemetry: LapTelemetryPoint[];
  /** Internal AI planned pit laps */
  aiPlannedPitLaps: number[];
  aiNextCompounds: TyreCompound[];
}

export interface WeatherForecastSlot {
  fromLap: number;
  toLap: number;
  condition: WeatherCondition;
  rainProbability: number;
  expectedWetness: number;
}

export interface RaceEventLog {
  id: string;
  lap: number;
  timestampSec: number;
  type: 'RADIO' | 'RACE_CONTROL' | 'PIT' | 'WEATHER' | 'OVERTAKE' | 'STRATEGY';
  severity: 'info' | 'warning' | 'critical';
  title: string;
  message: string;
  driverCode?: string;
}

export interface PitExitProjection {
  driverId: string;
  predictedPosition: number;
  predictedLapProgress: number;
  carAheadCode: string | null;
  gapToAheadSec: number | null;
  carBehindCode: string | null;
  gapToBehindSec: number | null;
  inTraffic: boolean;
  estimatedPitLossSec: number;
}

export interface RaceState {
  raceId: string;
  circuitId: string;
  playerTeamId: string;
  selectedDriverId: string;
  totalLaps: number;
  currentLap: number;
  elapsedTime: number;
  flag: TrackFlag;
  scLapsRemaining: number;
  weather: WeatherCondition;
  /** 0 (bone dry) to 100 (heavy standing water) */
  trackWetness: number;
  trackTemp: number;
  ambientTemp: number;
  forecast: WeatherForecastSlot[];
  cars: CarState[];
  events: RaceEventLog[];
  pitProjections: Record<string, PitExitProjection>;
  status: 'PRE_RACE' | 'RACING' | 'FINISHED';
  seed: number;
}

export interface MonteCarloLapScore {
  pitLap: number;
  compound: TyreCompound;
  expectedPosition: number;
  bestPosition: number;
  worstPosition: number;
  expectedTotalTime: number;
  deltaToBestSec: number;
  podiumProb: number;
  pointsProb: number;
}

export interface MonteCarloCompoundSummary {
  compound: TyreCompound;
  expectedPosition: number;
  expectedDeltaSec: number;
  viability: 'OPTIMAL' | 'VIABLE' | 'RISKY';
}

export interface MonteCarloResult {
  driverId: string;
  driverCode: string;
  rivalCode: string | null;
  iterations: number;
  computeTimeMs: number;
  currentLap: number;
  optimalPitLap: number;
  pitWindowStart: number;
  pitWindowEnd: number;
  recommendedCompound: TyreCompound;
  undercutProbability: number;
  overcutProbability: number;
  expectedFinishPosition: number;
  recommendation: string;
  lapScores: MonteCarloLapScore[];
  compoundComparison: MonteCarloCompoundSummary[];
}

export interface SeasonStandingEntry {
  driverId: string;
  code: string;
  name: string;
  teamId: string;
  teamName: string;
  teamColor: string;
  points: number;
  wins: number;
  podiums: number;
}

export interface SeasonSaveData {
  id: string;
  name: string;
  updatedAt: number;
  playerTeamId: string;
  currentRound: number;
  calendarCircuitIds: string[];
  standings: SeasonStandingEntry[];
  completedRaces: Array<{
    round: number;
    circuitId: string;
    winnerCode: string;
    playerResults: Array<{ code: string; position: number; points: number }>;
  }>;
}

export interface AppSettings {
  renderMode: '3D' | '2D';
  cameraMode: 'TV_HELI' | 'CHASE' | 'ONBOARD' | 'OVERVIEW';
  soundEnabled: boolean;
  batterySaver: boolean;
  graphicsQuality?: 'ULTRA' | 'STANDARD' | 'SAVER';
  monteCarloIterations: number;
}

export interface CustomLeagueConfig {
  id: string;
  name: string;
  updatedAt: number;
  calendarCircuitIds: string[];
  teams: TeamDefinition[];
  drivers: DriverDefinition[];
}

