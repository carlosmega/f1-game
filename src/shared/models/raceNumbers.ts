import * as THREE from 'three';
import type { DriverDefinition } from '../../domain/types';

/**
 * The team car models come with one driver's number and name printed on a sheet of their own.
 * This redraws that sheet for whoever is at the wheel, so team mates can be told apart.
 */
type NumberedDriver = Pick<DriverDefinition, 'id' | 'name' | 'number'>;

/** x, y, width, height on the sheet, in shares of its size. */
type Box = readonly [number, number, number, number];

interface Lettering {
  text: 'number' | 'first' | 'last' | 'full';
  /** Area wiped before printing. */
  wipe: Box;
  /** Area the new text fills. */
  box: Box;
  align: 'center' | 'right';
  font: string;
  color: string;
  /** Outlined digits: width of the line, as a share of the text's height. */
  outline?: number;
  /** Colour of a contour around the text. */
  contour?: string;
  /** Paint left behind the text, instead of bare bodywork. */
  ground?: string;
  upper?: boolean;
}

export interface NumberSheet {
  /** Whose number and name the model already carries. */
  number: number;
  name: string;
  letterings: readonly Lettering[];
}

const SLANTED = 'italic 900 100px "Arial Black", Arial, Helvetica, sans-serif';
const ROUND = 'bold 100px Arial, Helvetica, sans-serif';
const WHITE = '#dfe3e0';
const INK = '#0f1411';

export const NUMBER_SHEETS: Readonly<Record<string, NumberSheet>> = {
  redbull: {
    number: 3,
    name: 'Verstappen',
    letterings: [
      { text: 'last', wipe: [0.1, 0.07, 0.8, 0.12], box: [0.14, 0.095, 0.72, 0.072], align: 'center', font: ROUND, color: '#b9bcbf', upper: true },
      { text: 'full', wipe: [0.1, 0.23, 0.8, 0.13], box: [0.13, 0.262, 0.74, 0.075], align: 'center', font: ROUND, color: '#e6e4e4', upper: true },
      { text: 'number', wipe: [0.3, 0.5, 0.4, 0.46], box: [0.31, 0.56, 0.38, 0.34], align: 'center', font: SLANTED, color: '#dd2027', contour: '#eceaec' },
    ],
  },
  ferrari: {
    number: 44,
    name: 'Hamilton',
    letterings: [
      { text: 'number', wipe: [0.09, 0.46, 0.78, 0.42], box: [0.12, 0.49, 0.71, 0.36], align: 'center', font: SLANTED, color: WHITE },
      { text: 'number', wipe: [0.73, 0.03, 0.21, 0.13], box: [0.75, 0.055, 0.165, 0.088], align: 'center', font: SLANTED, color: WHITE },
      { text: 'first', wipe: [0.03, 0.165, 0.43, 0.055], box: [0.05, 0.179, 0.385, 0.04], align: 'right', font: SLANTED, color: WHITE, upper: true },
      { text: 'last', wipe: [0.03, 0.22, 0.43, 0.07], box: [0.05, 0.231, 0.397, 0.039], align: 'right', font: SLANTED, color: WHITE, upper: true },
      { text: 'first', wipe: [0.54, 0.165, 0.45, 0.055], box: [0.557, 0.179, 0.385, 0.04], align: 'right', font: SLANTED, color: WHITE, upper: true },
      { text: 'last', wipe: [0.54, 0.22, 0.45, 0.07], box: [0.557, 0.231, 0.397, 0.039], align: 'right', font: SLANTED, color: WHITE, upper: true },
    ],
  },
  mercedes: {
    number: 63,
    name: 'Russell',
    letterings: [
      { text: 'number', wipe: [0.04, 0.36, 0.43, 0.6], box: [0.06, 0.4, 0.38, 0.51], align: 'center', font: ROUND, color: INK, outline: 0.075 },
      { text: 'number', wipe: [0.53, 0.36, 0.45, 0.6], box: [0.56, 0.4, 0.38, 0.51], align: 'center', font: ROUND, color: '#6fb0cf', outline: 0.075 },
      { text: 'first', wipe: [0.06, 0.01, 0.4, 0.23], box: [0.1, 0.045, 0.31, 0.14], align: 'center', font: ROUND, color: '#e6e4e4' },
      { text: 'first', wipe: [0.68, 0.04, 0.17, 0.17], box: [0.695, 0.09, 0.145, 0.07], align: 'center', font: ROUND, color: '#e6e4e4', ground: INK },
      { text: 'number', wipe: [0.85, 0.04, 0.1, 0.17], box: [0.866, 0.09, 0.06, 0.075], align: 'center', font: ROUND, color: '#e6e4e4', outline: 0.075, ground: INK },
    ],
  },
};

export const isNumberMaterial = (name: string): boolean => /number/i.test(name);

/** Whether the model's own print is already right for this driver. */
export function carriesOwnPrint(sheet: NumberSheet, driver: NumberedDriver): boolean {
  return driver.number === sheet.number && driver.name.toLowerCase().includes(sheet.name.toLowerCase());
}

/** What to print in place of one of the sheet's texts. */
export function letteringText(kind: Lettering['text'], driver: NumberedDriver): string {
  if (kind === 'number') return String(driver.number);
  if (kind === 'full') return driver.name.trim();
  const words = driver.name.trim().split(/\s+/);
  if (kind === 'first') return words.length > 1 ? words[0] : '';
  return words.length > 1 ? words.slice(1).join(' ') : words[0];
}

function printText(ctx: CanvasRenderingContext2D, l: Lettering, text: string, w: number, h: number, top: number): void {
  const [bx, by, bw, bh] = [l.box[0] * w, top + l.box[1] * h, l.box[2] * w, l.box[3] * h];
  ctx.font = l.font;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  // Capitals and digits set the height, so a "g" does not shrink the rest of the name.
  const m = ctx.measureText(text);
  const cap = ctx.measureText(l.text === 'number' ? text : 'H').actualBoundingBoxAscent || 72;
  const left = m.actualBoundingBoxLeft || 0;
  const width = Math.max(1, left + (m.actualBoundingBoxRight || m.width));
  const line = (l.outline ?? (l.contour ? 0.16 : 0)) * cap;
  const scale = Math.min(bh / (cap + line), bw / (width + line));
  ctx.save();
  const spare = bw - (width + line) * scale;
  ctx.translate(bx + (l.align === 'right' ? spare : spare / 2), by + (bh + (cap - line) * scale) / 2);
  ctx.scale(scale, scale);
  ctx.translate(left + line / 2, 0);
  if (l.outline) {
    ctx.lineWidth = line;
    ctx.lineJoin = 'round';
    ctx.strokeStyle = l.color;
    ctx.strokeText(text, 0, 0);
  } else {
    if (l.contour) {
      ctx.lineWidth = line;
      ctx.lineJoin = 'round';
      ctx.strokeStyle = l.contour;
      ctx.strokeText(text, 0, 0);
    }
    ctx.fillStyle = l.color;
    ctx.fillText(text, 0, 0);
  }
  ctx.restore();
}

/** One sheet per driver, stacked from the top. Null when the model's image cannot be read. */
export function drawNumberSheets(
  source: THREE.Texture,
  sheet: NumberSheet,
  drivers: ReadonlyArray<NumberedDriver>
): THREE.CanvasTexture | null {
  const image = source.image as (CanvasImageSource & { width: number; height: number }) | null;
  if (!image || !(image.width > 0) || drivers.length === 0) return null;
  const { width: w, height: h } = image;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h * drivers.length;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  drivers.forEach((driver, row) => {
    const top = row * h;
    ctx.drawImage(image, 0, top);
    if (carriesOwnPrint(sheet, driver)) return;
    for (const l of sheet.letterings) {
      const area = [l.wipe[0] * w, top + l.wipe[1] * h, l.wipe[2] * w, l.wipe[3] * h] as const;
      if (l.ground) {
        ctx.fillStyle = l.ground;
        ctx.fillRect(...area);
      } else {
        ctx.clearRect(...area);
      }
    }
    for (const l of sheet.letterings) {
      const text = letteringText(l.text, driver);
      if (text) printText(ctx, l, l.upper ? text.toUpperCase() : text, w, h, top);
    }
  });
  const tex = new THREE.CanvasTexture(canvas);
  tex.flipY = source.flipY;
  tex.colorSpace = source.colorSpace;
  tex.wrapS = source.wrapS;
  tex.wrapT = source.wrapT;
  return tex;
}

/** The whole tile of a repeating texture that a mesh's `v` coordinates fall in. */
export function sheetTile(uv: { count: number; getY(i: number): number }): number {
  let sum = 0;
  for (let i = 0; i < uv.count; i++) sum += uv.getY(i);
  return Math.floor(sum / Math.max(1, uv.count));
}

/**
 * Makes instanced meshes pick their row of stacked sheets from the first value of `attribute`.
 * `tile` is where the model's own coordinates start (see `sheetTile`).
 */
export function pickSheetPerInstance(mat: THREE.Material, attribute: string, rows: number, tile: number): void {
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nattribute vec2 ${attribute};`)
      .replace(
        '#include <uv_vertex>',
        `#include <uv_vertex>\n#ifdef USE_MAP\nvMapUv.y = (vMapUv.y - (${tile.toFixed(1)}) + ${attribute}.x) / ${rows.toFixed(1)};\n#endif`
      );
  };
  mat.customProgramCacheKey = () => `number-sheet-${rows}-${tile}`;
}
