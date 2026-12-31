import { useFrame, useThree } from '@react-three/fiber';
import { Suspense, useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { findTeam } from '../../../domain/roster/roster';
import type { CircuitDefinition, DriverDefinition, Roster, SimSpeed } from '../../../domain/types';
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
import { evaluateDnfRecovery, evaluateIncidentPose, stepTrajectoryHeading } from '../geometry/carKinematics';
import { clearMotionTrail, createMotionTrail, pushTrail, trailReference, type MotionTrail } from '../geometry/motionTrail';
import {
  splitAckermann,
  steerAngleFromMotion,
  WHEELBASE_MODEL_M,
  isWheelMaterialName,
  wheelSpinStep,
} from '../geometry/frontWheelSteer';
import { type HighResTrackSample, sampleHighResPose } from '../geometry/trackSamples';
import { CarLayout, smoothTotalProgress } from '../geometry/carLayout';
import { startMergeEase } from '../../../domain/race/startMerge';
import { renderHeadingRad, renderHoldMetres, renderLaneMetres } from '../geometry/renderHold';
import { IncidentEffects, type IncidentEffectsHandle } from './IncidentEffects';
import { getCarShadowTexture } from '../textures/proceduralTextures';
import { createRoadGlints, mirrorOffset } from './roadGlints';
import { getCircuitVisualTheme } from '../themes/circuitThemes';
import {
  type BodySpringState,
  createBodySpring,
  drawnLateralAccel,
  kickBodySpring,
  resetBodySpring,
  stepBodySpring,
} from '../geometry/carBodyDynamics';
import { applyCarReflections } from './carReflections';
import { createCarWheels, measureWheels, type WheelLayout } from './carWheels';
import {
  cockpitFit,
  commitDrivers,
  createDriverFigures,
  createDriverFigureTable,
  seatDriver,
} from '../../../shared/models/driverFigure';
import { drawNumberSheets, isNumberMaterial, NUMBER_SHEETS, pickSheetPerInstance, sheetTile } from '../../../shared/models/raceNumbers';
import { createLiveryPaint, createLiveryTable, LIVERY_ATTRIBUTE, roofCameraColor, type LiveryTable } from '../../../shared/models/teamLivery';
import { createRearLightFlares, rearLightIntensity } from './rearLightFlares';
import { createSkidMarks } from './skidMarks';
import { createTyreSpray, sprayStrength } from './tyreSpray';
import { createRide, kerbContact, type RideOffsets, type RideState, stepRide } from '../geometry/rideDynamics';
import { drawnCars } from './drawnCars';
import { carAudioFeed, carAudioMeta } from './carAudioFeed';

/** Tyre radius in car-model space (sidewalls span y ≈ 0 to 0.68). */
const WHEEL_RADIUS_MODEL = 0.34;
/**
 * Height of a car's origin (the bottom of its tyres) over the lane's surface line. The asphalt is
 * laid 0.08 above that line, so the tyres stand on it instead of hovering.
 */
const TYRE_CONTACT_Y = 0.082;
/** From the car's middle to the outer part of its tyres (world units). */
const WHEEL_LANE_M = 0.86 * CAR_SCALE;
/** Where the kerbs begin, from the centreline (see CircuitEnvironment). */
const KERB_EDGE_M = { street: 4.2, permanent: 5.0 } as const;
/** Lane (m from the centreline) beyond which a wheel is off the swept line and raises dust. */
const DUSTY_LANE_M = 4.35;
/** How quickly the drawn front wheels settle on a new steering angle (1/s). */
const STEER_EASE_RATE = 5;

/** Tyre contact points in car-model space (RB22: wheels at x ±0.78, axles at z ±1.95). */
const WHEELS: ReadonlyArray<readonly [string, number, number, number]> = [
  [':fl', 0.78, 1.95, 1],
  [':fr', -0.78, 1.95, 1],
  [':rl', 0.78, -1.95, 1],
  [':rr', -0.78, -1.95, 1],
];


interface RB22LodMeshEntry {
  key: string;
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
  instArgs: [THREE.BufferGeometry, THREE.Material, number];
  worldMatrix: THREE.Matrix4;
  colorRole: 'paint' | 'accent' | 'led' | 'number' | 'static';
  /** Row of the number sheet for each driver (`number` meshes only). */
  sheetRow?: ReadonlyMap<string, number>;
}

/** The drivers who share a team's own car model. */
interface TeamCrew {
  teamId: string;
  drivers: ReadonlyArray<DriverDefinition>;
}

const UP = new THREE.Vector3(0, 1, 0);
const initializedInstMeshes = new WeakSet<THREE.Object3D>();
const INIT_WHITE = new THREE.Color('#ffffff');
const INIT_ZERO_MAT = new THREE.Matrix4().makeScale(0, 0, 0);
/** Shallow copy (shared buffers) with room for each instance's team and driver. */
function withLiverySlots(source: THREE.BufferGeometry): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  geo.setIndex(source.index);
  for (const [name, attr] of Object.entries(source.attributes)) geo.setAttribute(name, attr);
  geo.setAttribute(
    LIVERY_ATTRIBUTE,
    new THREE.InstancedBufferAttribute(new Float32Array(20 * 2), 2).setUsage(THREE.DynamicDrawUsage)
  );
  return geo;
}

const rb22EntriesCache = new WeakMap<THREE.Object3D, Map<string, RB22LodMeshEntry[]>>();

function initInstancedMeshOnce(el: THREE.InstancedMesh, preallocateColor: boolean): void {
  if (initializedInstMeshes.has(el)) return;
  initializedInstMeshes.add(el);
  el.count = 0;
  el.visible = false;
  for (let k = 0; k < 20; k++) {
    el.setMatrixAt(k, INIT_ZERO_MAT);
    if (preallocateColor) el.setColorAt(k, INIT_WHITE);
  }
  el.instanceMatrix.needsUpdate = true;
  if (preallocateColor && el.instanceColor) el.instanceColor.needsUpdate = true;
}

/** One family of instanced car meshes: a model (near + far LOD) shared by one or more teams. */
interface CarModelGroup {
  key: string;
  near: RB22LodMeshEntry[];
  far: RB22LodMeshEntry[];
  /** Where the shared wheels go on this model. */
  wheels: WheelLayout | null;
}

/**
 * Flattens a car GLB into per-mesh instancing entries.
 * - `tint`: the RB22 paint gets the painted liveries (team and driver come from a per-instance
 *   attribute) and the trim takes the team accent, for teams without a model of their own.
 * - `livery`: every material is kept as authored (real livery and sponsors); only the rear
 *   light is recoloured, and decals get a depth offset.
 * The model's own wheels are left out: carWheels.ts draws round ones for every car.
 */
function buildRB22Entries(
  scene: THREE.Object3D,
  maxAniso: number,
  keyPrefix: string,
  mode: 'tint' | 'livery' = 'tint',
  liveries: LiveryTable | null = null,
  crew: TeamCrew | null = null
): RB22LodMeshEntry[] {
  const tint = mode === 'tint' && liveries !== null;
  scene.updateMatrixWorld(true);
  const entries: RB22LodMeshEntry[] = [];

  scene.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh) || !obj.geometry) return;
    const origMat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
    const matName = origMat?.name ?? '';
    if (isWheelMaterialName(matName)) return;
    // Red Bull's sponsors and number stay on Red Bull's cars.
    if (tint && isDecalMaterial(matName)) return;

    let colorRole: RB22LodMeshEntry['colorRole'] = 'static';
    let material: THREE.Material;
    let sheetRow: Map<string, number> | undefined;

    if (tint && liveries && matName === 'redbull_paint.007') {
      colorRole = 'paint';
      material = createLiveryPaint(liveries, obj.matrixWorld);
    } else if (matName === 'redbull_color.005') {
      colorRole = 'accent';
      material = new THREE.MeshPhysicalMaterial({
        color: '#ffffff',
        roughness: 0.16,
        metalness: 0.48,
        clearcoat: 0.85,
        clearcoatRoughness: 0.08,
      });
    } else if (matName === 'rear_light_2.007') {
      colorRole = 'led';
      material = new THREE.MeshBasicMaterial({ color: '#ffffff', toneMapped: false });
    } else {
      const clonedMat = (origMat as THREE.MeshStandardMaterial).clone();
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
      const sheet = crew ? NUMBER_SHEETS[crew.teamId] : undefined;
      if (crew && sheet && clonedMat.map && isNumberMaterial(matName)) {
        const sheets = drawNumberSheets(clonedMat.map, sheet, crew.drivers);
        if (sheets) {
          sheets.anisotropy = maxAniso;
          clonedMat.map = sheets;
          pickSheetPerInstance(clonedMat, LIVERY_ATTRIBUTE, crew.drivers.length, sheetTile(obj.geometry.getAttribute('uv')));
          colorRole = 'number';
          sheetRow = new Map(crew.drivers.map((d, i) => [d.id, i]));
        }
      }
      material = clonedMat;
    }

    const geometry = colorRole === 'paint' || colorRole === 'number' ? withLiverySlots(obj.geometry) : obj.geometry;
    entries.push({
      key: `${keyPrefix}${obj.name}_${entries.length}`,
      geometry,
      material,
      instArgs: [geometry, material, 20],
      worldMatrix: obj.matrixWorld.clone(),
      colorRole,
      sheetRow,
    });
  });

  return entries;
}

/** Frees what `buildRB22Entries` made itself; textures and shared buffers belong to the GLB. */
function disposeEntries(entries: RB22LodMeshEntry[]): void {
  for (const e of entries) e.material.dispose();
}

function getCachedRB22Entries(
  scene: THREE.Object3D,
  maxAniso: number,
  keyPrefix: string,
  mode: 'livery',
  crew: TeamCrew | null = null
): RB22LodMeshEntry[] {
  let byKey = rb22EntriesCache.get(scene);
  if (!byKey) {
    byKey = new Map();
    rb22EntriesCache.set(scene, byKey);
  }
  const cacheKey = `${maxAniso}:${keyPrefix}:${mode}:${crew ? crew.drivers.map((d) => `${d.id}/${d.name}/${d.number}`).join('|') : ''}`;
  let entries = byKey.get(cacheKey);
  if (!entries) {
    entries = buildRB22Entries(scene, maxAniso, keyPrefix, mode, null, crew);
    byKey.set(cacheKey, entries);
  }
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
  showPointer = false,
  sprayPuffs = 240,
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
  /** Marks the selected car with a small pointer (the TV cameras, where it can be far away). */
  showPointer?: boolean;
  /** Puffs of water and dust alive at once. */
  sprayPuffs?: number;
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

  const selectedDriver = useMemo(
    () => roster.drivers.find((d) => d.id === selectedDriverId),
    [selectedDriverId, roster]
  );
  const selectedTeam = useMemo(() => {
    const drv = selectedDriver;
    return drv ? findTeam(roster, drv.teamId) : (roster.teams.find((t) => t.id === 'redbull') ?? roster.teams[0]);
  }, [selectedDriver, roster]);

  const trackLength = useMemo(() => {
    const n = samples.length;
    if (n < 2) return 1400;
    return samples[n - 1].arcDist + Math.hypot(samples[0].x - samples[n - 1].x, samples[0].z - samples[n - 1].z);
  }, [samples]);

  const liveries = useMemo(() => createLiveryTable(roster.teams, roster.drivers), [roster]);
  useEffect(() => () => liveries.dispose(), [liveries]);
  const lodEntries = useMemo(
    () => (lodGltf ? buildRB22Entries(lodGltf.scene, maxAniso, 'near_', 'tint', liveries) : []),
    [lodGltf, maxAniso, liveries]
  );
  const farEntries = useMemo(
    () => buildRB22Entries(farGltf.scene, maxAniso, 'far_', 'tint', liveries),
    [farGltf.scene, maxAniso, liveries]
  );
  useEffect(() => () => disposeEntries(lodEntries), [lodEntries]);
  useEffect(() => () => disposeEntries(farEntries), [farEntries]);

  // Red Bull rivals keep the RB22's own livery instead of a flat team tint.
  const redBullCrew = useMemo<TeamCrew>(
    () => ({ teamId: 'redbull', drivers: roster.drivers.filter((d) => d.teamId === 'redbull') }),
    [roster]
  );
  const lodLiveryEntries = useMemo(
    () => (lodGltf ? getCachedRB22Entries(lodGltf.scene, maxAniso, 'rbnear_', 'livery', redBullCrew) : []),
    [lodGltf, maxAniso, redBullCrew]
  );
  const farLiveryEntries = useMemo(
    () => getCachedRB22Entries(farGltf.scene, maxAniso, 'rbfar_', 'livery', redBullCrew),
    [farGltf.scene, maxAniso, redBullCrew]
  );
  // Teams with their own model (real livery); each appears once its far LOD has loaded.
  const teamModels = useTeamCarModelsWhenReady();
  const teamGroups = useMemo(() => {
    const list: CarModelGroup[] = [];
    for (const teamId of Object.keys(TEAM_CAR_MODELS)) {
      const loaded = teamModels[teamId];
      if (!loaded?.far) continue;
      const crew: TeamCrew = { teamId, drivers: roster.drivers.filter((d) => d.teamId === teamId) };
      list.push({
        key: teamId,
        near: loaded.near ? getCachedRB22Entries(loaded.near.scene, maxAniso, `${teamId}near_`, 'livery', crew) : [],
        far: getCachedRB22Entries(loaded.far.scene, maxAniso, `${teamId}far_`, 'livery', crew),
        wheels: measureWheels(loaded.far.scene),
      });
    }
    return list;
  }, [teamModels, maxAniso, roster]);

  const rb22Wheels = useMemo(() => measureWheels(farGltf.scene), [farGltf.scene]);
  const wheels = useMemo(() => createCarWheels(maxAniso, effectiveShadows), [maxAniso, effectiveShadows]);
  useEffect(() => () => wheels.dispose(), [wheels]);

  /** Group 0 is the team-tinted RB22 (fallback for every team); group 1 is Red Bull's livery. */
  const groups = useMemo<CarModelGroup[]>(
    () => [
      { key: 'rb22', near: lodEntries, far: farEntries, wheels: rb22Wheels },
      { key: 'redbull', near: lodLiveryEntries, far: farLiveryEntries, wheels: rb22Wheels },
      ...teamGroups,
    ],
    [lodEntries, farEntries, lodLiveryEntries, farLiveryEntries, teamGroups, rb22Wheels]
  );
  const groupIndexByTeam = useMemo(() => {
    const m = new Map<string, number>();
    groups.forEach((g, i) => {
      if (i > 0) m.set(g.key, i);
    });
    return m;
  }, [groups]);

  const heroGroupRef = useRef<THREE.Group | null>(null);
  /** Per model group (keyed by group.key so async team GLB loading never shifts indices). */
  const groupRefs = useRef(
    new Map<string, { near: Array<THREE.InstancedMesh | null>; far: Array<THREE.InstancedMesh | null> }>()
  );
  const nearCountsRef = useRef<number[]>([]);
  const farCountsRef = useRef<number[]>([]);
  const shadowsRef = useRef<THREE.InstancedMesh | null>(null);
  const highlightRef = useRef<THREE.Mesh | null>(null);
  /** Ride of each car on its springs: aero squat, bumps and kerbs. */
  const rideMapRef = useRef(new Map<string, RideState>());
  const ride = useMemo<RideOffsets>(() => ({ heave: 0, pitch: 0, roll: 0 }), []);
  const pitGhostRef = useRef<THREE.Mesh | null>(null);

  useEffect(() => {
    if (heroGroupRef.current && !initializedInstMeshes.has(heroGroupRef.current)) {
      initializedInstMeshes.add(heroGroupRef.current);
      heroGroupRef.current.visible = false;
    }
  }, []);

  const selectedRef = useRef(selectedDriverId);
  selectedRef.current = selectedDriverId;
  const showPointerRef = useRef(showPointer);
  showPointerRef.current = showPointer;
  const speedRef = useRef<SimSpeed>(simSpeed);
  speedRef.current = simSpeed;

  const prevSpeedMapRef = useRef(new Map<string, number>());
  const bodyMapRef = useRef(new Map<string, BodySpringState>());
  /** Last drawn position and heading per car, to measure the motion actually shown. */
  const drawnMapRef = useRef(new Map<string, { x: number; z: number; heading: number; poseHeading: number }>());
  /** Positions over the last sim tick, to read each car's direction of travel without tick ripple. */
  const trailMapRef = useRef(new Map<string, MotionTrail>());
  const trailRef = useMemo(() => ({ x: 0, z: 0, poseHeading: 0, heading: 0 }), []);
  /** Smoothed front-wheel steering angle per car (rad). */
  const steerMapRef = useRef(new Map<string, number>());
  const selectedPosRef = useRef<{ x: number; z: number; valid: boolean }>({ x: 0, z: 0, valid: false });
  const joltSeenRef = useRef(new Map<string, number>());
  const yawMapRef = useRef(new Map<string, number>());
  const relYawMapRef = useRef(new Map<string, number>());
  /** Last chosen LOD bucket per car (true = far) for ±6 m hysteresis. */
  const lodFarMapRef = useRef(new Map<string, boolean>());
  /** Tracks last emitted incident timestamp per car so initial spark/smoke burst fires once. */
  const incidentBurstRef = useRef(new Map<string, number>());
  const sparkCooldownRef = useRef(new Map<string, number>());
  const lockupCooldownRef = useRef(new Map<string, number>());
  const heroSteerAnglesRef = useRef<{
    flAngle: number;
    frAngle: number;
    spin: number;
    groundFix: THREE.Matrix4 | null;
  }>({ flAngle: 0, frAngle: 0, spin: 0, groundFix: null });
  const heroGroundFix = useMemo(() => new THREE.Matrix4(), []);
  /** Road-plane pose of the car (no body pitch/roll): the wheels live here. */
  const groundMat = useMemo(() => new THREE.Matrix4(), []);
  const groundQuat = useMemo(() => new THREE.Quaternion(), []);
  const groundEuler = useMemo(() => new THREE.Euler(), []);
  const fixQuat = useMemo(() => new THREE.Quaternion(), []);
  const fixPos = useMemo(() => new THREE.Vector3(), []);
  const unitScale = useMemo(() => new THREE.Vector3(1, 1, 1), []);
  const fixTmp = useMemo(() => new THREE.Matrix4(), []);
  /** Accumulated wheel roll angle per car (rad). */
  const wheelSpinMapRef = useRef(new Map<string, number>());
  const smokeEmitAccumRef = useRef(0);
  const lastRaceIdRef = useRef<string | null>(null);
  const fxHandleRef = useRef<IncidentEffectsHandle | null>(null);
  const rawInRef = useRef<number[]>([]);
  const simLaneInRef = useRef<Array<number | undefined>>([]);
  const simDevInRef = useRef<Array<number | undefined>>([]);

  const carMat = useMemo(() => new THREE.Matrix4(), []);
  const finalMat = useMemo(() => new THREE.Matrix4(), []);
  const frustum = useMemo(() => new THREE.Frustum(), []);
  const projScreen = useMemo(() => new THREE.Matrix4(), []);
  const cullSphere = useMemo(() => new THREE.Sphere(new THREE.Vector3(), 9.0), []);
  const farLodSqRef = useRef(farLodDistance * farLodDistance);
  farLodSqRef.current = farLodDistance * farLodDistance;
  const posVec = useMemo(() => new THREE.Vector3(), []);
  const flareVec = useMemo(() => new THREE.Vector3(), []);
  // HDR colours (above 1) so the bloom pass picks the glow up.
  const flareRed = useMemo(() => new THREE.Color(3.4, 0.22, 0.12), []);
  const flareBlue = useMemo(() => new THREE.Color(0.35, 1.3, 2.6), []);
  const scaleVec = useMemo(() => new THREE.Vector3(CAR_SCALE, CAR_SCALE, CAR_SCALE), []);
  const dynScaleVec = useMemo(() => new THREE.Vector3(CAR_SCALE, CAR_SCALE, CAR_SCALE), []);
  const shadowScaleVec = useMemo(
    () => new THREE.Vector3(3.1 * CAR_SCALE, 7.4 * CAR_SCALE, 1),
    []
  );
  const dynShadowScaleVec = useMemo(
    () => new THREE.Vector3(3.1 * CAR_SCALE, 7.4 * CAR_SCALE, 1),
    []
  );
  const zeroMat = useMemo(() => new THREE.Matrix4().makeScale(0, 0, 0), []);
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

  const worldPerReal = trackLength / Math.max(1, circuit.lengthKm * 1000);
  useEffect(() => {
    carAudioMeta.worldPerReal = worldPerReal;
  }, [worldPerReal]);
  const spray = useMemo(() => createTyreSpray(sprayPuffs), [sprayPuffs]);
  useEffect(() => () => spray.dispose(), [spray]);
  /** Mirror images on a wet road: the rain lights and the cars themselves. */
  const glints = useMemo(() => ({ light: createRoadGlints(22, 'light'), shade: createRoadGlints(22, 'shade') }), []);
  useEffect(
    () => () => {
      glints.light.dispose();
      glints.shade.dispose();
    },
    [glints]
  );
  const glintQuat = useMemo(() => new THREE.Quaternion(), []);
  const glintYaw = useMemo(() => new THREE.Quaternion(), []);
  const glintScale = useMemo(() => new THREE.Vector3(), []);
  const glintShade = useMemo(() => new THREE.Color('#05070a'), []);
  /** Seconds of spray each car still owes (it leaves puffs at a steady rate, not per frame). */
  const sprayDebtRef = useRef(new Map<string, number>());
  const launchDebtRef = useRef(new Map<string, number>());
  const launchSideRef = useRef(0);
  /** Brake disc heat per car, 0 (cold) to 1 (glowing). */
  const brakeHeatRef = useRef(new Map<string, number>());
  const skids = useMemo(() => createSkidMarks(900), []);
  useEffect(() => () => skids.dispose(), [skids]);
  /** A short front-wheel lock under braking (no incident): mark one wheel until `until`. */
  const lockupMarkRef = useRef(new Map<string, { until: number; side: number }>());
  const wheelVec = useMemo(() => new THREE.Vector3(), []);
  const sprayTurnRef = useRef(0);
  const layTyreMarks = (
    car: (typeof simClient.latestFrame & object)['cars'][number],
    carMat: THREE.Matrix4,
    roadY: number,
    clockT: number,
    raceT: number,
    visScale: number,
    cx: number,
    cz: number,
    rx: number,
    rz: number,
    launching: boolean
  ) => {
    const inc = car.incident;
    const age = inc ? raceT - inc.startedAt : 0;
    const lock = lockupMarkRef.current.get(car.driverId);
    let front = 0;
    let rear = 0;
    let onlySide = 0;
    if (visScale > 0.5 && car.speedKmh > 15 && !car.inPitLane) {
      if (inc?.kind === 'LOCKUP' && age < inc.durationSec * 0.6) front = 0.9;
      else if (inc?.kind === 'SPIN' && age < inc.durationSec * 0.75) {
        rear = 1;
        front = 0.6;
      } else if (inc?.kind === 'CRASH' && age < inc.durationSec * 0.6) {
        rear = 1;
        front = 1;
      } else if (lock && clockT < lock.until) {
        front = 0.7;
        onlySide = lock.side;
      } else if (launching && car.speedKmh < 90) {
        // Two black lines out of the grid slot.
        rear = 0.5 * (1 - car.speedKmh / 90);
      }
    }
    const width = 0.3 * CAR_SCALE;
    for (const [suffix, lx, lz, strength] of WHEELS) {
      const key = car.driverId + suffix;
      const level = lz > 0 ? front : rear;
      if (level <= 0) {
        skids.lift(key);
        continue;
      }
      wheelVec.set(lx, 0, lz).applyMatrix4(carMat);
      // A single locked front wheel is the inside one: the side the lock-up puff came from.
      if (onlySide !== 0 && lz > 0) {
        const lateral = (wheelVec.x - cx) * rx + (wheelVec.z - cz) * rz;
        if (Math.sign(lateral) !== onlySide) {
          skids.lift(key);
          continue;
        }
      }
      skids.mark(key, wheelVec.x, roadY, wheelVec.z, width, level * strength);
    }
  };
  const flares = useMemo(() => createRearLightFlares(21, 1.1), []);
  useEffect(() => () => flares.dispose(), [flares]);
  const ledLitRef = useRef<boolean[]>([]);
  /** Rear LED position in car-model space (from the RB22's rain-light mesh). */
  const ledLocal = useMemo(() => {
    const led = farEntries.find((e) => e.colorRole === 'led');
    const v = new THREE.Vector3();
    if (!led) return v.set(0, 0.35, -2.3);
    led.geometry.computeBoundingBox();
    led.geometry.boundingBox!.getCenter(v);
    v.applyMatrix4(led.worldMatrix);
    // Nudge it just behind the lens so the car body does not depth-clip the glow.
    v.z += Math.sign(v.z || -1) * 0.06;
    return v;
  }, [farEntries]);

  const kerbEdge = isStreet ? KERB_EDGE_M.street : KERB_EDGE_M.permanent;
  const layout = useMemo(
    () =>
      new CarLayout({
        samples,
        trackLength,
        isStreet,
        circuitLengthKm: circuit.lengthKm,
        driverLineBias,
      }),
    [samples, trackLength, isStreet, circuit.lengthKm, driverLineBias]
  );

  const roofCameras = useMemo(
    () => new Map(roster.drivers.map((d) => [d.id, roofCameraColor(d.id, roster.drivers)])),
    [roster.drivers]
  );
  const figures = useMemo(() => createDriverFigureTable(roster.drivers, roster.teams), [roster]);
  const riders = useMemo(() => {
    const mesh = createDriverFigures(figures, 20);
    mesh.castShadow = effectiveShadows;
    return mesh;
  }, [figures, effectiveShadows]);
  useEffect(() => () => figures.material.dispose(), [figures]);
  useEffect(() => () => void riders.dispose(), [riders]);
  /** Every bodywork material of the rival cars, to give them their own sky reflections. */
  const carMaterials = useMemo(() => {
    const set = new Set<THREE.Material>();
    for (const g of groups) for (const e of [...g.near, ...g.far]) set.add(e.material);
    return set;
  }, [groups]);

  useFrame(({ clock, camera, scene }, delta) => {
    const state = simClient.latestFrame;
    if (!state || !shadowsRef.current || samples.length === 0) return;
    applyCarReflections(carMaterials, scene.environment, state.trackWetness / 100);
    wheels.begin(scene.environment, state.trackWetness / 100);
    applyCarReflections([figures.material], scene.environment, state.trackWetness / 100);

    // Reset per-car kinematics cleanly when a new race loads
    if (lastRaceIdRef.current !== state.raceId) {
      lastRaceIdRef.current = state.raceId;
      prevSpeedMapRef.current.clear();
      wheelSpinMapRef.current.clear();
      for (const b of bodyMapRef.current.values()) resetBodySpring(b);
      drawnMapRef.current.clear();
      trailMapRef.current.clear();
      steerMapRef.current.clear();
      carAudioFeed.clear();
      rideMapRef.current.clear();
      drawnCars.clear();
      lockupMarkRef.current.clear();
      skids.clear();
      spray.clear();
      sprayDebtRef.current.clear();
      launchDebtRef.current.clear();
      brakeHeatRef.current.clear();
      joltSeenRef.current.clear();
      yawMapRef.current.clear();
      relYawMapRef.current.clear();
      lodFarMapRef.current.clear();
      incidentBurstRef.current.clear();
      sparkCooldownRef.current.clear();
      lockupCooldownRef.current.clear();
      layout.reset();
      renderHoldMetres.clear();
      renderLaneMetres.clear();
      renderHeadingRad.clear();
    }

    // Real culling: only visible rivals are written (compacted into slots 0..k-1) and
    // `count` is trimmed, so off-screen cars cost zero vertices instead of scale-0 draws.
    camera.updateMatrixWorld();
    projScreen.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    frustum.setFromProjectionMatrix(projScreen);
    const camPos = camera.position;
    // A long lens brings far cars close: detail follows how big they look, not where they are.
    const lensShrink =
      camera instanceof THREE.PerspectiveCamera
        ? Math.min(1.2, Math.tan((camera.fov * Math.PI) / 360) / Math.tan((45 * Math.PI) / 360))
        : 1;
    const launchWindow =
      state.lightsOutAt !== undefined &&
      state.elapsedTime > state.lightsOutAt &&
      state.elapsedTime < state.lightsOutAt + 6 &&
      state.trackWetness < 30;
    const farSq = farLodSqRef.current;
    const nearCounts = nearCountsRef.current;
    const farCounts = farCountsRef.current;
    nearCounts.length = groups.length;
    farCounts.length = groups.length;
    nearCounts.fill(0);
    farCounts.fill(0);
    let riderCount = 0;
    let flareCount = 0;
    let shadeCount = 0;
    let lightCount = 0;
    /** 0 on a dry or merely damp road, 1 once water stands on it. */
    const roadWet = THREE.MathUtils.smoothstep(state.trackWetness / 100, 0.25, 0.8);

    const cars = state.cars;
    const clampedDt = Math.min(0.05, delta);
    const activeSpeed = speedRef.current;
    smokeEmitAccumRef.current += clampedDt;
    const emitPeriodicSmoke = smokeEmitAccumRef.current >= 0.085;
    if (emitPeriodicSmoke) smokeEmitAccumRef.current = 0;

    // Sync interpolation clock once so all 20 cars and the camera sample the exact same instant.
    simClient.syncRenderClock();

    // Where each car sits: racing line, overtakes, spacing, sideways inertia, hold-back.
    const rawIn = rawInRef.current;
    const simLaneIn = simLaneInRef.current;
    const simDevIn = simDevInRef.current;
    rawIn.length = cars.length;
    simLaneIn.length = cars.length;
    simDevIn.length = cars.length;
    for (let i = 0; i < cars.length; i++) {
      const id = cars[i].driverId;
      rawIn[i] = simClient.renderLapProgress(id) ?? cars[i].lapProgress;
      simLaneIn[i] = simClient.renderLane(id) ?? cars[i].simLane;
      simDevIn[i] = simClient.renderDev(id) ?? cars[i].simDev;
    }
    const { rawProgs, holds, lanes: actualLanes, steerYaws } = layout.step(
      cars,
      rawIn,
      clampedDt,
      activeSpeed,
      state.elapsedTime,
      simLaneIn,
      simDevIn
    );
    for (let i = 0; i < cars.length; i++) renderHoldMetres.set(cars[i].driverId, holds[i]);
    selectedPosRef.current.valid = false;
    const selIdx = cars.findIndex((c) => c.driverId === selectedRef.current);
    if (selIdx >= 0) {
      let sp = rawProgs[selIdx] - holds[selIdx] / trackLength;
      if (sp < 0) sp += 1;
      const spose = sampleHighResPose(samples, sp);
      selectedPosRef.current.x = spose.x + spose.rx * actualLanes[selIdx];
      selectedPosRef.current.z = spose.z + spose.rz * actualLanes[selIdx];
      selectedPosRef.current.valid = true;
    }

    for (let i = 0; i < cars.length; i++) {
      const car = cars[i];
      const isSelected = car.driverId === selectedRef.current;

      // Marshals clear retired (DNF) cars behind the barrier so stranded cars do not stay parked roadside
      const dnfRecovery = evaluateDnfRecovery(state.elapsedTime, car.incident, car.dnf);
      if (dnfRecovery.removed || car.inGarage) {
        drawnMapRef.current.delete(car.driverId);
        const gone = carAudioFeed.get(car.driverId);
        if (gone) gone.active = false;
        shadowsRef.current.setMatrixAt(i, zeroMat);
        if (isSelected) {
          if (heroGroupRef.current) heroGroupRef.current.visible = false;
          if (highlightRef.current) highlightRef.current.visible = false;
        }
        continue;
      }

      let smoothProg = rawProgs[i] - holds[i] / trackLength;
      if (smoothProg < 0) smoothProg += 1;
      const pose = sampleHighResPose(samples, smoothProg);
      const actualLane = actualLanes[i];
      const mergeEase = startMergeEase(layout.startMerge, smoothTotalProgress(car, rawProgs[i]) * trackLength);

      const prevSpd = prevSpeedMapRef.current.get(car.driverId) ?? car.speedKmh;
      const smoothSpd = prevSpd + (car.speedKmh - prevSpd) * (1 - Math.exp(-clampedDt * 6));
      prevSpeedMapRef.current.set(car.driverId, smoothSpd);
      const accel = (smoothSpd - prevSpd) / Math.max(0.008, clampedDt);
      // Real m/s²: time-lapse speeds change the sim speed faster per rendered second.
      const longAccel = accel / 3.6 / Math.max(1, activeSpeed);

      // Apply physical incident trajectory overlay (contact wobble, lockup wide, spin, or crash slide-off)
      const incOverlay = evaluateIncidentPose(state.elapsedTime, car.incident, actualLane);
      const renderLane =
        (incOverlay.overrideLane !== null
          ? incOverlay.overrideLane
          : actualLane + incOverlay.laneOffset) + dnfRecovery.pullOutOffset;
      renderLaneMetres.set(car.driverId, renderLane);

      const surfaceY = pose.y - renderLane * Math.sin(pose.bankAngle);
      const cx = pose.x + pose.rx * renderLane;
      const cy = surfaceY + TYRE_CONTACT_Y;
      const cz = pose.z + pose.rz * renderLane;

      const drawn = drawnMapRef.current.get(car.driverId);
      // Direction of travel measured across one sim tick, not one frame (see motionTrail.ts).
      let trail = trailMapRef.current.get(car.driverId);
      if (!trail) {
        trail = createMotionTrail();
        trailMapRef.current.set(car.driverId, trail);
      }
      if (drawn && Math.hypot(cx - drawn.x, cz - drawn.z) > 40) clearMotionTrail(trail);
      const hasTrail = activeSpeed > 0 && trailReference(trail, clampedDt, trailRef);
      const dxDrawn = hasTrail ? cx - trailRef.x : undefined;
      const dzDrawn = hasTrail ? cz - trailRef.z : undefined;
      // Align car nose to actual 3D displacement vector while smoothing only track-relative yaw
      // (eliminates hairpin heading lag and double-counting with racingLineSlope).
      const arcScale = Math.max(0.45, Math.min(1.55, 1 - renderLane * pose.signedCurvature));
      const lineSlope = car.inPitLane || car.speedKmh < 1 ? 0 : pose.racingLineSlope * mergeEase;
      const lineTangentYaw = -Math.atan2(lineSlope, arcScale);
      const headingStep = stepTrajectoryHeading({
        poseHeading: pose.heading,
        prevPoseHeading: hasTrail ? trailRef.poseHeading : undefined,
        signedCurvature: pose.signedCurvature,
        lineTangentYaw,
        devSteerYaw: steerYaws[i],
        dx: dxDrawn,
        dz: dzDrawn,
        prevRelYaw: relYawMapRef.current.get(car.driverId),
        prevWorldYaw: yawMapRef.current.get(car.driverId),
        speedKmh: car.speedKmh,
        dtSec: clampedDt,
        simSpeed: activeSpeed,
        isSpinning: incOverlay.isSpinning,
        incidentYawOffset: incOverlay.yawOffset,
        inPitLane: car.inPitLane,
        isDnf: car.dnf,
      });
      const carHeading = headingStep.carHeading;
      yawMapRef.current.set(car.driverId, carHeading);
      relYawMapRef.current.set(car.driverId, headingStep.relYaw);
      renderHeadingRad.set(car.driverId, carHeading);
      if (activeSpeed > 0) pushTrail(trail, cx, cz, pose.heading, carHeading);

      // Sprung chassis driven by the motion actually drawn (as in slop-newyork's traffic):
      // speed change → squat/dive, speed × nose turn rate → lean, impacts → a jolt.
      let body = bodyMapRef.current.get(car.driverId);
      if (!body) {
        body = createBodySpring();
        bodyMapRef.current.set(car.driverId, body);
      }
      // Drawn velocity (world units per rendered second), for effects that carry momentum.
      let carVx = 0;
      let carVz = 0;
      let spinAngle = wheelSpinMapRef.current.get(car.driverId) ?? (i * 0.37) % (Math.PI * 2);
      if (drawn && clampedDt > 0 && activeSpeed > 0) {
        const vx = (cx - drawn.x) / clampedDt;
        const vz = (cz - drawn.z) / clampedDt;
        if (vx * vx + vz * vz < 200 * 200) {
          carVx = vx;
          carVz = vz;
          // Roll the wheels by the ground actually covered on screen (slop-newyork).
          spinAngle =
            (spinAngle +
              wheelSpinStep(
                Math.hypot(vx, vz) * clampedDt,
                WHEEL_RADIUS_MODEL * CAR_SCALE,
                car.speedKmh / 330
              )) %
            (Math.PI * 2);
        }
      }
      wheelSpinMapRef.current.set(car.driverId, spinAngle);
      let audio = carAudioFeed.get(car.driverId);
      if (!audio) {
        audio = { x: 0, y: 0, z: 0, vx: 0, vz: 0, climb: 0, camber: 0, speedKmh: 0, longAccel: 0, active: true };
        carAudioFeed.set(car.driverId, audio);
      }
      audio.x = cx;
      audio.y = cy;
      audio.z = cz;
      audio.vx = carVx;
      audio.vz = carVz;
      audio.climb = Math.tan(pose.slopePitch);
      audio.camber = Math.tan(pose.bankAngle);
      audio.speedKmh = car.speedKmh;
      // After the flag the finishers still drive a cool-down lap: keep them alive.
      const movingPhase =
        state.status === 'RACING' || (state.status === 'FINISHED' && car.coolDown !== undefined);
      audio.longAccel = movingPhase && !car.dnf ? longAccel : 0;
      audio.active = !car.dnf;
      const racingNow = movingPhase && !car.dnf;
      // Front wheels follow the arc the car is actually drawn on, eased so they never flicker.
      let steerAngle = steerMapRef.current.get(car.driverId) ?? 0;
      if (activeSpeed > 0) {
        let steerTarget: number | null = 0;
        if (racingNow && !incOverlay.isSpinning && hasTrail) {
          const dYawSteer = Math.atan2(
            Math.sin(carHeading - trailRef.heading),
            Math.cos(carHeading - trailRef.heading)
          );
          steerTarget = steerAngleFromMotion(
            dYawSteer,
            Math.hypot(cx - trailRef.x, cz - trailRef.z),
            WHEELBASE_MODEL_M * CAR_SCALE
          );
        }
        if (steerTarget !== null) {
          steerAngle += (steerTarget - steerAngle) * (1 - Math.exp(-clampedDt * STEER_EASE_RATE));
        }
        steerMapRef.current.set(car.driverId, steerAngle);
      }
      const rivalSteer = splitAckermann(steerAngle);
      const bodyLive = racingNow && !incOverlay.isSpinning;
      let latAccel = 0;
      if (drawn && bodyLive) {
        const moved = Math.hypot(cx - drawn.x, cz - drawn.z);
        // A jump (pit exit, race reset) is not motion.
        if (moved < 40) {
          const dYaw = Math.atan2(
            Math.sin(carHeading - drawn.heading),
            Math.cos(carHeading - drawn.heading)
          );
          latAccel = drawnLateralAccel(
            dYaw / clampedDt,
            moved / clampedDt,
            car.speedKmh / 3.6,
            worldPerReal
          );
        }
      }
      if (drawn) {
        drawn.x = cx;
        drawn.z = cz;
        drawn.heading = carHeading;
        drawn.poseHeading = pose.heading;
      } else {
        drawnMapRef.current.set(car.driverId, { x: cx, z: cz, heading: carHeading, poseHeading: pose.heading });
      }
      const inc = car.incident;
      if (inc && joltSeenRef.current.get(car.driverId) !== inc.startedAt) {
        joltSeenRef.current.set(car.driverId, inc.startedAt);
        const strength =
          inc.kind === 'CRASH' ? 2.4 : inc.kind === 'CONTACT' ? 1.3 : inc.kind === 'SPIN' ? 0.9 : 0.6;
        // The car is pushed toward `side`, so the blow comes from the other side.
        kickBodySpring(body, inc.kind === 'LOCKUP' ? 1 : 0.4, inc.kind === 'LOCKUP' ? 0 : -inc.side, strength);
      }
      if (activeSpeed > 0) {
        stepBodySpring(body, bodyLive ? longAccel : 0, latAccel, clampedDt);
      }

      // Trigger GPU-instanced titanium sparks & tire/engine smoke plumes for active incidents
      const fx = fxHandleRef.current;
      if (fx && car.incident) {
        const inc = car.incident;
        const lastBurst = incidentBurstRef.current.get(car.driverId);
        if (lastBurst !== inc.startedAt) {
          incidentBurstRef.current.set(car.driverId, inc.startedAt);
          if (inc.kind === 'CRASH') {
            fx.emitSparks(cx, cy + 0.15, cz, 26, carVx, carVz);
            fx.emitSmoke(cx, cy + 0.2, cz, 12, true, carVx, carVz);
          } else if (inc.kind === 'CONTACT') {
            fx.emitSparks(cx, cy + 0.12, cz, 18, carVx, carVz);
          } else if (inc.kind === 'SPIN') {
            fx.emitSmoke(cx, cy + 0.1, cz, 10, false, carVx, carVz);
          } else if (inc.kind === 'LOCKUP') {
            fx.emitSmoke(cx, cy + 0.08, cz, 8, false, carVx, carVz);
          }
        } else if (emitPeriodicSmoke) {
          const age = state.elapsedTime - inc.startedAt;
          if (inc.kind === 'CRASH' && age < 12) {
            fx.emitSmoke(cx, cy + 0.28, cz, age < inc.durationSec ? 3 : 1, true, carVx, carVz);
            if (age < inc.durationSec * 0.7) fx.emitSparks(cx, cy + 0.1, cz, 4, carVx, carVz);
          } else if ((inc.kind === 'SPIN' || inc.kind === 'LOCKUP') && age < inc.durationSec * 0.7) {
            fx.emitSmoke(cx, cy + 0.1, cz, 2, false, carVx, carVz);
          }
        }
      } else if (fx && state.status === 'RACING' && !car.inPitLane && !car.dnf) {
        const dxCam = cx - camPos.x;
        const dzCam = cz - camPos.z;
        const nearCam = isSelected || (dxCam * dxCam + dzCam * dzCam) * lensShrink * lensShrink < 65 * 65;
        if (nearCam) {
          const backX = -Math.sin(carHeading);
          const backZ = -Math.cos(carHeading);
          const nowT = clock.elapsedTime;

          // Titanium plank sparks under high-speed aero compression, duels, or Override bursts
          const highLoad =
            Math.abs(pose.signedCurvature) > 0.006 ||
            car.overrideActive ||
            Boolean(car.passTargetId) ||
            Math.abs(pose.slopePitch) > 0.025;
          if (car.speedKmh > 255 && highLoad && state.trackWetness < 30 && nowT >= (sparkCooldownRef.current.get(car.driverId) ?? 0)) {
            fx.emitPlankSparks(
              cx + backX * 1.65,
              surfaceY + 0.06,
              cz + backZ * 1.65,
              backX,
              backZ,
              car.overrideActive ? 9 : 5,
              carVx,
              carVz
            );
            sparkCooldownRef.current.set(car.driverId, nowT + (car.overrideActive ? 0.065 : 0.11));
          }

          // Brief white tyre-smoke puff on hard braking into corners (especially divebombs or worn tyres)
          // A late lunge that is not going to stick locks up even on a gentler stop.
          const overcooked = car.duel !== undefined && !car.duel.win && car.duel.style !== 'OUTSIDE';
          const hardBraking = pose.racingLineSignal < -0.55 && accel < (overcooked ? -70 : -115);
          const lockupProne = overcooked || car.passStyle === 'DIVEBOMB' || car.tyreWear > 42 || isSelected;
          if (hardBraking && lockupProne && nowT >= (lockupCooldownRef.current.get(car.driverId) ?? 0)) {
            const innerSign = pose.signedCurvature >= 0 ? 1 : -1;
            lockupMarkRef.current.set(car.driverId, {
              until: nowT + 0.45,
              side: innerSign,
            });
            lockupCooldownRef.current.set(
              car.driverId,
              nowT + (car.passStyle === 'DIVEBOMB' ? 3.2 : 5.5)
            );
          }
          // Leaving the grid: the rear tyres spin up in smoke, more on a poor getaway.
          if (launchWindow && car.speedKmh > 1 && car.speedKmh < 105 && activeSpeed > 0) {
            const spin = Math.min(1, Math.max(0.3, (1.12 - (car.launchGrip ?? 1)) * 2.4)) * (1 - car.speedKmh / 105);
            let owed = (launchDebtRef.current.get(car.driverId) ?? 0) + clampedDt * 16 * (0.4 + spin);
            while (owed >= 1) {
              owed -= 1;
              const side = launchSideRef.current++ % 2 === 0 ? 0.6 : -0.6;
              fx.emitLaunchSmoke(
                cx + backX * 1.3 + pose.rx * side,
                surfaceY,
                cz + backZ * 1.3 + pose.rz * side,
                carVx,
                carVz,
                spin
              );
            }
            launchDebtRef.current.set(car.driverId, owed);
          }
          // The locked tyre trails smoke for as long as it slides, laid along the road it covers.
          const lock = lockupMarkRef.current.get(car.driverId);
          if (lock && nowT < lock.until && activeSpeed > 0) {
            fx.emitLockupSmoke(
              cx - backX * 1.28 + pose.rx * (lock.side * 0.55),
              surfaceY + 0.08,
              cz - backZ * 1.28 + pose.rz * (lock.side * 0.55),
              carVx,
              carVz,
              clampedDt
            );
          }
        }
      }

      // Water in the rain, dust when a wheel runs off the swept line.
      if (activeSpeed > 0 && racingNow && !car.inPitLane) {
        const dCam = Math.hypot(cx - camPos.x, cz - camPos.z) * lensShrink;
        const water = sprayStrength(state.trackWetness / 100, car.speedKmh);
        const offLine = Math.abs(renderLane) - DUSTY_LANE_M;
        const dusty = water === 0 && offLine > 0 && car.speedKmh > 90 && !isStreet;
        if (dCam < 120 && (water > 0 || dusty)) {
          let owed = (sprayDebtRef.current.get(car.driverId) ?? 0) + clampedDt * (water > 0 ? 52 : 26);
          for (; owed >= 1; owed--) {
            // Rear wheels in turn; the third puff rises from the diffuser.
            const slot = sprayTurnRef.current++ % 3;
            const lx = dusty ? Math.sign(renderLane) * -0.78 : slot === 0 ? 0.78 : slot === 1 ? -0.78 : 0;
            wheelVec.set(lx, 0, slot === 2 && !dusty ? -2.5 : -2.1).applyAxisAngle(UP, carHeading);
            if (water > 0) {
              spray.emit('WATER', cx + wheelVec.x * CAR_SCALE, surfaceY + 0.2, cz + wheelVec.z * CAR_SCALE, carVx, carVz, water);
            } else {
              spray.emit('DUST', cx + wheelVec.x * CAR_SCALE, surfaceY + 0.12, cz + wheelVec.z * CAR_SCALE, carVx, carVz, Math.min(1, 0.35 + offLine * 0.8));
            }
          }
          sprayDebtRef.current.set(car.driverId, owed);
        }
      }

      // Carbon discs glow within a moment of hard braking and fade over the next straight.
      const heatWas = brakeHeatRef.current.get(car.driverId) ?? 0;
      const biting = racingNow ? Math.max(0, Math.min(1, (-longAccel - 9) / 24)) : 0;
      const brakeHeat =
        activeSpeed > 0
          ? heatWas + (biting - heatWas) * (1 - Math.exp(-clampedDt * activeSpeed * (biting > heatWas ? 4.5 : 0.9)))
          : heatWas;
      brakeHeatRef.current.set(car.driverId, brakeHeat);

      let rideState = rideMapRef.current.get(car.driverId);
      if (!rideState) {
        rideState = createRide(i + 1);
        rideMapRef.current.set(car.driverId, rideState);
      }
      const under = samples[Math.floor(smoothProg * samples.length) % samples.length];
      const onKerb = car.inPitLane
        ? 0
        : kerbContact(renderLane, kerbEdge, WHEEL_LANE_M, under.kerbWeightL, under.kerbWeightR);
      stepRide(rideState, racingNow ? car.speedKmh : 0, onKerb, activeSpeed > 0 ? clampedDt : 0, ride);

      const carPitch = -pose.slopePitch + body.pitch + ride.pitch;
      // The car's own +x is the track's −right side, so a lift on the +lane side rolls negative.
      const carRoll = pose.bankAngle + body.roll - ride.roll;
      const heave = ride.heave * CAR_SCALE;
      const visScale = dnfRecovery.scale;
      dynScaleVec.copy(scaleVec).multiplyScalar(visScale);
      dynShadowScaleVec.set(
        shadowScaleVec.x * visScale,
        shadowScaleVec.y * visScale,
        1
      );

      posVec.set(cx, cy + heave, cz);
      euler.set(carPitch, carHeading, carRoll, 'YXZ');
      quat.setFromEuler(euler);
      carMat.compose(posVec, quat, dynScaleVec);
      // Wheels are unsprung: they follow the road plane while the body above pitches and rolls.
      groundEuler.set(-pose.slopePitch, carHeading, pose.bankAngle, 'YXZ');
      groundQuat.setFromEuler(groundEuler);
      posVec.y = cy;
      groundMat.compose(posVec, groundQuat, dynScaleVec);
      let drawnCar = drawnCars.get(car.driverId);
      if (!drawnCar) {
        drawnCar = { position: new THREE.Vector3(), quaternion: new THREE.Quaternion() };
        drawnCars.set(car.driverId, drawnCar);
      }
      drawnCar.position.set(cx, cy + heave, cz);
      drawnCar.quaternion.copy(quat);

      // Rubber laid by locked or sliding tyres.
      layTyreMarks(car, carMat, surfaceY + 0.096, clock.elapsedTime, state.elapsedTime, visScale, cx, cz, pose.rx, pose.rz, launchWindow);

      // Rear LED glow (rain light / harvest flash) as an additive flare sprite.
      const ledI = car.inPitLane
        ? 0
        : rearLightIntensity({
            wetness: state.trackWetness,
            longAccel: bodyLive ? longAccel : 0,
            timeSec: clock.elapsedTime,
            phase: i * 1.7,
          });
      ledLitRef.current[i] = ledI > 0.3;
      if (ledI > 0 && visScale > 0.5) {
        flareVec.copy(ledLocal).applyMatrix4(carMat);
        cullSphere.center.copy(flareVec);
        if (frustum.intersectsSphere(cullSphere)) {
          flares.set(
            flareCount++,
            flareVec.x,
            flareVec.y,
            flareVec.z,
            car.overrideActive ? flareBlue : flareRed,
            // A distant beacon, not a ball of light on the car right in front of the camera.
            ledI * THREE.MathUtils.clamp((flareVec.distanceTo(camPos) - 3) / 26, 0.16, 1)
          );
        }
      }

      // 1. Grounded Dark AO Contact Shadow lying 100% flush with 3D hills & banked corners
      roadEuler.set(-pose.slopePitch, carHeading, pose.bankAngle, 'YXZ');
      roadQuat.setFromEuler(roadEuler);

      // On a wet road the car and its rain light show again, upside down, between it and the
      // camera. The image of a point slides towards the viewer the lower the camera sits.
      if (roadWet > 0 && visScale > 0.5 && !car.inPitLane) {
        const toCamX = camPos.x - cx;
        const toCamZ = camPos.z - cz;
        const ground = Math.hypot(toCamX, toCamZ);
        const camHeight = camPos.y - surfaceY;
        if (ground > 4 && ground < 220 && camHeight > 0.4) {
          const ux = toCamX / ground;
          const uz = toCamZ / ground;
          glintYaw.setFromAxisAngle(UP, Math.atan2(ux, uz) - carHeading);
          glintQuat.copy(roadQuat).multiply(glintYaw).multiply(flatPlaneQuat);
          // The body: as wide as the car looks from there, as long as its roll hoop reaches.
          const side = Math.abs(ux * Math.cos(carHeading) - uz * Math.sin(carHeading));
          const reach = Math.min(9, mirrorOffset(0.95 * CAR_SCALE, camHeight, ground));
          const width = (1.9 + 3.4 * side) * CAR_SCALE;
          subPos.set(cx + ux * reach * 0.5, surfaceY + 0.1, cz + uz * reach * 0.5);
          finalMat.compose(subPos, glintQuat, glintScale.set(width * 1.25, (reach + 2.2 * CAR_SCALE) * 1.3, 1));
          glints.shade.set(shadeCount++, finalMat, glintShade, 0.5 * roadWet);
          if (ledI > 0.3) {
            const drop = flareVec.y - surfaceY;
            const slide = mirrorOffset(drop, camHeight, ground);
            const streak = THREE.MathUtils.clamp(slide * 3 + 0.8, 1.2, 7);
            subPos.set(flareVec.x + ux * (slide + streak * 0.18), surfaceY + 0.102, flareVec.z + uz * (slide + streak * 0.18));
            finalMat.compose(subPos, glintQuat, glintScale.set(0.6, streak, 1));
            glints.light.set(lightCount++, finalMat, car.overrideActive ? flareBlue : flareRed, 0.17 * roadWet * ledI);
          }
        }
      }
      subQuat.copy(roadQuat).multiply(flatPlaneQuat);
      subPos.set(cx, surfaceY + 0.098, cz);
      finalMat.compose(subPos, subQuat, dynShadowScaleVec);
      shadowsRef.current.setMatrixAt(i, finalMat);

      if (isSelected && highlightRef.current) {
        // A small pointer over the car, only when it is far enough to need finding.
        const eye = Math.hypot(cx - camPos.x, cy - camPos.y, cz - camPos.z);
        // On a long lens a far car fills the picture and needs no arrow, as on TV.
        const seenAt = eye * lensShrink;
        highlightRef.current.visible = showPointerRef.current && !car.dnf && seenAt > 34;
        highlightRef.current.position.set(cx, cy + 1.75 + Math.sin(clock.elapsedTime * 3) * 0.06, cz);
        highlightRef.current.rotation.set(Math.PI, clock.elapsedTime * 0.9, 0);
        highlightRef.current.scale.setScalar(Math.min(2, Math.max(0.7, seenAt / 30)));
      }

      // Render the selected driver using the 69.8K-tri Hero RB22 GLB with 100% crisp sponsor decals!
      const useHeroMesh = isSelected && heroGroupRef.current !== null;
      if (useHeroMesh && heroGroupRef.current) {
        heroGroupRef.current.visible = true;
        heroGroupRef.current.position.set(cx, cy + heave - 0.032 * CAR_SCALE, cz);
        heroGroupRef.current.quaternion.copy(quat);
        heroGroupRef.current.scale.setScalar(visScale);

        heroSteerAnglesRef.current.spin = spinAngle;
        // ground pose × inverse body pose, about the hero's own origin.
        fixPos.copy(heroGroupRef.current.position);
        fixQuat.copy(quat).invert().premultiply(groundQuat);
        fixTmp.makeTranslation(-fixPos.x, -fixPos.y, -fixPos.z);
        // The wheels stay on the road while the body rises and falls over them.
        fixPos.y -= heave;
        heroGroundFix.compose(fixPos, fixQuat, unitScale);
        heroGroundFix.multiply(fixTmp);
        heroSteerAnglesRef.current.groundFix = heroGroundFix;
        heroSteerAnglesRef.current.flAngle = rivalSteer.flAngle;
        heroSteerAnglesRef.current.frAngle = rivalSteer.frAngle;
      }

      const gi = groupIndexByTeam.get(car.teamId) ?? 0;
      const group = groups[gi];
      const drawWheels = (detail: 'near' | 'far', ownRim: boolean) => {
        if (!group.wheels) return;
        wheels.add({
          ground: groundMat,
          layout: group.wheels,
          spin: spinAngle,
          flAngle: rivalSteer.flAngle,
          frAngle: rivalSteer.frAngle,
          compound: car.compound,
          speedKmh: car.speedKmh,
          detail,
          ownRim,
          brakeHeat,
        });
      };
      if (useHeroMesh) {
        drawWheels('near', true);
        continue;
      }

      const dx = cx - camPos.x;
      const dy = cy - camPos.y;
      const dz = cz - camPos.z;
      const distSq = dx * dx + dy * dy + dz * dz;
      const lookSq = distSq * lensShrink * lensShrink;

      // Never cull a rival sweeping close beside the camera or the selected car (onboard/chase/trackside cuts).
      const selPos = selectedPosRef.current;
      const nearHero =
        selPos.valid && (cx - selPos.x) ** 2 + (cz - selPos.z) ** 2 < 45 * 45;
      if (distSq >= 45 * 45 && !nearHero) {
        cullSphere.center.set(cx, cy, cz);
        if (!frustum.intersectsSphere(cullSphere)) continue;
      }

      // 2. The driver (the selected car brings its own)
      seatDriver(riders, riderCount++, carMat, figures, car.driverId, cockpitFit(car.teamId, gi > 1));

      const blink = ledLitRef.current[i];

      // 3. Rival chassis: near LOD (55K tris) close to camera, far LOD (21K tris) beyond farLodDistance
      // Own model when loaded, else the RB22 in team colours (group 0).
      const groupMeshes = groupRefs.current.get(group.key);
      if (!groupMeshes) continue;
      const farDist = Math.sqrt(farSq);
      const toFarSq = (farDist + 6) * (farDist + 6);
      const toNearSq = Math.max(10, farDist - 6) ** 2;
      const nearReady = group.near.length > 0 && Boolean(groupMeshes.near[0]);
      let useFar: boolean;
      if (!nearReady) {
        useFar = true;
      } else {
        const prevFar = lodFarMapRef.current.get(car.driverId);
        useFar =
          prevFar === undefined
            ? lookSq > farSq
            : prevFar
              ? lookSq > toNearSq
              : lookSq > toFarSq;
      }
      lodFarMapRef.current.set(car.driverId, useFar);
      drawWheels(useFar ? 'far' : 'near', false);
      const entries = useFar ? group.far : group.near;
      const refs = useFar ? groupMeshes.far : groupMeshes.near;
      const slot = useFar ? farCounts[gi]++ : nearCounts[gi]++;

      for (let m = 0; m < entries.length; m++) {
        const inst = refs[m];
        if (!inst) continue;
        const entry = entries[m];
        finalMat.multiplyMatrices(carMat, entry.worldMatrix);
        inst.setMatrixAt(slot, finalMat);

        if (entry.colorRole === 'paint') {
          (inst.geometry.getAttribute(LIVERY_ATTRIBUTE) as THREE.InstancedBufferAttribute).setXY(
            slot,
            liveries.teamIndex(car.teamId),
            liveries.driverIndex(car.driverId)
          );
        } else if (entry.colorRole === 'number') {
          (inst.geometry.getAttribute(LIVERY_ATTRIBUTE) as THREE.InstancedBufferAttribute).setX(
            slot,
            entry.sheetRow?.get(car.driverId) ?? 0
          );
        } else if (entry.colorRole === 'accent') {
          colorTmp.set(roofCameras.get(car.driverId) ?? car.teamAccent);
          inst.setColorAt(slot, colorTmp);
        } else if (entry.colorRole === 'led') {
          colorTmp.set(car.overrideActive ? '#38bdf8' : blink ? '#ff1e1e' : '#b91c1c');
          inst.setColorAt(slot, colorTmp);
        }
      }
    }

    flares.commit(flareCount);
    glints.shade.commit(shadeCount);
    glints.light.commit(lightCount);
    spray.step(activeSpeed > 0 ? clampedDt : 0, camera);
    wheels.commit();
    shadowsRef.current.instanceMatrix.needsUpdate = true;
    commitDrivers(riders, riderCount);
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
        const livery = inst.geometry.getAttribute(LIVERY_ATTRIBUTE);
        if (livery) livery.needsUpdate = true;
      }
    };
    for (let gi = 0; gi < groups.length; gi++) {
      const groupMeshes = groupRefs.current.get(groups[gi].key);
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
    // Before every other frame callback. The cars mount late (their model is loading), so by
    // order of mounting the camera would aim at where they were on the previous frame.
  }, -1);

  return (
    <group>
      {/* Grounded AO Contact Shadows under all 20 cars */}
      <instancedMesh frustumCulled={false} ref={shadowsRef} args={[undefined, undefined, 20]}>
        <planeGeometry args={[1, 1]} />
        <meshBasicMaterial map={shadowTex} transparent depthWrite={false} opacity={0.94} />
      </instancedMesh>

      {/* Hero Selected Car: 69.8K-tri RB22 with 100% crisp Oracle/Red Bull/Honda/Pirelli sponsors & 16x anisotropy */}
      <SilentPropBoundary>
        <Suspense fallback={null}>
          <group ref={heroGroupRef} userData={{ cleanSkip: true }}>
            <RB22CarModel
              team={selectedTeam}
              compound="MEDIUM"
              scale={CAR_SCALE}
              showDriver
              castShadow={effectiveShadows}
              modelVariant="hero"
              driver={selectedDriver}
              roofCamera={roofCameras.get(selectedDriverId)}
              steerAnglesRef={heroSteerAnglesRef}
            />
          </group>
        </Suspense>
      </SilentPropBoundary>

      {/* Drivers of the 19 rival cars */}
      <primitive object={riders} />

      {/* Round, lettered wheels for all 20 cars */}
      <group userData={{ cleanSkip: true }}>
        <primitive object={wheels.group} />
      </group>

      {/* Rival cars: one set of instanced meshes per model group (near LOD close to the camera, far LOD beyond) */}
      {groups.map((group) => (
        // cleanSkip: cars keep their real paint and sponsors in the "Limpio" style too.
        <group key={group.key} userData={{ cleanSkip: true }}>
          {group.near.map((entry, idx) => (
            <instancedMesh
              key={entry.key}
              castShadow={effectiveShadows}
              receiveShadow={effectiveShadows}
              frustumCulled={false}
              ref={(el) => {
                if (el) initInstancedMeshOnce(el, entry.colorRole === 'accent' || entry.colorRole === 'led');
                let slots = groupRefs.current.get(group.key);
                if (!slots) {
                  slots = { near: [], far: [] };
                  groupRefs.current.set(group.key, slots);
                }
                slots.near[idx] = el;
              }}
              args={entry.instArgs}
            />
          ))}
          {/* Distant rivals: shadow casters only (receiving is invisible at range) */}
          {group.far.map((entry, idx) => (
            <instancedMesh
              key={entry.key}
              castShadow={effectiveShadows}
              frustumCulled={false}
              ref={(el) => {
                if (el) initInstancedMeshOnce(el, entry.colorRole === 'accent' || entry.colorRole === 'led');
                let slots = groupRefs.current.get(group.key);
                if (!slots) {
                  slots = { near: [], far: [] };
                  groupRefs.current.set(group.key, slots);
                }
                slots.far[idx] = el;
              }}
              args={entry.instArgs}
            />
          ))}
        </group>
      ))}

      {/* Pointer over the selected car in the TV cameras */}
      <mesh ref={highlightRef} visible={false}>
        <coneGeometry args={[0.16, 0.3, 4]} />
        <meshBasicMaterial color="#f8fafc" toneMapped={false} transparent opacity={0.8} />
      </mesh>

      {/* 3D Pit Exit Projection Beacon */}
      <mesh ref={pitGhostRef} visible={false}>
        <octahedronGeometry args={[0.95, 0]} />
        <meshBasicMaterial color="#22c55e" wireframe />
      </mesh>

      {/* Tyre marks from lock-ups, spins and crashes */}
      <primitive object={skids.mesh} />

      {/* Water and dust thrown up behind the cars */}
      <primitive object={spray.mesh} />

      {/* Additive glow on each car's rear LED (rain light, harvest flash) */}
      <primitive object={flares.points} />
      <primitive object={glints.shade.mesh} />
      <primitive object={glints.light.mesh} />

      {/* GPU-Instanced Titanium Sparks & Tyre/Engine Smoke for Contacts, Lockups, Spins & Crashes */}
      <IncidentEffects handleRef={fxHandleRef} />
    </group>
  );
}
