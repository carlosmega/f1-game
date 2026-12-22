import type { CarState, CircuitDefinition } from '../types';
import { getSimTrack2D, sampleSimTrack2D } from './simTrack2D';

/**
 * After the chequered flag: the cool-down lap and parc fermé.
 *
 * A car that takes the flag no longer stops dead on the line (where the whole field used to
 * pile up). It lifts, rolls round one slow lap in single file, then turns into the pit lane and
 * parks nose-to-tail in the order it arrives, as cars do in parc fermé after a Grand Prix.
 *
 * Only positions, speeds and lanes change here: the classification is frozen at the flag
 * (`classificationProgress`), so nothing a car does on its cool-down lap can move it in the
 * results.
 */

/** Cool-down pace and limits (real units). */
export const COOL_DOWN = {
  /** Cruising speed of the slow lap, m/s (~150 km/h). */
  cruiseMs: 150 / 3.6,
  /** Pit-lane speed into parc fermé, m/s (~70 km/h). */
  pitMs: 70 / 3.6,
  /** Lifting off after the line, m/s² (no stamp on the brakes). */
  decel: 9,
  accel: 4,
  /** Braking into the parking bay, m/s². */
  parkDecel: 3.2,
  /** Distance kept to the car ahead on the cool-down lap, m. */
  followM: 28,
  /** Lap fraction from which cars turn into the pit lane. */
  pitInFrom: 0.8,
  /** Minimum share of a lap driven before a car may pit (so the lap is really driven). */
  minLapShare: 0.25,
  /** Lap fraction of the front parking bay (just short of the finish line). */
  frontBay: 0.995,
  /** Distance the lane change into the pit lane takes, world m. */
  laneChangeM: 70,
} as const;

/** Bay spacing in world metres: car length (4.2 m) plus a gap. */
const BAY_SPACING_M = 6.6;

/** Race distance used for standings and gaps: frozen at the flag for finished cars. */
export function classificationProgress(car: CarState): number {
  return car.coolDown ? car.coolDown.finishTotal : car.totalProgress;
}

/** True while some car is still driving its cool-down lap. */
export function isCoolDownRunning(cars: readonly CarState[]): boolean {
  return cars.some((c) => !c.dnf && c.finished && c.coolDown?.phase !== 'PARKED');
}

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const smoothstep = (t: number) => {
  const u = clamp(t, 0, 1);
  return u * u * (3 - 2 * u);
};

/**
 * Moves every finished car one step along its cool-down lap. Cars still racing are untouched.
 * MUTATES the finished cars' progress, speed and lane fields.
 */
export function stepCoolDown(cars: CarState[], circuit: CircuitDefinition, dtSec: number): void {
  if (!(dtSec > 0)) return;
  const track = getSimTrack2D(circuit);
  const L = track.worldLenM;
  const realScale = L / Math.max(1, circuit.lengthKm * 1000);
  const moving: CarState[] = [];
  let nextBay = 0;
  for (const car of cars) {
    if (car.dnf || !car.finished) continue;
    if (!car.coolDown) {
      car.coolDown = {
        phase: 'CRUISE',
        speedMs: Math.max(0, car.speedKmh / 3.6),
        finishTotal: car.totalProgress,
      };
    }
    if (car.coolDown.bay !== undefined) nextBay = Math.max(nextBay, car.coolDown.bay + 1);
    if (car.coolDown.phase !== 'PARKED') moving.push(car);
  }
  if (moving.length === 0) return;

  // Road position (world m around the lap) of every car still on the cool-down lap, for following.
  const roadM = (c: CarState) => (((c.lapProgress % 1) + 1) % 1) * L;
  const aheadOf = (car: CarState): { gapReal: number; speedMs: number } | null => {
    const me = roadM(car);
    let best: { gapReal: number; speedMs: number } | null = null;
    for (const other of moving) {
      if (other === car) continue;
      // Pit-lane cars only queue behind pit-lane cars, track cars behind track cars.
      if ((other.coolDown!.phase === 'PIT_IN') !== (car.coolDown!.phase === 'PIT_IN')) continue;
      let ds = roadM(other) - me;
      if (ds < 0) ds += L;
      if (ds <= 0 || ds > L / 2) continue;
      const gapReal = ds / realScale;
      if (!best || gapReal < best.gapReal) best = { gapReal, speedMs: other.coolDown!.speedMs };
    }
    return best;
  };

  for (const car of moving) {
    const cd = car.coolDown!;
    const lapPos = ((car.lapProgress % 1) + 1) % 1;
    const driven = car.totalProgress - cd.finishTotal;

    if (
      cd.phase === 'CRUISE' &&
      driven >= COOL_DOWN.minLapShare &&
      lapPos >= COOL_DOWN.pitInFrom &&
      lapPos < COOL_DOWN.frontBay - 0.02
    ) {
      cd.phase = 'PIT_IN';
      cd.bay = nextBay++;
      cd.entryLane = car.simLane ?? 0;
      cd.entryTotal = car.totalProgress;
    }

    let target: number = COOL_DOWN.cruiseMs;
    if (cd.phase === 'PIT_IN') {
      // Brake to a stop on this car's bay: the front bay sits just short of the line and each
      // later arrival stops one car length and a gap behind the one before.
      const bayLap = COOL_DOWN.frontBay - ((cd.bay ?? 0) * BAY_SPACING_M) / L;
      let toBay = (bayLap - lapPos) * L;
      if (toBay < -L / 2) toBay += L;
      const toBayReal = Math.max(0, toBay / realScale);
      target = Math.min(COOL_DOWN.pitMs, Math.sqrt(2 * COOL_DOWN.parkDecel * toBayReal));
      if (toBayReal < 0.25) {
        cd.phase = 'PARKED';
        cd.speedMs = 0;
        target = 0;
      }
    }
    const lead = aheadOf(car);
    if (lead) {
      const room = lead.gapReal - COOL_DOWN.followM;
      target = Math.min(target, Math.max(0, lead.speedMs + 0.5 * room));
    }
    if (cd.phase !== 'PARKED') {
      const dv = target - cd.speedMs;
      const limit = (dv < 0 ? (cd.phase === 'PIT_IN' ? COOL_DOWN.parkDecel * 1.6 : COOL_DOWN.decel) : COOL_DOWN.accel) * dtSec;
      cd.speedMs = Math.max(0, cd.speedMs + clamp(dv, -limit, limit));
    }

    const advanceLaps = (cd.speedMs * realScale * dtSec) / L;
    car.totalProgress += advanceLaps;
    car.lapProgress = ((car.totalProgress % 1) + 1) % 1;
    car.speedKmh = Math.round(cd.speedMs * 3.6);
    car.longSpeed = cd.speedMs * realScale;
    car.overrideActive = false;
    car.dirtyAir = 0;
    car.passTargetId = undefined;
    car.duel = undefined;

    // Lane: settle onto the racing line on the slow lap, then swing across into the pit lane.
    const base = sampleSimTrack2D(track, car.lapProgress).racingLineLane;
    const prevLane = car.simLane ?? base;
    let lane: number;
    if (cd.phase === 'CRUISE') {
      lane = prevLane + (base - prevLane) * (1 - Math.exp(-dtSec * 0.8));
    } else {
      const sinceEntryM = (car.totalProgress - (cd.entryTotal ?? car.totalProgress)) * L;
      const t = smoothstep(sinceEntryM / COOL_DOWN.laneChangeM);
      lane = (cd.entryLane ?? prevLane) + (track.pitLane - (cd.entryLane ?? prevLane)) * t;
    }
    car.simLane = lane;
    car.simDev = lane - base;
    car.simLatVel = 0;
    car.simSide = undefined;
  }
}
