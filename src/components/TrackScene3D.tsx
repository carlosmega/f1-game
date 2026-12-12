import { Environment, Lightformer, useGLTF, useTexture } from '@react-three/drei';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Component, type ReactNode, Suspense, useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { getTheatreController } from '../choreography/theatre';
import { getCircuitById, getInterpolatedTrackPose } from '../engine/circuits';
import { COMPOUND_SPECS } from '../engine/physics';
import { getDriverById, getTeamById } from '../engine/teams';
import type { AppSettings, CircuitDefinition } from '../engine/types';
import type { SimWorkerClient } from '../worker/simClient';
import { getCarbonTexture, getKerbTexture } from './f1CarGeometries';
import { RB22CarModel } from './RB22CarModel';

/**
 * Scale the spline world up 2.6x so a 4.3km-7km F1 circuit has authentic proportions,
 * realistic 2x2 starting grid spacing, wide runoff gravel traps, and zero car overlapping.
 */
const TRACK_SCALE = 2.6;
const CAR_SCALE = 0.62;

interface TrackScene3DProps {
  simClient: SimWorkerClient;
  circuitId: string;
  selectedDriverId: string;
  cameraMode: AppSettings['cameraMode'];
  batterySaver: boolean;
  paused?: boolean;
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

/** Procedural soft dark radial shadow blob placed under each car to ground it firmly onto asphalt */
let cachedCarShadowTex: THREE.CanvasTexture | null = null;
function getCarShadowTexture(): THREE.CanvasTexture {
  if (cachedCarShadowTex) return cachedCarShadowTex;
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(64, 128, 12, 64, 128, 62);
  g.addColorStop(0, 'rgba(0, 0, 0, 0.85)');
  g.addColorStop(0.6, 'rgba(0, 0, 0, 0.45)');
  g.addColorStop(1, 'rgba(0, 0, 0, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 256);
  const tex = new THREE.CanvasTexture(c);
  cachedCarShadowTex = tex;
  return tex;
}

/** Procedural mowed-turf circuit grass texture */
let cachedGrassTex: THREE.CanvasTexture | null = null;
function getGrassTexture(): THREE.CanvasTexture {
  if (cachedGrassTex) return cachedGrassTex;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  for (let i = 0; i < 8; i++) {
    ctx.fillStyle = i % 2 === 0 ? '#27432a' : '#2d4d31';
    ctx.fillRect(0, i * 32, 256, 32);
  }
  for (let i = 0; i < 1600; i++) {
    ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.05)';
    ctx.fillRect((i * 53) % 256, (i * 97) % 256, 2, 2);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(36, 36);
  tex.colorSpace = THREE.SRGBColorSpace;
  cachedGrassTex = tex;
  return tex;
}

/** Procedural overhead sponsor bridge banner texture */
let cachedBridgeTex: THREE.CanvasTexture | null = null;
function getSponsorBridgeTexture(): THREE.CanvasTexture {
  if (cachedBridgeTex) return cachedBridgeTex;
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 192;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#0c121e';
  ctx.fillRect(0, 0, 1024, 192);
  ctx.fillStyle = '#e10600';
  ctx.fillRect(0, 0, 1024, 14);
  ctx.fillRect(0, 178, 1024, 14);
  ctx.fillStyle = '#f8fafc';
  ctx.font = 'italic 900 72px "Barlow Condensed", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('APEX 26   ·   PIRELLI   ·   HYBRID 350kW', 512, 98);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  cachedBridgeTex = tex;
  return tex;
}

/** Procedural sunlit-to-stormy atmospheric sky gradient dome */
function AtmosphericSkyDome({ simClient }: { simClient: SimWorkerClient }) {
  const matRef = useRef<THREE.ShaderMaterial | null>(null);

  const uniforms = useMemo(
    () => ({
      uTopColor: { value: new THREE.Color('#1d4f82') },
      uHorizonColor: { value: new THREE.Color('#9bc2df') },
      uGroundColor: { value: new THREE.Color('#273b2c') },
    }),
    []
  );

  const targetTop = useMemo(() => new THREE.Color(), []);
  const targetHorizon = useMemo(() => new THREE.Color(), []);

  useFrame((_, delta) => {
    if (!matRef.current) return;
    const state = simClient.latestState;
    const w = state ? state.trackWetness / 100 : 0;

    // Smooth shift from bright Grand Prix daylight sky to moody stormy overcast during rain
    targetTop.set(w > 0.5 ? '#1c2635' : w > 0.16 ? '#2d4057' : '#1b4f88');
    targetHorizon.set(w > 0.5 ? '#425164' : w > 0.16 ? '#677c94' : '#a8cde6');

    const step = Math.min(1, delta * 1.2);
    matRef.current.uniforms.uTopColor.value.lerp(targetTop, step);
    matRef.current.uniforms.uHorizonColor.value.lerp(targetHorizon, step);
  });

  return (
    <mesh scale={[420, 420, 420]}>
      <sphereGeometry args={[1, 24, 16]} />
      <shaderMaterial
        ref={matRef}
        side={THREE.BackSide}
        depthWrite={false}
        uniforms={uniforms}
        vertexShader={`
          varying vec3 vWorldPos;
          void main() {
            vec4 wp = modelMatrix * vec4(position, 1.0);
            vWorldPos = normalize(wp.xyz);
            gl_Position = projectionMatrix * viewMatrix * wp;
          }
        `}
        fragmentShader={`
          uniform vec3 uTopColor;
          uniform vec3 uHorizonColor;
          uniform vec3 uGroundColor;
          varying vec3 vWorldPos;
          void main() {
            float h = vWorldPos.y;
            vec3 col = h >= 0.0
              ? mix(uHorizonColor, uTopColor, pow(clamp(h, 0.0, 1.0), 0.55))
              : mix(uHorizonColor, uGroundColor, clamp(-h * 3.0, 0.0, 1.0));
            gl_FragColor = vec4(col, 1.0);
          }
        `}
      />
    </mesh>
  );
}

/** Builds scaled ribbon geometry along the circuit spline */
function buildTrackRibbonGeometry(
  circuit: CircuitDefinition,
  halfWidth: number,
  yOffset = 0,
  uvRepeatPerSample = 0.35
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
    const px = p.x * TRACK_SCALE;
    const py = p.y * TRACK_SCALE;
    const pz = p.z * TRACK_SCALE;
    const tx = (next.x - p.x) * TRACK_SCALE;
    const tz = (next.z - p.z) * TRACK_SCALE;
    const len = Math.hypot(tx, tz) || 1;
    const rx = -tz / len;
    const rz = tx / len;

    positions.push(
      px - rx * halfWidth,
      py + yOffset,
      pz - rz * halfWidth,
      px + rx * halfWidth,
      py + yOffset,
      pz + rz * halfWidth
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

/** Realistic Grand Prix Circuit Environment: Asphalt, Kerbs, Gravel Traps, Bridges, Grandstands & Rain */
function CircuitEnvironment({
  circuit,
  simClient,
}: {
  circuit: CircuitDefinition;
  simClient: SimWorkerClient;
}) {
  const gravelGeo = useMemo(() => buildTrackRibbonGeometry(circuit, 9.2, 0.005, 0.2), [circuit]);
  const kerbGeo = useMemo(() => buildTrackRibbonGeometry(circuit, 5.45, 0.025, 0.85), [circuit]);
  const asphaltGeo = useMemo(() => buildTrackRibbonGeometry(circuit, 4.75, 0.055, 0.55), [circuit]);

  const [asphaltDiff, asphaltNor, asphaltRough] = useTexture([
    '/textures/asphalt_diff.jpg',
    '/textures/asphalt_nor.jpg',
    '/textures/asphalt_rough.jpg',
  ]);
  useEffect(() => {
    for (const tex of [asphaltDiff, asphaltNor, asphaltRough]) {
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.anisotropy = 4;
      tex.needsUpdate = true;
    }
    asphaltDiff.colorSpace = THREE.SRGBColorSpace;
  }, [asphaltDiff, asphaltNor, asphaltRough]);

  const kerbTex = useMemo(() => getKerbTexture(), []);
  const grassTex = useMemo(() => getGrassTexture(), []);
  const bridgeTex = useMemo(() => getSponsorBridgeTexture(), []);

  const asphaltMatRef = useRef<THREE.MeshStandardMaterial | null>(null);
  const barrierInstRef = useRef<THREE.InstancedMesh | null>(null);
  const pylonInstRef = useRef<THREE.InstancedMesh | null>(null);
  const treeInstRef = useRef<THREE.InstancedMesh | null>(null);
  const rainInstRef = useRef<THREE.InstancedMesh | null>(null);

  const pts = circuit.sampledPoints ?? [];
  const barrierCount = 120;
  const pylonCount = 48;
  const treeCount = 70;
  const rainCount = 320;

  useEffect(() => {
    const dummy = new THREE.Object3D();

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
        dummy.position.set(
          p.x * TRACK_SCALE + rx * 9.6 * side,
          p.y * TRACK_SCALE + 0.52,
          p.z * TRACK_SCALE + rz * 9.6 * side
        );
        dummy.rotation.set(0, Math.atan2(tx, tz), 0);
        dummy.scale.set(0.42, 0.95, 5.2);
        dummy.updateMatrix();
        barrierInstRef.current.setMatrixAt(i, dummy.matrix);
      }
      barrierInstRef.current.instanceMatrix.needsUpdate = true;
    }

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
        dummy.position.set(
          p.x * TRACK_SCALE + rx * 11.4 * side,
          p.y * TRACK_SCALE + 4.4,
          p.z * TRACK_SCALE + rz * 11.4 * side
        );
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
        const dist = 17 + (i % 5) * 6.5;
        const s = 2.1 + (i % 4) * 0.65;
        dummy.position.set(
          p.x * TRACK_SCALE + rx * dist * side,
          p.y * TRACK_SCALE + s * 1.1,
          p.z * TRACK_SCALE + rz * dist * side
        );
        dummy.rotation.set(0, i * 0.7, 0);
        dummy.scale.set(s * 1.2, s * 1.4, s * 1.2);
        dummy.updateMatrix();
        treeInstRef.current.setMatrixAt(i, dummy.matrix);
      }
      treeInstRef.current.instanceMatrix.needsUpdate = true;
    }
  }, [pts]);

  const rainSeeds = useMemo(
    () =>
      Array.from({ length: rainCount }, (_, i) => ({
        x: ((i * 79.3) % 240) - 120,
        y: (i * 2.1) % 32,
        z: ((i * 113.1) % 220) - 110,
        speed: 28 + (i % 7) * 3.0,
      })),
    []
  );
  const rainDummy = useMemo(() => new THREE.Object3D(), []);

  useFrame((_, delta) => {
    const state = simClient.latestState;
    const wetness = state ? state.trackWetness / 100 : 0;

    if (asphaltMatRef.current) {
      asphaltMatRef.current.roughness = 0.85 - wetness * 0.7;
      asphaltMatRef.current.metalness = 0.08 + wetness * 0.45;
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
            if (s.y < 0) s.y = 32;
            rainDummy.position.set(s.x, s.y, s.z);
            rainDummy.scale.set(0.06, 1.3, 0.06);
          }
          rainDummy.updateMatrix();
          rainInstRef.current.setMatrixAt(i, rainDummy.matrix);
        }
        rainInstRef.current.instanceMatrix.needsUpdate = true;
      }
    }
  });

  // Start/finish + secondary sponsor bridge poses
  const bridgePoses = useMemo(() => {
    return [0, 0.34, 0.68].map((prog) => {
      const pose = getInterpolatedTrackPose(circuit, prog);
      return {
        x: pose.x * TRACK_SCALE,
        y: pose.y * TRACK_SCALE,
        z: pose.z * TRACK_SCALE,
        heading: pose.heading,
        isStart: prog === 0,
      };
    });
  }, [circuit]);

  const sf = bridgePoses[0];

  return (
    <group>
      {/* Mowed Circuit Grass Terrain */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.22, 0]}>
        <planeGeometry args={[720, 720]} />
        <meshStandardMaterial map={grassTex} roughness={0.94} metalness={0.02} />
      </mesh>

      {/* Sandy Gravel Runoff Traps */}
      <mesh geometry={gravelGeo}>
        <meshStandardMaterial color="#8f8672" roughness={0.96} metalness={0.0} />
      </mesh>

      {/* Painted FIA Red/White Kerbs */}
      <mesh geometry={kerbGeo}>
        <meshStandardMaterial map={kerbTex} roughness={0.72} metalness={0.04} />
      </mesh>

      {/* Real Poly Haven CC0 Photographic Asphalt PBR Surface */}
      <mesh geometry={asphaltGeo}>
        <meshStandardMaterial
          ref={asphaltMatRef}
          map={asphaltDiff}
          normalMap={asphaltNor}
          normalScale={new THREE.Vector2(0.75, 0.75)}
          roughnessMap={asphaltRough}
          roughness={0.88}
          metalness={0.08}
        />
      </mesh>

      {/* Overhead Sponsor Bridges & FIA Start Light Gantry */}
      {bridgePoses.map((bp, idx) => (
        <group key={idx} position={[bp.x, bp.y, bp.z]} rotation={[0, bp.heading, 0]}>
          <mesh position={[-6.4, 3.2, 0]}>
            <boxGeometry args={[0.55, 6.4, 0.55]} />
            <meshStandardMaterial color="#cbd5e1" metalness={0.6} roughness={0.3} />
          </mesh>
          <mesh position={[6.4, 3.2, 0]}>
            <boxGeometry args={[0.55, 6.4, 0.55]} />
            <meshStandardMaterial color="#cbd5e1" metalness={0.6} roughness={0.3} />
          </mesh>
          <mesh position={[0, 5.7, 0]}>
            <boxGeometry args={[13.6, 1.5, 0.85]} />
            <meshStandardMaterial map={bridgeTex} roughness={0.4} metalness={0.2} />
          </mesh>
          {bp.isStart && (
            <>
              {/* 5 FIA Red Start Light Pods */}
              {[-2.4, -1.2, 0, 1.2, 2.4].map((lx, lIdx) => (
                <mesh key={lIdx} position={[lx, 4.7, 0.45]}>
                  <boxGeometry args={[0.38, 0.34, 0.22]} />
                  <meshStandardMaterial color="#111827" emissive="#ef4444" emissiveIntensity={0.8} />
                </mesh>
              ))}
              {/* Checkered Start/Finish Line Strip */}
              <mesh position={[0, 0.08, 0]} rotation={[-Math.PI / 2, 0, 0]}>
                <planeGeometry args={[9.4, 0.9]} />
                <meshBasicMaterial color="#f8fafc" />
              </mesh>
            </>
          )}
        </group>
      ))}

      {/* Main Pit Complex, Paddock Garages & Terraced Grandstands */}
      <group position={[sf.x, sf.y, sf.z]} rotation={[0, sf.heading, 0]}>
        {/* Pit Building + Glass Race Control Tower */}
        <mesh position={[13.5, 2.8, -14]}>
          <boxGeometry args={[7.5, 5.6, 44]} />
          <meshStandardMaterial color="#1e293b" metalness={0.35} roughness={0.45} />
        </mesh>
        <mesh position={[10.5, 6.4, -4]}>
          <boxGeometry args={[4.5, 2.6, 12]} />
          <meshStandardMaterial color="#0f172a" metalness={0.85} roughness={0.15} />
        </mesh>
        {/* Terraced Main Grandstand across pit wall */}
        <mesh position={[-14.5, 3.2, -12]} rotation={[0, 0, -0.22]}>
          <boxGeometry args={[8.0, 5.0, 42]} />
          <meshStandardMaterial color="#334155" roughness={0.65} />
        </mesh>
        <mesh position={[-13.0, 6.8, -12]}>
          <boxGeometry args={[9.5, 0.35, 44]} />
          <meshStandardMaterial color="#e2e8f0" roughness={0.4} metalness={0.4} />
        </mesh>
      </group>

      {/* Instanced White/Slate Trackside Safety Barriers */}
      <instancedMesh frustumCulled={false} ref={barrierInstRef} args={[undefined, undefined, barrierCount]}>
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial color="#cbd5e1" roughness={0.55} metalness={0.25} />
      </instancedMesh>

      {/* Instanced Trackside Lighting Pylons */}
      <instancedMesh frustumCulled={false} ref={pylonInstRef} args={[undefined, undefined, pylonCount]}>
        <cylinderGeometry args={[0.12, 0.2, 8.8, 6]} />
        <meshStandardMaterial color="#64748b" metalness={0.65} roughness={0.3} />
      </instancedMesh>

      {/* Instanced Rounded Foliage Trees (more natural than sharp cones) */}
      <instancedMesh frustumCulled={false} ref={treeInstRef} args={[undefined, undefined, treeCount]}>
        <dodecahedronGeometry args={[1.2, 1]} />
        <meshStandardMaterial color="#254829" roughness={0.92} />
      </instancedMesh>

      {/* Instanced Dynamic Rain Particles */}
      <instancedMesh frustumCulled={false} ref={rainInstRef} args={[undefined, undefined, rainCount]} visible={false}>
        <boxGeometry args={[1, 1, 1]} />
        <meshBasicMaterial color="#cbd5e1" transparent opacity={0.42} />
      </instancedMesh>
    </group>
  );
}

const WHEEL_OFFSETS: Array<[number, number, number, boolean]> = [
  [-0.84, 0.355, 1.72, false],
  [0.84, 0.355, 1.72, true],
  [-0.86, 0.365, -1.72, false],
  [0.86, 0.365, -1.72, true],
];

/**
 * 20 Ultra-Detailed Sculpted F1 2026 GLB Cars on Track rendered via shared InstancedMeshes!
 * Includes: smooth lofted GLB monocoques & sidepods, multi-element wings, halos, helmets,
 * spinning 18" wheels with Pirelli compound rings, grounded contact shadows, and smooth overtaking lanes.
 */
function RacingCarsGLBInstanced({
  simClient,
  circuit,
  selectedDriverId,
  batterySaver,
}: {
  simClient: SimWorkerClient;
  circuit: CircuitDefinition;
  selectedDriverId: string;
  batterySaver: boolean;
}) {
  const gltf = useGLTF('/models/f1-2026-track.glb');
  const carbonTex = useMemo(() => getCarbonTexture(), []);
  const shadowTex = useMemo(() => getCarShadowTexture(), []);

  // Extract sculpted BufferGeometries directly from our 25K-tri GLB model
  const glbGeos = useMemo(() => {
    const byName = new Map<string, THREE.BufferGeometry>();
    gltf.scene.traverse((obj) => {
      if (obj instanceof THREE.Mesh && obj.geometry) {
        byName.set(obj.name, obj.geometry);
      }
    });
    return {
      chassis: byName.get('Body_Chassis')!,
      sidepodL: byName.get('Body_Sidepod_L')!,
      sidepodR: byName.get('Body_Sidepod_R')!,
      sharkFin: byName.get('Body_SharkFin')!,
      floor: byName.get('Floor_Carbon')!,
      halo: byName.get('Halo_Carbon')!,
      frontWingMain: byName.get('FrontWing_Main')!,
      frontWingFlap: byName.get('FrontWing_ActiveFlap')!,
      rearWingMain: byName.get('RearWing_Main')!,
      rearWingFlap: byName.get('RearWing_ActiveFlap')!,
      rearEndplateL: byName.get('RearWing_Endplate_L')!,
      rearEndplateR: byName.get('RearWing_Endplate_R')!,
      helmet: byName.get('Helmet_Shell')!,
      tyre: byName.get('Wheel_Tyre_RL')!,
      sidewall: byName.get('Wheel_Sidewall_RL')!,
    };
  }, [gltf.scene]);

  const chassisRef = useRef<THREE.InstancedMesh | null>(null);
  const sidepodLRef = useRef<THREE.InstancedMesh | null>(null);
  const sidepodRRef = useRef<THREE.InstancedMesh | null>(null);
  const sharkFinRef = useRef<THREE.InstancedMesh | null>(null);
  const floorRef = useRef<THREE.InstancedMesh | null>(null);
  const haloRef = useRef<THREE.InstancedMesh | null>(null);
  const frontWingMainRef = useRef<THREE.InstancedMesh | null>(null);
  const frontWingFlapRef = useRef<THREE.InstancedMesh | null>(null);
  const rearWingMainRef = useRef<THREE.InstancedMesh | null>(null);
  const rearWingFlapRef = useRef<THREE.InstancedMesh | null>(null);
  const rearEndLRef = useRef<THREE.InstancedMesh | null>(null);
  const rearEndRRef = useRef<THREE.InstancedMesh | null>(null);
  const helmetRef = useRef<THREE.InstancedMesh | null>(null);
  const ersLightRef = useRef<THREE.InstancedMesh | null>(null);
  const wheelsRef = useRef<THREE.InstancedMesh | null>(null);
  const sidewallsRef = useRef<THREE.InstancedMesh | null>(null);
  const shadowsRef = useRef<THREE.InstancedMesh | null>(null);

  const heroGroupRef = useRef<THREE.Group | null>(null);
  const highlightRef = useRef<THREE.Mesh | null>(null);
  const pitGhostRef = useRef<THREE.Mesh | null>(null);

  const selectedRef = useRef(selectedDriverId);
  selectedRef.current = selectedDriverId;

  const heroTeam = useMemo(() => {
    const driver = getDriverById(selectedDriverId);
    return getTeamById(driver.teamId);
  }, [selectedDriverId]);

  const initialHeroCar = simClient.latestState?.cars.find((c) => c.driverId === selectedDriverId);
  const heroCompound = initialHeroCar?.compound ?? 'MEDIUM';
  const heroWet = (simClient.latestState?.trackWetness ?? 0) > 20;

  // Per-driver smooth lateral racing lane & wheel spin angle (mutated in useFrame, zero setState)
  const laneMapRef = useRef(new Map<string, number>());
  const wheelSpinRef = useRef(0);

  const carMat = useMemo(() => new THREE.Matrix4(), []);
  const partMat = useMemo(() => new THREE.Matrix4(), []);
  const finalMat = useMemo(() => new THREE.Matrix4(), []);
  const zeroMat = useMemo(() => new THREE.Matrix4().makeScale(0, 0, 0), []);
  const posVec = useMemo(() => new THREE.Vector3(), []);
  const scaleVec = useMemo(() => new THREE.Vector3(CAR_SCALE, CAR_SCALE, CAR_SCALE), []);
  const quat = useMemo(() => new THREE.Quaternion(), []);
  const euler = useMemo(() => new THREE.Euler(), []);
  const subPos = useMemo(() => new THREE.Vector3(), []);
  const subQuat = useMemo(() => new THREE.Quaternion(), []);
  const subEuler = useMemo(() => new THREE.Euler(), []);
  const oneScale = useMemo(() => new THREE.Vector3(1, 1, 1), []);
  const colorTmp = useMemo(() => new THREE.Color(), []);

  useFrame(({ clock }, delta) => {
    const state = simClient.latestState;
    if (
      !state ||
      !chassisRef.current ||
      !sidepodLRef.current ||
      !sidepodRRef.current ||
      !sharkFinRef.current ||
      !floorRef.current ||
      !haloRef.current ||
      !frontWingMainRef.current ||
      !frontWingFlapRef.current ||
      !rearWingMainRef.current ||
      !rearWingFlapRef.current ||
      !rearEndLRef.current ||
      !rearEndRRef.current ||
      !helmetRef.current ||
      !ersLightRef.current ||
      !wheelsRef.current ||
      !sidewallsRef.current ||
      !shadowsRef.current
    ) {
      return;
    }

    wheelSpinRef.current += delta * 24;
    const cars = state.cars;

    for (let i = 0; i < cars.length; i++) {
      const car = cars[i];
      const pose = getInterpolatedTrackPose(circuit, car.lapProgress);

      // Authentic racing line lateral logic:
      // 1) Staggered 2x2 F1 grid boxes on start
      // 2) Pit lane offset when boxing
      // 3) Smoothly pull out sideways ONLY when attacking/overtaking within 0.65s!
      let targetLane = 0;
      if (car.inPitLane) {
        targetLane = 6.2;
      } else if (car.totalProgress < 0.04) {
        targetLane = car.gridPosition % 2 === 1 ? -1.7 : 1.7;
      } else if (car.interval > 0 && car.interval < 0.68) {
        targetLane = car.position % 2 === 0 ? 1.85 : -1.85;
      } else {
        // Subtle natural racing line variation across the wide asphalt
        targetLane = Math.sin(car.lapProgress * Math.PI * 6 + car.number) * 0.45;
      }

      const prevLane = laneMapRef.current.get(car.driverId) ?? targetLane;
      const smoothLane = prevLane + (targetLane - prevLane) * Math.min(1, delta * 3.5);
      laneMapRef.current.set(car.driverId, smoothLane);

      const rightX = Math.cos(pose.heading);
      const rightZ = -Math.sin(pose.heading);

      const cx = pose.x * TRACK_SCALE + rightX * smoothLane;
      const cy = pose.y * TRACK_SCALE + 0.06;
      const cz = pose.z * TRACK_SCALE + rightZ * smoothLane;

      posVec.set(cx, cy, cz);
      euler.set(0, pose.heading, 0);
      quat.setFromEuler(euler);
      carMat.compose(posVec, quat, scaleVec);

      // 1. Grounded Dark Contact Shadow right under the car floor (YXZ: lay flat first, then yaw to heading)
      subPos.set(cx, pose.y * TRACK_SCALE + 0.068, cz);
      subEuler.set(-Math.PI / 2, pose.heading, 0, 'YXZ');
      subQuat.setFromEuler(subEuler);
      partMat.compose(subPos, subQuat, new THREE.Vector3(2.1 * CAR_SCALE, 5.4 * CAR_SCALE, 1));
      shadowsRef.current.setMatrixAt(i, partMat);
      subEuler.order = 'XYZ';

      if (car.driverId === selectedRef.current && highlightRef.current) {
        const pulse = 1 + Math.sin(clock.elapsedTime * 5) * 0.06;
        highlightRef.current.position.set(cx, pose.y * TRACK_SCALE + 0.08, cz);
        highlightRef.current.scale.set(pulse, pulse, 1);
      }

      // If this is the focused driver and the 280K-tri Hero RB22 GLB is mounted, position it directly
      // and zero-scale the instanced LOD slot so there is zero double-rendering.
      if (!batterySaver && car.driverId === selectedRef.current && heroGroupRef.current) {
        heroGroupRef.current.position.set(cx, cy, cz);
        heroGroupRef.current.rotation.set(0, pose.heading, 0);
        chassisRef.current.setMatrixAt(i, zeroMat);
        sidepodLRef.current.setMatrixAt(i, zeroMat);
        sidepodRRef.current.setMatrixAt(i, zeroMat);
        sharkFinRef.current.setMatrixAt(i, zeroMat);
        floorRef.current.setMatrixAt(i, zeroMat);
        haloRef.current.setMatrixAt(i, zeroMat);
        frontWingMainRef.current.setMatrixAt(i, zeroMat);
        frontWingFlapRef.current.setMatrixAt(i, zeroMat);
        rearWingMainRef.current.setMatrixAt(i, zeroMat);
        rearWingFlapRef.current.setMatrixAt(i, zeroMat);
        rearEndLRef.current.setMatrixAt(i, zeroMat);
        rearEndRRef.current.setMatrixAt(i, zeroMat);
        helmetRef.current.setMatrixAt(i, zeroMat);
        ersLightRef.current.setMatrixAt(i, zeroMat);
        for (let w = 0; w < 4; w++) {
          const wIdx = i * 4 + w;
          wheelsRef.current.setMatrixAt(wIdx, zeroMat);
          sidewallsRef.current.setMatrixAt(wIdx, zeroMat);
        }
        continue;
      }

      // 2. Sculpted Glossy Bodywork
      chassisRef.current.setMatrixAt(i, carMat);
      sidepodLRef.current.setMatrixAt(i, carMat);
      sidepodRRef.current.setMatrixAt(i, carMat);
      colorTmp.set(car.teamColor);
      chassisRef.current.setColorAt(i, colorTmp);
      sidepodLRef.current.setColorAt(i, colorTmp);
      sidepodRRef.current.setColorAt(i, colorTmp);

      // 3. Carbon Floor, Halo & Shark Fin
      floorRef.current.setMatrixAt(i, carMat);
      haloRef.current.setMatrixAt(i, carMat);
      sharkFinRef.current.setMatrixAt(i, carMat);
      colorTmp.set(car.teamAccent);
      sharkFinRef.current.setColorAt(i, colorTmp);

      // 4. Multi-Element Front Wing
      subPos.set(0, 0.105, 2.52);
      subQuat.identity();
      partMat.compose(subPos, subQuat, oneScale);
      finalMat.multiplyMatrices(carMat, partMat);
      frontWingMainRef.current.setMatrixAt(i, finalMat);

      subPos.set(0, 0.235, 2.26);
      subEuler.set(car.activeAero === 'X' ? 0.06 : 0.34, 0, 0);
      subQuat.setFromEuler(subEuler);
      partMat.compose(subPos, subQuat, oneScale);
      finalMat.multiplyMatrices(carMat, partMat);
      frontWingFlapRef.current.setMatrixAt(i, finalMat);
      colorTmp.set(car.teamColor);
      frontWingFlapRef.current.setColorAt(i, colorTmp);

      // 5. Rear Wing Main + Active Flap + Endplates
      subPos.set(0, 0.75, -2.04);
      subEuler.set(0.12, 0, 0);
      subQuat.setFromEuler(subEuler);
      partMat.compose(subPos, subQuat, oneScale);
      finalMat.multiplyMatrices(carMat, partMat);
      rearWingMainRef.current.setMatrixAt(i, finalMat);

      subPos.set(0, car.activeAero === 'X' ? 0.93 : 0.89, -2.14);
      subEuler.set(car.activeAero === 'X' ? 0.04 : 0.46, 0, 0);
      subQuat.setFromEuler(subEuler);
      partMat.compose(subPos, subQuat, oneScale);
      finalMat.multiplyMatrices(carMat, partMat);
      rearWingFlapRef.current.setMatrixAt(i, finalMat);
      colorTmp.set(car.overrideActive ? '#38bdf8' : car.teamColor);
      rearWingFlapRef.current.setColorAt(i, colorTmp);

      subPos.set(-0.52, 0.67, -2.08);
      subQuat.identity();
      partMat.compose(subPos, subQuat, oneScale);
      finalMat.multiplyMatrices(carMat, partMat);
      rearEndLRef.current.setMatrixAt(i, finalMat);

      subPos.set(0.52, 0.67, -2.08);
      partMat.compose(subPos, subQuat, oneScale);
      finalMat.multiplyMatrices(carMat, partMat);
      rearEndRRef.current.setMatrixAt(i, finalMat);

      // 6. Driver Helmet
      subPos.set(0, 0.62, 0.04);
      subQuat.identity();
      partMat.compose(subPos, subQuat, oneScale);
      finalMat.multiplyMatrices(carMat, partMat);
      helmetRef.current.setMatrixAt(i, finalMat);
      colorTmp.set(car.teamAccent);
      helmetRef.current.setColorAt(i, colorTmp);

      // 7. Rear FIA Rain / Override LED Light
      subPos.set(0, 0.26, -2.20);
      partMat.compose(subPos, subQuat, oneScale);
      finalMat.multiplyMatrices(carMat, partMat);
      ersLightRef.current.setMatrixAt(i, finalMat);
      const blink = state.trackWetness > 20 && Math.sin(clock.elapsedTime * 11 + i) > 0;
      colorTmp.set(car.overrideActive ? '#38bdf8' : blink ? '#ff1e1e' : '#991b1b');
      ersLightRef.current.setColorAt(i, colorTmp);

      // 8. 4 Spinning 18" Wheels + Pirelli Compound Rings
      const compColor = COMPOUND_SPECS[car.compound].color;
      const spinAngle = state.status === 'RACING' ? wheelSpinRef.current * (car.speedKmh / 240) : 0;
      for (let w = 0; w < 4; w++) {
        const wIdx = i * 4 + w;
        const [wx, wy, wz, isRight] = WHEEL_OFFSETS[w];

        subPos.set(wx, wy, wz);
        subEuler.set(spinAngle, 0, 0);
        subQuat.setFromEuler(subEuler);
        partMat.compose(subPos, subQuat, oneScale);
        finalMat.multiplyMatrices(carMat, partMat);
        wheelsRef.current.setMatrixAt(wIdx, finalMat);

        subPos.set(wx + (isRight ? 0.197 : -0.197), wy, wz);
        subEuler.set(spinAngle, 0, 0);
        subQuat.setFromEuler(subEuler);
        partMat.compose(subPos, subQuat, oneScale);
        finalMat.multiplyMatrices(carMat, partMat);
        sidewallsRef.current.setMatrixAt(wIdx, finalMat);
        colorTmp.set(compColor);
        sidewallsRef.current.setColorAt(wIdx, colorTmp);
      }
    }

    const meshes = [
      chassisRef.current,
      sidepodLRef.current,
      sidepodRRef.current,
      sharkFinRef.current,
      floorRef.current,
      haloRef.current,
      frontWingMainRef.current,
      frontWingFlapRef.current,
      rearWingMainRef.current,
      rearWingFlapRef.current,
      rearEndLRef.current,
      rearEndRRef.current,
      helmetRef.current,
      ersLightRef.current,
      wheelsRef.current,
      sidewallsRef.current,
      shadowsRef.current,
    ];
    for (const m of meshes) {
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    }

    // Update 3D Pit Exit Projection beacon
    const proj = state.pitProjections[selectedRef.current];
    if (pitGhostRef.current) {
      if (proj) {
        const gp = getInterpolatedTrackPose(circuit, proj.predictedLapProgress);
        pitGhostRef.current.visible = true;
        pitGhostRef.current.position.set(
          gp.x * TRACK_SCALE,
          gp.y * TRACK_SCALE + 1.1 + Math.sin(clock.elapsedTime * 4) * 0.25,
          gp.z * TRACK_SCALE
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
      {/* Grounded Contact Shadows under all 20 cars */}
      <instancedMesh frustumCulled={false} ref={shadowsRef} args={[undefined, undefined, 20]}>
        <planeGeometry args={[1, 1]} />
        <meshBasicMaterial map={shadowTex} transparent depthWrite={false} opacity={0.85} />
      </instancedMesh>

      {/* Glossy Metallic Sculpted GLB Bodywork (Fast Single-Lobe PBR for 60fps iOS) */}
      <instancedMesh frustumCulled={false} ref={chassisRef} args={[glbGeos.chassis, undefined, 20]}>
        <meshStandardMaterial roughness={0.22} metalness={0.52} envMapIntensity={1.4} />
      </instancedMesh>
      <instancedMesh frustumCulled={false} ref={sidepodLRef} args={[glbGeos.sidepodL, undefined, 20]}>
        <meshStandardMaterial roughness={0.22} metalness={0.52} envMapIntensity={1.4} />
      </instancedMesh>
      <instancedMesh frustumCulled={false} ref={sidepodRRef} args={[glbGeos.sidepodR, undefined, 20]}>
        <meshStandardMaterial roughness={0.22} metalness={0.52} envMapIntensity={1.4} />
      </instancedMesh>

      {/* Carbon Venturi Floor, Halo & Rear Wing Elements */}
      <instancedMesh frustumCulled={false} ref={floorRef} args={[glbGeos.floor, undefined, 20]}>
        <meshStandardMaterial map={carbonTex} color="#171c26" roughness={0.42} metalness={0.35} />
      </instancedMesh>
      <instancedMesh frustumCulled={false} ref={haloRef} args={[glbGeos.halo, undefined, 20]}>
        <meshStandardMaterial color="#12161f" roughness={0.32} metalness={0.55} />
      </instancedMesh>
      <instancedMesh frustumCulled={false} ref={frontWingMainRef} args={[glbGeos.frontWingMain, undefined, 20]}>
        <meshStandardMaterial color="#181d27" roughness={0.36} metalness={0.45} />
      </instancedMesh>
      <instancedMesh frustumCulled={false} ref={frontWingFlapRef} args={[glbGeos.frontWingFlap, undefined, 20]}>
        <meshStandardMaterial roughness={0.24} metalness={0.5} envMapIntensity={1.3} />
      </instancedMesh>
      <instancedMesh frustumCulled={false} ref={rearWingMainRef} args={[glbGeos.rearWingMain, undefined, 20]}>
        <meshStandardMaterial color="#161b24" roughness={0.35} metalness={0.45} />
      </instancedMesh>
      <instancedMesh frustumCulled={false} ref={rearWingFlapRef} args={[glbGeos.rearWingFlap, undefined, 20]}>
        <meshStandardMaterial roughness={0.22} metalness={0.5} envMapIntensity={1.3} />
      </instancedMesh>
      <instancedMesh frustumCulled={false} ref={rearEndLRef} args={[glbGeos.rearEndplateL, undefined, 20]}>
        <meshStandardMaterial color="#131720" roughness={0.35} metalness={0.45} />
      </instancedMesh>
      <instancedMesh frustumCulled={false} ref={rearEndRRef} args={[glbGeos.rearEndplateR, undefined, 20]}>
        <meshStandardMaterial color="#131720" roughness={0.35} metalness={0.45} />
      </instancedMesh>

      {/* Shark Fin & Helmets */}
      <instancedMesh frustumCulled={false} ref={sharkFinRef} args={[glbGeos.sharkFin, undefined, 20]}>
        <meshStandardMaterial roughness={0.26} metalness={0.48} envMapIntensity={1.3} />
      </instancedMesh>
      <instancedMesh frustumCulled={false} ref={helmetRef} args={[glbGeos.helmet, undefined, 20]}>
        <meshStandardMaterial roughness={0.16} metalness={0.58} envMapIntensity={1.5} />
      </instancedMesh>

      {/* Rear LED */}
      <instancedMesh frustumCulled={false} ref={ersLightRef} args={[undefined, undefined, 20]}>
        <boxGeometry args={[0.08, 0.16, 0.08]} />
        <meshBasicMaterial />
      </instancedMesh>

      {/* 80 Spinning 18" Pirelli Wheels + Compound Rings */}
      <instancedMesh frustumCulled={false} ref={wheelsRef} args={[glbGeos.tyre, undefined, 80]}>
        <meshStandardMaterial color="#15171e" roughness={0.76} metalness={0.08} />
      </instancedMesh>
      <instancedMesh frustumCulled={false} ref={sidewallsRef} args={[glbGeos.sidewall, undefined, 80]}>
        <meshBasicMaterial side={THREE.DoubleSide} />
      </instancedMesh>

      {/* Photorealistic 280K-tri Hero Car for focused driver (loads asynchronously; LOD stays visible until ready) */}
      {!batterySaver && (
        <Suspense fallback={null}>
          <group ref={heroGroupRef}>
            <RB22CarModel
              team={heroTeam}
              compound={heroCompound}
              wetMode={heroWet}
              scale={CAR_SCALE}
            />
          </group>
        </Suspense>
      )}

      {/* Subtle Selection Halo */}
      <mesh ref={highlightRef} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[1.65, 1.95, 32]} />
        <meshBasicMaterial color="#ffffff" transparent opacity={0.62} side={THREE.DoubleSide} />
      </mesh>

      {/* 3D Pit Exit Projection Beacon */}
      <mesh ref={pitGhostRef} visible={false}>
        <octahedronGeometry args={[0.95, 0]} />
        <meshBasicMaterial color="#22c55e" wireframe />
      </mesh>
    </group>
  );
}

/** Broadcast Camera & Dynamic Daylight-to-Storm Atmosphere Rig */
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

  const { invalidate } = useThree();
  useEffect(() => {
    invalidate();
  }, [cameraMode, selectedDriverId, invalidate]);

  useFrame(({ clock }, delta) => {
    const state = simClient.latestState;
    if (!state) return;

    const selected =
      state.cars.find((c) => c.driverId === selectedRef.current) ?? state.cars[0];
    const pose = getInterpolatedTrackPose(circuit, selected.lapProgress);
    const sx = pose.x * TRACK_SCALE;
    const sy = pose.y * TRACK_SCALE;
    const sz = pose.z * TRACK_SCALE;

    if (selected.inPitLane && !wasInPitRef.current) {
      theatre.playPitStopSequence();
    }
    wasInPitRef.current = selected.inPitLane;

    const rigVal = theatre.broadcastRig.value;
    const pitVal = theatre.pitCam.value;
    const mode = modeRef.current;
    const zoom = pitVal.zoomFactor;

    if (mode === 'OVERVIEW') {
      targetPos.set(Math.sin(rigVal.sweepAngle) * 35, 138 + rigVal.heightBoost, 112 * zoom);
      lookAtPos.set(0, 0, 0);
    } else if (mode === 'CHASE') {
      const dist = 7.4 * zoom;
      targetPos.set(
        sx - Math.sin(pose.heading) * dist,
        sy + 2.85 * zoom + rigVal.heightBoost * 0.12,
        sz - Math.cos(pose.heading) * dist
      );
      lookAtPos.set(
        sx + Math.sin(pose.heading) * 6.5,
        sy + 0.7,
        sz + Math.cos(pose.heading) * 6.5
      );
    } else if (mode === 'ONBOARD') {
      targetPos.set(
        sx - Math.sin(pose.heading) * 0.25,
        sy + 1.02,
        sz - Math.cos(pose.heading) * 0.25
      );
      lookAtPos.set(
        sx + Math.sin(pose.heading) * 26,
        sy + 0.65,
        sz + Math.cos(pose.heading) * 26
      );
    } else {
      // Dramatic F1 TV Helicopter broadcast shot following the pack cleanly
      const angle = clock.elapsedTime * 0.06 + rigVal.sweepAngle * 0.6;
      const dist = 16.5 * zoom;
      targetPos.set(
        sx + Math.sin(angle) * dist,
        sy + 9.2 * zoom + rigVal.heightBoost * 0.55,
        sz + Math.cos(angle) * dist
      );
      lookAtPos.set(sx + Math.sin(pose.heading) * 2.5, sy + 0.5, sz + Math.cos(pose.heading) * 2.5);
    }

    const lerpRate = Math.min(1, delta * (mode === 'ONBOARD' ? 14 : 4.8));
    camera.position.lerp(targetPos, lerpRate);
    smoothLookAt.lerp(lookAtPos, lerpRate);
    camera.lookAt(smoothLookAt);
    camera.rotation.z += pitVal.dutchRoll;

    if (camera instanceof THREE.PerspectiveCamera) {
      const targetFov = mode === 'ONBOARD' ? 60 : mode === 'CHASE' ? 46 : rigVal.fov;
      if (Math.abs(camera.fov - targetFov) > 0.1) {
        camera.fov += (targetFov - camera.fov) * Math.min(1, delta * 4);
        camera.updateProjectionMatrix();
      }
    }

    const wetness = state.trackWetness / 100;
    if (dirLightRef.current) {
      dirLightRef.current.intensity = 2.4 - wetness * 1.3;
    }
    if (scene.fog instanceof THREE.FogExp2) {
      const fogHex = wetness > 0.5 ? '#425164' : wetness > 0.16 ? '#677c94' : '#9cc2dd';
      scene.fog.color.lerp(new THREE.Color(fogHex), Math.min(1, delta * 1.2));
      const targetDensity = 0.0014 + wetness * 0.0035;
      scene.fog.density += (targetDensity - scene.fog.density) * Math.min(1, delta * 2);
    }

    if (scLightRef.current) {
      const isSc = state.flag === 'SC' || state.flag === 'VSC';
      scLightRef.current.intensity = isSc ? (0.5 + 0.5 * Math.sin(clock.elapsedTime * 9)) * 22 : 0;
      scLightRef.current.position.set(sx, sy + 9, sz);
    }
  });

  return (
    <>
      <AtmosphericSkyDome simClient={simClient} />
      <fogExp2 attach="fog" args={['#9cc2dd', 0.0015]} />

      <Environment resolution={128} frames={1}>
        <Lightformer form="circle" intensity={3.4} color="#fff7ed" position={[18, 28, 16]} scale={16} />
        <Lightformer form="ring" intensity={1.8} color="#bae6fd" position={[0, 18, 0]} rotation={[Math.PI / 2, 0, 0]} scale={26} />
      </Environment>

      <ambientLight intensity={0.55} color="#dbeafe" />
      <directionalLight ref={dirLightRef} position={[65, 95, 48]} intensity={2.4} color="#fff9ee" />
      <hemisphereLight args={['#bae6fd', '#27432a', 0.65]} />
      <pointLight ref={scLightRef} color="#f59e0b" intensity={0} distance={75} />
    </>
  );
}

export function TrackScene3D({
  simClient,
  circuitId,
  selectedDriverId,
  cameraMode,
  batterySaver,
  paused = false,
  onFallback2D,
}: TrackScene3DProps) {
  const circuit = useMemo(() => getCircuitById(circuitId), [circuitId]);

  return (
    <div className="viewport-canvas-wrap">
      <WebGLErrorBoundary onFallback={onFallback2D}>
        <Canvas
          frameloop={paused ? 'demand' : 'always'}
          dpr={batterySaver ? [1, 1.35] : [1, 2]}
          camera={{ position: [0, 32, 48], fov: 45, near: 0.25, far: 750 }}
          gl={{
            antialias: !batterySaver,
            powerPreference: batterySaver ? 'low-power' : 'high-performance',
            toneMapping: THREE.ACESFilmicToneMapping,
            toneMappingExposure: 1.06,
          }}
        >
          <BroadcastCameraAndAtmosphere
            simClient={simClient}
            circuit={circuit}
            selectedDriverId={selectedDriverId}
            cameraMode={cameraMode}
          />
          <Suspense fallback={null}>
            <CircuitEnvironment circuit={circuit} simClient={simClient} />
          </Suspense>
          <Suspense fallback={null}>
            <RacingCarsGLBInstanced
              simClient={simClient}
              circuit={circuit}
              selectedDriverId={selectedDriverId}
              batterySaver={batterySaver}
            />
          </Suspense>
        </Canvas>
      </WebGLErrorBoundary>
    </div>
  );
}
