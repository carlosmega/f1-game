import { Environment } from '@react-three/drei';
import { useFrame, useThree } from '@react-three/fiber';
import { chaseRigOffsets, createChaseRig, lateralG, stepChaseRig } from './chaseCameraRig';
import { Suspense, useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { watchedQualiCar } from '../../../shared/battle/qualiDirector';
import { getTheatreController } from '../../../shared/theatre/theatre';
import type { AppSettings, CircuitDefinition, SimSpeed } from '../../../domain/types';
import { battleFocus } from '../../../shared/battle/battleDirector';
import type { SimWorkerClient } from '../../../sim/simClient';
import { isSoftwareWebGL } from '../webgl';
import { SilentPropBoundary } from './boundaries';
import { smoothTotalProgress } from '../geometry/carLayout';
import { renderHeadingRad, renderHoldMetres, renderLaneMetres } from '../geometry/renderHold';
import { type HighResTrackSample, sampleHighResPose } from '../geometry/trackSamples';
import { buildTracksideCameras, selectTracksideCamera } from '../geometry/tracksideCameras';
import { getCircuitVisualTheme } from '../themes/circuitThemes';
import { framingFov, nextBattleShot, operatorSway, placeBattleCamera, type ShotState } from '../geometry/battleShots';
import { AtmosphericSkyFallback, GP_SUN_OFFSET } from './AtmosphericSkyFallback';
import { cameraCuts } from './cameraCuts';
import { carAudioFeed } from './carAudioFeed';
import { drawnCars } from './drawnCars';
import { tvLens } from './tvLens';
import {
  createHeli,
  createPan,
  heliFrame,
  heliShot,
  hotAir,
  lensBlur,
  settlePan,
  stepHeli,
  stepPan,
} from '../geometry/tvOperator';
import { CAR_SCALE, type QualityProfile } from '../constants';
import { startMergeEase, startMergeWindow } from '../../../domain/race/startMerge';
import { overcastAmount } from './overcast';
import { NightSky } from './NightSky';
import { OvercastSky } from './OvercastSky';
import { isNightRace } from '../themes/circuitThemes';

/**
 * Broadcast Camera, Photographic 360-degree HDRI / Procedural IBL Sky & Dynamic Tracking Sun Shadow Camera Rig.
 * Keeps a tight shadow frustum (±44–64 m depending on quality) centered on the focused car.
 */
/** Key-light strength; late-afternoon angle + calibrated fill gives crisp long shadows & metallic depth. */
const SUN_INTENSITY = 5.4;
/** Sky fill for the "real" style: low enough for the sun to model shapes and cast clear shadows. */
const SKY_FILL = 0.72;
/** The same for the procedural sky, whose environment is dimmer than the HDRI's. */
const SKY_FILL_PROCEDURAL = 1.05;
/** Floodlights: a cooler, steeper key than the sun and far less fill around it. */
const NIGHT_KEY_INTENSITY = 4.3;
const NIGHT_FILL = 0.85;
/** Where the floodlights stand relative to whatever the camera follows: high and to one side. */
const NIGHT_KEY_OFFSET = [34, 82, 26] as const;
/** The start on TV: a low long lens facing the grid, this far past the line (world units)... */
const GRID_CAMERA_M = 105;
const GRID_CAMERA_MIN_M = 70;
const GRID_CAMERA_HEIGHT = 4.4;
/** ...until the leader is this close to it; then the helicopter, behind and above the pack. */
const GRID_CAMERA_CUT_M = 48;
const PACK_SHOT = { radius: 50, height: 33, swing: 0 } as const;
/** The helicopter stays with the pack this far past the point where it has funnelled. */
const PACK_SHOT_PAST_M = 240;
/** Lens of the roof camera pod over the airbox, in each car model (car metres, nose at +z). */
const ROOF_CAMERA: Record<string, THREE.Vector3> = {
  mercedes: new THREE.Vector3(0, 1.13, -0.2).multiplyScalar(CAR_SCALE),
  ferrari: new THREE.Vector3(0, 1.17, -0.3).multiplyScalar(CAR_SCALE),
};
const ROOF_CAMERA_DEFAULT = new THREE.Vector3(0, 1.13, -0.03).multiplyScalar(CAR_SCALE);
/** Nearest thing each kind of shot shows: the driver's helmet is a hand away from the roof camera. */
const NEAR_ROOF = 0.2;
const NEAR_TV = 0.5;
/** Turns a camera (which looks down −z) to face the car's nose (+z), tipped slightly down. */
const ROOF_CAMERA_AIM = new THREE.Quaternion()
  .setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI)
  .multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -0.16));

export function BroadcastCameraAndAtmosphere({
  simClient,
  circuit,
  samples,
  selectedDriverId,
  cameraMode,
  simSpeed,
  profile,
  clean = false,
  withScenery = false,
}: {
  simClient: SimWorkerClient;
  circuit: CircuitDefinition;
  samples: HighResTrackSample[];
  selectedDriverId: string;
  cameraMode: AppSettings['cameraMode'];
  simSpeed: SimSpeed;
  profile: QualityProfile;
  /** Flat pastel "Limpio" style: gradient sky, bright soft fill, no HDRI. */
  clean?: boolean;
  /** The circuit stands among modelled buildings. */
  withScenery?: boolean;
}) {
  const { camera, scene, gl, invalidate } = useThree();
  const dirLightRef = useRef<THREE.DirectionalLight | null>(null);
  const sunTargetRef = useRef<THREE.Object3D | null>(null);
  const scLightRef = useRef<THREE.PointLight | null>(null);

  const selectedRef = useRef(selectedDriverId);
  selectedRef.current = selectedDriverId;
  const modeRef = useRef(cameraMode);
  modeRef.current = cameraMode;
  const speedRef = useRef<SimSpeed>(simSpeed);
  speedRef.current = simSpeed;

  const targetPos = useMemo(() => new THREE.Vector3(), []);
  // Reused every frame: allocating in the loop causes periodic GC frame spikes
  const fogTarget = useMemo(() => new THREE.Color(), []);
  const lookAtPos = useMemo(() => new THREE.Vector3(), []);
  const smoothLookAt = useMemo(() => new THREE.Vector3(0, 0, 0), []);
  // Follow-camera state, kept relative to the followed car (see the smoothing block in useFrame)
  const followOffset = useMemo(() => new THREE.Vector3(), []);
  const followLookOffset = useMemo(() => new THREE.Vector3(), []);
  const followBaseY = useRef(0);
  const followingMode = useRef<string | null>(null);
  const smoothChaseYaw = useRef<number | null>(null);
  const smoothCamRoll = useRef(0);
  /** Camera's own smoothed view of the car's speed (km/h) and acceleration (km/h per sim s). */
  const camSpeedRef = useRef<number | null>(null);
  const camAccelRef = useRef(0);
  /** Spring that swings the chase/onboard rig with the car's g-forces. */
  const rig = useMemo(() => createChaseRig(), []);
  const swayVec = useMemo(() => new THREE.Vector3(), []);
  const smoothCamLane = useRef<number | null>(null);
  const activeStationIdxRef = useRef<number | null>(null);
  const duelBlendRef = useRef(0);
  const duelMidOffset = useMemo(() => new THREE.Vector3(), []);
  /** Car the camera is on (the battle camera changes it by itself) and the battle shot on air. */
  const subjectRef = useRef<string | null>(null);
  const battleShotRef = useRef<ShotState | null>(null);
  const sway2D = useMemo(() => ({ x: 0, y: 0 }), []);
  const heliRef = useRef(createHeli());
  const startPhaseRef = useRef(0);
  const gridViewRef = useRef<{ raceId: string | null; clear: boolean; at: number }>({ raceId: null, clear: true, at: 0 });
  const sightRef = useRef({ ray: new THREE.Raycaster(), from: new THREE.Vector3(), dir: new THREE.Vector3() });
  const packDistsRef = useRef<number[]>([]);
  const panRef = useRef(createPan());
  const roofQuat = useMemo(() => new THREE.Quaternion(), []);
  const boltedQuat = useMemo(() => new THREE.Quaternion(), []);
  const wasInPitRef = useRef(false);
  const theatre = useMemo(() => getTheatreController(), []);
  const isStreet = useMemo(
    () => Boolean(getCircuitVisualTheme(circuit.id).isStreetCircuit),
    [circuit.id]
  );

  const tracksideStations = useMemo(
    () => buildTracksideCameras(samples, isStreet),
    [samples, isStreet]
  );

  const trackLength = useMemo(() => {
    const n = samples.length;
    if (n < 2) return 2200;
    return (
      samples[n - 1].arcDist +
      Math.hypot(samples[0].x - samples[n - 1].x, samples[0].z - samples[n - 1].z)
    );
  }, [samples]);
  const worldPerReal = trackLength / Math.max(1, circuit.lengthKm * 1000);
  const startMerge = useMemo(() => startMergeWindow(samples, trackLength), [samples, trackLength]);
  /** The grid camera needs a straight look at the cars: nearer where the road bends away. */
  const gridCameraM = useMemo(() => {
    const n = samples.length;
    if (n < 2) return GRID_CAMERA_M;
    let d = GRID_CAMERA_MIN_M;
    for (; d < GRID_CAMERA_M; d += 5) {
      const h = samples[Math.floor((d / trackLength) * n) % n].heading - samples[0].heading;
      if (Math.abs(Math.atan2(Math.sin(h), Math.cos(h))) > 0.1) break;
    }
    return d;
  }, [samples, trackLength]);

  const isSoftwareGpu = useMemo(() => isSoftwareWebGL(gl), [gl]);
  const shadowsEnabled = profile.shadows && !isSoftwareGpu;
  const shadowMapSize = profile.shadowMapSize;
  const shadowExtent = profile.shadowExtent;
  const night = isNightRace(circuit.id, clean);
  const useHdriSky = profile.hdriSky && !isSoftwareGpu && !night;
  const keyOffset = night ? NIGHT_KEY_OFFSET : GP_SUN_OFFSET;

  useEffect(() => {
    if (dirLightRef.current && sunTargetRef.current) {
      dirLightRef.current.target = sunTargetRef.current;
    }
  }, []);

  // Three.js does not rebuild the shadow map or its camera when these change at runtime.
  useEffect(() => {
    const light = dirLightRef.current;
    if (!light) return;
    light.shadow.map?.dispose();
    light.shadow.map = null;
    light.shadow.camera.updateProjectionMatrix();
    invalidate();
  }, [shadowMapSize, shadowExtent, invalidate]);

  useEffect(() => {
    theatre.playGridSweep();
    smoothChaseYaw.current = null;
    smoothCamLane.current = null;
    activeStationIdxRef.current = null;
  }, [circuit.id, theatre]);

  useEffect(() => {
    followingMode.current = null; // re-anchor (glide) when the followed car or mode changes
    smoothChaseYaw.current = null;
    smoothCamLane.current = null;
    activeStationIdxRef.current = null;
    invalidate();
  }, [cameraMode, selectedDriverId, invalidate]);

  useFrame(({ clock }, delta) => {
    const heli = heliRef.current;
    const packDists = packDistsRef.current;
    const { ray: sightRay, from: rayFrom, dir: rayDir } = sightRef.current;
    const pan = panRef.current;
    const state = simClient.latestFrame;
    if (!state || samples.length === 0) return;

    const followedId = state.quali
      ? watchedQualiCar(state, selectedRef.current)
      : selectedRef.current;
    // The battle camera follows the fight the TV director picked; with none on, it falls back
    // to the trackside cameras on the player's driver.
    const battle = modeRef.current === 'BATTLE' ? battleFocus.current : null;
    const battleAttacker = battle && state.cars.find((c) => c.driverId === battle.attackerId);
    const battleDefender = battle && state.cars.find((c) => c.driverId === battle.defenderId);
    const inBattle = Boolean(battle && battleAttacker && battleDefender);
    const mode =
      modeRef.current !== 'BATTLE' ? modeRef.current : inBattle ? 'BATTLE' : 'TV_TRACKSIDE';
    const selected =
      (inBattle && battleAttacker) ||
      (state.cars.find((c) => c.driverId === followedId) ?? state.cars[0]);
    const subject = `${selected.driverId}|${mode}`;
    const newShot = subjectRef.current !== subject;
    if (newShot) {
      subjectRef.current = subject;
      cameraCuts.current++;
      followingMode.current = null;
      smoothChaseYaw.current = null;
      smoothCamLane.current = null;
      activeStationIdxRef.current = null;
      camSpeedRef.current = null;
      battleShotRef.current = null;
      heli.ready = false;
      settlePan(pan, 0);
    }

    const clampedDt = Math.min(0.05, delta);
    const activeSpeed = speedRef.current;
    const speedBoost = Math.max(1, Math.min(4.2, activeSpeed * 0.9));
    // Same interpolated progress the car itself is drawn with, so camera and car never drift apart
    // …minus any render-only hold-back keeping it from being drawn inside the car ahead.
    const rawProg = simClient.renderLapProgress(selected.driverId) ?? selected.lapProgress;
    const held = (renderHoldMetres.get(selected.driverId) ?? 0) / Math.max(1, trackLength);
    const camProg = rawProg - held < 0 ? rawProg - held + 1 : rawProg - held;

    const pose = sampleHighResPose(samples, camProg);
    // Look-ahead sample ~40 m down the road so the camera anticipates sweeping curves like Slow Roads
    const aheadPose = sampleHighResPose(samples, (camProg + 40 / Math.max(400, trackLength)) % 1);

    // Track the selected car's lateral racing-line lane so T-Cam & Chase stay aligned through wide Outside-Inside-Outside corners
    const gridLane = isStreet ? 1.5 : 1.75;
    const pitEntryApron = isStreet ? 4.6 : 6.35;
    const pitLane = isStreet ? 5.18 : 7.85;
    const gridSide = selected.gridPosition % 2 === 1 ? -gridLane : gridLane;
    const mergeEase = startMergeEase(startMerge, smoothTotalProgress(selected, rawProg) * trackLength);
    const liveRenderedLane = renderLaneMetres.get(selected.driverId);
    let desiredCarLane =
      liveRenderedLane !== undefined
        ? liveRenderedLane
        : selected.inPitLane
          ? pitLane
          : gridSide + (pose.racingLineLane - gridSide) * mergeEase;
    if (
      liveRenderedLane === undefined &&
      !selected.inPitLane &&
      selected.strategy.pitRequested &&
      !selected.dnf &&
      camProg >= 0.84
    ) {
      const u = Math.max(0, Math.min(1, (camProg - 0.84) / 0.1));
      const pitEase = u * u * (3 - 2 * u);
      desiredCarLane += (pitEntryApron - desiredCarLane) * pitEase;
    }
    if (smoothCamLane.current === null) {
      smoothCamLane.current = desiredCarLane;
    } else {
      const laneK = 1 - Math.exp(-Math.min(delta, 0.1) * 14 * speedBoost);
      smoothCamLane.current += (desiredCarLane - smoothCamLane.current) * laneK;
    }

    const laneWeight = mode === 'ONBOARD' || mode === 'BATTLE' ? 1.0 : mode === 'CHASE' ? 0.95 : 0.45;
    const camLane = smoothCamLane.current * laneWeight;
    const sx = pose.x + pose.rx * camLane;
    const sy = pose.y - camLane * Math.sin(pose.bankAngle);
    const sz = pose.z + pose.rz * camLane;

    const aheadLane = selected.inPitLane ? pitLane : aheadPose.racingLineLane * laneWeight;
    const aheadX = aheadPose.x + aheadPose.rx * aheadLane;
    const aheadY = aheadPose.y - aheadLane * Math.sin(aheadPose.bankAngle);
    const aheadZ = aheadPose.z + aheadPose.rz * aheadLane;

    // Effective car heading along the optimal racing line
    const arcScale = Math.max(0.45, Math.min(1.55, 1 - camLane * pose.signedCurvature));
    const lineSlope = selected.inPitLane ? 0 : pose.racingLineSlope * mergeEase;
    const carLineHeading = pose.heading - Math.atan2(lineSlope, arcScale);
    const isOutOfControl =
      selected.incident?.kind === 'SPIN' || selected.incident?.kind === 'CRASH';
    const rawRenderHeading = renderHeadingRad.get(selected.driverId);
    const liveHeading =
      !isOutOfControl && rawRenderHeading !== undefined ? rawRenderHeading : carLineHeading;

    if (dirLightRef.current && sunTargetRef.current) {
      sunTargetRef.current.position.set(sx, sy, sz);
      sunTargetRef.current.updateMatrixWorld();
      dirLightRef.current.position.set(
        sx + keyOffset[0],
        sy + keyOffset[1],
        sz + keyOffset[2]
      );
    }

    if (selected.inPitLane && !wasInPitRef.current) {
      theatre.playPitStopSequence();
    }
    wasInPitRef.current = selected.inPitLane;

    const rigVal = theatre.broadcastRig.value;
    const pitVal = theatre.pitCam.value;
    const zoom = pitVal.zoomFactor;
    // Sense of speed (pmndrs racing-game, slop-newyork): the lens widens and the chase rig
    // trails further as speed builds, and closes in under braking, from a smoothed speed so
    // the 20 Hz sim never makes the framing twitch.
    const camDt = Math.min(delta, 0.1);
    const prevCamSpeed = camSpeedRef.current ?? selected.speedKmh;
    const camSpeed = prevCamSpeed + (selected.speedKmh - prevCamSpeed) * (1 - Math.exp(-camDt * 3));
    camSpeedRef.current = camSpeed;
    const rawCamAccel = camDt > 0 ? (camSpeed - prevCamSpeed) / camDt / Math.max(1, activeSpeed) : 0;
    camAccelRef.current += (rawCamAccel - camAccelRef.current) * (1 - Math.exp(-camDt * 4));
    const flowNorm = Math.max(0, Math.min(1, (camSpeed - 70) / 260));
    // 150 km/h per second is about 4 g: a full stamp on the brakes.
    const brakeNorm = Math.max(0, Math.min(1, -camAccelRef.current / 150));
    // g-forces for the rig spring (km/h per sim second → m/s² → g).
    if (activeSpeed > 0) {
      const latG = selected.inPitLane ? 0 : lateralG(camSpeed, pose.signedCurvature, worldPerReal);
      stepChaseRig(rig, latG, camAccelRef.current / 3.6 / 9.81, camDt);
    }

    // Trailing chase yaw: follows the car's live drawn heading crisply without corner lag
    if (smoothChaseYaw.current === null) {
      smoothChaseYaw.current = liveHeading;
    } else {
      let yawDelta = liveHeading - smoothChaseYaw.current;
      while (yawDelta > Math.PI) yawDelta -= Math.PI * 2;
      while (yawDelta < -Math.PI) yawDelta += Math.PI * 2;
      const yawFollow = 1 - Math.exp(-Math.min(delta, 0.1) * 12.5 * speedBoost);
      smoothChaseYaw.current += yawDelta * yawFollow;
    }
    const chaseYaw = smoothChaseYaw.current;

    let targetRoll = 0;
    let tracksideFov: number | null = null;
    let didTracksideCut = false;
    let didBattleCut = false;
    let battleFov = 40;
    let heliFov = 20;
    /** Height of the picture at the car and distance to it, for the shots on a long lens. */
    let framedM = 0;
    let focusM = 0;
    const audio = carAudioFeed.get(selected.driverId);
    const carVx = audio?.vx ?? 0;
    const carVz = audio?.vz ?? 0;
    // Slides the aim back along the car's travel by however late the operator's pan is.
    const trailAim = (fromX: number, fromZ: number, reach: number, frameM: number, cut: boolean) => {
      const dx = sx - fromX;
      const dz = sz - fromZ;
      const flat = Math.max(1, Math.hypot(dx, dz));
      const rate = (carVx * dz - carVz * dx) / flat / Math.max(1, reach);
      if (cut) settlePan(pan, rate);
      else if (activeSpeed > 0) stepPan(pan, rate, (frameM * 0.13) / Math.max(1, reach), camDt);
      const back = -pan.slip * reach;
      lookAtPos.x += (dz / flat) * back;
      lookAtPos.z -= (dx / flat) * back;
    };

    // Detect an active wheel-to-wheel duel around the focused car so TV cameras frame both cars
    let duelSepM = 0;
    let hasLiveDuel = false;
    if ((mode === 'TV_TRACKSIDE' || mode === 'TV_HELI') && !selected.inPitLane && !selected.dnf) {
      const explicitId =
        selected.passTargetId ?? selected.defendingAgainstId ?? selected.peekTargetId;
      let battleRival = explicitId
        ? state.cars.find((c) => c.driverId === explicitId && !c.inPitLane && !c.dnf)
        : state.cars.find(
            (c) =>
              c.passTargetId === selected.driverId && !c.inPitLane && !c.dnf
          );

      let bestDistM = 22;
      if (battleRival) {
        const rp = simClient.renderLapProgress(battleRival.driverId) ?? battleRival.lapProgress;
        let ds = Math.abs(rp - camProg) * trackLength;
        if (ds > trackLength / 2) ds = trackLength - ds;
        if (ds > 22) {
          battleRival = undefined;
        } else {
          bestDistM = ds;
        }
      }

      if (!battleRival) {
        bestDistM = 16;
        for (let i = 0; i < state.cars.length; i++) {
          const c = state.cars[i];
          if (c.driverId === selected.driverId || c.inPitLane || c.dnf || c.inGarage) continue;
          const rp = simClient.renderLapProgress(c.driverId) ?? c.lapProgress;
          let ds = Math.abs(rp - camProg) * trackLength;
          if (ds > trackLength / 2) ds = trackLength - ds;
          if (ds < bestDistM) {
            bestDistM = ds;
            battleRival = c;
          }
        }
      }

      if (battleRival) {
        const rawRp = simClient.renderLapProgress(battleRival.driverId) ?? battleRival.lapProgress;
        const rHeld = (renderHoldMetres.get(battleRival.driverId) ?? 0) / Math.max(1, trackLength);
        const rProg = rawRp - rHeld < 0 ? rawRp - rHeld + 1 : rawRp - rHeld;
        const rPose = sampleHighResPose(samples, rProg);
        const rLane = (renderLaneMetres.get(battleRival.driverId) ?? rPose.racingLineLane) * laneWeight;
        const rx = rPose.x + rPose.rx * rLane;
        const ry = rPose.y - rLane * Math.sin(rPose.bankAngle);
        const rz = rPose.z + rPose.rz * rLane;
        duelMidOffset.set((rx - sx) * 0.5, (ry - sy) * 0.5, (rz - sz) * 0.5);
        duelSepM = bestDistM;
        hasLiveDuel = true;
      }
    }

    const duelBlendTarget = hasLiveDuel ? 1 : 0;
    const duelK = 1 - Math.exp(-clampedDt * (hasLiveDuel ? 3.8 : 2.2));
    duelBlendRef.current += (duelBlendTarget - duelBlendRef.current) * duelK;
    const duelBlend = duelBlendRef.current;

    // The start is directed as on TV whichever TV camera is on: the grid head-on through a long
    // lens while the lights come on, then the helicopter behind the pack down to the first corner.
    let fixedShot: { fov: number; cut: boolean } | null = null;
    const lapPoint = (metres: number) =>
      sampleHighResPose(samples, (((metres / trackLength) % 1) + 1) % 1);
    let startPhase = 0;
    let leaderM = 0;
    let midM = 0;
    let leaderId = selected.driverId;
    const lightsOutAt = state.lightsOutAt;
    if (
      (mode === 'TV_HELI' || mode === 'TV_TRACKSIDE') &&
      lightsOutAt !== undefined &&
      state.status === 'RACING' &&
      state.elapsedTime < lightsOutAt + 45
    ) {
      packDists.length = 0;
      leaderM = -Infinity;
      for (const c of state.cars) {
        if (c.dnf || c.inGarage || c.inPitLane) continue;
        const d = smoothTotalProgress(c, simClient.renderLapProgress(c.driverId) ?? c.lapProgress) * trackLength;
        packDists.push(d);
        if (d > leaderM) {
          leaderM = d;
          leaderId = c.driverId;
        }
      }
      if (packDists.length > 0 && leaderM < startMerge.toM + PACK_SHOT_PAST_M) {
        packDists.sort((a, b) => b - a);
        midM = packDists[Math.min(9, packDists.length - 1)];
        startPhase = leaderM < gridCameraM - GRID_CAMERA_CUT_M ? 1 : 2;
        if (startPhase === 1) {
          // Where a building stands in the way, the helicopter has the grid. Checked again now
          // and then: the scenery can arrive after the first frames.
          const seen = gridViewRef.current;
          if (seen.raceId !== state.raceId || (seen.clear && clock.elapsedTime - seen.at > 0.5)) {
            seen.raceId = state.raceId;
            seen.at = clock.elapsedTime;
            const from = lapPoint(gridCameraM);
            const to = lapPoint(-12);
            rayFrom.set(from.x, from.y + GRID_CAMERA_HEIGHT, from.z);
            rayDir.set(to.x - from.x, to.y + 1 - from.y - GRID_CAMERA_HEIGHT, to.z - from.z);
            const reach = rayDir.length();
            sightRay.set(rayFrom, rayDir.normalize());
            sightRay.near = 2;
            sightRay.far = reach - 22;
            seen.clear = !sightRay
              .intersectObjects(scene.children, true)
              .some((hit) => {
                const o = hit.object as THREE.Mesh;
                return o.isMesh && o.visible;
              });
          }
          if (!seen.clear) startPhase = 2;
        }
      }
    }
    const startCut = startPhaseRef.current !== startPhase;
    startPhaseRef.current = startPhase;
    if (startCut) {
      // Into, between and out of the start shots: always a cut, never a swoop.
      cameraCuts.current++;
      heli.ready = false;
      activeStationIdxRef.current = null;
      followingMode.current = null;
    }

    if (startPhase === 1) {
      const aspect = camera instanceof THREE.PerspectiveCamera ? camera.aspect : 1.78;
      const at = lapPoint(gridCameraM);
      targetPos.set(at.x, at.y + GRID_CAMERA_HEIGHT, at.z);
      // On the second row while they wait, then on the leader as the field comes at the lens.
      const aim = lapPoint(leaderM - 12);
      const frameM = Math.max(7.6, 12.5 / aspect);
      operatorSway(clock.elapsedTime, sway2D);
      lookAtPos.set(aim.x + aim.rx * sway2D.x * frameM * 0.01, aim.y + 1.0 + sway2D.y * frameM * 0.008, aim.z + aim.rz * sway2D.x * frameM * 0.01);
      const reach = targetPos.distanceTo(lookAtPos);
      fixedShot = { fov: Math.max(3.5, Math.min(50, framingFov(frameM, reach))), cut: startCut };
      framedM = frameM * 2.2;
      focusM = reach;
    } else if (startPhase === 2) {
      const aspect = camera instanceof THREE.PerspectiveCamera ? camera.aspect : 1.78;
      const spread = Math.min(110, Math.max(0, leaderM - midM));
      const centre = lapPoint(leaderM - 8 - spread * 0.5);
      const lead = carAudioFeed.get(leaderId);
      if (activeSpeed > 0 || startCut) {
        stepHeli(
          heli,
          { x: centre.x, y: centre.y, z: centre.z, heading: centre.heading, vx: lead?.vx ?? 0, vz: lead?.vz ?? 0 },
          PACK_SHOT,
          camDt,
          speedBoost
        );
      }
      targetPos.set(heli.x, heli.y, heli.z);
      operatorSway(clock.elapsedTime, sway2D);
      // Seen from behind at a shallow angle, a pack this long takes about this much picture.
      const frameM = Math.max(20, 15 / aspect, (spread + 30) * 0.36);
      lookAtPos.set(
        centre.x + Math.sin(centre.heading) * 6 + sway2D.x * frameM * 0.006,
        centre.y + 0.5,
        centre.z + Math.cos(centre.heading) * 6 + sway2D.y * frameM * 0.006
      );
      fixedShot = { fov: Math.min(52, framingFov(frameM, targetPos.distanceTo(lookAtPos))), cut: startCut };
      focusM = targetPos.distanceTo(lookAtPos);
    } else if (mode === 'TV_TRACKSIDE' && tracksideStations.length > 0) {
      const station = selectTracksideCamera(
        tracksideStations,
        camProg,
        activeStationIdxRef.current
      );
      if (station) {
        didTracksideCut = activeStationIdxRef.current !== station.index;
        activeStationIdxRef.current = station.index;
        targetPos.set(station.x, station.y, station.z);
        // Upright screens are narrow: they need a taller frame, and the followed car nearer the middle.
        const aspect = camera instanceof THREE.PerspectiveCamera ? camera.aspect : 1.78;
        const shared = duelBlend * Math.min(1, aspect);
        lookAtPos.set(
          sx + duelMidOffset.x * shared,
          sy + 0.72 + duelMidOffset.y * shared,
          sz + duelMidOffset.z * shared
        );
        // Gentle broadcast telephoto lens: tight on approach, opens smoothly as car sweeps past or frames a duel
        const distToCar = Math.hypot(station.x - sx, station.y - sy, station.z - sz);
        // The operator zooms to keep the car the same size: a long lens far away, a wide one close.
        const frameM = (6.4 + duelBlend * Math.min(7, 1.5 + duelSepM * 0.38)) * Math.max(1, 0.95 / aspect);
        tracksideFov = Math.max(3.5, Math.min(58, framingFov(frameM, distToCar)));
        operatorSway(clock.elapsedTime, sway2D);
        lookAtPos.x += pose.rx * sway2D.x * frameM * 0.012;
        lookAtPos.z += pose.rz * sway2D.x * frameM * 0.012;
        lookAtPos.y += sway2D.y * frameM * 0.01;
        trailAim(station.x, station.z, distToCar, frameM, didTracksideCut);
        framedM = frameM;
        focusM = distToCar;
        // Subtle tripod vibration when an F1 car blasts past at > 280 km/h within 35 m
        if (selected.speedKmh > 280 && distToCar < 35) {
          const tremor = ((selected.speedKmh - 280) / 80) * (1 - distToCar / 35) * 0.045;
          lookAtPos.y += Math.sin(clock.elapsedTime * 42) * tremor;
        }
      }
    } else if (mode === 'BATTLE' && battle && battleDefender) {
      // Two TV shots on the pair: head-on while one hunts the other, from behind for the move.
      const rivalRaw =
        simClient.renderLapProgress(battleDefender.driverId) ?? battleDefender.lapProgress;
      const rivalHeld =
        (renderHoldMetres.get(battleDefender.driverId) ?? 0) / Math.max(1, trackLength);
      const rivalProg = (rivalRaw - rivalHeld + 1) % 1;
      const rivalPose = sampleHighResPose(samples, rivalProg);
      const rivalLane = renderLaneMetres.get(battleDefender.driverId) ?? rivalPose.racingLineLane;
      const rx = rivalPose.x + rivalPose.rx * rivalLane;
      const ry = rivalPose.y - rivalLane * Math.sin(rivalPose.bankAngle);
      const rz = rivalPose.z + rivalPose.rz * rivalLane;
      let leadM = (rivalProg - camProg) * trackLength;
      if (leadM > trackLength / 2) leadM -= trackLength;
      if (leadM < -trackLength / 2) leadM += trackLength;
      const now = performance.now();
      const prevShot = battleShotRef.current;
      const pair = [battle.attackerId, battle.defenderId].sort().join('|');
      const shot = nextBattleShot(prevShot, pair, battle.phase, now);
      didBattleCut = shot !== prevShot;
      battleShotRef.current = shot;
      // The camera rides over the asphalt, so walls and trees never come between it and the cars.
      const ahead = shot.shot !== 'PULL_OUT';
      const frontProg = leadM > 0 ? rivalProg : camProg;
      const backProg = leadM > 0 ? camProg : rivalProg;
      const gapM = Math.abs(leadM);
      let clearM = Infinity;
      for (const c of state.cars) {
        if (c === selected || c === battleDefender || c.inPitLane || c.dnf || c.inGarage) continue;
        const prog =
          (simClient.renderLapProgress(c.driverId) ?? c.lapProgress) -
          (renderHoldMetres.get(c.driverId) ?? 0) / Math.max(1, trackLength);
        let d = ahead ? prog - frontProg : backProg - prog;
        d = (((d % 1) + 1) % 1) * trackLength;
        if (d < clearM) clearM = d;
      }
      const lensPose = sampleHighResPose(samples, (frontProg + 12 / trackLength) % 1);
      const place = placeBattleCamera({
        shot: shot.shot,
        gapM,
        midLane: (camLane + rivalLane) * 0.5,
        lateralM: Math.abs(camLane - rivalLane),
        aspect: camera instanceof THREE.PerspectiveCamera ? camera.aspect : 1.78,
        curvature: Math.max(Math.abs(pose.signedCurvature), Math.abs(rivalPose.signedCurvature), Math.abs(lensPose.signedCurvature)),
        clearM,
        wallL: samples[0].wallOffL,
        wallR: samples[0].wallOffR,
      });
      // Hold the framing for the length of the shot: only a cut may jump, the rest glides.
      const rail = sampleHighResPose(
        samples,
        ((((ahead ? frontProg : backProg) + place.along / trackLength) % 1) + 1) % 1
      );
      targetPos.set(
        rail.x + rail.rx * place.lane,
        rail.y - place.lane * Math.sin(rail.bankAngle) + place.height,
        rail.z + rail.rz * place.lane
      );
      // `aim` runs from the trailing to the leading car; sx is the attacker, whoever is in front.
      const w = leadM > 0 ? place.aim : 1 - place.aim;
      const aimX = sx + (rx - sx) * w;
      const aimY = sy + (ry - sy) * w;
      const aimZ = sz + (rz - sz) * w;
      const portrait = camera instanceof THREE.PerspectiveCamera && camera.aspect < 0.85;
      battleFov = place.fov;
      const reach = Math.hypot(aimX - targetPos.x, aimY - targetPos.y, aimZ - targetPos.z);
      const frameH = 2 * reach * Math.tan((battleFov * Math.PI) / 360);
      // Aim under the cars: the race tools cover the bottom of the screen.
      framedM = frameH;
      focusM = reach;
      operatorSway(clock.elapsedTime, sway2D);
      lookAtPos.set(
        aimX + rail.rx * sway2D.x * frameH * 0.011,
        aimY + 0.45 - frameH * (portrait ? 0.24 : 0.13) + sway2D.y * frameH * 0.009,
        aimZ + rail.rz * sway2D.x * frameH * 0.011
      );
    } else if (mode === 'CHASE') {
      // Keep distance steady so car acceleration and braking feel 100% natural and uniform
      const dist = 7.8 * zoom * (1 + 0.08 * flowNorm - 0.1 * brakeNorm);
      const slopeLift = Math.sin(pose.slopePitch);
      // Low-slung cinematic chase position using slightly trailing chaseYaw
      targetPos.set(
        sx - Math.sin(chaseYaw) * dist,
        sy + 2.26 * zoom - slopeLift * dist * 0.45 + rigVal.heightBoost * 0.08,
        sz - Math.cos(chaseYaw) * dist
      );
      const sway = chaseRigOffsets(rig, zoom);
      targetPos.add(
        swayVec.set(
          pose.rx * sway.side * 0.38 - Math.sin(chaseYaw) * sway.back,
          sway.lift,
          pose.rz * sway.side * 0.38 - Math.cos(chaseYaw) * sway.back
        )
      );
      // Anchor look-ahead primarily along the car's live heading so approaching corners don't pan sideways early
      const fwdX = sx + Math.sin(liveHeading) * 16;
      const fwdY = sy + 0.78 + slopeLift * 16;
      const fwdZ = sz + Math.cos(liveHeading) * 16;
      lookAtPos.set(
        fwdX * 0.82 + aheadX * 0.18,
        fwdY * 0.82 + (aheadY + 0.85) * 0.18,
        fwdZ * 0.82 + aheadZ * 0.18
      );
      lookAtPos.add(swayVec.set(pose.rx * sway.lookSide * 0.38, sway.lookLift, pose.rz * sway.lookSide * 0.38));
      // Subtle horizon tilt into the banked corner for physical G-force & camber feel
      targetRoll = Math.max(-0.055, Math.min(0.055, pose.bankAngle * 0.52 - pose.signedCurvature * 1.1));
    } else if (mode === 'TV_HELI') {
      // A helicopter off to the side on a long lens, flying its own line. It holds the car in
      // the picture by turning the camera, not by sticking to it.
      const aspect = camera instanceof THREE.PerspectiveCamera ? camera.aspect : 1.78;
      const shot = heliShot(clock.elapsedTime + rigVal.sweepAngle * 8, isStreet || withScenery, duelBlend);
      const cut = !heli.ready;
      if (activeSpeed > 0 || cut) {
        stepHeli(heli, { x: sx, y: sy, z: sz, heading: liveHeading, vx: carVx, vz: carVz }, shot, camDt, speedBoost);
      }
      targetPos.set(heli.x, heli.y + rigVal.heightBoost * 0.5, heli.z);
      const reach = Math.hypot(targetPos.x - sx, targetPos.y - sy, targetPos.z - sz);
      const frameM = heliFrame(aspect, duelBlend, duelSepM) * zoom;
      heliFov = framingFov(frameM, reach);
      framedM = frameM;
      focusM = reach;
      operatorSway(clock.elapsedTime, sway2D);
      const shared = duelBlend * Math.min(1, aspect);
      // A little more road ahead of the car than behind it.
      const lead = frameM * 0.09 * (1 - shared * 0.6);
      lookAtPos.set(
        sx + duelMidOffset.x * shared + Math.sin(liveHeading) * lead + sway2D.x * frameM * 0.009,
        sy + 0.5 + duelMidOffset.y * shared,
        sz + duelMidOffset.z * shared + Math.cos(liveHeading) * lead + sway2D.y * frameM * 0.009
      );
      // A fight is framed on both cars, so the operator cannot afford to trail one of them.
      trailAim(targetPos.x, targetPos.z, reach, frameM * (1 - 0.7 * shared), cut);
    }

    // Frame-rate independent damping: the same response at 30, 60 or 120 fps
    const baseRate = mode === 'CHASE' ? 16 : 7.5;
    const k = 1 - Math.exp(-Math.min(delta, 0.1) * baseRate * speedBoost);

    const bolted = mode === 'ONBOARD' ? drawnCars.get(selected.driverId) : undefined;
    if (bolted) {
      // Screwed to the roof: the car stays put in the picture and the world leans, dives and
      // shakes around it. The slight ease is the give of the mount.
      const fresh = followingMode.current !== mode;
      followingMode.current = mode;
      roofQuat.copy(bolted.quaternion).multiply(ROOF_CAMERA_AIM);
      camera.position.copy(ROOF_CAMERA[selected.teamId] ?? ROOF_CAMERA_DEFAULT).applyQuaternion(bolted.quaternion).add(bolted.position);
      boltedQuat.slerp(roofQuat, fresh ? 1 : 1 - Math.exp(-camDt * 32));
      smoothLookAt.set(0, 0, -20).applyQuaternion(boltedQuat).add(camera.position);
    } else if (fixedShot) {
      camera.position.copy(targetPos);
      if (fixedShot.cut) smoothLookAt.copy(lookAtPos);
      else smoothLookAt.lerp(lookAtPos, 1 - Math.exp(-camDt * 9));
    } else if (mode === 'TV_HELI' || (mode === 'TV_TRACKSIDE' && tracksideFov !== null)) {
      const snap = startCut || didTracksideCut || (mode === 'TV_HELI' && followingMode.current !== mode);
      followingMode.current = mode === 'TV_HELI' ? mode : null;
      // Fixed tripod: instant clean broadcast cut to new gantry, then silky telephoto pan on the car
      camera.position.copy(targetPos);
      // Ease the framing around the car, not the pan itself: on a long lens the car would run
      // out of the picture before a trailing pan caught up.
      lookAtPos.set(lookAtPos.x - sx, lookAtPos.y - sy, lookAtPos.z - sz);
      const frameK = 1 - Math.exp(-Math.min(delta, 0.1) * 6 * Math.min(2.5, speedBoost));
      followLookOffset.lerp(lookAtPos, snap ? 1 : frameK);
      smoothLookAt.set(sx, sy, sz).add(followLookOffset);
    } else {
      if (didBattleCut) {
        followingMode.current = mode;
        followBaseY.current = sy;
        followOffset.set(targetPos.x - sx, targetPos.y - sy, targetPos.z - sz);
        followLookOffset.set(lookAtPos.x - sx, lookAtPos.y - sy, lookAtPos.z - sz);
      } else if (followingMode.current !== mode) {
        followingMode.current = mode;
        followBaseY.current = sy;
        followOffset.set(camera.position.x - sx, camera.position.y - sy, camera.position.z - sz);
        followLookOffset.set(smoothLookAt.x - sx, smoothLookAt.y - sy, smoothLookAt.z - sz);
      }
      followBaseY.current += (sy - followBaseY.current) * k;
      followOffset.lerp(targetPos.set(targetPos.x - sx, targetPos.y - sy, targetPos.z - sz), k);
      followLookOffset.lerp(lookAtPos.set(lookAtPos.x - sx, lookAtPos.y - sy, lookAtPos.z - sz), k);
      camera.position.set(sx, followBaseY.current, sz).add(followOffset);
      smoothLookAt.set(sx, followBaseY.current, sz).add(followLookOffset);
    }
    if (bolted) {
      camera.quaternion.copy(boltedQuat);
      // Upright phones see far more above and below: lift the view off the cockpit to the road.
      if (camera instanceof THREE.PerspectiveCamera) {
        camera.rotateX(0.13 * Math.max(0, Math.min(1, (1.2 - camera.aspect) / 0.7)));
      }
    } else camera.lookAt(smoothLookAt);
    if (didTracksideCut || didBattleCut) cameraCuts.current++;
    const rollK = 1 - Math.exp(-Math.min(delta, 0.1) * 5.5);
    smoothCamRoll.current += (targetRoll - smoothCamRoll.current) * rollK;
    camera.rotation.z += (mode === 'TV_TRACKSIDE' || bolted ? 0 : pitVal.dutchRoll) + smoothCamRoll.current;
    if ((mode === 'CHASE' || mode === 'ONBOARD') && activeSpeed > 0) {
      // Speed buzz: two sines at unrelated rates so it never reads as a regular wobble.
      const amp =
        flowNorm * flowNorm * (mode === 'ONBOARD' ? 0.0034 : 0.0016) * (1 + 0.6 * brakeNorm);
      const t = clock.elapsedTime;
      camera.rotation.z += Math.sin(t * 27) * amp;
      camera.rotation.x += Math.sin(t * 30.7 + 1.3) * amp * 0.7;
    }

    if (camera instanceof THREE.PerspectiveCamera) {
      const near = bolted ? NEAR_ROOF : NEAR_TV;
      if (camera.near !== near) {
        camera.near = near;
        camera.updateProjectionMatrix();
      }
      // Portrait phones have narrow horizontal framing at 45° vertical FOV; boost FOV gently so the full track fits!
      const portraitBoost = camera.aspect < 0.85 ? Math.min(16, (0.85 - camera.aspect) * 38) : 0;
      const targetFov = fixedShot
        ? fixedShot.fov
        : mode === 'TV_TRACKSIDE' && tracksideFov !== null
          ? tracksideFov
          : (mode === 'ONBOARD'
              ? 60 + flowNorm * 4 - brakeNorm
              : mode === 'CHASE'
                ? 46 + flowNorm * 7 - brakeNorm * 2
                : mode === 'BATTLE'
                  ? battleFov
                  : heliFov) + (mode === 'CHASE' || mode === 'ONBOARD' ? portraitBoost : 0);
      if (newShot || startCut || didTracksideCut || didBattleCut) {
        camera.fov = targetFov;
        camera.updateProjectionMatrix();
      } else if (Math.abs(camera.fov - targetFov) > 0.08) {
        camera.fov += (targetFov - camera.fov) * (1 - Math.exp(-Math.min(delta, 0.1) * 4.2));
        camera.updateProjectionMatrix();
      }
    }

    const wetness = state.trackWetness / 100;
    // What the lens does to the picture. Wide shots (chase, onboard) keep everything sharp.
    tvLens.focus = focusM;
    tvLens.depth = 5 + duelBlend * duelSepM * 0.6;
    tvLens.blur = clean ? 0 : lensBlur(framedM);
    tvLens.heat = clean ? 0 : hotAir(state.trackTemp, wetness, night);
    tvLens.roadY = sy;
    if (dirLightRef.current) {
      // Rain closes the sky over the sun; floodlights only lose a little to the water in the air.
      dirLightRef.current.intensity = clean
        ? 2.4 - wetness * 1.85
        : night
          ? NIGHT_KEY_INTENSITY * (1 - 0.18 * overcastAmount(wetness))
          : SUN_INTENSITY * (1 - 0.9 * overcastAmount(wetness));
    }
    if ('backgroundIntensity' in scene) {
      scene.backgroundIntensity = 1.0 - wetness * 0.52;
      scene.environmentIntensity = clean
        ? 0.95 - wetness * 0.42
        : night
          ? NIGHT_FILL
          : (useHdriSky ? SKY_FILL : SKY_FILL_PROCEDURAL) * (1 + 0.55 * overcastAmount(wetness));
    }
    if (scene.fog instanceof THREE.FogExp2) {
      const fogHex = clean
        ? wetness > 0.5 ? '#b3bfcc' : wetness > 0.16 ? '#c9d5e1' : '#dcedf6'
        : night
          ? wetness > 0.16 ? '#1a1f29' : '#0e121b'
          : wetness > 0.5 ? '#939ea6' : wetness > 0.16 ? '#a5b1ba' : '#c4d7e8';
      scene.fog.color.lerp(fogTarget.set(fogHex), Math.min(1, clampedDt * 1.2));
      const targetDensity = (night ? 0.0007 : 0.00036) + wetness * (clean ? 0.0019 : night ? 0.0016 : 0.0027);
      scene.fog.density += (targetDensity - scene.fog.density) * Math.min(1, clampedDt * 2);
    }

    if (scLightRef.current) {
      const isSc = state.flag === 'SC' || state.flag === 'VSC';
      scLightRef.current.intensity = isSc
        ? (0.5 + 0.5 * Math.sin(clock.elapsedTime * 9)) * 22
        : 0;
      scLightRef.current.position.set(sx, sy + 9, sz);
    }
  });

  return (
    <>
      {night ? (
        <NightSky />
      ) : useHdriSky && !clean ? (
        <SilentPropBoundary fallback={<AtmosphericSkyFallback simClient={simClient} />}>
          <Suspense fallback={<AtmosphericSkyFallback simClient={simClient} />}>
            <Environment
              files="/hdri/gp_daylight_1k.hdr"
              background
              environmentIntensity={SKY_FILL}
            />
          </Suspense>
        </SilentPropBoundary>
      ) : (
        <AtmosphericSkyFallback simClient={simClient} clean={clean} />
      )}

      {!clean && <OvercastSky simClient={simClient} night={night} />}
      <fogExp2 key={night ? 'night' : 'day'} attach="fog" args={night ? ['#0e121b', 0.0007] : ['#c4d7e8', 0.0004]} />
      <object3D ref={sunTargetRef} />

      <ambientLight intensity={clean ? 0.45 : 0.05} color="#dbeafe" />
      <directionalLight
        ref={dirLightRef}
        position={[keyOffset[0], keyOffset[1], keyOffset[2]]}
        intensity={night ? NIGHT_KEY_INTENSITY : SUN_INTENSITY}
        color={night ? '#eef3ff' : '#ffeed4'}
        castShadow={shadowsEnabled}
        shadow-mapSize={[shadowMapSize, shadowMapSize]}
        shadow-camera-left={-shadowExtent}
        shadow-camera-right={shadowExtent}
        shadow-camera-top={shadowExtent}
        shadow-camera-bottom={-shadowExtent}
        shadow-camera-near={10}
        shadow-camera-far={270}
        // Just over one shadow texel: more than that and the shadow lets go of the tyres.
        shadow-bias={(-0.9 * 2 * shadowExtent) / shadowMapSize / 260}
        shadow-normalBias={0.015}
      />
      <hemisphereLight
        key={clean ? 'clean' : night ? 'night' : 'real'}
        args={clean ? ['#f1f8ff', '#9ccf96', 1.0] : night ? ['#3b4a6b', '#14161b', 0.3] : ['#a9d2ff', '#39452c', 0.34]}
      />
      <pointLight ref={scLightRef} color="#f59e0b" intensity={0} distance={75} />
    </>
  );
}
