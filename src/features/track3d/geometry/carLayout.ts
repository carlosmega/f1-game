import type { CarFrame } from '../../../sim/protocol';
import { stepLateralKinematics } from './carKinematics';
import { type HighResTrackSample, sampleHighResPose } from './trackSamples';
import { holdBackOverlaps, solveTrafficLanes, type HoldBackCar, type TrafficCar } from './trafficLanes';

/** Visual car footprint (RB22 model × CAR_SCALE), used to keep cars from overlapping. */
export const CAR_SCALE_FOR_LAYOUT = 0.76;
export const CAR_LENGTH_M = 5.5 * CAR_SCALE_FOR_LAYOUT;
export const CAR_WIDTH_M = 2.0 * CAR_SCALE_FOR_LAYOUT;
/** Distance after the start line over which cars leave their grid column for the racing line. */
export const START_MERGE_M = 140;

export type LayoutCar = Pick<
  CarFrame,
  | 'driverId'
  | 'lapProgress'
  | 'totalProgress'
  | 'gridPosition'
  | 'inPitLane'
  | 'dnf'
  | 'incident'
  | 'passTargetId'
  | 'speedKmh'
> & {
  pitTimer?: number;
  strategy?: Pick<CarFrame['strategy'], 'pitRequested'>;
};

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
  private readonly activePass = new Map<string, { targetId: string; side: number }>();
  private readonly pitInitialTimerMap = new Map<string, number>();
  private readonly holdMap = new Map<string, number>();
  private readonly idxById = new Map<string, number>();
  private readonly progs: number[] = [];
  private readonly rawProgs: number[] = [];
  private readonly traffic: TrafficCar[] = [];
  private readonly actualLanes: number[] = [];
  private readonly steerYaws: number[] = [];
  private readonly arcs: number[] = [];
  private readonly holdCars: HoldBackCar[] = [];
  private readonly prevHoldList: number[] = [];

  private readonly opts: CarLayoutOptions;

  constructor(opts: CarLayoutOptions) {
    this.opts = opts;
  }

  reset(): void {
    this.laneMap.clear();
    this.devMap.clear();
    this.devVelMap.clear();
    this.sideMap.clear();
    this.activePass.clear();
    this.pitInitialTimerMap.clear();
    this.holdMap.clear();
  }

  /** Held-back metres of one car (for the camera). */
  holdOf(driverId: string): number {
    return this.holdMap.get(driverId) ?? 0;
  }

  /**
   * @param rawInput interpolated sim progress (0..1) per car, same order as `cars`.
   * @param clampedDt frame time in seconds (already clamped).
   * @param activeSpeed simulation speed multiplier.
   */
  step(cars: readonly LayoutCar[], rawInput: readonly number[], clampedDt: number, activeSpeed: number): CarLayoutResult {
    const { samples, trackLength, isStreet, driverLineBias } = this.opts;
    const circuit = { lengthKm: this.opts.circuitLengthKm };
    // Keep pit lane cleanly inside the right pit apron instead of clipping through outer barriers
    const pitEntryApron = isStreet ? 3.55 : 4.35;
    const pitLane = isStreet ? 4.35 : 5.45;
    const gridLane = isStreet ? 1.5 : 1.75;
    // Furthest a car centre may go from the centreline: asphalt half-width (4.2 / 5.0 m) minus ~half a car.
    const maxPassLane = isStreet ? 3.3 : 4.1;
    const worldScaleRatio = trackLength / Math.max(100, circuit.lengthKm * 1000);

    // Pass 1: interpolated progress + minimum-curvature Outside-Inside-Outside racing line + 3-phase F1 overtakes.
    const progs = this.progs;
    const rawProgs = this.rawProgs;
    rawProgs.length = cars.length;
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
        const merge = Math.min(1, Math.max(0, (car.totalProgress * trackLength) / START_MERGE_M));
        const ease = merge * merge * (3 - 2 * merge);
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

        // 3-phase F1 overtaking choreography:
        // 1) Pull smoothly out of slipstream (~24 m behind) onto the open side of the track
        // 2) Hold clean parallel wheel-to-wheel lane while surging past
        // 3) Stay clear until >10 m ahead of the overtaken car before gliding gracefully back to racing line
        if (car.passTargetId && !car.dnf && !car.incident) {
          const existing = this.activePass.get(car.driverId);
          if (!existing || existing.targetId !== car.passTargetId) {
            const targetIdx = idxById.get(car.passTargetId);
            const targetLane =
              targetIdx !== undefined
                ? (this.laneMap.get(car.passTargetId) ??
                    sampleHighResPose(samples, progs[targetIdx]).racingLineLane)
                : racingLine;
            const prevSide = this.sideMap.get(car.driverId);
            // Choose the side with more clear asphalt width relative to the defender
            const openSide =
              prevSide ||
              (targetLane > 0.35 ? -1 : targetLane < -0.35 ? 1 : i % 2 === 0 ? -1 : 1);
            this.activePass.set(car.driverId, { targetId: car.passTargetId, side: openSide });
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
            let dsAhead = (progs[targetIdx] - prog) * trackLength;
            if (dsAhead > trackLength / 2) dsAhead -= trackLength;
            if (dsAhead < -trackLength / 2) dsAhead += trackLength;

            // Clear pass state once comfortably ahead (>15.5 m), out of range (>29 m behind), or aborted before pulling alongside
            if (dsAhead > 29 || dsAhead < -15.5 || (!car.passTargetId && dsAhead > 3.5)) {
              this.activePass.delete(car.driverId);
            } else {
              let passEnv = 0;
              if (dsAhead > 6.5) {
                // Phase 1: unhurried S-curve pull-out from slipstream (29 m -> 6.5 m behind)
                const u = Math.max(0, Math.min(1, (29 - dsAhead) / 22.5));
                passEnv = u * u * (3 - 2 * u);
              } else if (dsAhead >= -2.5) {
                // Phase 2: clean parallel wheel-to-wheel pass with realistic racing room
                passEnv = 1.0;
              } else {
                // Phase 3: hold passing lane well clear of rival's nose before gliding gently back (-2.5 m -> -15.5 m)
                const u = Math.max(0, Math.min(1, (15.5 + dsAhead) / 13.0));
                passEnv = u * u * (3 - 2 * u);
              }

              const defenderLane =
                this.laneMap.get(passState.targetId) ??
                sampleHighResPose(samples, progs[targetIdx]).racingLineLane;
              const passLane = Math.max(
                -maxPassLane,
                Math.min(maxPassLane, defenderLane + passState.side * (CAR_WIDTH_M + 1.05))
              );
              want = want + (passLane - want) * passEnv;
              this.sideMap.set(car.driverId, passState.side);
            }
          }
        }
      }

      const ignoreTraffic =
        car.inPitLane || car.dnf || car.incident?.kind === 'SPIN' || car.incident?.kind === 'CRASH';
      traffic[i] = {
        s: prog * trackLength,
        lane: want,
        currentLane: this.laneMap.get(car.driverId),
        ignore: ignoreTraffic,
        preferredSide: this.sideMap.get(car.driverId),
      };
    }

    // Pass 2: smooth C1 wheel-to-wheel separation ONLY when cars are genuinely closing/alongside.
    // Total influence = overlapM (~6.69m) + rampM (6.0m) = 12.69m < MIN_FOLLOW_M (13m), so cars
    // running in a normal slipstream train stay cleanly in the draft instead of twitching sideways!
    const solved = solveTrafficLanes(traffic, {
      trackLength,
      overlapM: CAR_LENGTH_M * 1.6,
      rampM: 6.0,
      sepM: CAR_WIDTH_M + 0.96,
      maxLane: maxPassLane,
    });
    for (let i = 0; i < cars.length; i++) {
      const driverId = cars[i].driverId;
      if (solved.sides[i] !== 0) {
        this.sideMap.set(driverId, solved.sides[i]);
      } else if (!traffic[i].ignore && !cars[i].passTargetId && !this.activePass.has(driverId)) {
        this.sideMap.delete(driverId);
      }
    }

    // Pass 3: lateral kinematics -> where each car actually is sideways this frame.
    const actualLanes = this.actualLanes;
    actualLanes.length = cars.length;
    const steerYaws = this.steerYaws;
    steerYaws.length = cars.length;
    for (let i = 0; i < cars.length; i++) {
      const car = cars[i];
      const pose = sampleHighResPose(samples, progs[i]);
      // Decompose lateral position into zero-lag optimal racing line + smooth 2nd-order deviation:
      // cars track the C2/C3 Outside-Inside-Outside racing line dead-on (zero apex lag!) while
      // overtakes, wheel-to-wheel spacing, grid merges & pit entries stay silky S-curves.
      const gridSide = car.gridPosition % 2 === 1 ? -gridLane : gridLane;
      const merge = Math.min(1, Math.max(0, (car.totalProgress * trackLength) / START_MERGE_M));
      const mergeEase = merge * merge * (3 - 2 * merge);
      const baseLine = gridSide + (pose.racingLineLane - gridSide) * mergeEase;
      const targetLane = car.inPitLane ? traffic[i].lane : solved.lanes[i];
      const targetDev = targetLane - baseLine;
      const prevDev = this.devMap.get(car.driverId) ?? targetDev;
      const prevDevVel = this.devVelMap.get(car.driverId) ?? 0;
      const forwardSpeedMps = (car.speedKmh / 3.6) * worldScaleRatio;

      const latStep = stepLateralKinematics({
        currentLane: prevDev,
        currentVel: prevDevVel,
        targetLane: targetDev,
        forwardSpeedMps,
        dtSec: clampedDt,
        simSpeed: Math.max(1, activeSpeed),
        signedCurvature: pose.signedCurvature,
        // Gentle urgency boost when held behind another car: steers cleanly aside without 8G snapping.
        urgency: 1 + Math.min(0.45, (this.holdMap.get(car.driverId) ?? 0) / 5.5),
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
    for (let i = 0; i < cars.length; i++) {
      const car = cars[i];
      holdCars[i] = {
        s: rawProgs[i] * trackLength,
        lane: actualLanes[i],
        ignore: car.inPitLane || car.dnf || !!car.incident,
        arc: this.arcs[i],
      };
      prevHoldList[i] = prevHold.get(car.driverId) ?? 0;
    }
    const holds = holdBackOverlaps(holdCars, prevHoldList, {
      trackLength,
      // Margins cover the corners of two cars at slightly different yaw through a bend.
      lengthM: CAR_LENGTH_M + 1.0,
      widthM: CAR_WIDTH_M + 0.55,
      maxHoldM: 20,
      releaseM: 5.5 * worldScaleRatio * Math.max(1, activeSpeed) * clampedDt,
    });
    for (let i = 0; i < cars.length; i++) {
      prevHold.set(cars[i].driverId, holds[i]);
    }


    return { rawProgs, holds, lanes: actualLanes, steerYaws };
  }
}
