import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { getInterpolatedTrackPose } from '../engine/circuits';
import type { CircuitDefinition } from '../engine/types';

export interface CircuitVisualTheme {
  runoffPrimary: string;
  runoffStripe: string;
  hillLowColor: string;
  hillHighColor: string;
  hillHeight: number;
  hasSea?: boolean;
  hasCitySkyline?: boolean;
  hasHangars?: boolean;
}

const CIRCUIT_THEMES: Record<string, CircuitVisualTheme> = {
  mexico: {
    runoffPrimary: '#0e4d7a',
    runoffStripe: '#147a4c',
    hillLowColor: '#364d3c',
    hillHighColor: '#5c7282',
    hillHeight: 68,
    hasCitySkyline: true,
  },
  silverstone: {
    runoffPrimary: '#1d4375',
    runoffStripe: '#991b1b',
    hillLowColor: '#325233',
    hillHighColor: '#4c694b',
    hillHeight: 24,
    hasHangars: true,
  },
  monza: {
    runoffPrimary: '#14532d',
    runoffStripe: '#b91c1c',
    hillLowColor: '#254229',
    hillHighColor: '#667a8a',
    hillHeight: 46,
  },
  spa: {
    runoffPrimary: '#7f1d1d',
    runoffStripe: '#ca8a04',
    hillLowColor: '#213d26',
    hillHighColor: '#395545',
    hillHeight: 74,
  },
  interlagos: {
    runoffPrimary: '#14613a',
    runoffStripe: '#ca8a04',
    hillLowColor: '#2e4e34',
    hillHighColor: '#4f6457',
    hillHeight: 44,
    hasCitySkyline: true,
  },
  monaco: {
    runoffPrimary: '#334155',
    runoffStripe: '#991b1b',
    hillLowColor: '#6b7268',
    hillHighColor: '#8b8f86',
    hillHeight: 82,
    hasSea: true,
    hasCitySkyline: true,
  },
};

export function getCircuitVisualTheme(circuitId: string): CircuitVisualTheme {
  return CIRCUIT_THEMES[circuitId] ?? CIRCUIT_THEMES.mexico;
}

/** High-res painted FIA modern runoff tarmac apron texture (subtle high-grip painted stripes) */
const runoffTexCache = new Map<string, THREE.CanvasTexture>();
export function getPaintedRunoffTexture(
  circuitId: string,
  anisotropy: number
): THREE.CanvasTexture {
  const cached = runoffTexCache.get(circuitId);
  if (cached) return cached;
  const theme = getCircuitVisualTheme(circuitId);
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext('2d')!;

  ctx.fillStyle = theme.runoffPrimary;
  ctx.fillRect(0, 0, 512, 512);

  // Subtle modern F1 painted high-grip diagonal/parallel runoff bands
  ctx.fillStyle = theme.runoffStripe;
  for (let y = 0; y < 512; y += 128) {
    ctx.fillRect(0, y, 512, 34);
  }

  // Fine anti-slip tarmac micro-grain so it looks painted on concrete, not plastic
  for (let i = 0; i < 3200; i++) {
    ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,0,0.08)';
    ctx.fillRect((i * 79) % 512, (i * 137) % 512, 3, 3);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = anisotropy;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.colorSpace = THREE.SRGBColorSpace;
  runoffTexCache.set(circuitId, tex);
  return tex;
}

/** Crisp FIA braking distance marker texture ("150", "100", "50") */
const boardTexCache = new Map<string, THREE.CanvasTexture>();
function getBrakingBoardTexture(label: string): THREE.CanvasTexture {
  const cached = boardTexCache.get(label);
  if (cached) return cached;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 160;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(0, 0, 256, 160);
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 12;
  ctx.strokeRect(6, 6, 244, 148);
  ctx.fillStyle = '#0f172a';
  ctx.font = '900 94px "Barlow Condensed", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, 128, 86);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  boardTexCache.set(label, tex);
  return tex;
}

/**
 * Builds a continuous 360-degree sculpted mountain/hill ring surrounding the circuit
 * so the world never ends as a flat green pancake.
 */
function buildHorizonRingGeometry(
  theme: CircuitVisualTheme,
  seedOffset: number
): THREE.BufferGeometry {
  const segs = 128;
  const rings = 6;
  const innerR = 215;
  const outerR = 540;

  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  const lowCol = new THREE.Color(theme.hillLowColor);
  const highCol = new THREE.Color(theme.hillHighColor);
  const tmpCol = new THREE.Color();

  for (let r = 0; r <= rings; r++) {
    const t = r / rings; // 0 at inner flat edge -> 1 at outer ridge
    const radius = innerR + (outerR - innerR) * t;
    // Smooth rise from ground level (-0.3) up to ridge peak around t=0.65..0.85
    const envelope = Math.sin(Math.min(1, t * 1.15) * Math.PI * 0.78);

    for (let s = 0; s <= segs; s++) {
      const a = (s / segs) * Math.PI * 2;
      const x = Math.cos(a) * radius;
      const z = Math.sin(a) * radius;

      // In Monaco, leave the southern harbour side (+Z) open for the Mediterranean Sea
      const seaFlatten = theme.hasSea && z > 60 ? Math.max(0, 1 - (z - 60) / 140) : 1;

      const wave =
        0.5 +
        0.28 * Math.sin(a * 5 + seedOffset) +
        0.16 * Math.cos(a * 11 - seedOffset * 1.7) +
        0.09 * Math.sin(a * 23 + t * 4);
      const h = r === 0 ? -0.35 : -0.3 + theme.hillHeight * envelope * Math.max(0.12, wave) * seaFlatten;

      positions.push(x, h, z);

      const heightRatio = Math.min(1, Math.max(0, h / Math.max(10, theme.hillHeight)));
      tmpCol.copy(lowCol).lerp(highCol, heightRatio);
      colors.push(tmpCol.r, tmpCol.g, tmpCol.b);
    }
  }

  const rowLen = segs + 1;
  for (let r = 0; r < rings; r++) {
    for (let s = 0; s < segs; s++) {
      const a = r * rowLen + s;
      const b = a + 1;
      const c = (r + 1) * rowLen + s;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * 3D Circuit-Specific Horizon Landscape, Mediterranean Sea (Monaco), City Skylines,
 * Airfield Hangars (Silverstone), and FIA Corner Braking Distance Boards (150m / 100m / 50m).
 */
export function CircuitHorizon3D({
  circuit,
  trackScale,
}: {
  circuit: CircuitDefinition;
  trackScale: number;
}) {
  const theme = useMemo(() => getCircuitVisualTheme(circuit.id), [circuit.id]);
  const seedOffset = useMemo(() => {
    let h = 0;
    for (let i = 0; i < circuit.id.length; i++) h = (h * 31 + circuit.id.charCodeAt(i)) % 97;
    return h * 0.13;
  }, [circuit.id]);

  const horizonGeo = useMemo(
    () => buildHorizonRingGeometry(theme, seedOffset),
    [theme, seedOffset]
  );

  useEffect(() => {
    return () => horizonGeo.dispose();
  }, [horizonGeo]);

  // Skyline / hillside towers for Monaco, Mexico City & Interlagos
  const skylineRef = useRef<THREE.InstancedMesh | null>(null);
  const skylineCount = theme.hasCitySkyline ? (theme.hasSea ? 75 : 55) : theme.hasHangars ? 14 : 0;

  useEffect(() => {
    if (!skylineRef.current || skylineCount === 0) return;
    const dummy = new THREE.Object3D();
    const colorTmp = new THREE.Color();
    const monacoPalette = ['#e2dcd0', '#d6c8b6', '#cbd5e1', '#d4b499', '#e5e7eb'];
    const cityPalette = ['#334155', '#475569', '#3b4a5e', '#2d3b4e', '#526073'];

    for (let i = 0; i < skylineCount; i++) {
      if (theme.hasHangars) {
        const angle = (i / skylineCount) * Math.PI * 2;
        const dist = 195 + (i % 3) * 32;
        dummy.position.set(Math.cos(angle) * dist, 5.5, Math.sin(angle) * dist);
        dummy.rotation.set(0, angle + 0.4, 0);
        dummy.scale.set(22, 11, 14);
        dummy.updateMatrix();
        skylineRef.current.setMatrixAt(i, dummy.matrix);
        colorTmp.set(i % 2 === 0 ? '#64748b' : '#475569');
        skylineRef.current.setColorAt(i, colorTmp);
      } else {
        // Place Monaco towers tightly on the northern cliffside; Mexico/Interlagos around outer city ring
        const angle = theme.hasSea
          ? Math.PI * 1.05 + (i / skylineCount) * Math.PI * 0.9
          : (i / skylineCount) * Math.PI * 2;
        const dist = theme.hasSea
          ? 155 + (i % 5) * 26
          : 235 + (i % 4) * 38;
        const h = theme.hasSea
          ? 18 + (i % 6) * 8.5
          : 22 + (i % 7) * 11;
        const w = 10 + (i % 4) * 4.5;
        const baseElev = theme.hasSea ? (i % 5) * 5.5 : 0;
        dummy.position.set(
          Math.cos(angle) * dist,
          baseElev + h * 0.5 - 0.5,
          Math.sin(angle) * dist
        );
        dummy.rotation.set(0, angle, 0);
        dummy.scale.set(w, h, w * 0.85);
        dummy.updateMatrix();
        skylineRef.current.setMatrixAt(i, dummy.matrix);
        const pal = theme.hasSea ? monacoPalette : cityPalette;
        colorTmp.set(pal[i % pal.length]);
        skylineRef.current.setColorAt(i, colorTmp);
      }
    }
    skylineRef.current.instanceMatrix.needsUpdate = true;
    if (skylineRef.current.instanceColor) {
      skylineRef.current.instanceColor.needsUpdate = true;
    }
  }, [skylineCount, theme]);

  // Detect up to 4 heavy braking zones around the circuit and place 150m / 100m / 50m FIA marker boards
  const brakingBoards = useMemo(() => {
    const spots: Array<{
      x: number;
      y: number;
      z: number;
      heading: number;
      label: '150' | '100' | '50';
    }> = [];
    const candidates: Array<{ prog: number; turn: number }> = [];
    const steps = 120;
    for (let i = 0; i < steps; i++) {
      const p0 = getInterpolatedTrackPose(circuit, i / steps);
      const p1 = getInterpolatedTrackPose(circuit, ((i + 3) % steps) / steps);
      let d = p1.heading - p0.heading;
      while (d > Math.PI) d -= Math.PI * 2;
      while (d < -Math.PI) d += Math.PI * 2;
      if (Math.abs(d) > 0.65) {
        candidates.push({ prog: i / steps, turn: Math.abs(d) });
      }
    }
    // Pick up to 4 well-spaced heavy corners
    const picked: number[] = [];
    candidates.sort((a, b) => b.turn - a.turn);
    for (const c of candidates) {
      if (picked.length >= 4) break;
      const tooClose = picked.some((p) => {
        const diff = Math.abs(p - c.prog);
        return Math.min(diff, 1 - diff) < 0.16;
      });
      if (!tooClose) picked.push(c.prog);
    }

    const offsets: Array<{ delta: number; label: '150' | '100' | '50' }> = [
      { delta: 0.036, label: '150' },
      { delta: 0.024, label: '100' },
      { delta: 0.012, label: '50' },
    ];
    for (const cornerProg of picked) {
      for (const off of offsets) {
        const bp = (((cornerProg - off.delta) % 1) + 1) % 1;
        const pose = getInterpolatedTrackPose(circuit, bp);
        const rx = Math.cos(pose.heading);
        const rz = -Math.sin(pose.heading);
        spots.push({
          x: pose.x * trackScale - rx * 11.2,
          y: pose.y * trackScale + 1.05,
          z: pose.z * trackScale - rz * 11.2,
          heading: pose.heading,
          label: off.label,
        });
      }
    }
    return spots;
  }, [circuit, trackScale]);

  const boardTex150 = useMemo(() => getBrakingBoardTexture('150'), []);
  const boardTex100 = useMemo(() => getBrakingBoardTexture('100'), []);
  const boardTex50 = useMemo(() => getBrakingBoardTexture('50'), []);

  return (
    <group>
      {/* 360-degree Sculpted Horizon Hills / Mountains */}
      <mesh geometry={horizonGeo}>
        <meshStandardMaterial vertexColors roughness={0.94} metalness={0.02} />
      </mesh>

      {/* Shimmering Mediterranean Sea for Monaco GP */}
      {theme.hasSea && (
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.18, 255]}>
          <planeGeometry args={[920, 420]} />
          <meshStandardMaterial
            color="#0b4f7a"
            roughness={0.14}
            metalness={0.42}
            envMapIntensity={1.75}
          />
        </mesh>
      )}

      {/* Distant City Skyline / Monte Carlo Cliff Towers / Silverstone Hangars */}
      {skylineCount > 0 && (
        <instancedMesh
          frustumCulled={false}
          ref={skylineRef}
          args={[undefined, undefined, skylineCount]}
        >
          <boxGeometry args={[1, 1, 1]} />
          <meshStandardMaterial roughness={0.62} metalness={0.28} />
        </instancedMesh>
      )}

      {/* FIA Corner Braking Distance Boards (150m / 100m / 50m) */}
      {brakingBoards.map((b, idx) => (
        <group key={idx} position={[b.x, b.y, b.z]} rotation={[0, b.heading + Math.PI, 0]}>
          <mesh position={[0, 0, 0]}>
            <boxGeometry args={[1.65, 1.05, 0.08]} />
            <meshStandardMaterial
              map={b.label === '150' ? boardTex150 : b.label === '100' ? boardTex100 : boardTex50}
              roughness={0.45}
            />
          </mesh>
          <mesh position={[-0.55, -0.75, 0]}>
            <cylinderGeometry args={[0.04, 0.04, 0.9, 6]} />
            <meshStandardMaterial color="#94a3b8" metalness={0.7} roughness={0.3} />
          </mesh>
          <mesh position={[0.55, -0.75, 0]}>
            <cylinderGeometry args={[0.04, 0.04, 0.9, 6]} />
            <meshStandardMaterial color="#94a3b8" metalness={0.7} roughness={0.3} />
          </mesh>
        </group>
      ))}
    </group>
  );
}
