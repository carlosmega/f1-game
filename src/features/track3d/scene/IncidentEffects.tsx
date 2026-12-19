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

const MAX_SPARKS = 220;
const MAX_SMOKE = 150;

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
  /** Brief white tyre-smoke puff from a front-wheel lock-up under heavy braking. */
  emitLockupPuff: (x: number, y: number, z: number, backX: number, backZ: number) => void;
}

/** Share of the car's velocity a spark keeps as it leaves (HexGL keeps 70 %). */
const SPARK_INHERIT = 0.7;
/** Smoke is light and is stopped by the air almost at once. */
const SMOKE_INHERIT = 0.25;

function makePool(size: number): Particle[] {
  return Array.from({ length: size }, () => ({
    active: false,
    x: 0,
    y: 0,
    z: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    age: 0,
    life: 0.5,
    size: 0.1,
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
        p.y = y + 0.12 + nextRand() * 0.25;
        p.z = z + (nextRand() - 0.5) * 0.6;
        p.vx = Math.cos(ang) * spd + carVx * SPARK_INHERIT;
        p.vy = 1.8 + nextRand() * 4.2;
        p.vz = Math.sin(ang) * spd + carVz * SPARK_INHERIT;
        p.age = 0;
        p.life = 0.25 + nextRand() * 0.4;
        p.size = 0.08 + nextRand() * 0.08;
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
        const spread = (nextRand() - 0.5) * 2.2;
        p.active = true;
        p.x = x + sideX * (nextRand() - 0.5) * 0.48;
        p.y = y + 0.06 + nextRand() * 0.09;
        p.z = z + sideZ * (nextRand() - 0.5) * 0.48;
        p.vx = backX * streamSpd + sideX * spread + carVx * SPARK_INHERIT;
        p.vy = 0.35 + nextRand() * 1.25;
        p.vz = backZ * streamSpd + sideZ * spread + carVz * SPARK_INHERIT;
        p.age = 0;
        p.life = 0.16 + nextRand() * 0.18;
        p.size = 0.055 + nextRand() * 0.045;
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
      }
    },
    emitLockupPuff(x, y, z, backX, backZ) {
      const pool = smokeRef.current;
      const sideX = -backZ;
      const sideZ = backX;
      for (let i = 0; i < 4; i++) {
        const p = pool[smokeCursor.current % MAX_SMOKE];
        smokeCursor.current++;
        const driftSpd = 2.6 + nextRand() * 3.2;
        const spread = (nextRand() - 0.5) * 0.9;
        p.active = true;
        p.x = x + (nextRand() - 0.5) * 0.25;
        p.y = y + 0.12 + nextRand() * 0.14;
        p.z = z + (nextRand() - 0.5) * 0.25;
        p.vx = backX * driftSpd + sideX * spread;
        p.vy = 0.45 + nextRand() * 0.65;
        p.vz = backZ * driftSpd + sideZ * spread;
        p.age = 0;
        p.life = 0.42 + nextRand() * 0.3;
        p.size = 0.2 + nextRand() * 0.14;
      }
    },
  };

  const dummy = useMemo(() => new THREE.Object3D(), []);
  const colorTmp = useMemo(() => new THREE.Color(), []);

  useFrame((_, delta) => {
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
        p.y = Math.max(0.05, p.y + p.vy * dt);
        p.z += p.vz * dt;
        const fade = 1 - p.age / p.life;
        dummy.position.set(p.x, p.y, p.z);
        dummy.rotation.set(0, Math.atan2(p.vx, p.vz), 0);
        dummy.scale.set(p.size * fade, p.size * fade * 0.7, p.size * (2.6 + fade * 2.5));
        dummy.updateMatrix();
        sparkMesh.setMatrixAt(count, dummy.matrix);
        colorTmp.setRGB(1.0, 0.52 + fade * 0.42, 0.12 * fade);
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
        const scale = p.size * (0.65 + t * 2.1) * (1 - t * 0.35);
        dummy.position.set(p.x, p.y, p.z);
        dummy.rotation.set(t * 1.5, t * 2.1, 0);
        dummy.scale.set(scale, scale * 0.78, scale);
        dummy.updateMatrix();
        smokeMesh.setMatrixAt(count, dummy.matrix);
        const shade = 0.88 - t * 0.36;
        colorTmp.setRGB(shade, shade, shade);
        smokeMesh.setColorAt(count, colorTmp);
        count++;
      }
      smokeMesh.count = count;
      smokeMesh.visible = count > 0;
      if (count > 0) {
        smokeMesh.instanceMatrix.needsUpdate = true;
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
        <meshBasicMaterial color="#ffffff" toneMapped={false} />
      </instancedMesh>
      <instancedMesh
        ref={smokeMeshRef}
        args={[undefined, undefined, MAX_SMOKE]}
        frustumCulled={false}
        visible={false}
      >
        <dodecahedronGeometry args={[1, 0]} />
        <meshStandardMaterial
          color="#e2e8f0"
          roughness={0.96}
          metalness={0}
          transparent
          opacity={0.46}
          depthWrite={false}
        />
      </instancedMesh>
    </group>
  );
}
