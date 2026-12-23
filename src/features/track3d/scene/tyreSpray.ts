import * as THREE from 'three';

/**
 * What the tyres and the floor throw up behind a car: the wall of water in the rain and the dust
 * when a wheel leaves the rubbered line. One pool of soft camera-facing puffs, one draw call.
 */

export type SprayKind = 'WATER' | 'DUST';

interface Puff {
  live: boolean;
  dust: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  life: number;
  size: number;
  grow: number;
  alpha: number;
  /** Unit direction of travel of the car that threw it. */
  dx: number;
  dz: number;
}

export interface TyreSpray {
  mesh: THREE.InstancedMesh;
  /**
   * One puff leaving a car. `vx`/`vz` is the car's drawn velocity: the air behind an F1 car drags
   * the water along for a moment before it hangs.
   */
  emit(kind: SprayKind, x: number, y: number, z: number, vx: number, vz: number, strength: number): void;
  step(dt: number, camera: THREE.Camera): void;
  clear(): void;
  dispose(): void;
}

/** How hard a car throws water (0–1): nothing on a damp track or at walking pace. */
export function sprayStrength(wetness01: number, speedKmh: number): number {
  const wet = Math.max(0, Math.min(1, (wetness01 - 0.12) / 0.5));
  const fast = Math.max(0, Math.min(1, (speedKmh - 60) / 200));
  return wet * Math.sqrt(wet) * (0.2 + 0.8 * fast) * (fast > 0 ? 1 : 0);
}

let texture: THREE.CanvasTexture | null = null;
/** Fine mottled mist: many small soft blobs under a round falloff, so it never shows an edge. */
function mistTexture(): THREE.CanvasTexture {
  if (texture) return texture;
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  let seed = 41;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 90; i++) {
    const a = rnd() * Math.PI * 2;
    const d = Math.sqrt(rnd()) * size * 0.34;
    const r = size * (0.05 + rnd() * 0.13);
    const x = size / 2 + Math.cos(a) * d;
    const y = size / 2 + Math.sin(a) * d;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    const k = 0.16 * (1 - d / (size * 0.4));
    g.addColorStop(0, `rgba(255,255,255,${k})`);
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

const WATER = new THREE.Color('#d3dae0');
const DUST = new THREE.Color('#a8957a');

export function createTyreSpray(capacity: number): TyreSpray {
  const puffs: Puff[] = Array.from({ length: capacity }, () => ({
    live: false,
    dust: false,
    x: 0,
    y: 0,
    z: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    age: 0,
    life: 1,
    size: 1,
    grow: 1,
    alpha: 1,
    dx: 0,
    dz: 1,
  }));
  let cursor = 0;
  let liveCount = 0;
  let seed = 90210;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0xffffffff;
  };

  const geometry = new THREE.PlaneGeometry(1, 1);
  const fade = new THREE.InstancedBufferAttribute(new Float32Array(capacity), 1).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('aFade', fade);
  const material = new THREE.MeshBasicMaterial({ map: mistTexture(), transparent: true, depthWrite: false });
  material.name = 'tyre_spray';
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aFade;\nvarying float vFade;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFade = aFade;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vFade;')
      .replace('#include <map_fragment>', '#include <map_fragment>\ndiffuseColor.a *= vFade;');
  };
  const mesh = new THREE.InstancedMesh(geometry, material, capacity);
  mesh.name = 'TyreSpray';
  mesh.frustumCulled = false;
  mesh.visible = false;
  mesh.count = 0;
  mesh.renderOrder = 4;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.setColorAt(0, WATER);

  const pos = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const roll = new THREE.Quaternion();
  const axis = new THREE.Vector3(0, 0, 1);
  const inverseCam = new THREE.Quaternion();
  const travel = new THREE.Vector3();
  const scale = new THREE.Vector3();
  const mat = new THREE.Matrix4();

  return {
    mesh,
    emit(kind, x, y, z, vx, vz, strength) {
      const p = puffs[cursor % capacity];
      cursor++;
      if (!p.live) liveCount++;
      const dust = kind === 'DUST';
      p.live = true;
      p.dust = dust;
      const spread = dust ? 0.5 : 1.1;
      p.x = x + (rnd() - 0.5) * spread;
      p.y = y + rnd() * (dust ? 0.12 : 0.35);
      p.z = z + (rnd() - 0.5) * spread;
      const drag = dust ? 0.22 : 0.42;
      p.vx = vx * drag + (rnd() - 0.5) * 1.8;
      p.vz = vz * drag + (rnd() - 0.5) * 1.8;
      p.vy = dust ? 0.5 + rnd() * 0.7 : 2 + rnd() * 2.6;
      p.age = 0;
      p.life = dust ? 0.6 + rnd() * 0.6 : 0.9 + rnd() * 0.9;
      p.size = dust ? 0.4 + rnd() * 0.3 : 0.9 + rnd() * 0.6;
      p.grow = dust ? 2.2 : 3.6;
      p.alpha = strength * (dust ? 0.55 : 0.46);
      const speed = Math.hypot(vx, vz);
      p.dx = speed > 1 ? vx / speed : 0;
      p.dz = speed > 1 ? vz / speed : 0;
    },
    step(dt, camera) {
      if (liveCount === 0) {
        mesh.visible = false;
        return;
      }
      let n = 0;
      inverseCam.copy(camera.quaternion).invert();
      for (let i = 0; i < capacity; i++) {
        const p = puffs[i];
        if (!p.live) continue;
        p.age += dt;
        if (p.age >= p.life) {
          p.live = false;
          liveCount--;
          continue;
        }
        const slow = Math.exp(-dt * 2.6);
        p.vx *= slow;
        p.vz *= slow;
        p.vy = p.vy * Math.exp(-dt * 2.2) - dt * 0.35;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.z += p.vz * dt;
        const t = p.age / p.life;
        const s = p.size * (1 + t * p.grow);
        pos.set(p.x, p.y + s * 0.36, p.z);
        // A puff right on the lens would white out the picture.
        const near = Math.min(1, Math.max(0, (pos.distanceTo(camera.position) - 2.5) / 9));
        // Water hangs as one long plume behind the car, not as separate balls: each puff is drawn
        // out along the car's path as far as that path runs across the picture.
        let long = 1;
        let angle = i * 2.4 + t * 0.5;
        if (!p.dust) {
          travel.set(p.dx, 0, p.dz).applyQuaternion(inverseCam);
          const across = Math.hypot(travel.x, travel.y);
          long = 1 + 1.9 * across;
          if (across > 0.2) angle = Math.atan2(travel.y, travel.x);
        }
        quat.copy(camera.quaternion).multiply(roll.setFromAxisAngle(axis, angle));
        mesh.setMatrixAt(n, mat.compose(pos, quat, scale.set(s * long, s, 1)));
        mesh.setColorAt(n, p.dust ? DUST : WATER);
        fade.setX(n, p.alpha * Math.min(1, t * 12) * (1 - t) ** 1.4 * near);
        n++;
      }
      mesh.count = n;
      mesh.visible = n > 0;
      mesh.instanceMatrix.needsUpdate = true;
      fade.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    },
    clear() {
      for (const p of puffs) p.live = false;
      liveCount = 0;
      mesh.visible = false;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
      mesh.dispose();
    },
  };
}
