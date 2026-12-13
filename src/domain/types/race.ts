import type { ActiveAeroState, AeroMode, ErsMode, PaceMode, TrackFlag, TyreCompound, WeatherCondition } from './primitives';
import type { Roster } from './roster';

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
  /** Driver this car is committed to overtaking (move in progress), if any. */
  passTargetId?: string;
  /** Seconds the current overtake has been in progress. */
  passTimer?: number;
  /** Standing start: seconds from lights out until this car moves. */
  reactionSec?: number;
  /** Standing start: launch quality (1 = clean, < 0.8 = wheelspin). */
  launchGrip?: number;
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
  /** Race clock (s) when the five start lights go out; undefined = race already under way. */
  lightsOutAt?: number;
  status: 'PRE_RACE' | 'RACING' | 'FINISHED';
  seed: number;
  /** Teams & drivers of this race. Stored with the state so saved races keep their own roster. */
  roster: Roster;
}
