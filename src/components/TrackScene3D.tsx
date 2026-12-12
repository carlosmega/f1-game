import { Environment, Lightformer, useTexture } from '@react-three/drei';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Bloom, EffectComposer, SMAA, Vignette } from '@react-three/postprocessing';
import { SMAAPreset } from 'postprocessing';
import { Component, type ReactNode, Suspense, useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { getTheatreController } from '../choreography/theatre';
import { getCircuitById } from '../engine/circuits';
import { getDriverById, getTeamById } from '../engine/teams';
import type { AppSettings, CircuitDefinition, SimSpeed } from '../engine/types';
import type { SimWorkerClient } from '../worker/simClient';
import { CircuitHorizon3D, getPaintedRunoffTexture } from './CircuitHorizon3D';
import { CircuitModularArchitectureGLB } from './CircuitPropsGLB';
import { RB22CarModel, useRB22LodGLTF } from './RB22CarModel';

/**
 * Scale the spline world up 5.2x (~1.4–1.8 km 3D world loop) so:
 * 1) Visual F1 speed at 1x/2x/4x/16x feels thrillingly fast and authentic,
 * 2) Tight hairpins (Mexico Foro Sol, Monaco Loews, Spa La Source) have wide natural radii with ZERO ribbon folding!
 */
const TRACK_SCALE = 5.2;
const CAR_SCALE = 0.62;
const HIGH_RES_TRACK_SAMPLES = 960;

type GraphicsQuality = NonNullable<AppSettings['graphicsQuality']>;

interface TrackScene3DProps {
  simClient: SimWorkerClient;
  circuitId: string;
  selectedDriverId: string;
  cameraMode: AppSettings['cameraMode'];
  simSpeed?: SimSpeed;
  batterySaver: boolean;
  graphicsQuality?: GraphicsQuality;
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

class SilentPropBoundary extends Component<
  { children: ReactNode; fallback?: ReactNode },
  { hasError: boolean }
> {
  state = { hasError: false };
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  render() {
    return this.state.hasError ? (this.props.fallback ?? null) : this.props.children;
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
  /** Signed curvature (1/R in rad/m): >0 turns toward +right vector, <0 turns toward -left */
  signedCurvature: number;
  /** Safe max outward offset on -rx (left) and +rx (right) sides to prevent inner-corner self-intersection */
  maxLeftOffset: number;
  maxRightOffset: number;
}

function wrapAngleDelta(delta: number): number {
  let d = delta;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

function lerpAngle(a: number, b: number, t: number): number {
  return a + wrapAngleDelta(b - a) * t;
}

/**
 * Builds a razor-smooth 960-point Catmull-Rom curve from the FIA GPS circuit waypoints
 * with smoothed signed curvature and inner-corner radius clamps for ZERO ribbon folding or pixelation.
 */
function buildHighResTrackSamples(circuit: CircuitDefinition): HighResTrackSample[] {
  const rawPts = circuit.sampledPoints ?? [];
  if (rawPts.length < 4) return [];

  const ctrl: THREE.Vector3[] = [];
  const stride = Math.max(1, Math.floor(rawPts.length / 160));
  for (let i = 0; i < rawPts.length; i += stride) {
    const p = rawPts[i];
    ctrl.push(new THREE.Vector3(p.x * TRACK_SCALE, p.y * TRACK_SCALE, p.z * TRACK_SCALE));
  }

  const curve = new THREE.CatmullRomCurve3(ctrl, true, 'centripetal', 0.5);
  const spaced = curve.getSpacedPoints(HIGH_RES_TRACK_SAMPLES);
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
      signedCurvature: 0,
      maxLeftOffset: 14.0,
      maxRightOffset: 14.0,
    });
  }

  // Compute smoothed signed curvature (1/R) over a ±5 sample window to eliminate noise & inner-corner folding
  const avgSegLen = count > 1 ? out[count - 1].arcDist / (count - 1) : 1.5;
  const rawCurv = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const prev = out[(i - 2 + count) % count];
    const next = out[(i + 2) % count];
    // +rx points to (-tz, tx); turning toward +rx corresponds to negative heading delta
    const dHeading = wrapAngleDelta(next.heading - prev.heading);
    rawCurv[i] = -dHeading / (4 * avgSegLen);
  }

  const win = 5;
  for (let i = 0; i < count; i++) {
    let sum = 0;
    for (let k = -win; k <= win; k++) {
      sum += rawCurv[(i + k + count) % count];
    }
    const curv = sum / (win * 2 + 1);
    out[i].signedCurvature = curv;
    // Clamp inner side of tight hairpins to 72% of local radius of curvature so ribbons NEVER fold!
    if (curv > 0.002) {
      out[i].maxRightOffset = Math.max(5.0, Math.min(14.0, 0.72 / curv));
    } else if (curv < -0.002) {
      out[i].maxLeftOffset = Math.max(5.0, Math.min(14.0, 0.72 / Math.abs(curv)));
    }
  }

  return out;
}

/** Smoothly samples world pose & curvature from the EXACT same 960-sample Catmull-Rom curve as the road */
function sampleHighResPose(samples: HighResTrackSample[], progress: number) {
  const n = samples.length;
  if (n === 0) {
    return { x: 0, y: 0, z: 0, rx: 1, rz: 0, heading: 0, signedCurvature: 0 };
  }
  const norm = ((progress % 1) + 1) % 1;
  const exact = norm * n;
  const idx = Math.floor(exact) % n;
  const nextIdx = (idx + 1) % n;
  const t = exact - Math.floor(exact);
  const a = samples[idx];
  const b = samples[nextIdx];
  const heading = lerpAngle(a.heading, b.heading, t);
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    z: a.z + (b.z - a.z) * t,
    rx: -Math.cos(heading),
    rz: Math.sin(heading),
    heading,
    signedCurvature: a.signedCurvature + (b.signedCurvature - a.signedCurvature) * t,
  };
}

function clampLateralOffset(s: HighResTrackSample, offset: number): number {
  if (offset > 0) return Math.min(offset, s.maxRightOffset);
  if (offset < 0) return Math.max(offset, -s.maxLeftOffset);
  return 0;
}

/**
 * Builds a non-overlapping, zero-fold track surface strip with upward (+Y) winding & true arc-length UVs.
 * Automatically clamps inner-corner vertices by local radius of curvature so hairpins stay razor-clean.
 */
function buildTrackStripGeometry(
  samples: HighResTrackSample[],
  offsetA: number,
  offsetB: number,
  yA: number,
  yB: number,
  metersPerTileV: number,
  uTilesAcross = 1,
  onlyOnCorners = false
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

    const cA = clampLateralOffset(s, offsetA);
    const cB = clampLateralOffset(s, offsetB);
    // Keep thin 0.04m minimum separation on extreme tight clamps so normals never flip
    const effA = offsetA < offsetB ? Math.min(cA, cB - 0.04) : cA;
    const effB = offsetA < offsetB ? cB : Math.max(cB, cA + 0.04);

    positions.push(
      s.x + s.rx * effA,
      s.y + yA,
      s.z + s.rz * effA,
      s.x + s.rx * effB,
      s.y + yB,
      s.z + s.rz * effB
    );
    normals.push(0, 1, 0, 0, 1, 0);
    uvs.push(0, v, uTilesAcross, v);

    if (i < n) {
      const next = samples[(i + 1) % n];
      const include =
        !onlyOnCorners ||
        Math.abs(s.signedCurvature) > 0.0055 ||
        Math.abs(next.signedCurvature) > 0.0055;
      if (include) {
        const base = i * 2;
        indices.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
      }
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

/** Builds continuous curved FIA trackside Armco / concrete safety walls with zero hairpin folding */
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
    const effOff = clampLateralOffset(s, offset);
    const wx = s.x + s.rx * effOff;
    const wz = s.z + s.rz * effOff;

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

/** Soft dark radial AO contact shadow placed directly under each car floor */
let cachedCarShadowTex: THREE.CanvasTexture | null = null;
function getCarShadowTexture(): THREE.CanvasTexture {
  if (cachedCarShadowTex) return cachedCarShadowTex;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 512;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(128, 256, 28, 128, 256, 122);
  g.addColorStop(0, 'rgba(0, 0, 0, 0.82)');
  g.addColorStop(0.58, 'rgba(0, 0, 0, 0.42)');
  g.addColorStop(1, 'rgba(0, 0, 0, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 512);
  const tex = new THREE.CanvasTexture(c);
  cachedCarShadowTex = tex;
  return tex;
}

/** High-resolution 512x1024 weathered FIA concrete kerb texture (natural desaturated tones prevent moire) */
let cachedHighResKerbTex: THREE.CanvasTexture | null = null;
function getHighResKerbTexture(anisotropy: number): THREE.CanvasTexture {
  if (cachedHighResKerbTex) return cachedHighResKerbTex;
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 1024;
  const ctx = c.getContext('2d')!;

  // Authentic sun-weathered FIA crimson & warm concrete off-white
  ctx.fillStyle = '#a32828';
  ctx.fillRect(0, 0, 512, 512);
  ctx.fillStyle = '#d3dae2';
  ctx.fillRect(0, 512, 512, 512);

  // Concrete expansion joints
  ctx.fillStyle = 'rgba(15, 23, 42, 0.28)';
  ctx.fillRect(0, 0, 512, 10);
  ctx.fillRect(0, 506, 512, 10);

  // Soft molded 3D bevel + concrete dust gradient
  const bevel = ctx.createLinearGradient(0, 0, 512, 0);
  bevel.addColorStop(0, 'rgba(15, 20, 28, 0.34)');
  bevel.addColorStop(0.16, 'rgba(255, 255, 255, 0.1)');
  bevel.addColorStop(0.84, 'rgba(0, 0, 0, 0.05)');
  bevel.addColorStop(1, 'rgba(15, 20, 28, 0.38)');
  ctx.fillStyle = bevel;
  ctx.fillRect(0, 0, 512, 1024);

  // Realistic tire rubber scrub streaks over painted apex kerbs
  ctx.fillStyle = 'rgba(15, 18, 24, 0.18)';
  for (let i = 0; i < 22; i++) {
    ctx.fillRect(45 + ((i * 73) % 410), (i * 157) % 900, 24, 130);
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

/** Smooth rubberized racing groove overlay */
let cachedGrooveTex: THREE.CanvasTexture | null = null;
function getRacingGrooveTexture(anisotropy: number): THREE.CanvasTexture {
  if (cachedGrooveTex) return cachedGrooveTex;
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext('2d')!;
  const g = ctx.createLinearGradient(0, 0, 512, 0);
  g.addColorStop(0.0, 'rgba(10, 12, 16, 0.0)');
  g.addColorStop(0.24, 'rgba(10, 12, 16, 0.22)');
  g.addColorStop(0.34, 'rgba(8, 10, 14, 0.36)');
  g.addColorStop(0.5, 'rgba(12, 14, 18, 0.12)');
  g.addColorStop(0.66, 'rgba(8, 10, 14, 0.36)');
  g.addColorStop(0.76, 'rgba(10, 12, 16, 0.22)');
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

/** High-resolution 512x128 FIA checkered start/finish strip */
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
      ctx.fillStyle = (r + col) % 2 === 0 ? '#e5eaf0' : '#141a24';
      ctx.fillRect(col * cw, r * ch, cw, ch);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.anisotropy = anisotropy;
  tex.colorSpace = THREE.SRGBColorSpace;
  cachedCheckeredTex = tex;
  return tex;
}

/** Realistic weathered FIA Armco galvanized steel & concrete trackside barrier with tasteful sponsor boards */
let cachedBarrierWallTex: THREE.CanvasTexture | null = null;
function getBarrierWallTexture(anisotropy: number): THREE.CanvasTexture {
  if (cachedBarrierWallTex) return cachedBarrierWallTex;
  const c = document.createElement('canvas');
  c.width = 2048;
  c.height = 256;
  const ctx = c.getContext('2d')!;

  // Weathered galvanized steel / concrete base
  const grad = ctx.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, '#788492');
  grad.addColorStop(0.28, '#55606e');
  grad.addColorStop(0.5, '#828e9b');
  grad.addColorStop(0.75, '#47515e');
  grad.addColorStop(1, '#363f4b');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 2048, 256);

  // Subtle vertical Armco support posts
  ctx.fillStyle = 'rgba(15, 23, 42, 0.35)';
  for (let x = 0; x < 2048; x += 128) {
    ctx.fillRect(x, 0, 6, 256);
  }

  // Tasteful spaced FIA sponsor boards (50% clean Armco steel, 50% crisp dark sponsor boards)
  const boards = [
    { x: 140, w: 460, bg: '#111827', accent: '#f5c518', fg: '#f8fafc', text: 'PIRELLI' },
    { x: 1120, w: 480, bg: '#0f172a', accent: '#dc2626', fg: '#f1f5f9', text: 'APEX 26 · F1' },
  ];

  for (const b of boards) {
    ctx.fillStyle = b.bg;
    ctx.fillRect(b.x, 34, b.w, 188);
    ctx.fillStyle = b.accent;
    ctx.fillRect(b.x, 34, b.w, 12);
    ctx.fillStyle = b.fg;
    ctx.font = 'italic 900 72px "Barlow Condensed", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(b.text, b.x + b.w / 2, 134);
  }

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

/** Lightweight procedural sky fallback (used in Eco mode or before HDRI finishes loading) */
function AtmosphericSkyFallback({ simClient }: { simClient: SimWorkerClient }) {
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
    const w = simClient.latestState ? simClient.latestState.trackWetness / 100 : 0;
    targetTop.set(w > 0.5 ? '#1c2635' : w > 0.16 ? '#2d4057' : '#194980');
    targetHorizon.set(w > 0.5 ? '#425164' : w > 0.16 ? '#677c94' : '#a3c8e2');
    const step = Math.min(1, delta * 1.2);
    matRef.current.uniforms.uTopColor.value.lerp(targetTop, step);
    matRef.current.uniforms.uHorizonColor.value.lerp(targetHorizon, step);
  });

  return (
    <>
      <mesh scale={[1350, 1350, 1350]}>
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
                ? mix(uHorizonColor, uTopColor, pow(clamp(h, 0.0, 1.0), 0.52))
                : mix(uHorizonColor, uGroundColor, clamp(-h * 3.0, 0.0, 1.0));
              gl_FragColor = vec4(col, 1.0);
            }
          `}
        />
      </mesh>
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
    </>
  );
}

/**
 * Photorealistic Grand Prix Circuit Surface:
 * - Zero-fold curvature-clamped strips on a 960-sample smooth spline (zero corner pixelation!)
 * - Calibrated Poly Haven 2K Asphalt PBR (smooth normalScale 0.24 prevents motion shimmer)
 * - Corner-only weathered FIA kerbs + weathered dark tarmac runoff + Armco walls + receiveShadow.
 */
function CircuitEnvironment({
  circuit,
  samples,
  simClient,
}: {
  circuit: CircuitDefinition;
  samples: HighResTrackSample[];
  simClient: SimWorkerClient;
}) {
  const { gl } = useThree();
  const maxAniso = useMemo(() => Math.min(16, gl.capabilities.getMaxAnisotropy()), [gl]);

  // Non-overlapping, curvature-clamped track cross-section strips (ZERO folding on hairpins!)
  const geometries = useMemo(() => {
    if (samples.length < 4) return null;
    return {
      asphalt: buildTrackStripGeometry(samples, -4.75, 4.75, 0.08, 0.08, 9.0, 2),
      groove: buildTrackStripGeometry(samples, -2.3, 2.3, 0.086, 0.086, 12.0, 1),
      whiteLineL: buildTrackStripGeometry(samples, -4.72, -4.48, 0.094, 0.094, 10.0, 1),
      whiteLineR: buildTrackStripGeometry(samples, 4.48, 4.72, 0.094, 0.094, 10.0, 1),
      // Calm dark concrete shoulder along full perimeter + painted red/white FIA kerbs ONLY on corners!
      shoulderL: buildTrackStripGeometry(samples, -5.85, -4.75, 0.042, 0.072, 8.0, 1),
      shoulderR: buildTrackStripGeometry(samples, 4.75, 5.85, 0.072, 0.042, 8.0, 1),
      kerbL: buildTrackStripGeometry(samples, -5.82, -4.76, 0.055, 0.118, 2.8, 1, true),
      kerbR: buildTrackStripGeometry(samples, 4.76, 5.82, 0.118, 0.055, 2.8, 1, true),
      // Realistic weathered motorsport tarmac runoff aprons outside shoulders
      runoffL: buildTrackStripGeometry(samples, -8.2, -5.85, 0.036, 0.042, 10.0, 1),
      runoffR: buildTrackStripGeometry(samples, 5.85, 8.2, 0.042, 0.036, 10.0, 1),
      gravelL: buildTrackStripGeometry(samples, -13.2, -8.2, 0.018, 0.036, 11.0, 1.1),
      gravelR: buildTrackStripGeometry(samples, 8.2, 13.2, 0.036, 0.018, 11.0, 1.1),
      wallL: buildTrackWallGeometry(samples, -13.25, 0.0, 1.18, 36.0),
      wallR: buildTrackWallGeometry(samples, 13.25, 0.0, 1.18, 36.0),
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
    grassDiff.repeat.set(68, 68);
    grassNor.repeat.set(68, 68);
  }, [asphaltDiff, asphaltNor, asphaltRough, grassDiff, grassNor, gravelDiff, gravelNor, maxAniso]);

  const kerbTex = useMemo(() => getHighResKerbTexture(maxAniso), [maxAniso]);
  const runoffTex = useMemo(() => getPaintedRunoffTexture(circuit.id, maxAniso), [circuit.id, maxAniso]);
  const grooveTex = useMemo(() => getRacingGrooveTexture(maxAniso), [maxAniso]);
  const checkeredTex = useMemo(() => getCheckeredLineTexture(maxAniso), [maxAniso]);
  const barrierWallTex = useMemo(() => getBarrierWallTexture(maxAniso), [maxAniso]);
  const bridgeTex = useMemo(() => getSponsorBridgeTexture(maxAniso), [maxAniso]);

  const asphaltMatRef = useRef<THREE.MeshStandardMaterial | null>(null);
  const rainInstRef = useRef<THREE.InstancedMesh | null>(null);
  const rainCount = 320;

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
      asphaltMatRef.current.roughness = 0.82 - wetness * 0.64;
      asphaltMatRef.current.metalness = 0.05 + wetness * 0.42;
      asphaltMatRef.current.envMapIntensity = 0.9 + wetness * 0.85;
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

  const bridgePoses = useMemo(() => {
    return [0, 0.34, 0.68].map((prog) => {
      const pose = sampleHighResPose(samples, prog);
      return {
        x: pose.x,
        y: pose.y,
        z: pose.z,
        heading: pose.heading,
        isStart: prog === 0,
      };
    });
  }, [samples]);

  const gridSlots = useMemo(() => {
    return Array.from({ length: 20 }, (_, idx) => {
      const prog = (((1 - 0.004 - idx * 0.0052) % 1) + 1) % 1;
      const pose = sampleHighResPose(samples, prog);
      const lane = idx % 2 === 0 ? -1.7 : 1.7;
      return {
        x: pose.x + pose.rx * lane,
        y: pose.y + 0.091,
        z: pose.z + pose.rz * lane,
        heading: pose.heading,
      };
    });
  }, [samples]);

  // Calibrated normal scales eliminate crawling specular shimmer when camera moves
  const asphaltNormalScale = useMemo(() => new THREE.Vector2(0.24, 0.24), []);
  const grassNormalScale = useMemo(() => new THREE.Vector2(0.28, 0.28), []);
  const gravelNormalScale = useMemo(() => new THREE.Vector2(0.32, 0.32), []);

  if (!geometries) return null;

  return (
    <group>
      {/* Real Poly Haven CC0 Photographic Turf / Grass Terrain */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.25, 0]} receiveShadow>
        <planeGeometry args={[1900, 1900]} />
        <meshStandardMaterial
          map={grassDiff}
          normalMap={grassNor}
          normalScale={grassNormalScale}
          roughness={0.94}
          metalness={0.01}
        />
      </mesh>

      {/* Non-Overlapping Poly Haven CC0 Photographic Gravel Traps */}
      <mesh geometry={geometries.gravelL} receiveShadow>
        <meshStandardMaterial
          map={gravelDiff}
          normalMap={gravelNor}
          normalScale={gravelNormalScale}
          roughness={0.95}
          metalness={0.0}
        />
      </mesh>
      <mesh geometry={geometries.gravelR} receiveShadow>
        <meshStandardMaterial
          map={gravelDiff}
          normalMap={gravelNor}
          normalScale={gravelNormalScale}
          roughness={0.95}
          metalness={0.0}
        />
      </mesh>

      {/* Modern FIA Painted High-Grip Asphalt Runoff Strips (circuit-themed colors) */}
      <mesh geometry={geometries.runoffL} receiveShadow>
        <meshStandardMaterial map={runoffTex} roughness={0.82} metalness={0.04} />
      </mesh>
      <mesh geometry={geometries.runoffR} receiveShadow>
        <meshStandardMaterial map={runoffTex} roughness={0.82} metalness={0.04} />
      </mesh>

      {/* Calm Concrete Track Shoulders along straights + Weathered Red/White FIA Kerbs on Corners */}
      <mesh geometry={geometries.shoulderL} receiveShadow>
        <meshStandardMaterial color="#3c434f" roughness={0.86} metalness={0.04} />
      </mesh>
      <mesh geometry={geometries.shoulderR} receiveShadow>
        <meshStandardMaterial color="#3c434f" roughness={0.86} metalness={0.04} />
      </mesh>
      <mesh geometry={geometries.kerbL} receiveShadow>
        <meshStandardMaterial map={kerbTex} roughness={0.76} metalness={0.03} />
      </mesh>
      <mesh geometry={geometries.kerbR} receiveShadow>
        <meshStandardMaterial map={kerbTex} roughness={0.76} metalness={0.03} />
      </mesh>

      {/* 2K Poly Haven CC0 Photographic Asphalt PBR Surface (calibrated anti-shimmer normalScale) */}
      <mesh geometry={geometries.asphalt} receiveShadow>
        <meshStandardMaterial
          ref={asphaltMatRef}
          map={asphaltDiff}
          normalMap={asphaltNor}
          normalScale={asphaltNormalScale}
          roughnessMap={asphaltRough}
          roughness={0.82}
          metalness={0.05}
          envMapIntensity={0.9}
        />
      </mesh>

      {/* Rubberized Dark Racing Groove */}
      <mesh geometry={geometries.groove}>
        <meshBasicMaterial map={grooveTex} transparent depthWrite={false} opacity={0.72} />
      </mesh>

      {/* Crisp Painted FIA White Track-Limit Boundary Lines */}
      <mesh geometry={geometries.whiteLineL} receiveShadow>
        <meshStandardMaterial color="#f1f5f9" roughness={0.6} metalness={0.04} />
      </mesh>
      <mesh geometry={geometries.whiteLineR} receiveShadow>
        <meshStandardMaterial color="#f1f5f9" roughness={0.6} metalness={0.04} />
      </mesh>

      {/* Continuous Curved FIA TechPro / Sponsor Trackside Safety Walls */}
      <mesh geometry={geometries.wallL} castShadow receiveShadow>
        <meshStandardMaterial
          map={barrierWallTex}
          roughness={0.48}
          metalness={0.2}
          side={THREE.DoubleSide}
        />
      </mesh>
      <mesh geometry={geometries.wallR} castShadow receiveShadow>
        <meshStandardMaterial
          map={barrierWallTex}
          roughness={0.48}
          metalness={0.2}
          side={THREE.DoubleSide}
        />
      </mesh>

      {/* 20 Crisp Painted FIA Starting Grid Boxes */}
      {gridSlots.map((gs, idx) => (
        <group key={idx} position={[gs.x, gs.y, gs.z]} rotation={[0, gs.heading, 0]}>
          <mesh position={[0, 0, 1.35]} rotation={[-Math.PI / 2, 0, 0]}>
            <planeGeometry args={[1.65, 0.14]} />
            <meshBasicMaterial color="#f8fafc" transparent opacity={0.82} />
          </mesh>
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

      {/* Overhead Sponsor Bridges & FIA Start Light Gantry (casts real shadow across track!) */}
      {bridgePoses.map((bp, idx) => (
        <group key={idx} position={[bp.x, bp.y, bp.z]} rotation={[0, bp.heading, 0]}>
          <mesh position={[-6.5, 3.2, 0]} castShadow receiveShadow>
            <boxGeometry args={[0.55, 6.4, 0.55]} />
            <meshStandardMaterial color="#cbd5e1" metalness={0.65} roughness={0.28} />
          </mesh>
          <mesh position={[6.5, 3.2, 0]} castShadow receiveShadow>
            <boxGeometry args={[0.55, 6.4, 0.55]} />
            <meshStandardMaterial color="#cbd5e1" metalness={0.65} roughness={0.28} />
          </mesh>
          <mesh position={[0, 5.75, 0]} castShadow receiveShadow>
            <boxGeometry args={[13.8, 1.55, 0.85]} />
            <meshStandardMaterial map={bridgeTex} roughness={0.38} metalness={0.2} />
          </mesh>
          {bp.isStart && (
            <>
              {[-2.4, -1.2, 0, 1.2, 2.4].map((lx, lIdx) => (
                <mesh key={lIdx} position={[lx, 4.72, 0.45]}>
                  <boxGeometry args={[0.42, 0.36, 0.24]} />
                  <meshStandardMaterial
                    color="#111827"
                    emissive="#ef4444"
                    emissiveIntensity={1.4}
                    toneMapped={false}
                  />
                </mesh>
              ))}
              <mesh position={[0, 0.092, 0]} rotation={[-Math.PI / 2, 0, 0]}>
                <planeGeometry args={[9.4, 1.35]} />
                <meshBasicMaterial map={checkeredTex} />
              </mesh>
            </>
          )}
        </group>
      ))}

      {/* Instanced Dynamic Rain Particles */}
      <instancedMesh
        frustumCulled={false}
        ref={rainInstRef}
        args={[undefined, undefined, rainCount]}
        visible={false}
      >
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
 * ALL 20 CARS ON TRACK using the real artist-sculpted RB22 2026 GLB (`f1-2026-rb22-lod.glb`)
 * via GPU InstancedMesh + Hero 280.9K-tri RB22CarModel for the focused driver,
 * complete with glossy Driver Helmets + Dark Mirrored Visors, real shadow casting,
 * 60 FPS sub-tick interpolation, and physical cornering roll + braking pitch dynamics!
 */
function RacingCarsRB22Instanced({
  simClient,
  circuit,
  samples,
  selectedDriverId,
  simSpeed,
  batterySaver,
  shadowsEnabled,
}: {
  simClient: SimWorkerClient;
  circuit: CircuitDefinition;
  samples: HighResTrackSample[];
  selectedDriverId: string;
  simSpeed: SimSpeed;
  batterySaver: boolean;
  shadowsEnabled: boolean;
}) {
  const { gl } = useThree();
  const maxAniso = useMemo(() => Math.min(16, gl.capabilities.getMaxAnisotropy()), [gl]);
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
  const heroGroupRef = useRef<THREE.Group | null>(null);
  const highlightRef = useRef<THREE.Mesh | null>(null);
  const pitGhostRef = useRef<THREE.Mesh | null>(null);

  const selectedRef = useRef(selectedDriverId);
  selectedRef.current = selectedDriverId;
  const speedRef = useRef<SimSpeed>(simSpeed);
  speedRef.current = simSpeed;

  const heroTeam = useMemo(() => {
    const driver = getDriverById(selectedDriverId);
    return getTeamById(driver.teamId);
  }, [selectedDriverId]);

  const initialHeroCar = simClient.latestState?.cars.find((c) => c.driverId === selectedDriverId);
  const heroCompound = initialHeroCar?.compound ?? 'MEDIUM';
  const heroWet = (simClient.latestState?.trackWetness ?? 0) > 20;

  // Per-driver smooth 60 FPS state maps (mutated in useFrame, zero setState)
  const smoothProgMapRef = useRef(new Map<string, number>());
  const laneMapRef = useRef(new Map<string, number>());
  const prevSpeedMapRef = useRef(new Map<string, number>());
  const rollMapRef = useRef(new Map<string, number>());
  const pitchMapRef = useRef(new Map<string, number>());

  const carMat = useMemo(() => new THREE.Matrix4(), []);
  const finalMat = useMemo(() => new THREE.Matrix4(), []);
  const zeroMat = useMemo(() => new THREE.Matrix4().makeScale(0, 0, 0), []);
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
  const quat = useMemo(() => new THREE.Quaternion(), []);
  const euler = useMemo(() => new THREE.Euler(0, 0, 0, 'YXZ'), []);
  const subPos = useMemo(() => new THREE.Vector3(), []);
  const subQuat = useMemo(() => new THREE.Quaternion(), []);
  const subEuler = useMemo(() => new THREE.Euler(), []);
  const colorTmp = useMemo(() => new THREE.Color(), []);

  useFrame(({ clock }, delta) => {
    const state = simClient.latestState;
    if (!state || !shadowsRef.current || samples.length === 0) return;

    const cars = state.cars;
    const clampedDt = Math.min(0.05, delta);
    const activeSpeed = speedRef.current;

    for (let i = 0; i < cars.length; i++) {
      const car = cars[i];

      // True 60 FPS velocity-extrapolated circular progress between 20 Hz Web Worker snapshots
      // Ensures exact, responsive 1x / 2x / 4x / 16x speed scaling with zero lag!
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

      // Sample pose on the EXACT same 960-sample smooth Catmull-Rom curve as the asphalt
      const pose = sampleHighResPose(samples, smoothProg);
      const aheadPose = sampleHighResPose(samples, (smoothProg + 0.006) % 1);
      const exitPose = sampleHighResPose(samples, (smoothProg - 0.005 + 1) % 1);

      // Realistic F1 lateral G-force roll (lean outward in corners) & braking nose-dive pitch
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

      // Authentic F1 Apex-Clipping Racing Line:
      // Swing outside on entry -> hug the inside apex kerb -> drift cleanly wide on exit!
      let targetLane = 0;
      if (car.inPitLane) {
        targetLane = 6.2;
      } else if (car.totalProgress < 0.03) {
        targetLane = car.gridPosition % 2 === 1 ? -1.7 : 1.7;
      } else {
        // Positive signedCurvature curves toward +pose.rx -> inside apex is +lane
        const apexBlend = pose.signedCurvature * 0.65 + aheadPose.signedCurvature * 0.35;
        const exitWide = -exitPose.signedCurvature * 0.25;
        const racingLine = Math.max(-2.65, Math.min(2.65, (apexBlend + exitWide) * 78));
        if (car.interval > 0 && car.interval < 0.68) {
          // Pull to the alternate overtaking line cleanly inside the asphalt
          const passOffset = car.position % 2 === 0 ? 1.75 : -1.75;
          targetLane = Math.max(-3.1, Math.min(3.1, racingLine * 0.45 + passOffset));
        } else {
          targetLane = racingLine;
        }
      }

      const prevLane = laneMapRef.current.get(car.driverId) ?? targetLane;
      const laneRate = Math.min(1, clampedDt * (4.5 * Math.max(1, Math.min(3, activeSpeed * 0.8))));
      const smoothLane = prevLane + (targetLane - prevLane) * laneRate;
      laneMapRef.current.set(car.driverId, smoothLane);

      const cx = pose.x + pose.rx * smoothLane;
      const cy = pose.y + 0.082 + 0.032 * CAR_SCALE;
      const cz = pose.z + pose.rz * smoothLane;

      posVec.set(cx, cy, cz);
      euler.set(smoothPitch, pose.heading, smoothRoll, 'YXZ');
      quat.setFromEuler(euler);
      carMat.compose(posVec, quat, scaleVec);

      // 1. Grounded Dark AO Contact Shadow directly under floor
      subPos.set(cx, pose.y + 0.098, cz);
      subEuler.set(-Math.PI / 2, pose.heading, 0, 'YXZ');
      subQuat.setFromEuler(subEuler);
      finalMat.compose(subPos, subQuat, shadowScaleVec);
      shadowsRef.current.setMatrixAt(i, finalMat);
      subEuler.order = 'XYZ';

      if (car.driverId === selectedRef.current && highlightRef.current) {
        const pulse = 1 + Math.sin(clock.elapsedTime * 5) * 0.05;
        highlightRef.current.position.set(cx, pose.y + 0.105, cz);
        highlightRef.current.scale.set(pulse, pulse, 1);
      }

      const useHeroModel =
        !batterySaver && car.driverId === selectedRef.current && heroGroupRef.current !== null;

      if (useHeroModel && heroGroupRef.current) {
        heroGroupRef.current.position.set(cx, pose.y + 0.082, cz);
        heroGroupRef.current.rotation.set(smoothPitch, pose.heading, smoothRoll, 'YXZ');
      }

      // 2. Instanced Driver Helmet + Mirrored Visor for the 19 LOD cars
      if (helmetsRef.current && visorsRef.current) {
        if (useHeroModel) {
          helmetsRef.current.setMatrixAt(i, zeroMat);
          visorsRef.current.setMatrixAt(i, zeroMat);
        } else {
          finalMat.multiplyMatrices(carMat, helmetLocalMat);
          helmetsRef.current.setMatrixAt(i, finalMat);
          colorTmp.set(car.teamAccent);
          helmetsRef.current.setColorAt(i, colorTmp);

          finalMat.multiplyMatrices(carMat, visorLocalMat);
          visorsRef.current.setMatrixAt(i, finalMat);
        }
      }

      const blink = state.trackWetness > 20 && Math.sin(clock.elapsedTime * 11 + i) > 0;

      // 3. All 19 real artist-sculpted RB22 LOD InstancedMeshes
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
        castShadow={shadowsEnabled}
        frustumCulled={false}
        ref={helmetsRef}
        args={[undefined, undefined, 20]}
      >
        <sphereGeometry args={[0.155, 16, 12]} />
        <meshStandardMaterial roughness={0.14} metalness={0.4} envMapIntensity={1.55} />
      </instancedMesh>
      <instancedMesh frustumCulled={false} ref={visorsRef} args={[undefined, undefined, 20]}>
        <sphereGeometry args={[0.145, 14, 10, 0, Math.PI * 2, Math.PI * 0.25, Math.PI * 0.45]} />
        <meshStandardMaterial color="#0b1220" roughness={0.06} metalness={0.92} envMapIntensity={1.9} />
      </instancedMesh>

      {/* ALL 20 Real Artist-Sculpted RB22 2026 Cars via GPU InstancedMeshes */}
      {lodEntries.map((entry, idx) => (
        <instancedMesh
          key={entry.key}
          castShadow={shadowsEnabled}
          receiveShadow={shadowsEnabled}
          frustumCulled={false}
          ref={(el) => {
            instRefs.current[idx] = el;
          }}
          args={[entry.geometry, entry.material, 20]}
        />
      ))}

      {/* Full 280.9K-tri Hero RB22 Car with Driver Helmet & Real Shadows for focused driver */}
      {!batterySaver && (
        <Suspense fallback={null}>
          <group ref={heroGroupRef}>
            <RB22CarModel
              team={heroTeam}
              compound={heroCompound}
              wetMode={heroWet}
              scale={CAR_SCALE}
              showDriver
              castShadow={shadowsEnabled}
            />
          </group>
        </Suspense>
      )}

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

/**
 * Broadcast Camera, Photographic 360-degree HDRI Sky & Dynamic Tracking Sun Shadow Camera Rig.
 * Keeps a tight ±56m shadow frustum centered on the focused car for crisp 5cm real sun shadows!
 */
function BroadcastCameraAndAtmosphere({
  simClient,
  circuit,
  samples,
  selectedDriverId,
  cameraMode,
  simSpeed,
  graphicsQuality,
}: {
  simClient: SimWorkerClient;
  circuit: CircuitDefinition;
  samples: HighResTrackSample[];
  selectedDriverId: string;
  cameraMode: AppSettings['cameraMode'];
  simSpeed: SimSpeed;
  graphicsQuality: GraphicsQuality;
}) {
  const { camera, scene, invalidate } = useThree();
  const dirLightRef = useRef<THREE.DirectionalLight | null>(null);
  const sunTargetRef = useRef<THREE.Object3D | null>(null);
  const scLightRef = useRef<THREE.PointLight | null>(null);

  const selectedRef = useRef(selectedDriverId);
  selectedRef.current = selectedDriverId;
  const modeRef = useRef(cameraMode);
  modeRef.current = cameraMode;
  const speedRef = useRef<SimSpeed>(simSpeed);
  speedRef.current = simSpeed;

  const targetPos = useMemo(() => new THREE.Vector3(), []);
  const lookAtPos = useMemo(() => new THREE.Vector3(), []);
  const smoothLookAt = useMemo(() => new THREE.Vector3(0, 0, 0), []);
  const smoothCamProgRef = useRef<number | null>(null);
  const wasInPitRef = useRef(false);
  const theatre = useMemo(() => getTheatreController(), []);

  const shadowsEnabled = graphicsQuality !== 'SAVER';
  const shadowMapSize = graphicsQuality === 'ULTRA' ? 2048 : 1024;
  const useHdriSky = graphicsQuality !== 'SAVER';

  useEffect(() => {
    if (dirLightRef.current && sunTargetRef.current) {
      dirLightRef.current.target = sunTargetRef.current;
    }
  }, []);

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
    if (!state || samples.length === 0) return;

    const selected =
      state.cars.find((c) => c.driverId === selectedRef.current) ?? state.cars[0];

    const clampedDt = Math.min(0.05, delta);
    const activeSpeed = speedRef.current;
    let camProg = smoothCamProgRef.current;
    if (camProg === null || state.status !== 'RACING' || activeSpeed === 0) {
      camProg = selected.lapProgress;
    } else {
      const estSpeedMps = Math.max(25, selected.speedKmh) / 3.6;
      const estDelta = (estSpeedMps / (circuit.lengthKm * 1000)) * clampedDt * activeSpeed;
      const predicted = (((camProg + estDelta) % 1) + 1) % 1;
      let diff = selected.lapProgress - predicted;
      if (diff < -0.5) diff += 1;
      if (diff > 0.5) diff -= 1;
      if (Math.abs(diff) > 0.14) {
        camProg = selected.lapProgress;
      } else {
        const pullRate = Math.min(1, clampedDt * (10 + activeSpeed * 2.4));
        camProg = (((predicted + diff * pullRate) % 1) + 1) % 1;
      }
    }
    smoothCamProgRef.current = camProg;

    const pose = sampleHighResPose(samples, camProg);
    const sx = pose.x;
    const sy = pose.y;
    const sz = pose.z;

    // Track focused car with tight ±56m sun shadow frustum so shadows stay razor-sharp everywhere
    if (dirLightRef.current && sunTargetRef.current) {
      sunTargetRef.current.position.set(sx, sy, sz);
      sunTargetRef.current.updateMatrixWorld();
      dirLightRef.current.position.set(sx + 58, sy + 86, sz + 44);
    }

    if (selected.inPitLane && !wasInPitRef.current) {
      theatre.playPitStopSequence();
    }
    wasInPitRef.current = selected.inPitLane;

    const rigVal = theatre.broadcastRig.value;
    const pitVal = theatre.pitCam.value;
    const mode = modeRef.current;
    const zoom = pitVal.zoomFactor;

    if (mode === 'OVERVIEW') {
      targetPos.set(Math.sin(rigVal.sweepAngle) * 70, 265 + rigVal.heightBoost, 220 * zoom);
      lookAtPos.set(0, 0, 0);
    } else if (mode === 'CHASE') {
      const dist = 6.6 * zoom;
      targetPos.set(
        sx - Math.sin(pose.heading) * dist,
        sy + 2.38 * zoom + rigVal.heightBoost * 0.1,
        sz - Math.cos(pose.heading) * dist
      );
      lookAtPos.set(
        sx + Math.sin(pose.heading) * 7.2,
        sy + 0.65,
        sz + Math.cos(pose.heading) * 7.2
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
      const angle = clock.elapsedTime * 0.055 + rigVal.sweepAngle * 0.6;
      const dist = 15.2 * zoom;
      targetPos.set(
        sx + Math.sin(angle) * dist,
        sy + 8.4 * zoom + rigVal.heightBoost * 0.5,
        sz + Math.cos(angle) * dist
      );
      lookAtPos.set(
        sx + Math.sin(pose.heading) * 2.5,
        sy + 0.5,
        sz + Math.cos(pose.heading) * 2.5
      );
    }

    // Scale camera stiffness cleanly with simSpeed so 2x / 4x / 16x stay locked tight on the car!
    const speedBoost = Math.max(1, Math.min(4.2, activeSpeed * 0.9));
    const baseRate = mode === 'ONBOARD' ? 20 : mode === 'CHASE' ? 11 : 7.5;
    const lerpRate = Math.min(1, clampedDt * baseRate * speedBoost);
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
      dirLightRef.current.intensity = 2.65 - wetness * 1.45;
    }
    if ('backgroundIntensity' in scene) {
      scene.backgroundIntensity = 1.0 - wetness * 0.52;
      scene.environmentIntensity = 1.05 - wetness * 0.35;
    }
    if (scene.fog instanceof THREE.FogExp2) {
      const fogHex = wetness > 0.5 ? '#425164' : wetness > 0.16 ? '#677c94' : '#a8c6dc';
      scene.fog.color.lerp(new THREE.Color(fogHex), Math.min(1, clampedDt * 1.2));
      const targetDensity = 0.00048 + wetness * 0.0022;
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
      {useHdriSky ? (
        <SilentPropBoundary fallback={<AtmosphericSkyFallback simClient={simClient} />}>
          <Suspense fallback={<AtmosphericSkyFallback simClient={simClient} />}>
            <Environment
              files="/hdri/gp_daylight_1k.hdr"
              background
              backgroundBlurriness={0.012}
              environmentIntensity={1.05}
            />
          </Suspense>
        </SilentPropBoundary>
      ) : (
        <AtmosphericSkyFallback simClient={simClient} />
      )}

      <fogExp2 attach="fog" args={['#a8c6dc', 0.00048]} />
      <object3D ref={sunTargetRef} />

      <ambientLight intensity={0.34} color="#dbeafe" />
      <directionalLight
        ref={dirLightRef}
        position={[58, 86, 44]}
        intensity={2.65}
        color="#fff6e5"
        castShadow={shadowsEnabled}
        shadow-mapSize={[shadowMapSize, shadowMapSize]}
        shadow-camera-left={-56}
        shadow-camera-right={56}
        shadow-camera-top={56}
        shadow-camera-bottom={-56}
        shadow-camera-near={10}
        shadow-camera-far={260}
        shadow-bias={-0.0004}
        shadow-normalBias={0.04}
      />
      <hemisphereLight args={['#bae6fd', '#2b472f', 0.52]} />
      <pointLight ref={scLightRef} color="#f59e0b" intensity={0} distance={75} />
    </>
  );
}

/**
 * Hardware-accelerated SMAA HIGH anti-pixelation + subtle broadcast Bloom & Vignette.
 * Auto-skips on software WebGL (SwiftShader/llvmpipe) so headless/low-end environments stay responsive.
 */
function BroadcastPostProcessing({ enabled }: { enabled: boolean }) {
  const { gl } = useThree();
  const isSoftwareGpu = useMemo(() => {
    try {
      const ctx = gl.getContext();
      const dbg = ctx.getExtension('WEBGL_debug_renderer_info');
      const renderer = dbg ? String(ctx.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : '';
      return /SwiftShader|llvmpipe|Software/i.test(renderer);
    } catch {
      return false;
    }
  }, [gl]);

  if (!enabled || isSoftwareGpu) return null;

  return (
    <EffectComposer multisampling={0}>
      <SMAA preset={SMAAPreset.HIGH} />
      <Bloom mipmapBlur luminanceThreshold={1.18} intensity={0.26} />
      <Vignette darkness={0.26} offset={0.28} />
    </EffectComposer>
  );
}

export function TrackScene3D({
  simClient,
  circuitId,
  selectedDriverId,
  cameraMode,
  simSpeed = 1,
  batterySaver,
  graphicsQuality,
  paused = false,
  onFallback2D,
}: TrackScene3DProps) {
  const circuit = useMemo(() => getCircuitById(circuitId), [circuitId]);
  const samples = useMemo(() => buildHighResTrackSamples(circuit), [circuit]);
  const quality: GraphicsQuality = graphicsQuality ?? (batterySaver ? 'SAVER' : 'ULTRA');
  const shadowsEnabled = quality !== 'SAVER';

  return (
    <div className="viewport-canvas-wrap">
      <WebGLErrorBoundary onFallback={onFallback2D}>
        <Canvas
          shadows={shadowsEnabled ? 'percentage' : false}
          frameloop={paused ? 'demand' : 'always'}
          dpr={quality === 'SAVER' ? [1, 1.35] : [1, 2]}
          camera={{ position: [0, 32, 48], fov: 45, near: 0.5, far: 2400 }}
          gl={{
            antialias: quality !== 'SAVER',
            powerPreference: quality === 'SAVER' ? 'low-power' : 'high-performance',
            toneMapping: THREE.ACESFilmicToneMapping,
            toneMappingExposure: 1.04,
          }}
        >
          <BroadcastCameraAndAtmosphere
            simClient={simClient}
            circuit={circuit}
            samples={samples}
            selectedDriverId={selectedDriverId}
            cameraMode={cameraMode}
            simSpeed={simSpeed}
            graphicsQuality={quality}
          />
          <Suspense fallback={null}>
            <CircuitEnvironment circuit={circuit} samples={samples} simClient={simClient} />
          </Suspense>
          <CircuitHorizon3D circuit={circuit} trackScale={TRACK_SCALE} />
          <SilentPropBoundary>
            <Suspense fallback={null}>
              <CircuitModularArchitectureGLB
                circuit={circuit}
                trackScale={TRACK_SCALE}
                batterySaver={quality === 'SAVER'}
              />
            </Suspense>
          </SilentPropBoundary>
          <Suspense fallback={null}>
            <RacingCarsRB22Instanced
              simClient={simClient}
              circuit={circuit}
              samples={samples}
              selectedDriverId={selectedDriverId}
              simSpeed={simSpeed}
              batterySaver={quality === 'SAVER'}
              shadowsEnabled={shadowsEnabled}
            />
          </Suspense>
          <BroadcastPostProcessing enabled={quality === 'ULTRA'} />
        </Canvas>
      </WebGLErrorBoundary>
    </div>
  );
}
