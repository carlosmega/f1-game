import { Environment, Lightformer } from '@react-three/drei';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Component, type ReactNode, useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { getTheatreController } from '../choreography/theatre';
import { getCircuitById, getInterpolatedTrackPose } from '../engine/circuits';
import { COMPOUND_SPECS } from '../engine/physics';
import type { AppSettings, CircuitDefinition } from '../engine/types';
import type { SimWorkerClient } from '../worker/simClient';
import {
  getAsphaltTexture,
  getCarbonTexture,
  getF1GeometryPack,
  getKerbTexture,
} from './f1CarGeometries';

interface TrackScene3DProps {
  simClient: SimWorkerClient;
  circuitId: string;
  selectedDriverId: string;
  cameraMode: AppSettings['cameraMode'];
  batterySaver: boolean;
  onFallback2D: () => void;
}

class WebGLErrorBoundary extends Component<
  { children: ReactNode; onFallback: () => void },
  { hasError: boolean }
> {
  state = { hasError: false };
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  render() {
    if (this.state.hasError) {
      return (
        <div className="webgl-fallback">
          <p>WebGL 2 no está disponible en este dispositivo.</p>
          <button type="button" className="btn-primary" onClick={this.props.onFallback}>
            Cambiar a Vista Táctica 2D
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

/** Builds procedural ribbon geometry for the circuit asphalt and FIA red/white kerbs */
function buildTrackRibbonGeometry(
  circuit: CircuitDefinition,
  halfWidth: number,
  yOffset = 0,
  uvRepeatPerSample = 0.25
): THREE.BufferGeometry {
  const pts = circuit.sampledPoints ?? [];
  const n = pts.length;
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= n; i++) {
    const p = pts[i % n];
    const next = pts[(i + 1) % n];
    const tx = next.x - p.x;
    const tz = next.z - p.z;
    const len = Math.hypot(tx, tz) || 1;
    const rx = -tz / len;
    const rz = tx / len;

    positions.push(
      p.x - rx * halfWidth,
      p.y + yOffset,
      p.z - rz * halfWidth,
      p.x + rx * halfWidth,
      p.y + yOffset,
      p.z + rz * halfWidth
    );
    normals.push(0, 1, 0, 0, 1, 0);
    uvs.push(0, i * uvRepeatPerSample, 1, i * uvRepeatPerSample);

    if (i < n) {
      const base = i * 2;
      indices.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

/** Procedural Track with Textured Asphalt, Painted FIA Kerbs, Pit Complex & Instanced Props */
function CircuitEnvironment({
  circuit,
  simClient,
}: {
  circuit: CircuitDefinition;
  simClient: SimWorkerClient;
}) {
  const asphaltGeo = useMemo(() => buildTrackRibbonGeometry(circuit, 2.55, 0.04, 0.22), [circuit]);
  const kerbGeo = useMemo(() => buildTrackRibbonGeometry(circuit, 3.08, 0.015, 0.55), [circuit]);
  const asphaltTex = useMemo(() => getAsphaltTexture(), []);
  const kerbTex = useMemo(() => getKerbTexture(), []);

  const asphaltMatRef = useRef<THREE.MeshStandardMaterial | null>(null);
  const pylonInstRef = useRef<THREE.InstancedMesh | null>(null);
  const barrierInstRef = useRef<THREE.InstancedMesh | null>(null);
  const treeInstRef = useRef<THREE.InstancedMesh | null>(null);
  const rainInstRef = useRef<THREE.InstancedMesh | null>(null);

  const pts = circuit.sampledPoints ?? [];
  const pylonCount = 44;
  const barrierCount = 80;
  const treeCount = 64;
  const rainCount = 260;

  useEffect(() => {
    const dummy = new THREE.Object3D();

    if (pylonInstRef.current && pts.length > 0) {
      for (let i = 0; i < pylonCount; i++) {
        const idx = Math.floor((i / pylonCount) * pts.length);
        const p = pts[idx];
        const next = pts[(idx + 1) % pts.length];
        const tx = next.x - p.x;
        const tz = next.z - p.z;
        const len = Math.hypot(tx, tz) || 1;
        const rx = -tz / len;
        const rz = tx / len;
        const side = i % 2 === 0 ? 1 : -1;
        dummy.position.set(p.x + rx * 4.9 * side, p.y + 2.3, p.z + rz * 4.9 * side);
        dummy.rotation.set(0, Math.atan2(tx, tz), 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        pylonInstRef.current.setMatrixAt(i, dummy.matrix);
      }
      pylonInstRef.current.instanceMatrix.needsUpdate = true;
    }

    if (barrierInstRef.current && pts.length > 0) {
      for (let i = 0; i < barrierCount; i++) {
        const idx = Math.floor((i / barrierCount) * pts.length);
        const p = pts[idx];
        const next = pts[(idx + 1) % pts.length];
        const tx = next.x - p.x;
        const tz = next.z - p.z;
        const len = Math.hypot(tx, tz) || 1;
        const rx = -tz / len;
        const rz = tx / len;
        const side = i % 2 === 0 ? 1 : -1;
        dummy.position.set(p.x + rx * 4.25 * side, p.y + 0.38, p.z + rz * 4.25 * side);
        dummy.rotation.set(0, Math.atan2(tx, tz), 0);
        dummy.scale.set(0.28, 0.72, 2.2);
        dummy.updateMatrix();
        barrierInstRef.current.setMatrixAt(i, dummy.matrix);
      }
      barrierInstRef.current.instanceMatrix.needsUpdate = true;
    }

    if (treeInstRef.current && pts.length > 0) {
      for (let i = 0; i < treeCount; i++) {
        const idx = Math.floor((i / treeCount) * pts.length);
        const p = pts[idx];
        const next = pts[(idx + 1) % pts.length];
        const tx = next.x - p.x;
        const tz = next.z - p.z;
        const len = Math.hypot(tx, tz) || 1;
        const rx = -tz / len;
        const rz = tx / len;
        const side = i % 2 === 0 ? 1 : -1;
        const dist = 8.4 + (i % 5) * 2.5;
        const h = 1.9 + (i % 4) * 0.65;
        dummy.position.set(p.x + rx * dist * side, p.y + h * 0.5, p.z + rz * dist * side);
        dummy.rotation.set(0, i * 0.7, 0);
        dummy.scale.set(1.25, h, 1.25);
        dummy.updateMatrix();
        treeInstRef.current.setMatrixAt(i, dummy.matrix);
      }
      treeInstRef.current.instanceMatrix.needsUpdate = true;
    }
  }, [pts]);

  const rainSeeds = useMemo(
    () =>
      Array.from({ length: rainCount }, (_, i) => ({
        x: ((i * 37.3) % 110) - 55,
        y: (i * 1.9) % 24,
        z: ((i * 53.1) % 90) - 45,
        speed: 20 + (i % 7) * 2.5,
      })),
    []
  );
  const rainDummy = useMemo(() => new THREE.Object3D(), []);

  useFrame((_, delta) => {
    const state = simClient.latestState;
    const wetness = state ? state.trackWetness / 100 : 0;

    if (asphaltMatRef.current) {
      asphaltMatRef.current.roughness = 0.84 - wetness * 0.68;
      asphaltMatRef.current.metalness = 0.08 + wetness * 0.42;
    }

    if (rainInstRef.current) {
      const visible = wetness > 0.14;
      rainInstRef.current.visible = visible;
      if (visible) {
        const activeDrops = Math.floor(rainCount * Math.min(1, wetness * 1.2));
        for (let i = 0; i < rainCount; i++) {
          if (i >= activeDrops) {
            rainDummy.scale.set(0, 0, 0);
          } else {
            const s = rainSeeds[i];
            s.y -= s.speed * delta;
            if (s.y < 0) s.y = 24;
            rainDummy.position.set(s.x, s.y, s.z);
            rainDummy.scale.set(0.04, 0.85, 0.04);
          }
          rainDummy.updateMatrix();
          rainInstRef.current.setMatrixAt(i, rainDummy.matrix);
        }
        rainInstRef.current.instanceMatrix.needsUpdate = true;
      }
    }
  });

  const sf = pts[0] ?? { x: 0, y: 0, z: 0 };
  const sfNext = pts[1] ?? { x: 1, y: 0, z: 0 };
  const sfRot = Math.atan2(sfNext.x - sf.x, sfNext.z - sf.z);

  return (
    <group>
      {/* Stylized Turf Terrain */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.25, 0]}>
        <planeGeometry args={[260, 260]} />
        <meshStandardMaterial color="#121e1a" roughness={0.95} metalness={0.02} />
      </mesh>

      {/* Painted FIA Red/White Kerbs */}
      <mesh geometry={kerbGeo}>
        <meshStandardMaterial map={kerbTex} roughness={0.72} metalness={0.05} />
      </mesh>

      {/* Textured Track Asphalt with White Track Limits & Racing Groove */}
      <mesh geometry={asphaltGeo}>
        <meshStandardMaterial
          ref={asphaltMatRef}
          map={asphaltTex}
          roughness={0.84}
          metalness={0.08}
        />
      </mesh>

      {/* Start/Finish Light Gantry, Pit Wall & Grandstand Complex */}
      <group position={[sf.x, sf.y, sf.z]} rotation={[0, sfRot, 0]}>
        <mesh position={[-3.6, 2.0, 0]}>
          <boxGeometry args={[0.35, 4.0, 0.35]} />
          <meshStandardMaterial color="#cbd5e1" metalness={0.6} roughness={0.28} />
        </mesh>
        <mesh position={[3.6, 2.0, 0]}>
          <boxGeometry args={[0.35, 4.0, 0.35]} />
          <meshStandardMaterial color="#cbd5e1" metalness={0.6} roughness={0.28} />
        </mesh>
        <mesh position={[0, 3.85, 0]}>
          <boxGeometry args={[7.8, 0.72, 0.55]} />
          <meshStandardMaterial color="#0f172a" emissive="#e10600" emissiveIntensity={0.42} />
        </mesh>
        {/* 5 Red FIA Start Lights */}
        {[-1.6, -0.8, 0, 0.8, 1.6].map((lx, idx) => (
          <mesh key={idx} position={[lx, 3.35, 0.25]}>
            <boxGeometry args={[0.26, 0.24, 0.14]} />
            <meshStandardMaterial color="#1e293b" emissive="#ef4444" emissiveIntensity={0.6} />
          </mesh>
        ))}
        {/* Pit Garages */}
        <mesh position={[6.8, 1.3, -4]}>
          <boxGeometry args={[3.8, 2.6, 18]} />
          <meshStandardMaterial color="#182232" metalness={0.35} roughness={0.45} />
        </mesh>
        {/* Main Grandstand across Pit Wall */}
        <mesh position={[-7.5, 1.6, -3]} rotation={[0, 0, -0.18]}>
          <boxGeometry args={[3.4, 2.4, 16]} />
          <meshStandardMaterial color="#1e293b" metalness={0.25} roughness={0.55} />
        </mesh>
      </group>

      {/* Instanced Trackside Light Pylons */}
      <instancedMesh frustumCulled={false} ref={pylonInstRef} args={[undefined, undefined, pylonCount]}>
        <cylinderGeometry args={[0.08, 0.14, 4.6, 6]} />
        <meshStandardMaterial color="#64748b" metalness={0.65} roughness={0.3} />
      </instancedMesh>

      {/* Instanced TechPro Safety Barriers */}
      <instancedMesh frustumCulled={false} ref={barrierInstRef} args={[undefined, undefined, barrierCount]}>
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial color="#334155" roughness={0.6} metalness={0.2} />
      </instancedMesh>

      {/* Instanced Stylized Trackside Trees */}
      <instancedMesh frustumCulled={false} ref={treeInstRef} args={[undefined, undefined, treeCount]}>
        <coneGeometry args={[1.1, 2.2, 6]} />
        <meshStandardMaterial color="#1b382b" roughness={0.9} />
      </instancedMesh>

      {/* Instanced Dynamic Rain Particles */}
      <instancedMesh frustumCulled={false} ref={rainInstRef} args={[undefined, undefined, rainCount]} visible={false}>
        <boxGeometry args={[1, 1, 1]} />
        <meshBasicMaterial color="#93c5fd" transparent opacity={0.48} />
      </instancedMesh>
    </group>
  );
}

const CAR_SCALE = 0.44;
const WHEEL_OFFSETS: Array<[number, number, number, boolean]> = [
  [-0.88, 0.35, 1.54, false],
  [0.88, 0.35, 1.54, true],
  [-0.92, 0.37, -1.48, false],
  [0.92, 0.37, -1.48, true],
];

/**
 * 20 Ultra-Detailed Sculpted F1 2026 Cars rendered via shared InstancedMeshes (~11 draw calls total!).
 * Zero React setState inside useFrame — pure GPU matrix & color buffer mutation for locked 60fps on iOS Safari.
 */
function RacingCarsInstanced({
  simClient,
  circuit,
  selectedDriverId,
}: {
  simClient: SimWorkerClient;
  circuit: CircuitDefinition;
  selectedDriverId: string;
}) {
  const geo = useMemo(() => getF1GeometryPack(), []);
  const carbonTex = useMemo(() => getCarbonTexture(), []);

  const monocoqueRef = useRef<THREE.InstancedMesh | null>(null);
  const sidepodLRef = useRef<THREE.InstancedMesh | null>(null);
  const sidepodRRef = useRef<THREE.InstancedMesh | null>(null);
  const floorRef = useRef<THREE.InstancedMesh | null>(null);
  const sharkFinRef = useRef<THREE.InstancedMesh | null>(null);
  const frontWingRef = useRef<THREE.InstancedMesh | null>(null);
  const rearWingRef = useRef<THREE.InstancedMesh | null>(null);
  const haloRef = useRef<THREE.InstancedMesh | null>(null);
  const helmetRef = useRef<THREE.InstancedMesh | null>(null);
  const wheelsRef = useRef<THREE.InstancedMesh | null>(null);
  const sidewallsRef = useRef<THREE.InstancedMesh | null>(null);
  const ersLightRef = useRef<THREE.InstancedMesh | null>(null);

  const highlightRef = useRef<THREE.Mesh | null>(null);
  const pitGhostRef = useRef<THREE.Mesh | null>(null);

  const selectedRef = useRef(selectedDriverId);
  selectedRef.current = selectedDriverId;

  const carMat = useMemo(() => new THREE.Matrix4(), []);
  const partMat = useMemo(() => new THREE.Matrix4(), []);
  const finalMat = useMemo(() => new THREE.Matrix4(), []);
  const posVec = useMemo(() => new THREE.Vector3(), []);
  const scaleVec = useMemo(() => new THREE.Vector3(CAR_SCALE, CAR_SCALE, CAR_SCALE), []);
  const quat = useMemo(() => new THREE.Quaternion(), []);
  const euler = useMemo(() => new THREE.Euler(), []);
  const subPos = useMemo(() => new THREE.Vector3(), []);
  const subQuat = useMemo(() => new THREE.Quaternion(), []);
  const subEuler = useMemo(() => new THREE.Euler(), []);
  const oneScale = useMemo(() => new THREE.Vector3(1, 1, 1), []);
  const colorTmp = useMemo(() => new THREE.Color(), []);

  useFrame(({ clock }) => {
    const state = simClient.latestState;
    if (
      !state ||
      !monocoqueRef.current ||
      !sidepodLRef.current ||
      !sidepodRRef.current ||
      !floorRef.current ||
      !sharkFinRef.current ||
      !frontWingRef.current ||
      !rearWingRef.current ||
      !haloRef.current ||
      !helmetRef.current ||
      !wheelsRef.current ||
      !sidewallsRef.current ||
      !ersLightRef.current
    ) {
      return;
    }

    const cars = state.cars;
    for (let i = 0; i < cars.length; i++) {
      const car = cars[i];
      const pose = getInterpolatedTrackPose(circuit, car.lapProgress);
      const lateralOffset = car.inPitLane ? 3.45 : ((car.position % 3) - 1) * 0.98;
      const rightX = Math.cos(pose.heading);
      const rightZ = -Math.sin(pose.heading);

      const cx = pose.x + rightX * lateralOffset;
      const cy = pose.y + 0.05;
      const cz = pose.z + rightZ * lateralOffset;

      // Base car world transform
      posVec.set(cx, cy, cz);
      euler.set(0, pose.heading, 0);
      quat.setFromEuler(euler);
      carMat.compose(posVec, quat, scaleVec);

      // 1. Sculpted Glossy Bodywork (Monocoque + Sidepods)
      monocoqueRef.current.setMatrixAt(i, carMat);
      sidepodLRef.current.setMatrixAt(i, carMat);
      sidepodRRef.current.setMatrixAt(i, carMat);
      colorTmp.set(car.teamColor);
      monocoqueRef.current.setColorAt(i, colorTmp);
      sidepodLRef.current.setColorAt(i, colorTmp);
      sidepodRRef.current.setColorAt(i, colorTmp);

      // 2. Carbon Venturi Floor & Halo
      floorRef.current.setMatrixAt(i, carMat);
      haloRef.current.setMatrixAt(i, carMat);

      // 3. Dorsal Shark Fin (Accent color)
      sharkFinRef.current.setMatrixAt(i, carMat);
      colorTmp.set(car.teamAccent);
      sharkFinRef.current.setColorAt(i, colorTmp);

      // 4. Front Wing
      subPos.set(0, 0.16, 2.38);
      subQuat.identity();
      partMat.compose(subPos, subQuat, oneScale);
      finalMat.multiplyMatrices(carMat, partMat);
      frontWingRef.current.setMatrixAt(i, finalMat);
      colorTmp.set(car.teamColor);
      frontWingRef.current.setColorAt(i, colorTmp);

      // 5. Active Aero 2026 Rear Wing (tilts flat in X-Mode, upright in Z-Mode, cyan on Override)
      subPos.set(0, 0.84, -2.02);
      subEuler.set(car.activeAero === 'X' ? 0.04 : 0.42, 0, 0);
      subQuat.setFromEuler(subEuler);
      partMat.compose(subPos, subQuat, oneScale);
      finalMat.multiplyMatrices(carMat, partMat);
      rearWingRef.current.setMatrixAt(i, finalMat);
      colorTmp.set(
        car.overrideActive ? '#38bdf8' : car.activeAero === 'X' ? '#e2e8f0' : car.teamColor
      );
      rearWingRef.current.setColorAt(i, colorTmp);

      // 6. Driver Helmet
      subPos.set(0, 0.62, 0.06);
      subQuat.identity();
      partMat.compose(subPos, subQuat, oneScale);
      finalMat.multiplyMatrices(carMat, partMat);
      helmetRef.current.setMatrixAt(i, finalMat);
      colorTmp.set(car.teamAccent);
      helmetRef.current.setColorAt(i, colorTmp);

      // 7. Rear FIA ERS / Override LED Light
      subPos.set(0, 0.32, -2.14);
      subQuat.identity();
      partMat.compose(subPos, subQuat, oneScale);
      finalMat.multiplyMatrices(carMat, partMat);
      ersLightRef.current.setMatrixAt(i, finalMat);
      const blinkRed = state.trackWetness > 20 && Math.sin(clock.elapsedTime * 10 + i) > 0;
      colorTmp.set(
        car.overrideActive ? '#38bdf8' : blinkRed ? '#ff2a2a' : '#7f1d1d'
      );
      ersLightRef.current.setColorAt(i, colorTmp);

      // 8. 4 Rounded 18" Wheels + Colored Pirelli Compound Sidewall Rings (80 instances total)
      const compColor = COMPOUND_SPECS[car.compound].color;
      for (let w = 0; w < 4; w++) {
        const wIdx = i * 4 + w;
        const [wx, wy, wz, isRight] = WHEEL_OFFSETS[w];

        subPos.set(wx, wy, wz);
        subQuat.identity();
        partMat.compose(subPos, subQuat, oneScale);
        finalMat.multiplyMatrices(carMat, partMat);
        wheelsRef.current.setMatrixAt(wIdx, finalMat);

        // Pirelli sidewall stripe slightly proud of outer wheel face
        subPos.set(wx + (isRight ? 0.2 : -0.2), wy, wz);
        subEuler.set(0, Math.PI / 2, 0);
        subQuat.setFromEuler(subEuler);
        partMat.compose(subPos, subQuat, oneScale);
        finalMat.multiplyMatrices(carMat, partMat);
        sidewallsRef.current.setMatrixAt(wIdx, finalMat);
        colorTmp.set(compColor);
        sidewallsRef.current.setColorAt(wIdx, colorTmp);
      }

      // Selected player ground highlight ring
      if (car.driverId === selectedRef.current && highlightRef.current) {
        const pulse = 1 + Math.sin(clock.elapsedTime * 5) * 0.08;
        highlightRef.current.position.set(cx, pose.y + 0.08, cz);
        highlightRef.current.scale.set(pulse, pulse, 1);
      }
    }

    monocoqueRef.current.instanceMatrix.needsUpdate = true;
    if (monocoqueRef.current.instanceColor) monocoqueRef.current.instanceColor.needsUpdate = true;
    sidepodLRef.current.instanceMatrix.needsUpdate = true;
    if (sidepodLRef.current.instanceColor) sidepodLRef.current.instanceColor.needsUpdate = true;
    sidepodRRef.current.instanceMatrix.needsUpdate = true;
    if (sidepodRRef.current.instanceColor) sidepodRRef.current.instanceColor.needsUpdate = true;
    floorRef.current.instanceMatrix.needsUpdate = true;
    haloRef.current.instanceMatrix.needsUpdate = true;
    sharkFinRef.current.instanceMatrix.needsUpdate = true;
    if (sharkFinRef.current.instanceColor) sharkFinRef.current.instanceColor.needsUpdate = true;
    frontWingRef.current.instanceMatrix.needsUpdate = true;
    if (frontWingRef.current.instanceColor) frontWingRef.current.instanceColor.needsUpdate = true;
    rearWingRef.current.instanceMatrix.needsUpdate = true;
    if (rearWingRef.current.instanceColor) rearWingRef.current.instanceColor.needsUpdate = true;
    helmetRef.current.instanceMatrix.needsUpdate = true;
    if (helmetRef.current.instanceColor) helmetRef.current.instanceColor.needsUpdate = true;
    ersLightRef.current.instanceMatrix.needsUpdate = true;
    if (ersLightRef.current.instanceColor) ersLightRef.current.instanceColor.needsUpdate = true;
    wheelsRef.current.instanceMatrix.needsUpdate = true;
    sidewallsRef.current.instanceMatrix.needsUpdate = true;
    if (sidewallsRef.current.instanceColor) sidewallsRef.current.instanceColor.needsUpdate = true;

    // Update 3D Pit Exit Projection beacon
    const proj = state.pitProjections[selectedRef.current];
    if (pitGhostRef.current) {
      if (proj) {
        const gp = getInterpolatedTrackPose(circuit, proj.predictedLapProgress);
        pitGhostRef.current.visible = true;
        pitGhostRef.current.position.set(
          gp.x,
          gp.y + 0.65 + Math.sin(clock.elapsedTime * 4) * 0.16,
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
      {/* Glossy Clearcoat Metallic Monocoques & Sidepods */}
      <instancedMesh frustumCulled={false} ref={monocoqueRef} args={[geo.monocoque, undefined, 20]}>
        <meshPhysicalMaterial
          roughness={0.22}
          metalness={0.48}
          clearcoat={1.0}
          clearcoatRoughness={0.08}
        />
      </instancedMesh>
      <instancedMesh frustumCulled={false} ref={sidepodLRef} args={[geo.sidepodLeft, undefined, 20]}>
        <meshPhysicalMaterial
          roughness={0.22}
          metalness={0.48}
          clearcoat={1.0}
          clearcoatRoughness={0.08}
        />
      </instancedMesh>
      <instancedMesh frustumCulled={false} ref={sidepodRRef} args={[geo.sidepodRight, undefined, 20]}>
        <meshPhysicalMaterial
          roughness={0.22}
          metalness={0.48}
          clearcoat={1.0}
          clearcoatRoughness={0.08}
        />
      </instancedMesh>

      {/* Carbon Venturi Floor & FIA Halo */}
      <instancedMesh frustumCulled={false} ref={floorRef} args={[geo.floor, undefined, 20]}>
        <meshStandardMaterial map={carbonTex} color="#1a202c" roughness={0.42} metalness={0.35} />
      </instancedMesh>
      <instancedMesh frustumCulled={false} ref={haloRef} args={[geo.halo, undefined, 20]}>
        <meshStandardMaterial color="#141821" roughness={0.32} metalness={0.55} />
      </instancedMesh>

      {/* Dorsal Shark Fin */}
      <instancedMesh frustumCulled={false} ref={sharkFinRef} args={[geo.sharkFin, undefined, 20]}>
        <meshPhysicalMaterial roughness={0.25} metalness={0.45} clearcoat={0.85} />
      </instancedMesh>

      {/* Swept Front Wing & Active Aero Rear Wing */}
      <instancedMesh frustumCulled={false} ref={frontWingRef} args={[geo.frontWingMain, undefined, 20]}>
        <meshPhysicalMaterial roughness={0.26} metalness={0.48} clearcoat={0.85} />
      </instancedMesh>
      <instancedMesh frustumCulled={false} ref={rearWingRef} args={[geo.rearWingFlap, undefined, 20]}>
        <meshPhysicalMaterial roughness={0.22} metalness={0.45} clearcoat={0.9} />
      </instancedMesh>

      {/* Driver Helmets */}
      <instancedMesh frustumCulled={false} ref={helmetRef} args={[undefined, undefined, 20]}>
        <sphereGeometry args={[0.15, 14, 12]} />
        <meshPhysicalMaterial roughness={0.14} metalness={0.55} clearcoat={1} />
      </instancedMesh>

      {/* Rear FIA ERS / Override LED Light */}
      <instancedMesh frustumCulled={false} ref={ersLightRef} args={[undefined, undefined, 20]}>
        <boxGeometry args={[0.08, 0.16, 0.08]} />
        <meshBasicMaterial />
      </instancedMesh>

      {/* 80 Sculpted Rounded F1 Wheels & Pirelli Sidewall Compound Rings */}
      <instancedMesh frustumCulled={false} ref={wheelsRef} args={[geo.tyreRear, undefined, 80]}>
        <meshStandardMaterial color="#16181f" roughness={0.78} metalness={0.08} />
      </instancedMesh>
      <instancedMesh frustumCulled={false} ref={sidewallsRef} args={[geo.sidewallRing, undefined, 80]}>
        <meshBasicMaterial side={THREE.DoubleSide} />
      </instancedMesh>

      {/* Selected player ground indicator */}
      <mesh ref={highlightRef} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[1.15, 1.45, 28]} />
        <meshBasicMaterial color="#ffffff" transparent opacity={0.8} side={THREE.DoubleSide} />
      </mesh>

      {/* 3D Pit Exit Projection Beacon */}
      <mesh ref={pitGhostRef} visible={false}>
        <octahedronGeometry args={[0.55, 0]} />
        <meshBasicMaterial color="#22c55e" wireframe />
      </mesh>
    </group>
  );
}

/**
 * Theatre.js + Broadcast Camera & Atmosphere Rig.
 * Reads @theatre/core sheet object values directly inside useFrame (no @theatre/r3f).
 */
function BroadcastCameraAndAtmosphere({
  simClient,
  circuit,
  selectedDriverId,
  cameraMode,
}: {
  simClient: SimWorkerClient;
  circuit: CircuitDefinition;
  selectedDriverId: string;
  cameraMode: AppSettings['cameraMode'];
}) {
  const { camera, scene } = useThree();
  const dirLightRef = useRef<THREE.DirectionalLight | null>(null);
  const scLightRef = useRef<THREE.PointLight | null>(null);

  const selectedRef = useRef(selectedDriverId);
  selectedRef.current = selectedDriverId;
  const modeRef = useRef(cameraMode);
  modeRef.current = cameraMode;

  const targetPos = useMemo(() => new THREE.Vector3(), []);
  const lookAtPos = useMemo(() => new THREE.Vector3(), []);
  const smoothLookAt = useMemo(() => new THREE.Vector3(0, 0, 0), []);
  const wasInPitRef = useRef(false);
  const theatre = useMemo(() => getTheatreController(), []);

  useEffect(() => {
    theatre.playGridSweep();
  }, [circuit.id, theatre]);

  useFrame(({ clock }, delta) => {
    const state = simClient.latestState;
    if (!state) return;

    const selected =
      state.cars.find((c) => c.driverId === selectedRef.current) ?? state.cars[0];
    const pose = getInterpolatedTrackPose(circuit, selected.lapProgress);

    if (selected.inPitLane && !wasInPitRef.current) {
      theatre.playPitStopSequence();
    }
    wasInPitRef.current = selected.inPitLane;

    const rigVal = theatre.broadcastRig.value;
    const pitVal = theatre.pitCam.value;

    const mode = modeRef.current;
    const zoom = pitVal.zoomFactor;

    if (mode === 'OVERVIEW') {
      targetPos.set(
        Math.sin(rigVal.sweepAngle) * 18,
        56 + rigVal.heightBoost * 0.45,
        44 * zoom
      );
      lookAtPos.set(0, 0, 0);
    } else if (mode === 'CHASE') {
      const dist = 4.9 * zoom;
      targetPos.set(
        pose.x - Math.sin(pose.heading) * dist,
        pose.y + 2.15 * zoom + rigVal.heightBoost * 0.12,
        pose.z - Math.cos(pose.heading) * dist
      );
      lookAtPos.set(
        pose.x + Math.sin(pose.heading) * 3.5,
        pose.y + 0.45,
        pose.z + Math.cos(pose.heading) * 3.5
      );
    } else if (mode === 'ONBOARD') {
      targetPos.set(
        pose.x - Math.sin(pose.heading) * 0.25,
        pose.y + 0.85,
        pose.z - Math.cos(pose.heading) * 0.25
      );
      lookAtPos.set(
        pose.x + Math.sin(pose.heading) * 14,
        pose.y + 0.48,
        pose.z + Math.cos(pose.heading) * 14
      );
    } else {
      // Closer, dramatic TV broadcast helicopter angle showing the sculpted F1 2026 cars clearly
      const angle = clock.elapsedTime * 0.08 + rigVal.sweepAngle;
      const dist = 10.5 * zoom;
      targetPos.set(
        pose.x + Math.sin(angle) * dist,
        pose.y + 6.4 * zoom + rigVal.heightBoost * 0.65,
        pose.z + Math.cos(angle) * dist
      );
      lookAtPos.set(pose.x, pose.y + 0.35, pose.z);
    }

    const lerpRate = Math.min(1, delta * (mode === 'ONBOARD' ? 14 : 4.8));
    camera.position.lerp(targetPos, lerpRate);
    smoothLookAt.lerp(lookAtPos, lerpRate);
    camera.lookAt(smoothLookAt);
    camera.rotation.z += pitVal.dutchRoll;

    if (camera instanceof THREE.PerspectiveCamera) {
      const targetFov = mode === 'ONBOARD' ? 62 : mode === 'CHASE' ? 48 : rigVal.fov;
      if (Math.abs(camera.fov - targetFov) > 0.1) {
        camera.fov += (targetFov - camera.fov) * Math.min(1, delta * 4);
        camera.updateProjectionMatrix();
      }
    }

    const wetness = state.trackWetness / 100;
    if (dirLightRef.current) {
      dirLightRef.current.intensity = 1.9 - wetness * 1.1;
    }
    const bgHex =
      state.weather === 'HEAVY_RAIN'
        ? '#0f1722'
        : state.weather === 'LIGHT_RAIN'
          ? '#131d2b'
          : '#0e1624';
    if (scene.background instanceof THREE.Color) {
      scene.background.lerp(new THREE.Color(bgHex), Math.min(1, delta * 1.5));
    }
    if (scene.fog instanceof THREE.FogExp2) {
      const targetDensity = 0.004 + wetness * 0.0085;
      scene.fog.density += (targetDensity - scene.fog.density) * Math.min(1, delta * 2);
      scene.fog.color.lerp(new THREE.Color(bgHex), Math.min(1, delta * 1.5));
    }

    if (scLightRef.current) {
      const isSc = state.flag === 'SC' || state.flag === 'VSC';
      scLightRef.current.intensity = isSc
        ? (0.5 + 0.5 * Math.sin(clock.elapsedTime * 9)) * 18
        : 0;
      scLightRef.current.position.set(pose.x, pose.y + 6, pose.z);
    }
  });

  return (
    <>
      <color attach="background" args={['#0e1624']} />
      <fogExp2 attach="fog" args={['#0e1624', 0.0042]} />

      {/* Offline Sky / Stadium Reflections so glossy F1 clearcoat paint gleams */}
      <Environment resolution={128}>
        <Lightformer
          form="rect"
          intensity={2.4}
          color="#ffffff"
          position={[0, 12, 0]}
          rotation={[Math.PI / 2, 0, 0]}
          scale={[24, 24, 1]}
        />
        <Lightformer
          form="ring"
          intensity={1.5}
          color="#bae6fd"
          position={[0, 5, 14]}
          scale={[12, 12, 1]}
        />
      </Environment>

      <ambientLight intensity={0.45} color="#cbd5e1" />
      <directionalLight
        ref={dirLightRef}
        position={[35, 55, 28]}
        intensity={1.85}
        color="#fff7ed"
      />
      <hemisphereLight args={['#7dd3fc', '#0f172a', 0.5]} />
      <pointLight ref={scLightRef} color="#f59e0b" intensity={0} distance={42} />
    </>
  );
}

export function TrackScene3D({
  simClient,
  circuitId,
  selectedDriverId,
  cameraMode,
  batterySaver,
  onFallback2D,
}: TrackScene3DProps) {
  const circuit = useMemo(() => getCircuitById(circuitId), [circuitId]);

  return (
    <div className="viewport-canvas-wrap">
      <WebGLErrorBoundary onFallback={onFallback2D}>
        <Canvas
          dpr={batterySaver ? [1, 1.35] : [1, 2]}
          camera={{ position: [0, 16, 22], fov: 46, near: 0.2, far: 300 }}
          gl={{
            antialias: !batterySaver,
            powerPreference: batterySaver ? 'low-power' : 'high-performance',
            toneMapping: THREE.ACESFilmicToneMapping,
            toneMappingExposure: 1.1,
          }}
        >
          <BroadcastCameraAndAtmosphere
            simClient={simClient}
            circuit={circuit}
            selectedDriverId={selectedDriverId}
            cameraMode={cameraMode}
          />
          <CircuitEnvironment circuit={circuit} simClient={simClient} />
          <RacingCarsInstanced
            simClient={simClient}
            circuit={circuit}
            selectedDriverId={selectedDriverId}
          />
        </Canvas>
      </WebGLErrorBoundary>
    </div>
  );
}
