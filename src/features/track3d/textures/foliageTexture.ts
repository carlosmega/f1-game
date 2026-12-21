import * as THREE from 'three';
import { FOLIAGE_CELLS, seededRandom } from '../geometry/vegetation';

/**
 * Mip chain for alpha-tested foliage. Plain mipmapping averages the leaves away, so distant
 * trees go bald; here every level's alpha is rescaled to keep the coverage of level 0, and
 * colour is averaged weighted by alpha so transparent texels never bleed in.
 */
export function buildCoverageMips(
  base: Uint8ClampedArray | Uint8Array,
  size: number,
  alphaRef: number
): Array<{ data: Uint8Array; width: number; height: number }> {
  const coverage = (d: Float32Array, scale: number) => {
    let hits = 0;
    for (let i = 3; i < d.length; i += 4) if (d[i] * scale > alphaRef) hits++;
    return hits / (d.length / 4);
  };
  const toBytes = (d: Float32Array) => {
    const out = new Uint8Array(d.length);
    for (let i = 0; i < d.length; i++) out[i] = Math.max(0, Math.min(255, Math.round(d[i] * 255)));
    return out;
  };

  let level = new Float32Array(base.length);
  for (let i = 0; i < base.length; i++) level[i] = base[i] / 255;
  const target = coverage(level, 1);
  const mips = [{ data: toBytes(level), width: size, height: size }];
  let w = size;
  while (w > 1) {
    const nw = w >> 1;
    const next = new Float32Array(nw * nw * 4);
    for (let y = 0; y < nw; y++) {
      for (let x = 0; x < nw; x++) {
        let r = 0;
        let g = 0;
        let b = 0;
        let a = 0;
        for (const [ox, oy] of [[0, 0], [1, 0], [0, 1], [1, 1]] as const) {
          const i = ((y * 2 + oy) * w + x * 2 + ox) * 4;
          const wa = level[i + 3] + 0.004;
          r += level[i] * wa;
          g += level[i + 1] * wa;
          b += level[i + 2] * wa;
          a += level[i + 3];
        }
        const o = (y * nw + x) * 4;
        const sum = a + 0.016;
        next[o] = r / sum;
        next[o + 1] = g / sum;
        next[o + 2] = b / sum;
        next[o + 3] = a / 4;
      }
    }
    // Binary search the alpha gain that restores level 0's coverage (tiny levels: leave them).
    const scaled = next.slice();
    if (nw >= 8) {
      let lo = 0.5;
      let hi = 6;
      for (let i = 0; i < 12; i++) {
        const mid = (lo + hi) / 2;
        if (coverage(next, mid) < target) lo = mid;
        else hi = mid;
      }
      // A touch over the threshold, so rounding to bytes does not drop texels sitting on it.
      for (let i = 3; i < scaled.length; i += 4) scaled[i] = Math.min(1, scaled[i] * hi * 1.01);
    } else {
      for (let i = 3; i < scaled.length; i += 4) scaled[i] = Math.max(scaled[i], alphaRef + 0.1);
    }
    mips.push({ data: toBytes(scaled), width: nw, height: nw });
    level = next;
    w = nw;
  }
  return mips;
}

let cached: THREE.DataTexture | null = null;

export const FOLIAGE_ALPHA_TEST = 0.42;

/** Leaf-cluster atlas painted once: two broadleaf clusters, one needle spray and bark. */
export function getFoliageAtlas(anisotropy: number): THREE.DataTexture {
  if (cached) return cached;
  const size = 1024;
  const half = size / 2;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  const rnd = seededRandom(4242);

  // Atlas v runs upwards; canvas y runs down and DataTexture row 0 is v = 0, so cells are
  // addressed directly in (u, v) and the pixel rows are used as they are.
  const cellOrigin = (k: keyof typeof FOLIAGE_CELLS): [number, number] => [
    FOLIAGE_CELLS[k][0] * size,
    FOLIAGE_CELLS[k][1] * size,
  ];

  const leafCluster = (k: 'leafA' | 'leafB', leaves: number, leafLen: number, lobes: number) => {
    const [ox, oy] = cellOrigin(k);
    ctx.save();
    ctx.beginPath();
    ctx.rect(ox, oy, half, half);
    ctx.clip();
    ctx.translate(ox + half / 2, oy + half / 2);
    // Twigs first, leaves on top from dark (inside) to light (outside).
    ctx.strokeStyle = 'rgb(74, 60, 42)';
    for (let i = 0; i < 9; i++) {
      const a = rnd() * Math.PI * 2;
      ctx.lineWidth = 3 + rnd() * 3;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.quadraticCurveTo(Math.cos(a) * 60, Math.sin(a) * 60, Math.cos(a + 0.4) * 165, Math.sin(a + 0.4) * 165);
      ctx.stroke();
    }
    for (let i = 0; i < leaves; i++) {
      const t = i / leaves;
      const a = rnd() * Math.PI * 2;
      const edge = 0.8 + 0.2 * Math.sin(a * lobes + (k === 'leafA' ? 0 : 1.7));
      const r = Math.sqrt(rnd()) * 218 * edge;
      const light = 0.5 + t * 0.42 + rnd() * 0.16;
      const warm = rnd() * 26;
      ctx.fillStyle = `rgb(${Math.round((178 + warm) * light)}, ${Math.round(208 * light)}, ${Math.round((140 - warm) * light)})`;
      ctx.save();
      ctx.translate(Math.cos(a) * r, Math.sin(a) * r);
      ctx.rotate(a + (rnd() - 0.5) * 2.4);
      const L = leafLen * (0.7 + rnd() * 0.6);
      ctx.beginPath();
      ctx.moveTo(-L, 0);
      ctx.quadraticCurveTo(0, -L * 0.62, L, 0);
      ctx.quadraticCurveTo(0, L * 0.62, -L, 0);
      ctx.fill();
      // Midrib highlight
      ctx.strokeStyle = `rgba(235, 245, 200, ${0.12 + 0.2 * light})`;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(-L * 0.8, 0);
      ctx.lineTo(L * 0.8, 0);
      ctx.stroke();
      ctx.restore();
    }
    ctx.restore();
  };
  leafCluster('leafA', 430, 17, 5);
  leafCluster('leafB', 560, 13, 7);

  // Needle spray: a drooping fir branch, tip down the middle, with side twigs.
  {
    const [ox, oy] = cellOrigin('needle');
    ctx.save();
    ctx.beginPath();
    ctx.rect(ox, oy, half, half);
    ctx.clip();
    for (let layer = 0; layer < 3; layer++) {
      for (let i = 0; i < 26; i++) {
        const t = i / 26;
        const side = i % 2 === 0 ? -1 : 1;
        const baseX = ox + half / 2 + (rnd() - 0.5) * 60;
        const baseY = oy + 40 + t * 390;
        const len = (70 + Math.sin(t * Math.PI) * 175) * (0.75 + rnd() * 0.35);
        const droop = -(26 + rnd() * 46);
        const light = 0.42 + layer * 0.17 + rnd() * 0.16;
        for (let nIdx = 0; nIdx < 42; nIdx++) {
          const nt = nIdx / 42;
          const px = baseX + side * len * nt;
          const py = baseY + droop * nt * nt;
          const nl = 24 * (1 - nt * 0.45);
          ctx.strokeStyle = `rgb(${Math.round(150 * light)}, ${Math.round(196 * light)}, ${Math.round(142 * light)})`;
          ctx.lineWidth = 3.2;
          for (const up of [-1, 1]) {
            ctx.beginPath();
            ctx.moveTo(px, py);
            ctx.lineTo(px + side * nl * 0.6, py + up * nl * 0.7);
            ctx.stroke();
          }
        }
      }
    }
    ctx.restore();
  }

  // Bark: opaque, vertical furrows. The brown is pre-divided by the green leaf tint average.
  {
    const [ox, oy] = cellOrigin('bark');
    ctx.fillStyle = 'rgb(150, 122, 116)';
    ctx.fillRect(ox, oy, half, half);
    for (let i = 0; i < 900; i++) {
      const g = rnd();
      ctx.fillStyle = g > 0.55 ? 'rgba(196, 168, 160, 0.35)' : 'rgba(62, 46, 44, 0.4)';
      ctx.fillRect(ox + rnd() * half, oy + rnd() * half, 2 + rnd() * 7, 24 + rnd() * 90);
    }
  }

  const img = ctx.getImageData(0, 0, size, size).data;
  // Transparent texels still get filtered in: give them the mean leaf colour, not black.
  for (let i = 0; i < img.length; i += 4) {
    if (img[i + 3] < 40) {
      img[i] = 118;
      img[i + 1] = 142;
      img[i + 2] = 88;
    }
  }
  const mips = buildCoverageMips(img, size, FOLIAGE_ALPHA_TEST);
  const tex = new THREE.DataTexture(mips[0].data, size, size, THREE.RGBAFormat);
  tex.mipmaps = mips as unknown as typeof tex.mipmaps;
  tex.generateMipmaps = false;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = Math.min(4, anisotropy);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  cached = tex;
  return tex;
}
