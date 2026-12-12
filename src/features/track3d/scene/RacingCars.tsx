import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import type { CircuitDefinition, SimSpeed } from '../../../domain/types';
import type { SimWorkerClient } from '../../../sim/simClient';
import { useRB22LodGLTF } from '../../../shared/models/RB22CarModel';
import { isSoftwareWebGL } from '../webgl';
import { CAR_SCALE } from '../constants';
import { type HighResTrackSample, sampleHighResPose } from '../geometry/trackSamples';
import { getCarShadowTexture } from '../textures/proceduralTextures';
import { getCircuitVisualTheme } from '../themes/circuitThemes';

interface RB22LodMeshEntry {
  key: string;
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
  worldMatrix: THREE.Matrix4;
  colorRole: 'paint' | 'accent' | 'led' | 'static';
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
}: {
  simClient: SimWorkerClient;
  circuit: CircuitDefinition;
  samples: HighResTrackSample[];
  selectedDriverId: string;
  simSpeed: SimSpeed;
  shadowsEnabled: boolean;
}) {
  const { gl } = useThree();
  const maxAniso = useMemo(() => Math.min(16, gl.capabilities.getMaxAnisotropy()), [gl]);
  const effectiveShadows = useMemo(
    () => shadowsEnabled && !isSoftwareWebGL(gl),
    [shadowsEnabled, gl]
  );
  const lodGltf = useRB22LodGLTF();
  const shadowTex = useMemo(() => getCarShadowTexture(), []);

  const lodEntries = useMemo<RB22LodMeshEntry[]>(() => {
    lodGltf.scene.updateMatrixWorld(true);
    const entries: RB22LodMeshEntry[] = [];

    lodGltf.scene.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh) || !obj.geometry) return;
      const origMat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
      const matName = origMat?.name ?? '';

      let colorRole: RB22LodMeshEntry['colorRole'] = 'static';
      let material: THREE.Material;

      if (matName === 'redbull_paint.007') {
        colorRole = 'paint';
        material = new THREE.MeshStandardMaterial({
          color: '#ffffff',
          roughness: 0.18,
          metalness: 0.46,
          envMapIntensity: 1.55,
        });
      } else if (matName === 'redbull_color.005') {
        colorRole = 'accent';
        material = new THREE.MeshStandardMaterial({
          color: '#ffffff',
          roughness: 0.16,
          metalness: 0.5,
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
        if (clonedMat.map) clonedMat.map.anisotropy = maxAniso;
        if (clonedMat.normalMap) clonedMat.normalMap.anisotropy = maxAniso;
        material = clonedMat;
      }

      entries.push({
        key: `${obj.name}_${entries.length}`,
        geometry: obj.geometry,
        material,
        worldMatrix: obj.matrixWorld.clone(),
        colorRole,
      });
    });

    return entries;
  }, [lodGltf.scene, maxAniso]);

  useEffect(() => {
    return () => {
      lodEntries.forEach((e) => e.material.dispose());
    };
  }, [lodEntries]);

  const instRefs = useRef<Array<THREE.InstancedMesh | null>>([]);
  const helmetsRef = useRef<THREE.InstancedMesh | null>(null);
  const visorsRef = useRef<THREE.InstancedMesh | null>(null);
  const shadowsRef = useRef<THREE.InstancedMesh | null>(null);
  const highlightRef = useRef<THREE.Mesh | null>(null);
  const pitGhostRef = useRef<THREE.Mesh | null>(null);

  const selectedRef = useRef(selectedDriverId);
  selectedRef.current = selectedDriverId;
  const speedRef = useRef<SimSpeed>(simSpeed);
  speedRef.current = simSpeed;

  const smoothProgMapRef = useRef(new Map<string, number>());
  const laneMapRef = useRef(new Map<string, number>());
  const prevSpeedMapRef = useRef(new Map<string, number>());
  const rollMapRef = useRef(new Map<string, number>());
  const pitchMapRef = useRef(new Map<string, number>());

  const carMat = useMemo(() => new THREE.Matrix4(), []);
  const finalMat = useMemo(() => new THREE.Matrix4(), []);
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

  useFrame(({ clock }, delta) => {
    const state = simClient.latestFrame;
    if (!state || !shadowsRef.current || samples.length === 0) return;

    const cars = state.cars;
    const clampedDt = Math.min(0.05, delta);
    const activeSpeed = speedRef.current;

    const pitLane = isStreet ? 4.85 : 6.4;
    const gridLane = isStreet ? 1.5 : 1.75;
    const maxApexLane = isStreet ? 2.15 : 2.95;
    const maxPassLane = isStreet ? 2.55 : 3.4;

    for (let i = 0; i < cars.length; i++) {
      const car = cars[i];

      let smoothProg = smoothProgMapRef.current.get(car.driverId);
      if (smoothProg === undefined || state.status !== 'RACING' || activeSpeed === 0) {
        smoothProg = car.lapProgress;
      } else {
        const estSpeedMps = Math.max(25, car.speedKmh) / 3.6;
        const estDelta = (estSpeedMps / (circuit.lengthKm * 1000)) * clampedDt * activeSpeed;
        const predicted = (((smoothProg + estDelta) % 1) + 1) % 1;
        let diff = car.lapProgress - predicted;
        if (diff < -0.5) diff += 1;
        if (diff > 0.5) diff -= 1;
        if (Math.abs(diff) > 0.14) {
          smoothProg = car.lapProgress;
        } else {
          const pullRate = Math.min(1, clampedDt * (10 + activeSpeed * 2.4));
          smoothProg = (((predicted + diff * pullRate) % 1) + 1) % 1;
        }
      }
      smoothProgMapRef.current.set(car.driverId, smoothProg);

      const pose = sampleHighResPose(samples, smoothProg);
      const aheadPose = sampleHighResPose(samples, (smoothProg + 0.006) % 1);
      const exitPose = sampleHighResPose(samples, (smoothProg - 0.005 + 1) % 1);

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

      let targetLane = 0;
      if (car.inPitLane) {
        targetLane = pitLane;
      } else if (car.totalProgress < 0.03) {
        targetLane = car.gridPosition % 2 === 1 ? -gridLane : gridLane;
      } else {
        const apexBlend = pose.signedCurvature * 0.65 + aheadPose.signedCurvature * 0.35;
        const exitWide = -exitPose.signedCurvature * 0.25;
        const racingLine = Math.max(
          -maxApexLane,
          Math.min(maxApexLane, (apexBlend + exitWide) * (isStreet ? 62 : 82))
        );
        if (car.interval > 0 && car.interval < 0.68) {
          const passOffset = car.position % 2 === 0 ? 1.65 : -1.65;
          targetLane = Math.max(
            -maxPassLane,
            Math.min(maxPassLane, racingLine * 0.45 + passOffset)
          );
        } else {
          targetLane = racingLine;
        }
      }

      const prevLane = laneMapRef.current.get(car.driverId) ?? targetLane;
      const laneRate = Math.min(1, clampedDt * (4.5 * Math.max(1, Math.min(3, activeSpeed * 0.8))));
      const smoothLane = prevLane + (targetLane - prevLane) * laneRate;
      laneMapRef.current.set(car.driverId, smoothLane);

      const surfaceY = pose.y - smoothLane * Math.sin(pose.bankAngle);
      const cx = pose.x + pose.rx * smoothLane;
      const cy = surfaceY + 0.082 + 0.032 * CAR_SCALE;
      const cz = pose.z + pose.rz * smoothLane;

      const carPitch = -pose.slopePitch + smoothPitch;
      const carRoll = pose.bankAngle + smoothRoll;

      posVec.set(cx, cy, cz);
      euler.set(carPitch, pose.heading, carRoll, 'YXZ');
      quat.setFromEuler(euler);
      carMat.compose(posVec, quat, scaleVec);

      // 1. Grounded Dark AO Contact Shadow lying 100% flush with 3D hills & banked corners
      roadEuler.set(-pose.slopePitch, pose.heading, pose.bankAngle, 'YXZ');
      roadQuat.setFromEuler(roadEuler);
      subQuat.copy(roadQuat).multiply(flatPlaneQuat);
      subPos.set(cx, surfaceY + 0.098, cz);
      finalMat.compose(subPos, subQuat, shadowScaleVec);
      shadowsRef.current.setMatrixAt(i, finalMat);

      if (car.driverId === selectedRef.current && highlightRef.current) {
        const pulse = 1 + Math.sin(clock.elapsedTime * 5) * 0.05;
        highlightRef.current.position.set(cx, surfaceY + 0.108, cz);
        highlightRef.current.quaternion.copy(subQuat);
        highlightRef.current.scale.set(pulse, pulse, 1);
      }

      // 2. Instanced Driver Helmet + Mirrored Visor for all 20 cars
      if (helmetsRef.current && visorsRef.current) {
        finalMat.multiplyMatrices(carMat, helmetLocalMat);
        helmetsRef.current.setMatrixAt(i, finalMat);
        colorTmp.set(car.teamAccent);
        helmetsRef.current.setColorAt(i, colorTmp);

        finalMat.multiplyMatrices(carMat, visorLocalMat);
        visorsRef.current.setMatrixAt(i, finalMat);
      }

      const blink = state.trackWetness > 20 && Math.sin(clock.elapsedTime * 11 + i) > 0;

      // 3. All 20 real artist-sculpted RB22 LOD InstancedMeshes
      for (let m = 0; m < lodEntries.length; m++) {
        const inst = instRefs.current[m];
        if (!inst) continue;

        const entry = lodEntries[m];
        finalMat.multiplyMatrices(carMat, entry.worldMatrix);
        inst.setMatrixAt(i, finalMat);

        if (entry.colorRole === 'paint') {
          colorTmp.set(car.teamColor);
          inst.setColorAt(i, colorTmp);
        } else if (entry.colorRole === 'accent') {
          colorTmp.set(car.teamAccent);
          inst.setColorAt(i, colorTmp);
        } else if (entry.colorRole === 'led') {
          colorTmp.set(car.overrideActive ? '#38bdf8' : blink ? '#ff1e1e' : '#b91c1c');
          inst.setColorAt(i, colorTmp);
        }
      }
    }

    shadowsRef.current.instanceMatrix.needsUpdate = true;
    if (helmetsRef.current) {
      helmetsRef.current.instanceMatrix.needsUpdate = true;
      if (helmetsRef.current.instanceColor) helmetsRef.current.instanceColor.needsUpdate = true;
    }
    if (visorsRef.current) {
      visorsRef.current.instanceMatrix.needsUpdate = true;
    }
    for (let m = 0; m < lodEntries.length; m++) {
      const inst = instRefs.current[m];
      if (!inst) continue;
      inst.instanceMatrix.needsUpdate = true;
      if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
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

      {/* Glossy Driver Helmets & Mirrored Visors for all 20 cars */}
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

      {/* ALL 20 Real Artist-Sculpted RB22 2026 Cars via GPU InstancedMeshes */}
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
