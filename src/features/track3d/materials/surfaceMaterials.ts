import * as THREE from 'three';
import type { GrassPalette } from '../themes/circuitThemes';

/**
 * Track-surface materials: the photographic texture packs with a small shader patch on top.
 * The patches add what tiling textures cannot: colour that varies over tens of metres, ground
 * that continues seamlessly between separate meshes, and the wear of a real circuit.
 */

const NOISE_GLSL = /* glsl */ `
float sfHash(vec2 p) {
  p = fract(p * vec2(0.1031, 0.1030));
  p += dot(p, p.yx + 33.33);
  return fract((p.x + p.y) * p.x);
}
float sfNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(sfHash(i), sfHash(i + vec2(1.0, 0.0)), f.x),
             mix(sfHash(i + vec2(0.0, 1.0)), sfHash(i + vec2(1.0, 1.0)), f.x), f.y);
}
`;

function whiteTexture(): THREE.DataTexture {
  const t = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
  t.needsUpdate = true;
  return t;
}

export interface CanopyMap {
  texture: THREE.Texture;
  center: [number, number];
  halfSize: number;
}

/** Tile size of the grass texture in metres. */
const GRASS_TILE = 6.5;

/**
 * Grass shared by the plain, the embankments and the verges. It is textured in world space, so
 * the three meshes meet without a visible edge, and coloured from the circuit's own palette:
 * the photo only contributes its light and dark detail.
 */
export function createGrassMaterial({
  map,
  normalMap,
  palette,
  canopy,
  vertexColors,
  paved = false,
}: {
  map: THREE.Texture;
  normalMap: THREE.Texture | null;
  palette: GrassPalette;
  canopy: CanopyMap | null;
  vertexColors: boolean;
  /** City ground: the palette is stone, laid in slabs, and nothing is mown. */
  paved?: boolean;
}): THREE.MeshLambertMaterial {
  // Lambert: turf has no grazing-angle sheen, which turned the distant plain white.
  const mat = new THREE.MeshLambertMaterial({
    map,
    normalMap,
    normalScale: new THREE.Vector2(0.45, 0.45),
    vertexColors,
  });
  mat.name = 'grass';
  mat.userData.clean = paved ? '#c9cdd2' : vertexColors ? '#82c37e' : '#74b874';
  const blank = canopy ? null : whiteTexture();
  const uniforms = {
    uShade: { value: new THREE.Color(palette[0]) },
    uSun: { value: new THREE.Color(palette[1]) },
    uDry: { value: new THREE.Color(palette[2]) },
    uCanopy: { value: canopy?.texture ?? blank },
    uCanopyBox: {
      value: new THREE.Vector3(canopy?.center[0] ?? 0, canopy?.center[1] ?? 0, canopy?.halfSize ?? 1),
    },
  };
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vGround;')
      .replace(
        '#include <uv_vertex>',
        /* glsl */ `#include <uv_vertex>
        vGround = (modelMatrix * vec4(position, 1.0)).xz;
        #ifdef USE_MAP
          vMapUv = vGround / ${GRASS_TILE.toFixed(2)};
        #endif
        #ifdef USE_NORMALMAP
          vNormalMapUv = vGround / ${GRASS_TILE.toFixed(2)};
        #endif`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec2 vGround;
        uniform vec3 uShade; uniform vec3 uSun; uniform vec3 uDry;
        uniform sampler2D uCanopy; uniform vec3 uCanopyBox;
        ${NOISE_GLSL}`
      )
      .replace(
        '#include <map_fragment>',
        /* glsl */ `
        {
          // Two scales of the photo, the second rotated, hide the tiling.
          vec3 g1 = texture2D(map, vMapUv).rgb;
          vec2 r2 = mat2(0.788, -0.616, 0.616, 0.788) * vMapUv * 0.23;
          vec3 g2 = texture2D(map, r2).rgb;
          float detail = dot(mix(g1, g2, 0.45), vec3(0.3, 0.55, 0.15)) / 0.122;
          detail = mix(1.0, detail, 0.75);
          float broad = sfNoise(vGround * 0.011);
          float mid = sfNoise(vGround * 0.052 + 17.0);
          float fine = sfNoise(vGround * 0.31 + 5.0);
          vec3 grass = mix(uShade, uSun, clamp(broad * 0.65 + mid * 0.4 + fine * 0.18 - 0.1, 0.0, 1.0));
          grass = mix(grass, uDry, smoothstep(0.62, 0.92, mid * 0.6 + sfNoise(vGround * 0.02 + 91.0) * 0.5) * 0.55);
          vec2 cuv = (vGround - uCanopyBox.xy) / (uCanopyBox.z * 2.0) + 0.5;
          float open = all(greaterThan(cuv, vec2(0.0))) && all(lessThan(cuv, vec2(1.0)))
            ? texture2D(uCanopy, cuv).r : 1.0;
          grass = mix(grass * vec3(0.62, 0.55, 0.5), grass, smoothstep(0.25, 0.95, open)) * mix(0.55, 1.0, open);
          // Past the planted area the plain reads as distant woodland, not as an endless lawn.
          float away = length(max(abs(vGround - uCanopyBox.xy) - uCanopyBox.z * 0.92, 0.0));
          float woods = uCanopyBox.z > 2.0 ? smoothstep(0.0, 70.0, away) * smoothstep(0.3, 0.5, broad * 0.6 + mid * 0.55) : 0.0;
          grass = mix(grass, uShade * (0.34 + 0.4 * fine), woods);
          // Circuit lawns are mown in bands: the roller lays the blades towards the light one way
          // and away from it on the way back. Scruffier patches break the stripes up.
          float mowAxis = dot(vGround, vec2(0.819, 0.574));
          float mowSoft = 1.0 - smoothstep(0.2, 0.75, fwidth(mowAxis) / 3.6);
          float mow = smoothstep(-0.35, 0.35, sin(mowAxis * 0.8727)) * 2.0 - 1.0;
          float lawn = (1.0 - woods) * smoothstep(0.5, 0.95, open) * ${paved ? '0.0' : '1.0'};
          ${
            paved
              ? `// Paving slabs, their joints fading out where they would only shimmer.
          vec2 slab = abs(fract(vGround / 3.6) - 0.5);
          float joint = smoothstep(0.478, 0.494, max(slab.x, slab.y));
          grass *= 1.0 - 0.2 * joint * (1.0 - smoothstep(0.05, 0.3, max(fwidth(vGround.x), fwidth(vGround.y)) / 3.6));
          grass *= 0.94 + 0.12 * sfHash(floor(vGround / 3.6));`
              : ''
          }
          grass *= 1.0 + 0.085 * mow * mowSoft * lawn * (0.4 + 0.6 * broad);
          grass *= 1.0 + 0.16 * (sfNoise(vGround * 0.75 + 40.0) - 0.5) * lawn;
          grass = mix(grass, vec3(dot(grass, vec3(0.3, 0.59, 0.11))), 0.16);
          diffuseColor.rgb *= grass * detail * 0.66;
        }`
      );
  };
  mat.customProgramCacheKey = () => (paved ? 'grass-v8-paved' : 'grass-v8');
  if (blank) mat.addEventListener('dispose', () => blank.dispose());
  return mat;
}

/**
 * Race asphalt. `uv` runs 0..2 across the track and 0..1 every 9 m along it (see
 * `buildTrackStripGeometry`). Adds paving lanes with their joints, resurfaced patches, broad
 * tonal drift and dust gathered towards the edges.
 */
export function createAsphaltMaterial({
  map,
  normalMap,
  roughnessMap,
  halfWidth,
}: {
  map: THREE.Texture;
  normalMap: THREE.Texture | null;
  roughnessMap: THREE.Texture | null;
  halfWidth: number;
}): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    map,
    normalMap,
    normalScale: new THREE.Vector2(0.32, 0.32),
    roughnessMap,
    vertexColors: true,
    roughness: 0.92,
    metalness: 0,
    envMapIntensity: 0.65,
  });
  mat.name = 'asphalt';
  mat.userData.clean = '#4a4e5c';
  const uniforms = { uHalfWidth: { value: halfWidth }, uWet: { value: 0 }, uRush: { value: 0 } };
  mat.userData.wet = uniforms.uWet;
  mat.userData.rush = uniforms.uRush;
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vTrack;\nuniform float uHalfWidth;')
      .replace('#include <uv_vertex>', '#include <uv_vertex>\nvTrack = vec2((uv.x - 1.0) * uHalfWidth, uv.y * 9.0);');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec2 vTrack;
        uniform float uHalfWidth;
        uniform float uWet;
        uniform float uRush;
        float sfWear = 0.0;
        float sfPool = 0.0;
        float sfFilm = 0.0;
        ${NOISE_GLSL}`
      )
      .replace(
        '#include <map_fragment>',
        /* glsl */ `
        {
          vec3 a1 = texture2D(map, vMapUv).rgb;
          vec2 uv2 = vMapUv * vec2(0.37, 0.41) + 0.31;
          vec3 a2 = texture2D(map, uv2).rgb;
          float coarse = 0.35;
          if (uRush > 0.002) {
            // Rushing past under the camera, the grain smears into lines along the road.
            vec2 rush = vec2(0.0, uRush / 5.0);
            // A coarser level of the photo bridges the gaps between the few samples.
            float soft = min(1.9, uRush * 28.0);
            a1 = vec3(0.0);
            for (int i = 0; i < 5; i++) a1 += texture2D(map, vMapUv + rush * float(i), soft).rgb;
            a1 *= 0.2;
            coarse *= 1.0 - min(0.9, uRush * 14.0);
          }
          // The photo is almost black: keep its grain, set the level of a used circuit.
          float grain = dot(mix(a1, a2, coarse), vec3(0.34, 0.4, 0.26)) / 0.0135;
          vec3 tar = vec3(0.062, 0.063, 0.066) * mix(1.0, grain, 0.62);

          float along = vTrack.y;
          float across = vTrack.x;
          float w = max(fwidth(across), 0.004);
          float fade = clamp(1.0 - fwidth(along) * 0.55, 0.0, 1.0);

          // Broad drift along the lap and streaks drawn out by the traffic.
          float drift = sfNoise(vec2(across * 0.22, along * 0.021));
          float streak = sfNoise(vec2(across * 3.1, along * 0.045));
          tar *= 0.84 + drift * 0.26 + (streak - 0.5) * 0.16;

          // Three paving lanes, each laid in its own shade, with a sealed joint between them.
          float laneW = uHalfWidth * 2.0 / 3.0;
          float lane = floor((across + uHalfWidth) / laneW);
          float slab = floor(along / 74.0 + lane * 0.37);
          tar *= 0.95 + 0.1 * sfHash(vec2(lane * 7.3 + 1.0, slab));
          float jx = abs(mod(across + uHalfWidth + laneW * 0.5, laneW) - laneW * 0.5);
          float wob = (sfNoise(vec2(along * 0.6, lane)) - 0.5) * 0.05;
          float inner = step(0.8, uHalfWidth - abs(across));
          tar *= 1.0 - 0.26 * inner * fade * (1.0 - smoothstep(0.018, 0.018 + w * 1.5, abs(jx + wob)));
          float jz = abs(fract(along / 74.0 + lane * 0.37) - 0.5) * 74.0;
          tar *= 1.0 - 0.1 * fade * (1.0 - smoothstep(0.03, 0.03 + fwidth(along) * 1.5, 37.0 - jz));

          // A few resurfaced patches: newer, darker and smoother.
          vec2 cell = vec2(lane, floor(along / 19.0));
          float patchOn = step(0.92, sfHash(cell + 3.7));
          vec2 inCell = vec2(fract((across + uHalfWidth) / laneW), fract(along / 19.0));
          float box = smoothstep(0.06, 0.16, inCell.x) * smoothstep(0.94, 0.84, inCell.x) * smoothstep(0.06, 0.2, inCell.y) * smoothstep(0.86, 0.7, inCell.y);
          sfWear = patchOn * box;
          tar *= 1.0 - 0.11 * sfWear;

          // Dust and marbles off line.
          float edge = smoothstep(uHalfWidth * 0.6, uHalfWidth * 1.0, abs(across) + (drift - 0.5) * 1.2);
          tar = mix(tar, vec3(0.112, 0.104, 0.092), edge * 0.42);
          // Rain: soaked tar turns dark under a film of water, and the water stands in the long
          // ruts the tyres wear along the road, never in round blots.
          float rut = sfNoise(vec2(across * 0.85, along * 0.026)) * 0.62 + sfNoise(vec2(across * 2.7, along * 0.1 + 31.0)) * 0.38;
          sfPool = smoothstep(0.5, 0.24, rut) * smoothstep(0.3, 0.85, uWet);
          sfFilm = smoothstep(0.05, 0.55, uWet);
          tar *= 1.0 - 0.5 * smoothstep(0.02, 0.4, uWet) - 0.08 * sfPool;
          diffuseColor.rgb *= tar;
        }`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        '#include <roughnessmap_fragment>\nroughnessFactor = clamp(mix(mix(roughnessFactor - sfWear * 0.12, 0.34, sfFilm * 0.85), 0.09, sfPool * 0.9), 0.04, 1.0);'
      )
      .replace(
        '#include <normal_fragment_maps>',
        // Standing water is flat: it hides the grain and mirrors the sky.
        '#include <normal_fragment_maps>\nnormal = normalize(mix(normal, nonPerturbedNormal, max(max(sfPool * 0.92, sfFilm * 0.45), min(0.75, uRush * 14.0))));'
      )
      .replace(
        '#include <lights_physical_fragment>',
        // Coarse dry tar has no sheen at a grazing angle; a low sun turned the whole road beige.
        '#include <lights_physical_fragment>\nfloat sfSheen = mix(0.35, 1.0, smoothstep(0.1, 0.6, uWet));\nmaterial.specularColor *= sfSheen;\nmaterial.specularColorBlended *= sfSheen;\nmaterial.specularF90 *= sfSheen;'
      );
  };
  mat.customProgramCacheKey = () => 'asphalt-v7';
  return mat;
}

/** How soaked the asphalt looks, 0 (dry) to 1. */
export function setAsphaltWetness(mat: THREE.Material, wetness: number): void {
  const wet = mat.userData.wet as { value: number } | undefined;
  if (wet) wet.value = wetness;
}

/** Metres of road that pass under the camera while the shutter is open: smears the grain. */
export function setAsphaltRush(mat: THREE.Material, metres: number): void {
  const rush = mat.userData.rush as { value: number } | undefined;
  if (rush) rush.value = metres / 9;
}
