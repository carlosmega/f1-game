import * as THREE from 'three';
import { COMPOUND_SPECS } from '../engine/physics';
import type { TeamDefinition, TyreCompound } from '../engine/types';

export interface TeamSponsorPack {
  mainSidepod: string;
  subSidepod: string;
  rearWing: string;
  noseSponsor: string;
  techPartner: string;
  darkTextOnBody?: boolean;
}

const TEAM_SPONSORS: Record<string, TeamSponsorPack> = {
  mclaren: {
    mainSidepod: 'OKX',
    subSidepod: 'DP WORLD · ANDROID',
    rearWing: 'VELO · OKX',
    noseSponsor: 'CHROME',
    techPartner: 'CISCO',
    darkTextOnBody: true,
  },
  ferrari: {
    mainSidepod: 'hp',
    subSidepod: 'SHELL V-POWER · UNI',
    rearWing: 'FERRARI · HP',
    noseSponsor: 'SHELL',
    techPartner: 'CEVA',
  },
  redbull: {
    mainSidepod: 'ORACLE',
    subSidepod: 'BYBIT · MOBIL 1',
    rearWing: 'ORACLE',
    noseSponsor: 'HONDA 26',
    techPartner: 'TAG',
  },
  mercedes: {
    mainSidepod: 'PETRONAS',
    subSidepod: 'INEOS · TEAMVIEWER',
    rearWing: 'PETRONAS',
    noseSponsor: 'INEOS',
    techPartner: 'IWC',
    darkTextOnBody: true,
  },
  aston: {
    mainSidepod: 'aramco',
    subSidepod: 'COGNIZANT · HONDA',
    rearWing: 'ARAMCO',
    noseSponsor: 'VALVOLINE',
    techPartner: 'BOSS',
  },
  williams: {
    mainSidepod: 'ATLASSIAN',
    subSidepod: 'KOMATSU · DURACELL',
    rearWing: 'ATLASSIAN',
    noseSponsor: 'GULF',
    techPartner: 'KRAKEN',
  },
  alpine: {
    mainSidepod: 'BWT',
    subSidepod: 'CASTROL · ENI',
    rearWing: 'BWT ALPINE',
    noseSponsor: 'CASTROL',
    techPartner: 'MSC',
  },
  rb: {
    mainSidepod: 'VISA',
    subSidepod: 'CASH APP · HONDA',
    rearWing: 'CASH APP',
    noseSponsor: 'TUDOR',
    techPartner: 'ORLEN',
  },
  haas: {
    mainSidepod: 'MoneyGram',
    subSidepod: 'TOYOTA GAZOO',
    rearWing: 'HAAS F1',
    noseSponsor: 'CHIPOTLE',
    techPartner: 'PALM',
  },
  audi: {
    mainSidepod: 'REVOLUT',
    subSidepod: 'AUDI HYBRID 26',
    rearWing: 'AUDI F1',
    noseSponsor: 'BP CASTROL',
    techPartner: 'ADIDAS',
  },
};

function drawCarbonPattern(ctx: CanvasRenderingContext2D, w: number, h: number, alpha = 1) {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = '#11151d';
  ctx.fillRect(0, 0, w, h);
  const step = 8;
  for (let y = 0; y < h; y += step) {
    for (let x = 0; x < w; x += step) {
      const alt = ((x + y) / step) % 2 === 0;
      ctx.fillStyle = alt ? '#1d2431' : '#0e1219';
      ctx.fillRect(x, y, step - 1, step / 2);
      ctx.fillStyle = alt ? '#141924' : '#252e3f';
      ctx.fillRect(x, y + step / 2, step - 1, step / 2);
    }
  }
  ctx.restore();
}

export interface TeamPBRTextureSet {
  chassisMap: THREE.CanvasTexture;
  sidepodMap: THREE.CanvasTexture;
  rearWingMap: THREE.CanvasTexture;
  sharkFinMap: THREE.CanvasTexture;
  panelBumpMap: THREE.CanvasTexture;
  panelRoughnessMap: THREE.CanvasTexture;
}

const liveryCache = new Map<string, TeamPBRTextureSet>();

/**
 * Generates crisp 2K-style Canvas PBR livery maps (Sponsors, Racing Numbers, Carbon Skirt,
 * Cooling Louvers, Panel Seams, Roughness & Bump) cached per team + driver.
 */
export function getTeamPBRTextures(
  team: TeamDefinition,
  driverNumber: number,
  driverCode: string
): TeamPBRTextureSet {
  const key = `${team.id}-${team.primaryColor}-${driverNumber}-${driverCode}`;
  const cached = liveryCache.get(key);
  if (cached) return cached;

  const sp = TEAM_SPONSORS[team.id] ?? {
    mainSidepod: team.shortName,
    subSidepod: 'APEX 26 · HYBRID',
    rearWing: team.shortName,
    noseSponsor: 'PIRELLI',
    techPartner: 'E-FUEL 26',
  };

  const textCol = sp.darkTextOnBody ? '#0b0f17' : '#f8fafc';

  // ==================== 1. SIDEPOD FLANK LIVERY (1024 x 512) ====================
  const spCanvas = document.createElement('canvas');
  spCanvas.width = 1024;
  spCanvas.height = 512;
  const spCtx = spCanvas.getContext('2d')!;

  // Base metallic primary coat
  const spGrad = spCtx.createLinearGradient(0, 0, 1024, 512);
  spGrad.addColorStop(0, team.primaryColor);
  spGrad.addColorStop(0.72, team.primaryColor);
  spGrad.addColorStop(1, team.secondaryColor);
  spCtx.fillStyle = spGrad;
  spCtx.fillRect(0, 0, 1024, 512);

  // Exposed raw carbon-fiber lower undercut zone (authentic 2026 weight-saving F1 look)
  spCtx.save();
  spCtx.beginPath();
  spCtx.moveTo(0, 355);
  spCtx.lineTo(1024, 285);
  spCtx.lineTo(1024, 512);
  spCtx.lineTo(0, 512);
  spCtx.closePath();
  spCtx.clip();
  drawCarbonPattern(spCtx, 1024, 512, 1);
  spCtx.restore();

  // Sharp accent speed stripe separating painted bodywork and raw carbon
  spCtx.strokeStyle = team.accentColor;
  spCtx.lineWidth = 14;
  spCtx.beginPath();
  spCtx.moveTo(0, 352);
  spCtx.lineTo(1024, 282);
  spCtx.stroke();

  // Secondary thin white pinstripe
  spCtx.strokeStyle = 'rgba(255,255,255,0.6)';
  spCtx.lineWidth = 3;
  spCtx.beginPath();
  spCtx.moveTo(0, 336);
  spCtx.lineTo(1024, 266);
  spCtx.stroke();

  // Sculpted cooling louver vents along upper sidepod shoulder
  spCtx.fillStyle = '#090c12';
  for (let i = 0; i < 11; i++) {
    spCtx.save();
    spCtx.translate(180 + i * 38, 66);
    spCtx.rotate(-0.28);
    spCtx.fillRect(0, 0, 16, 46);
    spCtx.restore();
  }

  // Primary Bold Sidepod Sponsor Wordmark
  spCtx.save();
  spCtx.fillStyle = textCol;
  spCtx.font = 'italic 900 108px "Barlow Condensed", "Arial Black", sans-serif';
  spCtx.textAlign = 'center';
  spCtx.textBaseline = 'middle';
  spCtx.fillText(sp.mainSidepod, 460, 215);

  // Sub-sponsor strip along the carbon undercut skirt
  spCtx.fillStyle = '#e2e8f0';
  spCtx.font = '700 32px "Inter", sans-serif';
  spCtx.fillText(sp.subSidepod, 470, 415);

  // Rear coke-bottle tech partner badge
  spCtx.fillStyle = team.accentColor;
  spCtx.font = '800 30px "JetBrains Mono", monospace';
  spCtx.fillText(`${sp.techPartner} · 350kW`, 845, 220);
  spCtx.restore();

  // Subtle bodywork panel seam lines & Dzuz rivets
  spCtx.strokeStyle = 'rgba(0,0,0,0.42)';
  spCtx.lineWidth = 3;
  spCtx.beginPath();
  spCtx.moveTo(260, 0);
  spCtx.lineTo(240, 512);
  spCtx.moveTo(690, 0);
  spCtx.lineTo(710, 512);
  spCtx.stroke();

  const sidepodMap = new THREE.CanvasTexture(spCanvas);
  sidepodMap.colorSpace = THREE.SRGBColorSpace;
  sidepodMap.anisotropy = 8;

  // ==================== 2. CHASSIS / NOSE / ENGINE COVER (1024 x 512) ====================
  const chCanvas = document.createElement('canvas');
  chCanvas.width = 1024;
  chCanvas.height = 512;
  const chCtx = chCanvas.getContext('2d')!;

  chCtx.fillStyle = team.primaryColor;
  chCtx.fillRect(0, 0, 1024, 512);

  // Dark exposed carbon rear engine cover tail & lower chassis edges
  chCtx.save();
  chCtx.beginPath();
  chCtx.rect(720, 0, 304, 512);
  chCtx.clip();
  drawCarbonPattern(chCtx, 1024, 512, 0.92);
  chCtx.restore();

  // Center longitudinal racing accent stripe down nose & engine cover
  chCtx.fillStyle = team.accentColor;
  chCtx.fillRect(0, 232, 1024, 48);
  chCtx.fillStyle = team.secondaryColor;
  chCtx.fillRect(0, 246, 1024, 20);

  // Bold Racing Number on Front Nosecone (u ~ 0.14..0.28)
  chCtx.save();
  chCtx.translate(220, 256);
  chCtx.rotate(-Math.PI / 2);
  chCtx.fillStyle = '#090c12';
  chCtx.beginPath();
  chCtx.roundRect(-84, -64, 168, 128, 16);
  chCtx.fill();
  chCtx.strokeStyle = team.accentColor;
  chCtx.lineWidth = 5;
  chCtx.stroke();
  chCtx.fillStyle = '#ffffff';
  chCtx.font = 'italic 900 92px "Barlow Condensed", sans-serif';
  chCtx.textAlign = 'center';
  chCtx.textBaseline = 'middle';
  chCtx.fillText(String(driverNumber), 0, 4);
  chCtx.restore();

  // Nose tip Pirelli & Nose Sponsor badges
  chCtx.save();
  chCtx.translate(82, 256);
  chCtx.rotate(-Math.PI / 2);
  chCtx.fillStyle = '#facc15';
  chCtx.fillRect(-62, -22, 124, 40);
  chCtx.fillStyle = '#dc2626';
  chCtx.font = '900 28px "Inter", sans-serif';
  chCtx.textAlign = 'center';
  chCtx.textBaseline = 'middle';
  chCtx.fillText('PIRELLI', 0, -1);
  chCtx.restore();

  chCtx.save();
  chCtx.translate(345, 256);
  chCtx.rotate(-Math.PI / 2);
  chCtx.fillStyle = textCol;
  chCtx.font = '800 34px "Barlow Condensed", sans-serif';
  chCtx.textAlign = 'center';
  chCtx.fillText(sp.noseSponsor, 0, 8);
  chCtx.restore();

  // Driver Code & Number on Cockpit Coaming Flanks
  chCtx.fillStyle = textCol;
  chCtx.font = '800 26px "JetBrains Mono", monospace';
  chCtx.fillText(`${driverCode} #${driverNumber}`, 440, 120);
  chCtx.fillText(`${driverCode} #${driverNumber}`, 440, 404);

  // Airbox / Engine Cover side sponsor
  chCtx.fillStyle = '#ffffff';
  chCtx.font = '900 44px "Barlow Condensed", sans-serif';
  chCtx.fillText(sp.mainSidepod, 645, 118);
  chCtx.fillText(sp.mainSidepod, 645, 412);

  // Engine cover louver slits
  chCtx.fillStyle = '#070a0f';
  for (let i = 0; i < 8; i++) {
    chCtx.fillRect(675 + i * 26, 152, 11, 36);
    chCtx.fillRect(675 + i * 26, 324, 11, 36);
  }

  const chassisMap = new THREE.CanvasTexture(chCanvas);
  chassisMap.colorSpace = THREE.SRGBColorSpace;
  chassisMap.anisotropy = 8;

  // ==================== 3. REAR WING SPONSOR BANNER (512 x 256) ====================
  const rwCanvas = document.createElement('canvas');
  rwCanvas.width = 512;
  rwCanvas.height = 256;
  const rwCtx = rwCanvas.getContext('2d')!;
  drawCarbonPattern(rwCtx, 512, 256, 1);
  rwCtx.fillStyle = team.primaryColor;
  rwCtx.fillRect(0, 18, 512, 220);
  rwCtx.fillStyle = team.accentColor;
  rwCtx.fillRect(0, 18, 512, 12);
  rwCtx.fillRect(0, 226, 512, 12);
  rwCtx.fillStyle = textCol;
  rwCtx.font = 'italic 900 84px "Barlow Condensed", sans-serif';
  rwCtx.textAlign = 'center';
  rwCtx.textBaseline = 'middle';
  rwCtx.fillText(sp.rearWing, 256, 130);

  const rearWingMap = new THREE.CanvasTexture(rwCanvas);
  rearWingMap.colorSpace = THREE.SRGBColorSpace;
  rearWingMap.anisotropy = 8;

  // ==================== 4. SHARK FIN NUMBER & HYBRID BADGE (512 x 256) ====================
  const sfCanvas = document.createElement('canvas');
  sfCanvas.width = 512;
  sfCanvas.height = 256;
  const sfCtx = sfCanvas.getContext('2d')!;
  drawCarbonPattern(sfCtx, 512, 256, 1);
  sfCtx.fillStyle = team.primaryColor;
  sfCtx.fillRect(0, 0, 512, 34);
  sfCtx.fillStyle = team.accentColor;
  sfCtx.fillRect(0, 34, 512, 10);
  sfCtx.fillStyle = '#f8fafc';
  sfCtx.font = 'italic 900 132px "Barlow Condensed", sans-serif';
  sfCtx.textAlign = 'center';
  sfCtx.textBaseline = 'middle';
  sfCtx.fillText(String(driverNumber), 220, 146);
  sfCtx.fillStyle = team.accentColor;
  sfCtx.font = '700 28px "JetBrains Mono", monospace';
  sfCtx.fillText('F1·26', 390, 120);
  sfCtx.fillStyle = '#94a3b8';
  sfCtx.font = '600 22px "JetBrains Mono", monospace';
  sfCtx.fillText('MGU-K 350', 390, 156);

  const sharkFinMap = new THREE.CanvasTexture(sfCanvas);
  sharkFinMap.colorSpace = THREE.SRGBColorSpace;
  sharkFinMap.anisotropy = 8;

  // ==================== 5. SHARED CARBON & PANEL SEAM BUMP / ROUGHNESS MAPS ====================
  const bCanvas = document.createElement('canvas');
  bCanvas.width = 512;
  bCanvas.height = 512;
  const bCtx = bCanvas.getContext('2d')!;
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, 512, 512);
  // Subtle micro-weave in lower half + panel line grooves
  for (let y = 260; y < 512; y += 6) {
    for (let x = 0; x < 512; x += 6) {
      bCtx.fillStyle = ((x + y) / 6) % 2 === 0 ? '#969696' : '#6c6c6c';
      bCtx.fillRect(x, y, 5, 3);
    }
  }
  bCtx.strokeStyle = '#202020';
  bCtx.lineWidth = 3;
  bCtx.beginPath();
  bCtx.moveTo(130, 0);
  bCtx.lineTo(120, 512);
  bCtx.moveTo(345, 0);
  bCtx.lineTo(355, 512);
  bCtx.stroke();

  const panelBumpMap = new THREE.CanvasTexture(bCanvas);

  const rCanvas = document.createElement('canvas');
  rCanvas.width = 512;
  rCanvas.height = 512;
  const rCtx = rCanvas.getContext('2d')!;
  // Glossy painted upper zone (dark = low roughness ~0.18), satin carbon lower zone (~0.48)
  rCtx.fillStyle = '#2e2e2e';
  rCtx.fillRect(0, 0, 512, 310);
  rCtx.fillStyle = '#787878';
  rCtx.fillRect(0, 310, 512, 202);
  const panelRoughnessMap = new THREE.CanvasTexture(rCanvas);

  const pack: TeamPBRTextureSet = {
    chassisMap,
    sidepodMap,
    rearWingMap,
    sharkFinMap,
    panelBumpMap,
    panelRoughnessMap,
  };
  liveryCache.set(key, pack);
  return pack;
}

const pirelliCache = new Map<TyreCompound, THREE.CanvasTexture>();

/**
 * Generates a high-resolution 1024x1024 radial "PIRELLI P ZERO" sidewall texture
 * with authentic compound-colored curved sidewall arcs & typography.
 */
export function getPirelliSidewallTexture(compound: TyreCompound): THREE.CanvasTexture {
  const cached = pirelliCache.get(compound);
  if (cached) return cached;

  const size = 1024;
  const cx = size / 2;
  const cy = size / 2;
  const color = COMPOUND_SPECS[compound].color;
  const isWet = COMPOUND_SPECS[compound].isWet;

  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  // Matte rubber base
  ctx.fillStyle = '#15171c';
  ctx.fillRect(0, 0, size, size);

  // Subtle concentric molded rubber rings
  ctx.strokeStyle = 'rgba(255,255,255,0.04)';
  ctx.lineWidth = 4;
  for (const r of [315, 360, 445, 475]) {
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Iconic Pirelli compound colored dual sidewall arcs
  ctx.strokeStyle = color;
  ctx.lineWidth = 24;
  ctx.lineCap = 'butt';
  ctx.beginPath();
  ctx.arc(cx, cy, 412, -Math.PI * 0.24, Math.PI * 0.24);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(cx, cy, 412, Math.PI * 0.76, Math.PI * 1.24);
  ctx.stroke();

  // Helper to draw crisp curved radial lettering around the sidewall
  const drawArcText = (text: string, radius: number, startAngle: number, stepRad: number, flip = false) => {
    ctx.save();
    ctx.fillStyle = color;
    ctx.font = 'italic 900 56px "Barlow Condensed", "Arial Black", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const total = (text.length - 1) * stepRad;
    for (let i = 0; i < text.length; i++) {
      const ang = startAngle - total / 2 + i * stepRad;
      ctx.save();
      ctx.translate(cx + Math.cos(ang) * radius, cy + Math.sin(ang) * radius);
      ctx.rotate(ang + (flip ? -Math.PI / 2 : Math.PI / 2));
      ctx.fillText(text[i], 0, 0);
      ctx.restore();
    }
    ctx.restore();
  };

  drawArcText('PIRELLI', 408, -Math.PI / 2, 0.145, false);
  drawArcText(isWet ? 'CINTURATO' : 'P ZERO', 408, Math.PI / 2, -0.14, true);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  pirelliCache.set(compound, tex);
  return tex;
}

let cachedCarbonWeave: { map: THREE.CanvasTexture; bump: THREE.CanvasTexture } | null = null;

export function getProCarbonTextures(): { map: THREE.CanvasTexture; bump: THREE.CanvasTexture } {
  if (cachedCarbonWeave) return cachedCarbonWeave;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  drawCarbonPattern(ctx, 256, 256, 1);

  const map = new THREE.CanvasTexture(c);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(8, 14);
  map.colorSpace = THREE.SRGBColorSpace;

  const bump = new THREE.CanvasTexture(c);
  bump.wrapS = THREE.RepeatWrapping;
  bump.wrapT = THREE.RepeatWrapping;
  bump.repeat.set(8, 14);

  cachedCarbonWeave = { map, bump };
  return cachedCarbonWeave;
}
