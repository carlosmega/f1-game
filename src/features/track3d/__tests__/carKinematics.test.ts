import { describe, expect, it } from 'vitest';
import {
  evaluateIncidentPose,
  stepLateralKinematics,
} from '../geometry/carKinematics';
import { solveTrafficLanes } from '../geometry/trafficLanes';
import type { CarIncident } from '../../../domain/types';

describe('2nd-order car steering kinematics & smooth traffic transitions', () => {
  it('converges smoothly to target lane with bounded steering angle and zero velocity snap', () => {
    let lane = 0;
    let vel = 0;
    let maxSteerDeg = 0;
    let maxSingleFrameStep = 0;

    for (let f = 0; f < 180; f++) {
      const prevLane = lane;
      const out = stepLateralKinematics({
        currentLane: lane,
        currentVel: vel,
        targetLane: 2.6,
        forwardSpeedMps: 45,
        dtSec: 1 / 60,
        simSpeed: 1,
      });
      lane = out.lane;
      vel = out.vel;
      maxSingleFrameStep = Math.max(maxSingleFrameStep, Math.abs(lane - prevLane));
      maxSteerDeg = Math.max(maxSteerDeg, Math.abs((out.steerYawOffset * 180) / Math.PI));
    }

    expect(lane).toBeCloseTo(2.6, 2);
    expect(maxSteerDeg).toBeLessThanOrEqual(10.1);
    expect(maxSingleFrameStep).toBeLessThan(0.12);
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
    expect(Math.abs(out.vel)).toBeLessThanOrEqual(0.25);
    expect(out.steerYawOffset).toBe(0);
  });

  it('ramps lateral separation smoothly across overlapM without a step discontinuity', () => {
    const P = { trackLength: 1700, overlapM: 8, rampM: 12, sepM: 2.4, maxLane: 4.1 };
    let prevB = 0;
    let maxJump = 0;

    // Car B approaches Car A from 22 m behind down to 0 m alongside
    for (let ds = 22; ds >= 0; ds -= 0.5) {
      const { lanes } = solveTrafficLanes(
        [
          { s: 500, lane: 0 },
          { s: 500 - ds, lane: 0, currentLane: prevB, preferredSide: 1 },
        ],
        P
      );
      if (ds < 22) {
        maxJump = Math.max(maxJump, Math.abs(lanes[1] - prevB));
      }
      prevB = lanes[1];
    }

    expect(prevB).toBeGreaterThanOrEqual(P.sepM - 1e-6);
    expect(maxJump).toBeLessThan(0.2); // smooth ramp, NOT a 2.4 m jump!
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
});
