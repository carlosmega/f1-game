import { describe, expect, it } from "vitest";
import { CIRCUITS } from "../../../domain/circuits/circuits";
import {
  createInitialRaceState,
  stepRaceSimulation,
} from "../../../domain/race/raceSimulator";
import { SeededRNG } from "../../../domain/rng";
import { FrameInterpolator } from "../../../sim/frameInterpolator";
import { TICK_MS, toRaceFrame } from "../../../sim/protocol";
import { stepTrajectoryHeading } from "../geometry/carKinematics";
import { CarLayout, smoothTotalProgress } from "../geometry/carLayout";
import {
  splitAckermann,
  steerAngleFromMotion,
  WHEELBASE_MODEL_M,
} from "../geometry/frontWheelSteer";
import {
  createMotionTrail,
  pushTrail,
  trailReference,
  type MotionTrail,
} from "../geometry/motionTrail";
import {
  buildHighResTrackSamples,
  sampleHighResPose,
} from "../geometry/trackSamples";
import { getCircuitVisualTheme } from "../themes/circuitThemes";

const DEG = 180 / Math.PI;
const NEAR_M = 9;

/**
 * Replays the first two minutes of a race through the same pipeline the renderer uses
 * (interpolator → layout → heading → steering) at 60 fps and counts, for cars running within
 * 9 m of a rival, how often the nose and the front wheels reverse direction between frames.
 */
function measureTremble(circuitId: string, seconds = 120, seed = 2026) {
  const circuit = CIRCUITS.find((c) => c.id === circuitId)!;
  const samples = buildHighResTrackSamples(circuit);
  const n = samples.length;
  const trackLength =
    samples[n - 1].arcDist +
    Math.hypot(
      samples[0].x - samples[n - 1].x,
      samples[0].z - samples[n - 1].z,
    );
  const isStreet = Boolean(getCircuitVisualTheme(circuit.id).isStreetCircuit);
  const state = createInitialRaceState({
    circuitId,
    playerTeamId: "redbull",
    seed,
    forceWeather: "DRY",
  });
  state.status = "RACING";
  const bias = new Map<string, number>();
  state.cars.forEach((c, i) =>
    bias.set(c.driverId, (((i * 37) % 11) / 10) * 0.5 - 0.25),
  );
  const layout = new CarLayout({
    samples,
    trackLength,
    isStreet,
    circuitLengthKm: circuit.lengthKm,
    driverLineBias: bias,
  });
  const rng = new SeededRNG(seed ^ 0x9e3779b9);
  const interp = new FrameInterpolator();
  let frame = toRaceFrame(state);
  interp.push(frame, 0);

  const dtMs = 1000 / 60;
  const dt = dtMs / 1000;
  let nextTick = TICK_MS;
  const trails = new Map<string, MotionTrail>();
  const relYaw = new Map<string, number>();
  const worldYaw = new Map<string, number>();
  const steer = new Map<string, number>();
  const hist = new Map<string, { yaw: number[]; wheel: number[] }>();
  const ref = { x: 0, z: 0, poseHeading: 0, heading: 0 };
  const raw: number[] = [];
  let nearFrames = 0;
  let yawFlips = 0;
  let yawJerks = 0;
  let wheelFlips = 0;
  let maxWheelDeg = 0;

  for (let now = 0; now < seconds * 1000; now += dtMs) {
    while (now >= nextTick) {
      stepRaceSimulation(state, TICK_MS / 1000, rng);
      frame = toRaceFrame(state);
      interp.push(frame, nextTick);
      nextTick += TICK_MS;
    }
    interp.advance(now);
    const cars = frame.cars;
    const simLanes: Array<number | undefined> = [];
    const simDevs: Array<number | undefined> = [];
    for (let i = 0; i < cars.length; i++) {
      const id = cars[i].driverId;
      raw[i] = interp.lapProgressOf(id) ?? cars[i].lapProgress;
      simLanes[i] = interp.laneOf(id) ?? cars[i].simLane;
      simDevs[i] = interp.devOf(id) ?? cars[i].simDev;
    }
    const res = layout.step(cars, raw, dt, 1, undefined, simLanes, simDevs);

    const pos: ({ x: number; z: number; yaw: number; wheel: number } | null)[] =
      [];
    for (let i = 0; i < cars.length; i++) {
      const c = cars[i];
      const id = c.driverId;
      if (c.dnf || c.inPitLane || c.incident) {
        pos[i] = null;
        hist.delete(id);
        trails.delete(id);
        relYaw.delete(id);
        worldYaw.delete(id);
        continue;
      }
      let p = res.rawProgs[i] - res.holds[i] / trackLength;
      if (p < 0) p += 1;
      const pose = sampleHighResPose(samples, p);
      const lane = res.lanes[i];
      const cx = pose.x + pose.rx * lane;
      const cz = pose.z + pose.rz * lane;
      let trail = trails.get(id);
      if (!trail) {
        trail = createMotionTrail();
        trails.set(id, trail);
      }
      const has = trailReference(trail, dt, ref);
      const merge = Math.min(
        1,
        Math.max(0, (smoothTotalProgress(c, raw[i]) * trackLength) / 140),
      );
      const mergeEase = merge * merge * (3 - 2 * merge);
      const arcScale = Math.max(
        0.45,
        Math.min(1.55, 1 - lane * pose.signedCurvature),
      );
      const h = stepTrajectoryHeading({
        poseHeading: pose.heading,
        prevPoseHeading: has ? ref.poseHeading : undefined,
        signedCurvature: pose.signedCurvature,
        lineTangentYaw: -Math.atan2(pose.racingLineSlope * mergeEase, arcScale),
        devSteerYaw: res.steerYaws[i],
        dx: has ? cx - ref.x : undefined,
        dz: has ? cz - ref.z : undefined,
        prevRelYaw: relYaw.get(id),
        prevWorldYaw: worldYaw.get(id),
        speedKmh: c.speedKmh,
        dtSec: dt,
        simSpeed: 1,
        isSpinning: false,
        incidentYawOffset: 0,
        inPitLane: false,
        isDnf: false,
      });
      relYaw.set(id, h.relYaw);
      worldYaw.set(id, h.carHeading);
      let angle = steer.get(id) ?? 0;
      if (has) {
        const dYaw = Math.atan2(
          Math.sin(h.carHeading - ref.heading),
          Math.cos(h.carHeading - ref.heading),
        );
        const target = steerAngleFromMotion(
          dYaw,
          Math.hypot(cx - ref.x, cz - ref.z),
          WHEELBASE_MODEL_M * 0.76,
        );
        if (target !== null)
          angle += (target - angle) * (1 - Math.exp(-dt * 6));
      }
      steer.set(id, angle);
      pushTrail(trail, cx, cz, pose.heading, h.carHeading);
      pos[i] = {
        x: cx,
        z: cz,
        yaw: h.relYaw * DEG,
        wheel: splitAckermann(angle).flAngle * DEG,
      };
    }

    if (frame.elapsedTime < 9) continue;
    for (let i = 0; i < cars.length; i++) {
      const me = pos[i];
      if (!me) continue;
      let hs = hist.get(cars[i].driverId);
      if (!hs) {
        hs = { yaw: [], wheel: [] };
        hist.set(cars[i].driverId, hs);
      }
      hs.yaw.push(me.yaw);
      hs.wheel.push(me.wheel);
      if (hs.yaw.length > 3) {
        hs.yaw.shift();
        hs.wheel.shift();
      }
      let nearest = Infinity;
      for (let j = 0; j < cars.length; j++) {
        const o = pos[j];
        if (j !== i && o)
          nearest = Math.min(nearest, Math.hypot(me.x - o.x, me.z - o.z));
      }
      if (nearest >= NEAR_M || hs.yaw.length < 3) continue;
      nearFrames++;
      maxWheelDeg = Math.max(maxWheelDeg, Math.abs(me.wheel));
      const a = hs.yaw[1] - hs.yaw[0];
      const b = hs.yaw[2] - hs.yaw[1];
      if (a * b < 0 && Math.abs(a) > 0.08 && Math.abs(b) > 0.08) yawFlips++;
      if (Math.abs(b - a) > 1.5) yawJerks++;
      const wa = hs.wheel[1] - hs.wheel[0];
      const wb = hs.wheel[2] - hs.wheel[1];
      if (wa * wb < 0 && Math.abs(wa) > 0.1 && Math.abs(wb) > 0.1) wheelFlips++;
    }
  }
  const minutes = nearFrames / 60 / 60;
  return {
    nearFrames,
    yawFlipsPerMin: yawFlips / minutes,
    yawJerksPerMin: yawJerks / minutes,
    wheelFlipsPerMin: wheelFlips / minutes,
    maxWheelDeg,
  };
}

describe("cars running next to a rival do not shake", () => {
  // Before the fix: 60–530 nose reversals and 30–90 hard jerks per car-minute.
  for (const id of ["mexico", "monza", "singapore"]) {
    it(`${id}: steady nose and steady front wheels in traffic`, () => {
      const r = measureTremble(id);
      expect(r.nearFrames).toBeGreaterThan(5000);
      expect(r.yawFlipsPerMin).toBeLessThan(20);
      expect(r.yawJerksPerMin).toBeLessThan(3);
      expect(r.wheelFlipsPerMin).toBeLessThan(12);
      expect(r.maxWheelDeg).toBeLessThanOrEqual(19);
    }, 60000);
  }
});
