import { Environment, Lightformer, MeshReflectorMaterial, OrbitControls } from '@react-three/drei';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Bloom, EffectComposer, Vignette } from '@react-three/postprocessing';
import { Suspense, useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import type { AeroLoads } from '../../../domain/engineering/aeroMetrics';
import type { TeamDefinition, UpgradeDepartmentId } from '../../../domain/types';
import { RB22CarModel } from '../../../shared/models/RB22CarModel';
import { buildStreamlines, STREAMLINE_STEPS, type FlowParams, type StreamlineGeometry } from './streamlines';

export interface WindTunnelLayers {
  /** Smoke particles riding the streamlines. */
  smoke: boolean;
  /** The faint full streamlines with travelling streaks. */
  lines: boolean;
  /** Downforce and drag arrows read from the tunnel balance. */
  forces: boolean;
}

export interface WindTunnel3DProps {
  team: TeamDefinition;
  flow: FlowParams;
  /** Air speed of the tunnel fan (km/h): streak, smoke and rolling-road speed. */
  airSpeedKmh: number;
  /** Department being previewed: its part of the car glows. */
  highlight: UpgradeDepartmentId | null;
  /** Forces at `airSpeedKmh`, drawn as arrows. */
  loads?: AeroLoads;
  layers?: WindTunnelLayers;
  /** Lighter rendering (no bloom, smaller reflections) for weak devices. */
  lite?: boolean;
}

const ALL_LAYERS: WindTunnelLayers = { smoke: true, lines: true, forces: true };

/**
 * Dark studio wind tunnel: the team's real car on a rolling road inside a ribbed test section,
 * with smoke and streamlines that react to the aero numbers (see streamlines.ts) and arrows for
 * the forces the balance reads. Shown in the Engineering modal.
 */
export default function WindTunnel3D({
  team,
  flow,
  airSpeedKmh,
  highlight,
  loads,
  layers = ALL_LAYERS,
  lite = false,
}: WindTunnel3DProps) {
  const streamlines = useMemo(() => buildStreamlines(flow), [flow]);
  return (
    <Canvas
      dpr={[1, lite ? 1.25 : 1.75]}
      camera={{ position: [-7.8, 1.35, -0.4], fov: 30, near: 0.1, far: 60 }}
      gl={{ antialias: true, toneMapping: THREE.ACESFilmicToneMapping, toneMappingExposure: 1.05 }}
    >
      <color attach="background" args={['#030406']} />
      <fog attach="fog" args={['#030406', 10, 22]} />
      <Environment resolution={128} frames={1}>
        <Lightformer form="rect" intensity={2.6} color="#ffffff" position={[0, 6, 0]} rotation={[Math.PI / 2, 0, 0]} scale={[10, 3, 1]} />
        <Lightformer form="rect" intensity={1.1} color="#dbeafe" position={[-6, 2, 0]} rotation={[0, Math.PI / 2, 0]} scale={[10, 1.2, 1]} />
        <Lightformer form="rect" intensity={0.8} color="#ffffff" position={[6, 2, 0]} rotation={[0, -Math.PI / 2, 0]} scale={[10, 1.2, 1]} />
      </Environment>
      <ambientLight intensity={0.15} />
      <spotLight position={[0, 7, 0]} angle={0.55} penumbra={0.9} intensity={60} color="#ffffff" />
      <directionalLight position={[-4, 3, 2]} intensity={0.9} />

      <Suspense fallback={null}>
        <RB22CarModel team={team} compound="MEDIUM" wheelSpeedKmh={airSpeedKmh} />
      </Suspense>

      <FitCarToView />
      <TunnelShell />
      <RollingRoad airSpeedKmh={airSpeedKmh} />
      {layers.lines && <Streamlines data={streamlines} airSpeedKmh={airSpeedKmh} />}
      {layers.smoke && <Smoke data={streamlines} airSpeedKmh={airSpeedKmh} />}
      {layers.forces && loads && <ForceArrows loads={loads} />}
      <PartHighlight dept={highlight} />

      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0, 0]}>
        <planeGeometry args={[40, 40]} />
        <MeshReflectorMaterial
          resolution={lite ? 256 : 512}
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

      {!lite && (
        <EffectComposer multisampling={0}>
          {/* Only the HDR streaks, smoke and LED strips pass the threshold, so the car stays crisp. */}
          <Bloom mipmapBlur luminanceThreshold={1.0} luminanceSmoothing={0.15} intensity={0.75} />
          <Vignette eskil={false} offset={0.28} darkness={0.55} />
        </EffectComposer>
      )}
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

/** Air-speed (km/h) → shader/scroll speed, shared by every moving layer so they stay in step. */
const flowRate = (kmh: number) => 0.25 + kmh / 900;

// ── Test section: ribs, LED strips and the honeycomb inlet ──────────────────────────────────

const SECTION_HALF_W = 3.6;
const SECTION_H = 3.3;
const RIB_ZS = [-8, -5.5, -3, -0.5, 2, 4.5, 7];

function TunnelShell() {
  const { ribs, ribMat, ledGeo, ledMat } = useMemo(() => {
    const parts: THREE.BufferGeometry[] = [];
    for (const z of RIB_ZS) {
      // Overhead frames only: side posts would stand between the orbiting camera and the car.
      const beam = new THREE.BoxGeometry(SECTION_HALF_W * 2 + 0.12, 0.12, 0.18);
      beam.translate(0, SECTION_H, z);
      parts.push(beam);
    }
    const ribsGeo = mergeBoxes(parts);
    parts.forEach((p) => p.dispose());
    const leds = mergeBoxes(
      [-1.4, 1.4].map((x) => {
        const g = new THREE.BoxGeometry(0.05, 0.03, RIB_ZS[RIB_ZS.length - 1] - RIB_ZS[0]);
        g.translate(x, SECTION_H - 0.08, (RIB_ZS[0] + RIB_ZS[RIB_ZS.length - 1]) / 2);
        return g;
      })
    );
    return {
      ribs: ribsGeo,
      ribMat: new THREE.MeshStandardMaterial({ color: '#1b2230', metalness: 0.8, roughness: 0.35 }),
      ledGeo: leds,
      // HDR white so the strips bloom; tone mapping off keeps them above the bloom threshold.
      ledMat: new THREE.MeshBasicMaterial({ color: new THREE.Color(2.4, 2.6, 3.0), toneMapped: false }),
    };
  }, []);
  useEffect(
    () => () => {
      ribs.dispose();
      ribMat.dispose();
      ledGeo.dispose();
      ledMat.dispose();
    },
    [ribs, ribMat, ledGeo, ledMat]
  );
  return (
    <group>
      <mesh geometry={ribs} material={ribMat} />
      <mesh geometry={ledGeo} material={ledMat} />
      <HoneycombInlet />
    </group>
  );
}

const honeycombFrag = /* glsl */ `
  varying vec2 vUv;
  void main() {
    // Hexagon cells (flow straightener) glowing faintly cyan, brighter towards the middle.
    vec2 p = vUv * vec2(26.0, 12.0);
    p.x += mod(floor(p.y), 2.0) * 0.5;
    vec2 c = abs(fract(p) - 0.5);
    float edge = smoothstep(0.40, 0.47, max(c.x, c.y));
    float centre = 1.0 - smoothstep(0.1, 0.75, length(vUv - 0.5));
    vec3 col = vec3(0.25, 0.75, 1.0) * (0.12 + edge * (0.35 + 0.9 * centre));
    gl_FragColor = vec4(col, 0.85);
  }
`;

function HoneycombInlet() {
  const material = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: SIMPLE_UV_VERT,
        fragmentShader: honeycombFrag,
        transparent: true,
        depthWrite: false,
        toneMapped: false,
      }),
    []
  );
  useEffect(() => () => material.dispose(), [material]);
  return (
    <mesh position={[0, SECTION_H / 2, 7.25]} rotation={[0, Math.PI, 0]} material={material}>
      <planeGeometry args={[SECTION_HALF_W * 2, SECTION_H]} />
    </mesh>
  );
}

const SIMPLE_UV_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

// ── Rolling road: the belt under the car runs at air speed, like a real F1 tunnel ───────────

const roadFrag = /* glsl */ `
  uniform float uOffset;
  varying vec2 vUv;
  void main() {
    // Chevron marks scrolling towards the outlet, plus side rails.
    float y = vUv.y * 14.0 + uOffset;
    float chev = fract(y + abs(vUv.x - 0.5) * 1.4);
    float mark = smoothstep(0.0, 0.04, chev) * (1.0 - smoothstep(0.08, 0.14, chev));
    float rail = smoothstep(0.03, 0.0, vUv.x) + smoothstep(0.97, 1.0, vUv.x);
    float fade = smoothstep(0.0, 0.12, vUv.y) * (1.0 - smoothstep(0.88, 1.0, vUv.y));
    vec3 belt = vec3(0.035, 0.04, 0.05);
    vec3 col = belt + vec3(0.25, 0.32, 0.4) * mark * 0.35 + vec3(0.2, 0.7, 1.0) * rail * 0.9;
    gl_FragColor = vec4(col, 0.92 * fade);
  }
`;

function RollingRoad({ airSpeedKmh }: { airSpeedKmh: number }) {
  const material = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: SIMPLE_UV_VERT,
        fragmentShader: roadFrag,
        uniforms: { uOffset: { value: 0 } },
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
      }),
    []
  );
  useEffect(() => () => material.dispose(), [material]);
  const rate = useRef(flowRate(airSpeedKmh));
  useFrame((_, dt) => {
    rate.current += (flowRate(airSpeedKmh) - rate.current) * Math.min(1, dt * 3);
    // The belt moves towards the outlet (-z): uv.y grows towards +z after the rotation below.
    material.uniforms.uOffset.value += Math.min(dt, 0.05) * rate.current * 6;
  });
  return (
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.004, -0.2]} material={material} renderOrder={1}>
      <planeGeometry args={[1.7, 9]} />
    </mesh>
  );
}

// ── Streamlines (full lines with travelling streaks) ─────────────────────────────────────────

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
    gl_FragColor = vec4(mix(vec3(0.85), vColor, 0.75) * (0.55 + streak * 1.4), a);
  }
`;

function Streamlines({ data, airSpeedKmh }: { data: StreamlineGeometry; airSpeedKmh: number }) {
  const geometry = useMemo(() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(data.positions, 3));
    g.setAttribute('aAlong', new THREE.BufferAttribute(data.along, 1));
    g.setAttribute('aSeed', new THREE.BufferAttribute(data.seeds, 1));
    g.setAttribute('aColor', new THREE.BufferAttribute(data.colors, 3));
    return g;
  }, [data]);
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
        toneMapped: false,
      }),
    []
  );
  useEffect(() => () => material.dispose(), [material]);

  useFrame((_, dt) => {
    const u = material.uniforms;
    u.uSpeed.value += (flowRate(airSpeedKmh) - u.uSpeed.value) * Math.min(1, dt * 3);
    u.uTime.value += Math.min(dt, 0.05);
  });

  return <lineSegments geometry={geometry} material={material} frustumCulled={false} />;
}

// ── Smoke: soft particles released at the inlet that ride each streamline ──────────────────

const PARTICLES_PER_LINE = 14;

const smokeVert = /* glsl */ `
  attribute vec3 aColor;
  attribute float aFade;
  varying vec3 vColor;
  varying float vFade;
  uniform float uScale;
  void main() {
    vColor = aColor;
    vFade = aFade;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = uScale * 0.11 / -mv.z;
    gl_Position = projectionMatrix * mv;
  }
`;

const smokeFrag = /* glsl */ `
  varying vec3 vColor;
  varying float vFade;
  void main() {
    float d = length(gl_PointCoord - 0.5);
    float a = smoothstep(0.5, 0.0, d);
    gl_FragColor = vec4(vColor * (1.2 + 1.3 * a), a * a * 0.85 * vFade);
  }
`;

function Smoke({ data, airSpeedKmh }: { data: StreamlineGeometry; airSpeedKmh: number }) {
  const size = useThree((s) => s.size.height);
  const dpr = useThree((s) => s.viewport.dpr);
  const count = data.lineCount * PARTICLES_PER_LINE;
  const { geometry, phase } = useMemo(() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
    g.setAttribute('aColor', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
    g.setAttribute('aFade', new THREE.BufferAttribute(new Float32Array(count), 1));
    const ph = new Float32Array(count);
    for (let i = 0; i < count; i++) ph[i] = (i % PARTICLES_PER_LINE) / PARTICLES_PER_LINE + ((i * 0.618034) % 1) * 0.05;
    return { geometry: g, phase: ph };
  }, [count]);
  useEffect(() => () => geometry.dispose(), [geometry]);

  const material = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: smokeVert,
        fragmentShader: smokeFrag,
        uniforms: { uScale: { value: 800 } },
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
      }),
    []
  );
  useEffect(() => () => material.dispose(), [material]);

  const rate = useRef(flowRate(airSpeedKmh));
  useFrame((_, rawDt) => {
    const dt = Math.min(rawDt, 0.05);
    rate.current += (flowRate(airSpeedKmh) - rate.current) * Math.min(1, dt * 3);
    material.uniforms.uScale.value = size * dpr;
    const pos = geometry.attributes.position.array as Float32Array;
    const col = geometry.attributes.aColor.array as Float32Array;
    const fade = geometry.attributes.aFade.array as Float32Array;
    const last = STREAMLINE_STEPS - 1;
    for (let i = 0; i < count; i++) {
      // A whole streamline is ~15.5 m: one traversal per (1 / (rate * 0.11)) seconds.
      phase[i] = (phase[i] + dt * rate.current * 0.11) % 1;
      const line = Math.floor(i / PARTICLES_PER_LINE);
      const f = phase[i] * last;
      const j = Math.min(last - 1, Math.floor(f));
      const t = f - j;
      const a = (line * STREAMLINE_STEPS + j) * 3;
      const b = a + 3;
      pos[i * 3] = data.points[a] + (data.points[b] - data.points[a]) * t;
      pos[i * 3 + 1] = data.points[a + 1] + (data.points[b + 1] - data.points[a + 1]) * t;
      pos[i * 3 + 2] = data.points[a + 2] + (data.points[b + 2] - data.points[a + 2]) * t;
      col[i * 3] = data.pointColors[a];
      col[i * 3 + 1] = data.pointColors[a + 1];
      col[i * 3 + 2] = data.pointColors[a + 2];
      fade[i] = Math.min(1, phase[i] * 12) * Math.min(1, (1 - phase[i]) * 6);
    }
    geometry.attributes.position.needsUpdate = true;
    geometry.attributes.aColor.needsUpdate = true;
    geometry.attributes.aFade.needsUpdate = true;
  });

  return <points geometry={geometry} material={material} frustumCulled={false} />;
}

// ── Force arrows from the tunnel balance ───────────────────────────────────────────────────

/** Metres of arrow per kg of force. 1,000 kg ≈ 1 m, capped so a slow fan still shows an arrow. */
const M_PER_KG = 0.001;
const AXLE_Z = { front: 1.8, rear: -1.65 };

function ForceArrows({ loads }: { loads: AeroLoads }) {
  return (
    <group>
      <Arrow
        origin={[0, 1.75, AXLE_Z.front]}
        dir={[0, -1, 0]}
        length={loads.frontKg * M_PER_KG}
        color="#4ade80"
      />
      <Arrow
        origin={[0, 1.75, AXLE_Z.rear]}
        dir={[0, -1, 0]}
        length={loads.rearKg * M_PER_KG}
        color="#4ade80"
      />
      <Arrow
        origin={[0, 0.62, -2.75]}
        dir={[0, 0, -1]}
        length={loads.dragKg * M_PER_KG * 2.2}
        color="#f87171"
      />
    </group>
  );
}

const _up = new THREE.Vector3(0, 1, 0);

function Arrow({
  origin,
  dir,
  length,
  color,
}: {
  origin: [number, number, number];
  dir: [number, number, number];
  length: number;
  color: string;
}) {
  const shaft = useRef<THREE.Mesh>(null);
  const head = useRef<THREE.Mesh>(null);
  const shown = useRef(Math.max(0.15, length));
  const material = useMemo(() => {
    const c = new THREE.Color(color).multiplyScalar(1.6);
    return new THREE.MeshBasicMaterial({ color: c, toneMapped: false, transparent: true, opacity: 0.92 });
  }, [color]);
  useEffect(() => () => material.dispose(), [material]);
  const quat = useMemo(() => new THREE.Quaternion().setFromUnitVectors(_up, new THREE.Vector3(...dir).normalize()), [dir]);

  useFrame((_, dt) => {
    const target = THREE.MathUtils.clamp(length, 0.15, 2.4);
    shown.current += (target - shown.current) * Math.min(1, dt * 5);
    const L = shown.current;
    const headLen = Math.min(0.22, L * 0.4);
    if (shaft.current) {
      shaft.current.scale.set(1, L - headLen, 1);
      shaft.current.position.set(0, (L - headLen) / 2, 0);
    }
    if (head.current) head.current.position.set(0, L - headLen / 2, 0);
  });

  return (
    <group position={origin} quaternion={quat}>
      <mesh ref={shaft} material={material}>
        <cylinderGeometry args={[0.035, 0.035, 1, 10]} />
      </mesh>
      <mesh ref={head} material={material}>
        <coneGeometry args={[0.1, 0.22, 14]} />
      </mesh>
    </group>
  );
}

// ── Upgrade highlight ──────────────────────────────────────────────────────────────────────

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

/** Merges non-indexed copies of box geometries (position + normal only) into one buffer. */
function mergeBoxes(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const flat = parts.map((p) => (p.index ? p.toNonIndexed() : p));
  let n = 0;
  for (const f of flat) n += f.attributes.position.count;
  const pos = new Float32Array(n * 3);
  const nor = new Float32Array(n * 3);
  let o = 0;
  for (const f of flat) {
    pos.set(f.attributes.position.array as Float32Array, o * 3);
    nor.set(f.attributes.normal.array as Float32Array, o * 3);
    o += f.attributes.position.count;
    if (f !== parts[flat.indexOf(f)]) f.dispose();
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  return g;
}
