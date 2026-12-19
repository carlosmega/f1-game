import * as THREE from 'three';
import { getCircuitVisualTheme } from '../themes/circuitThemes';

/** Soft dark radial AO contact shadow placed directly under each car floor */
let cachedCarShadowTex: THREE.CanvasTexture | null = null;

export function getCarShadowTexture(): THREE.CanvasTexture {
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

/** Smooth rubberized racing groove overlay */
let cachedGrooveTex: THREE.CanvasTexture | null = null;

export function getRacingGrooveTexture(anisotropy: number): THREE.CanvasTexture {
  if (cachedGrooveTex) return cachedGrooveTex;
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext('2d')!;
  const g = ctx.createLinearGradient(0, 0, 512, 0);
  g.addColorStop(0.0, 'rgba(10, 12, 16, 0.0)');
  g.addColorStop(0.22, 'rgba(10, 12, 16, 0.25)');
  g.addColorStop(0.34, 'rgba(8, 10, 14, 0.42)');
  g.addColorStop(0.5, 'rgba(12, 14, 18, 0.14)');
  g.addColorStop(0.66, 'rgba(8, 10, 14, 0.42)');
  g.addColorStop(0.78, 'rgba(10, 12, 16, 0.25)');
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

/** Crisp F1 dynamic racing line ribbon with feathered glow + forward-pointing directional chevrons (tinted by vertex colors) */
let cachedRacingLineTex: THREE.CanvasTexture | null = null;

export function getRacingLineChevronTexture(anisotropy: number): THREE.CanvasTexture {
  if (cachedRacingLineTex) return cachedRacingLineTex;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 512;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, 256, 512);

  // 1. Soft translucent base ribbon across the width (feathered edges so it blends seamlessly on asphalt)
  const baseGrad = ctx.createLinearGradient(0, 0, 256, 0);
  baseGrad.addColorStop(0.0, 'rgba(255, 255, 255, 0.0)');
  baseGrad.addColorStop(0.18, 'rgba(255, 255, 255, 0.24)');
  baseGrad.addColorStop(0.38, 'rgba(255, 255, 255, 0.56)');
  baseGrad.addColorStop(0.5, 'rgba(255, 255, 255, 0.72)');
  baseGrad.addColorStop(0.62, 'rgba(255, 255, 255, 0.56)');
  baseGrad.addColorStop(0.82, 'rgba(255, 255, 255, 0.24)');
  baseGrad.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
  ctx.fillStyle = baseGrad;
  ctx.fillRect(0, 0, 256, 512);

  // 2. Crisp bright center racing spine
  ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
  ctx.fillRect(114, 0, 28, 512);

  // 3. Two crisp aerodynamic forward-pointing chevrons per tile (canvas top = +V = forward direction)
  const drawChevron = (tipY: number) => {
    ctx.beginPath();
    ctx.moveTo(128, tipY);
    ctx.lineTo(222, tipY + 86);
    ctx.lineTo(222, tipY + 132);
    ctx.lineTo(128, tipY + 48);
    ctx.lineTo(34, tipY + 132);
    ctx.lineTo(34, tipY + 86);
    ctx.closePath();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.98)';
    ctx.fill();
  };
  drawChevron(44);
  drawChevron(300);

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = anisotropy;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.colorSpace = THREE.SRGBColorSpace;
  cachedRacingLineTex = tex;
  return tex;
}

/**
 * Instant (<3ms) crisp micro-aggregate F1 asphalt texture so the circuit renders immediately on Frame 1
 * with zero Suspense blank screen while 2K photographic WebPs stream in asynchronously.
 */
let cachedInstantAsphaltTex: THREE.CanvasTexture | null = null;
export function getInstantAsphaltTexture(anisotropy: number): THREE.CanvasTexture {
  if (cachedInstantAsphaltTex) return cachedInstantAsphaltTex;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#2d3139';
  ctx.fillRect(0, 0, 256, 256);

  // Subtle longitudinal lane paving seam & fine tarmac aggregate grain
  ctx.fillStyle = 'rgba(18, 21, 26, 0.24)';
  ctx.fillRect(126, 0, 4, 256);
  for (let i = 0; i < 4200; i++) {
    const x = (i * 73 + (i % 17) * 11) % 256;
    const y = (i * 131 + (i % 13) * 7) % 256;
    ctx.fillStyle = i % 3 === 0 ? 'rgba(92, 98, 110, 0.22)' : 'rgba(14, 16, 20, 0.28)';
    ctx.fillRect(x, y, 2, 2);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = anisotropy;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.colorSpace = THREE.SRGBColorSpace;
  cachedInstantAsphaltTex = tex;
  return tex;
}

/** Instant manicured F1 stadium-striped lawn grass texture (lush & crisp on Frame 1). */
let cachedInstantGrassTex: THREE.CanvasTexture | null = null;
export function getInstantGrassTexture(anisotropy: number): THREE.CanvasTexture {
  if (cachedInstantGrassTex) return cachedInstantGrassTex;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  // Manicured mowed stadium grass stripes
  ctx.fillStyle = '#3d6338';
  ctx.fillRect(0, 0, 256, 256);
  ctx.fillStyle = '#477240';
  ctx.fillRect(0, 0, 128, 256);
  for (let i = 0; i < 3600; i++) {
    const x = (i * 59) % 256;
    const y = (i * 103) % 256;
    ctx.fillStyle = i % 2 === 0 ? 'rgba(98, 146, 76, 0.2)' : 'rgba(28, 48, 24, 0.22)';
    ctx.fillRect(x, y, 2, 3);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = anisotropy;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.colorSpace = THREE.SRGBColorSpace;
  cachedInstantGrassTex = tex;
  return tex;
}

/** Instant natural pebble gravel-trap texture. */
let cachedInstantGravelTex: THREE.CanvasTexture | null = null;
export function getInstantGravelTexture(anisotropy: number): THREE.CanvasTexture {
  if (cachedInstantGravelTex) return cachedInstantGravelTex;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#a99c82';
  ctx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 3200; i++) {
    const x = (i * 67) % 256;
    const y = (i * 89) % 256;
    ctx.fillStyle = i % 3 === 0 ? 'rgba(220, 210, 190, 0.36)' : 'rgba(84, 76, 62, 0.34)';
    ctx.fillRect(x, y, 3, 2);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = anisotropy;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.colorSpace = THREE.SRGBColorSpace;
  cachedInstantGravelTex = tex;
  return tex;
}

/** Realistic fine-grain FIA green synthetic astroturf corner-exit texture with tire scuff wear */
let cachedAstroturfTex: THREE.CanvasTexture | null = null;

export function getAstroturfTexture(anisotropy: number): THREE.CanvasTexture {
  if (cachedAstroturfTex) return cachedAstroturfTex;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#1e5e32';
  ctx.fillRect(0, 0, 256, 256);

  // Fine synthetic turf blade grain
  for (let i = 0; i < 3600; i++) {
    const x = (i * 53) % 256;
    const y = (i * 97) % 256;
    ctx.fillStyle = i % 3 === 0 ? 'rgba(62, 136, 76, 0.35)' : 'rgba(12, 42, 22, 0.32)';
    ctx.fillRect(x, y, 2, 3);
  }
  // Subtle dark rubber tire scrub marks from cars running wide over exit kerbs
  ctx.fillStyle = 'rgba(14, 18, 22, 0.16)';
  for (let i = 0; i < 10; i++) {
    ctx.fillRect(14 + ((i * 29) % 190), (i * 47) % 210, 18, 56);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = anisotropy;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.colorSpace = THREE.SRGBColorSpace;
  cachedAstroturfTex = tex;
  return tex;
}

/** High-resolution 512x128 FIA checkered start/finish strip */
let cachedCheckeredTex: THREE.CanvasTexture | null = null;

export function getCheckeredLineTexture(anisotropy: number): THREE.CanvasTexture {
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

export function getBarrierWallTexture(anisotropy: number): THREE.CanvasTexture {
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

export function getSponsorBridgeTexture(anisotropy: number): THREE.CanvasTexture {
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

export function getBrakingBoardTexture(label: string): THREE.CanvasTexture {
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
  ctx.fillStyle = '#e10600';
  ctx.fillRect(12, 12, 232, 14);
  ctx.fillStyle = '#0f172a';
  ctx.font = '900 94px "Barlow Condensed", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, 128, 92);
  const tex = new THREE.CanvasTexture(c);
  tex.anisotropy = 4;
  tex.colorSpace = THREE.SRGBColorSpace;
  boardTexCache.set(label, tex);
  return tex;
}

/** High-resolution procedural architectural window-facade texture (eliminates blank grey skyline boxes!) */
const facadeTexCache = new Map<string, THREE.CanvasTexture>();

export function getBuildingFacadeTexture(mode: 'monaco' | 'city' | 'hangar'): THREE.CanvasTexture {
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

/** Procedural terraced grandstand seating & crowd texture */
let cachedCrowdTex: THREE.CanvasTexture | null = null;

export function getCrowdTexture(anisotropy: number): THREE.CanvasTexture {
  if (cachedCrowdTex) return cachedCrowdTex;
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#1e293b';
  ctx.fillRect(0, 0, 512, 512);
  const crowdColors = ['#e10600', '#f5c518', '#38bdf8', '#f8fafc', '#ff8000', '#10b981', '#1e41ff'];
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
  cachedCrowdTex = tex;
  return tex;
}

/** High-res FIA illuminated Timing Tower facade texture */
let cachedTimingTowerTex: THREE.CanvasTexture | null = null;

export function getTimingTowerTexture(anisotropy: number): THREE.CanvasTexture {
  if (cachedTimingTowerTex) return cachedTimingTowerTex;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 512;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#090d16';
  ctx.fillRect(0, 0, 256, 512);
  ctx.fillStyle = '#e10600';
  ctx.fillRect(0, 0, 256, 48);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 26px "Barlow Condensed", sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('APEX 26 LIVE', 128, 33);

  const rows = [
    ['1', 'VER', '#1E41FF'],
    ['2', 'NOR', '#FF8000'],
    ['3', 'LEC', '#E8002D'],
    ['4', 'HAM', '#E8002D'],
    ['5', 'PIA', '#FF8000'],
    ['6', 'RUS', '#00D2BE'],
    ['7', 'ALO', '#006F62'],
    ['8', 'LAW', '#1E41FF'],
  ];
  rows.forEach(([pos, code, col], idx) => {
    const y = 72 + idx * 52;
    ctx.fillStyle = col;
    ctx.fillRect(18, y, 10, 36);
    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 28px "JetBrains Mono", monospace';
    ctx.textAlign = 'left';
    ctx.fillText(`${pos}  ${code}`, 44, y + 28);
  });

  const tex = new THREE.CanvasTexture(c);
  tex.anisotropy = anisotropy;
  tex.colorSpace = THREE.SRGBColorSpace;
  cachedTimingTowerTex = tex;
  return tex;
}
