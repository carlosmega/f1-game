import type {
  ActiveAeroState,
  AeroMode,
  DifficultyLevel,
  ErsMode,
  FuelMode,
  OvertakeMode,
  PaceMode,
  RaceFormat,
  TeamOrderMode,
  TrackFlag,
  TyreCompound,
  WeatherCondition,
} from './primitives';
import type { Roster } from './roster';

export interface DriverStrategyCommand {
  paceMode: PaceMode;
  ersMode: ErsMode;
  aeroMode: AeroMode;
  overrideArmed: boolean;
  pitRequested: boolean;
  nextCompound: TyreCompound;
  /** Fuel mixture / Lift & Coast management (optional; defaults to BALANCED). */
  fuelMode?: FuelMode;
  /** Wheel-to-wheel overtaking & defence attitude (optional; defaults to BALANCED). */
  overtakeMode?: OvertakeMode;
  /** Team order issued from the Pit Wall (optional; defaults to NONE). */
  teamOrder?: TeamOrderMode;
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

export type CarIncidentKind = 'CONTACT' | 'LOCKUP' | 'SPIN' | 'CRASH';

export interface CarIncident {
  kind: CarIncidentKind;
  /** Race elapsedTime (s) when the incident began. */
  startedAt: number;
  /** Duration of the active transient motion (s). For CRASH, car stays parked after slide-out. */
  durationSec: number;
  /** Lateral direction (-1 left / +1 right) of the jolt or slide toward runoff. */
  side: -1 | 1;
  /** Target lateral offset (m from centreline) during peak slide / parked DNF spot. */
  parkLane: number;
  /** Peak yaw rotation (rad) relative to track tangent (small wobble for contact, ~pi..2pi for spin/crash). */
  spinRad: number;
  /** Driver code of the other car involved, if wheel-to-wheel contact. */
  otherCode?: string;
}

export type PassStyle = 'STRAIGHT_TOW' | 'DIVEBOMB' | 'OUTSIDE' | 'SWITCHBACK';

export type CoolDownPhase = 'CRUISE' | 'PIT_IN' | 'PARKED';

export interface CoolDownState {
  phase: CoolDownPhase;
  /** Real road speed, m/s. */
  speedMs: number;
  /** Race distance (laps) when the car took the flag: what the classification uses. */
  finishTotal: number;
  /** Lane (world m from centreline) and race distance when the car turned into the pit lane. */
  entryLane?: number;
  entryTotal?: number;
  /** Parc fermé bay, 0 = front of the queue. */
  bay?: number;
}

export interface CarState {
  driverId: string;
  /** Driver this car is committed to overtaking (move in progress), if any. */
  passTargetId?: string;
  /** Seconds the current overtake has been in progress. */
  passTimer?: number;
  /** Tactical overtake manoeuvre style chosen when committing to a pass. */
  passStyle?: PassStyle;
  /** Driver this car is actively covering the inside line against ("one-move" defence). */
  defendingAgainstId?: string;
  /** Driver ahead that this blocked trailing car is briefly peeking/feinting alongside. */
  peekTargetId?: string;
  /** Remaining seconds of the current peek/feint before tucking back into the slipstream. */
  peekTimer?: number;
  /** Race elapsedTime (s) until this car may initiate another peek/feint. */
  peekCooldownUntil?: number;
  /** Smoothed per-car longitudinal pace factor for realistic braking/acceleration inertia. */
  longitudinalPace?: number;
  /**
   * Actual forward speed along the track (world m/s), integrated with limited
   * acceleration so pace changes and car-following never jump from one tick to the next.
   */
  longSpeed?: number;
  /** Authoritative simulated lateral position on track (world m from centreline, +right). */
  simLane?: number;
  /** Authoritative simulated lateral deviation from the base racing line (world m, +right). */
  simDev?: number;
  /** Simulated lateral velocity (world m/s, +right). */
  simLatVel?: number;
  /** Committed avoidance/passing side in the 2D simulator (-1 left, +1 right). */
  simSide?: -1 | 1;
  /** Standing start: seconds from lights out until this car moves. */
  reactionSec?: number;
  /** Standing start: launch quality (1 = clean, < 0.8 = wheelspin). */
  launchGrip?: number;
  /** Structural / front-wing damage (0 = pristine, 100 = retired). Repaired on pit stop. */
  damage?: number;
  /** Active or terminal (DNF) incident state used by physics and 3D visuals. */
  incident?: CarIncident;
  /** Race elapsedTime (s) until which this car cannot trigger another incident. */
  incidentCooldownUntil?: number;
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
  /** Order in which the car took the chequered flag (1 = winner). */
  finishRank?: number;
  /** Race time (s) when the car took the chequered flag. */
  finishTime?: number;
  /** Cool-down lap and parc fermé after the flag (see coolDownLap.ts). */
  coolDown?: CoolDownState;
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
  type: 'RADIO' | 'RACE_CONTROL' | 'PIT' | 'WEATHER' | 'OVERTAKE' | 'STRATEGY' | 'INCIDENT';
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
  /** AI & tyre-wear difficulty (defaults to REALISTIC when absent). */
  difficulty?: DifficultyLevel;
  /** Full GP or 10-lap Sprint format (defaults to GP when absent). */
  raceFormat?: RaceFormat;
  /** Teams & drivers of this race. Stored with the state so saved races keep their own roster. */
  roster: Roster;
}
