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
import type { QualiCar, QualiState, TyreSet } from './quali';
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

/** One set of tyres and the laps it was used on. */
export interface TyreStint {
  compound: TyreCompound;
  /** First full lap on this set (1 for the starting set, pit lap + 1 afterwards). */
  fromLap: number;
}

/** What a pit wall did in a strategy duel (see strategy/rivalWall.ts). */
export type WallCallKind = 'UNDERCUT' | 'COVER' | 'EXTEND' | 'BLUFF';

export interface WallCall {
  lap: number;
  kind: WallCallKind;
  driverId: string;
  teamId: string;
  /** The car this decision was aimed at. */
  targetId: string;
  /** The call was overheard on the radio (a real stop or a bluff: they sound the same). */
  onRadio?: boolean;
  /** Bluffs only: true once the player pitted because of it, false once it came to nothing. */
  fooled?: boolean;
}

/** What happened in the race, kept so the debrief can replay it with one decision changed. */
export interface RaceChronicle {
  /** Neutralizations, placed by the leader's race distance (laps). */
  flags: Array<{ type: 'SC' | 'VSC'; atProgress: number; lap: number; laps: number }>;
  retirements: Array<{ driverId: string; atProgress: number }>;
  /** Player pit-wall commands, placed by that car's race distance (laps). */
  commands: Array<{ driverId: string; atProgress: number; patch: Partial<DriverStrategyCommand> }>;
  calls: WallCall[];
}

/** Replay constraints: these events happen, and no other random incident does. */
export type RaceScript = Pick<RaceChronicle, 'flags' | 'retirements'>;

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

/** An overtaking move in progress, decided when it starts and acted out along the corner. */
export interface DuelState {
  targetId: string;
  /** Passing zone of the circuit, or -1 for a move that needs no corner. */
  zone: number;
  style: PassStyle;
  /** Whether the move will work. */
  win: boolean;
  /**
   * A lunge that fails by going in too deep: the attacker gets ahead on the brakes, misses the
   * apex and is passed back on the inside at the exit.
   */
  deep?: boolean;
  /** The car ahead takes the inside line. */
  covers: boolean;
  /** Side the attacker pulls out to (+1 right). */
  side: -1 | 1;
  sec: number;
  startGapM: number;
  /** Distance to the braking point when it started (world m, negative before it). */
  startAtM: number;
}

export interface CarState {
  driverId: string;
  duel?: DuelState;
  /** Last straight on which this car decided whether to attack (lap × 64 + zone). */
  duelKey?: number;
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
  /**
   * The car steered to a lane of its own on the last tick (a move in progress) instead of to
   * an offset from the racing line, and where that line was: `simLatVel` is measured against
   * the track in the first case and against the line in the second.
   */
  simOwnLane?: boolean;
  simLineBase?: number;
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
  /** Tyre sets used so far, in order (absent in races saved by older versions). */
  stints?: TyreStint[];
  /** Tyre sets left for the weekend. Only after a played qualifying; otherwise every stop fits new tyres. */
  tyreSets?: TyreSet[];
  /** Set fitted now. */
  tyreSetId?: number;
  /** Qualifying only: this car's session, and whether it is parked out of sight in its garage. */
  quali?: QualiCar;
  inGarage?: boolean;
  /** Seconds added to the result by the stewards. */
  penaltySec?: number;
  /** Excluded from the results (kept at the back of the classified cars). */
  disqualified?: boolean;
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
  /** Last lap on which this car's pit wall weighed a reaction (once per lap). */
  wallLap?: number;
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
  /** Present while qualifying is being played, before the race. */
  quali?: QualiState;
  /** The grid was earned on track: cars are in parc fermé. */
  qualified?: boolean;
  chronicle?: RaceChronicle;
  /** Set only while the debrief replays a race. */
  script?: RaceScript;
  /** Replayed from an earlier lap: does not count for the season. */
  exhibition?: boolean;
  /** Teams & drivers of this race. Stored with the state so saved races keep their own roster. */
  roster: Roster;
}
