import { useEffect, useState } from 'react';
import * as THREE from 'three';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

/**
 * Real-world scenery models, already placed in game-world coordinates around the circuit
 * (see scripts/build-circuit-scenery.mjs). Our own track, kerbs and walls are drawn on top;
 * the model has its roads and barriers cut away along the racing corridor.
 */
const SCENERY_BY_CIRCUIT: Record<string, string> = {
  singapore: '/models/circuit-marina-bay.glb',
};

export function hasCircuitScenery(circuitId: string): boolean {
  return circuitId in SCENERY_BY_CIRCUIT;
}

/**
 * Pillars, flyovers and buildings right next to the broadcast camera would fill the screen:
 * anything within 12 m of the eye is not drawn.
 */
function fadeNearCamera(m: THREE.Material): void {
  m.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying float vEyeDist;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvEyeDist = -mvPosition.z;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vEyeDist;')
      .replace(
        '#include <clipping_planes_fragment>',
        `#include <clipping_planes_fragment>
        if (vEyeDist < 12.0) discard;`
      );
  };
  m.customProgramCacheKey = () => 'scenery-near-fade';
}

const cache = new Map<string, Promise<THREE.Group>>();
function loadScenery(url: string): Promise<THREE.Group> {
  let p = cache.get(url);
  if (!p) {
    const loader = new GLTFLoader();
    loader.setMeshoptDecoder(MeshoptDecoder);
    p = loader.loadAsync(url).then((gltf) => {
      gltf.scene.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh) return;
        mesh.receiveShadow = true;
        mesh.castShadow = false;
        mesh.matrixAutoUpdate = false;
        mesh.updateMatrix();
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const m of mats as THREE.MeshStandardMaterial[]) {
          // Game-rip style atlases: alpha-tested foliage/fences, no metal shine.
          if (m.transparent || m.alphaTest > 0) {
            m.alphaTest = Math.max(m.alphaTest, 0.45);
            m.transparent = false;
          }
          m.metalness = Math.min(m.metalness ?? 0, 0.1);
          m.roughness = Math.max(m.roughness ?? 1, 0.75);
          m.envMapIntensity = 0.6;
          // Never fight our asphalt where the two meet.
          m.polygonOffset = true;
          m.polygonOffsetFactor = 2;
          m.polygonOffsetUnits = 2;
          fadeNearCamera(m);
        }
      });
      return gltf.scene;
    });
    cache.set(url, p);
  }
  return p;
}

/** Loads the circuit's scenery in the background; renders nothing until it is ready. */
export function CircuitScenery({ circuitId }: { circuitId: string }) {
  const url = SCENERY_BY_CIRCUIT[circuitId];
  const [scene, setScene] = useState<{ url: string; group: THREE.Group } | null>(null);
  useEffect(() => {
    if (!url) return;
    let alive = true;
    loadScenery(url)
      .then((group) => {
        if (alive) setScene({ url, group });
      })
      .catch(() => {
        /* scenery is optional: the race still renders without it */
      });
    return () => {
      alive = false;
    };
  }, [url]);
  if (!url) return null;
  return (
    <>
      {/* Neutral ground under the model, below its water line, so gaps never show the sky. */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -1.6, 0]}>
        <planeGeometry args={[5200, 5200]} />
        <meshStandardMaterial color="#3e4446" roughness={1} metalness={0} userData={{ clean: '#c9cdd2' }} />
      </mesh>
      {scene && scene.url === url && <primitive object={scene.group} />}
    </>
  );
}
