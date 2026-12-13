import { useFrame, useThree } from '@react-three/fiber';
import { Suspense, useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { findTeam } from '../../../domain/roster/roster';
import type { CircuitDefinition, Roster, SimSpeed } from '../../../domain/types';
import type { SimWorkerClient } from '../../../sim/simClient';
import { RB22CarModel, useRB22FarGLTF, useRB22LodGLTF } from '../../../shared/models/RB22CarModel';
import { isSoftwareWebGL } from '../webgl';
import { CAR_SCALE } from '../constants';
import { SilentPropBoundary } from './boundaries';
import { type HighResTrackSample, sampleHighResPose } from '../geometry/trackSamples';
import { solveTrafficLanes, type TrafficCar } from '../geometry/trafficLanes';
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

/**
 * Flattens an RB22 GLB into per-mesh instancing entries, replacing the paint/accent/LED
 * materials with team-tintable versions (colour comes from the per-instance colour attribute).
 */
function buildRB22Entries(scene: THREE.Object3D, maxAniso: number, keyPrefix: string): RB22LodMeshEntry[] {
  scene.updateMatrixWorld(true);
  const entries: RB22LodMeshEntry[] = [];

  scene.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh) || !obj.geometry) return;
    const origMat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
    const srcStd = origMat instanceof THREE.MeshStandardMaterial ? origMat : null;
    const matName = origMat?.name ?? '';

    let colorRole: RB22LodMeshEntry['colorRole'] = 'static';
    let material: THREE.Material;

    if (matName === 'redbull_paint.007') {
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
    } else if (matName === 'redbull_color.005') {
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
  const lodGltf = useRB22LodGLTF();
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
    () => buildRB22Entries(lodGltf.scene, maxAniso, 'near_'),
    [lodGltf.scene, maxAniso]
  );
  const farEntries = useMemo(
    () => buildRB22Entries(farGltf.scene, maxAniso, 'far_'),
    [farGltf.scene, maxAniso]
  );

  useEffect(() => {
    return () => {
      lodEntries.forEach((e) => e.material.dispose());
    };
  }, [lodEntries]);
  useEffect(() => {
    return () => {
      farEntries.forEach((e) => e.material.dispose());
    };
  }, [farEntries]);

  const heroGroupRef = useRef<THREE.Group | null>(null);
  const instRefs = useRef<Array<THREE.InstancedMesh | null>>([]);
  const farInstRefs = useRef<Array<THREE.InstancedMesh | null>>([]);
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
  const prevSpeedMapRef = useRef(new Map<string, number>());
  const rollMapRef = useRef(new Map<string, number>());
  const pitchMapRef = useRef(new Map<string, number>());
  const yawMapRef = useRef(new Map<string, number>());
  /** Per car: (lane, lap progress) of the previous frame, for the travel direction. */
  const prevLaneProgRef = useRef(new Map<string, THREE.Vector2>());
  const sideMapRef = useRef(new Map<string, number>());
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

  useFrame(({ clock, camera }, delta) => {
    const state = simClient.latestFrame;
    if (!state || !shadowsRef.current || samples.length === 0) return;

    // Real culling: only visible rivals are written (compacted into slots 0..k-1) and
    // `count` is trimmed, so off-screen cars cost zero vertices instead of scale-0 draws.
    camera.updateMatrixWorld();
    projScreen.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    frustum.setFromProjectionMatrix(projScreen);
    const camPos = camera.position;
    const farSq = farLodSqRef.current;
    let nearCount = 0;
    let farCount = 0;
    let riderCount = 0;

    const cars = state.cars;
    const clampedDt = Math.min(0.05, delta);
    const activeSpeed = speedRef.current;

    const pitLane = isStreet ? 4.85 : 6.4;
    const gridLane = isStreet ? 1.5 : 1.75;
    const maxApexLane = isStreet ? 2.15 : 2.95;
    // Furthest a car centre may go from the centreline: asphalt half-width (4.2 / 5.0 m) minus ~half a car.
    const maxPassLane = isStreet ? 3.3 : 4.1;
    const apexGain = isStreet ? 62 : 82;

    const computeApexLane = (prog: number) => {
      const p = sampleHighResPose(samples, prog);
      const ahead = sampleHighResPose(samples, (prog + 0.006) % 1);
      const exit = sampleHighResPose(samples, (prog - 0.005 + 1) % 1);
      const blend = p.signedCurvature * 0.65 + ahead.signedCurvature * 0.35 - exit.signedCurvature * 0.25;
      return Math.max(-maxApexLane, Math.min(maxApexLane, blend * apexGain));
    };

    // Pass 1: where each car is and which lane it wants (grid slot, pit lane or racing line).
    // Cars in a slipstream train simply follow the line of the car ahead, as on TV.
    const progs = progsRef.current;
    const traffic = trafficRef.current;
    progs.length = cars.length;
    traffic.length = cars.length;
    for (let i = 0; i < cars.length; i++) {
      const car = cars[i];
      // Interpolated between real 20 Hz sim frames (no extrapolation → no sawtooth judder)
      const prog = simClient.renderLapProgress(car.driverId) ?? car.lapProgress;
      progs[i] = prog;
      let want = 0;
      if (car.inPitLane) want = pitLane;
      else {
        // Standing start: each car leaves in its grid column and merges onto the racing line
        // over the first ~140 m (the funnel into turn 1); the solver keeps the pack 2–3 wide
        // without overlaps while they sort themselves out.
        const gridSide = car.gridPosition % 2 === 1 ? -gridLane : gridLane;
        const merge = Math.min(1, Math.max(0, (car.totalProgress * trackLength) / START_MERGE_M));
        const ease = merge * merge * (3 - 2 * merge);
        const apex = computeApexLane(prog);
        want = gridSide + (apex - gridSide) * ease;
      }
      traffic[i] = {
        s: prog * trackLength,
        lane: want,
        ignore: car.inPitLane,
        preferredSide: sideMapRef.current.get(car.driverId),
      };
    }
    // Pass 2: nobody sits inside anybody — alongside cars are pushed wheel-to-wheel.
    const solved = solveTrafficLanes(traffic, {
      trackLength,
      overlapM: CAR_LENGTH_M * 2.1,
      sepM: CAR_WIDTH_M + 0.85,
      maxLane: maxPassLane,
    });
    for (let i = 0; i < cars.length; i++) {
      if (solved.sides[i] !== 0) sideMapRef.current.set(cars[i].driverId, solved.sides[i]);
      else if (!traffic[i].ignore) sideMapRef.current.delete(cars[i].driverId);
    }

    for (let i = 0; i < cars.length; i++) {
      const car = cars[i];
      const smoothProg = progs[i];

      const pose = sampleHighResPose(samples, smoothProg);

      const targetRoll =
        state.status === 'RACING'
          ? Math.max(-0.042, Math.min(0.042, -pose.signedCurvature * 1.45 * (car.speedKmh / 240)))
          : 0;
      const prevRoll = rollMapRef.current.get(car.driverId) ?? 0;
      const smoothRoll = prevRoll + (targetRoll - prevRoll) * Math.min(1, clampedDt * 8);
      rollMapRef.current.set(car.driverId, smoothRoll);

      const prevSpd = prevSpeedMapRef.current.get(car.driverId) ?? car.speedKmh;
      prevSpeedMapRef.current.set(car.driverId, car.speedKmh);
      const accel = car.speedKmh - prevSpd;
      const targetPitch =
        state.status === 'RACING' ? Math.max(-0.02, Math.min(0.02, -accel * 0.0018)) : 0;
      const prevPitch = pitchMapRef.current.get(car.driverId) ?? 0;
      const smoothPitch = prevPitch + (targetPitch - prevPitch) * Math.min(1, clampedDt * 8);
      pitchMapRef.current.set(car.driverId, smoothPitch);

      const targetLane = car.inPitLane ? pitLane : solved.lanes[i];

      const prevLane = laneMapRef.current.get(car.driverId) ?? targetLane;
      const laneRate = 1 - Math.exp(-clampedDt * 4.5 * Math.max(1, Math.min(3, activeSpeed * 0.8)));
      const smoothLane = prevLane + (targetLane - prevLane) * laneRate;
      laneMapRef.current.set(car.driverId, smoothLane);

      const surfaceY = pose.y - smoothLane * Math.sin(pose.bankAngle);
      const cx = pose.x + pose.rx * smoothLane;
      const cy = surfaceY + 0.082 + 0.032 * CAR_SCALE;
      const cz = pose.z + pose.rz * smoothLane;

      // Heading = the car's actual direction of travel (as browser F1 replays such as
      // lights-out do). Deriving it from a separate racing-line formula made cars point up to
      // ~30° away from where they were going in corners, so they looked like they slid sideways.
      // Computed exactly, with no easing lag: the track tangent (interpolated, so no polyline
      // facets) plus this frame's sideways drift from lane changes. Parallel offsets on a
      // curve don't change the tangent, so this is the true path direction.
      let carHeading = pose.heading;
      const prevLaneProg = prevLaneProgRef.current.get(car.driverId);
      if (prevLaneProg) {
        let dProg = smoothProg - prevLaneProg.y;
        if (dProg < -0.5) dProg += 1;
        if (dProg > 0.5) dProg -= 1;
        const forward = dProg * trackLength;
        const sideways = smoothLane - prevLaneProg.x;
        if (forward > 1e-4 && forward < 25) {
          carHeading = Math.atan2(
            Math.sin(pose.heading) * forward + pose.rx * sideways,
            Math.cos(pose.heading) * forward + pose.rz * sideways
          );
        } else if (Math.abs(forward) <= 1e-4) {
          carHeading = yawMapRef.current.get(car.driverId) ?? pose.heading; // stopped: hold
        }
        prevLaneProg.set(smoothLane, smoothProg);
      } else {
        prevLaneProgRef.current.set(car.driverId, new THREE.Vector2(smoothLane, smoothProg));
      }
      yawMapRef.current.set(car.driverId, carHeading);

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
      const useFar = dx * dx + dy * dy + dz * dz > farSq;
      const entries = useFar ? farEntries : lodEntries;
      const refs = useFar ? farInstRefs.current : instRefs.current;
      const slot = useFar ? farCount++ : nearCount++;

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
    flush(instRefs.current, lodEntries.length, nearCount);
    flush(farInstRefs.current, farEntries.length, farCount);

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

      {/* 19 Rival Cars via Smooth-Normal RB22 LOD InstancedMeshes with Clearcoat Physical Paint */}
      {lodEntries.map((entry, idx) => (
        <instancedMesh
          key={entry.key}
          castShadow={effectiveShadows}
          receiveShadow={effectiveShadows}
          frustumCulled={false}
          ref={(el) => {
            instRefs.current[idx] = el;
          }}
          args={[entry.geometry, entry.material, 20]}
        />
      ))}

      {/* Distant rivals: ~21K-tri simplified RB22 (shadow casters only; receiving is invisible at range) */}
      {farEntries.map((entry, idx) => (
        <instancedMesh
          key={entry.key}
          castShadow={effectiveShadows}
          frustumCulled={false}
          ref={(el) => {
            farInstRefs.current[idx] = el;
          }}
          args={[entry.geometry, entry.material, 20]}
        />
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
    </group>
  );
}
