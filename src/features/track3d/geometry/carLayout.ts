import type { PassStyle } from '../../../domain/types';
import type { CarFrame } from '../../../sim/protocol';
import { evaluateDnfRecovery, evaluateIncidentPose, stepLateralKinematics } from './carKinematics';
import { type HighResTrackSample, sampleHighResPose } from './trackSamples';
import { startMergeEase, startMergeWindow, type StartMergeWindow } from '../../../domain/race/startMerge';
import { holdBackOverlaps, solveTrafficLanes, type HoldBackCar, type TrafficCar } from './trafficLanes';

/** Visual car footprint (RB22 model × CAR_SCALE), used to keep cars from overlapping. */
export const CAR_SCALE_FOR_LAYOUT = 0.76;
export const CAR_LENGTH_M = 5.5 * CAR_SCALE_FOR_LAYOUT;
export const CAR_WIDTH_M = 2.0 * CAR_SCALE_FOR_LAYOUT;

/**
 * Race distance (in laps) of a car at its interpolated lap progress. `car.totalProgress` only
 * changes on sim ticks (20 Hz); anything eased with it (the grid → racing-line merge after
 * the start) would step sideways on every tick and shake the car.
 */
export function smoothTotalProgress(
  car: { totalProgress: number; lapProgress: number },
  renderLapProgress: number
): number {
  let d = renderLapProgress - car.lapProgress;
  d -= Math.round(d);
  return car.totalProgress + d;
}

export type LayoutCar = Pick<
  CarFrame,
  | 'driverId'
  | 'lapProgress'
  | 'totalProgress'
  | 'gridPosition'
  | 'inPitLane'
  | 'dnf'
  | 'inGarage'
  | 'incident'
  | 'passTargetId'
  | 'speedKmh'
> & {
  passStyle?: PassStyle;
  defendingAgainstId?: string;
  peekTargetId?: string;
  pitTimer?: number;
  simLane?: number;
  simDev?: number;
  strategy?: Pick<CarFrame['strategy'], 'pitRequested'>;
};

export interface UpcomingCornerInfo {
  /** Inside side of the upcoming corner: +1 right, -1 left, 0 straight ahead. */
  insideSide: -1 | 0 | 1;
  /** Normalized severity (0 straight .. 1 sharp corner). */
  cornerStrength: number;
  /** True when approaching a heavy braking zone. */
  approachingBraking: boolean;
}

/**
 * Looks ahead along the 3D track samples (35m..150m) to identify the next corner's inside apex
 * side and braking intensity so defenders cover the true inside and attackers pick realistic lines.
 */
export function sampleUpcomingCorner(
  samples: HighResTrackSample[],
  trackLength: number,
  prog: number
): UpcomingCornerInfo {
  const distances = [35, 70, 110, 150];
  const weights = [1.0, 0.92, 0.75, 0.55];
  let weightedCurv = 0;
  let peakAbsCurv = 0;
  let minSignal = 1;

  for (let i = 0; i < distances.length; i++) {
    const p = (prog + distances[i] / Math.max(100, trackLength)) % 1;
    const s = sampleHighResPose(samples, p);
    const k = s.signedCurvature;
    weightedCurv += k * weights[i];
    if (Math.abs(k) > peakAbsCurv) peakAbsCurv = Math.abs(k);
    if (s.racingLineSignal < minSignal) minSignal = s.racingLineSignal;
  }

  const cornerStrength = Math.min(1, peakAbsCurv / 0.025);
  const insideSide: -1 | 0 | 1 =
    peakAbsCurv < 0.0045 ? 0 : weightedCurv >= 0 ? 1 : -1;

  return {
    insideSide,
    cornerStrength,
    approachingBraking: minSignal < -0.25,
  };
}

export interface CarLayoutOptions {
  samples: HighResTrackSample[];
  /** Length of the 3D lap (world metres). */
  trackLength: number;
  isStreet: boolean;
  /** Real lap length, to convert real speeds to world speeds. */
  circuitLengthKm: number;
  /** Personal line preference per driver (metres). */
  driverLineBias: Map<string, number>;
}

export interface CarLayoutResult {
  /** Sim progress (0..1) per car, as interpolated for this frame. */
  rawProgs: number[];
  /** Metres each car is held back along the track (render only). */
  holds: number[];
  /** Lateral position per car, metres from the centreline. */
  lanes: number[];
  /** Steering yaw from sideways motion, radians. */
  steerYaws: number[];
}

/**
 * Where every car sits on the 3D track each frame: racing line, overtaking moves, wheel-to-wheel
 * spacing, sideways motion with real inertia, and the hold-back that stops a car from being
 * drawn inside another. Pure (no three.js scene), so it can be tested at 60 fps against the
 * real race simulation.
 */
export class CarLayout {
  private readonly laneMap = new Map<string, number>();
  private readonly devMap = new Map<string, number>();
  private readonly devVelMap = new Map<string, number>();
  private readonly sideMap = new Map<string, number>();
  private readonly activePass = new Map<
    string,
    { targetId: string; side: -1 | 1; style: PassStyle; insideSide: -1 | 0 | 1 }
  >();
  private readonly defendSideMap = new Map<string, { attackerId: string; side: -1 | 1 }>();
  private readonly peekSideMap = new Map<string, { targetId: string; side: -1 | 1 }>();
  private readonly pitInitialTimerMap = new Map<string, number>();
  private readonly holdMap = new Map<string, number>();
  private readonly prevRawMap = new Map<string, number>();
  private readonly idxById = new Map<string, number>();
  private readonly progs: number[] = [];
  private readonly rawProgs: number[] = [];
  private readonly rawAdvances: number[] = [];
  private readonly hasPrevRaw: boolean[] = [];
  private readonly baseLines: number[] = [];
  private readonly curvatures: number[] = [];
  private readonly traffic: TrafficCar[] = [];
  private readonly actualLanes: number[] = [];
  private readonly steerYaws: number[] = [];
  private readonly arcs: number[] = [];
  private readonly drawnS: number[] = [];
  private readonly pinnedFlags: boolean[] = [];
  private readonly removedFlags: boolean[] = [];
  private readonly holdCars: HoldBackCar[] = [];
  private readonly pitHoldCars: HoldBackCar[] = [];
  private readonly prevHoldList: number[] = [];
  private readonly preGuardLanes: number[] = [];
  private readonly preGuardDevSteps: number[] = [];
  private readonly escapeLanes: Array<number | null> = [];
  private readonly cumShift: number[] = [];

  private readonly opts: CarLayoutOptions;

  /** Where the field leaves its grid columns after the start (the same as the simulator's). */
  readonly startMerge: StartMergeWindow;

  constructor(opts: CarLayoutOptions) {
    this.opts = opts;
    this.startMerge = startMergeWindow(opts.samples, opts.trackLength);
  }

  reset(): void {
    this.laneMap.clear();
    this.devMap.clear();
    this.devVelMap.clear();
    this.sideMap.clear();
    this.activePass.clear();
    this.defendSideMap.clear();
    this.peekSideMap.clear();
    this.pitInitialTimerMap.clear();
    this.holdMap.clear();
    this.prevRawMap.clear();
  }

  /** Held-back metres of one car (for the camera). */
  holdOf(driverId: string): number {
    return this.holdMap.get(driverId) ?? 0;
  }

  /**
   * @param rawInput interpolated sim progress (0..1) per car, same order as `cars`.
   * @param clampedDt frame time in seconds (already clamped).
   * @param activeSpeed simulation speed multiplier.
   * @param elapsedTime optional simulation elapsed time (s) for incident/DNF obstacle avoidance.
   * @param simLanes optional authoritative interpolated lateral positions (m) from the 2D simulator.
   * @param simDevs optional authoritative interpolated deviations from the base racing line (m).
   */
  step(
    cars: readonly LayoutCar[],
    rawInput: readonly number[],
    clampedDt: number,
    activeSpeed: number,
    elapsedTime?: number,
    simLanes?: readonly (number | undefined)[],
    simDevs?: readonly (number | undefined)[]
  ): CarLayoutResult {
    const { samples, trackLength, isStreet, driverLineBias } = this.opts;
    const startMerge = this.startMerge;
    const circuit = { lengthKm: this.opts.circuitLengthKm };
    // Keep pit lane cleanly outside racing asphalt and inside outer wallR (street: 6.12m, perm: 9.8m)
    const pitEntryApron = isStreet ? 4.6 : 6.35;
    const pitLane = isStreet ? 5.18 : 7.85;
    const gridLane = isStreet ? 1.5 : 1.75;
    // Furthest a car centre may go from the centreline: asphalt half-width (4.2 / 5.0 m) minus ~half a car.
    const maxPassLane = isStreet ? 3.15 : 4.1;
    const worldScaleRatio = trackLength / Math.max(100, circuit.lengthKm * 1000);
    const halfTrack = trackLength / 2;
    const wrap = (d: number) => (d > halfTrack ? d - trackLength : d < -halfTrack ? d + trackLength : d);

    // Pass 1: interpolated progress + minimum-curvature Outside-Inside-Outside racing line + 3-phase F1 overtakes.
    const progs = this.progs;
    const rawProgs = this.rawProgs;
    const rawAdvances = this.rawAdvances;
    const hasPrevRaw = this.hasPrevRaw;
    const pinnedFlags = this.pinnedFlags;
    const removedFlags = this.removedFlags;
    const escapeLanes = this.escapeLanes;
    rawProgs.length = cars.length;
    rawAdvances.length = cars.length;
    hasPrevRaw.length = cars.length;
    pinnedFlags.length = cars.length;
    removedFlags.length = cars.length;
    escapeLanes.length = cars.length;
    escapeLanes.fill(null);
    const traffic = this.traffic;
    const idxById = this.idxById;
    idxById.clear();
    progs.length = cars.length;
    traffic.length = cars.length;
    for (let i = 0; i < cars.length; i++) {
      const car = cars[i];
      idxById.set(car.driverId, i);
      const raw = rawInput[i];
      rawProgs[i] = raw;
      const prevRaw = this.prevRawMap.get(car.driverId);
      if (prevRaw === undefined) {
        hasPrevRaw[i] = false;
        rawAdvances[i] = 0.5;
      } else {
        hasPrevRaw[i] = true;
        rawAdvances[i] = Math.max(0, wrap((raw - prevRaw) * trackLength));
      }
      this.prevRawMap.set(car.driverId, raw);
      // Lines, overtakes and lane spacing all work from where the car was last *drawn* (sim
      // position minus any hold-back), so a car held up behind another moves aside to pass.
      const held = (this.holdMap.get(car.driverId) ?? 0) / trackLength;
      progs[i] = raw - held < 0 ? raw - held + 1 : raw - held;
    }

    for (let i = 0; i < cars.length; i++) {
      const car = cars[i];
      const prog = progs[i];
      let want = 0;
      if (car.inPitLane) {
        const rem = Math.max(0, car.pitTimer ?? 0);
        const init = Math.max(rem, this.pitInitialTimerMap.get(car.driverId) ?? rem, 1);
        this.pitInitialTimerMap.set(car.driverId, init);
        const pitU = Math.max(0, Math.min(1, 1 - rem / init));
        // Smooth 3-stage pit lane trajectory: glide in (0..0.22) -> hold pit box (0.22..0.76) -> rejoin apron (0.76..1)
        if (pitU < 0.22) {
          const u = pitU / 0.22;
          const ease = u * u * (3 - 2 * u);
          want = pitEntryApron + (pitLane - pitEntryApron) * ease;
        } else if (pitU > 0.76) {
          const u = (pitU - 0.76) / 0.24;
          const ease = u * u * (3 - 2 * u);
          want = pitLane + (pitEntryApron - pitLane) * ease;
        } else {
          want = pitLane;
        }
        this.activePass.delete(car.driverId);
      } else {
        this.pitInitialTimerMap.delete(car.driverId);
        const gridSide = car.gridPosition % 2 === 1 ? -gridLane : gridLane;
        const ease = startMergeEase(startMerge, smoothTotalProgress(car, rawProgs[i]) * trackLength);
        const basePose = sampleHighResPose(samples, prog);
        // Subtle personal line bias on straights/approach, faded near apexes so everyone hits the apex cleanly
        const cornerFade = Math.max(0.12, 1 - Math.abs(basePose.signedCurvature) * 32);
        const personalBias = (driverLineBias.get(car.driverId) ?? 0) * cornerFade;
        const racingLine = Math.max(
          -maxPassLane + 0.45,
          Math.min(maxPassLane - 0.45, basePose.racingLineLane + personalBias)
        );
        want = gridSide + (racingLine - gridSide) * ease;

        // Anticipate pit entry smoothly in the final sector (84% -> 94% lap) so cars peel off
        // the racing line toward the pit lane entry instead of diving abruptly across the track!
        if (car.strategy?.pitRequested && !car.dnf && !car.incident && prog >= 0.84) {
          const u = Math.max(0, Math.min(1, (prog - 0.84) / 0.1));
          const pitEase = u * u * (3 - 2 * u);
          want = want + (pitEntryApron - want) * pitEase;
        }

        // Clear pit-lane/inactive tactical state
        const upcoming = sampleUpcomingCorner(samples, trackLength, prog);

        // 1) One-move inside defence: when defending against a close attacker, move decisively
        // toward the upcoming corner's inside apex (or break the tow subtly on a straight).
        if (car.defendingAgainstId && !car.passTargetId && !car.dnf && !car.incident) {
          const attIdx = idxById.get(car.defendingAgainstId);
          if (
            attIdx !== undefined &&
            !cars[attIdx].inPitLane &&
            !cars[attIdx].dnf &&
            !cars[attIdx].incident
          ) {
            let dsBehind = (prog - progs[attIdx]) * trackLength;
            if (dsBehind > trackLength / 2) dsBehind -= trackLength;
            if (dsBehind < -trackLength / 2) dsBehind += trackLength;

            if (dsBehind > 1.8 && dsBehind < 25) {
              let defState = this.defendSideMap.get(car.driverId);
              if (!defState || defState.attackerId !== car.defendingAgainstId) {
                const chosenSide: -1 | 1 =
                  upcoming.insideSide !== 0
                    ? upcoming.insideSide
                    : want >= 0
                      ? -1
                      : 1;
                defState = { attackerId: car.defendingAgainstId, side: chosenSide };
                this.defendSideMap.set(car.driverId, defState);
              }
              const proximity = Math.max(0, Math.min(1, (24 - dsBehind) / 12));
              const defendEnv = proximity * proximity * (3 - 2 * proximity);
              const maxDefendLane = Math.min(maxPassLane - 0.55, isStreet ? 1.85 : 2.35);
              // Stronger inside cover when approaching a corner; subtle tow-break on a pure straight
              const coverScale = 0.45 + 0.55 * upcoming.cornerStrength;
              const defendLane = defState.side * maxDefendLane * coverScale;
              want = want + (defendLane - want) * defendEnv * 0.78;
            } else if (dsBehind >= 25 || dsBehind < -4) {
              this.defendSideMap.delete(car.driverId);
            }
          } else {
            this.defendSideMap.delete(car.driverId);
          }
        } else {
          this.defendSideMap.delete(car.driverId);
        }

        // 2) Context-aware F1 overtaking choreography (STRAIGHT_TOW, DIVEBOMB, OUTSIDE, SWITCHBACK):
        // Chooses inside/outside relative to the upcoming corner instead of a fixed highway lane-change.
        if (car.passTargetId && !car.dnf && !car.incident) {
          const existing = this.activePass.get(car.driverId);
          if (!existing || existing.targetId !== car.passTargetId) {
            const targetIdx = idxById.get(car.passTargetId);
            const dsCheck =
              targetIdx !== undefined ? wrap((progs[targetIdx] - prog) * trackLength) : 0;
            // Never initiate a pass choreography on a car already drawn behind us.
            if (targetIdx !== undefined && dsCheck > 0) {
              const targetLane =
                this.laneMap.get(car.passTargetId) ??
                sampleHighResPose(samples, progs[targetIdx]).racingLineLane;
              const style: PassStyle = car.passStyle ?? 'STRAIGHT_TOW';
              const sepNeeded = CAR_WIDTH_M + 0.95;
              const hasRoom = (s: -1 | 1) =>
                Math.abs(targetLane + s * sepNeeded) <= maxPassLane + 0.35;
              const openSide: -1 | 1 =
                targetLane > 0.35 ? -1 : targetLane < -0.35 ? 1 : i % 2 === 0 ? -1 : 1;

              let chosenSide: -1 | 1 = openSide;
              if (upcoming.insideSide !== 0) {
                const inside = upcoming.insideSide;
                const outside: -1 | 1 = inside === 1 ? -1 : 1;
                if (style === 'DIVEBOMB') {
                  chosenSide = hasRoom(inside) ? inside : openSide;
                } else if (style === 'OUTSIDE' || style === 'SWITCHBACK') {
                  chosenSide = hasRoom(outside) ? outside : openSide;
                } else {
                  // STRAIGHT_TOW: prefer inside of the next corner if clear, otherwise open side
                  chosenSide = hasRoom(inside) ? inside : openSide;
                }
              }

              this.activePass.set(car.driverId, {
                targetId: car.passTargetId,
                side: chosenSide,
                style,
                insideSide: upcoming.insideSide,
              });
            }
          }
        }

        const passState = this.activePass.get(car.driverId);
        if (passState) {
          const targetIdx = idxById.get(passState.targetId);
          if (
            car.dnf ||
            car.incident ||
            targetIdx === undefined ||
            cars[targetIdx].inPitLane ||
            cars[targetIdx].dnf
          ) {
            this.activePass.delete(car.driverId);
          } else {
            const dsAhead = wrap((progs[targetIdx] - prog) * trackLength);

            // Clear pass state once comfortably ahead, out of range, or aborted before pulling alongside
            if (dsAhead > 28 || dsAhead < -19 || (!car.passTargetId && dsAhead > 3.5)) {
              this.activePass.delete(car.driverId);
            } else {
              const style = passState.style;
              // Style-specific pull-out, lateral clearance, and rejoin timing (anticipatory S-curve finishes
              // pull-out before reaching defender's rear wing, always clearing full car length before rejoining)
              const pullStart =
                style === 'DIVEBOMB' ? 22.0 : style === 'OUTSIDE' ? 28.5 : style === 'SWITCHBACK' ? 25.5 : 25.0;
              const pullEnd =
                style === 'DIVEBOMB' ? 7.0 : style === 'OUTSIDE' ? 9.5 : style === 'SWITCHBACK' ? 8.5 : 8.0;
              const rejoinStart =
                style === 'DIVEBOMB'
                  ? -(CAR_LENGTH_M + 1.8)
                  : style === 'OUTSIDE'
                    ? -(CAR_LENGTH_M + 2.8)
                    : -(CAR_LENGTH_M + 2.2);
              const rejoinEnd =
                style === 'DIVEBOMB' ? -15.5 : style === 'OUTSIDE' ? -18.5 : -17.0;
              const clearance =
                style === 'DIVEBOMB' ? CAR_WIDTH_M + 0.92 : style === 'OUTSIDE' ? CAR_WIDTH_M + 1.15 : CAR_WIDTH_M + 1.02;

              let passEnv = 0;
              if (dsAhead > pullEnd) {
                const span = Math.max(1, pullStart - pullEnd);
                const u = Math.max(0, Math.min(1, (pullStart - dsAhead) / span));
                passEnv = u * u * (3 - 2 * u);
              } else if (dsAhead >= rejoinStart) {
                passEnv = 1.0;
              } else {
                const span = Math.max(1, Math.abs(rejoinEnd - rejoinStart));
                const u = Math.max(0, Math.min(1, (Math.abs(rejoinEnd) + dsAhead) / span));
                passEnv = u * u * (3 - 2 * u);
              }

              const defenderLane =
                this.laneMap.get(passState.targetId) ??
                sampleHighResPose(samples, progs[targetIdx]).racingLineLane;

              // Switchback: may cut across to inside ONLY while still clearly behind defender's rear wing.
              // Once alongside or overlapping, lock to current physical side so we never cross through the rival.
              let effectiveSide: -1 | 1 = passState.side;
              if (style === 'SWITCHBACK' && passState.insideSide !== 0) {
                if (dsAhead > CAR_LENGTH_M + 1.4 && dsAhead < 14) {
                  effectiveSide = passState.insideSide;
                } else if (dsAhead <= CAR_LENGTH_M + 1.4) {
                  const currLane = this.laneMap.get(car.driverId);
                  if (currLane !== undefined) {
                    const currGap = currLane - defenderLane;
                    if (Math.abs(currGap) > 0.35) {
                      effectiveSide = Math.sign(currGap) as -1 | 1;
                    }
                  }
                }
              }

              let passLane = Math.max(
                -maxPassLane,
                Math.min(maxPassLane, defenderLane + effectiveSide * clearance)
              );
              // Guard against a defender pinning an attacker against the track edge while still clearly behind.
              if (dsAhead > CAR_LENGTH_M + 0.8 && Math.abs(passLane - defenderLane) < CAR_WIDTH_M + 0.65) {
                const altSide: -1 | 1 = effectiveSide === 1 ? -1 : 1;
                const altLane = Math.max(
                  -maxPassLane,
                  Math.min(maxPassLane, defenderLane + altSide * clearance)
                );
                if (Math.abs(altLane - defenderLane) > Math.abs(passLane - defenderLane) + 0.2) {
                  effectiveSide = altSide;
                  passLane = altLane;
                }
              }
              want = want + (passLane - want) * passEnv;
              this.sideMap.set(car.driverId, effectiveSide);
            }
          }
        } else if (car.peekTargetId && !car.dnf && !car.incident) {
          // 3) Blocked slipstream peek/feint: briefly show half a car width to pressure the defender
          const targetIdx = idxById.get(car.peekTargetId);
          if (
            targetIdx !== undefined &&
            !cars[targetIdx].inPitLane &&
            !cars[targetIdx].dnf &&
            !cars[targetIdx].incident
          ) {
            const dsAhead = wrap((progs[targetIdx] - prog) * trackLength);

            if (dsAhead >= 5.5 && dsAhead <= 22) {
              let peekState = this.peekSideMap.get(car.driverId);
              if (!peekState || peekState.targetId !== car.peekTargetId) {
                const defenderLane =
                  this.laneMap.get(car.peekTargetId) ??
                  sampleHighResPose(samples, progs[targetIdx]).racingLineLane;
                const openSide: -1 | 1 = defenderLane > 0.25 ? -1 : 1;
                const preferredSide: -1 | 1 =
                  upcoming.insideSide !== 0 &&
                  Math.abs(defenderLane + upcoming.insideSide * (CAR_WIDTH_M * 0.8)) <= maxPassLane
                    ? upcoming.insideSide
                    : openSide;
                peekState = { targetId: car.peekTargetId, side: preferredSide };
                this.peekSideMap.set(car.driverId, peekState);
              }
              const defenderLane =
                this.laneMap.get(car.peekTargetId) ??
                sampleHighResPose(samples, progs[targetIdx]).racingLineLane;
              const peekLane = Math.max(
                -maxPassLane,
                Math.min(maxPassLane, defenderLane + peekState.side * (CAR_WIDTH_M * 0.85))
              );
              want = peekLane;
            } else {
              this.peekSideMap.delete(car.driverId);
            }
          } else {
            this.peekSideMap.delete(car.driverId);
          }
        } else {
          this.peekSideMap.delete(car.driverId);
        }

        // Held-back escape steering: breaks drawn-order deadlocks when a car is pinned behind a blocker
        const holdNow = this.holdMap.get(car.driverId) ?? 0;
        const passTarget = this.activePass.get(car.driverId)?.targetId;
        if (holdNow > 0.5 && !car.dnf && !car.incident) {
          let nearestDist = 12.5;
          let blockerLane: number | null = null;
          let blockerId: string | null = null;
          const myCurLane = this.laneMap.get(car.driverId) ?? want;
          for (let k = 0; k < cars.length; k++) {
            if (k === i || cars[k].inPitLane || cars[k].dnf) continue;
            const dsAhead = wrap((progs[k] - prog) * trackLength);
            if (dsAhead > 0 && dsAhead < nearestDist) {
              const candLane =
                this.laneMap.get(cars[k].driverId) ??
                sampleHighResPose(samples, progs[k]).racingLineLane;
              if (Math.abs(candLane - myCurLane) < CAR_WIDTH_M + 0.35) {
                nearestDist = dsAhead;
                blockerLane = candLane;
                blockerId = cars[k].driverId;
              }
            }
          }
          if (blockerLane !== null && (!passTarget || blockerId !== passTarget || holdNow > 1.6)) {
            const escapeOffset = CAR_WIDTH_M + 1.05;
            const candL = Math.max(-maxPassLane, Math.min(maxPassLane, blockerLane - escapeOffset));
            const candR = Math.max(-maxPassLane, Math.min(maxPassLane, blockerLane + escapeOffset));
            const minClearanceAt = (cand: number): number => {
              let minGap = Math.abs(cand - blockerLane!);
              for (let k = 0; k < cars.length; k++) {
                if (k === i || cars[k].inPitLane || cars[k].dnf) continue;
                const ds = wrap((progs[k] - prog) * trackLength);
                if (ds < -2.0 || ds > 9.0) continue;
                const oLane =
                  this.laneMap.get(cars[k].driverId) ??
                  sampleHighResPose(samples, progs[k]).racingLineLane;
                minGap = Math.min(minGap, Math.abs(cand - oLane));
              }
              return minGap;
            };
            const clearL = minClearanceAt(candL);
            const clearR = minClearanceAt(candR);
            const pref = this.sideMap.get(car.driverId);
            const prefSide: -1 | 1 = pref === -1 || pref === 1 ? pref : blockerLane >= 0 ? -1 : 1;
            const prefClear = prefSide === -1 ? clearL : clearR;
            const altSide: -1 | 1 = prefSide === 1 ? -1 : 1;
            const altClear = altSide === -1 ? clearL : clearR;
            const minRoom = CAR_WIDTH_M + 0.55;
            let chosenSide: -1 | 1 =
              prefClear >= minRoom || prefClear >= altClear - 0.15 ? prefSide : altSide;
            let bestLane = chosenSide === -1 ? candL : candR;
            let bestClear = chosenSide === -1 ? clearL : clearR;
            if (bestClear < minRoom) {
              // 2-/3-wide wall ahead: check the far left/right outside corridors so the car goes around cleanly.
              const edgeClearL = minClearanceAt(-maxPassLane);
              const edgeClearR = minClearanceAt(maxPassLane);
              if (edgeClearL > bestClear + 0.15 && edgeClearL >= edgeClearR) {
                bestLane = -maxPassLane;
                chosenSide = -1;
              } else if (edgeClearR > bestClear + 0.15) {
                bestLane = maxPassLane;
                chosenSide = 1;
              }
            }
            want = bestLane;
            escapeLanes[i] = bestLane;
            this.sideMap.set(car.driverId, chosenSide);
          }
        }
      }

      const poseForArc = sampleHighResPose(samples, prog);
      const prevLaneForArc = this.laneMap.get(car.driverId) ?? want;
      let trafficLane = want;
      let ignoreTraffic =
        car.inPitLane || car.dnf || car.incident?.kind === 'SPIN' || car.incident?.kind === 'CRASH';
      let isPinned = false;
      let isRemoved = false;

      if (car.inGarage) {
        isRemoved = true;
        ignoreTraffic = true;
      } else if (elapsedTime !== undefined && (car.dnf || car.incident)) {
        const recovery = evaluateDnfRecovery(elapsedTime, car.incident, car.dnf);
        if (recovery.removed) {
          isRemoved = true;
          ignoreTraffic = true;
        } else if (car.dnf || car.incident?.kind === 'SPIN' || car.incident?.kind === 'CRASH') {
          const incPose = evaluateIncidentPose(elapsedTime, car.incident, prevLaneForArc);
          const incLane =
            (incPose.overrideLane !== null ? incPose.overrideLane : prevLaneForArc + incPose.laneOffset) +
            recovery.pullOutOffset;
          if (Math.abs(incLane) <= maxPassLane + 1.5) {
            // Keep on-track spinning/crashed car as a pinned obstacle so active cars steer around it.
            trafficLane = incLane;
            ignoreTraffic = false;
            isPinned = true;
          } else {
            ignoreTraffic = true;
          }
        } else if (car.incident?.kind === 'LOCKUP') {
          const incPose = evaluateIncidentPose(elapsedTime, car.incident, prevLaneForArc);
          if (incPose.overrideLane !== null) {
            trafficLane = incPose.overrideLane;
          }
        }
      }

      pinnedFlags[i] = isPinned;
      removedFlags[i] = isRemoved;
      traffic[i] = {
        s: prog * trackLength,
        totalS: car.totalProgress * trackLength,
        lane: trafficLane,
        currentLane: isPinned ? trafficLane : this.laneMap.get(car.driverId),
        ignore: ignoreTraffic,
        preferredSide: isPinned ? undefined : this.sideMap.get(car.driverId),
        arc: Math.max(0.5, Math.min(1.5, 1 - prevLaneForArc * poseForArc.signedCurvature)),
        speedMps: (car.speedKmh / 3.6) * worldScaleRatio,
        pinned: isPinned,
      };
    }

    // Pass 2: smooth C1 wheel-to-wheel separation ONLY when cars are genuinely closing/alongside.
    // Total influence = overlapM (~7.61m) + rampM (4.3m) = 11.91m < 12.0m, so cars following at
    // 12 m in a slipstream train stay cleanly on the racing line instead of twitching sideways!
    const solved = solveTrafficLanes(traffic, {
      trackLength,
      overlapM: CAR_LENGTH_M * 1.82,
      rampM: 4.3,
      sepM: CAR_WIDTH_M + 0.92,
      maxLane: maxPassLane,
    });
    for (let i = 0; i < cars.length; i++) {
      const driverId = cars[i].driverId;
      if (pinnedFlags[i]) continue;
      if (solved.sides[i] !== 0) {
        this.sideMap.set(driverId, solved.sides[i]);
      } else if (!traffic[i].ignore && !cars[i].passTargetId && !this.activePass.has(driverId)) {
        this.sideMap.delete(driverId);
      }
    }

    // Pass 3: lateral kinematics -> where each car actually is sideways this frame.
    const actualLanes = this.actualLanes;
    const baseLines = this.baseLines;
    const curvatures = this.curvatures;
    actualLanes.length = cars.length;
    baseLines.length = cars.length;
    curvatures.length = cars.length;
    const steerYaws = this.steerYaws;
    steerYaws.length = cars.length;
    const preGuardDevSteps = this.preGuardDevSteps;
    preGuardDevSteps.length = cars.length;
    for (let i = 0; i < cars.length; i++) {
      preGuardDevSteps[i] = 0;
      const car = cars[i];
      const pose = sampleHighResPose(samples, progs[i]);
      curvatures[i] = pose.signedCurvature;
      if (pinnedFlags[i]) {
        const obsLane = traffic[i].lane;
        baseLines[i] = pose.racingLineLane;
        actualLanes[i] = obsLane;
        steerYaws[i] = 0;
        this.arcs[i] = 1 - obsLane * pose.signedCurvature;
        continue;
      }
      // Decompose lateral position into zero-lag optimal racing line + smooth 2nd-order deviation:
      // cars track the C2/C3 Outside-Inside-Outside racing line dead-on (zero apex lag!) while
      // overtakes, wheel-to-wheel spacing, grid merges & pit entries stay silky S-curves.
      const gridSide = car.gridPosition % 2 === 1 ? -gridLane : gridLane;
      const mergeEase = startMergeEase(startMerge, smoothTotalProgress(car, rawProgs[i]) * trackLength);
      const baseLine = gridSide + (pose.racingLineLane - gridSide) * mergeEase;
      baseLines[i] = baseLine;
      const forwardSpeedMps = (car.speedKmh / 3.6) * worldScaleRatio;
      const authDev = simDevs?.[i] ?? car.simDev;
      const authLane = simLanes?.[i] ?? car.simLane;
      const hasAuthDev = authDev !== undefined && Number.isFinite(authDev);
      const hasAuthLane = authLane !== undefined && Number.isFinite(authLane);

      if (hasAuthDev || hasAuthLane) {
        if (car.inPitLane) {
          const pitTarget = traffic[i].lane;
          this.laneMap.set(car.driverId, pitTarget);
          this.devMap.set(car.driverId, pitTarget - baseLine);
          this.devVelMap.set(car.driverId, 0);
          actualLanes[i] = pitTarget;
          steerYaws[i] = 0;
          this.arcs[i] = 1 - pitTarget * pose.signedCurvature;
          preGuardDevSteps[i] = 0;
          continue;
        }

        // Unified 2D simulation mode: smoothly follow the simulator's C1-interpolated lateral
        // deviation around the zero-lag racing line and bound per-frame dev step so combined
        // tracking + Pass 4.5 guardrail stay smooth.
        const dtSafe = Math.max(0.008, clampedDt);
        const rawTargetDev = hasAuthDev ? authDev : authLane! - baseLine;
        const holdNow = this.holdMap.get(car.driverId) ?? 0;
        const escLane = escapeLanes[i];
        const holdBlend =
          escLane !== null && !car.dnf && !car.incident && holdNow > 0.5
            ? Math.min(1, (holdNow - 0.5) / 1.5)
            : 0;
        const targetDev =
          holdBlend > 0
            ? rawTargetDev + (escLane! - baseLine - rawTargetDev) * holdBlend
            : rawTargetDev;
        const prevDev = this.devMap.get(car.driverId) ?? targetDev;
        const spdScale = Math.max(1, Math.min(4.0, activeSpeed));
        const dtScaleAuth = Math.max(0.25, Math.min(2.5, dtSafe * 60));
        const maxAuthDevStep = 0.068 * spdScale * dtScaleAuth;
        const rawStep = (targetDev - prevDev) * (1 - Math.exp(-dtSafe * 20));
        const devStep = Math.max(-maxAuthDevStep, Math.min(maxAuthDevStep, rawStep));
        const nextDev = prevDev + devStep;
        const actualLane = baseLine + nextDev;
        preGuardDevSteps[i] = devStep;

        const rawVel = Math.max(-4.5, Math.min(4.5, devStep / dtSafe));
        const prevVel = this.devVelMap.get(car.driverId) ?? 0;
        const smoothVel = prevVel + (rawVel - prevVel) * (1 - Math.exp(-dtSafe * 12));

        let steerYawOffset = 0;
        if (forwardSpeedMps > 0.5) {
          const arcScale = Math.max(0.45, Math.min(1.55, 1 - actualLane * pose.signedCurvature));
          const arcFwd = Math.max(forwardSpeedMps * arcScale, 4.5);
          const rawSteer = -Math.atan2(smoothVel, arcFwd);
          steerYawOffset = Math.max(-0.122, Math.min(0.122, rawSteer));
        }

        this.laneMap.set(car.driverId, actualLane);
        this.devMap.set(car.driverId, nextDev);
        this.devVelMap.set(car.driverId, smoothVel);
        actualLanes[i] = actualLane;
        steerYaws[i] = steerYawOffset;
        this.arcs[i] = 1 - actualLane * pose.signedCurvature;
        continue;
      }

      const targetLane = car.inPitLane ? traffic[i].lane : solved.lanes[i];
      const targetDev = targetLane - baseLine;
      const prevDev = this.devMap.get(car.driverId) ?? targetDev;
      const prevDevVel = this.devVelMap.get(car.driverId) ?? 0;

      // Smooth proximity urgency when closing in behind or alongside another car so the spring
      // clears naturally ahead of time without ever relying on a hard shove.
      let closeUrgency = 0;
      if (!car.inPitLane && !traffic[i].ignore) {
        const myLane = this.laneMap.get(car.driverId) ?? targetLane;
        const maxNearDs = CAR_LENGTH_M + 3.2;
        const maxNearLat = CAR_WIDTH_M + 0.65;
        for (let k = 0; k < cars.length; k++) {
          if (k === i || traffic[k].ignore) continue;
          const ds = wrap((progs[k] - progs[i]) * trackLength);
          if (ds < -1.5 || ds > maxNearDs) continue;
          const otherLane = this.laneMap.get(cars[k].driverId) ?? traffic[k].lane;
          const latGap = Math.abs(otherLane - myLane);
          if (latGap >= maxNearLat) continue;
          const longT =
            ds <= CAR_LENGTH_M + 0.5
              ? 1
              : Math.max(0, 1 - (ds - (CAR_LENGTH_M + 0.5)) / 2.7);
          const latT = Math.max(0, 1 - latGap / maxNearLat);
          const u = 0.45 * longT * (0.4 + 0.6 * latT);
          if (u > closeUrgency) closeUrgency = u;
        }
      }

      const latStep = stepLateralKinematics({
        currentLane: prevDev,
        currentVel: prevDevVel,
        targetLane: targetDev,
        forwardSpeedMps,
        dtSec: clampedDt,
        simSpeed: Math.max(1, activeSpeed),
        signedCurvature: pose.signedCurvature,
        // Gentle urgency boost when held behind or closing alongside another car: zero 8G snapping.
        urgency: 1 + Math.min(0.85, (this.holdMap.get(car.driverId) ?? 0) / 3.0) + closeUrgency,
      });
      this.devMap.set(car.driverId, latStep.lane);
      this.devVelMap.set(car.driverId, latStep.vel);

      const actualLane = baseLine + latStep.lane;
      this.laneMap.set(car.driverId, actualLane);
      actualLanes[i] = actualLane;
      steerYaws[i] = latStep.steerYawOffset;
      this.arcs[i] = 1 - actualLane * pose.signedCurvature;
    }

    // Pass 4: a car still moving aside cannot be drawn inside the one ahead: hold it back.
    const holdCars = this.holdCars;
    holdCars.length = cars.length;
    const prevHold = this.holdMap;
    const prevHoldList = this.prevHoldList;
    prevHoldList.length = cars.length;
    let anyPit = false;
    for (let i = 0; i < cars.length; i++) {
      const car = cars[i];
      if (car.inPitLane && !removedFlags[i] && !car.dnf) anyPit = true;
      holdCars[i] = {
        s: rawProgs[i] * trackLength,
        totalS: car.totalProgress * trackLength,
        rawAdvanceM: hasPrevRaw[i] ? rawAdvances[i] : undefined,
        lane: actualLanes[i],
        // Keep CONTACT and LOCKUP protected so minor on-track incidents never drop hold in 1 frame or ghost through rivals.
        ignore:
          car.inPitLane ||
          car.dnf ||
          removedFlags[i] ||
          car.incident?.kind === 'SPIN' ||
          car.incident?.kind === 'CRASH',
        arc: this.arcs[i],
      };
      prevHoldList[i] = prevHold.get(car.driverId) ?? 0;
    }
    const trackHolds = holdBackOverlaps(holdCars, prevHoldList, {
      trackLength,
      // Margins cover the corners of two cars at slightly different yaw through a bend
      // without trapping clean wheel-to-wheel passes.
      lengthM: CAR_LENGTH_M + 0.78,
      widthM: CAR_WIDTH_M + 0.22,
      maxHoldM: 20,
      releaseM: 5.5 * worldScaleRatio * Math.max(1, activeSpeed) * clampedDt,
    });

    // Dedicated pit-lane queue pass: cars in pit lane hold behind other pitting cars so double-stacks
    // and SC/VSC multi-car pit stops queue cleanly nose-to-tail instead of overlapping.
    let holds = trackHolds;
    if (anyPit) {
      const pitHoldCars = this.pitHoldCars;
      pitHoldCars.length = cars.length;
      for (let i = 0; i < cars.length; i++) {
        const car = cars[i];
        pitHoldCars[i] = {
          s: rawProgs[i] * trackLength,
          totalS: car.totalProgress * trackLength,
          rawAdvanceM: hasPrevRaw[i] ? rawAdvances[i] : undefined,
          lane: actualLanes[i],
          ignore: !car.inPitLane || car.dnf || removedFlags[i],
          arc: 1,
        };
      }
      const pitHolds = holdBackOverlaps(pitHoldCars, prevHoldList, {
        trackLength,
        lengthM: CAR_LENGTH_M + 1.25,
        widthM: CAR_WIDTH_M + 0.35,
        maxHoldM: 30,
        releaseM: 3.5 * worldScaleRatio * Math.max(1, activeSpeed) * clampedDt,
      });
      holds = trackHolds.map((h, i) => (cars[i].inPitLane && !cars[i].dnf && !removedFlags[i] ? pitHolds[i] : h));
    }

    for (let i = 0; i < cars.length; i++) {
      prevHold.set(cars[i].driverId, holds[i]);
      if (
        !cars[i].inPitLane &&
        !removedFlags[i] &&
        !pinnedFlags[i] &&
        Math.abs(holds[i] - prevHoldList[i]) > 1e-4
      ) {
        let pNew = rawProgs[i] - holds[i] / trackLength;
        if (pNew < 0) pNew += 1;
        const newPose = sampleHighResPose(samples, pNew);
        const gridSide = cars[i].gridPosition % 2 === 1 ? -gridLane : gridLane;
        const mergeEase = startMergeEase(startMerge, smoothTotalProgress(cars[i], rawProgs[i]) * trackLength);
        const newBaseLine = gridSide + (newPose.racingLineLane - gridSide) * mergeEase;
        const dev = this.devMap.get(cars[i].driverId) ?? actualLanes[i] - baseLines[i];
        baseLines[i] = newBaseLine;
        curvatures[i] = newPose.signedCurvature;
        actualLanes[i] = newBaseLine + dev;
        this.laneMap.set(cars[i].driverId, actualLanes[i]);
        this.arcs[i] = 1 - actualLanes[i] * newPose.signedCurvature;
      }
    }

    // Pass 4.5: asymmetric, rate-limited physical contact guardrail using THIS frame's actual drawn positions
    // (inspired by slop-newyork's curb-remainder separation: leader keeps its line while trailing/approaching
    // car takes the clearance share, bounded per frame to eliminate sideways teleports and spring kickback).
    const cushionBound = maxPassLane + 0.45;
    const drawnS = this.drawnS;
    const preGuardLanes = this.preGuardLanes;
    const cumShift = this.cumShift;
    drawnS.length = cars.length;
    preGuardLanes.length = cars.length;
    cumShift.length = cars.length;
    for (let i = 0; i < cars.length; i++) {
      drawnS[i] = rawProgs[i] * trackLength - holds[i];
      preGuardLanes[i] = actualLanes[i];
      cumShift[i] = 0;
    }
    const speedScale = Math.max(1, Math.min(4.0, activeSpeed));
    const dtScale = Math.max(0.25, Math.min(2.5, clampedDt * 60));
    const softCap = 0.068 * speedScale * dtScale;
    const hardCap = 0.115 * speedScale * dtScale;
    const totalMaxDevStep = 0.125 * speedScale * dtScale;
    const clampShift = (idx: number, wantDelta: number, cap: number, allowBeyondBound: boolean): number => {
      const cur = actualLanes[idx];
      const remCap = Math.max(0, cap - Math.abs(cumShift[idx]));
      if (remCap <= 1e-6 || Math.abs(wantDelta) <= 1e-6) return 0;
      const boundedWant = Math.sign(wantDelta) * Math.min(Math.abs(wantDelta), remCap);
      const prevDevStep = this.preGuardDevSteps[idx] ?? 0;
      let nextDelta = boundedWant;
      const prevTotal = prevDevStep + cumShift[idx];
      const minDelta = -totalMaxDevStep - prevTotal;
      const maxDelta = totalMaxDevStep - prevTotal;
      if (minDelta <= maxDelta) {
        nextDelta = Math.max(minDelta, Math.min(maxDelta, nextDelta));
      } else {
        nextDelta = 0;
      }
      let next = cur + nextDelta;
      if (!allowBeyondBound) {
        next = Math.max(-cushionBound, Math.min(cushionBound, next));
      }
      return next - cur;
    };
    let postAdjusted = false;
    for (let pass = 0; pass < 4; pass++) {
      let moved = false;
      for (let a = 0; a < cars.length; a++) {
        if (cars[a].inPitLane || removedFlags[a] || traffic[a].ignore) continue;
        for (let b = a + 1; b < cars.length; b++) {
          if (cars[b].inPitLane || removedFlags[b] || traffic[b].ignore) continue;
          const aPinned = pinnedFlags[a];
          const bPinned = pinnedFlags[b];
          if (aPinned && bPinned) continue;
          const minArc = Math.min(1, Math.max(0.5, Math.min(this.arcs[a], this.arcs[b])));
          const dsSigned = wrap(drawnS[a] - drawnS[b]);
          const effDs = Math.abs(dsSigned) * minArc;
          if (effDs >= CAR_LENGTH_M + 0.65) continue;
          const u = effDs <= CAR_LENGTH_M + 0.25 ? 1 : 1 - (effDs - (CAR_LENGTH_M + 0.25)) / 0.4;
          const env = u * u * (3 - 2 * u);
          const reqLat = (CAR_WIDTH_M + 0.26) * env;
          const gap = actualLanes[b] - actualLanes[a];
          if (Math.abs(gap) >= reqLat) continue;
          const need = reqLat - Math.abs(gap);
          const side =
            Math.abs(gap) > 0.04
              ? Math.sign(gap)
              : this.sideMap.get(cars[b].driverId) || (b % 2 === 0 ? 1 : -1);
          const isHullClose = effDs < CAR_LENGTH_M + 0.15 && Math.abs(gap) < CAR_WIDTH_M + 0.05;
          const cap = isHullClose ? hardCap : softCap;

          let shareA: number;
          let shareB: number;
          if (aPinned) {
            shareA = 0;
            shareB = 1;
          } else if (bPinned) {
            shareA = 1;
            shareB = 0;
          } else if (Math.abs(actualLanes[a]) > cushionBound && Math.abs(actualLanes[b]) <= cushionBound) {
            // Do not snap a car just leaving pit lane inward into track traffic; push the on-track car aside.
            shareA = 0;
            shareB = 1;
          } else if (Math.abs(actualLanes[b]) > cushionBound && Math.abs(actualLanes[a]) <= cushionBound) {
            shareA = 1;
            shareB = 0;
          } else {
            // Smooth leader priority: the car ahead keeps its line while the trailing car takes the share.
            const tLead = Math.max(-1, Math.min(1, dsSigned / 0.9));
            shareA = 0.5 - 0.44 * tLead;
            shareB = 1 - shareA;
          }

          let appliedA = 0;
          let appliedB = 0;
          if (shareA > 0) {
            appliedA = clampShift(a, -side * need * shareA, cap, false);
          }
          if (shareB > 0) {
            appliedB = clampShift(b, side * need * shareB, cap, false);
          }

          // Curb-remainder transfer: if one car hits ±cushionBound or its budget, pass remainder to the other.
          const leftover = need - (appliedB - appliedA) * side;
          if (leftover > 1e-4) {
            if (!bPinned && shareB > 0 && Math.abs(appliedA) < Math.abs(need * shareA) - 1e-4) {
              appliedB += clampShift(b, side * leftover, cap, false);
            } else if (!aPinned && shareA > 0 && Math.abs(appliedB) < Math.abs(need * shareB) - 1e-4) {
              appliedA += clampShift(a, -side * leftover, cap, false);
            }
          }

          if (Math.abs(appliedA) > 1e-6 || Math.abs(appliedB) > 1e-6) {
            actualLanes[a] += appliedA;
            actualLanes[b] += appliedB;
            cumShift[a] += appliedA;
            cumShift[b] += appliedB;
            moved = true;
            postAdjusted = true;
          }
        }
      }
      if (!moved) break;
    }
    if (postAdjusted) {
      for (let i = 0; i < cars.length; i++) {
        if (cars[i].inPitLane || removedFlags[i] || traffic[i].ignore || pinnedFlags[i]) continue;
        const delta = actualLanes[i] - preGuardLanes[i];
        if (Math.abs(delta) <= 1e-5) continue;
        const id = cars[i].driverId;
        const lane = actualLanes[i];
        this.laneMap.set(id, lane);
        this.devMap.set(id, lane - baseLines[i]);
        // Damp/blend spring velocity so the guardrail never rebounds a car back into its rival next frame.
        const prevVel = this.devVelMap.get(id) ?? 0;
        const pushVel = Math.max(-3.6, Math.min(3.6, delta / Math.max(0.008, clampedDt)));
        const nextVel =
          prevVel * delta < 0 ? pushVel * 0.25 : prevVel * 0.65 + pushVel * 0.35;
        this.devVelMap.set(id, nextVel);
        this.arcs[i] = 1 - lane * curvatures[i];
      }
    }

    return { rawProgs, holds, lanes: actualLanes, steerYaws };
  }
}
