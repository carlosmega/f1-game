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
/** 0 by day, 1 at night: shared by every scenery material. */
const nightLevel = { value: 0 };

function fadeNearCamera(m: THREE.Material): void {
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uNight = nightLevel;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying float vEyeDist;\nvarying vec3 vScenePos;')
      .replace(
        '#include <project_vertex>',
        '#include <project_vertex>\nvEyeDist = -mvPosition.z;\nvScenePos = (modelMatrix * vec4(transformed, 1.0)).xyz;'
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying float vEyeDist;
        varying vec3 vScenePos;
        uniform float uNight;
        float sceneHash(vec3 p) {
          p = fract(p * 0.1031);
          p += dot(p, p.zyx + 31.32);
          return fract((p.x + p.y) * p.z);
        }`
      )
      .replace(
        '#include <clipping_planes_fragment>',
        `#include <clipping_planes_fragment>
        if (vEyeDist < 12.0) discard;`
      )
      .replace(
        '#include <emissivemap_fragment>',
        // After dark the city is not lit by the track's floodlights: it takes little of them
        // and shows its own lights instead. Above street level, walls carry rows of windows,
        // some of them lit; lower down the facades keep a faint glow of street lighting.
        `#include <emissivemap_fragment>
        if (uNight > 0.0) {
          vec3 wn = inverseTransformDirection(normalize(vNormal), viewMatrix);
          float wall = smoothstep(0.55, 0.25, abs(wn.y));
          // Along the wall whichever way it faces, floor by floor up it.
          float run = dot(vScenePos.xz, vec2(-wn.z, wn.x));
          vec2 cell = vec2(run / 3.4, vScenePos.y / 3.6);
          vec2 id = floor(cell);
          vec2 f = fract(cell);
          float pane = step(0.14, f.x) * step(f.x, 0.86) * step(0.22, f.y) * step(f.y, 0.78);
          float tower = sceneHash(vec3(floor(vScenePos.xz / 48.0), 3.0));
          float lit = step(0.52 + 0.3 * tower, sceneHash(vec3(id, floor(wn.x * 2.0 + 0.5) + floor(wn.z * 2.0 + 0.5) * 3.0)));
          float high = smoothstep(11.0, 19.0, vScenePos.y);
          // Too far to tell one window from the next: the facade keeps their average glow.
          float fine = 1.0 - smoothstep(0.25, 0.9, max(fwidth(cell.x), fwidth(cell.y)));
          float windows = wall * high * mix(0.16, pane * lit, fine);
          vec3 lamp = mix(vec3(1.0, 0.78, 0.5), vec3(0.75, 0.88, 1.0), step(0.7, sceneHash(vec3(id.yx, 9.0))));
          totalEmissiveRadiance += lamp * windows * 1.5 * uNight;
          totalEmissiveRadiance += diffuseColor.rgb * vec3(1.0, 0.84, 0.64) * (0.2 * (1.0 - high) + 0.07) * uNight;
          diffuseColor.rgb *= 1.0 - mix(0.55, 0.86, high) * uNight;
        }`
      );
  };
  m.customProgramCacheKey = () => 'scenery-near-fade-v3';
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
export function CircuitScenery({ circuitId, night = false }: { circuitId: string; night?: boolean }) {
  const url = SCENERY_BY_CIRCUIT[circuitId];
  const [scene, setScene] = useState<{ url: string; group: THREE.Group } | null>(null);
  useEffect(() => {
    nightLevel.value = night ? 1 : 0;
  }, [night]);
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
        <meshStandardMaterial color={night ? '#16191c' : '#3e4446'} roughness={1} metalness={0} userData={{ clean: '#c9cdd2' }} />
      </mesh>
      {scene && scene.url === url && <primitive object={scene.group} />}
    </>
  );
}
