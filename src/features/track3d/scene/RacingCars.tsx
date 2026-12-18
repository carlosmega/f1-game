import { useFrame, useThree } from '@react-three/fiber';
import { Suspense, useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { findTeam } from '../../../domain/roster/roster';
import type { CircuitDefinition, Roster, SimSpeed } from '../../../domain/types';
import type { SimWorkerClient } from '../../../sim/simClient';
import { RB22CarModel, useRB22FarGLTF, useRB22LodGLTFWhenReady } from '../../../shared/models/RB22CarModel';
import {
  isDecalMaterial,
  TEAM_CAR_MODELS,
  useTeamCarModelsWhenReady,
} from '../../../shared/models/teamCarModels';
import { isSoftwareWebGL } from '../webgl';
import { CAR_SCALE } from '../constants';
import { SilentPropBoundary } from './boundaries';
import {
  evaluateIncidentPose,
  lerpAngle,
  stepLateralKinematics,
} from '../geometry/carKinematics';
import { type HighResTrackSample, sampleHighResPose } from '../geometry/trackSamples';
import { solveTrafficLanes, type TrafficCar } from '../geometry/trafficLanes';
import { IncidentEffects, type IncidentEffectsHandle } from './IncidentEffects';
import { getCarShadowTexture } from '../textures/proceduralTextures';
import { getCircuitVisualTheme } from '../themes/circuitThemes';

/** Visual car footprint (RB22 model × CAR_SCALE), used to keep cars from overlapping. */
const CAR_LENGTH_M = 5.5 * CAR_SCALE;
const CAR_WIDTH_M = 2.0 * CAR_SCALE;
/** Distance after the start line over which cars leave their grid column for the racing line. */
const START_MERGE_M = 140;

interface RB22LodMeshEntry {
  key: string;
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
  worldMatrix: THREE.Matrix4;
  colorRole: 'paint' | 'accent' | 'led' | 'static';
}

/** One family of instanced car meshes: a model (near + far LOD) shared by one or more teams. */
interface CarModelGroup {
  key: string;
  near: RB22LodMeshEntry[];
  far: RB22LodMeshEntry[];
}

/**
 * Flattens a car GLB into per-mesh instancing entries.
 * - `tint`: the RB22 paint/accent materials become team-tintable (colour comes from the
 *   per-instance colour attribute), for teams without a model of their own.
 * - `livery`: every material is kept as authored (real livery and sponsors); only the rear
 *   light is recoloured, and decals get a depth offset.
 */
function buildRB22Entries(
  scene: THREE.Object3D,
  maxAniso: number,
  keyPrefix: string,
  mode: 'tint' | 'livery' = 'tint'
): RB22LodMeshEntry[] {
  const tint = mode === 'tint';
  scene.updateMatrixWorld(true);
  const entries: RB22LodMeshEntry[] = [];

  scene.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh) || !obj.geometry) return;
    const origMat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
    const srcStd = origMat instanceof THREE.MeshStandardMaterial ? origMat : null;
    const matName = origMat?.name ?? '';

    let colorRole: RB22LodMeshEntry['colorRole'] = 'static';
    let material: THREE.Material;

    if (tint && matName === 'redbull_paint.007') {
      colorRole = 'paint';
      if (srcStd?.normalMap) {
        srcStd.normalMap.anisotropy = maxAniso;
        srcStd.normalMap.minFilter = THREE.LinearMipmapLinearFilter;
      }
      material = new THREE.MeshPhysicalMaterial({
        color: '#ffffff',
        roughness: 0.18,
        metalness: 0.44,
        clearcoat: 0.85,
        clearcoatRoughness: 0.08,
        normalMap: srcStd?.normalMap ?? null,
        envMapIntensity: 1.55,
      });
    } else if (tint && matName === 'redbull_color.005') {
      colorRole = 'accent';
      material = new THREE.MeshPhysicalMaterial({
        color: '#ffffff',
        roughness: 0.16,
        metalness: 0.48,
        clearcoat: 0.85,
        clearcoatRoughness: 0.08,
        envMapIntensity: 1.5,
      });
    } else if (matName === 'rear_light_2.007') {
      colorRole = 'led';
      material = new THREE.MeshBasicMaterial({ color: '#ffffff', toneMapped: false });
    } else {
      const clonedMat = (origMat as THREE.MeshStandardMaterial).clone();
      if ('envMapIntensity' in clonedMat) {
        clonedMat.envMapIntensity = 1.3;
      }
      for (const tex of [
        clonedMat.map,
        clonedMat.normalMap,
        clonedMat.roughnessMap,
        clonedMat.metalnessMap,
      ]) {
        if (!tex) continue;
        tex.anisotropy = maxAniso;
        tex.minFilter = THREE.LinearMipmapLinearFilter;
        tex.magFilter = THREE.LinearFilter;
      }
      if (!tint && isDecalMaterial(matName)) {
        clonedMat.polygonOffset = true;
        clonedMat.polygonOffsetFactor = -2;
        clonedMat.polygonOffsetUnits = -2;
        clonedMat.depthWrite = false;
      }
      material = clonedMat;
    }

    entries.push({
      key: `${keyPrefix}${obj.name}_${entries.length}`,
      geometry: obj.geometry,
      material,
      worldMatrix: obj.matrixWorld.clone(),
      colorRole,
    });
  });

  return entries;
}

/**
 * ALL 20 CARS ON TRACK using the real artist-sculpted RB22 2026 GLB (`f1-2026-rb22-lod.glb`)
 * via unified GPU InstancedMesh, complete with glossy Driver Helmets + Dark Mirrored Visors,
 * real sun shadows on hardware GPUs, 60 FPS velocity-extrapolated motion, and 3D hill/bank dynamics!
 */
export function RacingCarsRB22Instanced({
  simClient,
  circuit,
  samples,
  selectedDriverId,
  simSpeed,
  shadowsEnabled,
  roster,
  farLodDistance = 45,
}: {
  simClient: SimWorkerClient;
  circuit: CircuitDefinition;
  samples: HighResTrackSample[];
  selectedDriverId: string;
  simSpeed: SimSpeed;
  shadowsEnabled: boolean;
  roster: Roster;
  /** Camera distance (world units) beyond which rivals switch to the ~21K-tri far LOD. */
  farLodDistance?: number;
}) {
  const { gl } = useThree();
  const maxAniso = useMemo(() => Math.min(16, gl.capabilities.getMaxAnisotropy()), [gl]);
  const effectiveShadows = useMemo(
    () => shadowsEnabled && !isSoftwareWebGL(gl),
    [shadowsEnabled, gl]
  );
  // Null until loaded: meanwhile every car is drawn with the far LOD (see the hook).
  const lodGltf = useRB22LodGLTFWhenReady();
  const farGltf = useRB22FarGLTF();
  const shadowTex = useMemo(() => getCarShadowTexture(), []);

  const selectedTeam = useMemo(() => {
    const drv = roster.drivers.find((d) => d.id === selectedDriverId);
    return drv ? findTeam(roster, drv.teamId) : (roster.teams.find((t) => t.id === 'redbull') ?? roster.teams[0]);
  }, [selectedDriverId, roster]);

  const trackLength = useMemo(() => {
    const n = samples.length;
    if (n < 2) return 1400;
    return samples[n - 1].arcDist + Math.hypot(samples[0].x - samples[n - 1].x, samples[0].z - samples[n - 1].z);
  }, [samples]);

  const lodEntries = useMemo(
    () => (lodGltf ? buildRB22Entries(lodGltf.scene, maxAniso, 'near_') : []),
    [lodGltf, maxAniso]
  );
  const farEntries = useMemo(
    () => buildRB22Entries(farGltf.scene, maxAniso, 'far_'),
    [farGltf.scene, maxAniso]
  );

  // Red Bull rivals keep the RB22's own livery instead of a flat team tint.
  const lodLiveryEntries = useMemo(
    () => (lodGltf ? buildRB22Entries(lodGltf.scene, maxAniso, 'rbnear_', 'livery') : []),
    [lodGltf, maxAniso]
  );
  const farLiveryEntries = useMemo(
    () => buildRB22Entries(farGltf.scene, maxAniso, 'rbfar_', 'livery'),
    [farGltf.scene, maxAniso]
  );
  // Teams with their own model (real livery); each appears once its far LOD has loaded.
  const teamModels = useTeamCarModelsWhenReady();
  const teamGroups = useMemo(() => {
    const list: CarModelGroup[] = [];
    for (const teamId of Object.keys(TEAM_CAR_MODELS)) {
      const loaded = teamModels[teamId];
      if (!loaded?.far) continue;
      list.push({
        key: teamId,
        near: loaded.near ? buildRB22Entries(loaded.near.scene, maxAniso, `${teamId}near_`, 'livery') : [],
        far: buildRB22Entries(loaded.far.scene, maxAniso, `${teamId}far_`, 'livery'),
      });
    }
    return list;
  }, [teamModels, maxAniso]);

  /** Group 0 is the team-tinted RB22 (fallback for every team); group 1 is Red Bull's livery. */
  const groups = useMemo<CarModelGroup[]>(
    () => [
      { key: 'rb22', near: lodEntries, far: farEntries },
      { key: 'redbull', near: lodLiveryEntries, far: farLiveryEntries },
      ...teamGroups,
    ],
    [lodEntries, farEntries, lodLiveryEntries, farLiveryEntries, teamGroups]
  );
  const groupIndexByTeam = useMemo(() => {
    const m = new Map<string, number>();
    groups.forEach((g, i) => {
      if (i > 0) m.set(g.key, i);
    });
    return m;
  }, [groups]);

  useEffect(() => {
    return () => {
      for (const g of groups) {
        g.near.forEach((e) => e.material.dispose());
        g.far.forEach((e) => e.material.dispose());
      }
    };
  }, [groups]);

  const heroGroupRef = useRef<THREE.Group | null>(null);
  /** Per model group: instanced meshes of its near and far LOD. */
  const groupRefs = useRef<Array<{ near: Array<THREE.InstancedMesh | null>; far: Array<THREE.InstancedMesh | null> }>>([]);
  const nearCountsRef = useRef<number[]>([]);
  const farCountsRef = useRef<number[]>([]);
  const helmetsRef = useRef<THREE.InstancedMesh | null>(null);
  const visorsRef = useRef<THREE.InstancedMesh | null>(null);
  const shadowsRef = useRef<THREE.InstancedMesh | null>(null);
  const highlightRef = useRef<THREE.Mesh | null>(null);
  const pitGhostRef = useRef<THREE.Mesh | null>(null);

  const selectedRef = useRef(selectedDriverId);
  selectedRef.current = selectedDriverId;
  const speedRef = useRef<SimSpeed>(simSpeed);
  speedRef.current = simSpeed;

  const laneMapRef = useRef(new Map<string, number>());
  const devMapRef = useRef(new Map<string, number>());
  const devVelMapRef = useRef(new Map<string, number>());
  const prevSpeedMapRef = useRef(new Map<string, number>());
  const rollMapRef = useRef(new Map<string, number>());
  const pitchMapRef = useRef(new Map<string, number>());
  const yawMapRef = useRef(new Map<string, number>());
  const sideMapRef = useRef(new Map<string, number>());
  /** Tracks committed overtaking moves through pull-out, parallel pass, and post-pass clear merge-back. */
  const activePassRef = useRef(new Map<string, { targetId: string; side: number }>());
  const indexByIdRef = useRef(new Map<string, number>());
  /** Tracks last emitted incident timestamp per car so initial spark/smoke burst fires once. */
  const incidentBurstRef = useRef(new Map<string, number>());
  const smokeEmitAccumRef = useRef(0);
  const lastRaceIdRef = useRef<string | null>(null);
  const fxHandleRef = useRef<IncidentEffectsHandle | null>(null);
  const progsRef = useRef<number[]>([]);
  const trafficRef = useRef<TrafficCar[]>([]);

  const carMat = useMemo(() => new THREE.Matrix4(), []);
  const finalMat = useMemo(() => new THREE.Matrix4(), []);
  const frustum = useMemo(() => new THREE.Frustum(), []);
  const projScreen = useMemo(() => new THREE.Matrix4(), []);
  const cullSphere = useMemo(() => new THREE.Sphere(new THREE.Vector3(), 4.5 * CAR_SCALE), []);
  const farLodSqRef = useRef(farLodDistance * farLodDistance);
  farLodSqRef.current = farLodDistance * farLodDistance;
  const helmetLocalMat = useMemo(() => {
    const m = new THREE.Matrix4();
    m.compose(
      new THREE.Vector3(0, 0.68, 0.08),
      new THREE.Quaternion(),
      new THREE.Vector3(0.92, 0.96, 1.1)
    );
    return m;
  }, []);
  const visorLocalMat = useMemo(() => {
    const m = new THREE.Matrix4();
    m.compose(
      new THREE.Vector3(0, 0.695, 0.155),
      new THREE.Quaternion(),
      new THREE.Vector3(0.94, 0.42, 0.85)
    );
    return m;
  }, []);
  const posVec = useMemo(() => new THREE.Vector3(), []);
  const scaleVec = useMemo(() => new THREE.Vector3(CAR_SCALE, CAR_SCALE, CAR_SCALE), []);
  const shadowScaleVec = useMemo(
    () => new THREE.Vector3(2.15 * CAR_SCALE, 5.5 * CAR_SCALE, 1),
    []
  );
  const isStreet = useMemo(
    () => Boolean(getCircuitVisualTheme(circuit.id).isStreetCircuit),
    [circuit.id]
  );

  const quat = useMemo(() => new THREE.Quaternion(), []);
  const euler = useMemo(() => new THREE.Euler(0, 0, 0, 'YXZ'), []);
  const subPos = useMemo(() => new THREE.Vector3(), []);
  const subQuat = useMemo(() => new THREE.Quaternion(), []);
  const roadQuat = useMemo(() => new THREE.Quaternion(), []);
  const roadEuler = useMemo(() => new THREE.Euler(0, 0, 0, 'YXZ'), []);
  const flatPlaneQuat = useMemo(
    () => new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0)),
    []
  );
  const colorTmp = useMemo(() => new THREE.Color(), []);

  const driverLineBias = useMemo(() => {
    const map = new Map<string, number>();
    const count = Math.max(1, roster.drivers.length);
    roster.drivers.forEach((d, idx) => {
      // Deterministic subtle personal line preference (±0.28 m) so packs look like human drivers
      let hash = idx * 37 + 11;
      for (let c = 0; c < d.id.length; c++) {
        hash = (hash * 31 + d.id.charCodeAt(c)) % 997;
      }
      const norm = ((hash % 100) / 99) * 2 - 1; // -1..1
      map.set(d.id, norm * 0.28 + ((idx / count) - 0.5) * 0.06);
    });
    return map;
  }, [roster.drivers]);

  useFrame(({ clock, camera }, delta) => {
    const state = simClient.latestFrame;
    if (!state || !shadowsRef.current || samples.length === 0) return;

    // Reset per-car kinematics cleanly when a new race loads
    if (lastRaceIdRef.current !== state.raceId) {
      lastRaceIdRef.current = state.raceId;
      laneMapRef.current.clear();
      devMapRef.current.clear();
      devVelMapRef.current.clear();
      prevSpeedMapRef.current.clear();
      rollMapRef.current.clear();
      pitchMapRef.current.clear();
      yawMapRef.current.clear();
      sideMapRef.current.clear();
      activePassRef.current.clear();
      incidentBurstRef.current.clear();
    }

    // Real culling: only visible rivals are written (compacted into slots 0..k-1) and
    // `count` is trimmed, so off-screen cars cost zero vertices instead of scale-0 draws.
    camera.updateMatrixWorld();
    projScreen.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    frustum.setFromProjectionMatrix(projScreen);
    const camPos = camera.position;
    const farSq = farLodSqRef.current;
    const nearCounts = nearCountsRef.current;
    const farCounts = farCountsRef.current;
    nearCounts.length = groups.length;
    farCounts.length = groups.length;
    nearCounts.fill(0);
    farCounts.fill(0);
    let riderCount = 0;

    const cars = state.cars;
    const clampedDt = Math.min(0.05, delta);
    const activeSpeed = speedRef.current;
    smokeEmitAccumRef.current += clampedDt;
    const emitPeriodicSmoke = smokeEmitAccumRef.current >= 0.085;
    if (emitPeriodicSmoke) smokeEmitAccumRef.current = 0;

    const pitLane = isStreet ? 4.85 : 6.4;
    const gridLane = isStreet ? 1.5 : 1.75;
    // Furthest a car centre may go from the centreline: asphalt half-width (4.2 / 5.0 m) minus ~half a car.
    const maxPassLane = isStreet ? 3.3 : 4.1;
    const worldScaleRatio = trackLength / Math.max(100, circuit.lengthKm * 1000);

    // Pass 1: interpolated progress + minimum-curvature Outside-Inside-Outside racing line + 3-phase F1 overtakes.
    const progs = progsRef.current;
    const traffic = trafficRef.current;
    const idxById = indexByIdRef.current;
    idxById.clear();
    progs.length = cars.length;
    traffic.length = cars.length;
    for (let i = 0; i < cars.length; i++) {
      const car = cars[i];
      idxById.set(car.driverId, i);
      progs[i] = simClient.renderLapProgress(car.driverId) ?? car.lapProgress;
    }

    for (let i = 0; i < cars.length; i++) {
      const car = cars[i];
      const prog = progs[i];
      let want = 0;
      if (car.inPitLane) {
        want = pitLane;
        activePassRef.current.delete(car.driverId);
      } else {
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

        // 3-phase F1 overtaking choreography:
        // 1) Pull smoothly out of slipstream (~24 m behind) onto the open side of the track
        // 2) Hold clean parallel wheel-to-wheel lane while surging past
        // 3) Stay clear until >10 m ahead of the overtaken car before gliding gracefully back to racing line
        if (car.passTargetId && !car.dnf && !car.incident) {
          const existing = activePassRef.current.get(car.driverId);
          if (!existing || existing.targetId !== car.passTargetId) {
            const targetIdx = idxById.get(car.passTargetId);
            const targetLane =
              targetIdx !== undefined
                ? (laneMapRef.current.get(car.passTargetId) ??
                    sampleHighResPose(samples, progs[targetIdx]).racingLineLane)
                : racingLine;
            const prevSide = sideMapRef.current.get(car.driverId);
            // Choose the side with more clear asphalt width relative to the defender
            const openSide =
              prevSide ||
              (targetLane > 0.35 ? -1 : targetLane < -0.35 ? 1 : i % 2 === 0 ? -1 : 1);
            activePassRef.current.set(car.driverId, { targetId: car.passTargetId, side: openSide });
          }
        }

        const passState = activePassRef.current.get(car.driverId);
        if (passState) {
          const targetIdx = idxById.get(passState.targetId);
          if (
            car.dnf ||
            car.incident ||
            targetIdx === undefined ||
            cars[targetIdx].inPitLane ||
            cars[targetIdx].dnf
          ) {
            activePassRef.current.delete(car.driverId);
          } else {
            let dsAhead = (progs[targetIdx] - prog) * trackLength;
            if (dsAhead > trackLength / 2) dsAhead -= trackLength;
            if (dsAhead < -trackLength / 2) dsAhead += trackLength;

            // Clear pass state once well ahead (>11 m), out of range (>25 m behind), or aborted before pulling alongside
            if (dsAhead > 25 || dsAhead < -11 || (!car.passTargetId && dsAhead > 2.5)) {
              activePassRef.current.delete(car.driverId);
            } else {
              let passEnv = 0;
              if (dsAhead > 5) {
                // Phase 1: smooth S-curve pull-out from slipstream (25 m -> 5 m behind)
                const u = Math.max(0, Math.min(1, (25 - dsAhead) / 20));
                passEnv = u * u * (3 - 2 * u);
              } else if (dsAhead >= -1.5) {
                // Phase 2: wheel-to-wheel parallel pass
                passEnv = 1.0;
              } else {
                // Phase 3: hold lane until clear of rival's nose, then glide smoothly back (-1.5 m -> -11 m)
                const u = Math.max(0, Math.min(1, (11 + dsAhead) / 9.5));
                passEnv = u * u * (3 - 2 * u);
              }

              const defenderLane =
                laneMapRef.current.get(passState.targetId) ??
                sampleHighResPose(samples, progs[targetIdx]).racingLineLane;
              const passLane = Math.max(
                -maxPassLane,
                Math.min(maxPassLane, defenderLane + passState.side * (CAR_WIDTH_M + 0.92))
              );
              want = want + (passLane - want) * passEnv;
              sideMapRef.current.set(car.driverId, passState.side);
            }
          }
        }
      }

      const ignoreTraffic =
        car.inPitLane || car.dnf || car.incident?.kind === 'SPIN' || car.incident?.kind === 'CRASH';
      traffic[i] = {
        s: prog * trackLength,
        lane: want,
        currentLane: laneMapRef.current.get(car.driverId),
        ignore: ignoreTraffic,
        preferredSide: sideMapRef.current.get(car.driverId),
      };
    }

    // Pass 2: smooth C1 wheel-to-wheel separation ONLY when cars are genuinely closing/alongside.
    // Total influence = overlapM (~6.3m) + rampM (5.2m) = 11.5m < MIN_FOLLOW_M (13m), so cars
    // running in a normal slipstream train stay cleanly in the draft instead of twitching sideways!
    const solved = solveTrafficLanes(traffic, {
      trackLength,
      overlapM: CAR_LENGTH_M * 1.52,
      rampM: 5.2,
      sepM: CAR_WIDTH_M + 0.85,
      maxLane: maxPassLane,
    });
    for (let i = 0; i < cars.length; i++) {
      const driverId = cars[i].driverId;
      if (solved.sides[i] !== 0) {
        sideMapRef.current.set(driverId, solved.sides[i]);
      } else if (!traffic[i].ignore && !cars[i].passTargetId && !activePassRef.current.has(driverId)) {
        sideMapRef.current.delete(driverId);
      }
    }

    for (let i = 0; i < cars.length; i++) {
      const car = cars[i];
      const smoothProg = progs[i];
      const pose = sampleHighResPose(samples, smoothProg);

      const targetRoll =
        state.status === 'RACING' && !car.dnf
          ? Math.max(-0.058, Math.min(0.058, -pose.signedCurvature * 2.6 * (car.speedKmh / 220)))
          : 0;
      const prevRoll = rollMapRef.current.get(car.driverId) ?? 0;
      const smoothRoll = prevRoll + (targetRoll - prevRoll) * (1 - Math.exp(-clampedDt * 8));
      rollMapRef.current.set(car.driverId, smoothRoll);

      const prevSpd = prevSpeedMapRef.current.get(car.driverId) ?? car.speedKmh;
      prevSpeedMapRef.current.set(car.driverId, car.speedKmh);
      const accel = car.speedKmh - prevSpd;
      const targetPitch =
        state.status === 'RACING' && !car.dnf
          ? Math.max(-0.028, Math.min(0.028, -accel * 0.0024))
          : 0;
      const prevPitch = pitchMapRef.current.get(car.driverId) ?? 0;
      const smoothPitch = prevPitch + (targetPitch - prevPitch) * (1 - Math.exp(-clampedDt * 8));
      pitchMapRef.current.set(car.driverId, smoothPitch);

      // Decompose lateral position into zero-lag optimal racing line + smooth 2nd-order deviation:
      // cars track the C2/C3 Outside-Inside-Outside racing line dead-on (zero apex lag!) while
      // overtakes, wheel-to-wheel spacing, grid merges & pit entries stay silky S-curves.
      const gridSide = car.gridPosition % 2 === 1 ? -gridLane : gridLane;
      const merge = Math.min(1, Math.max(0, (car.totalProgress * trackLength) / START_MERGE_M));
      const mergeEase = merge * merge * (3 - 2 * merge);
      const baseLine = car.inPitLane
        ? pitLane
        : gridSide + (pose.racingLineLane - gridSide) * mergeEase;
      const targetLane = car.inPitLane ? pitLane : solved.lanes[i];
      const targetDev = targetLane - baseLine;
      const prevDev = devMapRef.current.get(car.driverId) ?? targetDev;
      const prevDevVel = devVelMapRef.current.get(car.driverId) ?? 0;
      const forwardSpeedMps = (car.speedKmh / 3.6) * worldScaleRatio;

      const latStep = stepLateralKinematics({
        currentLane: prevDev,
        currentVel: prevDevVel,
        targetLane: targetDev,
        forwardSpeedMps,
        dtSec: clampedDt,
        simSpeed: Math.max(1, activeSpeed),
        signedCurvature: pose.signedCurvature,
      });
      devMapRef.current.set(car.driverId, latStep.lane);
      devVelMapRef.current.set(car.driverId, latStep.vel);

      const actualLane = baseLine + latStep.lane;
      laneMapRef.current.set(car.driverId, actualLane);

      // Apply physical incident trajectory overlay (contact wobble, lockup wide, spin, or crash slide-off)
      const incOverlay = evaluateIncidentPose(state.elapsedTime, car.incident, actualLane);
      const renderLane =
        incOverlay.overrideLane !== null
          ? incOverlay.overrideLane
          : actualLane + incOverlay.laneOffset;

      const surfaceY = pose.y - renderLane * Math.sin(pose.bankAngle);
      const cx = pose.x + pose.rx * renderLane;
      const cy = surfaceY + 0.082 + 0.032 * CAR_SCALE;
      const cz = pose.z + pose.rz * renderLane;

      // Exact racing-line tangent heading + smooth deviation steering yaw (zero crabbing through apexes!)
      const arcScale = Math.max(0.45, Math.min(1.55, 1 - renderLane * pose.signedCurvature));
      const lineSlope = car.inPitLane || car.speedKmh < 1 ? 0 : pose.racingLineSlope * mergeEase;
      const lineTangentYaw = -Math.atan2(lineSlope, arcScale);
      const totalSteerYaw = Math.max(
        -0.34,
        Math.min(0.34, lineTangentYaw + latStep.steerYawOffset)
      );
      const desiredHeading =
        pose.heading + (incOverlay.isSpinning ? 0 : totalSteerYaw) + incOverlay.yawOffset;
      const prevYaw = yawMapRef.current.get(car.driverId);
      const yawDampRate = incOverlay.isSpinning
        ? 1 - Math.exp(-clampedDt * 18)
        : 1 - Math.exp(-clampedDt * 11.5 * Math.max(1, Math.min(2.8, activeSpeed * 0.8)));
      const carHeading =
        prevYaw === undefined
          ? desiredHeading
          : car.dnf && car.speedKmh < 1
            ? lerpAngle(prevYaw, desiredHeading, 1 - Math.exp(-clampedDt * 6))
            : lerpAngle(prevYaw, desiredHeading, yawDampRate);
      yawMapRef.current.set(car.driverId, carHeading);

      // Trigger GPU-instanced titanium sparks & tire/engine smoke plumes for active incidents
      const fx = fxHandleRef.current;
      if (fx && car.incident) {
        const inc = car.incident;
        const lastBurst = incidentBurstRef.current.get(car.driverId);
        if (lastBurst !== inc.startedAt) {
          incidentBurstRef.current.set(car.driverId, inc.startedAt);
          if (inc.kind === 'CRASH') {
            fx.emitSparks(cx, cy + 0.15, cz, 26);
            fx.emitSmoke(cx, cy + 0.2, cz, 12, true);
          } else if (inc.kind === 'CONTACT') {
            fx.emitSparks(cx, cy + 0.12, cz, 18);
          } else if (inc.kind === 'SPIN') {
            fx.emitSmoke(cx, cy + 0.1, cz, 10, false);
          } else if (inc.kind === 'LOCKUP') {
            fx.emitSmoke(cx, cy + 0.08, cz, 8, false);
          }
        } else if (emitPeriodicSmoke) {
          const age = state.elapsedTime - inc.startedAt;
          if (inc.kind === 'CRASH' && age < 60) {
            fx.emitSmoke(cx, cy + 0.28, cz, age < inc.durationSec ? 3 : 1, true);
            if (age < inc.durationSec * 0.7) fx.emitSparks(cx, cy + 0.1, cz, 4);
          } else if ((inc.kind === 'SPIN' || inc.kind === 'LOCKUP') && age < inc.durationSec * 0.7) {
            fx.emitSmoke(cx, cy + 0.1, cz, 2, false);
          }
        }
      }

      const carPitch = -pose.slopePitch + smoothPitch;
      const carRoll = pose.bankAngle + smoothRoll;

      posVec.set(cx, cy, cz);
      euler.set(carPitch, carHeading, carRoll, 'YXZ');
      quat.setFromEuler(euler);
      carMat.compose(posVec, quat, scaleVec);

      // 1. Grounded Dark AO Contact Shadow lying 100% flush with 3D hills & banked corners
      roadEuler.set(-pose.slopePitch, carHeading, pose.bankAngle, 'YXZ');
      roadQuat.setFromEuler(roadEuler);
      subQuat.copy(roadQuat).multiply(flatPlaneQuat);
      subPos.set(cx, surfaceY + 0.098, cz);
      finalMat.compose(subPos, subQuat, shadowScaleVec);
      shadowsRef.current.setMatrixAt(i, finalMat);

      const isSelected = car.driverId === selectedRef.current;
      if (isSelected && highlightRef.current) {
        const pulse = 1 + Math.sin(clock.elapsedTime * 5) * 0.05;
        highlightRef.current.position.set(cx, surfaceY + 0.108, cz);
        highlightRef.current.quaternion.copy(subQuat);
        highlightRef.current.scale.set(pulse, pulse, 1);
      }

      // Render the selected driver using the 69.8K-tri Hero RB22 GLB with 100% crisp sponsor decals!
      const useHeroMesh = isSelected && heroGroupRef.current !== null;
      if (useHeroMesh && heroGroupRef.current) {
        heroGroupRef.current.visible = true;
        heroGroupRef.current.position.set(cx, surfaceY + 0.082, cz);
        heroGroupRef.current.quaternion.copy(quat);
      }

      if (useHeroMesh) continue;

      cullSphere.center.set(cx, cy, cz);
      if (!frustum.intersectsSphere(cullSphere)) continue;

      // 2. Instanced Driver Helmet + Mirrored Visor for visible rival cars (Hero car includes its own driver)
      if (helmetsRef.current && visorsRef.current) {
        finalMat.multiplyMatrices(carMat, helmetLocalMat);
        helmetsRef.current.setMatrixAt(riderCount, finalMat);
        colorTmp.set(car.teamAccent);
        helmetsRef.current.setColorAt(riderCount, colorTmp);

        finalMat.multiplyMatrices(carMat, visorLocalMat);
        visorsRef.current.setMatrixAt(riderCount, finalMat);
        riderCount++;
      }

      const blink = state.trackWetness > 20 && Math.sin(clock.elapsedTime * 11 + i) > 0;

      // 3. Rival chassis: near LOD (55K tris) close to camera, far LOD (21K tris) beyond farLodDistance
      const dx = cx - camPos.x;
      const dy = cy - camPos.y;
      const dz = cz - camPos.z;
      // Own model when loaded, else the RB22 in team colours (group 0).
      const gi = groupIndexByTeam.get(car.teamId) ?? 0;
      const group = groups[gi];
      const useFar = group.near.length === 0 || dx * dx + dy * dy + dz * dz > farSq;
      const entries = useFar ? group.far : group.near;
      const groupMeshes = groupRefs.current[gi];
      if (!groupMeshes) continue;
      const refs = useFar ? groupMeshes.far : groupMeshes.near;
      const slot = useFar ? farCounts[gi]++ : nearCounts[gi]++;

      for (let m = 0; m < entries.length; m++) {
        const inst = refs[m];
        if (!inst) continue;
        const entry = entries[m];
        finalMat.multiplyMatrices(carMat, entry.worldMatrix);
        inst.setMatrixAt(slot, finalMat);

        if (entry.colorRole === 'paint') {
          colorTmp.set(car.teamColor);
          inst.setColorAt(slot, colorTmp);
        } else if (entry.colorRole === 'accent') {
          colorTmp.set(car.teamAccent);
          inst.setColorAt(slot, colorTmp);
        } else if (entry.colorRole === 'led') {
          colorTmp.set(car.overrideActive ? '#38bdf8' : blink ? '#ff1e1e' : '#b91c1c');
          inst.setColorAt(slot, colorTmp);
        }
      }
    }

    shadowsRef.current.instanceMatrix.needsUpdate = true;
    if (helmetsRef.current) {
      helmetsRef.current.count = riderCount;
      helmetsRef.current.visible = riderCount > 0;
      helmetsRef.current.instanceMatrix.needsUpdate = true;
      if (helmetsRef.current.instanceColor) helmetsRef.current.instanceColor.needsUpdate = true;
    }
    if (visorsRef.current) {
      visorsRef.current.count = riderCount;
      visorsRef.current.visible = riderCount > 0;
      visorsRef.current.instanceMatrix.needsUpdate = true;
    }
    const flush = (refs: Array<THREE.InstancedMesh | null>, n: number, count: number) => {
      for (let m = 0; m < n; m++) {
        const inst = refs[m];
        if (!inst) continue;
        inst.count = count;
        // Hidden meshes skip program/uniform setup entirely, not just the zero-instance draw.
        inst.visible = count > 0;
        if (count === 0) continue;
        inst.instanceMatrix.needsUpdate = true;
        if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
      }
    };
    for (let gi = 0; gi < groups.length; gi++) {
      const groupMeshes = groupRefs.current[gi];
      if (!groupMeshes) continue;
      flush(groupMeshes.near, groups[gi].near.length, nearCounts[gi]);
      flush(groupMeshes.far, groups[gi].far.length, farCounts[gi]);
    }

    // 3D Pit Exit Projection beacon
    const proj = state.pitProjections[selectedRef.current];
    if (pitGhostRef.current) {
      if (proj) {
        const gp = sampleHighResPose(samples, proj.predictedLapProgress);
        pitGhostRef.current.visible = true;
        pitGhostRef.current.position.set(
          gp.x,
          gp.y + 1.15 + Math.sin(clock.elapsedTime * 4) * 0.25,
          gp.z
        );
        (pitGhostRef.current.material as THREE.MeshBasicMaterial).color.set(
          proj.inTraffic ? '#f97316' : '#22c55e'
        );
      } else {
        pitGhostRef.current.visible = false;
      }
    }
  });

  return (
    <group>
      {/* Grounded AO Contact Shadows under all 20 cars */}
      <instancedMesh frustumCulled={false} ref={shadowsRef} args={[undefined, undefined, 20]}>
        <planeGeometry args={[1, 1]} />
        <meshBasicMaterial map={shadowTex} transparent depthWrite={false} opacity={0.82} />
      </instancedMesh>

      {/* Hero Selected Car: 69.8K-tri RB22 with 100% crisp Oracle/Red Bull/Honda/Pirelli sponsors & 16x anisotropy */}
      <SilentPropBoundary>
        <Suspense fallback={null}>
          <group ref={heroGroupRef} visible={false} userData={{ cleanSkip: true }}>
            <RB22CarModel
              team={selectedTeam}
              compound="MEDIUM"
              scale={CAR_SCALE}
              showDriver
              castShadow={effectiveShadows}
              modelVariant="hero"
            />
          </group>
        </Suspense>
      </SilentPropBoundary>

      {/* Glossy Driver Helmets & Mirrored Visors for the 19 rival cars */}
      <instancedMesh
        castShadow={effectiveShadows}
        frustumCulled={false}
        ref={helmetsRef}
        args={[undefined, undefined, 20]}
      >
        <sphereGeometry args={[0.155, 14, 10]} />
        <meshStandardMaterial roughness={0.14} metalness={0.4} envMapIntensity={1.55} />
      </instancedMesh>
      <instancedMesh frustumCulled={false} ref={visorsRef} args={[undefined, undefined, 20]}>
        <sphereGeometry args={[0.145, 12, 8, 0, Math.PI * 2, Math.PI * 0.25, Math.PI * 0.45]} />
        <meshStandardMaterial color="#0b1220" roughness={0.06} metalness={0.92} envMapIntensity={1.9} />
      </instancedMesh>

      {/* Rival cars: one set of instanced meshes per model group (near LOD close to the camera, far LOD beyond) */}
      {groups.map((group, gi) => (
        // cleanSkip: cars keep their real paint and sponsors in the "Limpio" style too.
        <group key={group.key} userData={{ cleanSkip: true }}>
          {group.near.map((entry, idx) => (
            <instancedMesh
              key={entry.key}
              castShadow={effectiveShadows}
              receiveShadow={effectiveShadows}
              frustumCulled={false}
              visible={false}
              ref={(el) => {
                const slots = (groupRefs.current[gi] ??= { near: [], far: [] });
                slots.near[idx] = el;
              }}
              args={[entry.geometry, entry.material, 20]}
            />
          ))}
          {/* Distant rivals: shadow casters only (receiving is invisible at range) */}
          {group.far.map((entry, idx) => (
            <instancedMesh
              key={entry.key}
              castShadow={effectiveShadows}
              frustumCulled={false}
              visible={false}
              ref={(el) => {
                const slots = (groupRefs.current[gi] ??= { near: [], far: [] });
                slots.far[idx] = el;
              }}
              args={[entry.geometry, entry.material, 20]}
            />
          ))}
        </group>
      ))}

      {/* Subtle Selection Halo */}
      <mesh ref={highlightRef} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[1.65, 1.95, 36]} />
        <meshBasicMaterial color="#ffffff" transparent opacity={0.55} side={THREE.DoubleSide} />
      </mesh>

      {/* 3D Pit Exit Projection Beacon */}
      <mesh ref={pitGhostRef} visible={false}>
        <octahedronGeometry args={[0.95, 0]} />
        <meshBasicMaterial color="#22c55e" wireframe />
      </mesh>

      {/* GPU-Instanced Titanium Sparks & Tyre/Engine Smoke for Contacts, Lockups, Spins & Crashes */}
      <IncidentEffects handleRef={fxHandleRef} />
    </group>
  );
}
