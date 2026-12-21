import * as THREE from 'three';

export interface SteerableFrontWheels {
  flPivot: THREE.Group;
  frPivot: THREE.Group;
  /** Spin groups of every wheel found (front ones sit inside the steering pivots). */
  spins: THREE.Group[];
  dispose: () => void;
}

const TYRE_MAT_PATTERN = /sidewall|tread|tyre|tire/i;
const WHEEL_MAT_PATTERN = /sidewall|tread|wheel_hub|discs|tyre|tire|rim/i;

function buildSubGeometry(
  src: THREE.BufferGeometry,
  triIndices: number[],
  toRoot: THREE.Matrix4,
  center: THREE.Vector3
): THREE.BufferGeometry {
  const posAttr = src.getAttribute('position');
  const normAttr = src.getAttribute('normal');
  const uvAttr = src.getAttribute('uv');

  const vCount = triIndices.length;
  const positions = new Float32Array(vCount * 3);
  const normals = normAttr ? new Float32Array(vCount * 3) : null;
  const uvs = uvAttr ? new Float32Array(vCount * 2) : null;

  const normalMat = new THREE.Matrix3().getNormalMatrix(toRoot);
  const v = new THREE.Vector3();
  const n = new THREE.Vector3();

  for (let i = 0; i < vCount; i++) {
    const idx = triIndices[i];
    v.fromBufferAttribute(posAttr, idx).applyMatrix4(toRoot).sub(center);
    positions[i * 3] = v.x;
    positions[i * 3 + 1] = v.y;
    positions[i * 3 + 2] = v.z;

    if (normAttr && normals) {
      n.fromBufferAttribute(normAttr, idx).applyMatrix3(normalMat).normalize();
      normals[i * 3] = n.x;
      normals[i * 3 + 1] = n.y;
      normals[i * 3 + 2] = n.z;
    }
    if (uvAttr && uvs) {
      uvs[i * 2] = uvAttr.getX(idx);
      uvs[i * 2 + 1] = uvAttr.getY(idx);
    }
  }

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  if (normals) out.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  if (uvs) out.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  return out;
}

export type WheelCorner = 'fl' | 'fr' | 'rl' | 'rr';
export const WHEEL_CORNERS: readonly WheelCorner[] = ['fl', 'fr', 'rl', 'rr'];

export function isWheelMaterialName(name: string): boolean {
  return WHEEL_MAT_PATTERN.test(name);
}

/** The rubber alone: sidewalls and tread, whatever each model calls them. */
export function isTyreMaterialName(name: string): boolean {
  return TYRE_MAT_PATTERN.test(name);
}

/**
 * Sorts a wheel mesh's triangles into the four corners (front: z > 0.65, rear: z < -0.65,
 * outboard of |x| > 0.35, left at x < 0) and grows each corner's box. Anything else stays
 * in `rest`. The boxes are shared across all wheel materials of a model so every part of
 * one wheel (tyre, hub, disc) turns about the same axle.
 */
export function classifyWheelTriangles(
  geom: THREE.BufferGeometry,
  toRoot: THREE.Matrix4,
  boxes: Record<WheelCorner, THREE.Box3>
): Record<WheelCorner | 'rest', number[]> {
  const out: Record<WheelCorner | 'rest', number[]> = { fl: [], fr: [], rl: [], rr: [], rest: [] };
  const pos = geom.getAttribute('position');
  if (!pos) return out;
  const index = geom.getIndex();
  const triCount = index ? Math.floor(index.count / 3) : Math.floor(pos.count / 3);
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const centroid = new THREE.Vector3();
  for (let t = 0; t < triCount; t++) {
    const i0 = index ? index.getX(t * 3) : t * 3;
    const i1 = index ? index.getX(t * 3 + 1) : t * 3 + 1;
    const i2 = index ? index.getX(t * 3 + 2) : t * 3 + 2;
    a.fromBufferAttribute(pos, i0).applyMatrix4(toRoot);
    b.fromBufferAttribute(pos, i1).applyMatrix4(toRoot);
    c.fromBufferAttribute(pos, i2).applyMatrix4(toRoot);
    centroid.copy(a).add(b).add(c).multiplyScalar(1 / 3);
    let corner: WheelCorner | null = null;
    if (Math.abs(centroid.x) > 0.35) {
      if (centroid.z > 0.65) corner = centroid.x < 0 ? 'fl' : 'fr';
      else if (centroid.z < -0.65) corner = centroid.x < 0 ? 'rl' : 'rr';
    }
    if (!corner) {
      out.rest.push(i0, i1, i2);
      continue;
    }
    out[corner].push(i0, i1, i2);
    boxes[corner].expandByPoint(a).expandByPoint(b).expandByPoint(c);
  }
  return out;
}

export function emptyWheelBoxes(): Record<WheelCorner, THREE.Box3> {
  return { fl: new THREE.Box3(), fr: new THREE.Box3(), rl: new THREE.Box3(), rr: new THREE.Box3() };
}

export { buildSubGeometry };

/**
 * Largest wheel rotation drawn in one frame (rad, 13.75°).
 *
 * A wheel at racing speed turns several times per frame, far more than a screen can show: past
 * half the spacing of the rim's spokes it reads as spinning backwards or flickering (the
 * wagon-wheel effect). Staying under 18°, half the pitch of a 10-spoke rim, keeps every car's
 * wheels visibly rolling forward at any speed and any frame rate.
 */
export const WHEEL_SPIN_MAX_STEP = 0.24;

/**
 * Rotation (rad) to add to a wheel this frame for `distance` covered on a wheel of `radius`.
 * True rolling at low speed, easing smoothly into the visible limit; `speedNorm` (0–1) keeps a
 * little extra pace at top speed so a fast car's wheels still look quicker than a slow one's.
 */
export function wheelSpinStep(distance: number, radius: number, speedNorm = 0): number {
  if (!(distance > 0) || !(radius > 0)) return 0;
  const limit = WHEEL_SPIN_MAX_STEP * (0.6 + 0.4 * Math.max(0, Math.min(1, speedNorm)));
  return limit * Math.tanh(distance / radius / limit);
}

/**
 * Splits merged wheel meshes (tyres, hubs, brake discs) of a cloned hero F1 GLB into the
 * four wheels. Front wheels hang from kingpin pivots that steer; every wheel has a spin
 * group that rolls about its axle. With `dropTyres` the rubber is left out: on track the shared
 * wheels in carWheels.ts draw it.
 */
export function extractSteerableFrontWheels(root: THREE.Object3D, dropTyres = false): SteerableFrontWheels | null {
  root.updateMatrixWorld(true);
  const rootInv = root.matrixWorld.clone().invert();
  const boxes = emptyWheelBoxes();
  const candidates: Array<{
    mesh: THREE.Mesh;
    toRoot: THREE.Matrix4;
    tris: Record<WheelCorner | 'rest', number[]>;
    isTyre: boolean;
  }> = [];

  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const mat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
    const matName = (obj.userData.origMatName as string) || mat?.name || '';
    if (!isWheelMaterialName(matName)) return;
    const geom = obj.geometry as THREE.BufferGeometry;
    if (!geom.getAttribute('position')) return;
    const toRoot = new THREE.Matrix4().multiplyMatrices(rootInv, obj.matrixWorld);
    const tris = classifyWheelTriangles(geom, toRoot, boxes);
    if (WHEEL_CORNERS.some((k) => tris[k].length > 0)) {
      candidates.push({ mesh: obj, toRoot, tris, isTyre: isTyreMaterialName(matName) });
    }
  });

  if (candidates.length === 0 || boxes.fl.isEmpty() || boxes.fr.isEmpty()) {
    return null;
  }

  const centers = {} as Record<WheelCorner, THREE.Vector3>;
  const spins = {} as Record<WheelCorner, THREE.Group>;
  const flPivot = new THREE.Group();
  flPivot.name = 'FrontWheelPivot_FL';
  const frPivot = new THREE.Group();
  frPivot.name = 'FrontWheelPivot_FR';
  const holders: THREE.Object3D[] = [];
  for (const k of WHEEL_CORNERS) {
    if (boxes[k].isEmpty()) continue;
    centers[k] = boxes[k].getCenter(new THREE.Vector3());
    const spin = new THREE.Group();
    spin.name = `WheelSpin_${k.toUpperCase()}`;
    spins[k] = spin;
    if (k === 'fl' || k === 'fr') {
      const pivot = k === 'fl' ? flPivot : frPivot;
      pivot.position.copy(centers[k]);
      pivot.add(spin);
      holders.push(pivot);
    } else {
      spin.position.copy(centers[k]);
      holders.push(spin);
    }
  }

  const createdGeoms: THREE.BufferGeometry[] = [];
  const originalGeoms = new Map<THREE.Mesh, THREE.BufferGeometry>();
  for (const cand of candidates) {
    const srcGeom = cand.mesh.geometry as THREE.BufferGeometry;
    originalGeoms.set(cand.mesh, srcGeom);
    for (const k of WHEEL_CORNERS) {
      if (cand.tris[k].length === 0 || !spins[k] || (dropTyres && cand.isTyre)) continue;
      const g = buildSubGeometry(srcGeom, cand.tris[k], cand.toRoot, centers[k]);
      createdGeoms.push(g);
      const m = new THREE.Mesh(g, cand.mesh.material);
      m.castShadow = cand.mesh.castShadow;
      m.receiveShadow = cand.mesh.receiveShadow;
      spins[k].add(m);
    }
    // Only what is not part of a wheel stays on the original mesh.
    const restGeom = srcGeom.clone();
    restGeom.setIndex(cand.tris.rest);
    createdGeoms.push(restGeom);
    cand.mesh.geometry = restGeom;
  }

  for (const h of holders) root.add(h);

  return {
    flPivot,
    frPivot,
    spins: WHEEL_CORNERS.map((k) => spins[k]).filter((g): g is THREE.Group => Boolean(g)),
    dispose() {
      for (const h of holders) root.remove(h);
      for (const [mesh, orig] of originalGeoms) {
        mesh.geometry = orig;
      }
      for (const g of createdGeoms) {
        g.dispose();
      }
    },
  };
}

/** Real F1 wheelbase (m); scale it by the drawn car scale before use. */
export const WHEELBASE_MODEL_M = 3.6;
const MAX_STEER_RAD = 0.3;
/** Drawn a little larger than the true geometric angle so steering reads from a TV camera. */
const STEER_VISUAL_GAIN = 1.25;

/**
 * Front-wheel angle that matches the motion actually drawn: a car that turns its nose by
 * `dYawRad` while covering `movedM` is on an arc of curvature dYaw/moved, and its front
 * wheels point along that arc (bicycle model: atan(wheelbase × curvature)).
 *
 * Driving the wheels from the drawn path keeps them in line with what the car is seen to do,
 * instead of adding track curvature and a sideways-drift term on top of each other.
 * Positive turns the wheels left (+Y rotation). Returns `null` when the car has barely moved
 * (keep the previous angle).
 */
export function steerAngleFromMotion(dYawRad: number, movedM: number, wheelbaseM: number): number | null {
  if (!(movedM > 0.03)) return null;
  const angle = Math.atan((wheelbaseM * dYawRad) / movedM) * STEER_VISUAL_GAIN;
  return Math.max(-MAX_STEER_RAD, Math.min(MAX_STEER_RAD, angle));
}

/** Subtle Ackermann split: the inside front wheel turns ~12% tighter than the outside one. */
export function splitAckermann(angle: number): { flAngle: number; frAngle: number } {
  return angle > 0
    ? { flAngle: angle * 1.06, frAngle: angle * 0.94 }
    : { flAngle: angle * 0.94, frAngle: angle * 1.06 };
}


const fixInRoot = new THREE.Matrix4();
const rootInverse = new THREE.Matrix4();

/**
 * Poses the wheels split out by `extractSteerableFrontWheels`: steering on the front pivots
 * and roll on all four.
 *
 * `groundFix` is an optional world-space correction (road-plane pose × inverse body pose) that
 * keeps the wheels planted on the road while the sprung body above them pitches and rolls —
 * wheels are unsprung, so they must not lean or lift with the chassis.
 */
export function poseWheels(
  root: THREE.Object3D,
  wheels: { flPivot: THREE.Group; frPivot: THREE.Group; spins: THREE.Group[] },
  flAngle: number,
  frAngle: number,
  spin: number,
  groundFix?: THREE.Matrix4 | null
): void {
  wheels.flPivot.rotation.y = flAngle;
  wheels.frPivot.rotation.y = frAngle;
  for (const g of wheels.spins) g.rotation.x = spin;

  if (groundFix) {
    root.updateWorldMatrix(true, false);
    rootInverse.copy(root.matrixWorld).invert();
    fixInRoot.multiplyMatrices(rootInverse, groundFix).multiply(root.matrixWorld);
  }
  const plant = (holder: THREE.Object3D) => {
    if (!groundFix) {
      holder.matrixAutoUpdate = true;
      return;
    }
    holder.matrixAutoUpdate = false;
    holder.updateMatrix();
    holder.matrix.premultiply(fixInRoot);
    holder.matrixWorldNeedsUpdate = true;
  };
  plant(wheels.flPivot);
  plant(wheels.frPivot);
  // Rear wheels hang straight off the root; the front spin groups ride inside their pivots.
  for (const g of wheels.spins) if (g.parent === root) plant(g);
}
