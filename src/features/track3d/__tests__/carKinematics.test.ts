import { describe, expect, it } from 'vitest';
import {
  evaluateDnfRecovery,
  evaluateIncidentPose,
  stepLateralKinematics,
  stepTrajectoryHeading,
  wrapAngleDelta,
} from '../geometry/carKinematics';
import { solveTrafficLanes } from '../geometry/trafficLanes';
import type { CarIncident } from '../../../domain/types';

describe('2nd-order car steering kinematics & smooth traffic transitions', () => {
  it('converges smoothly to target lane with bounded steering angle and zero velocity snap', () => {
    let lane = 0;
    let vel = 0;
    let maxSteerDeg = 0;
    let maxSingleFrameStep = 0;

    for (let f = 0; f < 300; f++) {
      const prevLane = lane;
      const out = stepLateralKinematics({
        currentLane: lane,
        currentVel: vel,
        targetLane: 2.6,
        forwardSpeedMps: 45,
        dtSec: 1 / 60,
        simSpeed: 1,
        signedCurvature: 0.012,
      });
      lane = out.lane;
      vel = out.vel;
      maxSingleFrameStep = Math.max(maxSingleFrameStep, Math.abs(lane - prevLane));
      maxSteerDeg = Math.max(maxSteerDeg, Math.abs((out.steerYawOffset * 180) / Math.PI));
    }

    expect(lane).toBeCloseTo(2.6, 2);
    expect(maxSteerDeg).toBeLessThanOrEqual(8.5);
    expect(maxSingleFrameStep).toBeLessThan(0.08);
  });

  it('prevents slow or stationary cars from snapping sideways on grid launch', () => {
    const out = stepLateralKinematics({
      currentLane: -1.75,
      currentVel: 0,
      targetLane: 2.5,
      forwardSpeedMps: 0.4,
      dtSec: 1 / 60,
      simSpeed: 1,
    });
    expect(Math.abs(out.vel)).toBeLessThanOrEqual(0.2);
    expect(out.steerYawOffset).toBe(0);
  });

  it('keeps normal 13m slipstream trains cleanly in draft without artificial sideways dodging', () => {
    const P = { trackLength: 2400, overlapM: 6.3, rampM: 5.2, sepM: 2.35, maxLane: 4.1 };
    const { lanes, sides } = solveTrafficLanes(
      [
        { s: 600, lane: 0.5 },
        { s: 587, lane: 0.5 }, // 13 m behind (MIN_FOLLOW_M)
        { s: 574, lane: 0.5 }, // 26 m behind
      ],
      P
    );
    expect(lanes).toEqual([0.5, 0.5, 0.5]);
    expect(sides).toEqual([0, 0, 0]);
  });

  it('ramps lateral separation smoothly across overlapM without a step discontinuity', () => {
    const P = { trackLength: 1700, overlapM: 6.3, rampM: 5.2, sepM: 2.35, maxLane: 4.1 };
    let prevB = 0;
    let maxJump = 0;

    // Car B approaches Car A from 14 m behind down to 0 m alongside
    for (let ds = 14; ds >= 0; ds -= 0.5) {
      const { lanes } = solveTrafficLanes(
        [
          { s: 500, lane: 0 },
          { s: 500 - ds, lane: 0, currentLane: prevB, preferredSide: 1 },
        ],
        P
      );
      if (ds < 14) {
        maxJump = Math.max(maxJump, Math.abs(lanes[1] - prevB));
      }
      prevB = lanes[1];
    }

    expect(prevB).toBeGreaterThanOrEqual(P.sepM - 1e-6);
    expect(maxJump).toBeLessThan(0.4); // smooth ramp, NOT a 2.35 m jump!
  });

  it('animates CRASH smoothly to the runoff parkLane and SPIN out and back onto track', () => {
    const crash: CarIncident = {
      kind: 'CRASH',
      startedAt: 50,
      durationSec: 2.5,
      side: 1,
      parkLane: 6.9,
      spinRad: 2.4,
    };
    const midCrash = evaluateIncidentPose(51.25, crash, 0.5);
    const endCrash = evaluateIncidentPose(54, crash, 0.5);
    expect(midCrash.overrideLane).toBeGreaterThan(3.5);
    expect(endCrash.overrideLane).toBeCloseTo(6.9, 3);
    expect(endCrash.yawOffset).toBeCloseTo(2.4, 3);

    const spin: CarIncident = {
      kind: 'SPIN',
      startedAt: 100,
      durationSec: 5,
      side: -1,
      parkLane: -5.2,
      spinRad: -Math.PI * 1.5,
    };
    const peakSpin = evaluateIncidentPose(102.1, spin, 0);
    const doneSpin = evaluateIncidentPose(105.2, spin, 0);
    expect(peakSpin.overrideLane).toBeLessThan(-4.5);
    expect(Math.abs(peakSpin.yawOffset)).toBeGreaterThan(2.5);
    expect(doneSpin.overrideLane).toBeNull();
    expect(doneSpin.yawOffset).toBe(0);
  });

  it('clears retired (DNF) cars behind the barrier and removes them cleanly after marshal recovery', () => {
    const crash: CarIncident = {
      kind: 'CRASH',
      startedAt: 40,
      durationSec: 2.5,
      side: 1,
      parkLane: 6.8,
      spinRad: 2.0,
    };
    const active = evaluateDnfRecovery(45, crash, false);
    expect(active).toEqual({ removed: false, scale: 1, pullOutOffset: 0 });

    const duringCrash = evaluateDnfRecovery(48, crash, true);
    expect(duringCrash.removed).toBe(false);
    expect(duringCrash.scale).toBe(1);

    const clearing = evaluateDnfRecovery(54.2, crash, true);
    expect(clearing.removed).toBe(false);
    expect(clearing.scale).toBeGreaterThan(0);
    expect(clearing.scale).toBeLessThan(1);
    expect(clearing.pullOutOffset).toBeGreaterThan(0);

    const cleared = evaluateDnfRecovery(60, crash, true);
    expect(cleared.removed).toBe(true);
    expect(cleared.scale).toBe(0);
  });

  it('tracks tight circular hairpins with zero heading lag via stepTrajectoryHeading', () => {
    const runHairpin = (simSpeed: number) => {
      const radius = 25;
      const speed = 25 * simSpeed;
      const dt = 1 / 60;
      const k = 1 / radius;
      let theta = 0;
      let prevX = Math.cos(theta) * radius;
      let prevZ = Math.sin(theta) * radius;
      let prevPoseHeading = Math.atan2(-Math.sin(theta), Math.cos(theta));
      let prevRelYaw: number | undefined;
      let prevWorldYaw: number | undefined;
      let maxErrDeg = 0;

      for (let f = 1; f <= 60; f++) {
        theta += (speed / radius) * dt;
        const x = Math.cos(theta) * radius;
        const z = Math.sin(theta) * radius;
        const dx = x - prevX;
        const dz = z - prevZ;
        prevX = x;
        prevZ = z;
        const poseHeading = Math.atan2(-Math.sin(theta), Math.cos(theta));
        const out = stepTrajectoryHeading({
          poseHeading,
          prevPoseHeading,
          signedCurvature: k,
          lineTangentYaw: 0,
          devSteerYaw: 0,
          dx,
          dz,
          prevRelYaw,
          prevWorldYaw,
          speedKmh: 90,
          dtSec: dt,
          simSpeed,
          isSpinning: false,
          incidentYawOffset: 0,
          inPitLane: false,
          isDnf: false,
        });
        prevPoseHeading = poseHeading;
        prevRelYaw = out.relYaw;
        prevWorldYaw = out.carHeading;
        const errDeg = Math.abs(wrapAngleDelta(out.carHeading - poseHeading)) * (180 / Math.PI);
        if (errDeg > maxErrDeg) maxErrDeg = errDeg;
      }
      return maxErrDeg;
    };

    expect(runHairpin(1)).toBeLessThan(0.6);
    expect(runHairpin(4)).toBeLessThan(0.6);
  });

  it('preserves heading while paused and tracks incidentYawOffset smoothly during spins', () => {
    const paused = stepTrajectoryHeading({
      poseHeading: 1.2,
      signedCurvature: 0.02,
      lineTangentYaw: 0.08,
      devSteerYaw: 0.03,
      dx: 0,
      dz: 0,
      prevRelYaw: 0.04,
      prevWorldYaw: 1.24,
      speedKmh: 180,
      dtSec: 1 / 60,
      simSpeed: 0,
      isSpinning: false,
      incidentYawOffset: 0,
      inPitLane: false,
      isDnf: false,
    });
    expect(paused.carHeading).toBeCloseTo(1.24, 6);
    expect(paused.relYaw).toBeCloseTo(0.04, 6);

    const spin = stepTrajectoryHeading({
      poseHeading: 0.5,
      signedCurvature: 0,
      lineTangentYaw: 0,
      devSteerYaw: 0,
      dx: 0.2,
      dz: 0.2,
      prevRelYaw: 0,
      prevWorldYaw: 0.5,
      speedKmh: 120,
      dtSec: 1 / 60,
      simSpeed: 1,
      isSpinning: true,
      incidentYawOffset: 1.8,
      inPitLane: false,
      isDnf: false,
    });
    expect(spin.carHeading).toBeGreaterThan(0.5);
    expect(spin.carHeading).toBeLessThan(2.3);
  });
});
