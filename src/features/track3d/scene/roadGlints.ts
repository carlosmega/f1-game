import * as THREE from 'three';

/**
 * What a wet road gives back: the red rain light drawn out into a streak and the dark smear of
 * the car itself. A real mirror image lies between the object and the viewer, so each one is a
 * soft patch laid flat on the road and stretched towards the camera. One draw call per kind.
 */

let texture: THREE.CanvasTexture | null = null;
function glintTexture(): THREE.CanvasTexture {
  if (texture) return texture;
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.25, 'rgba(255,255,255,0.6)');
  g.addColorStop(0.6, 'rgba(255,255,255,0.16)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/**
 * Where on the road the mirror image of a point `height` above it appears, as metres from the
 * point towards a camera `camHeight` above the road and `distance` away along the ground.
 */
export function mirrorOffset(height: number, camHeight: number, distance: number): number {
  if (height <= 0 || camHeight <= 0) return 0;
  return (height * distance) / (camHeight + height);
}

export interface RoadGlints {
  mesh: THREE.InstancedMesh;
  /** `matrix` places a unit square flat on the road, its Y axis pointing at the camera. */
  set(index: number, matrix: THREE.Matrix4, color: THREE.Color, strength: number): void;
  commit(count: number): void;
  dispose(): void;
}

export function createRoadGlints(capacity: number, kind: 'light' | 'shade'): RoadGlints {
  const geometry = new THREE.PlaneGeometry(1, 1);
  const fade = new THREE.InstancedBufferAttribute(new Float32Array(capacity), 1).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('aFade', fade);
  const material = new THREE.MeshBasicMaterial({
    map: glintTexture(),
    transparent: true,
    depthWrite: false,
    blending: kind === 'light' ? THREE.AdditiveBlending : THREE.NormalBlending,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  material.name = `road_glint_${kind}`;
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aFade;\nvarying float vFade;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFade = aFade;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vFade;')
      .replace('#include <map_fragment>', '#include <map_fragment>\ndiffuseColor.a *= vFade;');
  };
  const mesh = new THREE.InstancedMesh(geometry, material, capacity);
  mesh.name = `RoadGlints:${kind}`;
  mesh.frustumCulled = false;
  mesh.visible = false;
  mesh.count = 0;
  mesh.renderOrder = kind === 'light' ? 3 : 2;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.setColorAt(0, new THREE.Color(1, 1, 1));
  return {
    mesh,
    set(index, matrix, color, strength) {
      if (index >= capacity) return;
      mesh.setMatrixAt(index, matrix);
      mesh.setColorAt(index, color);
      fade.setX(index, strength);
    },
    commit(count) {
      mesh.count = Math.min(count, capacity);
      mesh.visible = count > 0;
      if (count > 0) {
        mesh.instanceMatrix.needsUpdate = true;
        fade.needsUpdate = true;
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      }
    },
    dispose() {
      geometry.dispose();
      material.dispose();
      mesh.dispose();
    },
  };
}
