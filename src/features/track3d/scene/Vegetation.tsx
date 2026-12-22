import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { buildTreeGeometry, type ForestLayout, type TreeInstance } from '../geometry/vegetation';
import { getTreelineTexture } from '../textures/proceduralTextures';
import { FOLIAGE_ALPHA_TEST, getFoliageAtlas } from '../textures/foliageTexture';
import type { ForestSpec, TreeSpecies } from '../themes/circuitThemes';

/** Rings of distant trees: [radius relative to the planted square, height in metres]. */
const TREELINES: Array<[number, number]> = [
  [0.98, 16],
  [1.08, 22],
  [1.2, 29],
];

function Treelines({ layout, spec, gain }: { layout: ForestLayout; spec: ForestSpec; gain: number }) {
  const gl = useThree((s) => s.gl);
  const { geometry, material } = useMemo(() => {
    const pos: number[] = [];
    const nor: number[] = [];
    const uv: number[] = [];
    const idx: number[] = [];
    const SEGS = 72;
    TREELINES.forEach(([k, h], r) => {
      const base = pos.length / 3;
      const repeats = Math.round((Math.PI * 2 * k * layout.halfSize) / (h * 8));
      for (let i = 0; i <= SEGS; i++) {
        const a = (i / SEGS) * Math.PI * 2;
        // A rounded square, so the ring hugs the planted area.
        const sq = 1 / Math.pow(Math.abs(Math.cos(a)) ** 5 + Math.abs(Math.sin(a)) ** 5, 0.2);
        const rad = k * layout.halfSize * sq * (1 + 0.03 * Math.sin(a * 7 + r * 2));
        const x = layout.center[0] + Math.cos(a) * rad;
        const z = layout.center[1] + Math.sin(a) * rad;
        pos.push(x, -1.5, z, x, h, z);
        nor.push(0, 1, 0, 0, 1, 0);
        uv.push((i / SEGS) * repeats, 0, (i / SEGS) * repeats, 1);
        if (i < SEGS) idx.push(base + i * 2, base + i * 2 + 1, base + i * 2 + 2, base + i * 2 + 1, base + i * 2 + 3, base + i * 2 + 2);
      }
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    const m = new THREE.MeshLambertMaterial({
      map: getTreelineTexture(gl.capabilities.getMaxAnisotropy()),
      color: earthy(spec.leaf[0]).lerp(earthy(spec.leaf[1]), 0.35).multiplyScalar(1.05 * gain),
      alphaTest: 0.5,
      side: THREE.DoubleSide,
    });
    m.onBeforeCompile = (shader) => {
      // Lit from above whichever side is seen.
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <normal_fragment_begin>',
        'vec3 normal = normalize(vNormal);\nvec3 nonPerturbedNormal = normal;'
      );
    };
    m.customProgramCacheKey = () => 'treeline-v1';
    m.userData.clean = 'keep';
    return { geometry: g, material: m };
  }, [gl, layout, spec, gain]);
  useEffect(
    () => () => {
      geometry.dispose();
      material.dispose();
    },
    [geometry, material]
  );
  return <mesh geometry={geometry} material={material} frustumCulled={false} />;
}

/**
 * Trees are grouped in square sectors (metres) so whole groups are skipped when off camera.
 * Far crowns are a few triangles each: bigger groups there save draw calls at no real cost.
 */
const SECTOR = { near: 180, far: 420 };
/** Without shadows (the battery-saving profile, phones) draw calls matter most. */
const SECTOR_LITE = { near: 300, far: 900 };
/** Trees farther than this from the track use the light crown. */
const FAR_FROM_TRACK = 62;
const VARIANTS = 2;

/** Takes the digital edge off a palette green. */
const earthy = (hex: string): THREE.Color => {
  const c = new THREE.Color(hex);
  const grey = c.r * 0.3 + c.g * 0.59 + c.b * 0.11;
  return c.lerp(new THREE.Color(grey, grey, grey), 0.17);
};

/** Lifts a leaf hex colour to a multiplier for the (bright, neutral) leaf atlas. */
const LEAF_GAIN = 0.92;
const CLEAN_GAIN = 2.3;

/**
 * The circuit's trees and hedges. One material for everything and one instanced mesh per
 * sector, species and detail level, swaying lightly in the wind.
 */
export function Vegetation({
  layout,
  spec,
  castShadow,
  smoothEdges,
  clean = false,
}: {
  layout: ForestLayout;
  spec: ForestSpec;
  castShadow: boolean;
  /** Antialiased leaf edges (needs a multisampled target). */
  smoothEdges: boolean;
  /** The pastel "Limpio" style wants lighter crowns. */
  clean?: boolean;
}) {
  const gain = clean ? CLEAN_GAIN : 1;
  const gl = useThree((s) => s.gl);

  const { material, windTime } = useMemo(() => {
    const atlas = getFoliageAtlas(gl.capabilities.getMaxAnisotropy());
    // Lambert: leaves have no grazing-angle sheen, which bleached backlit crowns to white.
    const mat = new THREE.MeshLambertMaterial({
      map: atlas,
      color: new THREE.Color(gain, gain, gain),
      vertexColors: true,
      alphaTest: FOLIAGE_ALPHA_TEST,
      alphaToCoverage: smoothEdges,
      side: THREE.DoubleSide,
    });
    mat.name = 'foliage';
    mat.userData.clean = 'keep';
    const time = { value: 0 };
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uWind = time;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nuniform float uWind;')
        .replace(
          '#include <color_vertex>',
          /* glsl */ `#include <color_vertex>
          // Trunks (the bark cell of the atlas) do not take the leaf tint.
          if (uv.x > 0.5 && uv.y < 0.5) vColor.rgb = color.rgb * vec3(0.33, 0.33, 0.31);`
        )
        .replace(
          '#include <begin_vertex>',
          /* glsl */ `#include <begin_vertex>
          #ifdef USE_INSTANCING
          {
            float ph = instanceMatrix[3].x * 0.13 + instanceMatrix[3].z * 0.17;
            float lift = max(0.0, position.y - 1.0);
            float sway = sin(uWind * 1.1 + ph) * 0.012 + sin(uWind * 2.7 + ph * 3.0 + position.x * 0.8) * 0.007;
            transformed.x += sway * lift;
            transformed.z += sway * lift * 0.6;
          }
          #endif`
        );
      // Both faces of a leaf card keep the crown's soft normal: never flip it by facing.
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <normal_fragment_begin>',
        'vec3 normal = normalize(vNormal);\nvec3 nonPerturbedNormal = normal;'
      ).replace(
        // Sunlight filtering through the leaves: never fully black on the shaded side.
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * 0.055;'
      );
    };
    mat.customProgramCacheKey = () => 'foliage-v5';
    return { material: mat, windTime: time };
  }, [gl, smoothEdges, gain]);

  const { meshes, geometries } = useMemo(() => {
    const geoCache = new Map<string, THREE.BufferGeometry>();
    const geometryFor = (sp: TreeSpecies, detail: 'near' | 'far', variant: number) => {
      const key = `${sp}:${detail}:${variant}`;
      let g = geoCache.get(key);
      if (!g) {
        g = buildTreeGeometry(sp, detail, 11 + variant * 17);
        geoCache.set(key, g);
      }
      return g;
    };
    const sectors = castShadow ? SECTOR : SECTOR_LITE;
    const variants = castShadow ? VARIANTS : 1;
    const groups = new Map<string, { geo: THREE.BufferGeometry; list: TreeInstance[]; near: boolean }>();
    for (const t of layout.trees) {
      const near = t.trackDist < FAR_FROM_TRACK;
      const variant = near && t.species !== 'shrub' ? Math.floor(t.tint * 97) % variants : 0;
      const sector = near ? sectors.near : sectors.far;
      const sx = Math.floor(t.x / sector);
      const sz = Math.floor(t.z / sector);
      const key = `${t.species}:${near ? 'n' : 'f'}${variant}:${sx}:${sz}`;
      let g = groups.get(key);
      if (!g) {
        g = { geo: geometryFor(t.species, near ? 'near' : 'far', variant), list: [], near };
        groups.set(key, g);
      }
      g.list.push(t);
    }

    const leafA = earthy(spec.leaf[0]);
    const leafB = earthy(spec.leaf[1]);
    // The leaf atlas is greenish: blossom needs the complement to come out in its own hue.
    const blossom = spec.blossom ? new THREE.Color(spec.blossom.color).multiply(new THREE.Color(1.9, 1.5, 2.7)) : null;
    const color = new THREE.Color();
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    const p = new THREE.Vector3();
    const s = new THREE.Vector3();
    const out: THREE.InstancedMesh[] = [];
    for (const [key, g] of groups) {
      const mesh = new THREE.InstancedMesh(g.geo, material, g.list.length);
      mesh.name = `veg:${key}`;
      for (let i = 0; i < g.list.length; i++) {
        const t = g.list[i];
        e.set((t.tint - 0.5) * 0.07, t.rotY, 0);
        q.setFromEuler(e);
        const tall = 0.9 + ((t.tint * 7.3) % 1) * 0.24;
        m.compose(p.set(t.x, t.y, t.z), q, s.set(t.scale, t.scale * tall, t.scale));
        mesh.setMatrixAt(i, m);
        if (blossom && t.species !== 'shrub' && (t.tint * 13.7) % 1 < spec.blossom!.share) color.copy(blossom);
        else color.copy(leafA).lerp(leafB, t.tint);
        if (t.species === 'conifer') color.multiplyScalar(0.74);
        mesh.setColorAt(i, color.multiplyScalar(LEAF_GAIN));
      }
      mesh.castShadow = castShadow && g.near;
      mesh.receiveShadow = castShadow && g.near;
      mesh.matrixAutoUpdate = false;
      mesh.computeBoundingSphere();
      out.push(mesh);
    }
    return { meshes: out, geometries: [...geoCache.values()] };
  }, [layout, spec, material, castShadow]);

  useEffect(() => () => meshes.forEach((mesh) => mesh.dispose()), [meshes]);
  useEffect(() => () => geometries.forEach((g) => g.dispose()), [geometries]);
  useEffect(() => () => material.dispose(), [material]);

  useFrame(({ clock }) => {
    windTime.value = clock.elapsedTime;
  });

  return (
    <group>
      {meshes.map((mesh) => (
        <primitive key={mesh.uuid} object={mesh} />
      ))}
      {spec.cover > 0.4 && <Treelines layout={layout} spec={spec} gain={gain} />}
    </group>
  );
}
