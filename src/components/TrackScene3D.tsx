import { Component, type ReactNode, useEffect, useMemo, useRef } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { getTheatreController } from '../choreography/theatre';
import { getCircuitById, getInterpolatedTrackPose } from '../engine/circuits';
import { COMPOUND_SPECS } from '../engine/physics';
import type { AppSettings, CircuitDefinition } from '../engine/types';
import type { SimWorkerClient } from '../worker/simClient';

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

/** Builds procedural ribbon geometry for the circuit asphalt and kerbs */
function buildTrackRibbonGeometry(
  circuit: CircuitDefinition,
  halfWidth: number,
  yOffset = 0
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
    // Perpendicular right vector on XZ plane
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
    uvs.push(0, i / 12, 1, i / 12);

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

/** Procedural Track, Kerbs, Instanced Lighting Pylons & Grandstands */
function CircuitEnvironment({
  circuit,
  simClient,
}: {
  circuit: CircuitDefinition;
  simClient: SimWorkerClient;
}) {
  const asphaltGeo = useMemo(() => buildTrackRibbonGeometry(circuit, 2.35, 0.04), [circuit]);
  const kerbGeo = useMemo(() => buildTrackRibbonGeometry(circuit, 2.85, 0.015), [circuit]);
  const xZoneGeo = useMemo(() => buildTrackRibbonGeometry(circuit, 0.22, 0.055), [circuit]);

  const asphaltMatRef = useRef<THREE.MeshStandardMaterial | null>(null);
  const pylonInstRef = useRef<THREE.InstancedMesh | null>(null);
  const treeInstRef = useRef<THREE.InstancedMesh | null>(null);
  const rainInstRef = useRef<THREE.InstancedMesh | null>(null);

  const pts = circuit.sampledPoints ?? [];
  const pylonCount = 40;
  const treeCount = 60;
  const rainCount = 260;

  // Populate static InstancedMeshes once per circuit (strict iOS performance optimization)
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
        dummy.position.set(p.x + rx * 4.4 * side, p.y + 2.2, p.z + rz * 4.4 * side);
        dummy.rotation.set(0, Math.atan2(tx, tz), 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        pylonInstRef.current.setMatrixAt(i, dummy.matrix);
      }
      pylonInstRef.current.instanceMatrix.needsUpdate = true;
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
        const dist = 7.5 + (i % 5) * 2.4;
        const h = 1.8 + (i % 4) * 0.65;
        dummy.position.set(p.x + rx * dist * side, p.y + h * 0.5, p.z + rz * dist * side);
        dummy.rotation.set(0, i * 0.7, 0);
        dummy.scale.set(1.2, h, 1.2);
        dummy.updateMatrix();
        treeInstRef.current.setMatrixAt(i, dummy.matrix);
      }
      treeInstRef.current.instanceMatrix.needsUpdate = true;
    }
  }, [pts]);

  // Rain drop positions mutated directly in useFrame (zero React setState)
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
      // Wet tarmac becomes dark and specular
      asphaltMatRef.current.roughness = 0.85 - wetness * 0.68;
      asphaltMatRef.current.metalness = 0.08 + wetness * 0.35;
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
      {/* Terrain plane */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.25, 0]} receiveShadow>
        <planeGeometry args={[240, 240]} />
        <meshStandardMaterial color="#131c1a" roughness={0.96} metalness={0.02} />
      </mesh>

      {/* Outer kerb ribbon */}
      <mesh geometry={kerbGeo} receiveShadow>
        <meshStandardMaterial color="#b91c1c" roughness={0.75} />
      </mesh>

      {/* Track asphalt ribbon */}
      <mesh geometry={asphaltGeo} receiveShadow>
        <meshStandardMaterial
          ref={asphaltMatRef}
          color="#242a34"
          roughness={0.85}
          metalness={0.08}
        />
      </mesh>

      {/* Center racing telemetry line */}
      <mesh geometry={xZoneGeo}>
        <meshBasicMaterial color="#38bdf8" transparent opacity={0.22} />
      </mesh>

      {/* Start/Finish Gantry & Pit Building */}
      <group position={[sf.x, sf.y, sf.z]} rotation={[0, sfRot, 0]}>
        <mesh position={[-3.3, 1.9, 0]}>
          <boxGeometry args={[0.35, 3.8, 0.35]} />
          <meshStandardMaterial color="#cbd5e1" metalness={0.5} roughness={0.3} />
        </mesh>
        <mesh position={[3.3, 1.9, 0]}>
          <boxGeometry args={[0.35, 3.8, 0.35]} />
          <meshStandardMaterial color="#cbd5e1" metalness={0.5} roughness={0.3} />
        </mesh>
        <mesh position={[0, 3.65, 0]}>
          <boxGeometry args={[7.2, 0.65, 0.5]} />
          <meshStandardMaterial color="#0f172a" emissive="#e10600" emissiveIntensity={0.35} />
        </mesh>
        {/* Pit Wall / Garage Complex */}
        <mesh position={[6.2, 1.2, -4]}>
          <boxGeometry args={[3.4, 2.4, 16]} />
          <meshStandardMaterial color="#1e293b" metalness={0.3} roughness={0.5} />
        </mesh>
      </group>

      {/* Instanced Trackside Light Pylons */}
      <instancedMesh ref={pylonInstRef} args={[undefined, undefined, pylonCount]}>
        <cylinderGeometry args={[0.09, 0.14, 4.4, 6]} />
        <meshStandardMaterial color="#64748b" metalness={0.6} roughness={0.35} />
      </instancedMesh>

      {/* Instanced Stylized Trackside Trees / Grandstand Pillars */}
      <instancedMesh ref={treeInstRef} args={[undefined, undefined, treeCount]}>
        <coneGeometry args={[1.1, 2.2, 6]} />
        <meshStandardMaterial color="#1f3a2e" roughness={0.9} />
      </instancedMesh>

      {/* Instanced Dynamic Rain Particles */}
      <instancedMesh ref={rainInstRef} args={[undefined, undefined, rainCount]} visible={false}>
        <boxGeometry args={[1, 1, 1]} />
        <meshBasicMaterial color="#93c5fd" transparent opacity={0.48} />
      </instancedMesh>
    </group>
  );
}

/**
 * 20 Procedural F1 2026 Cars driven by direct ref mutation inside useFrame (ZERO setState).
 * Uses InstancedMesh for bodies, wings, and wheels so all 20 cars render in only 4 draw calls!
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
  const chassisRef = useRef<THREE.InstancedMesh | null>(null);
  const rearWingRef = useRef<THREE.InstancedMesh | null>(null);
  const tyreRingRef = useRef<THREE.InstancedMesh | null>(null);
  const highlightRef = useRef<THREE.Mesh | null>(null);
  const pitGhostRef = useRef<THREE.Mesh | null>(null);

  const selectedRef = useRef(selectedDriverId);
  selectedRef.current = selectedDriverId;

  const dummy = useMemo(() => new THREE.Object3D(), []);
  const wingDummy = useMemo(() => new THREE.Object3D(), []);
  const colorTmp = useMemo(() => new THREE.Color(), []);

  useFrame(({ clock }) => {
    const state = simClient.latestState;
    if (!state || !chassisRef.current || !rearWingRef.current || !tyreRingRef.current) return;

    const cars = state.cars;
    for (let i = 0; i < cars.length; i++) {
      const car = cars[i];
      const pose = getInterpolatedTrackPose(circuit, car.lapProgress);
      // Slight lateral racing line offset by position so overtaking cars sit side-by-side
      const lateralOffset = car.inPitLane
        ? 3.1
        : ((car.position % 3) - 1) * 0.55;
      const rightX = Math.cos(pose.heading);
      const rightZ = -Math.sin(pose.heading);

      const cx = pose.x + rightX * lateralOffset;
      const cy = pose.y + 0.24;
      const cz = pose.z + rightZ * lateralOffset;

      // Main chassis
      dummy.position.set(cx, cy, cz);
      dummy.rotation.set(0, pose.heading, 0);
      dummy.scale.set(0.62, 0.26, 1.65);
      dummy.updateMatrix();
      chassisRef.current.setMatrixAt(i, dummy.matrix);
      colorTmp.set(car.teamColor);
      chassisRef.current.setColorAt(i, colorTmp);

      // Active Aero 2026 Rear Wing (tilts flat in X-Mode, upright in Z-Mode)
      const backX = cx - Math.sin(pose.heading) * 0.72;
      const backZ = cz - Math.cos(pose.heading) * 0.72;
      wingDummy.position.set(backX, cy + 0.24, backZ);
      wingDummy.rotation.set(car.activeAero === 'X' ? 0.06 : 0.42, pose.heading, 0);
      wingDummy.scale.set(0.68, 0.08, 0.26);
      wingDummy.updateMatrix();
      rearWingRef.current.setMatrixAt(i, wingDummy.matrix);
      colorTmp.set(car.overrideActive ? '#38bdf8' : car.activeAero === 'X' ? '#e2e8f0' : car.teamAccent);
      rearWingRef.current.setColorAt(i, colorTmp);

      // Tyre compound marker halo above cockpit
      dummy.position.set(cx, cy + 0.36, cz);
      dummy.rotation.set(0, pose.heading, 0);
      dummy.scale.set(0.28, 0.08, 0.28);
      dummy.updateMatrix();
      tyreRingRef.current.setMatrixAt(i, dummy.matrix);
      colorTmp.set(COMPOUND_SPECS[car.compound].color);
      tyreRingRef.current.setColorAt(i, colorTmp);

      // Highlight ring under selected driver
      if (car.driverId === selectedRef.current && highlightRef.current) {
        const pulse = 1 + Math.sin(clock.elapsedTime * 5) * 0.1;
        highlightRef.current.position.set(cx, pose.y + 0.09, cz);
        highlightRef.current.scale.set(pulse, pulse, 1);
      }
    }

    chassisRef.current.instanceMatrix.needsUpdate = true;
    if (chassisRef.current.instanceColor) chassisRef.current.instanceColor.needsUpdate = true;
    rearWingRef.current.instanceMatrix.needsUpdate = true;
    if (rearWingRef.current.instanceColor) rearWingRef.current.instanceColor.needsUpdate = true;
    tyreRingRef.current.instanceMatrix.needsUpdate = true;
    if (tyreRingRef.current.instanceColor) tyreRingRef.current.instanceColor.needsUpdate = true;

    // Update 3D Pit Exit Projection beacon
    const proj = state.pitProjections[selectedRef.current];
    if (pitGhostRef.current) {
      if (proj) {
        const gp = getInterpolatedTrackPose(circuit, proj.predictedLapProgress);
        pitGhostRef.current.visible = true;
        pitGhostRef.current.position.set(gp.x, gp.y + 0.45 + Math.sin(clock.elapsedTime * 4) * 0.15, gp.z);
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
      <instancedMesh ref={chassisRef} args={[undefined, undefined, 20]} castShadow>
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial roughness={0.3} metalness={0.55} />
      </instancedMesh>

      <instancedMesh ref={rearWingRef} args={[undefined, undefined, 20]}>
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial roughness={0.25} metalness={0.4} />
      </instancedMesh>

      <instancedMesh ref={tyreRingRef} args={[undefined, undefined, 20]}>
        <cylinderGeometry args={[1, 1, 1, 12]} />
        <meshBasicMaterial />
      </instancedMesh>

      {/* Selected player ground indicator */}
      <mesh ref={highlightRef} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[1.05, 1.38, 24]} />
        <meshBasicMaterial color="#ffffff" transparent opacity={0.85} side={THREE.DoubleSide} />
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

    // Trigger Theatre.js Pit Stop choreography when selected car enters pit lane
    if (selected.inPitLane && !wasInPitRef.current) {
      theatre.playPitStopSequence();
    }
    wasInPitRef.current = selected.inPitLane;

    // Sample @theatre/core values directly
    const rigVal = theatre.broadcastRig.value;
    const pitVal = theatre.pitCam.value;

    const mode = modeRef.current;
    const zoom = pitVal.zoomFactor;

    if (mode === 'OVERVIEW') {
      targetPos.set(
        Math.sin(rigVal.sweepAngle) * 18,
        58 + rigVal.heightBoost * 0.5,
        46 * zoom
      );
      lookAtPos.set(0, 0, 0);
    } else if (mode === 'CHASE') {
      const dist = 7.2 * zoom;
      targetPos.set(
        pose.x - Math.sin(pose.heading) * dist,
        pose.y + 3.2 * zoom + rigVal.heightBoost * 0.15,
        pose.z - Math.cos(pose.heading) * dist
      );
      lookAtPos.set(
        pose.x + Math.sin(pose.heading) * 4,
        pose.y + 0.5,
        pose.z + Math.cos(pose.heading) * 4
      );
    } else if (mode === 'ONBOARD') {
      targetPos.set(
        pose.x - Math.sin(pose.heading) * 0.35,
        pose.y + 1.05,
        pose.z - Math.cos(pose.heading) * 0.35
      );
      lookAtPos.set(
        pose.x + Math.sin(pose.heading) * 14,
        pose.y + 0.55,
        pose.z + Math.cos(pose.heading) * 14
      );
    } else {
      // TV_HELI broadcast camera with Theatre.js grid sweep blend
      const angle = clock.elapsedTime * 0.08 + rigVal.sweepAngle;
      const dist = 16.5 * zoom;
      targetPos.set(
        pose.x + Math.sin(angle) * dist,
        pose.y + 11.5 * zoom + rigVal.heightBoost,
        pose.z + Math.cos(angle) * dist
      );
      lookAtPos.set(pose.x, pose.y + 0.4, pose.z);
    }

    const lerpRate = Math.min(1, delta * (mode === 'ONBOARD' ? 14 : 4.5));
    camera.position.lerp(targetPos, lerpRate);
    smoothLookAt.lerp(lookAtPos, lerpRate);
    camera.lookAt(smoothLookAt);
    camera.rotation.z += pitVal.dutchRoll;

    if (camera instanceof THREE.PerspectiveCamera) {
      const targetFov = mode === 'ONBOARD' ? 62 : rigVal.fov;
      if (Math.abs(camera.fov - targetFov) > 0.1) {
        camera.fov += (targetFov - camera.fov) * Math.min(1, delta * 4);
        camera.updateProjectionMatrix();
      }
    }

    // Dynamic Weather & Safety Car Atmosphere
    const wetness = state.trackWetness / 100;
    if (dirLightRef.current) {
      dirLightRef.current.intensity = 1.85 - wetness * 1.1;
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
      const targetDensity = 0.0042 + wetness * 0.009;
      scene.fog.density += (targetDensity - scene.fog.density) * Math.min(1, delta * 2);
      scene.fog.color.lerp(new THREE.Color(bgHex), Math.min(1, delta * 1.5));
    }

    // Safety Car amber pulse light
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
      <fogExp2 attach="fog" args={['#0e1624', 0.0045]} />
      <ambientLight intensity={0.62} color="#cbd5e1" />
      <directionalLight
        ref={dirLightRef}
        position={[35, 55, 28]}
        intensity={1.7}
        color="#fff7ed"
      />
      <hemisphereLight args={['#7dd3fc', '#0f172a', 0.45]} />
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
          camera={{ position: [0, 24, 34], fov: 46, near: 0.2, far: 300 }}
          gl={{ antialias: !batterySaver, powerPreference: batterySaver ? 'low-power' : 'high-performance' }}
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
