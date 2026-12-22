import { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame, useLoader, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { DriverDefinition, TeamDefinition, TyreCompound } from '../../domain/types';
import {
  extractSteerableFrontWheels,
  poseWheels,
  wheelSpinStep,
  type SteerableFrontWheels,
} from '../../features/track3d/geometry/frontWheelSteer';
import { cockpitFit, commitDrivers, createDriverFigures, createDriverFigureTable, seatDriver } from './driverFigure';
import { drawNumberSheets, isNumberMaterial, NUMBER_SHEETS } from './raceNumbers';
import { isDecalMaterial, teamCarModel } from './teamCarModels';
import { createLiveryPaint, createLiveryTable } from './teamLivery';
import { applyCarReflections } from '../../features/track3d/scene/carReflections';
import { createCarWheels, measureWheels } from '../../features/track3d/scene/carWheels';

/**
 * Car models the track suspends on, most important first: the light far LOD (shown for every
 * car until the detailed one arrives) and the selected car's hero model. The near LOD is loaded
 * without suspending by `useRB22LodGLTFWhenReady`.
 */
const TRACK_CAR_MODELS = ['/models/f1-2026-rb22-far.glb', '/models/f1-2026-rb22-hero.glb'] as const;

/**
 * Starts downloading and parsing the on-track car models right away, instead of when the 3D
 * scene first mounts its cars: the track used to appear several seconds before any car did.
 * index.html also `<link rel="preload">`s the far LOD so its download starts before this
 * bundle has even been parsed. Safe to call repeatedly (useLoader caches by URL).
 */
export function preloadTrackCarModels(): void {
  for (const url of TRACK_CAR_MODELS) {
    useLoader.preload(GLTFLoader, url, (loader) => {
      loader.setMeshoptDecoder(MeshoptDecoder);
    });
  }
}

/**
 * Shared loader hook for the real 280K-triangle Sketchfab F1 2026 model (`f1-2026-rb22.glb`).
 * Credit: "2026 Redbull RB22" by Tyler_Dave (Sketchfab), licensed under CC BY 4.0.
 * Uses Three.js built-in MeshoptDecoder (EXT_meshopt_compression + EXT_texture_webp).
 */
export function useRB22GLTF() {
  return useLoader(GLTFLoader, '/models/f1-2026-rb22.glb', (loader) => {
    loader.setMeshoptDecoder(MeshoptDecoder);
  });
}

/**
 * Shared loader hook for the 69.8K-triangle normal-preserving Hero track RB22 (`f1-2026-rb22-hero.glb`)
 * keeping 100% of artist sponsor decals (Oracle, Red Bull, Honda, Pirelli) intact at 4x faster mobile GPU cost.
 */
export function useRB22HeroGLTF() {
  return useLoader(GLTFLoader, '/models/f1-2026-rb22-hero.glb', (loader) => {
    loader.setMeshoptDecoder(MeshoptDecoder);
  });
}

/**
 * Shared loader hook for the smooth-normal track LOD of the real RB22 model
 * (`f1-2026-rb22-lod.glb`), used via GPU InstancedMesh for rival cars on track at 60 FPS.
 * Derived from "2026 Redbull RB22" by Tyler_Dave (Sketchfab), licensed under CC BY 4.0.
 */
export function useRB22LodGLTF() {
  return useLoader(GLTFLoader, '/models/f1-2026-rb22-lod.glb', (loader) => {
    loader.setMeshoptDecoder(MeshoptDecoder);
  });
}

/**
 * Non-suspending variant of `useRB22LodGLTF`: returns null until the near LOD has loaded.
 * Lets the track show every car with the light far LOD (~0.5 MB) straight away and swap in the
 * detailed model when its ~1.2 MB download finishes, instead of showing no cars meanwhile.
 */
export function useRB22LodGLTFWhenReady() {
  const [gltf, setGltf] = useState<ReturnType<typeof useRB22LodGLTF> | null>(null);
  useEffect(() => {
    let alive = true;
    const loader = new GLTFLoader();
    loader.setMeshoptDecoder(MeshoptDecoder);
    loader.loadAsync('/models/f1-2026-rb22-lod.glb').then(
      (g) => {
        if (alive) setGltf(g as ReturnType<typeof useRB22LodGLTF>);
      },
      () => undefined // offline / failed: keep the far LOD for everyone
    );
    return () => {
      alive = false;
    };
  }, []);
  return gltf;
}

/**
 * Far LOD of the RB22 (`f1-2026-rb22-far.glb`, ~21K tris, 512px textures) for rival cars far
 * from the camera. Generated from the track LOD with gltf-transform weld + simplify + resize.
 * Derived from "2026 Redbull RB22" by Tyler_Dave (Sketchfab), licensed under CC BY 4.0.
 */
export function useRB22FarGLTF() {
  return useLoader(GLTFLoader, '/models/f1-2026-rb22-far.glb', (loader) => {
    loader.setMeshoptDecoder(MeshoptDecoder);
  });
}

export interface RB22CarInstanceProps {
  team: TeamDefinition;
  compound: TyreCompound;
  aeroMode?: 'Z' | 'X';
  wetMode?: boolean;
  scale?: number;
  showDriver?: boolean;
  castShadow?: boolean;
  modelVariant?: 'showroom' | 'hero';
  /** Whose number the car carries (painted liveries only). */
  driver?: DriverDefinition;
  /** Colour of the camera over the airbox (RB22 bodywork only); the team's accent if not given. */
  roofCamera?: string;
  /** Showrooms only: air or road speed the wheels turn at (km/h). */
  wheelSpeedKmh?: number;
  /** Live Ackermann front-wheel steering angles (rad) mutated per frame by RacingCars. */
  steerAnglesRef?: React.MutableRefObject<{
    flAngle: number;
    frAngle: number;
    spin?: number;
    /** World-space correction that keeps the wheels on the road while the body pitches and rolls. */
    groundFix?: THREE.Matrix4 | null;
  }>;
}

function applyCrispTextureFiltering(mat: THREE.Material, maxAniso: number) {
  if (!(mat instanceof THREE.MeshStandardMaterial)) return;
  const maps = [mat.map, mat.normalMap, mat.roughnessMap, mat.metalnessMap, mat.aoMap];
  for (const tex of maps) {
    if (!tex) continue;
    tex.anisotropy = maxAniso;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.needsUpdate = true;
  }
}

/**
 * Renders the real artist-sculpted F1 2026 GLB (`f1-2026-rb22.glb` in Showroom, `f1-2026-rb22-hero.glb` on track) with:
 * - Authentic Red Bull RB22 livery & ALL crisp sponsor decals (16x anisotropy) when team is `redbull`
 * - Dynamic metallic clearcoat team repaint + accent trim for all other 9 F1 2026 teams
 * - Dynamic FIA Rear Rain / 350kW Override LED glow
 * - Optional driver helmet & mirrored visor inside the cockpit for on-track realism
 */
export function RB22CarModel(props: RB22CarInstanceProps) {
  // Teams with their own model show their real livery; the rest get the RB22 in team colours.
  return teamCarModel(props.team.id) ? <TeamCarModel {...props} /> : <RB22PaintedCarModel {...props} />;
}

function RB22PaintedCarModel({
  team,
  compound,
  aeroMode = 'Z',
  wetMode = false,
  scale = 1,
  showDriver = false,
  castShadow = false,
  modelVariant = 'showroom',
  driver,
  roofCamera,
  wheelSpeedKmh = 0,
  steerAnglesRef,
}: RB22CarInstanceProps) {
  const { gl, invalidate } = useThree();
  const maxAniso = useMemo(() => Math.min(16, gl.capabilities.getMaxAnisotropy()), [gl]);
  const gltf = useLoader(
    GLTFLoader,
    modelVariant === 'hero' ? '/models/f1-2026-rb22-hero.glb' : '/models/f1-2026-rb22.glb',
    (loader) => {
      loader.setMeshoptDecoder(MeshoptDecoder);
    }
  );
  const cloned = useMemo(() => gltf.scene.clone(true), [gltf.scene]);
  const rearLedMatRef = useRef<THREE.MeshStandardMaterial | null>(null);
  const frontWheelsRef = useRef<SteerableFrontWheels | null>(null);
  /** On track only: the showrooms light the car with their own studio environment. */
  const glossRef = useRef<THREE.Material[]>([]);

  useEffect(() => {
    const isRedBull = team.id === 'redbull';
    const disposedMats: THREE.Material[] = [];
    const disposedPrints: THREE.Texture[] = [];

    const liveries = isRedBull ? null : createLiveryTable([team], driver ? [driver] : []);
    cloned.updateWorldMatrix(true, true);
    const carFromWorld = cloned.matrixWorld.clone().invert();

    const roofCameraMat = new THREE.MeshPhysicalMaterial({
      color: roofCamera ?? team.accentColor,
      roughness: 0.16,
      metalness: 0.5,
      clearcoat: 1.0,
    });
    disposedMats.push(roofCameraMat);

    const ledMat = new THREE.MeshStandardMaterial({
      color: aeroMode === 'X' ? '#38bdf8' : '#ff1e1e',
      emissive: aeroMode === 'X' ? '#38bdf8' : '#ff1e1e',
      emissiveIntensity: aeroMode === 'X' ? 2.6 : 1.9,
      toneMapped: false,
    });
    rearLedMatRef.current = ledMat;
    disposedMats.push(ledMat);

    cloned.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      if (!obj.userData.origMaterial) {
        const firstMat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
        obj.userData.origMaterial = firstMat;
        obj.userData.origMatName = firstMat?.name ?? '';
      }
      const origMat = obj.userData.origMaterial as THREE.Material | undefined;
      const matName = (obj.userData.origMatName as string) ?? '';

      obj.visible = true;
      obj.castShadow = castShadow;
      obj.receiveShadow = castShadow;

      if (matName === 'redbull_paint.007') {
        if (isRedBull && origMat) {
          const mat = (origMat as THREE.MeshStandardMaterial).clone();
          applyCrispTextureFiltering(mat, maxAniso);
          obj.material = mat;
          disposedMats.push(mat);
        } else {
          const repainted = createLiveryPaint(liveries!, carFromWorld.clone().multiply(obj.matrixWorld), {
            team: 0,
            driver: driver ? 0 : -1,
          });
          obj.material = repainted;
          disposedMats.push(repainted);
        }
      } else if (matName === 'redbull_color.005') {
        if (isRedBull && !roofCamera && origMat) {
          const mat = (origMat as THREE.MeshStandardMaterial).clone();
          applyCrispTextureFiltering(mat, maxAniso);
          obj.material = mat;
          disposedMats.push(mat);
        } else {
          obj.material = roofCameraMat;
        }
      } else if (matName === 'redbull_decals.005' || matName === 'redbull_number_3.005') {
        // Keep ALL authentic Red Bull sponsor decals razor-sharp (16x anisotropy, zero polygon z-fighting)
        obj.visible = isRedBull;
        if (isRedBull && origMat) {
          const mat = (origMat as THREE.MeshStandardMaterial).clone();
          mat.polygonOffset = true;
          mat.polygonOffsetFactor = -2;
          mat.polygonOffsetUnits = -2;
          mat.depthWrite = false;
          if (driver && mat.map && isNumberMaterial(matName)) {
            const print = drawNumberSheets(mat.map, NUMBER_SHEETS.redbull, [driver]);
            if (print) {
              mat.map = print;
              disposedPrints.push(print);
            }
          }
          applyCrispTextureFiltering(mat, maxAniso);
          obj.material = mat;
          disposedMats.push(mat);
        }
      } else if (matName === 'rear_light_2.007') {
        obj.material = ledMat;
      } else if (matName === 'sidewall.007' && origMat) {
        const mat = (origMat as THREE.MeshStandardMaterial).clone();
        mat.roughness = wetMode ? 0.34 : 0.78;
        applyCrispTextureFiltering(mat, maxAniso);
        obj.material = mat;
        disposedMats.push(mat);
      } else if (origMat && 'envMapIntensity' in origMat) {
        const mat = (origMat as THREE.MeshStandardMaterial).clone();
        applyCrispTextureFiltering(mat, maxAniso);
        obj.material = mat;
        disposedMats.push(mat);
      }
    });

    const wheels = extractSteerableFrontWheels(cloned, true);
    frontWheelsRef.current = wheels;
    glossRef.current = disposedMats;

    invalidate();
    return () => {
      wheels?.dispose();
      frontWheelsRef.current = null;
      glossRef.current = [];
      liveries?.dispose();
      disposedMats.forEach((m) => m.dispose());
      disposedPrints.forEach((t) => t.dispose());
    };
  }, [cloned, team, driver, roofCamera, aeroMode, wetMode, castShadow, maxAniso, invalidate]);

  useFrame(({ clock, scene }) => {
    if (steerAnglesRef) applyCarReflections(glossRef.current, scene.environment, wetMode ? 0.7 : 0);
    const wheels = frontWheelsRef.current;
    if (wheels && steerAnglesRef) {
      const w = steerAnglesRef.current;
      poseWheels(cloned, wheels, w.flAngle, w.frAngle, w.spin ?? 0, w.groundFix);
    }
    if (!rearLedMatRef.current) return;
    if (aeroMode === 'X') {
      rearLedMatRef.current.color.set('#38bdf8');
      rearLedMatRef.current.emissive.set('#38bdf8');
      rearLedMatRef.current.emissiveIntensity = 2.6;
    } else if (wetMode) {
      const pulse = Math.sin(clock.elapsedTime * 10) > 0 ? 3.2 : 0.4;
      rearLedMatRef.current.color.set('#ff1e1e');
      rearLedMatRef.current.emissive.set('#ff1e1e');
      rearLedMatRef.current.emissiveIntensity = pulse;
    }
  });

  return (
    <group scale={[scale, scale, scale]} position={[0, 0.032 * scale, 0]}>
      <primitive object={cloned} />
      {!steerAnglesRef && (
        <ShowroomWheels
          model={gltf.scene}
          root={cloned}
          rimsRef={frontWheelsRef}
          compound={compound}
          speedKmh={wheelSpeedKmh}
          anisotropy={maxAniso}
        />
      )}
      {showDriver && <DriverFigure team={team} driver={driver} castShadow={castShadow} />}
    </group>
  );
}

/**
 * The track's round, compound-coloured tyres on a showroom car, turning with the model's own
 * rims at `speedKmh` (the wind tunnel's rolling road).
 */
function ShowroomWheels({
  model,
  root,
  rimsRef,
  compound,
  speedKmh,
  anisotropy,
}: {
  model: THREE.Object3D;
  root: THREE.Object3D;
  rimsRef: React.RefObject<SteerableFrontWheels | null>;
  compound: TyreCompound;
  speedKmh: number;
  anisotropy: number;
}) {
  const layout = useMemo(() => measureWheels(model), [model]);
  const wheels = useMemo(() => createCarWheels(anisotropy, false), [anisotropy]);
  useEffect(() => () => wheels.dispose(), [wheels]);
  // The garage only draws on demand: ask for a frame when the tyres change.
  const invalidate = useThree((s) => s.invalidate);
  useEffect(() => invalidate(), [invalidate, layout, wheels, compound, speedKmh]);
  const ground = useMemo(() => new THREE.Matrix4(), []);
  const motion = useRef({ spin: 0.35, speed: speedKmh });

  useFrame(({ scene }, delta) => {
    if (!layout) return;
    const dt = Math.min(0.05, delta);
    const m = motion.current;
    // The fan and belt take a moment to follow the slider, and so do the wheels.
    m.speed += (speedKmh - m.speed) * Math.min(1, dt * 3);
    m.spin = (m.spin + wheelSpinStep((m.speed / 3.6) * dt, layout.fl.radius, m.speed / 330)) % (Math.PI * 2);
    if (rimsRef.current) poseWheels(root, rimsRef.current, 0, 0, m.spin);
    wheels.begin(scene.environment, 0);
    wheels.add({
      ground,
      layout,
      spin: m.spin,
      flAngle: 0,
      frAngle: 0,
      compound,
      speedKmh: m.speed,
      detail: 'near',
      ownRim: true,
    });
    wheels.commit();
  });

  return <primitive object={wheels.group} />;
}

/** The driver at the wheel, wearing their own helmet (the GLBs have no driver). */
function DriverFigure({ team, driver, castShadow }: { team: TeamDefinition; driver?: DriverDefinition; castShadow: boolean }) {
  const figure = useMemo(() => {
    const table = createDriverFigureTable([driver ?? { id: '', teamId: team.id }], [team]);
    const mesh = createDriverFigures(table, 1);
    mesh.castShadow = castShadow;
    seatDriver(mesh, 0, new THREE.Matrix4(), table, driver?.id ?? '', cockpitFit(team.id));
    commitDrivers(mesh, 1);
    return { mesh, materials: [table.material] };
  }, [team, driver, castShadow]);
  useEffect(
    () => () => {
      figure.mesh.dispose();
      figure.materials.forEach((m) => m.dispose());
    },
    [figure]
  );
  useFrame(({ scene }) => applyCarReflections(figure.materials, scene.environment, 0));
  return <primitive object={figure.mesh} />;
}

/**
 * A team's own car model (see teamCarModels.ts) with its real livery, sponsors and rear light
 * as authored. Same position, scale and driver as the RB22, so it is a drop-in replacement.
 */
function TeamCarModel({
  team,
  compound,
  scale = 1,
  showDriver = false,
  castShadow = false,
  wheelSpeedKmh = 0,
  steerAnglesRef,
  driver,
}: RB22CarInstanceProps) {
  const { gl, invalidate } = useThree();
  const maxAniso = useMemo(() => Math.min(16, gl.capabilities.getMaxAnisotropy()), [gl]);
  const gltf = useLoader(GLTFLoader, teamCarModel(team.id)!.near, (loader) => {
    loader.setMeshoptDecoder(MeshoptDecoder);
  });
  const cloned = useMemo(() => gltf.scene.clone(true), [gltf.scene]);
  const frontWheelsRef = useRef<SteerableFrontWheels | null>(null);
  /** On track only: the showrooms light the car with their own studio environment. */
  const glossRef = useRef<THREE.Material[]>([]);

  useEffect(() => {
    const disposedPrints: THREE.Texture[] = [];
    const disposedMats: THREE.Material[] = [];

    cloned.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      if (!obj.userData.origMaterial) {
        const firstMat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
        obj.userData.origMaterial = firstMat;
        obj.userData.origMatName = firstMat?.name ?? '';
      }
      const origMat = obj.userData.origMaterial as THREE.Material | undefined;
      const matName = (obj.userData.origMatName as string) ?? '';
      obj.castShadow = castShadow;
      obj.receiveShadow = castShadow;
      if (!origMat || !('envMapIntensity' in origMat)) return;
      const mat = (origMat as THREE.MeshStandardMaterial).clone();
      if (isDecalMaterial(matName)) {
        mat.polygonOffset = true;
        mat.polygonOffsetFactor = -2;
        mat.polygonOffsetUnits = -2;
        mat.depthWrite = false;
      }
      const sheet = NUMBER_SHEETS[team.id];
      if (driver && sheet && mat.map && isNumberMaterial(matName)) {
        const print = drawNumberSheets(mat.map, sheet, [driver]);
        if (print) {
          mat.map = print;
          disposedPrints.push(print);
        }
      }
      applyCrispTextureFiltering(mat, maxAniso);
      obj.material = mat;
      disposedMats.push(mat);
    });

    const wheels = extractSteerableFrontWheels(cloned, true);
    frontWheelsRef.current = wheels;
    glossRef.current = disposedMats;

    invalidate();
    return () => {
      wheels?.dispose();
      frontWheelsRef.current = null;
      glossRef.current = [];
      disposedMats.forEach((m) => m.dispose());
      disposedPrints.forEach((t) => t.dispose());
    };
  }, [cloned, castShadow, maxAniso, invalidate, team.id, driver]);

  useFrame(({ scene }) => {
    if (steerAnglesRef) applyCarReflections(glossRef.current, scene.environment, 0);
    const wheels = frontWheelsRef.current;
    if (wheels && steerAnglesRef) {
      const w = steerAnglesRef.current;
      poseWheels(cloned, wheels, w.flAngle, w.frAngle, w.spin ?? 0, w.groundFix);
    }
  });

  return (
    <group scale={[scale, scale, scale]} position={[0, 0.032 * scale, 0]}>
      <primitive object={cloned} />
      {!steerAnglesRef && (
        <ShowroomWheels
          model={gltf.scene}
          root={cloned}
          rimsRef={frontWheelsRef}
          compound={compound}
          speedKmh={wheelSpeedKmh}
          anisotropy={maxAniso}
        />
      )}
      {showDriver && <DriverFigure team={team} driver={driver} castShadow={castShadow} />}
    </group>
  );
}
