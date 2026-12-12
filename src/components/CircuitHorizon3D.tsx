import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import type { CircuitDefinition } from '../engine/types';
import type { HighResTrackSample } from './TrackScene3D';

export interface CircuitVisualTheme {
  runoffPrimary: string;
  runoffStripe: string;
  kerbColors: [string, string] | [string, string, string];
  isStreetCircuit?: boolean;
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
    // Iconic Autódromo Hermanos Rodríguez Mexican tricolor kerbs!
    kerbColors: ['#0b6e45', '#d6dde4', '#b02228'],
    hillLowColor: '#364d3c',
    hillHighColor: '#5c7282',
    hillHeight: 68,
    hasCitySkyline: true,
  },
  silverstone: {
    runoffPrimary: '#1d4375',
    runoffStripe: '#991b1b',
    kerbColors: ['#1e2430', '#d6dde4'],
    hillLowColor: '#325233',
    hillHighColor: '#4c694b',
    hillHeight: 24,
    hasHangars: true,
  },
  monza: {
    runoffPrimary: '#14532d',
    runoffStripe: '#b91c1c',
    // Iconic Italian tricolor kerbs at Temple of Speed
    kerbColors: ['#157347', '#d6dde4', '#b02228'],
    hillLowColor: '#254229',
    hillHighColor: '#667a8a',
    hillHeight: 46,
  },
  spa: {
    runoffPrimary: '#7f1d1d',
    runoffStripe: '#ca8a04',
    // Iconic Belgian Red & Yellow Spa-Francorchamps kerbs!
    kerbColors: ['#aa2424', '#d4a31c'],
    hillLowColor: '#213d26',
    hillHighColor: '#395545',
    hillHeight: 74,
  },
  interlagos: {
    runoffPrimary: '#14613a',
    runoffStripe: '#ca8a04',
    // Iconic Brazilian Green / Yellow / White Interlagos kerbs!
    kerbColors: ['#147842', '#d4a61a', '#d6dde4'],
    hillLowColor: '#2e4e34',
    hillHighColor: '#4f6457',
    hillHeight: 44,
    hasCitySkyline: true,
  },
  monaco: {
    runoffPrimary: '#334155',
    runoffStripe: '#991b1b',
    kerbColors: ['#aa2424', '#d6dde4'],
    isStreetCircuit: true,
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

/** High-resolution 512x1024 country-accurate weathered FIA concrete kerb texture */
const kerbTexCache = new Map<string, THREE.CanvasTexture>();
export function getCircuitKerbTexture(
  circuitId: string,
  anisotropy: number
): THREE.CanvasTexture {
  const cached = kerbTexCache.get(circuitId);
  if (cached) return cached;
  const theme = getCircuitVisualTheme(circuitId);
  const colors = theme.kerbColors;
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 1024;
  const ctx = c.getContext('2d')!;

  const bandH = 1024 / colors.length;
  colors.forEach((col, idx) => {
    const y0 = Math.floor(idx * bandH);
    ctx.fillStyle = col;
    ctx.fillRect(0, y0, 512, Math.ceil(bandH));
    // Concrete block expansion seam
    ctx.fillStyle = 'rgba(15, 23, 42, 0.3)';
    ctx.fillRect(0, y0, 512, 9);
  });

  // Molded 3D kerb bevel shading + subtle weathered dust
  const bevel = ctx.createLinearGradient(0, 0, 512, 0);
  bevel.addColorStop(0, 'rgba(12, 16, 22, 0.36)');
  bevel.addColorStop(0.16, 'rgba(255, 255, 255, 0.11)');
  bevel.addColorStop(0.84, 'rgba(0, 0, 0, 0.05)');
  bevel.addColorStop(1, 'rgba(12, 16, 22, 0.4)');
  ctx.fillStyle = bevel;
  ctx.fillRect(0, 0, 512, 1024);

  // Authentic rubber tire scrub marks across apex blocks
  ctx.fillStyle = 'rgba(12, 14, 18, 0.18)';
  for (let i = 0; i < 24; i++) {
    ctx.fillRect(40 + ((i * 71) % 420), (i * 151) % 900, 22, 130);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = anisotropy;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.colorSpace = THREE.SRGBColorSpace;
  kerbTexCache.set(circuitId, tex);
  return tex;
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

  // Realistic dark weathered high-grip motorsport tarmac runoff (not loud neon stripes)
  ctx.fillStyle = '#2a303a';
  ctx.fillRect(0, 0, 512, 512);

  // Subtle faded FIA painted accent strip along inner kerb side + thin outer edge accent
  ctx.fillStyle = theme.runoffPrimary;
  ctx.globalAlpha = 0.42;
  ctx.fillRect(0, 0, 170, 512);
  ctx.fillStyle = theme.runoffStripe;
  ctx.globalAlpha = 0.36;
  for (let y = 0; y < 512; y += 128) {
    ctx.fillRect(28, y, 110, 26);
  }
  ctx.globalAlpha = 1.0;

  // Fine anti-slip tarmac aggregate grain so it blends naturally with Poly Haven 2K asphalt
  for (let i = 0; i < 4200; i++) {
    ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.09)';
    ctx.fillRect((i * 79) % 512, (i * 137) % 512, 2, 2);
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
 * Builds a high-resolution 360-degree sculpted mountain/hill ring (180x14 segments, multi-octave FBM ridgelines)
 * so the circuit sits inside a rich, organic natural valley/coastline.
 */
function buildHorizonRingGeometry(
  theme: CircuitVisualTheme,
  seedOffset: number
): THREE.BufferGeometry {
  const segs = 128;
  const rings = 10;
  const innerR = 400;
  const outerR = 1120;

  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  const lowCol = new THREE.Color(theme.hillLowColor);
  const highCol = new THREE.Color(theme.hillHighColor);
  const mistCol = new THREE.Color('#9fb7c9');
  const tmpCol = new THREE.Color();

  for (let r = 0; r <= rings; r++) {
    const t = r / rings;
    const radius = innerR + (outerR - innerR) * Math.pow(t, 1.08);
    const envelope = Math.sin(Math.min(1, t * 1.12) * Math.PI * 0.82);

    for (let s = 0; s <= segs; s++) {
      const a = (s / segs) * Math.PI * 2;
      const x = Math.cos(a) * radius;
      const z = Math.sin(a) * radius;

      const seaFlatten = theme.hasSea && z > 105 ? Math.max(0, 1 - (z - 105) / 230) : 1;

      // Multi-octave organic FBM ridgeline (sharp alpine peaks + rolling foothills)
      const f1 = Math.sin(a * 4 + seedOffset) * 0.34;
      const f2 = Math.cos(a * 9 - seedOffset * 1.6 + t * 1.8) * 0.22;
      const f3 = Math.sin(a * 17 + t * 4.5 + seedOffset * 0.7) * 0.12;
      const f4 = Math.cos(a * 31 - t * 6.2) * 0.06;
      const ridge = 1 - Math.abs(Math.sin(a * 6 + seedOffset * 1.1 + t * 1.4));
      const wave = 0.44 + f1 + f2 + f3 + f4 + ridge * 0.24;

      const h =
        r === 0
          ? -0.36
          : -0.32 + theme.hillHeight * 1.55 * envelope * Math.max(0.08, wave) * seaFlatten;

      positions.push(x, h, z);

      const heightRatio = Math.min(1, Math.max(0, h / Math.max(15, theme.hillHeight * 1.45)));
      tmpCol.copy(lowCol).lerp(highCol, heightRatio);
      // Subtle atmospheric perspective mist toward outer horizon ring
      tmpCol.lerp(mistCol, Math.pow(t, 2.2) * 0.42);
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

/** High-resolution procedural architectural window-facade texture (eliminates blank grey skyline boxes!) */
const facadeTexCache = new Map<string, THREE.CanvasTexture>();
function getBuildingFacadeTexture(mode: 'monaco' | 'city' | 'hangar'): THREE.CanvasTexture {
  const cached = facadeTexCache.get(mode);
  if (cached) return cached;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 512;
  const ctx = c.getContext('2d')!;

  if (mode === 'monaco') {
    // Warm Riviera sandstone/limestone balconies & sunlit coastal glass terraces
    ctx.fillStyle = '#ddd3c4';
    ctx.fillRect(0, 0, 256, 512);
    for (let y = 12; y < 500; y += 34) {
      // Concrete balcony slab + shadow under overhang
      ctx.fillStyle = '#efe9df';
      ctx.fillRect(0, y + 20, 256, 8);
      ctx.fillStyle = 'rgba(28, 36, 48, 0.22)';
      ctx.fillRect(0, y + 28, 256, 5);
      for (let x = 14; x < 240; x += 42) {
        ctx.fillStyle = '#334e68';
        ctx.fillRect(x, y, 28, 19);
        ctx.fillStyle = 'rgba(255, 250, 240, 0.22)';
        ctx.fillRect(x + 2, y + 2, 10, 15);
      }
    }
  } else if (mode === 'hangar') {
    // Corrugated Silverstone RAF airfield hangar cladding
    ctx.fillStyle = '#5a6878';
    ctx.fillRect(0, 0, 256, 512);
    for (let x = 0; x < 256; x += 12) {
      ctx.fillStyle = x % 24 === 0 ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.12)';
      ctx.fillRect(x, 0, 6, 512);
    }
    ctx.fillStyle = '#334155';
    ctx.fillRect(0, 320, 256, 192);
  } else {
    // Modern metropolitan glass curtain wall towers (CDMX / São Paulo)
    ctx.fillStyle = '#2d3c4e';
    ctx.fillRect(0, 0, 256, 512);
    for (let y = 10; y < 500; y += 26) {
      ctx.fillStyle = '#1e293b';
      ctx.fillRect(0, y + 18, 256, 6);
      for (let x = 10; x < 246; x += 28) {
        const lit = (x * 7 + y * 13) % 11 === 0;
        ctx.fillStyle = lit ? '#cbd5e1' : '#4a6580';
        ctx.fillRect(x, y, 20, 16);
      }
    }
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  facadeTexCache.set(mode, tex);
  return tex;
}

/** Sculpted pointed-bow Mediterranean Superyacht Hull geometry (replaces boxy yacht rectangles!) */
function buildSculptedYachtHullGeometry(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  // Unit yacht footprint in XZ (extruded vertically along Y)
  shape.moveTo(0, 0.52); // Sharp pointed bow
  shape.quadraticCurveTo(0.46, 0.2, 0.48, -0.25);
  shape.lineTo(0.42, -0.5);
  shape.lineTo(-0.42, -0.5); // Square aft swim platform
  shape.lineTo(-0.48, -0.25);
  shape.quadraticCurveTo(-0.46, 0.2, 0, 0.52);

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 1.0,
    bevelEnabled: true,
    bevelThickness: 0.08,
    bevelSize: 0.04,
    bevelSegments: 2,
  });
  // Rotate so extrusion depth runs upward (+Y) and pointed bow points along +Z
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, -0.5, 0);
  geo.computeVertexNormals();
  return geo;
}

/** Sculpted streamlined upper deck superstructure for Monaco superyachts */
function buildSculptedYachtCabinGeometry(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(0, 0.46);
  shape.quadraticCurveTo(0.36, 0.15, 0.38, -0.26);
  shape.lineTo(0.32, -0.46);
  shape.lineTo(-0.32, -0.46);
  shape.lineTo(-0.38, -0.26);
  shape.quadraticCurveTo(-0.36, 0.15, 0, 0.46);

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 1.0,
    bevelEnabled: true,
    bevelThickness: 0.12,
    bevelSize: 0.06,
    bevelSegments: 2,
  });
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, -0.5, 0);
  geo.computeVertexNormals();
  return geo;
}

/**
 * 3D Circuit-Specific Horizon Landscape, Mediterranean Sea + Sculpted Superyachts (Monaco),
 * Architectural Textured Skylines, Airfield Hangars (Silverstone), and FIA Corner Braking Boards.
 */
export function CircuitHorizon3D({
  circuit,
  samples,
}: {
  circuit: CircuitDefinition;
  samples: HighResTrackSample[];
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
  const yachtHullGeo = useMemo(() => buildSculptedYachtHullGeometry(), []);
  const yachtCabinGeo = useMemo(() => buildSculptedYachtCabinGeometry(), []);

  useEffect(() => {
    return () => {
      horizonGeo.dispose();
      yachtHullGeo.dispose();
      yachtCabinGeo.dispose();
    };
  }, [horizonGeo, yachtHullGeo, yachtCabinGeo]);

  const facadeTex = useMemo(
    () =>
      getBuildingFacadeTexture(
        theme.hasSea ? 'monaco' : theme.hasHangars ? 'hangar' : 'city'
      ),
    [theme.hasSea, theme.hasHangars]
  );

  // Textured architectural towers + stepped penthouse crowns for Monaco, Mexico City & Interlagos
  const skylineRef = useRef<THREE.InstancedMesh | null>(null);
  const skylineCrownRef = useRef<THREE.InstancedMesh | null>(null);
  const skylineCount = theme.hasCitySkyline ? (theme.hasSea ? 80 : 60) : theme.hasHangars ? 16 : 0;

  useEffect(() => {
    if (!skylineRef.current || skylineCount === 0) return;
    const dummy = new THREE.Object3D();
    const colorTmp = new THREE.Color();
    const monacoPalette = ['#efe7db', '#e6d8c5', '#dce3eb', '#e2c9b0', '#f1eee8'];
    const cityPalette = ['#cbd5e1', '#b6c5d6', '#d1dbe6', '#a8b8c9', '#c2cedb'];

    for (let i = 0; i < skylineCount; i++) {
      if (theme.hasHangars) {
        const angle = (i / skylineCount) * Math.PI * 2;
        const dist = 390 + (i % 3) * 55;
        dummy.position.set(Math.cos(angle) * dist, 7.5, Math.sin(angle) * dist);
        dummy.rotation.set(0, angle + 0.4, 0);
        dummy.scale.set(32, 15, 20);
        dummy.updateMatrix();
        skylineRef.current.setMatrixAt(i, dummy.matrix);
        colorTmp.set(i % 2 === 0 ? '#94a3b8' : '#78889b');
        skylineRef.current.setColorAt(i, colorTmp);
        if (skylineCrownRef.current) {
          dummy.position.set(Math.cos(angle) * dist, 15.8, Math.sin(angle) * dist);
          dummy.scale.set(30, 3.2, 18);
          dummy.updateMatrix();
          skylineCrownRef.current.setMatrixAt(i, dummy.matrix);
        }
      } else {
        const angle = theme.hasSea
          ? Math.PI * 1.05 + (i / skylineCount) * Math.PI * 0.9
          : (i / skylineCount) * Math.PI * 2;
        const dist = theme.hasSea ? 320 + (i % 5) * 44 : 460 + (i % 4) * 65;
        const h = theme.hasSea ? 26 + (i % 6) * 12 : 34 + (i % 7) * 16;
        const w = 15 + (i % 4) * 6.5;
        const baseElev = theme.hasSea ? (i % 5) * 9.0 : 0;
        const bx = Math.cos(angle) * dist;
        const bz = Math.sin(angle) * dist;
        dummy.position.set(bx, baseElev + h * 0.5 - 0.5, bz);
        dummy.rotation.set(0, angle, 0);
        dummy.scale.set(w, h, w * 0.82);
        dummy.updateMatrix();
        skylineRef.current.setMatrixAt(i, dummy.matrix);
        const pal = theme.hasSea ? monacoPalette : cityPalette;
        colorTmp.set(pal[i % pal.length]);
        skylineRef.current.setColorAt(i, colorTmp);

        // Stepped architectural penthouse / terracotta crown to break rectangular rooflines!
        if (skylineCrownRef.current) {
          const ch = theme.hasSea ? 4.2 : 6.5 + (i % 3) * 3.5;
          dummy.position.set(bx, baseElev + h + ch * 0.45 - 0.5, bz);
          dummy.rotation.set(0, angle, 0);
          dummy.scale.set(w * 0.68, ch, w * 0.62);
          dummy.updateMatrix();
          skylineCrownRef.current.setMatrixAt(i, dummy.matrix);
        }
      }
    }
    skylineRef.current.instanceMatrix.needsUpdate = true;
    if (skylineRef.current.instanceColor) {
      skylineRef.current.instanceColor.needsUpdate = true;
    }
    if (skylineCrownRef.current) {
      skylineCrownRef.current.instanceMatrix.needsUpdate = true;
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
    const n = samples.length;
    if (n < 20) return spots;

    const isClearOfTrack = (wx: number, wz: number, minDist: number): boolean => {
      const minSq = minDist * minDist;
      for (let i = 0; i < n; i += 2) {
        const s = samples[i];
        const dx = wx - s.x;
        const dz = wz - s.z;
        if (dx * dx + dz * dz < minSq) return false;
      }
      return true;
    };

    const candidates: Array<{ idx: number; turn: number }> = [];
    for (let i = 0; i < n; i += 4) {
      const c = Math.abs(samples[i].signedCurvature);
      if (c > 0.014) {
        candidates.push({ idx: i, turn: c });
      }
    }
    const picked: number[] = [];
    candidates.sort((a, b) => b.turn - a.turn);
    for (const c of candidates) {
      if (picked.length >= 4) break;
      const tooClose = picked.some((p) => {
        const diff = Math.abs(p - c.idx) / n;
        return Math.min(diff, 1 - diff) < 0.16;
      });
      if (!tooClose) picked.push(c.idx);
    }

    const offsets: Array<{ delta: number; label: '150' | '100' | '50' }> = [
      { delta: 0.036, label: '150' },
      { delta: 0.024, label: '100' },
      { delta: 0.012, label: '50' },
    ];
    const minClear = theme.isStreetCircuit ? 5.6 : 9.0;
    for (const cornerIdx of picked) {
      const cornerSample = samples[cornerIdx];
      // Outside of the corner: turning toward +rx (c > 0) puts LEFT (-1) on the outside
      const side: -1 | 1 = cornerSample.signedCurvature >= 0 ? -1 : 1;
      for (const off of offsets) {
        const bIdx = (cornerIdx - Math.round(off.delta * n) + n * 4) % n;
        const s = samples[bIdx];
        const lateral = ((side > 0 ? s.wallOffR : s.wallOffL) + 0.45) * side;
        const wx = s.x + s.rx * lateral;
        const wz = s.z + s.rz * lateral;
        if (!isClearOfTrack(wx, wz, minClear)) continue;
        spots.push({
          x: wx,
          y: s.y + 1.05 - lateral * Math.sin(s.bankAngle),
          z: wz,
          heading: s.heading,
          label: off.label,
        });
      }
    }
    return spots;
  }, [samples, theme.isStreetCircuit]);

  // Sculpted Monte Carlo Port Hercule luxury superyachts moored along the Mediterranean harbour
  const yachtHullRef = useRef<THREE.InstancedMesh | null>(null);
  const yachtDeckRef = useRef<THREE.InstancedMesh | null>(null);
  const yachtGlassRef = useRef<THREE.InstancedMesh | null>(null);
  const yachtMastRef = useRef<THREE.InstancedMesh | null>(null);
  const yachtCount = theme.hasSea ? 26 : 0;

  useEffect(() => {
    if (
      !theme.hasSea ||
      !yachtHullRef.current ||
      !yachtDeckRef.current ||
      !yachtGlassRef.current ||
      !yachtMastRef.current
    ) {
      return;
    }
    const dummy = new THREE.Object3D();
    for (let i = 0; i < yachtCount; i++) {
      const row = i % 2;
      const col = Math.floor(i / 2);
      const x = -230 + col * 38 + (row === 1 ? 16 : 0);
      const z = 198 + row * 72 + ((i * 19) % 24);
      const yaw = (row === 0 ? 0.18 : -0.22) + ((i % 5) - 2) * 0.08;
      const len = 21 + (i % 4) * 6.0;
      const beam = 5.4 + (i % 3) * 1.25;

      // Sculpted pointed-bow white yacht hull
      dummy.position.set(x, 0.95, z);
      dummy.rotation.set(0, yaw, 0);
      dummy.scale.set(beam, 2.2, len);
      dummy.updateMatrix();
      yachtHullRef.current.setMatrixAt(i, dummy.matrix);

      // White upper bridge deck superstructure
      dummy.position.set(x, 2.55, z - len * 0.06);
      dummy.rotation.set(0, yaw, 0);
      dummy.scale.set(beam * 0.78, 1.55, len * 0.58);
      dummy.updateMatrix();
      yachtDeckRef.current.setMatrixAt(i, dummy.matrix);

      // Dark tinted wrap-around panoramic bridge glass
      dummy.position.set(x, 3.65, z - len * 0.07);
      dummy.rotation.set(0, yaw, 0);
      dummy.scale.set(beam * 0.62, 1.05, len * 0.42);
      dummy.updateMatrix();
      yachtGlassRef.current.setMatrixAt(i, dummy.matrix);

      // Swept radar mast / satcom arch
      dummy.position.set(x, 5.4, z - len * 0.06);
      dummy.rotation.set(-0.22, yaw, 0);
      dummy.scale.set(0.28, 3.4, 0.28);
      dummy.updateMatrix();
      yachtMastRef.current.setMatrixAt(i, dummy.matrix);
    }
    yachtHullRef.current.instanceMatrix.needsUpdate = true;
    yachtDeckRef.current.instanceMatrix.needsUpdate = true;
    yachtGlassRef.current.instanceMatrix.needsUpdate = true;
    yachtMastRef.current.instanceMatrix.needsUpdate = true;
  }, [theme.hasSea, yachtCount]);

  const boardTex150 = useMemo(() => getBrakingBoardTexture('150'), []);
  const boardTex100 = useMemo(() => getBrakingBoardTexture('100'), []);
  const boardTex50 = useMemo(() => getBrakingBoardTexture('50'), []);

  return (
    <group>
      {/* High-Resolution 360-degree Sculpted Horizon Hills / Mountains */}
      <mesh geometry={horizonGeo}>
        <meshStandardMaterial vertexColors roughness={0.94} metalness={0.02} />
      </mesh>

      {/* Shimmering Mediterranean Sea + Sculpted Port Hercule Superyachts for Monaco GP */}
      {theme.hasSea && (
        <group>
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.18, 490]}>
            <planeGeometry args={[1800, 840]} />
            <meshStandardMaterial
              color="#0b4f7a"
              roughness={0.14}
              metalness={0.42}
              envMapIntensity={1.75}
            />
          </mesh>
          {/* Port Hercule Limestone Quay Promenade */}
          <mesh position={[0, 0.35, 168]} receiveShadow>
            <boxGeometry args={[560, 1.4, 18]} />
            <meshStandardMaterial color="#d2ccc2" roughness={0.82} metalness={0.04} />
          </mesh>
          <instancedMesh
            frustumCulled={false}
            ref={yachtHullRef}
            args={[yachtHullGeo, undefined, yachtCount]}
          >
            <meshStandardMaterial color="#f8fafc" roughness={0.2} metalness={0.18} />
          </instancedMesh>
          <instancedMesh
            frustumCulled={false}
            ref={yachtDeckRef}
            args={[yachtCabinGeo, undefined, yachtCount]}
          >
            <meshStandardMaterial color="#eef2f6" roughness={0.24} metalness={0.16} />
          </instancedMesh>
          <instancedMesh
            frustumCulled={false}
            ref={yachtGlassRef}
            args={[yachtCabinGeo, undefined, yachtCount]}
          >
            <meshStandardMaterial color="#0f172a" roughness={0.08} metalness={0.86} />
          </instancedMesh>
          <instancedMesh
            frustumCulled={false}
            ref={yachtMastRef}
            args={[undefined, undefined, yachtCount]}
          >
            <cylinderGeometry args={[0.35, 0.65, 1, 8]} />
            <meshStandardMaterial color="#e2e8f0" roughness={0.28} metalness={0.62} />
          </instancedMesh>
        </group>
      )}

      {/* Textured Architectural City Skyline / Monte Carlo Riviera Towers / Silverstone Hangars */}
      {skylineCount > 0 && (
        <>
          <instancedMesh
            frustumCulled={false}
            ref={skylineRef}
            args={[undefined, undefined, skylineCount]}
          >
            <boxGeometry args={[1, 1, 1]} />
            <meshStandardMaterial map={facadeTex} roughness={0.56} metalness={0.24} />
          </instancedMesh>
          <instancedMesh
            frustumCulled={false}
            ref={skylineCrownRef}
            args={[undefined, undefined, skylineCount]}
          >
            <cylinderGeometry args={[0.45, 0.72, 1, 6]} />
            <meshStandardMaterial
              color={theme.hasSea ? '#b4654a' : '#3b4a5e'}
              roughness={0.68}
              metalness={0.22}
            />
          </instancedMesh>
        </>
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
