import { useFrame } from '@react-three/fiber';
import { useMemo, useRef } from 'react';
import * as THREE from 'three';

/**
 * Pooled GPU-instanced titanium sparks & tire/engine smoke plumes for on-track incidents:
 * - CONTACT / CRASH: bright orange-gold sparks spraying off the floor/wings
 * - LOCKUP / SPIN: white locked-wheel tyre smoke & gravel dust
 * - CRASH (DNF parked): steady grey-white engine/brake smoke plume rising from the retired car
 *
 * Zero per-frame heap allocations; trims `count` to active particles so idle cost is zero.
 */

const MAX_SPARKS = 480;
const MAX_SMOKE = 340;

interface Particle {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  life: number;
  size: number;
  /** How thick a smoke puff is, 0..1. */
  density: number;
  /** Height of the road under it, where sparks bounce. */
  floor: number;
}

export interface IncidentEffectsHandle {
  /**
   * `carVx`/`carVz` are the car's drawn velocity: sparks and smoke keep part of it (as in
   * HexGL), so they streak along with the car instead of being left behind at once.
   */
  emitSparks: (x: number, y: number, z: number, count: number, carVx?: number, carVz?: number) => void;
  /** Low, fast, backward-streaming titanium plank sparks off the rear floor/diffuser. */
  emitPlankSparks: (
    x: number,
    y: number,
    z: number,
    backX: number,
    backZ: number,
    count: number,
    carVx?: number,
    carVz?: number
  ) => void;
  emitSmoke: (
    x: number,
    y: number,
    z: number,
    count: number,
    dark?: boolean,
    carVx?: number,
    carVz?: number
  ) => void;
  /** One puff of the smoke a spinning rear tyre throws up as the car leaves the grid. */
  emitLaunchSmoke: (x: number, y: number, z: number, carVx: number, carVz: number, amount: number) => void;
  /** This frame's share of the white smoke streaming off a locked front wheel. */
  emitLockupSmoke: (x: number, y: number, z: number, carVx: number, carVz: number, dt: number) => void;
}

/** Share of the car's velocity a spark keeps as it leaves (HexGL keeps 70 %). */
const SPARK_INHERIT = 0.7;
/** Smoke is light and is stopped by the air almost at once. */
const SMOKE_INHERIT = 0.25;

let smokeTexture: THREE.CanvasTexture | null = null;
/** One soft, slightly lumpy puff: overlapping blobs that fade to nothing at the edge. */
function getSmokeTexture(): THREE.CanvasTexture {
  if (smokeTexture) return smokeTexture;
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  for (let i = 0; i < 11; i++) {
    const angle = i * 2.4;
    const off = i === 0 ? 0 : size * (0.1 + (i % 3) * 0.055);
    const r = i === 0 ? size * 0.44 : size * (0.16 + (i % 4) * 0.025);
    const x = size / 2 + Math.cos(angle) * off;
    const y = size / 2 + Math.sin(angle) * off;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, `rgba(255,255,255,${i === 0 ? 0.5 : 0.24})`);
    g.addColorStop(0.5, `rgba(255,255,255,${i === 0 ? 0.22 : 0.1})`);
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  }
  smokeTexture = new THREE.CanvasTexture(canvas);
  smokeTexture.colorSpace = THREE.SRGBColorSpace;
  return smokeTexture;
}

/** Per-puff opacity: the instance colour has no alpha of its own. */
function addInstanceFade(shader: THREE.WebGLProgramParametersWithUniforms): void {
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nattribute float aFade;\nvarying float vFade;')
    .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFade = aFade;');
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\nvarying float vFade;')
    .replace('#include <map_fragment>', '#include <map_fragment>\ndiffuseColor.a *= vFade;');
}

function makePool(size: number): Particle[] {
  return Array.from({ length: size }, () => ({
    active: false,
    density: 1,
    x: 0,
    y: 0,
    z: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    age: 0,
    life: 0.5,
    size: 0.1,
    floor: 0,
  }));
}

export function IncidentEffects({
  handleRef,
}: {
  handleRef: React.MutableRefObject<IncidentEffectsHandle | null>;
}) {
  const sparkMeshRef = useRef<THREE.InstancedMesh | null>(null);
  const smokeMeshRef = useRef<THREE.InstancedMesh | null>(null);

  const sparksRef = useRef<Particle[]>(makePool(MAX_SPARKS));
  const smokeRef = useRef<Particle[]>(makePool(MAX_SMOKE));
  const sparkCursor = useRef(0);
  const smokeCursor = useRef(0);
  const seedRef = useRef(1337);

  const nextRand = () => {
    seedRef.current = (seedRef.current * 1664525 + 1013904223) >>> 0;
    return seedRef.current / 0xffffffff;
  };

  handleRef.current = {
    emitSparks(x, y, z, count, carVx = 0, carVz = 0) {
      const pool = sparksRef.current;
      for (let i = 0; i < count; i++) {
        const p = pool[sparkCursor.current % MAX_SPARKS];
        sparkCursor.current++;
        const ang = nextRand() * Math.PI * 2;
        const spd = 2.5 + nextRand() * 7.5;
        p.active = true;
        p.x = x + (nextRand() - 0.5) * 0.6;
        p.y = y + 0.05 + nextRand() * 0.2;
        p.floor = y - 0.08;
        p.z = z + (nextRand() - 0.5) * 0.6;
        p.vx = Math.cos(ang) * spd + carVx * SPARK_INHERIT;
        p.vy = 1.8 + nextRand() * 4.2;
        p.vz = Math.sin(ang) * spd + carVz * SPARK_INHERIT;
        p.age = 0;
        p.life = 0.25 + nextRand() * 0.4;
        p.size = 0.008 + nextRand() * 0.009;
      }
    },
    emitPlankSparks(x, y, z, backX, backZ, count, carVx = 0, carVz = 0) {
      const pool = sparksRef.current;
      const sideX = -backZ;
      const sideZ = backX;
      for (let i = 0; i < count; i++) {
        const p = pool[sparkCursor.current % MAX_SPARKS];
        sparkCursor.current++;
        const streamSpd = 9.5 + nextRand() * 9.5;
        const spread = (nextRand() - 0.5) * 3;
        p.active = true;
        p.x = x + sideX * (nextRand() - 0.5) * 0.48;
        p.y = y + 0.02 + nextRand() * 0.05;
        p.floor = y + 0.03;
        p.z = z + sideZ * (nextRand() - 0.5) * 0.48;
        p.vx = backX * streamSpd + sideX * spread + carVx * SPARK_INHERIT;
        p.vy = 0.3 + nextRand() * nextRand() * 3.4;
        p.vz = backZ * streamSpd + sideZ * spread + carVz * SPARK_INHERIT;
        p.age = 0;
        p.life = 0.18 + nextRand() * 0.42;
        p.size = 0.006 + nextRand() * 0.008;
      }
    },
    emitSmoke(x, y, z, count, dark = false, carVx = 0, carVz = 0) {
      const pool = smokeRef.current;
      for (let i = 0; i < count; i++) {
        const p = pool[smokeCursor.current % MAX_SMOKE];
        smokeCursor.current++;
        const ang = nextRand() * Math.PI * 2;
        const spd = 0.4 + nextRand() * 1.4;
        p.active = true;
        p.x = x + (nextRand() - 0.5) * 0.8;
        p.y = y + 0.15 + nextRand() * 0.3;
        p.z = z + (nextRand() - 0.5) * 0.8;
        p.vx = Math.cos(ang) * spd + carVx * SMOKE_INHERIT;
        p.vy = (dark ? 1.4 : 0.9) + nextRand() * 1.3;
        p.vz = Math.sin(ang) * spd + carVz * SMOKE_INHERIT;
        p.age = 0;
        p.life = (dark ? 1.5 : 0.95) + nextRand() * 0.9;
        p.size = (dark ? 0.42 : 0.34) + nextRand() * 0.35;
        p.density = 1;
      }
    },
    emitLaunchSmoke(x, y, z, carVx, carVz, amount) {
      const p = smokeRef.current[smokeCursor.current % MAX_SMOKE];
      smokeCursor.current++;
      p.active = true;
      p.x = x + (nextRand() - 0.5) * 0.3;
      p.y = y + 0.08 + nextRand() * 0.12;
      p.z = z + (nextRand() - 0.5) * 0.3;
      // Thrown back off the tread, then it hangs over the grid slot while the car leaves.
      p.vx = -carVx * 0.12 + (nextRand() - 0.5) * 1.1;
      p.vy = 0.5 + nextRand() * 0.8;
      p.vz = -carVz * 0.12 + (nextRand() - 0.5) * 1.1;
      p.age = 0;
      p.life = 0.7 + nextRand() * 0.7;
      p.size = 0.3 + nextRand() * 0.3;
      p.density = 0.2 + 0.3 * amount;
    },
    emitLockupSmoke(x, y, z, carVx, carVz, dt) {
      const pool = smokeRef.current;
      // Evenly along the stretch covered since the last frame, whatever the frame rate.
      const n = Math.min(6, Math.max(1, Math.round((Math.hypot(carVx, carVz) * dt) / 0.24)));
      for (let i = 0; i < n; i++) {
        const p = pool[smokeCursor.current % MAX_SMOKE];
        smokeCursor.current++;
        const back = ((i + nextRand()) / n) * dt;
        p.active = true;
        p.x = x - carVx * back + (nextRand() - 0.5) * 0.16;
        p.y = y + 0.05 + nextRand() * 0.1;
        p.z = z - carVz * back + (nextRand() - 0.5) * 0.16;
        // Dragged along in the tyre's wake at first, then left behind.
        const drag = 0.3 + nextRand() * 0.25;
        p.vx = carVx * drag + (nextRand() - 0.5) * 1.2;
        p.vy = 0.35 + nextRand() * 0.6;
        p.vz = carVz * drag + (nextRand() - 0.5) * 1.2;
        p.age = 0;
        p.life = 0.3 + nextRand() * 0.5;
        p.size = 0.17 + nextRand() * 0.2;
        // Many thin puffs that overlap read as one plume, not as a string of beads.
        p.density = 0.42;
      }
    },
  };

  const dummy = useMemo(() => new THREE.Object3D(), []);
  const colorTmp = useMemo(() => new THREE.Color(), []);
  const smokeMap = useMemo(() => getSmokeTexture(), []);
  const roll = useMemo(() => new THREE.Quaternion(), []);
  const zAxis = useMemo(() => new THREE.Vector3(0, 0, 1), []);
  const sparkDir = useMemo(() => new THREE.Vector3(), []);

  useFrame(({ camera }, delta) => {
    const dt = Math.min(0.05, delta);

    const sparkMesh = sparkMeshRef.current;
    if (sparkMesh) {
      const pool = sparksRef.current;
      let count = 0;
      for (let i = 0; i < MAX_SPARKS; i++) {
        const p = pool[i];
        if (!p.active) continue;
        p.age += dt;
        if (p.age >= p.life) {
          p.active = false;
          continue;
        }
        p.vy -= 12.5 * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        if (p.y < p.floor) {
          p.y = p.floor;
          p.vy = Math.abs(p.vy) * 0.45;
        }
        p.z += p.vz * dt;
        const fade = 1 - p.age / p.life;
        // A hot grain is a point; what the eye (and the camera) sees is its streak.
        const speed = Math.hypot(p.vx, p.vy, p.vz);
        dummy.position.set(p.x, p.y, p.z);
        dummy.quaternion.setFromUnitVectors(zAxis, sparkDir.set(p.vx, p.vy, p.vz).divideScalar(Math.max(0.01, speed)));
        dummy.scale.set(p.size, p.size, Math.min(0.75, 0.05 + speed * 0.017) * (0.35 + 0.65 * fade));
        dummy.updateMatrix();
        sparkMesh.setMatrixAt(count, dummy.matrix);
        // Bright orange as it leaves, then a dull red.
        colorTmp.setRGB(0.5 + 3.1 * fade, 0.03 + 0.36 * fade * fade, 0.07 * fade ** 4);
        sparkMesh.setColorAt(count, colorTmp);
        count++;
      }
      sparkMesh.count = count;
      sparkMesh.visible = count > 0;
      if (count > 0) {
        sparkMesh.instanceMatrix.needsUpdate = true;
        if (sparkMesh.instanceColor) sparkMesh.instanceColor.needsUpdate = true;
      }
    }

    const smokeMesh = smokeMeshRef.current;
    if (smokeMesh) {
      const pool = smokeRef.current;
      const fadeAttr = smokeMesh.geometry.getAttribute('aFade') as THREE.InstancedBufferAttribute;
      let count = 0;
      for (let i = 0; i < MAX_SMOKE; i++) {
        const p = pool[i];
        if (!p.active) continue;
        p.age += dt;
        if (p.age >= p.life) {
          p.active = false;
          continue;
        }
        p.vx *= 1 - dt * 1.4;
        p.vz *= 1 - dt * 1.4;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.z += p.vz * dt;
        const t = p.age / p.life;
        const scale = p.size * (1.7 + t * 4.4);
        dummy.position.set(p.x, p.y, p.z);
        // Always faces the camera, each puff turned its own way and rolling slowly.
        dummy.quaternion.copy(camera.quaternion).multiply(roll.setFromAxisAngle(zAxis, i * 1.9 + t * 0.7));
        dummy.scale.set(scale, scale, 1);
        dummy.updateMatrix();
        smokeMesh.setMatrixAt(count, dummy.matrix);
        fadeAttr.setX(count, Math.min(1, t * 9) * (1 - t) ** 1.3 * p.density);
        const shade = 0.86 - t * 0.2;
        colorTmp.setRGB(shade, shade, shade);
        smokeMesh.setColorAt(count, colorTmp);
        count++;
      }
      smokeMesh.count = count;
      smokeMesh.visible = count > 0;
      if (count > 0) {
        smokeMesh.instanceMatrix.needsUpdate = true;
        fadeAttr.needsUpdate = true;
        if (smokeMesh.instanceColor) smokeMesh.instanceColor.needsUpdate = true;
      }
    }
  });

  return (
    <group>
      <instancedMesh
        ref={sparkMeshRef}
        args={[undefined, undefined, MAX_SPARKS]}
        frustumCulled={false}
        visible={false}
      >
        <boxGeometry args={[1, 1, 1]} />
        <meshBasicMaterial
          color="#ffffff"
          toneMapped={false}
          transparent
          depthWrite={false}
          blending={THREE.AdditiveBlending}
          fog={false}
        />
      </instancedMesh>
      <instancedMesh
        ref={smokeMeshRef}
        args={[undefined, undefined, MAX_SMOKE]}
        frustumCulled={false}
        visible={false}
      >
        <planeGeometry args={[1, 1]}>
          <instancedBufferAttribute attach="attributes-aFade" args={[new Float32Array(MAX_SMOKE), 1]} />
        </planeGeometry>
        <meshBasicMaterial
          map={smokeMap}
          color="#e2e8f0"
          transparent
          opacity={0.9}
          depthWrite={false}
          onBeforeCompile={addInstanceFade}
        />
      </instancedMesh>
    </group>
  );
}
