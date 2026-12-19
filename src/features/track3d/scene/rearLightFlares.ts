import * as THREE from 'three';

/**
 * Additive glow sprites for the cars' rear LEDs, in the style of the flare
 * sprites on the vr.ff.com showroom car: one point per car, drawn as a soft
 * radial glow that blends additively, so a lit LED blooms against the road and
 * the spray instead of reading as a flat red patch. Size is in world units and
 * shrinks with distance, like the car itself.
 */

let glowTexture: THREE.CanvasTexture | null = null;
/** Soft radial glow: a hot core and a wide halo, like a flare around a small bright source. */
function getGlowTexture(): THREE.CanvasTexture {
  if (glowTexture) return glowTexture;
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.12, 'rgba(255,255,255,0.85)');
  g.addColorStop(0.35, 'rgba(255,255,255,0.22)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  glowTexture = new THREE.CanvasTexture(canvas);
  glowTexture.colorSpace = THREE.SRGBColorSpace;
  return glowTexture;
}

export interface RearLightFlares {
  points: THREE.Points;
  /** Write one flare; call `commit(count)` after the last one. */
  set(index: number, x: number, y: number, z: number, color: THREE.Color, intensity: number): void;
  commit(count: number): void;
  dispose(): void;
}

export function createRearLightFlares(capacity: number, sizeWorld = 0.9): RearLightFlares {
  const positions = new Float32Array(capacity * 3);
  // Colour already multiplied by intensity: with additive blending that is the brightness.
  const colors = new Float32Array(capacity * 3);
  const geometry = new THREE.BufferGeometry();
  const posAttr = new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage);
  const colAttr = new THREE.BufferAttribute(colors, 3).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('position', posAttr);
  geometry.setAttribute('color', colAttr);
  geometry.setDrawRange(0, 0);

  const material = new THREE.PointsMaterial({
    size: sizeWorld,
    sizeAttenuation: true,
    map: getGlowTexture(),
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    // Depth-tested (unlike the showroom flares) so a car in front hides the glow behind it.
    depthTest: true,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  });

  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  points.renderOrder = 5;
  points.userData.cleanSkip = true;

  return {
    points,
    set(index, x, y, z, color, intensity) {
      if (index >= capacity) return;
      positions[index * 3] = x;
      positions[index * 3 + 1] = y;
      positions[index * 3 + 2] = z;
      colors[index * 3] = color.r * intensity;
      colors[index * 3 + 1] = color.g * intensity;
      colors[index * 3 + 2] = color.b * intensity;
    },
    commit(count) {
      const n = Math.min(capacity, count);
      geometry.setDrawRange(0, n);
      points.visible = n > 0;
      if (n === 0) return;
      posAttr.needsUpdate = true;
      colAttr.needsUpdate = true;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}

export function rearLightIntensity(opts: {
  wetness: number;
  /** Longitudinal acceleration (m/s²); negative when braking. */
  longAccel: number;
  timeSec: number;
  phase: number;
}): number {
  const { wetness, longAccel, timeSec, phase } = opts;
  if (wetness > 20) {
    // Rain light: steady with the regulation 4 Hz flash on top.
    const flash = Math.sin(timeSec * Math.PI * 8 + phase) > 0 ? 1 : 0.45;
    return Math.min(1, 0.55 + wetness / 200) * flash;
  }
  if (longAccel < -14) {
    const blink = Math.sin(timeSec * Math.PI * 8 + phase) > 0 ? 1 : 0;
    return 0.85 * blink * Math.min(1, (-longAccel - 14) / 12);
  }
  return 0;
}
