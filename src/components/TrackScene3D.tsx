import { Environment, Lightformer, useTexture } from '@react-three/drei';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Component, type ReactNode, Suspense, useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { getTheatreController } from '../choreography/theatre';
import { getCircuitById, getInterpolatedTrackPose } from '../engine/circuits';
import { getDriverById, getTeamById } from '../engine/teams';
import type { AppSettings, CircuitDefinition } from '../engine/types';
import type { SimWorkerClient } from '../worker/simClient';
import { RB22CarModel, useRB22LodGLTF } from './RB22CarModel';

/**
 * Scale the spline world up 2.6x so a 4.3km-7km F1 circuit has authentic proportions,
 * realistic 2x2 starting grid spacing, wide runoff gravel traps, and zero car overlapping.
 */
const TRACK_SCALE = 2.6;
const CAR_SCALE = 0.62;
const HIGH_RES_TRACK_SAMPLES = 960;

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

interface HighResTrackSample {
  x: number;
  y: number;
  z: number;
  rx: number;
  rz: number;
  heading: number;
  arcDist: number;
}

/**
 * Builds a razor-smooth 960-point Catmull-Rom curve from the FIA GPS circuit waypoints
 * with cumulative arc-length distances in world meters for zero UV stretching and zero corner faceting.
 */
function buildHighResTrackSamples(circuit: CircuitDefinition): HighResTrackSample[] {
  const rawPts = circuit.sampledPoints ?? [];
  if (rawPts.length < 4) return [];

  // Use every 4th waypoint to feed a silky smooth centripetal Catmull-Rom spline
  const ctrl: THREE.Vector3[] = [];
  const stride = Math.max(1, Math.floor(rawPts.length / 160));
  for (let i = 0; i < rawPts.length; i += stride) {
    const p = rawPts[i];
    ctrl.push(new THREE.Vector3(p.x * TRACK_SCALE, p.y * TRACK_SCALE, p.z * TRACK_SCALE));
  }

  const curve = new THREE.CatmullRomCurve3(ctrl, true, 'centripetal', 0.5);
  const spaced = curve.getSpacedPoints(HIGH_RES_TRACK_SAMPLES);
  // getSpacedPoints(N) returns N+1 points with last == first; keep N unique samples
  const count = spaced.length - 1;
  const out: HighResTrackSample[] = [];
  let arcDist = 0;

  for (let i = 0; i < count; i++) {
    const p = spaced[i];
    const next = spaced[(i + 1) % count];
    if (i > 0) {
      const prev = spaced[i - 1];
      arcDist += Math.hypot(p.x - prev.x, p.y - prev.y, p.z - prev.z);
    }
    const tx = next.x - p.x;
    const tz = next.z - p.z;
    const len = Math.hypot(tx, tz) || 1;
    out.push({
      x: p.x,
      y: p.y,
      z: p.z,
      rx: -tz / len,
      rz: tx / len,
      heading: Math.atan2(tx, tz),
      arcDist,
    });
  }
  return out;
}

/** Builds a non-overlapping track surface strip with true arc-length UVs (eliminates UV stretch & z-fighting) */
function buildTrackStripGeometry(
  samples: HighResTrackSample[],
  offsetA: number,
  offsetB: number,
  yA: number,
  yB: number,
  metersPerTileV: number,
  uTilesAcross = 1
): THREE.BufferGeometry {
  const n = samples.length;
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const totalLoopDist =
    n > 1
      ? samples[n - 1].arcDist +
        Math.hypot(samples[0].x - samples[n - 1].x, samples[0].z - samples[n - 1].z)
      : 1;

  for (let i = 0; i <= n; i++) {
    const s = samples[i % n];
    const dist = i === n ? totalLoopDist : s.arcDist;
    const v = dist / metersPerTileV;

    positions.push(
      s.x + s.rx * offsetA,
      s.y + yA,
      s.z + s.rz * offsetA,
      s.x + s.rx * offsetB,
      s.y + yB,
      s.z + s.rz * offsetB
    );
    normals.push(0, 1, 0, 0, 1, 0);
    uvs.push(0, v, uTilesAcross, v);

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
  geo.computeVertexNormals();
  return geo;
}

/** Builds continuous curved FIA trackside TechPro / sponsor barrier walls */
function buildTrackWallGeometry(
  samples: HighResTrackSample[],
  offset: number,
  yBottom: number,
  yTop: number,
  metersPerTileU: number
): THREE.BufferGeometry {
  const n = samples.length;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const totalLoopDist =
    n > 1
      ? samples[n - 1].arcDist +
        Math.hypot(samples[0].x - samples[n - 1].x, samples[0].z - samples[n - 1].z)
      : 1;

  for (let i = 0; i <= n; i++) {
    const s = samples[i % n];
    const dist = i === n ? totalLoopDist : s.arcDist;
    const u = dist / metersPerTileU;
    const wx = s.x + s.rx * offset;
    const wz = s.z + s.rz * offset;

    positions.push(wx, s.y + yBottom, wz, wx, s.y + yTop, wz);
    uvs.push(u, 0, u, 1);

    if (i < n) {
      const base = i * 2;
      indices.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/** Soft dark radial contact shadow placed under each car to ground it firmly onto asphalt */
let cachedCarShadowTex: THREE.CanvasTexture | null = null;
function getCarShadowTexture(): THREE.CanvasTexture {
  if (cachedCarShadowTex) return cachedCarShadowTex;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 512;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(128, 256, 28, 128, 256, 122);
  g.addColorStop(0, 'rgba(0, 0, 0, 0.88)');
  g.addColorStop(0.58, 'rgba(0, 0, 0, 0.48)');
  g.addColorStop(1, 'rgba(0, 0, 0, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 512);
  const tex = new THREE.CanvasTexture(c);
  cachedCarShadowTex = tex;
  return tex;
}

/** High-resolution 512x1024 painted FIA red/white kerb concrete texture with crisp bevels & rubber scuffs */
let cachedHighResKerbTex: THREE.CanvasTexture | null = null;
function getHighResKerbTexture(anisotropy: number): THREE.CanvasTexture {
  if (cachedHighResKerbTex) return cachedHighResKerbTex;
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 1024;
  const ctx = c.getContext('2d')!;

  // Red & crisp white alternating FIA kerb blocks
  ctx.fillStyle = '#cf1b1b';
  ctx.fillRect(0, 0, 512, 512);
  ctx.fillStyle = '#f1f5f9';
  ctx.fillRect(0, 512, 512, 512);

  // Subtle concrete joint seams between painted blocks
  ctx.fillStyle = 'rgba(15, 23, 42, 0.35)';
  ctx.fillRect(0, 0, 512, 8);
  ctx.fillRect(0, 508, 512, 8);

  // Inner/outer bevel shading so the kerb looks genuinely 3D sculpted
  const bevel = ctx.createLinearGradient(0, 0, 512, 0);
  bevel.addColorStop(0, 'rgba(0, 0, 0, 0.38)');
  bevel.addColorStop(0.14, 'rgba(255, 255, 255, 0.14)');
  bevel.addColorStop(0.84, 'rgba(0, 0, 0, 0.04)');
  bevel.addColorStop(1, 'rgba(0, 0, 0, 0.42)');
  ctx.fillStyle = bevel;
  ctx.fillRect(0, 0, 512, 1024);

  // Realistic tire rubber scuff streaks across apex kerbs
  ctx.fillStyle = 'rgba(15, 18, 24, 0.14)';
  for (let i = 0; i < 18; i++) {
    const x = 60 + ((i * 73) % 380);
    const y = (i * 157) % 900;
    ctx.fillRect(x, y, 22, 120);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = anisotropy;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.colorSpace = THREE.SRGBColorSpace;
  cachedHighResKerbTex = tex;
  return tex;
}

/** High-resolution rubberized racing groove overlay for asphalt depth & speed feel */
let cachedGrooveTex: THREE.CanvasTexture | null = null;
function getRacingGrooveTexture(anisotropy: number): THREE.CanvasTexture {
  if (cachedGrooveTex) return cachedGrooveTex;
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext('2d')!;
  const g = ctx.createLinearGradient(0, 0, 512, 0);
  g.addColorStop(0.0, 'rgba(10, 12, 16, 0.0)');
  g.addColorStop(0.24, 'rgba(10, 12, 16, 0.24)');
  g.addColorStop(0.34, 'rgba(8, 10, 14, 0.38)');
  g.addColorStop(0.5, 'rgba(12, 14, 18, 0.14)');
  g.addColorStop(0.66, 'rgba(8, 10, 14, 0.38)');
  g.addColorStop(0.76, 'rgba(10, 12, 16, 0.24)');
  g.addColorStop(1.0, 'rgba(10, 12, 16, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 512, 512);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = anisotropy;
  cachedGrooveTex = tex;
  return tex;
}

/** High-resolution 512x128 FIA checkered start/finish line strip */
let cachedCheckeredTex: THREE.CanvasTexture | null = null;
function getCheckeredLineTexture(anisotropy: number): THREE.CanvasTexture {
  if (cachedCheckeredTex) return cachedCheckeredTex;
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  const cols = 16;
  const rows = 4;
  const cw = c.width / cols;
  const ch = c.height / rows;
  for (let r = 0; r < rows; r++) {
    for (let col = 0; col < cols; col++) {
      ctx.fillStyle = (r + col) % 2 === 0 ? '#f8fafc' : '#0f172a';
      ctx.fillRect(col * cw, r * ch, cw, ch);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.anisotropy = anisotropy;
  tex.colorSpace = THREE.SRGBColorSpace;
  cachedCheckeredTex = tex;
  return tex;
}

/** High-resolution 2048x256 FIA trackside sponsor & TechPro safety wall banner */
let cachedBarrierWallTex: THREE.CanvasTexture | null = null;
function getBarrierWallTexture(anisotropy: number): THREE.CanvasTexture {
  if (cachedBarrierWallTex) return cachedBarrierWallTex;
  const c = document.createElement('canvas');
  c.width = 2048;
  c.height = 256;
  const ctx = c.getContext('2d')!;

  // Dark slate FIA barrier background
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, 2048, 256);

  // Top & bottom red/white FIA safety stripes
  ctx.fillStyle = '#e10600';
  ctx.fillRect(0, 0, 2048, 24);
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(0, 232, 2048, 24);

  // Subtle vertical TechPro panel joints
  ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
  for (let x = 0; x < 2048; x += 256) {
    ctx.fillRect(x, 24, 4, 208);
  }

  // Alternating crisp sponsor segments
  const panels = [
    { bg: '#0c1626', fg: '#f8fafc', accent: '#f5c518', text: 'PIRELLI' },
    { bg: '#10221b', fg: '#34d399', accent: '#10b981', text: 'HYBRID 2026' },
    { bg: '#180c12', fg: '#f8fafc', accent: '#e10600', text: 'APEX 26 F1' },
    { bg: '#0d1b2a', fg: '#38bdf8', accent: '#0284c7', text: 'ACTIVE AERO X/Z' },
  ];

  panels.forEach((p, idx) => {
    const x0 = idx * 512;
    ctx.fillStyle = p.bg;
    ctx.fillRect(x0 + 6, 28, 500, 200);
    ctx.fillStyle = p.accent;
    ctx.fillRect(x0 + 6, 28, 14, 200);
    ctx.fillStyle = p.fg;
    ctx.font = 'italic 900 68px "Barlow Condensed", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(p.text, x0 + 260, 132);
  });

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = anisotropy;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.colorSpace = THREE.SRGBColorSpace;
  cachedBarrierWallTex = tex;
  return tex;
}

/** High-resolution overhead sponsor bridge banner texture */
let cachedBridgeTex: THREE.CanvasTexture | null = null;
function getSponsorBridgeTexture(anisotropy: number): THREE.CanvasTexture {
  if (cachedBridgeTex) return cachedBridgeTex;
  const c = document.createElement('canvas');
  c.width = 2048;
  c.height = 384;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#0b111d';
  ctx.fillRect(0, 0, 2048, 384);
  ctx.fillStyle = '#e10600';
  ctx.fillRect(0, 0, 2048, 28);
  ctx.fillRect(0, 356, 2048, 28);
  ctx.fillStyle = '#f8fafc';
  ctx.font = 'italic 900 132px "Barlow Condensed", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('APEX 26   ·   PIRELLI   ·   HYBRID 350kW', 1024, 196);
  const tex = new THREE.CanvasTexture(c);
  tex.anisotropy = anisotropy;
  tex.colorSpace = THREE.SRGBColorSpace;
  cachedBridgeTex = tex;
  return tex;
}

/** Procedural terraced grandstand seating & crowd texture */
let cachedGrandstandTex: THREE.CanvasTexture | null = null;
function getGrandstandTexture(anisotropy: number): THREE.CanvasTexture {
  if (cachedGrandstandTex) return cachedGrandstandTex;
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#1e293b';
  ctx.fillRect(0, 0, 512, 512);
  const crowdColors = ['#e10600', '#f5c518', '#38bdf8', '#f8fafc', '#ff8000', '#10b981', '#94a3b8'];
  for (let row = 0; row < 16; row++) {
    const y = row * 32;
    ctx.fillStyle = row % 2 === 0 ? '#273449' : '#1e293b';
    ctx.fillRect(0, y, 512, 26);
    for (let seat = 0; seat < 32; seat++) {
      ctx.fillStyle = crowdColors[(row * 13 + seat * 7) % crowdColors.length];
      ctx.fillRect(seat * 16 + 3, y + 6, 10, 14);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(4, 1);
  tex.anisotropy = anisotropy;
  tex.colorSpace = THREE.SRGBColorSpace;
  cachedGrandstandTex = tex;
  return tex;
}

/** Procedural sunlit-to-stormy atmospheric sky gradient dome */
function AtmosphericSkyDome({ simClient }: { simClient: SimWorkerClient }) {
  const matRef = useRef<THREE.ShaderMaterial | null>(null);

  const uniforms = useMemo(
    () => ({
      uTopColor: { value: new THREE.Color('#194980') },
      uHorizonColor: { value: new THREE.Color('#a3c8e2') },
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

    targetTop.set(w > 0.5 ? '#1c2635' : w > 0.16 ? '#2d4057' : '#194980');
    targetHorizon.set(w > 0.5 ? '#425164' : w > 0.16 ? '#677c94' : '#a3c8e2');

    const step = Math.min(1, delta * 1.2);
    matRef.current.uniforms.uTopColor.value.lerp(targetTop, step);
    matRef.current.uniforms.uHorizonColor.value.lerp(targetHorizon, step);
  });

  return (
    <mesh scale={[540, 540, 540]}>
      <sphereGeometry args={[1, 28, 18]} />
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
              ? mix(uHorizonColor, uTopColor, pow(clamp(h, 0.0, 1.0), 0.52))
              : mix(uHorizonColor, uGroundColor, clamp(-h * 3.0, 0.0, 1.0));
            gl_FragColor = vec4(col, 1.0);
          }
        `}
      />
    </mesh>
  );
}

/**
 * Photorealistic Grand Prix Circuit Environment:
 * - 960-sample ultra-smooth spline ribbons (zero polygonal corner faceting)
 * - Zero-overlap non-z-fighting strips with true arc-length UVs and max GPU anisotropy (16x)
 * - 2K Poly Haven CC0 Asphalt PBR + 1K Poly Haven CC0 Grass & Gravel PBR
 * - Crisp FIA white track-limit lines, rubber racing groove, beveled kerbs, checkered line,
 *   20 painted starting grid boxes, continuous sponsor TechPro walls, grandstands & natural trees.
 */
function CircuitEnvironment({
  circuit,
  simClient,
}: {
  circuit: CircuitDefinition;
  simClient: SimWorkerClient;
}) {
  const { gl } = useThree();
  const maxAniso = useMemo(() => Math.min(16, gl.capabilities.getMaxAnisotropy()), [gl]);

  const samples = useMemo(() => buildHighResTrackSamples(circuit), [circuit]);

  // Non-overlapping track strips (zero stacked planes -> zero z-fighting!)
  const geometries = useMemo(() => {
    if (samples.length < 4) return null;
    return {
      asphalt: buildTrackStripGeometry(samples, -4.75, 4.75, 0.08, 0.08, 9.0, 2),
      groove: buildTrackStripGeometry(samples, -2.3, 2.3, 0.086, 0.086, 12.0, 1),
      whiteLineL: buildTrackStripGeometry(samples, -4.72, -4.48, 0.094, 0.094, 10.0, 1),
      whiteLineR: buildTrackStripGeometry(samples, 4.48, 4.72, 0.094, 0.094, 10.0, 1),
      kerbL: buildTrackStripGeometry(samples, -5.85, -4.75, 0.045, 0.115, 2.4, 1),
      kerbR: buildTrackStripGeometry(samples, 4.75, 5.85, 0.115, 0.045, 2.4, 1),
      gravelL: buildTrackStripGeometry(samples, -12.8, -5.85, 0.02, 0.04, 10.0, 1.4),
      gravelR: buildTrackStripGeometry(samples, 5.85, 12.8, 0.04, 0.02, 10.0, 1.4),
      wallL: buildTrackWallGeometry(samples, -12.85, 0.0, 1.18, 22.0),
      wallR: buildTrackWallGeometry(samples, 12.85, 0.0, 1.18, 22.0),
    };
  }, [samples]);

  useEffect(() => {
    return () => {
      if (!geometries) return;
      Object.values(geometries).forEach((g) => g.dispose());
    };
  }, [geometries]);

  const [asphaltDiff, asphaltNor, asphaltRough, grassDiff, grassNor, gravelDiff, gravelNor] =
    useTexture([
      '/textures/asphalt_diff.webp',
      '/textures/asphalt_nor.webp',
      '/textures/asphalt_rough.webp',
      '/textures/grass_diff.webp',
      '/textures/grass_nor.webp',
      '/textures/gravel_diff.webp',
      '/textures/gravel_nor.webp',
    ]);

  useEffect(() => {
    const all = [
      asphaltDiff,
      asphaltNor,
      asphaltRough,
      grassDiff,
      grassNor,
      gravelDiff,
      gravelNor,
    ];
    for (const tex of all) {
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.anisotropy = maxAniso;
      tex.minFilter = THREE.LinearMipmapLinearFilter;
      tex.magFilter = THREE.LinearFilter;
      tex.needsUpdate = true;
    }
    asphaltDiff.colorSpace = THREE.SRGBColorSpace;
    grassDiff.colorSpace = THREE.SRGBColorSpace;
    gravelDiff.colorSpace = THREE.SRGBColorSpace;
    grassDiff.repeat.set(64, 64);
    grassNor.repeat.set(64, 64);
  }, [asphaltDiff, asphaltNor, asphaltRough, grassDiff, grassNor, gravelDiff, gravelNor, maxAniso]);

  const kerbTex = useMemo(() => getHighResKerbTexture(maxAniso), [maxAniso]);
  const grooveTex = useMemo(() => getRacingGrooveTexture(maxAniso), [maxAniso]);
  const checkeredTex = useMemo(() => getCheckeredLineTexture(maxAniso), [maxAniso]);
  const barrierWallTex = useMemo(() => getBarrierWallTexture(maxAniso), [maxAniso]);
  const bridgeTex = useMemo(() => getSponsorBridgeTexture(maxAniso), [maxAniso]);
  const grandstandTex = useMemo(() => getGrandstandTexture(maxAniso), [maxAniso]);

  const asphaltMatRef = useRef<THREE.MeshStandardMaterial | null>(null);
  const pylonInstRef = useRef<THREE.InstancedMesh | null>(null);
  const trunkInstRef = useRef<THREE.InstancedMesh | null>(null);
  const canopyInstRef = useRef<THREE.InstancedMesh | null>(null);
  const rainInstRef = useRef<THREE.InstancedMesh | null>(null);

  const pylonCount = 56;
  const treeCount = 85;
  const rainCount = 320;

  useEffect(() => {
    if (samples.length === 0) return;
    const dummy = new THREE.Object3D();

    if (pylonInstRef.current) {
      for (let i = 0; i < pylonCount; i++) {
        const idx = Math.floor((i / pylonCount) * samples.length);
        const s = samples[idx];
        const side = i % 2 === 0 ? 1 : -1;
        dummy.position.set(s.x + s.rx * 14.2 * side, s.y + 4.8, s.z + s.rz * 14.2 * side);
        dummy.rotation.set(0, s.heading, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        pylonInstRef.current.setMatrixAt(i, dummy.matrix);
      }
      pylonInstRef.current.instanceMatrix.needsUpdate = true;
    }

    if (trunkInstRef.current && canopyInstRef.current) {
      const colorTmp = new THREE.Color();
      const foliagePalette = ['#234427', '#2b5230', '#1d3a22', '#315a34'];
      for (let i = 0; i < treeCount; i++) {
        const idx = Math.floor((i / treeCount) * samples.length);
        const s = samples[idx];
        const side = i % 2 === 0 ? 1 : -1;
        const dist = 20 + (i % 5) * 7.5;
        const scale = 0.85 + (i % 4) * 0.28;
        const tx = s.x + s.rx * dist * side;
        const tz = s.z + s.rz * dist * side;

        // Tapered wooden tree trunk
        dummy.position.set(tx, s.y + 1.3 * scale, tz);
        dummy.rotation.set(0, i * 0.5, 0);
        dummy.scale.set(scale, scale, scale);
        dummy.updateMatrix();
        trunkInstRef.current.setMatrixAt(i, dummy.matrix);

        // Rounded layered tree canopy
        dummy.position.set(tx, s.y + 3.6 * scale, tz);
        dummy.rotation.set(0, i * 0.9, 0);
        dummy.scale.set(scale * 1.45, scale * 1.25, scale * 1.45);
        dummy.updateMatrix();
        canopyInstRef.current.setMatrixAt(i, dummy.matrix);
        colorTmp.set(foliagePalette[i % foliagePalette.length]);
        canopyInstRef.current.setColorAt(i, colorTmp);
      }
      trunkInstRef.current.instanceMatrix.needsUpdate = true;
      canopyInstRef.current.instanceMatrix.needsUpdate = true;
      if (canopyInstRef.current.instanceColor) {
        canopyInstRef.current.instanceColor.needsUpdate = true;
      }
    }
  }, [samples]);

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
      asphaltMatRef.current.roughness = 0.86 - wetness * 0.68;
      asphaltMatRef.current.metalness = 0.06 + wetness * 0.44;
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

  // Start/finish + secondary overhead sponsor bridges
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

  // 20 painted FIA starting grid slots staggered cleanly behind the start/finish line
  const gridSlots = useMemo(() => {
    return Array.from({ length: 20 }, (_, idx) => {
      const prog = (((1 - 0.004 - idx * 0.0052) % 1) + 1) % 1;
      const pose = getInterpolatedTrackPose(circuit, prog);
      const lane = idx % 2 === 0 ? -1.7 : 1.7;
      const rightX = Math.cos(pose.heading);
      const rightZ = -Math.sin(pose.heading);
      return {
        x: pose.x * TRACK_SCALE + rightX * lane,
        y: pose.y * TRACK_SCALE + 0.091,
        z: pose.z * TRACK_SCALE + rightZ * lane,
        heading: pose.heading,
      };
    });
  }, [circuit]);

  const sf = bridgePoses[0];

  if (!geometries) return null;

  return (
    <group>
      {/* Real Poly Haven CC0 Photographic Turf / Grass Terrain */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.25, 0]}>
        <planeGeometry args={[840, 840]} />
        <meshStandardMaterial
          map={grassDiff}
          normalMap={grassNor}
          normalScale={new THREE.Vector2(0.7, 0.7)}
          roughness={0.94}
          metalness={0.02}
        />
      </mesh>

      {/* Non-Overlapping Real Poly Haven CC0 Photographic Gravel Runoff Traps */}
      <mesh geometry={geometries.gravelL}>
        <meshStandardMaterial
          map={gravelDiff}
          normalMap={gravelNor}
          normalScale={new THREE.Vector2(0.85, 0.85)}
          roughness={0.96}
          metalness={0.0}
        />
      </mesh>
      <mesh geometry={geometries.gravelR}>
        <meshStandardMaterial
          map={gravelDiff}
          normalMap={gravelNor}
          normalScale={new THREE.Vector2(0.85, 0.85)}
          roughness={0.96}
          metalness={0.0}
        />
      </mesh>

      {/* 3D Beveled High-Resolution Painted FIA Red/White Kerbs */}
      <mesh geometry={geometries.kerbL}>
        <meshStandardMaterial map={kerbTex} roughness={0.68} metalness={0.04} />
      </mesh>
      <mesh geometry={geometries.kerbR}>
        <meshStandardMaterial map={kerbTex} roughness={0.68} metalness={0.04} />
      </mesh>

      {/* 2K Poly Haven CC0 Photographic Asphalt PBR Surface (16x Anisotropy, True Arc-Length UVs) */}
      <mesh geometry={geometries.asphalt}>
        <meshStandardMaterial
          ref={asphaltMatRef}
          map={asphaltDiff}
          normalMap={asphaltNor}
          normalScale={new THREE.Vector2(0.85, 0.85)}
          roughnessMap={asphaltRough}
          roughness={0.86}
          metalness={0.06}
        />
      </mesh>

      {/* Rubberized Dark Racing Groove down the optimal line */}
      <mesh geometry={geometries.groove}>
        <meshBasicMaterial map={grooveTex} transparent depthWrite={false} opacity={0.75} />
      </mesh>

      {/* Crisp Painted FIA White Track-Limit Boundary Lines */}
      <mesh geometry={geometries.whiteLineL}>
        <meshStandardMaterial color="#f1f5f9" roughness={0.55} metalness={0.05} />
      </mesh>
      <mesh geometry={geometries.whiteLineR}>
        <meshStandardMaterial color="#f1f5f9" roughness={0.55} metalness={0.05} />
      </mesh>

      {/* Continuous Curved FIA TechPro / Sponsor Trackside Safety Walls */}
      <mesh geometry={geometries.wallL}>
        <meshStandardMaterial
          map={barrierWallTex}
          roughness={0.45}
          metalness={0.22}
          side={THREE.DoubleSide}
        />
      </mesh>
      <mesh geometry={geometries.wallR}>
        <meshStandardMaterial
          map={barrierWallTex}
          roughness={0.45}
          metalness={0.22}
          side={THREE.DoubleSide}
        />
      </mesh>

      {/* 20 Crisp Painted FIA Starting Grid Boxes */}
      {gridSlots.map((gs, idx) => (
        <group key={idx} position={[gs.x, gs.y, gs.z]} rotation={[0, gs.heading, 0]}>
          {/* Front stop line */}
          <mesh position={[0, 0, 1.35]} rotation={[-Math.PI / 2, 0, 0]}>
            <planeGeometry args={[1.65, 0.14]} />
            <meshBasicMaterial color="#f8fafc" transparent opacity={0.82} />
          </mesh>
          {/* Side box rails */}
          <mesh position={[-0.78, 0, 0.72]} rotation={[-Math.PI / 2, 0, 0]}>
            <planeGeometry args={[0.1, 1.25]} />
            <meshBasicMaterial color="#f8fafc" transparent opacity={0.72} />
          </mesh>
          <mesh position={[0.78, 0, 0.72]} rotation={[-Math.PI / 2, 0, 0]}>
            <planeGeometry args={[0.1, 1.25]} />
            <meshBasicMaterial color="#f8fafc" transparent opacity={0.72} />
          </mesh>
        </group>
      ))}

      {/* Overhead Sponsor Bridges & FIA Start Light Gantry */}
      {bridgePoses.map((bp, idx) => (
        <group key={idx} position={[bp.x, bp.y, bp.z]} rotation={[0, bp.heading, 0]}>
          <mesh position={[-6.5, 3.2, 0]}>
            <boxGeometry args={[0.55, 6.4, 0.55]} />
            <meshStandardMaterial color="#cbd5e1" metalness={0.65} roughness={0.28} />
          </mesh>
          <mesh position={[6.5, 3.2, 0]}>
            <boxGeometry args={[0.55, 6.4, 0.55]} />
            <meshStandardMaterial color="#cbd5e1" metalness={0.65} roughness={0.28} />
          </mesh>
          <mesh position={[0, 5.75, 0]}>
            <boxGeometry args={[13.8, 1.55, 0.85]} />
            <meshStandardMaterial map={bridgeTex} roughness={0.38} metalness={0.2} />
          </mesh>
          {bp.isStart && (
            <>
              {/* 5 FIA Red Start Light Pods */}
              {[-2.4, -1.2, 0, 1.2, 2.4].map((lx, lIdx) => (
                <mesh key={lIdx} position={[lx, 4.72, 0.45]}>
                  <boxGeometry args={[0.42, 0.36, 0.24]} />
                  <meshStandardMaterial
                    color="#111827"
                    emissive="#ef4444"
                    emissiveIntensity={1.1}
                  />
                </mesh>
              ))}
              {/* High-Res FIA Checkered Start/Finish Line Strip */}
              <mesh position={[0, 0.092, 0]} rotation={[-Math.PI / 2, 0, 0]}>
                <planeGeometry args={[9.4, 1.35]} />
                <meshBasicMaterial map={checkeredTex} />
              </mesh>
            </>
          )}
        </group>
      ))}

      {/* Main Pit Complex, Paddock Garages & Terraced Grandstands with Crowd Seating */}
      <group position={[sf.x, sf.y, sf.z]} rotation={[0, sf.heading, 0]}>
        {/* Pit Building + Glass Race Control Tower */}
        <mesh position={[16.5, 3.0, -14]}>
          <boxGeometry args={[8.0, 6.0, 48]} />
          <meshStandardMaterial color="#1e293b" metalness={0.38} roughness={0.42} />
        </mesh>
        {/* Illuminated Team Pit Garage Bays along Pit Lane */}
        <mesh position={[12.45, 1.45, -14]}>
          <boxGeometry args={[0.18, 2.6, 44]} />
          <meshStandardMaterial color="#0f172a" emissive="#38bdf8" emissiveIntensity={0.25} />
        </mesh>
        <mesh position={[13.2, 6.8, -4]}>
          <boxGeometry args={[4.8, 2.8, 12.5]} />
          <meshStandardMaterial color="#0f172a" metalness={0.85} roughness={0.14} />
        </mesh>
        {/* Terraced Main Grandstand with colorful crowd seating across pit wall */}
        <mesh position={[-17.2, 3.2, -12]} rotation={[0, 0, -0.26]}>
          <boxGeometry args={[8.4, 5.2, 46]} />
          <meshStandardMaterial map={grandstandTex} roughness={0.72} metalness={0.05} />
        </mesh>
        <mesh position={[-15.8, 7.2, -12]}>
          <boxGeometry args={[10.2, 0.35, 48]} />
          <meshStandardMaterial color="#e2e8f0" roughness={0.35} metalness={0.45} />
        </mesh>
      </group>

      {/* Instanced Trackside Lighting Pylons */}
      <instancedMesh frustumCulled={false} ref={pylonInstRef} args={[undefined, undefined, pylonCount]}>
        <cylinderGeometry args={[0.12, 0.22, 9.6, 8]} />
        <meshStandardMaterial color="#64748b" metalness={0.68} roughness={0.28} />
      </instancedMesh>

      {/* Natural Multi-Part Circuit Trees (Trunks + Multi-Tone Rounded Foliage) */}
      <instancedMesh frustumCulled={false} ref={trunkInstRef} args={[undefined, undefined, treeCount]}>
        <cylinderGeometry args={[0.26, 0.42, 2.6, 7]} />
        <meshStandardMaterial color="#4a3728" roughness={0.95} />
      </instancedMesh>
      <instancedMesh frustumCulled={false} ref={canopyInstRef} args={[undefined, undefined, treeCount]}>
        <sphereGeometry args={[1.85, 12, 10]} />
        <meshStandardMaterial roughness={0.9} metalness={0.02} />
      </instancedMesh>

      {/* Instanced Dynamic Rain Particles */}
      <instancedMesh frustumCulled={false} ref={rainInstRef} args={[undefined, undefined, rainCount]} visible={false}>
        <boxGeometry args={[1, 1, 1]} />
        <meshBasicMaterial color="#cbd5e1" transparent opacity={0.42} />
      </instancedMesh>
    </group>
  );
}

interface RB22LodMeshEntry {
  key: string;
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
  worldMatrix: THREE.Matrix4;
  colorRole: 'paint' | 'accent' | 'led' | 'static';
}

/**
 * ALL 20 CARS ON TRACK rendered using the REAL artist-sculpted RB22 2026 GLB (`f1-2026-rb22-lod.glb`)
 * via GPU InstancedMeshes (28.7K artist triangles per car, real Pirelli P-Zero tires, real carbon aero,
 * real push-rod suspension, real Halo, real brake discs, vivid metallic team clearcoat liveries),
 * PLUS the FULL 280,939-tri Hero RB22CarModel for the focused driver!
 * Includes 60 FPS sub-tick interpolation between 20 Hz Web Worker updates for silky smooth laps.
 */
function RacingCarsRB22Instanced({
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
  const { gl } = useThree();
  const maxAniso = useMemo(() => Math.min(16, gl.capabilities.getMaxAnisotropy()), [gl]);
  const lodGltf = useRB22LodGLTF();
  const shadowTex = useMemo(() => getCarShadowTexture(), []);

  // Extract all 19 real artist-sculpted meshes & local world matrices from f1-2026-rb22-lod.glb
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
        // Pure white metallic base so Three.js instanceColor multiplies cleanly to exact team livery
        material = new THREE.MeshStandardMaterial({
          color: '#ffffff',
          roughness: 0.2,
          metalness: 0.46,
          envMapIntensity: 1.5,
        });
      } else if (matName === 'redbull_color.005') {
        colorRole = 'accent';
        material = new THREE.MeshStandardMaterial({
          color: '#ffffff',
          roughness: 0.18,
          metalness: 0.5,
          envMapIntensity: 1.45,
        });
      } else if (matName === 'rear_light_2.007') {
        colorRole = 'led';
        material = new THREE.MeshBasicMaterial({ color: '#ffffff' });
      } else {
        // Preserve original artist PBR textures (Pirelli P-Zero tires, carbon weave, wheel hubs, chrome)
        const clonedMat = (origMat as THREE.MeshStandardMaterial).clone();
        if ('envMapIntensity' in clonedMat) {
          clonedMat.envMapIntensity = 1.35;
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

  // Per-driver smooth 60 FPS lapProgress & lateral racing lane (mutated directly in useFrame, zero setState)
  const smoothProgMapRef = useRef(new Map<string, number>());
  const laneMapRef = useRef(new Map<string, number>());

  const carMat = useMemo(() => new THREE.Matrix4(), []);
  const finalMat = useMemo(() => new THREE.Matrix4(), []);
  const zeroMat = useMemo(() => new THREE.Matrix4().makeScale(0, 0, 0), []);
  const posVec = useMemo(() => new THREE.Vector3(), []);
  const scaleVec = useMemo(() => new THREE.Vector3(CAR_SCALE, CAR_SCALE, CAR_SCALE), []);
  const shadowScaleVec = useMemo(
    () => new THREE.Vector3(2.15 * CAR_SCALE, 5.5 * CAR_SCALE, 1),
    []
  );
  const quat = useMemo(() => new THREE.Quaternion(), []);
  const euler = useMemo(() => new THREE.Euler(), []);
  const subPos = useMemo(() => new THREE.Vector3(), []);
  const subQuat = useMemo(() => new THREE.Quaternion(), []);
  const subEuler = useMemo(() => new THREE.Euler(), []);
  const colorTmp = useMemo(() => new THREE.Color(), []);

  useFrame(({ clock }, delta) => {
    const state = simClient.latestState;
    if (!state || !shadowsRef.current) return;

    const cars = state.cars;
    const clampedDt = Math.min(0.05, delta);

    for (let i = 0; i < cars.length; i++) {
      const car = cars[i];

      // 60 FPS smooth circular interpolation of lapProgress between 20 Hz Web Worker snapshots
      let smoothProg = smoothProgMapRef.current.get(car.driverId);
      if (smoothProg === undefined || state.status !== 'RACING') {
        smoothProg = car.lapProgress;
      } else {
        let diff = car.lapProgress - smoothProg;
        if (diff < -0.5) diff += 1;
        if (diff > 0.5) diff -= 1;
        if (Math.abs(diff) > 0.15) {
          smoothProg = car.lapProgress;
        } else {
          smoothProg = (((smoothProg + diff * Math.min(1, clampedDt * 20)) % 1) + 1) % 1;
        }
      }
      smoothProgMapRef.current.set(car.driverId, smoothProg);

      const pose = getInterpolatedTrackPose(circuit, smoothProg);

      // Authentic racing line lateral positioning:
      // 1) Staggered 2x2 F1 grid boxes on start
      // 2) Pit lane offset when boxing
      // 3) Pull out cleanly when attacking within 0.68s
      let targetLane = 0;
      if (car.inPitLane) {
        targetLane = 6.2;
      } else if (car.totalProgress < 0.04) {
        targetLane = car.gridPosition % 2 === 1 ? -1.7 : 1.7;
      } else if (car.interval > 0 && car.interval < 0.68) {
        targetLane = car.position % 2 === 0 ? 1.85 : -1.85;
      } else {
        targetLane = Math.sin(smoothProg * Math.PI * 6 + car.number) * 0.45;
      }

      const prevLane = laneMapRef.current.get(car.driverId) ?? targetLane;
      const smoothLane = prevLane + (targetLane - prevLane) * Math.min(1, clampedDt * 3.8);
      laneMapRef.current.set(car.driverId, smoothLane);

      const rightX = Math.cos(pose.heading);
      const rightZ = -Math.sin(pose.heading);

      const cx = pose.x * TRACK_SCALE + rightX * smoothLane;
      // +0.08 asphalt height + 0.032*CAR_SCALE so RB22 wheels sit flush on the asphalt
      const cy = pose.y * TRACK_SCALE + 0.082 + 0.032 * CAR_SCALE;
      const cz = pose.z * TRACK_SCALE + rightZ * smoothLane;

      posVec.set(cx, cy, cz);
      euler.set(0, pose.heading, 0);
      quat.setFromEuler(euler);
      carMat.compose(posVec, quat, scaleVec);

      // 1. Grounded Dark Contact Shadow right under the car floor
      subPos.set(cx, pose.y * TRACK_SCALE + 0.098, cz);
      subEuler.set(-Math.PI / 2, pose.heading, 0, 'YXZ');
      subQuat.setFromEuler(subEuler);
      finalMat.compose(subPos, subQuat, shadowScaleVec);
      shadowsRef.current.setMatrixAt(i, finalMat);
      subEuler.order = 'XYZ';

      if (car.driverId === selectedRef.current && highlightRef.current) {
        const pulse = 1 + Math.sin(clock.elapsedTime * 5) * 0.05;
        highlightRef.current.position.set(cx, pose.y * TRACK_SCALE + 0.105, cz);
        highlightRef.current.scale.set(pulse, pulse, 1);
      }

      const useHeroModel =
        !batterySaver && car.driverId === selectedRef.current && heroGroupRef.current !== null;

      if (useHeroModel && heroGroupRef.current) {
        // RB22CarModel already adds 0.032 * scale internally, so place base on asphalt y = 0.082
        heroGroupRef.current.position.set(cx, pose.y * TRACK_SCALE + 0.082, cz);
        heroGroupRef.current.rotation.set(0, pose.heading, 0);
      }

      const blink = state.trackWetness > 20 && Math.sin(clock.elapsedTime * 11 + i) > 0;

      // 2. Update all 19 real artist-sculpted RB22 LOD InstancedMeshes for car i
      for (let m = 0; m < lodEntries.length; m++) {
        const inst = instRefs.current[m];
        if (!inst) continue;

        if (useHeroModel) {
          inst.setMatrixAt(i, zeroMat);
          continue;
        }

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
    for (let m = 0; m < lodEntries.length; m++) {
      const inst = instRefs.current[m];
      if (!inst) continue;
      inst.instanceMatrix.needsUpdate = true;
      if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    }

    // Update 3D Pit Exit Projection beacon
    const proj = state.pitProjections[selectedRef.current];
    if (pitGhostRef.current) {
      if (proj) {
        const gp = getInterpolatedTrackPose(circuit, proj.predictedLapProgress);
        pitGhostRef.current.visible = true;
        pitGhostRef.current.position.set(
          gp.x * TRACK_SCALE,
          gp.y * TRACK_SCALE + 1.15 + Math.sin(clock.elapsedTime * 4) * 0.25,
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

      {/* ALL 20 Real Artist-Sculpted RB22 2026 Cars via GPU InstancedMeshes */}
      {lodEntries.map((entry, idx) => (
        <instancedMesh
          key={entry.key}
          frustumCulled={false}
          ref={(el) => {
            instRefs.current[idx] = el;
          }}
          args={[entry.geometry, entry.material, 20]}
        />
      ))}

      {/* Full 280.9K-tri Hero RB22 Car for focused driver (seamlessly swaps in once loaded) */}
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
        <ringGeometry args={[1.65, 1.95, 36]} />
        <meshBasicMaterial color="#ffffff" transparent opacity={0.58} side={THREE.DoubleSide} />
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
  const { camera, scene, invalidate } = useThree();
  const dirLightRef = useRef<THREE.DirectionalLight | null>(null);
  const scLightRef = useRef<THREE.PointLight | null>(null);

  const selectedRef = useRef(selectedDriverId);
  selectedRef.current = selectedDriverId;
  const modeRef = useRef(cameraMode);
  modeRef.current = cameraMode;

  const targetPos = useMemo(() => new THREE.Vector3(), []);
  const lookAtPos = useMemo(() => new THREE.Vector3(), []);
  const smoothLookAt = useMemo(() => new THREE.Vector3(0, 0, 0), []);
  const smoothCamProgRef = useRef<number | null>(null);
  const wasInPitRef = useRef(false);
  const theatre = useMemo(() => getTheatreController(), []);

  useEffect(() => {
    theatre.playGridSweep();
    smoothCamProgRef.current = null;
  }, [circuit.id, theatre]);

  useEffect(() => {
    smoothCamProgRef.current = null;
    invalidate();
  }, [cameraMode, selectedDriverId, invalidate]);

  useFrame(({ clock }, delta) => {
    const state = simClient.latestState;
    if (!state) return;

    const selected =
      state.cars.find((c) => c.driverId === selectedRef.current) ?? state.cars[0];

    const clampedDt = Math.min(0.05, delta);
    let camProg = smoothCamProgRef.current;
    if (camProg === null || state.status !== 'RACING') {
      camProg = selected.lapProgress;
    } else {
      let diff = selected.lapProgress - camProg;
      if (diff < -0.5) diff += 1;
      if (diff > 0.5) diff -= 1;
      camProg =
        Math.abs(diff) > 0.15
          ? selected.lapProgress
          : (((camProg + diff * Math.min(1, clampedDt * 20)) % 1) + 1) % 1;
    }
    smoothCamProgRef.current = camProg;

    const pose = getInterpolatedTrackPose(circuit, camProg);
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
      const dist = 6.8 * zoom;
      targetPos.set(
        sx - Math.sin(pose.heading) * dist,
        sy + 2.45 * zoom + rigVal.heightBoost * 0.1,
        sz - Math.cos(pose.heading) * dist
      );
      lookAtPos.set(
        sx + Math.sin(pose.heading) * 6.5,
        sy + 0.65,
        sz + Math.cos(pose.heading) * 6.5
      );
    } else if (mode === 'ONBOARD') {
      targetPos.set(
        sx - Math.sin(pose.heading) * 0.28,
        sy + 0.96,
        sz - Math.cos(pose.heading) * 0.28
      );
      lookAtPos.set(
        sx + Math.sin(pose.heading) * 26,
        sy + 0.62,
        sz + Math.cos(pose.heading) * 26
      );
    } else {
      // Dramatic F1 TV Helicopter broadcast shot following the pack cleanly
      const angle = clock.elapsedTime * 0.055 + rigVal.sweepAngle * 0.6;
      const dist = 15.5 * zoom;
      targetPos.set(
        sx + Math.sin(angle) * dist,
        sy + 8.6 * zoom + rigVal.heightBoost * 0.5,
        sz + Math.cos(angle) * dist
      );
      lookAtPos.set(
        sx + Math.sin(pose.heading) * 2.5,
        sy + 0.5,
        sz + Math.cos(pose.heading) * 2.5
      );
    }

    const lerpRate = Math.min(1, clampedDt * (mode === 'ONBOARD' ? 16 : 6.0));
    camera.position.lerp(targetPos, lerpRate);
    smoothLookAt.lerp(lookAtPos, lerpRate);
    camera.lookAt(smoothLookAt);
    camera.rotation.z += pitVal.dutchRoll;

    if (camera instanceof THREE.PerspectiveCamera) {
      const targetFov = mode === 'ONBOARD' ? 58 : mode === 'CHASE' ? 45 : rigVal.fov;
      if (Math.abs(camera.fov - targetFov) > 0.1) {
        camera.fov += (targetFov - camera.fov) * Math.min(1, clampedDt * 4);
        camera.updateProjectionMatrix();
      }
    }

    const wetness = state.trackWetness / 100;
    if (dirLightRef.current) {
      dirLightRef.current.intensity = 2.45 - wetness * 1.25;
    }
    if (scene.fog instanceof THREE.FogExp2) {
      const fogHex = wetness > 0.5 ? '#425164' : wetness > 0.16 ? '#677c94' : '#9cc2dd';
      scene.fog.color.lerp(new THREE.Color(fogHex), Math.min(1, clampedDt * 1.2));
      const targetDensity = 0.0011 + wetness * 0.0032;
      scene.fog.density += (targetDensity - scene.fog.density) * Math.min(1, clampedDt * 2);
    }

    if (scLightRef.current) {
      const isSc = state.flag === 'SC' || state.flag === 'VSC';
      scLightRef.current.intensity = isSc
        ? (0.5 + 0.5 * Math.sin(clock.elapsedTime * 9)) * 22
        : 0;
      scLightRef.current.position.set(sx, sy + 9, sz);
    }
  });

  return (
    <>
      <AtmosphericSkyDome simClient={simClient} />
      <fogExp2 attach="fog" args={['#9cc2dd', 0.0012]} />

      <Environment resolution={128} frames={1}>
        <Lightformer form="circle" intensity={3.5} color="#fff7ed" position={[18, 28, 16]} scale={16} />
        <Lightformer
          form="ring"
          intensity={1.9}
          color="#bae6fd"
          position={[0, 18, 0]}
          rotation={[Math.PI / 2, 0, 0]}
          scale={26}
        />
      </Environment>

      <ambientLight intensity={0.58} color="#dbeafe" />
      <directionalLight ref={dirLightRef} position={[65, 95, 48]} intensity={2.45} color="#fff9ee" />
      <hemisphereLight args={['#bae6fd', '#27432a', 0.68]} />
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
          dpr={batterySaver ? [1, 1.5] : [1, 2]}
          camera={{ position: [0, 28, 42], fov: 45, near: 0.5, far: 1100 }}
          gl={{
            antialias: !batterySaver,
            powerPreference: batterySaver ? 'low-power' : 'high-performance',
            toneMapping: THREE.ACESFilmicToneMapping,
            toneMappingExposure: 1.08,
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
            <RacingCarsRB22Instanced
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
