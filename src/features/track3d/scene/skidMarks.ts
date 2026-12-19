import * as THREE from 'three';

/**
 * Rubber marks left on the asphalt by locked or sliding tyres (the pmndrs racing-game and
 * Redline approach): one instanced quad per short segment, in a ring buffer shared by all
 * cars, so old marks are overwritten instead of piling up. Each wheel keeps its last
 * point, so consecutive segments join into one continuous streak.
 */
export interface SkidMarks {
  mesh: THREE.InstancedMesh;
  /** Lay rubber from this wheel's last point to (x, y, z). `strength` 0..1 sets darkness. */
  mark(key: string, x: number, y: number, z: number, width: number, strength: number): void;
  /** The wheel has stopped sliding: the next mark starts a new streak. */
  lift(key: string): void;
  /** Remove every mark (new race). */
  clear(): void;
  dispose(): void;
}

/** A gap longer than this (world units) between two points is a new streak, not a joint. */
const MAX_SEGMENT = 3.5;
/** Shorter than this, wait for the wheel to travel further before laying a segment. */
const MIN_SEGMENT = 0.25;

export function createSkidMarks(capacity = 900): SkidMarks {
  const geometry = new THREE.PlaneGeometry(1, 1);
  const material = new THREE.MeshBasicMaterial({
    color: '#ffffff',
    transparent: true,
    opacity: 0.55,
    depthWrite: false,
    // Drawn on the road surface: pull it forward in depth so it never flickers into it.
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
  });
  const mesh = new THREE.InstancedMesh(geometry, material, capacity);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false;
  mesh.count = 0;
  mesh.visible = false;
  mesh.renderOrder = 1;
  mesh.userData.cleanSkip = true;
  // Instance colours tint white to the rubber shade.
  mesh.setColorAt(0, new THREE.Color(0, 0, 0));

  const last = new Map<string, THREE.Vector3>();
  const m = new THREE.Matrix4();
  const xAxis = new THREE.Vector3();
  const yAxis = new THREE.Vector3();
  const zAxis = new THREE.Vector3(0, 1, 0);
  const col = new THREE.Color();
  let cursor = 0;
  let used = 0;

  return {
    mesh,
    mark(key, x, y, z, width, strength) {
      const prev = last.get(key);
      if (!prev) {
        last.set(key, new THREE.Vector3(x, y, z));
        return;
      }
      const dx = x - prev.x;
      const dz = z - prev.z;
      const len = Math.hypot(dx, dz);
      if (len < MIN_SEGMENT) return;
      if (len > MAX_SEGMENT) {
        prev.set(x, y, z);
        return;
      }
      // Quad lies flat: its local Y runs along the streak, its normal points up.
      yAxis.set(dx / len, 0, dz / len);
      xAxis.set(-yAxis.z, 0, yAxis.x);
      m.makeBasis(xAxis, yAxis, zAxis);
      // Slight overlap at the joints so a curved streak has no gaps.
      m.scale(new THREE.Vector3(width, len + width * 0.5, 1));
      m.setPosition((x + prev.x) / 2, (y + prev.y) / 2, (z + prev.z) / 2);
      const slot = cursor % capacity;
      mesh.setMatrixAt(slot, m);
      // Darker = more rubber. Blended over the asphalt, near-black reads as a fresh mark.
      const shade = 0.1 - 0.08 * Math.max(0, Math.min(1, strength));
      col.setRGB(shade, shade, shade);
      mesh.setColorAt(slot, col);
      cursor++;
      used = Math.min(capacity, used + 1);
      mesh.count = used;
      mesh.visible = true;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      prev.set(x, y, z);
    },
    lift(key) {
      last.delete(key);
    },
    clear() {
      last.clear();
      cursor = 0;
      used = 0;
      mesh.count = 0;
      mesh.visible = false;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
      mesh.dispose();
    },
  };
}
