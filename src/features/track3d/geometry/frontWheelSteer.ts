import * as THREE from 'three';

export interface SteerableFrontWheels {
  flPivot: THREE.Group;
  frPivot: THREE.Group;
  dispose: () => void;
}

const WHEEL_MAT_PATTERN = /sidewall|wheel_hub|discs|tyre|tire|rim/i;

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

/**
 * Splits merged wheel meshes (tyres, hubs, brake discs) of a cloned hero F1 GLB into
 * left/right front wheel kingpin pivot groups so the front wheels visibly steer in corners
 * and overtakes while keeping all rear wheels and textures untouched.
 */
export function extractSteerableFrontWheels(root: THREE.Object3D): SteerableFrontWheels | null {
  root.updateMatrixWorld(true);
  const rootInv = root.matrixWorld.clone().invert();

  interface CandidateSplit {
    mesh: THREE.Mesh;
    toRoot: THREE.Matrix4;
    flTris: number[];
    frTris: number[];
    rearTris: number[];
  }

  const candidates: CandidateSplit[] = [];
  const flBox = new THREE.Box3();
  const frBox = new THREE.Box3();
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const centroid = new THREE.Vector3();

  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const mat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
    const matName = (obj.userData.origMatName as string) || mat?.name || '';
    if (!WHEEL_MAT_PATTERN.test(matName)) return;

    const geom = obj.geometry as THREE.BufferGeometry;
    const pos = geom.getAttribute('position');
    if (!pos) return;

    const toRoot = new THREE.Matrix4().multiplyMatrices(rootInv, obj.matrixWorld);
    const index = geom.getIndex();
    const triCount = index ? Math.floor(index.count / 3) : Math.floor(pos.count / 3);

    const flTris: number[] = [];
    const frTris: number[] = [];
    const rearTris: number[] = [];

    for (let t = 0; t < triCount; t++) {
      const i0 = index ? index.getX(t * 3) : t * 3;
      const i1 = index ? index.getX(t * 3 + 1) : t * 3 + 1;
      const i2 = index ? index.getX(t * 3 + 2) : t * 3 + 2;

      a.fromBufferAttribute(pos, i0).applyMatrix4(toRoot);
      b.fromBufferAttribute(pos, i1).applyMatrix4(toRoot);
      c.fromBufferAttribute(pos, i2).applyMatrix4(toRoot);
      centroid.copy(a).add(b).add(c).multiplyScalar(1 / 3);

      // Front wheels sit forward of the cockpit (z > 0.65) and outboard (|x| > 0.35)
      if (centroid.z > 0.65 && Math.abs(centroid.x) > 0.35) {
        if (centroid.x < 0) {
          flTris.push(i0, i1, i2);
          flBox.expandByPoint(a).expandByPoint(b).expandByPoint(c);
        } else {
          frTris.push(i0, i1, i2);
          frBox.expandByPoint(a).expandByPoint(b).expandByPoint(c);
        }
      } else {
        rearTris.push(i0, i1, i2);
      }
    }

    if (flTris.length > 0 || frTris.length > 0) {
      candidates.push({ mesh: obj, toRoot, flTris, frTris, rearTris });
    }
  });

  if (candidates.length === 0 || flBox.isEmpty() || frBox.isEmpty()) {
    return null;
  }

  const flCenter = flBox.getCenter(new THREE.Vector3());
  const frCenter = frBox.getCenter(new THREE.Vector3());

  const flPivot = new THREE.Group();
  flPivot.name = 'FrontWheelPivot_FL';
  flPivot.position.copy(flCenter);

  const frPivot = new THREE.Group();
  frPivot.name = 'FrontWheelPivot_FR';
  frPivot.position.copy(frCenter);

  const createdGeoms: THREE.BufferGeometry[] = [];
  const originalGeoms = new Map<THREE.Mesh, THREE.BufferGeometry>();

  for (const cand of candidates) {
    const srcGeom = cand.mesh.geometry as THREE.BufferGeometry;
    originalGeoms.set(cand.mesh, srcGeom);

    if (cand.flTris.length > 0) {
      const flGeom = buildSubGeometry(srcGeom, cand.flTris, cand.toRoot, flCenter);
      createdGeoms.push(flGeom);
      const flMesh = new THREE.Mesh(flGeom, cand.mesh.material);
      flMesh.castShadow = cand.mesh.castShadow;
      flMesh.receiveShadow = cand.mesh.receiveShadow;
      flPivot.add(flMesh);
    }

    if (cand.frTris.length > 0) {
      const frGeom = buildSubGeometry(srcGeom, cand.frTris, cand.toRoot, frCenter);
      createdGeoms.push(frGeom);
      const frMesh = new THREE.Mesh(frGeom, cand.mesh.material);
      frMesh.castShadow = cand.mesh.castShadow;
      frMesh.receiveShadow = cand.mesh.receiveShadow;
      frPivot.add(frMesh);
    }

    // Keep only rear-wheel triangles on the original mesh
    const rearGeom = srcGeom.clone();
    if (cand.rearTris.length > 0) {
      rearGeom.setIndex(cand.rearTris);
    } else {
      rearGeom.setIndex([]);
    }
    createdGeoms.push(rearGeom);
    cand.mesh.geometry = rearGeom;
  }

  root.add(flPivot);
  root.add(frPivot);

  return {
    flPivot,
    frPivot,
    dispose() {
      root.remove(flPivot);
      root.remove(frPivot);
      for (const [mesh, orig] of originalGeoms) {
        mesh.geometry = orig;
      }
      for (const g of createdGeoms) {
        g.dispose();
      }
    },
  };
}

/**
 * Computes realistic front-wheel Ackermann steering angles (rad) from track curvature
 * and lateral overtaking steering yaw. Positive angle turns wheels left (+Y rotation).
 */
export function computeFrontWheelSteerAngles(
  signedCurvature: number,
  steerYawOffset: number
): { flAngle: number; frAngle: number } {
  // signedCurvature > 0 turns right (-Y in Three.js), steerYawOffset already uses Three.js heading sign
  const cornerSteer = -signedCurvature * 10.5;
  const rawAngle = Math.max(-0.34, Math.min(0.34, cornerSteer + steerYawOffset * 1.45));
  // Subtle Ackermann geometry: inner front wheel turns ~12% tighter than outer wheel
  if (rawAngle > 0) {
    // Turning left: FL is inside
    return { flAngle: rawAngle * 1.06, frAngle: rawAngle * 0.94 };
  }
  return { flAngle: rawAngle * 0.94, frAngle: rawAngle * 1.06 };
}
