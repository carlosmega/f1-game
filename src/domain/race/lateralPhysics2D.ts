import type { CarState, CircuitDefinition, PassStyle } from '../types';
import { DUEL_CROSS_M, DUEL_ROOM_M, duelGeometry, duelLanes } from './duels';
import { getSpeedProfile, type SpeedProfile } from './speedProfile';
import { startMergeEase } from './startMerge';
import { getSimTrack2D, sampleSimTrack2D, type SimTrack2D } from './simTrack2D';

/** Visual car footprint constants matching track3d (CAR_SCALE = 0.76). */
export const SIM_CAR_SCALE = 0.76;
export const SIM_CAR_LENGTH_M = 5.5 * SIM_CAR_SCALE; // 4.18 m
export const SIM_CAR_WIDTH_M = 2.0 * SIM_CAR_SCALE; // 1.52 m

const pitInitialTimers = new WeakMap<CarState, number>();
/** Cars closer than this along the track (centre to centre) count as side by side. */
const ALONGSIDE_M = SIM_CAR_LENGTH_M + 1.4;
const lastWrittenLane = new WeakMap<CarState, number>();

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

// Reusable scratch buffers resized only when car count grows (zero per-tick allocations).
let scratchDesired = new Float64Array(0);
let scratchUrg = new Float64Array(0);
let scratchIgnore = new Uint8Array(0);
let scratchPinned = new Uint8Array(0);
let scratchActive = new Uint8Array(0);
let scratchPrev = new Float64Array(0);
let scratchNext = new Float64Array(0);
let scratchCum = new Float64Array(0);
let scratchProg = new Float64Array(0);
let scratchLane = new Float64Array(0);
let scratchSpeed = new Float64Array(0);
let scratchBase = new Float64Array(0);
/** Lane asked for by an overtaking move (NaN: none) and the other car of that move (-1: none). */
let scratchDuel = new Float64Array(0);
let scratchMate = new Int16Array(0);
const scratchById = new Map<string, number>();
const corridorHitResult: { ahead: CarState; gapM: number } = {
  ahead: null as unknown as CarState,
  gapM: 0,
};

let pickedSide: -1 | 1 = 1;
let pickedLane = 0;

function ensureScratch(n: number): void {
  if (scratchDesired.length < n) {
    scratchDesired = new Float64Array(n);
    scratchUrg = new Float64Array(n);
    scratchIgnore = new Uint8Array(n);
    scratchPinned = new Uint8Array(n);
    scratchActive = new Uint8Array(n);
    scratchPrev = new Float64Array(n);
    scratchNext = new Float64Array(n);
    scratchCum = new Float64Array(n);
    scratchProg = new Float64Array(n);
    scratchLane = new Float64Array(n);
    scratchSpeed = new Float64Array(n);
    scratchBase = new Float64Array(n);
    scratchDuel = new Float64Array(n);
    scratchMate = new Int16Array(n);
  }
}

/** Deterministic ±0.28 m personal line preference per driver so packs feel human. */
export function driverLineBias2D(driverId: string, index: number, totalCars: number): number {
  let hash = index * 37 + 11;
  for (let c = 0; c < driverId.length; c++) {
    hash = (hash * 31 + driverId.charCodeAt(c)) % 997;
  }
  const norm = ((hash % 100) / 99) * 2 - 1;
  return norm * 0.28 + (index / Math.max(1, totalCars) - 0.5) * 0.06;
}

const driverBiasKeyCache = new Map<string, number>();
function cachedDriverBias(driverId: string, index: number, totalCars: number): number {
  const key = `${driverId}:${index}:${totalCars}`;
  let v = driverBiasKeyCache.get(key);
  if (v === undefined) {
    v = driverLineBias2D(driverId, index, totalCars);
    driverBiasKeyCache.set(key, v);
  }
  return v;
}

/**
 * Finds the closest active on-track car physically occupying `car`'s lateral lane corridor.
 * Checks ALL active cars using wrapped lap distance so both same-lap battles AND lapped traffic
 * obey realistic 2D lane-based IDM following (cars in clear adjacent lanes never brake each other).
 * Note: returns a reused module-level object — consume `.ahead` and `.gapM` before calling again.
 */
export function findNearestAheadInCorridor(
  ordered: CarState[],
  car: CarState,
  worldLenM: number,
  corridorWidthM: number,
  /** A car to look past, as if it were not there. */
  skipId?: string
): { ahead: CarState; gapM: number } | null {
  const half = worldLenM / 2;
  const myLane = car.simLane ?? 0;
  const myProg = car.lapProgress;
  const myId = car.driverId;
  let best: CarState | null = null;
  let bestGap = 75;

  for (let i = 0; i < ordered.length; i++) {
    const cand = ordered[i];
    if (cand.inPitLane || cand.dnf || cand.finished || cand.driverId === myId || cand.driverId === skipId) continue;
    let ds = (cand.lapProgress - myProg) * worldLenM;
    if (ds > half) ds -= worldLenM;
    else if (ds < -half) ds += worldLenM;
    if (ds <= 0.1 || ds >= bestGap) continue;
    const dLane = (cand.simLane ?? 0) - myLane;
    if (dLane >= corridorWidthM || dLane <= -corridorWidthM) continue;
    best = cand;
    bestGap = ds;
  }

  if (!best) return null;
  corridorHitResult.ahead = best;
  corridorHitResult.gapM = bestGap;
  return corridorHitResult;
}

/** Returns initial staggered grid lateral position for a car. */
export function initialGridLane2D(track: SimTrack2D, gridPosition: number): number {
  return gridPosition % 2 === 1 ? -track.gridLane : track.gridLane;
}

function minClearanceAtFlat(
  cand: number,
  carIdx: number,
  carProg: number,
  blockerLane: number,
  n: number,
  L: number,
  half: number,
  maxLookM: number
): number {
  let minGap = Math.abs(cand - blockerLane);
  for (let k = 0; k < n; k++) {
    if (k === carIdx || !scratchActive[k]) continue;
    let ds = (scratchProg[k] - carProg) * L;
    if (ds > half) ds -= L;
    else if (ds < -half) ds += L;
    if (ds < -2.0 || ds > maxLookM) continue;
    const g = Math.abs(cand - scratchLane[k]);
    if (g < minGap) minGap = g;
  }
  return minGap;
}

function chooseOpenSideFlat(
  carIdx: number,
  carLane: number,
  carProg: number,
  blockerLane: number,
  preferredSide: -1 | 1 | undefined,
  n: number,
  maxPassLane: number,
  L: number,
  half: number,
  maxLookM: number
): void {
  const offset = SIM_CAR_WIDTH_M + 0.98;
  const candL = clamp(blockerLane - offset, -maxPassLane, maxPassLane);
  const candR = clamp(blockerLane + offset, -maxPassLane, maxPassLane);

  const clearL = minClearanceAtFlat(candL, carIdx, carProg, blockerLane, n, L, half, maxLookM);
  const clearR = minClearanceAtFlat(candR, carIdx, carProg, blockerLane, n, L, half, maxLookM);
  const minRoom = SIM_CAR_WIDTH_M + 0.55;
  const physSign: -1 | 1 =
    Math.abs(carLane - blockerLane) > 0.28
      ? (Math.sign(carLane - blockerLane) as -1 | 1)
      : blockerLane >= 0
        ? -1
        : 1;
  const prefSide: -1 | 1 = preferredSide ?? physSign;
  const prefClear = prefSide === -1 ? clearL : clearR;
  const altSide: -1 | 1 = prefSide === 1 ? -1 : 1;
  const altClear = altSide === -1 ? clearL : clearR;

  let chosenSide: -1 | 1 =
    prefClear >= minRoom || prefClear >= altClear - 0.15 ? prefSide : altSide;
  let bestLane = chosenSide === -1 ? candL : candR;
  let bestClear = chosenSide === -1 ? clearL : clearR;

  if (bestClear < minRoom) {
    // 2-/3-wide pack ahead: inspect outer track edges so the approaching car goes cleanly around.
    const edgeClearL = minClearanceAtFlat(-maxPassLane, carIdx, carProg, blockerLane, n, L, half, maxLookM);
    const edgeClearR = minClearanceAtFlat(maxPassLane, carIdx, carProg, blockerLane, n, L, half, maxLookM);
    if (edgeClearL > bestClear + 0.15 && edgeClearL >= edgeClearR) {
      bestLane = -maxPassLane;
      chosenSide = -1;
    } else if (edgeClearR > bestClear + 0.15) {
      bestLane = maxPassLane;
      chosenSide = 1;
    }
  }

  pickedSide = chosenSide;
  pickedLane = bestLane;
}

function stepLateralSubstep(
  cars: CarState[],
  track: SimTrack2D,
  dt: number,
  elapsedTime: number,
  profile: SpeedProfile
): void {
  const n = cars.length;
  if (n === 0 || dt <= 0) return;
  const L = track.worldLenM;
  const half = L / 2;
  const samples = track.samples;
  const sampleCount = samples.length;
  const maxPassLane = track.maxPassLane;
  const scaleRatio = track.scaleRatio;
  const speedFallbackFactor = scaleRatio * 0.76;

  ensureScratch(n);
  const byId = scratchById;
  byId.clear();

  const desiredLanes = scratchDesired;
  const urgencies = scratchUrg;
  const ignoreFlags = scratchIgnore;
  const pinnedFlags = scratchPinned;
  const activeFlags = scratchActive;
  const prevLanes = scratchPrev;
  const progs = scratchProg;
  const lanes = scratchLane;
  const speeds = scratchSpeed;
  const bases = scratchBase;

  for (let i = 0; i < n; i++) {
    const car = cars[i];
    byId.set(car.driverId, i);
    let lane = car.simLane;
    if (lane === undefined || !Number.isFinite(lane)) {
      lane = initialGridLane2D(track, car.gridPosition);
      car.simLane = lane;
      car.simDev = 0;
      car.simLatVel = 0;
    }
    if (car.simLatVel === undefined || !Number.isFinite(car.simLatVel)) {
      car.simLatVel = 0;
    }
    prevLanes[i] = lane;
    lanes[i] = lane;
    bases[i] = lane;
    progs[i] = car.lapProgress;
    speeds[i] = car.longSpeed ?? (car.speedKmh / 3.6) * speedFallbackFactor;
    ignoreFlags[i] = 0;
    pinnedFlags[i] = 0;
    urgencies[i] = 1;

    if (car.inPitLane || car.dnf || car.finished) {
      activeFlags[i] = 0;
    } else if (
      car.incident &&
      (car.incident.kind === 'SPIN' || car.incident.kind === 'CRASH') &&
      Math.abs(lane) > maxPassLane + 1.5
    ) {
      activeFlags[i] = 0;
    } else {
      activeFlags[i] = 1;
    }
  }

  // Overtaking moves: lanes for the attacker and, when it matters, for the car being attacked.
  const duelLane = scratchDuel;
  const mates = scratchMate;
  duelLane.fill(NaN, 0, n);
  mates.fill(-1, 0, n);
  for (let i = 0; i < n; i++) {
    const duel = cars[i].duel;
    if (!duel || !activeFlags[i]) continue;
    const j = byId.get(duel.targetId);
    if (j === undefined || !activeFlags[j]) continue;
    const zone = profile.zones[duel.zone];
    const geo = zone ? duelGeometry(zone, progs[i], L) : null;
    const line = sampleSimTrack2D(track, progs[i]).racingLineLane;
    const gapM = (cars[j].totalProgress - cars[i].totalProgress) * L;
    const want = duelLanes(duel, zone, geo, gapM, line, lanes[j], track, lanes[i]);
    duelLane[i] = want.attacker;
    if (want.defender !== null) duelLane[j] = want.defender;
    mates[i] = j;
    mates[j] = i;
  }

  for (let i = 0; i < n; i++) {
    const car = cars[i];

    if (car.dnf || car.finished) {
      ignoreFlags[i] = 1;
      desiredLanes[i] = prevLanes[i];
      bases[i] = prevLanes[i];
      continue;
    }

    if (car.inPitLane) {
      ignoreFlags[i] = 1;
      const rem = Math.max(0, car.pitTimer ?? 0);
      const init = Math.max(rem, pitInitialTimers.get(car) ?? Math.max(20, rem), 1);
      pitInitialTimers.set(car, init);
      const u = clamp(1 - rem / init, 0, 1);
      if (u < 0.22) {
        const t = u / 0.22;
        const ease = t * t * (3 - 2 * t);
        desiredLanes[i] = track.pitEntryApron + (track.pitLane - track.pitEntryApron) * ease;
      } else if (u > 0.76) {
        const t = (u - 0.76) / 0.24;
        const ease = t * t * (3 - 2 * t);
        desiredLanes[i] = track.pitLane + (track.pitEntryApron - track.pitLane) * ease;
      } else {
        desiredLanes[i] = track.pitLane;
      }
      bases[i] = prevLanes[i];
      car.simDev = undefined;
      car.simSide = undefined;
      continue;
    }
    if (pitInitialTimers.has(car)) pitInitialTimers.delete(car);

    // Keep spinning/crashed on-track cars pinned so healthy cars steer around them without pushing them.
    if (car.incident && (car.incident.kind === 'SPIN' || car.incident.kind === 'CRASH')) {
      ignoreFlags[i] = 1;
      pinnedFlags[i] = Math.abs(prevLanes[i]) <= maxPassLane + 1.5 ? 1 : 0;
      desiredLanes[i] = prevLanes[i];
      bases[i] = prevLanes[i];
      continue;
    }

    const prog = progs[i];
    let signedCurv = 0;
    let racingLineLane = 0;
    let upcomingInsideSide: -1 | 0 | 1 = 0;
    let cornerStrength = 0;
    if (sampleCount > 0) {
      const norm = ((prog % 1) + 1) % 1;
      const exact = norm * sampleCount;
      const floorExact = Math.floor(exact);
      const i0 = floorExact % sampleCount;
      const i1 = (i0 + 1) % sampleCount;
      const t = exact - floorExact;
      const a = samples[i0];
      const b = samples[i1];
      signedCurv = a.signedCurvature + (b.signedCurvature - a.signedCurvature) * t;
      racingLineLane = a.racingLineLane + (b.racingLineLane - a.racingLineLane) * t;
      upcomingInsideSide = t < 0.5 ? a.upcomingInsideSide : b.upcomingInsideSide;
      cornerStrength = a.cornerStrength + (b.cornerStrength - a.cornerStrength) * t;
    }

    const gridSide = initialGridLane2D(track, car.gridPosition);
    const mergeEase = startMergeEase(track.startMerge, car.totalProgress * L);
    const baseLine = gridSide + (racingLineLane - gridSide) * mergeEase;
    bases[i] = baseLine;
    const cornerFade = Math.max(0.12, 1 - Math.abs(signedCurv * scaleRatio) * 32);
    const bias = cachedDriverBias(car.driverId, i, n) * cornerFade;
    const racingLine = clamp(
      racingLineLane + bias,
      -maxPassLane + 0.45,
      maxPassLane - 0.45
    );
    let want = gridSide + (racingLine - gridSide) * mergeEase;

    // Anticipate pit entry smoothly in the final sector (84% -> 94%).
    if (car.strategy?.pitRequested && !car.incident && prog >= 0.84) {
      const u = clamp((prog - 0.84) / 0.1, 0, 1);
      const pitEase = u * u * (3 - 2 * u);
      want += (track.pitEntryApron - want) * pitEase;
    }

    // 1) One-move inside defence against a close attacker.
    const mate = mates[i];
    if (mate < 0 && car.defendingAgainstId && !car.passTargetId && !car.incident) {
      const attIdx = byId.get(car.defendingAgainstId);
      if (attIdx !== undefined && activeFlags[attIdx] && !cars[attIdx].incident) {
        let dsBehind = (prog - progs[attIdx]) * L;
        if (dsBehind > half) dsBehind -= L;
        else if (dsBehind < -half) dsBehind += L;
        if (dsBehind > 1.8 && dsBehind < 25) {
          const side: -1 | 1 =
            upcomingInsideSide !== 0
              ? upcomingInsideSide
              : want >= 0
                ? -1
                : 1;
          const proximity = clamp((24 - dsBehind) / 12, 0, 1);
          const defendEnv = proximity * proximity * (3 - 2 * proximity);
          const maxDefendLane = Math.min(maxPassLane - 0.55, track.isStreet ? 1.85 : 2.35);
          const coverScale = 0.45 + 0.55 * cornerStrength;
          const defendLane = side * maxDefendLane * coverScale;
          want += (defendLane - want) * defendEnv * 0.78;
        }
      }
    }

    // 2) Anticipatory F1 overtaking choreography.
    let committingPass = false;
    if (mate >= 0) {
      if (!Number.isNaN(duelLane[i])) want = duelLane[i];
      // Side by side: always leave the other car its width of track. Nose to tail the lines
      // may cross: that is how a car falls in behind, or cuts back under one that ran wide.
      const aheadM = (cars[mate].totalProgress - car.totalProgress) * L;
      if (Math.abs(aheadM) < DUEL_CROSS_M) {
        const other = lanes[mate];
        const away = prevLanes[i] >= other ? 1 : -1;
        if ((want - other) * away < DUEL_ROOM_M) {
          want = clamp(other + away * DUEL_ROOM_M, 0.3 - maxPassLane, maxPassLane - 0.3);
        }
      }
      // The car that attacks throws the wheel; the one that covers moves over more calmly.
      urgencies[i] = cars[i].duel ? 1.6 : 1.4;
      committingPass = true;
      car.simSide = undefined;
    } else if (car.passTargetId && !car.incident) {
      const targetIdx = byId.get(car.passTargetId);
      if (targetIdx !== undefined && !cars[targetIdx].inPitLane && !cars[targetIdx].dnf) {
        let dsAhead = (progs[targetIdx] - prog) * L;
        if (dsAhead > half) dsAhead -= L;
        else if (dsAhead < -half) dsAhead += L;
        if (dsAhead > -18 && dsAhead < 30) {
          committingPass = true;
          const style: PassStyle = car.passStyle ?? 'STRAIGHT_TOW';
          const pullStart =
            style === 'DIVEBOMB' ? 24.0 : style === 'OUTSIDE' ? 30.0 : style === 'SWITCHBACK' ? 27.5 : 28.0;
          const pullEnd =
            style === 'DIVEBOMB' ? 8.5 : style === 'OUTSIDE' ? 11.5 : style === 'SWITCHBACK' ? 10.0 : 10.5;
          const rejoinStart =
            style === 'DIVEBOMB'
              ? -(SIM_CAR_LENGTH_M + 1.8)
              : style === 'OUTSIDE'
                ? -(SIM_CAR_LENGTH_M + 2.8)
                : -(SIM_CAR_LENGTH_M + 2.2);
          const rejoinEnd =
            style === 'DIVEBOMB' ? -15.5 : style === 'OUTSIDE' ? -18.5 : -17.0;
          const clearance =
            style === 'DIVEBOMB'
              ? SIM_CAR_WIDTH_M + 0.92
              : style === 'OUTSIDE'
                ? SIM_CAR_WIDTH_M + 1.15
                : SIM_CAR_WIDTH_M + 1.02;

          let passEnv = 0;
          if (dsAhead > pullEnd) {
            const u = clamp((pullStart - dsAhead) / Math.max(1, pullStart - pullEnd), 0, 1);
            passEnv = u * u * (3 - 2 * u);
          } else if (dsAhead >= rejoinStart) {
            passEnv = 1.0;
          } else {
            const u = clamp((Math.abs(rejoinEnd) + dsAhead) / Math.max(1, Math.abs(rejoinEnd - rejoinStart)), 0, 1);
            passEnv = u * u * (3 - 2 * u);
          }

          const targetLane = lanes[targetIdx];
          let chosenSide: -1 | 1 = car.simSide ?? (targetLane > 0.35 ? -1 : 1);
          if (!car.simSide && upcomingInsideSide !== 0) {
            const inside = upcomingInsideSide;
            const outside: -1 | 1 = inside === 1 ? -1 : 1;
            const pref = style === 'OUTSIDE' || style === 'SWITCHBACK' ? outside : inside;
            if (Math.abs(targetLane + pref * clearance) <= maxPassLane + 0.25) {
              chosenSide = pref;
            }
          }
          // Once alongside, never flip across the rival's nose.
          if (dsAhead <= SIM_CAR_LENGTH_M + 1.2 && Math.abs(prevLanes[i] - targetLane) > 0.35) {
            chosenSide = Math.sign(prevLanes[i] - targetLane) as -1 | 1;
          }

          let passLane = clamp(targetLane + chosenSide * clearance, -maxPassLane, maxPassLane);
          if (dsAhead > SIM_CAR_LENGTH_M + 0.8 && Math.abs(passLane - targetLane) < SIM_CAR_WIDTH_M + 0.6) {
            const altSide: -1 | 1 = chosenSide === 1 ? -1 : 1;
            const altLane = clamp(targetLane + altSide * clearance, -maxPassLane, maxPassLane);
            if (Math.abs(altLane - targetLane) > Math.abs(passLane - targetLane) + 0.2) {
              chosenSide = altSide;
              passLane = altLane;
            }
          }
          want += (passLane - want) * passEnv;
          car.simSide = chosenSide;
          if (dsAhead < 18 && dsAhead > -SIM_CAR_LENGTH_M) urgencies[i] = 1.35;
        }
      }
    } else if (car.peekTargetId && !car.incident) {
      // 3) Blocked slipstream peek/feint.
      const targetIdx = byId.get(car.peekTargetId);
      if (targetIdx !== undefined && !cars[targetIdx].inPitLane && !cars[targetIdx].dnf) {
        let dsAhead = (progs[targetIdx] - prog) * L;
        if (dsAhead > half) dsAhead -= L;
        else if (dsAhead < -half) dsAhead += L;
        if (dsAhead >= 5.5 && dsAhead <= 22) {
          const defLane = lanes[targetIdx];
          const side: -1 | 1 = car.simSide ?? (defLane > 0.25 ? -1 : 1);
          want = clamp(defLane + side * (SIM_CAR_WIDTH_M * 0.85), -maxPassLane, maxPassLane);
          car.simSide = side;
        }
      }
    }

    // 4) Closing-speed-aware & multi-car avoidance (slop-newyork TTC lookahead):
    // Leader keeps its line; approaching car smoothly takes the open side around blockers.
    const mySpeedMps = speeds[i];
    let avoided = false;
    let closestBlockerDs = Infinity;
    let blockerLane = 0;
    let bestSepEnv = 0;
    const sepTarget = SIM_CAR_WIDTH_M + 0.92;
    const baseOverlap = SIM_CAR_LENGTH_M * 1.85;

    for (let k = 0; k < n; k++) {
      if (k === i || k === mate || !activeFlags[k]) continue;
      let ds = (progs[k] - prog) * L;
      if (ds > half) ds -= L;
      else if (ds < -half) ds += L;
      if (ds < -1.2 || ds >= closestBlockerDs) continue;
      const closingMps = mySpeedMps - speeds[k];
      // Braking late into a corner is a closing speed that is about to vanish: a car in a move
      // does not swerve off its line for someone it will never reach.
      const extraLook = closingMps > 0 ? Math.min(cars[i].duel ? 3 : 18, closingMps * 1.25) : 0;
      const pairOverlap = baseOverlap + extraLook * 0.45;
      const pairRamp = 4.2 + extraLook * 0.55;
      if (ds >= pairOverlap + pairRamp) continue;

      const oLane = lanes[k];
      const u = ds <= pairOverlap ? 1 : clamp(1 - (ds - pairOverlap) / pairRamp, 0, 1);
      const env = u * u * (3 - 2 * u);
      const reqSep = sepTarget * env;
      if (Math.abs(want - oLane) >= reqSep) continue;
      closestBlockerDs = ds;
      blockerLane = oLane;
      bestSepEnv = env;
      avoided = true;
    }

    if (avoided) {
      chooseOpenSideFlat(
        i,
        prevLanes[i],
        prog,
        blockerLane,
        car.simSide,
        n,
        maxPassLane,
        L,
        half,
        10.5
      );
      want += (pickedLane - want) * Math.max(0.65, bestSepEnv);
      car.simSide = pickedSide;
      if (closestBlockerDs < SIM_CAR_LENGTH_M + 4.5) {
        urgencies[i] = Math.max(urgencies[i], 1.45);
      }
    } else if (!committingPass && !car.peekTargetId) {
      car.simSide = undefined;
    }

    // 5) Nobody turns across a car that is alongside: each keeps to its own side of the other.
    let leftWall = -Infinity;
    let rightWall = Infinity;
    for (let k = 0; k < n; k++) {
      if (k === i || k === mate || !activeFlags[k]) continue;
      let ds = (progs[k] - prog) * L;
      if (ds > half) ds -= L;
      else if (ds < -half) ds += L;
      const reach = Math.abs(ds);
      if (reach >= ALONGSIDE_M) continue;
      const room = (SIM_CAR_WIDTH_M + 0.34) * clamp((ALONGSIDE_M - reach) / 0.8, 0, 1);
      if (room <= 0) continue;
      const other = lanes[k];
      const onRight = prevLanes[i] === other ? i > k : prevLanes[i] > other;
      if (onRight) leftWall = Math.max(leftWall, other + room);
      else rightWall = Math.min(rightWall, other - room);
    }
    if (leftWall > rightWall) want = (leftWall + rightWall) / 2;
    else want = clamp(want, leftWall, rightWall);

    desiredLanes[i] = clamp(want, -maxPassLane - 0.2, maxPassLane + 0.2);
  }

  // Unconditionally stable analytic critically-damped 2nd-order steering spring on deviation
  // relative to the zero-lag optimal racing line (`bases[i]`), so cars hit every apex dead-on
  // while overtakes, defences, merges, and traffic avoidance stay smooth S-curves.
  const nextLanes = scratchNext;
  const maxTrackBound = maxPassLane + 0.35;
  for (let i = 0; i < n; i++) {
    const car = cars[i];
    if (ignoreFlags[i]) {
      if (car.inPitLane) {
        const diff = desiredLanes[i] - prevLanes[i];
        if (Math.abs(diff) > 2.2) {
          car.simLane = desiredLanes[i];
        } else {
          car.simLane = prevLanes[i] + diff * (1 - Math.exp(-dt * 5.5));
        }
        car.simDev = undefined;
        car.simLatVel = 0;
      } else {
        car.simDev = car.simDev ?? 0;
      }
      nextLanes[i] = car.simLane!;
      lastWrittenLane.set(car, car.simLane!);
      continue;
    }

    const line = bases[i];
    // A car in a move steers to a lane of the track. Measured as an offset from the racing
    // line it would be swept along with that line at every turn-in, where the line crosses the
    // road faster than a car can correct, and the move would never be the one that was planned.
    const ownLane = mates[i] >= 0 && !Number.isNaN(duelLane[i]);
    const baseLine = ownLane ? 0 : line;
    const prevWritten = lastWrittenLane.get(car);
    const curDev = ownLane
      ? prevLanes[i]
      : car.simDev !== undefined &&
          Number.isFinite(car.simDev) &&
          prevWritten !== undefined &&
          Math.abs(prevWritten - prevLanes[i]) <= 1e-4
        ? car.simDev
        : prevLanes[i] - baseLine;

    const desiredDev = desiredLanes[i] - baseLine;
    const urg = urgencies[i];
    const omega = 1.9 * urg;
    const fwdMps = Math.max(0.1, speeds[i]);
    const maxLatVel = Math.min(3.0 * urg, Math.max(0.16, fwdMps * (0.24 + 0.08 * (urg - 1))));
    const err = curDev - desiredDev;
    let v0 = car.simLatVel!;
    // Changing what the speed is measured against must not change the speed itself.
    const switched = ownLane !== Boolean(car.simOwnLane) && car.simLineBase !== undefined && dt > 0;
    if (switched) {
      const lineVel = clamp((line - car.simLineBase!) / dt, -8, 8);
      v0 += ownLane ? lineVel : -lineVel;
    }
    const e = Math.exp(-omega * dt);
    const nextErr = (err + (v0 + omega * err) * dt) * e;
    let vel = (v0 - omega * (v0 + omega * err) * dt) * e;
    // A car that was carried across the road by its racing line keeps that speed when it starts
    // steering to a lane of its own (and the other way round): it is braked, never cut.
    const latCap = ownLane || switched ? Math.max(maxLatVel, Math.abs(v0)) : maxLatVel;
    vel = clamp(vel, -latCap, latCap);
    const maxStep = latCap * dt;
    const rawDelta = desiredDev + nextErr - curDev;
    let nextDev = curDev + clamp(rawDelta, -maxStep, maxStep);
    if (Math.abs(desiredDev - nextDev) < 0.002 && Math.abs(vel) < 0.02) {
      nextDev = desiredDev;
      vel = 0;
    }
    const lane = clamp(baseLine + nextDev, -maxTrackBound, maxTrackBound);
    car.simLane = lane;
    car.simDev = lane - line;
    car.simLatVel = vel;
    car.simOwnLane = ownLane || undefined;
    car.simLineBase = line;
    nextLanes[i] = lane;
    lastWrittenLane.set(car, lane);
  }

  // Gentle asymmetric, rate-limited 2D hull separation guardrail (leader holds line, trailing yields).
  const bound = maxPassLane + 0.45;
  const maxShift = 0.06 * (dt * 60);
  const cumShift = scratchCum;
  cumShift.fill(0, 0, n);
  const guardDsMax = SIM_CAR_LENGTH_M + 0.6;
  const guardDsInner = SIM_CAR_LENGTH_M + 0.2;
  const guardReqBase = SIM_CAR_WIDTH_M + 0.24;

  for (let pass = 0; pass < 3; pass++) {
    let moved = false;
    for (let a = 0; a < n; a++) {
      if (!activeFlags[a] || (ignoreFlags[a] && !pinnedFlags[a])) continue;
      const aProg = progs[a];
      const aPin = pinnedFlags[a] === 1;
      for (let b = a + 1; b < n; b++) {
        if (!activeFlags[b] || (ignoreFlags[b] && !pinnedFlags[b])) continue;
        const bPin = pinnedFlags[b] === 1;
        if (aPin && bPin) continue;

        let dsSigned = (aProg - progs[b]) * L;
        if (dsSigned > half) dsSigned -= L;
        else if (dsSigned < -half) dsSigned += L;
        const absDs = dsSigned < 0 ? -dsSigned : dsSigned;
        if (absDs >= guardDsMax) continue;

        const u = absDs <= guardDsInner ? 1 : 1 - (absDs - guardDsInner) / 0.4;
        const reqLat = guardReqBase * (u * u * (3 - 2 * u));
        const gap = nextLanes[b] - nextLanes[a];
        const absGap = gap < 0 ? -gap : gap;
        if (absGap >= reqLat) continue;

        const need = reqLat - absGap;
        const side = absGap > 0.04 ? (gap > 0 ? 1 : -1) : cars[b].simSide ?? (b % 2 === 0 ? 1 : -1);
        let shareA: number;
        let shareB: number;
        if (aPin) {
          shareA = 0;
          shareB = 1;
        } else if (bPin) {
          shareA = 1;
          shareB = 0;
        } else {
          const tLead = clamp(dsSigned / 0.45, -1, 1);
          shareA = 0.5 - 0.5 * tLead;
          shareB = 1 - shareA;
        }

        let appA = 0;
        if (shareA > 0) {
          const wantA = -side * need * shareA;
          const remA = Math.max(0, maxShift - Math.abs(cumShift[a]));
          if (remA > 1e-6 && Math.abs(wantA) > 1e-6) {
            const boundedA = (wantA > 0 ? 1 : -1) * Math.min(Math.abs(wantA), remA);
            appA = clamp(nextLanes[a] + boundedA, -bound, bound) - nextLanes[a];
          }
        }
        let appB = 0;
        if (shareB > 0) {
          const wantB = side * need * shareB;
          const remB = Math.max(0, maxShift - Math.abs(cumShift[b]));
          if (remB > 1e-6 && Math.abs(wantB) > 1e-6) {
            const boundedB = (wantB > 0 ? 1 : -1) * Math.min(Math.abs(wantB), remB);
            appB = clamp(nextLanes[b] + boundedB, -bound, bound) - nextLanes[b];
          }
        }

        const leftover = need - (appB - appA) * side;
        if (leftover > 1e-4) {
          const aHitWall = Math.abs(nextLanes[a] + appA) >= bound - 0.02;
          const bHitWall = Math.abs(nextLanes[b] + appB) >= bound - 0.02;
          if (!bPin && aHitWall && Math.abs(appA) < Math.abs(need * shareA) - 1e-4) {
            const wantB2 = side * leftover;
            const remB2 = Math.max(0, maxShift - Math.abs(cumShift[b]));
            if (remB2 > 1e-6 && Math.abs(wantB2) > 1e-6) {
              const boundedB2 = (wantB2 > 0 ? 1 : -1) * Math.min(Math.abs(wantB2), remB2);
              appB += clamp(nextLanes[b] + appB + boundedB2, -bound, bound) - (nextLanes[b] + appB);
            }
          } else if (!aPin && bHitWall && Math.abs(appB) < Math.abs(need * shareB) - 1e-4) {
            const wantA2 = -side * leftover;
            const remA2 = Math.max(0, maxShift - Math.abs(cumShift[a]));
            if (remA2 > 1e-6 && Math.abs(wantA2) > 1e-6) {
              const boundedA2 = (wantA2 > 0 ? 1 : -1) * Math.min(Math.abs(wantA2), remA2);
              appA += clamp(nextLanes[a] + appA + boundedA2, -bound, bound) - (nextLanes[a] + appA);
            }
          }
        }
        if (Math.abs(appA) > 1e-6 || Math.abs(appB) > 1e-6) {
          nextLanes[a] += appA;
          nextLanes[b] += appB;
          cumShift[a] += appA;
          cumShift[b] += appB;
          moved = true;
        }
      }
    }
    if (!moved) break;
  }

  for (let i = 0; i < n; i++) {
    if (ignoreFlags[i] || Math.abs(cumShift[i]) <= 1e-5) continue;
    cars[i].simLane = nextLanes[i];
    cars[i].simDev = nextLanes[i] - bases[i];
    lastWrittenLane.set(cars[i], nextLanes[i]);
    const vPrev = cars[i].simLatVel ?? 0;
    const pushV = clamp(cumShift[i] / Math.max(0.008, dt), -3.5, 3.5);
    cars[i].simLatVel = vPrev * cumShift[i] < 0 ? pushV * 0.25 : vPrev * 0.65 + pushV * 0.35;
  }
  void elapsedTime;
}

/**
 * Advances unified 2D lateral physics for all cars in a single unconditionally stable analytic pass.
 */
export function stepLateralPhysics2D(
  cars: CarState[],
  circuit: CircuitDefinition,
  dtSec: number,
  elapsedTime: number
): void {
  if (dtSec <= 0) return;
  const track = getSimTrack2D(circuit);
  stepLateralSubstep(cars, track, dtSec, elapsedTime, getSpeedProfile(circuit));
}
