import { describe, expect, it } from 'vitest';
import { CIRCUITS } from '../../../domain/circuits/circuits';
import { createInitialRaceState, stepRaceSimulation } from '../../../domain/race/raceSimulator';
import { SeededRNG } from '../../../domain/rng';
import { TICK_MS, toRaceFrame } from '../../../sim/protocol';
import { FrameInterpolator } from '../../../sim/frameInterpolator';
import { getCircuitVisualTheme } from '../themes/circuitThemes';
import { lerpAngle, stepTrajectoryHeading, wrapAngleDelta } from '../geometry/carKinematics';
import { buildHighResTrackSamples, sampleHighResPose } from '../geometry/trackSamples';
import { createMotionTrail, pushTrail, trailReference, type MotionTrail } from '../geometry/motionTrail';
import { CAR_LENGTH_M, CAR_WIDTH_M, CarLayout, smoothTotalProgress } from '../geometry/carLayout';

interface Box {
  x: number;
  z: number;
  h: number;
}

/** Penetration depth of two oriented car footprints (separating-axis test). */
function overlapDepth(a: Box, b: Box): number {
  const hl = CAR_LENGTH_M / 2;
  const hw = CAR_WIDTH_M / 2;
  const axes = [a.h, a.h + Math.PI / 2, b.h, b.h + Math.PI / 2];
  let min = Infinity;
  for (const ang of axes) {
    const ax = Math.sin(ang);
    const az = Math.cos(ang);
    const proj = (c: Box) => {
      const f = Math.abs(Math.cos(c.h - ang)) * hl + Math.abs(Math.sin(c.h - ang)) * hw;
      const m = c.x * ax + c.z * az;
      return [m - f, m + f];
    };
    const [a0, a1] = proj(a);
    const [b0, b1] = proj(b);
    const o = Math.min(a1, b1) - Math.max(a0, b0);
    if (o <= 0) return 0;
    min = Math.min(min, o);
  }
  return min;
}

function measureContinuity(circuitId: string, seconds = 90, seed = 2026) {
  const circuit = CIRCUITS.find((c) => c.id === circuitId)!;
  const samples = buildHighResTrackSamples(circuit);
  const n = samples.length;
  const trackLength =
    samples[n - 1].arcDist + Math.hypot(samples[0].x - samples[n - 1].x, samples[0].z - samples[n - 1].z);
  const worldScaleRatio = trackLength / Math.max(100, circuit.lengthKm * 1000);
  const bias = new Map<string, number>();
  const state = createInitialRaceState({ circuitId, playerTeamId: 'redbull', seed, forceWeather: 'DRY' });
  state.status = 'RACING';
  state.cars.forEach((c, i) => bias.set(c.driverId, (((i * 37) % 11) / 10) * 0.5 - 0.25));

  const layout = new CarLayout({
    samples,
    trackLength,
    isStreet: Boolean(getCircuitVisualTheme(circuit.id).isStreetCircuit),
    circuitLengthKm: circuit.lengthKm,
    driverLineBias: bias,
  });

  const rng = new SeededRNG(seed ^ 0x9e3779b9);
  const interp = new FrameInterpolator();
  let frame = toRaceFrame(state);
  interp.push(frame, 0);

  const renderDtMs = 1000 / 60;
  const renderDtSec = renderDtMs / 1000;
  let nextTick = TICK_MS;
  const prevDrawn = new Map<string, number>();
  const prevDevMap = new Map<string, number>();
  const trailMap = new Map<string, MotionTrail>();
  const prevRelYawMap = new Map<string, number>();
  const prevWorldYawMap = new Map<string, number>();
  const isStreet = Boolean(getCircuitVisualTheme(circuit.id).isStreetCircuit);
  const gridLane = isStreet ? 1.5 : 1.75;
  const raw: number[] = [];

  let backwardsCount = 0;
  let surgeCount = 0;
  let maxHold = 0;
  let maxLatJumpM = 0;
  let maxUnheldCrabErrDeg = 0;
  const crabErrs: number[] = [];
  const unheldCrabErrs: number[] = [];
  let frames = 0;
  let overlapFrames = 0;
  let deepOverlapFrames = 0;

  for (let now = 0; now < seconds * 1000; now += renderDtMs) {
    while (now >= nextTick) {
      stepRaceSimulation(state, TICK_MS / 1000, rng);
      frame = toRaceFrame(state);
      interp.push(frame, nextTick);
      nextTick += TICK_MS;
    }
    interp.advance(now);

    const cars = frame.cars;
    raw.length = cars.length;
    const simLanes: Array<number | undefined> = new Array(cars.length);
    const simDevs: Array<number | undefined> = new Array(cars.length);
    for (let i = 0; i < cars.length; i++) {
      const id = cars[i].driverId;
      raw[i] = interp.lapProgressOf(id) ?? cars[i].lapProgress;
      simLanes[i] = interp.laneOf(id) ?? cars[i].simLane;
      simDevs[i] = interp.devOf(id) ?? cars[i].simDev;
    }

    const res = layout.step(cars, raw, renderDtSec, 1, undefined, simLanes, simDevs);
    const activeBoxes: (Box | null)[] = new Array(cars.length).fill(null);

    for (let i = 0; i < cars.length; i++) {
      const c = cars[i];
      const spinningOrCrashed =
        c.incident?.kind === 'SPIN' || c.incident?.kind === 'CRASH';
      if (c.dnf || c.inPitLane || spinningOrCrashed) {
        prevDrawn.delete(c.driverId);
        prevDevMap.delete(c.driverId);
        trailMap.delete(c.driverId);
        prevRelYawMap.delete(c.driverId);
        prevWorldYawMap.delete(c.driverId);
        continue;
      }

      let p = res.rawProgs[i] - res.holds[i] / trackLength;
      if (p < 0) p += 1;
      const s = p * trackLength;
      const prev = prevDrawn.get(c.driverId);
      prevDrawn.set(c.driverId, s);

      const pose = sampleHighResPose(samples, p);
      const lane = res.lanes[i];
      const gridSide = c.gridPosition % 2 === 1 ? -gridLane : gridLane;
      const merge = Math.min(1, Math.max(0, (smoothTotalProgress(c, raw[i]) * trackLength) / 140));
      const mergeEase = merge * merge * (3 - 2 * merge);
      const baseLine = gridSide + (pose.racingLineLane - gridSide) * mergeEase;
      const dev = lane - baseLine;
      const prevDev = prevDevMap.get(c.driverId);
      prevDevMap.set(c.driverId, dev);

      const cx = pose.x + pose.rx * lane;
      const cz = pose.z + pose.rz * lane;
      // Same as the renderer: direction of travel is read across one sim tick (motionTrail.ts).
      let trail = trailMap.get(c.driverId);
      if (!trail) {
        trail = createMotionTrail();
        trailMap.set(c.driverId, trail);
      }
      const trailRef = { x: 0, z: 0, poseHeading: 0, heading: 0 };
      const prevPos = trailReference(trail, renderDtSec, trailRef) ? trailRef : undefined;
      const dx = prevPos ? cx - prevPos.x : undefined;
      const dz = prevPos ? cz - prevPos.z : undefined;

      const arcScale = Math.max(0.45, Math.min(1.55, 1 - lane * pose.signedCurvature));
      const lineTangentYaw = -Math.atan2(pose.racingLineSlope * mergeEase, arcScale);
      const hStep = stepTrajectoryHeading({
        poseHeading: pose.heading,
        prevPoseHeading: prevPos?.poseHeading,
        signedCurvature: pose.signedCurvature,
        lineTangentYaw,
        devSteerYaw: res.steerYaws[i],
        dx,
        dz,
        prevRelYaw: prevRelYawMap.get(c.driverId),
        prevWorldYaw: prevWorldYawMap.get(c.driverId),
        speedKmh: c.speedKmh,
        dtSec: renderDtSec,
        simSpeed: 1,
        isSpinning: false,
        incidentYawOffset: 0,
        inPitLane: false,
        isDnf: false,
      });
      const midPoseHeading = prevPos
        ? lerpAngle(prevPos.poseHeading, pose.heading, 0.5)
        : pose.heading;
      const chordAlignedHeading = midPoseHeading + hStep.relYaw;
      prevRelYawMap.set(c.driverId, hStep.relYaw);
      prevWorldYawMap.set(c.driverId, hStep.carHeading);
      pushTrail(trail, cx, cz, pose.heading, hStep.carHeading);

      if (frame.elapsedTime < 6) continue;
      maxHold = Math.max(maxHold, res.holds[i]);
      if (prevDev !== undefined && !c.incident) {
        maxLatJumpM = Math.max(maxLatJumpM, Math.abs(dev - prevDev));
      }
      if (
        frame.elapsedTime >= 12 &&
        !c.incident &&
        dx !== undefined &&
        dz !== undefined
      ) {
        const moved = Math.hypot(dx, dz);
        if (moved > 0.15) {
          const actualHeading = Math.atan2(dx, dz);
          const errDeg = Math.abs(wrapAngleDelta(chordAlignedHeading - actualHeading)) * (180 / Math.PI);
          crabErrs.push(errDeg);
          if (res.holds[i] < 0.1 && moved > 0.25) {
            unheldCrabErrs.push(errDeg);
            if (errDeg > maxUnheldCrabErrDeg) {
              maxUnheldCrabErrDeg = errDeg;
            }
          }
        }
      }

      if (prev !== undefined) {
        let ds = s - prev;
        if (ds < -trackLength / 2) ds += trackLength;
        if (ds > trackLength / 2) ds -= trackLength;
        const expectedM = (c.speedKmh / 3.6) * worldScaleRatio * renderDtSec;
        if (ds < -0.05) backwardsCount++;
        if (ds > Math.max(1.2, expectedM * 2.2)) surgeCount++;
      }

      activeBoxes[i] = {
        x: cx,
        z: cz,
        h: pose.heading + res.steerYaws[i],
      };
    }

    if (frame.elapsedTime < 6) continue;
    frames++;
    let hasOverlap = false;
    let hasDeep = false;
    for (let i = 0; i < activeBoxes.length; i++) {
      const a = activeBoxes[i];
      if (!a) continue;
      for (let j = i + 1; j < activeBoxes.length; j++) {
        const b = activeBoxes[j];
        if (!b) continue;
        if (Math.abs(a.x - b.x) > 8 || Math.abs(a.z - b.z) > 8) continue;
        const d = overlapDepth(a, b);
        if (d > 0.05) {
          hasOverlap = true;
          if (d > 0.35) hasDeep = true;
        }
      }
    }
    if (hasOverlap) overlapFrames++;
    if (hasDeep) deepOverlapFrames++;
  }

  crabErrs.sort((a, b) => a - b);
  unheldCrabErrs.sort((a, b) => a - b);
  const p99CrabErrDeg = crabErrs[Math.floor(crabErrs.length * 0.99)] ?? 0;
  const p99UnheldCrabErrDeg = unheldCrabErrs[Math.floor(unheldCrabErrs.length * 0.99)] ?? 0;
  const p999UnheldCrabErrDeg = unheldCrabErrs[Math.floor(unheldCrabErrs.length * 0.999)] ?? 0;

  return {
    backwardsCount,
    surgeCount,
    maxHold,
    maxLatJumpM,
    p99CrabErrDeg,
    p99UnheldCrabErrDeg,
    p999UnheldCrabErrDeg,
    maxUnheldCrabErrDeg,
    overlapShare: overlapFrames / Math.max(1, frames),
    deepOverlapFrames,
  };
}

describe('60 FPS car motion continuity & anti-overlap', () => {
  for (const circuitId of ['mexico', 'monza', 'silverstone', 'monaco'] as const) {
    it(`${circuitId} has zero backwards jumps, zero teleport surges, smooth lateral motion, and clean wheel-to-wheel spacing`, () => {
      const r = measureContinuity(circuitId, 90, 2026);
      expect(r.backwardsCount).toBe(0);
      expect(r.surgeCount).toBe(0);
      expect(r.maxHold).toBeLessThan(18);
      expect(r.maxLatJumpM).toBeLessThan(0.14);
      expect(r.p99CrabErrDeg).toBeLessThan(2.5);
      expect(r.p99UnheldCrabErrDeg).toBeLessThan(1.5);
      // The nose deliberately ignores a one-tick sideways shove next to a rival (it would read
      // as a shake), so the alignment is checked on all but the rarest frames; the absolute
      // worst case only has to stay bounded.
      expect(r.p999UnheldCrabErrDeg).toBeLessThan(5.0);
      expect(r.maxUnheldCrabErrDeg).toBeLessThan(15.0);
      expect(r.overlapShare).toBeLessThan(0.02);
      expect(r.deepOverlapFrames).toBe(0);
    });
  }

  it('overtaking a slower car on a straight keeps the leader on its line with smooth lateral motion', () => {
    const circuit = CIRCUITS.find((c) => c.id === 'monza')!;
    const samples = buildHighResTrackSamples(circuit);
    const n = samples.length;
    const trackLength =
      samples[n - 1].arcDist + Math.hypot(samples[0].x - samples[n - 1].x, samples[0].z - samples[n - 1].z);
    const worldScaleRatio = trackLength / Math.max(100, circuit.lengthKm * 1000);
    const layout = new CarLayout({
      samples,
      trackLength,
      isStreet: false,
      circuitLengthKm: circuit.lengthKm,
      driverLineBias: new Map(),
    });

    // Pick a straight-line section on Monza starting at 0.015 (well past grid merge, before Turn 1).
    let leadProg = 0.015;
    let attProg = (leadProg - 14 / trackLength + 1) % 1;
    const leadSpeedKmh = 270;
    const attSpeedKmh = 325;
    const dt = 1 / 60;
    const leadStep = ((leadSpeedKmh / 3.6) * worldScaleRatio * dt) / trackLength;
    const attStep = ((attSpeedKmh / 3.6) * worldScaleRatio * dt) / trackLength;

    let maxLeadDevDrift = 0;
    let maxLeadJump = 0;
    let maxAttJump = 0;
    let maxOverlapDepth = 0;
    let prevLeadDev: number | null = null;
    let prevAttDev: number | null = null;

    for (let f = 0; f < 360; f++) {
      const cars = [
        {
          driverId: 'lead',
          lapProgress: leadProg,
          totalProgress: 2 + leadProg,
          gridPosition: 1,
          inPitLane: false,
          dnf: false,
          incident: undefined,
          passTargetId: undefined,
          speedKmh: leadSpeedKmh,
        },
        {
          driverId: 'att',
          lapProgress: attProg,
          totalProgress: 2 + attProg,
          gridPosition: 2,
          inPitLane: false,
          dnf: false,
          incident: undefined,
          passTargetId: 'lead',
          passStyle: 'STRAIGHT_TOW' as const,
          speedKmh: attSpeedKmh,
        },
      ];

      const res = layout.step(cars, [leadProg, attProg], dt, 1);
      const p0 = (res.rawProgs[0] - res.holds[0] / trackLength + 1) % 1;
      const p1 = (res.rawProgs[1] - res.holds[1] / trackLength + 1) % 1;
      const pose0 = sampleHighResPose(samples, p0);
      const pose1 = sampleHighResPose(samples, p1);
      const leadDev = res.lanes[0] - pose0.racingLineLane;
      const attDev = res.lanes[1] - pose1.racingLineLane;

      if (f >= 10) {
        maxLeadDevDrift = Math.max(maxLeadDevDrift, Math.abs(leadDev));
        if (prevLeadDev !== null) maxLeadJump = Math.max(maxLeadJump, Math.abs(leadDev - prevLeadDev));
        if (prevAttDev !== null) maxAttJump = Math.max(maxAttJump, Math.abs(attDev - prevAttDev));
      }
      prevLeadDev = leadDev;
      prevAttDev = attDev;

      const box0: Box = {
        x: pose0.x + pose0.rx * res.lanes[0],
        z: pose0.z + pose0.rz * res.lanes[0],
        h: pose0.heading + res.steerYaws[0],
      };
      const box1: Box = {
        x: pose1.x + pose1.rx * res.lanes[1],
        z: pose1.z + pose1.rz * res.lanes[1],
        h: pose1.heading + res.steerYaws[1],
      };
      maxOverlapDepth = Math.max(maxOverlapDepth, overlapDepth(box0, box1));

      let dsAhead = (leadProg - attProg) * trackLength;
      if (dsAhead > trackLength / 2) dsAhead -= trackLength;
      if (dsAhead < -trackLength / 2) dsAhead += trackLength;
      if (dsAhead < -10) break;

      leadProg = (leadProg + leadStep) % 1;
      attProg = (attProg + attStep) % 1;
    }

    expect(maxLeadDevDrift).toBeLessThan(0.25);
    expect(maxLeadJump).toBeLessThan(0.12);
    expect(maxAttJump).toBeLessThan(0.12);
    expect(maxOverlapDepth).toBeLessThan(0.25);
  });

  it('transitions smoothly between corners and straights with no single-tick speed spikes', () => {
    const state = createInitialRaceState({
      circuitId: 'monza',
      playerTeamId: 'redbull',
      seed: 2026,
      forceWeather: 'DRY',
    });
    state.status = 'RACING';
    const rng = new SeededRNG(2026);
    const prevSpeed = new Map<string, number>();
    let maxTickDeltaKmh = 0;

    for (let i = 0; i < 1800; i++) {
      stepRaceSimulation(state, 0.05, rng);
      if (state.elapsedTime < 10) continue;
      for (const car of state.cars) {
        if (car.dnf || car.inPitLane || car.incident) {
          prevSpeed.delete(car.driverId);
          continue;
        }
        const prev = prevSpeed.get(car.driverId);
        if (prev !== undefined) {
          maxTickDeltaKmh = Math.max(maxTickDeltaKmh, Math.abs(car.speedKmh - prev));
        }
        prevSpeed.set(car.driverId, car.speedKmh);
      }
    }

    expect(maxTickDeltaKmh).toBeLessThanOrEqual(22);
  });
});
