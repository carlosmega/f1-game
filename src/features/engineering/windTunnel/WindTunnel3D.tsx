import { Environment, Lightformer, MeshReflectorMaterial, OrbitControls } from '@react-three/drei';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Suspense, useEffect, useMemo } from 'react';
import * as THREE from 'three';
import type { TeamDefinition, UpgradeDepartmentId } from '../../../domain/types';
import { RB22CarModel } from '../../../shared/models/RB22CarModel';
import { buildStreamlines, type FlowParams } from './streamlines';

export interface WindTunnel3DProps {
  team: TeamDefinition;
  flow: FlowParams;
  /** Air speed shown by the streaks (km/h). */
  airSpeedKmh: number;
  /** Department being previewed: its part of the car glows. */
  highlight: UpgradeDepartmentId | null;
}

/**
 * Dark studio wind tunnel: the team's real car on a mirror floor with animated streamlines that
 * react to the aero numbers (see streamlines.ts). Shown in the Engineering modal.
 */
export default function WindTunnel3D({ team, flow, airSpeedKmh, highlight }: WindTunnel3DProps) {
  return (
    <Canvas
      dpr={[1, 1.75]}
      camera={{ position: [-7.8, 1.35, -0.4], fov: 30, near: 0.1, far: 60 }}
      gl={{ antialias: true, toneMapping: THREE.ACESFilmicToneMapping, toneMappingExposure: 1.05 }}
    >
      <color attach="background" args={['#030406']} />
      <fog attach="fog" args={['#030406', 9, 20]} />
      <Environment resolution={128} frames={1}>
        <Lightformer form="rect" intensity={2.6} color="#ffffff" position={[0, 6, 0]} rotation={[Math.PI / 2, 0, 0]} scale={[10, 3, 1]} />
        <Lightformer form="rect" intensity={1.1} color="#dbeafe" position={[-6, 2, 0]} rotation={[0, Math.PI / 2, 0]} scale={[10, 1.2, 1]} />
        <Lightformer form="rect" intensity={0.8} color="#ffffff" position={[6, 2, 0]} rotation={[0, -Math.PI / 2, 0]} scale={[10, 1.2, 1]} />
      </Environment>
      <ambientLight intensity={0.15} />
      <spotLight position={[0, 7, 0]} angle={0.55} penumbra={0.9} intensity={60} color="#ffffff" />
      <directionalLight position={[-4, 3, 2]} intensity={0.9} />

      <Suspense fallback={null}>
        <RB22CarModel team={team} compound="MEDIUM" />
      </Suspense>

      <FitCarToView />
      <Streamlines flow={flow} airSpeedKmh={airSpeedKmh} />
      <PartHighlight dept={highlight} />

      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0, 0]}>
        <planeGeometry args={[40, 40]} />
        <MeshReflectorMaterial
          resolution={512}
          blur={[400, 120]}
          mixBlur={1}
          mixStrength={18}
          mixContrast={1}
          mirror={0.6}
          depthScale={0.8}
          minDepthThreshold={0.4}
          maxDepthThreshold={1.3}
          color="#07080b"
          roughness={0.85}
          metalness={0.5}
        />
      </mesh>

      <OrbitControls
        enablePan={false}
        enableDamping
        minDistance={4.5}
        maxDistance={18}
        minPolarAngle={0.6}
        maxPolarAngle={Math.PI / 2 - 0.04}
        target={TARGET}
      />
    </Canvas>
  );
}

const TARGET: [number, number, number] = [0, 0.5, -0.4];
/** Half the length that must fit across the view: the car (~5.4 m) plus some of its wake. */
const HALF_SPAN_M = 3.4;

/**
 * Backs the camera off on narrow (portrait phone) canvases so the whole car stays in frame.
 * Runs when the canvas changes shape only, so it never fights the user's orbiting.
 */
function FitCarToView() {
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  const aspect = useThree((s) => s.size.width / Math.max(1, s.size.height));
  useEffect(() => {
    const target = new THREE.Vector3(...TARGET);
    const halfV = THREE.MathUtils.degToRad(camera.fov / 2);
    const halfH = Math.atan(Math.tan(halfV) * aspect);
    const dist = Math.max(7.8, (HALF_SPAN_M / Math.tan(halfH)) * 1.05);
    const dir = camera.position.clone().sub(target).normalize();
    camera.position.copy(target).addScaledVector(dir, dist);
    camera.updateProjectionMatrix();
  }, [camera, aspect]);
  return null;
}

const vertexShader = /* glsl */ `
  attribute float aAlong;
  attribute float aSeed;
  attribute vec3 aColor;
  varying float vAlong;
  varying float vSeed;
  varying vec3 vColor;
  void main() {
    vAlong = aAlong;
    vSeed = aSeed;
    vColor = aColor;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const fragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uSpeed;
  varying float vAlong;
  varying float vSeed;
  varying vec3 vColor;
  void main() {
    // Streaks travelling from the inlet (along = 0) to the outlet, over a faint full line.
    float s = fract(vAlong * 9.0 - uTime * uSpeed + vSeed * 7.0);
    float streak = smoothstep(0.0, 0.08, s) * (1.0 - smoothstep(0.18, 0.42, s));
    float ends = smoothstep(0.0, 0.08, vAlong) * (1.0 - smoothstep(0.85, 1.0, vAlong));
    float a = (0.05 + 0.6 * streak) * ends;
    gl_FragColor = vec4(mix(vec3(0.85), vColor, 0.75) * (0.55 + streak), a);
  }
`;

function Streamlines({ flow, airSpeedKmh }: { flow: FlowParams; airSpeedKmh: number }) {
  const geometry = useMemo(() => {
    const s = buildStreamlines(flow);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(s.positions, 3));
    g.setAttribute('aAlong', new THREE.BufferAttribute(s.along, 1));
    g.setAttribute('aSeed', new THREE.BufferAttribute(s.seeds, 1));
    g.setAttribute('aColor', new THREE.BufferAttribute(s.colors, 3));
    return g;
  }, [flow]);
  useEffect(() => () => geometry.dispose(), [geometry]);

  const material = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader,
        fragmentShader,
        uniforms: { uTime: { value: 0 }, uSpeed: { value: 0.5 } },
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    []
  );
  useEffect(() => () => material.dispose(), [material]);

  const speedTarget = 0.25 + airSpeedKmh / 900;
  useFrame((_, dt) => {
    const u = material.uniforms;
    u.uSpeed.value += (speedTarget - u.uSpeed.value) * Math.min(1, dt * 3);
    u.uTime.value += Math.min(dt, 0.05);
  });

  return <lineSegments geometry={geometry} material={material} frustumCulled={false} />;
}

/** Glowing outline over the part of the car the previewed upgrade changes. */
const PART_BOXES: Record<UpgradeDepartmentId, Array<{ pos: [number, number, number]; size: [number, number, number] }>> = {
  floor: [{ pos: [0, 0.05, 0], size: [1.5, 0.08, 3.6] }],
  aero: [
    { pos: [0, 0.16, 2.7], size: [1.9, 0.22, 0.5] },
    { pos: [0, 0.95, -2.3], size: [1.05, 0.4, 0.5] },
  ],
  powerUnit: [{ pos: [0, 0.68, -0.9], size: [0.7, 0.5, 1.6] }],
  suspension: [
    { pos: [0.77, 0.36, 1.8], size: [0.42, 0.74, 0.74] },
    { pos: [-0.77, 0.36, 1.8], size: [0.42, 0.74, 0.74] },
    { pos: [0.77, 0.36, -1.65], size: [0.42, 0.74, 0.74] },
    { pos: [-0.77, 0.36, -1.65], size: [0.42, 0.74, 0.74] },
  ],
  pitCrew: [
    { pos: [0.95, 0.36, 1.8], size: [0.08, 0.3, 0.3] },
    { pos: [-0.95, 0.36, 1.8], size: [0.08, 0.3, 0.3] },
    { pos: [0.95, 0.36, -1.65], size: [0.08, 0.3, 0.3] },
    { pos: [-0.95, 0.36, -1.65], size: [0.08, 0.3, 0.3] },
  ],
};

function PartHighlight({ dept }: { dept: UpgradeDepartmentId | null }) {
  const material = useMemo(
    () => new THREE.LineBasicMaterial({ color: '#22d3ee', transparent: true, opacity: 0.5, depthTest: false }),
    []
  );
  const boxes = useMemo(
    () =>
      dept
        ? PART_BOXES[dept].map((b) => ({ pos: b.pos, geometry: new THREE.EdgesGeometry(new THREE.BoxGeometry(...b.size)) }))
        : [],
    [dept]
  );
  useEffect(() => () => boxes.forEach((b) => b.geometry.dispose()), [boxes]);
  useEffect(() => () => material.dispose(), [material]);
  useFrame(({ clock }) => {
    material.opacity = 0.45 + 0.35 * Math.sin(clock.elapsedTime * 4);
  });
  return (
    <group>
      {boxes.map((b, i) => (
        <lineSegments key={`${dept}-${i}`} position={b.pos} geometry={b.geometry} material={material} renderOrder={2} />
      ))}
    </group>
  );
}
