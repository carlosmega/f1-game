import * as THREE from 'three';
import { seededRandom } from '../geometry/vegetation';
import { getCircuitVisualTheme } from '../themes/circuitThemes';

/** Soft dark radial AO contact shadow placed directly under each car floor */
let cachedCarShadowTex: THREE.CanvasTexture | null = null;

export function getCarShadowTexture(): THREE.CanvasTexture {
  if (cachedCarShadowTex) return cachedCarShadowTex;
  const W = 192;
  const H = 384;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(W, H);
  // Occlusion under an F1 planform, nose towards the top: soft boxes for the floor, nose and
  // wings, plus four tight dark patches where the tyres meet the road. [x0, y0, x1, y1, blur, strength]
  const boxes: Array<[number, number, number, number, number, number]> = [
    [0.2, 0.12, 0.8, 0.88, 0.17, 0.55],
    [0.27, 0.4, 0.73, 0.86, 0.06, 0.88],
    [0.4, 0.14, 0.6, 0.45, 0.06, 0.7],
    [0.21, 0.12, 0.79, 0.18, 0.05, 0.68],
    [0.17, 0.23, 0.31, 0.35, 0.035, 0.95],
    [0.69, 0.23, 0.83, 0.35, 0.035, 0.95],
    [0.15, 0.74, 0.32, 0.86, 0.035, 0.95],
    [0.68, 0.74, 0.85, 0.86, 0.035, 0.95],
  ];
  const edge = (v: number) => {
    const t = Math.max(0, Math.min(1, v));
    return t * t * (3 - 2 * t);
  };
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const u = (x + 0.5) / W;
      const v = (y + 0.5) / H;
      let light = 1;
      for (const [x0, y0, x1, y1, b, k] of boxes) {
        const cx = edge((u - x0 + b) / (2 * b)) * edge((x1 - u + b) / (2 * b));
        // The texture is twice as long as wide in metres, so blur half as much along it.
        const cy = edge((v - y0 + b * 0.5) / b) * edge((y1 - v + b * 0.5) / b);
        light *= 1 - k * cx * cy;
      }
      img.data[(y * W + x) * 4 + 3] = Math.round((1 - light) * 255);
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.anisotropy = 4;
  cachedCarShadowTex = tex;
  return tex;
}

/** Smooth rubberized racing groove overlay */
let cachedGrooveTex: THREE.CanvasTexture | null = null;

export function getRacingGrooveTexture(anisotropy: number): THREE.CanvasTexture {
  if (cachedGrooveTex) return cachedGrooveTex;
  const W = 256;
  const H = 1024;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d')!;
  const rnd = seededRandom(91);
  // Two broad tyre paths that melt into each other, then hundreds of thin overlapping passes.
  for (const cx of [0.36, 0.64]) {
    const g = ctx.createLinearGradient((cx - 0.34) * W, 0, (cx + 0.34) * W, 0);
    g.addColorStop(0, 'rgba(9, 9, 11, 0)');
    g.addColorStop(0.5, 'rgba(9, 9, 11, 0.55)');
    g.addColorStop(1, 'rgba(9, 9, 11, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
  }
  for (let i = 0; i < 260; i++) {
    const side = rnd() < 0.5 ? 0.36 : 0.64;
    const spread = (rnd() + rnd() + rnd() - 1.5) * 0.26;
    const x = (side + spread) * W;
    const y = rnd() * H;
    const len = 160 + rnd() * 620;
    const fade = Math.max(0, 1 - Math.abs(x / W - 0.5) * 1.9);
    const g = ctx.createLinearGradient(0, y, 0, y + len);
    const a = (0.05 + rnd() * 0.1) * fade;
    g.addColorStop(0, 'rgba(6, 6, 8, 0)');
    g.addColorStop(0.3, `rgba(6, 6, 8, ${a})`);
    g.addColorStop(1, 'rgba(6, 6, 8, 0)');
    ctx.fillStyle = g;
    const w = 3 + rnd() * 12;
    ctx.fillRect(x, y, w, len);
    // Same streak wrapped round, so the tile has no seam along the lap.
    ctx.translate(0, -H);
    ctx.fillRect(x, y, w, len);
    ctx.translate(0, H);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = anisotropy;
  tex.colorSpace = THREE.SRGBColorSpace;
  cachedGrooveTex = tex;
  return tex;
}

/** Soft continuous ribbon for the racing line (tinted by vertex colors). */
let cachedRacingLineTex: THREE.CanvasTexture | null = null;

export function getRacingLineTexture(anisotropy: number): THREE.CanvasTexture {
  if (cachedRacingLineTex) return cachedRacingLineTex;
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 8;
  const ctx = c.getContext('2d')!;
  // Painted band with a glow that dies before the border, so the edge never shows a step.
  const g = ctx.createLinearGradient(0, 0, c.width, 0);
  const stops = [
    [0.04, 0],
    [0.22, 0.12],
    [0.355, 0.28],
    [0.395, 0.7],
    [0.5, 0.78],
  ];
  for (const [at, alpha] of stops) {
    g.addColorStop(at, `rgba(255, 255, 255, ${alpha})`);
    g.addColorStop(1 - at, `rgba(255, 255, 255, ${alpha})`);
  }
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, c.width, c.height);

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

/** Long streaks along the texture that fade out at both ends and wrap round without a seam. */
function paintRubberSmears(ctx: CanvasRenderingContext2D, count: number, alpha: number): void {
  const { width: W, height: H } = ctx.canvas;
  const rnd = seededRandom(count * 31 + 5);
  for (let i = 0; i < count; i++) {
    const x = (0.08 + rnd() * 0.8) * W;
    const w = (0.02 + rnd() * 0.05) * W;
    const len = (0.35 + rnd() * 0.5) * H;
    const y = rnd() * H;
    const g = ctx.createLinearGradient(0, y, 0, y + len);
    g.addColorStop(0, 'rgba(12, 14, 18, 0)');
    g.addColorStop(0.45, `rgba(12, 14, 18, ${(alpha * (0.4 + rnd() * 0.6)).toFixed(3)})`);
    g.addColorStop(1, 'rgba(12, 14, 18, 0)');
    ctx.fillStyle = g;
    for (const dx of [0, w * 0.35]) {
      ctx.fillRect(x + dx, y, w - dx * 1.4, len);
      ctx.save();
      ctx.translate(0, -H);
      ctx.fillRect(x + dx, y, w - dx * 1.4, len);
      ctx.restore();
    }
  }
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
  // Rubber from cars running wide: long soft smears, not blocks.
  paintRubberSmears(ctx, 7, 0.2);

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
  const W = 4096;
  const H = 256;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d')!;
  const rnd = seededRandom(17);

  // Three galvanised W-beam rails with the dark gap between them.
  ctx.fillStyle = '#2b3036';
  ctx.fillRect(0, 0, W, H);
  for (let r = 0; r < 3; r++) {
    const y0 = 8 + r * 84;
    const g = ctx.createLinearGradient(0, y0, 0, y0 + 72);
    g.addColorStop(0, '#d5dade');
    g.addColorStop(0.16, '#a9b0b6');
    g.addColorStop(0.3, '#767d84');
    g.addColorStop(0.46, '#4f565d');
    g.addColorStop(0.56, '#c3c9ce');
    g.addColorStop(0.74, '#989fa6');
    g.addColorStop(0.9, '#646b72');
    g.addColorStop(1, '#3f454b');
    ctx.fillStyle = g;
    ctx.fillRect(0, y0, W, 72);
  }
  // Lapped joints with their bolts every 4 m, plus zinc bloom and grime.
  for (let x = 0; x < W; x += 455) {
    ctx.fillStyle = 'rgba(20, 24, 28, 0.5)';
    ctx.fillRect(x, 8, 3, 240);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.18)';
    ctx.fillRect(x + 3, 8, 3, 240);
    ctx.fillStyle = 'rgba(30, 34, 38, 0.75)';
    for (let r = 0; r < 3; r++) {
      for (const dy of [14, 54]) {
        ctx.beginPath();
        ctx.arc(x + 14, 8 + r * 84 + dy, 4, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
  for (let i = 0; i < 700; i++) {
    ctx.fillStyle = rnd() > 0.5 ? 'rgba(235, 240, 244, 0.06)' : 'rgba(48, 42, 34, 0.1)';
    ctx.fillRect(rnd() * W, rnd() * H, 20 + rnd() * 160, 3 + rnd() * 26);
  }

  // Sponsor boards bolted to the rails: half of the length stays bare steel.
  const boards = [
    { x: 260, w: 900, bg: ['#f4c51b', '#e0ab07'], bar: '#c8102e', fg: '#c8102e', text: 'PIRELLI' },
    { x: 1700, w: 760, bg: ['#0d1524', '#070c16'], bar: '#e10600', fg: '#f8fafc', text: 'APEX 26' },
    { x: 2980, w: 820, bg: ['#f5f7f9', '#d9dee3'], bar: '#0f7a43', fg: '#0d1524', text: 'GRAN PREMIO' },
  ];
  for (const b of boards) {
    const g = ctx.createLinearGradient(0, 12, 0, 238);
    g.addColorStop(0, b.bg[0]);
    g.addColorStop(1, b.bg[1]);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.4)';
    ctx.fillRect(b.x + 5, 18, b.w, 226);
    ctx.fillStyle = g;
    ctx.fillRect(b.x, 12, b.w, 226);
    ctx.fillStyle = b.bar;
    ctx.fillRect(b.x, 12, b.w, 14);
    ctx.fillRect(b.x, 224, b.w, 14);
    ctx.fillStyle = b.fg;
    ctx.font = 'italic 900 150px "Barlow Condensed", "Arial Narrow", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(b.text, b.x + b.w / 2, 130, b.w - 60);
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

  // Rubber rubbed off along the blocks.
  paintRubberSmears(ctx, 14, 0.24);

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
  const rnd = seededRandom(31);

  // Older, paler tarmac than the racing surface.
  ctx.fillStyle = '#55565a';
  ctx.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 90; i++) {
    const r = 30 + rnd() * 90;
    const x = rnd() * 512;
    const y = rnd() * 512;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    const tone = rnd() > 0.5 ? '120, 118, 112' : '44, 45, 49';
    g.addColorStop(0, `rgba(${tone}, 0.2)`);
    g.addColorStop(1, `rgba(${tone}, 0)`);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 512, 512);
  }
  // Painted band behind the kerb, scuffed by cars running wide.
  ctx.globalAlpha = 0.74;
  ctx.fillStyle = theme.runoffPrimary;
  ctx.fillRect(0, 0, 118, 512);
  ctx.globalAlpha = 0.8;
  ctx.fillStyle = '#d9dde1';
  ctx.fillRect(118, 0, 7, 512);
  ctx.globalAlpha = 1;
  for (let i = 0; i < 260; i++) {
    ctx.fillStyle = `rgba(74, 75, 79, ${0.08 + rnd() * 0.24})`;
    ctx.fillRect(rnd() * 130, rnd() * 512, 2 + rnd() * 9, 16 + rnd() * 70);
  }
  for (let i = 0; i < 9000; i++) {
    ctx.fillStyle = rnd() > 0.5 ? 'rgba(255,255,255,0.055)' : 'rgba(0,0,0,0.12)';
    ctx.fillRect(rnd() * 512, rnd() * 512, 2, 2);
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
    // Apartment and office blocks (CDMX / São Paulo): a concrete frame with dark glazing between
    // the slabs. Each pane catches some sky, a few have the blinds down, and the frame weathers
    // under every sill, so a tower reads as a building and not as a white box with a grid.
    const rnd = seededRandom(1907);
    ctx.fillStyle = '#c4bfb4';
    ctx.fillRect(0, 0, 256, 512);
    const glass = ['#3d4e60', '#465a6e', '#374757', '#50647a', '#41546a'];
    for (let y = 8; y < 500; y += 20) {
      for (let x = 4; x < 252; x += 25) {
        const blind = rnd() > 0.82;
        ctx.fillStyle = blind ? '#a9a59a' : glass[Math.floor(rnd() * glass.length)];
        ctx.fillRect(x, y, 21, 13);
        if (!blind) {
          // Sky caught in the upper part of the pane.
          const g = ctx.createLinearGradient(0, y, 0, y + 13);
          g.addColorStop(0, `rgba(168, 196, 222, ${(0.2 + rnd() * 0.3).toFixed(2)})`);
          g.addColorStop(1, 'rgba(168, 196, 222, 0)');
          ctx.fillStyle = g;
          ctx.fillRect(x, y, 21, 13);
        }
        ctx.fillStyle = 'rgba(20, 26, 34, 0.55)';
        ctx.fillRect(x + 10, y, 1, 13);
      }
      // Shadow under the slab and the streaks rain leaves below each sill.
      ctx.fillStyle = 'rgba(30, 36, 46, 0.3)';
      ctx.fillRect(0, y + 13, 256, 2);
      ctx.fillStyle = 'rgba(70, 64, 54, 0.1)';
      ctx.fillRect(0, y + 15, 256, 3);
    }
    // Solid piers and a blank service core break the grid across the face.
    ctx.fillStyle = '#b3aea3';
    for (const x of [0, 100, 203]) ctx.fillRect(x, 0, 5, 512);
    ctx.fillStyle = '#aaa59b';
    ctx.fillRect(126, 0, 26, 512);
    // Parapet at the roof, shop fronts at street level.
    ctx.fillStyle = '#d6d1c7';
    ctx.fillRect(0, 0, 256, 7);
    ctx.fillStyle = '#2f3944';
    ctx.fillRect(0, 492, 256, 20);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  facadeTexCache.set(mode, tex);
  return tex;
}

/** Procedural terraced grandstand seating & crowd texture */
const crowdTexCache = new Map<string, THREE.CanvasTexture>();

export function getCrowdTexture(anisotropy: number, circuitId = 'monza'): THREE.CanvasTexture {
  const cached = crowdTexCache.get(circuitId);
  if (cached) return cached;
  const W = 1024;
  const H = 256;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d')!;
  const rnd = seededRandom(64);
  ctx.fillStyle = '#3a3f47';
  ctx.fillRect(0, 0, W, H);
  // Monza's stands are a sea of Ferrari red; elsewhere the colours are mixed.
  const shirts =
    circuitId === 'monza'
      ? ['#c8102e', '#d21a2f', '#b50d24', '#c8102e', '#a80c20', '#f2f2f0', '#f5c518', '#20242c', '#3a5f9a']
      : ['#c8102e', '#f0a21a', '#2f7fc2', '#f2f2f0', '#ff8000', '#1f8a5b', '#26306b', '#20242c', '#d9d4c8'];
  const skin = ['#e8bd98', '#d39f78', '#a8724c', '#f0cbaa', '#7a5136'];
  // Four rows per tile, front rows drawn last so heads overlap the row behind.
  for (let row = 0; row < 4; row++) {
    const base = 62 + row * 64;
    ctx.fillStyle = row % 2 ? '#59606a' : '#4a515a';
    ctx.fillRect(0, base - 12, W, 16);
    for (let x = -6; x < W; x += 15 + rnd() * 5) {
      if (rnd() < 0.07) continue; // an empty seat here and there
      const h = 40 + rnd() * 10;
      const y = base - h + 6;
      ctx.fillStyle = shirts[Math.floor(rnd() * shirts.length)];
      ctx.beginPath();
      ctx.roundRect(x, y + 13, 15, h - 13, 5);
      ctx.fill();
      ctx.fillStyle = 'rgba(0, 0, 0, 0.22)';
      ctx.fillRect(x + 11, y + 16, 4, h - 16);
      if (rnd() < 0.12) {
        // Arms up
        ctx.fillStyle = skin[Math.floor(rnd() * skin.length)];
        ctx.fillRect(x + 1, y - 6, 3, 22);
        ctx.fillRect(x + 11, y - 6, 3, 22);
      }
      ctx.fillStyle = skin[Math.floor(rnd() * skin.length)];
      ctx.beginPath();
      ctx.arc(x + 7.5, y + 8, 5.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = rnd() < 0.45 ? shirts[Math.floor(rnd() * shirts.length)] : '#33261c';
      ctx.beginPath();
      ctx.arc(x + 7.5, y + 6.4, 5.8, Math.PI, Math.PI * 2);
      ctx.fill();
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = anisotropy;
  tex.colorSpace = THREE.SRGBColorSpace;
  crowdTexCache.set(circuitId, tex);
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

/** Chain-link debris fence: diamond mesh with tension cables, mostly see-through. */
let cachedFenceTex: THREE.CanvasTexture | null = null;

export function getCatchFenceTexture(anisotropy: number): THREE.CanvasTexture {
  if (cachedFenceTex) return cachedFenceTex;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.strokeStyle = 'rgba(176, 184, 190, 0.85)';
  ctx.lineWidth = 2.6;
  for (let i = -256; i <= 256; i += 32) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + 256, 256);
    ctx.moveTo(i + 256, 0);
    ctx.lineTo(i, 256);
    ctx.stroke();
  }
  ctx.fillStyle = 'rgba(205, 212, 218, 0.95)';
  ctx.fillRect(0, 0, 256, 7);
  ctx.fillRect(0, 126, 256, 6);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = anisotropy;
  tex.colorSpace = THREE.SRGBColorSpace;
  cachedFenceTex = tex;
  return tex;
}

const cachedConcrete = new Map<'wall' | 'floor', THREE.CanvasTexture>();

/**
 * Weathered cast concrete with formwork joints. Walls (pit wall, old banking) carry the
 * streaks rain leaves as it runs down; floors, such as the pit lane, do not.
 */
export function getConcreteTexture(anisotropy: number, use: 'wall' | 'floor' = 'wall'): THREE.CanvasTexture {
  const cached = cachedConcrete.get(use);
  if (cached) return cached;
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext('2d')!;
  const rnd = seededRandom(77);
  ctx.fillStyle = '#b3afa6';
  ctx.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 120; i++) {
    const r = 24 + rnd() * 110;
    const x = rnd() * 512;
    const y = rnd() * 512;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    const tone = rnd() > 0.45 ? '128, 124, 114' : '206, 202, 192';
    g.addColorStop(0, `rgba(${tone}, 0.24)`);
    g.addColorStop(1, `rgba(${tone}, 0)`);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 512, 512);
  }
  for (let i = 0; use === 'wall' && i < 70; i++) {
    const x = rnd() * 512;
    const len = 60 + rnd() * 340;
    const g = ctx.createLinearGradient(0, 0, 0, len);
    g.addColorStop(0, 'rgba(62, 58, 50, 0.3)');
    g.addColorStop(1, 'rgba(62, 58, 50, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(x, 0, 2 + rnd() * 9, len);
  }
  ctx.fillStyle = 'rgba(60, 58, 54, 0.55)';
  ctx.fillRect(0, 0, 3, 512);
  ctx.fillRect(256, 0, 2, 512);
  for (let i = 0; i < 6000; i++) {
    ctx.fillStyle = rnd() > 0.5 ? 'rgba(255,255,255,0.07)' : 'rgba(0,0,0,0.09)';
    ctx.fillRect(rnd() * 512, rnd() * 512, 2, 2);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = anisotropy;
  tex.colorSpace = THREE.SRGBColorSpace;
  cachedConcrete.set(use, tex);
  return tex;
}

/** Distant line of trees, repeated round the horizon to close the view behind the planted forest. */
let cachedTreelineTex: THREE.CanvasTexture | null = null;

export function getTreelineTexture(anisotropy: number): THREE.CanvasTexture {
  if (cachedTreelineTex) return cachedTreelineTex;
  const W = 2048;
  const H = 256;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d')!;
  const rnd = seededRandom(5);
  for (let layer = 0; layer < 3; layer++) {
    const tone = 0.55 + layer * 0.2;
    for (let x = 0; x < W; x += 26 + rnd() * 30) {
      const tall = rnd() < 0.16;
      const top = (tall ? 14 : 60) + rnd() * 62 + layer * 34;
      const rx = tall ? 13 + rnd() * 8 : 30 + rnd() * 34;
      for (let i = 0; i < 90; i++) {
        const t = Math.sqrt(rnd());
        const a = rnd() * Math.PI * 2;
        const py = top + rx + Math.sin(a) * t * (tall ? rx * 3.4 : rx * 0.95) + (tall ? rx * 2.4 : 0);
        if (py < 3) continue;
        const lit = tone * (0.74 + 0.36 * Math.max(0, -Math.sin(a)) * t) * (0.9 + rnd() * 0.2);
        ctx.fillStyle = `rgb(${Math.round(150 * lit)}, ${Math.round(182 * lit)}, ${Math.round(118 * lit)})`;
        const px = x + Math.cos(a) * t * rx;
        const r = 4 + rnd() * 8;
        for (const wrap of [0, W, -W]) {
          ctx.beginPath();
          ctx.arc(px + wrap, py, r, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
  }
  const g = ctx.createLinearGradient(0, 150, 0, H);
  g.addColorStop(0, 'rgba(48, 62, 38, 0)');
  g.addColorStop(0.35, 'rgba(48, 62, 38, 1)');
  g.addColorStop(1, 'rgba(34, 46, 28, 1)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 150, W, H - 150);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.anisotropy = anisotropy;
  tex.colorSpace = THREE.SRGBColorSpace;
  cachedTreelineTex = tex;
  return tex;
}
