import * as THREE from 'three';
import { COMPOUND_SPECS } from '../../../domain/physics/physics';
import type { TyreCompound } from '../../../domain/types';
import {
  classifyWheelTriangles,
  emptyWheelBoxes,
  isTyreMaterialName,
  WHEEL_CORNERS,
  type WheelCorner,
} from '../geometry/frontWheelSteer';

/**
 * One set of wheels shared by every car on track.
 *
 * The tyres inside the car models lose their shape when the models are simplified for distance
 * (a ten-sided tyre visibly hops as it rolls, and its lettering tears), so the track draws its
 * own: truly round, lettered in the colour of the compound fitted, and with the lettering and
 * spokes smearing into rings at speed, as a camera sees them, instead of flickering.
 */

/** Tyre size the shared geometry is built at (model metres); instances scale from it. */
const RADIUS = 0.354;
const WIDTH = 0.35;
const RIM = 0.25;
const MAX_WHEELS = 80;
const WHEEL_ATTRIBUTE = 'aWheel';

/** Where a model's tyre sits and how big it is (model space). */
export interface WheelFit {
  center: THREE.Vector3;
  radius: number;
  width: number;
}
export type WheelLayout = Record<WheelCorner, WheelFit>;

const layoutCache = new WeakMap<THREE.Object3D, WheelLayout | null>();

/** Reads the four tyres' places and sizes from a car model; null when it has no such meshes. */
export function measureWheels(scene: THREE.Object3D): WheelLayout | null {
  const cached = layoutCache.get(scene);
  if (cached !== undefined) return cached;
  scene.updateMatrixWorld(true);
  const rootInverse = scene.matrixWorld.clone().invert();
  const boxes = emptyWheelBoxes();
  scene.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const mat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
    if (!isTyreMaterialName(mat?.name ?? '')) return;
    classifyWheelTriangles(obj.geometry, rootInverse.clone().multiply(obj.matrixWorld), boxes);
  });
  let layout: WheelLayout | null = null;
  if (WHEEL_CORNERS.every((k) => !boxes[k].isEmpty())) {
    layout = {} as WheelLayout;
    for (const k of WHEEL_CORNERS) {
      const size = boxes[k].getSize(new THREE.Vector3());
      layout[k] = {
        center: boxes[k].getCenter(new THREE.Vector3()),
        radius: Math.max(size.y, size.z) / 2,
        width: size.x,
      };
    }
  }
  layoutCache.set(scene, layout);
  return layout;
}

/** Tread cut into each compound: slicks have none, inters fine grooves, wets deep wide ones. */
export function treadPattern(compound: TyreCompound): 0 | 1 | 2 {
  return compound === 'WET' ? 2 : compound === 'INTER' ? 1 : 0;
}

/** 0 = crisp lettering, 1 = a smooth ring. A shutter starts to smear a wheel at town speeds. */
export function wheelBlur(speedKmh: number): number {
  const t = Math.max(0, Math.min(1, (speedKmh - 25) / 115));
  return t * t * (3 - 2 * t);
}

type ProfilePoint = readonly [x: number, r: number];

/** Outer half of the tyre section, from the bead over the shoulder to the middle of the tread. */
const HALF_NEAR: readonly ProfilePoint[] = [
  // Tucked under the rim's lip, so no daylight shows between rubber and metal.
  [0, 0.225],
  [0.143, 0.248],
  [0.158, 0.258],
  [0.17, 0.278],
  [0.175, 0.3],
  [0.171, 0.32],
  [0.158, 0.338],
  [0.138, 0.3485],
  [0.105, 0.3528],
  [0, RADIUS],
];
const HALF_FAR: readonly ProfilePoint[] = [
  // Tucked under the rim's lip, so no daylight shows between rubber and metal.
  [0, 0.225],
  [0.143, 0.248],
  [0.172, 0.28],
  [0.174, 0.312],
  [0.15, 0.343],
  [0.105, 0.3528],
  [0, RADIUS],
];
/** Radius where the lettered wall ends and the tread begins (v = 0.5 in the texture). */
const SHOULDER_R = 0.338;

/** Texture v of a section point: 0–0.5 up the sidewall, 0.5–1 from the shoulder to mid-tread. */
export function tyreV(x: number, r: number): number {
  if (r <= SHOULDER_R) return (0.5 * Math.max(0, r - 0.248)) / (SHOULDER_R - 0.248);
  return 0.5 + 0.5 * (1 - Math.min(1, Math.abs(x) / 0.158));
}

/** Sweeps a section around the axle (x). `u` runs so lettering reads properly on both walls. */
function sweep(
  out: { pos: number[]; nor: number[]; uv: number[]; idx: number[]; col?: number[] },
  section: readonly ProfilePoint[],
  segments: number,
  side: 1 | -1,
  color?: (i: number) => THREE.Color
): void {
  const base = out.pos.length / 3;
  const n = section.length;
  const normals = section.map((_, i) => {
    const a = section[Math.max(0, i - 1)];
    const b = section[Math.min(n - 1, i + 1)];
    // Perpendicular to the section, pointing away from the tyre's inside.
    const v = new THREE.Vector2(b[1] - a[1], a[0] - b[0]).normalize();
    return v;
  });
  for (let s = 0; s <= segments; s++) {
    const a = (s / segments) * Math.PI * 2;
    const c = Math.cos(a);
    const d = Math.sin(a);
    for (let i = 0; i < n; i++) {
      const [x, r] = section[i];
      out.pos.push(x * side, r * c, r * d);
      out.nor.push(normals[i].x * side, normals[i].y * c, normals[i].y * d);
      out.uv.push(side > 0 ? 1 - s / segments : s / segments, tyreV(x, r));
      if (color && out.col) out.col.push(...color(i).toArray());
    }
  }
  for (let s = 0; s < segments; s++) {
    for (let i = 0; i < n - 1; i++) {
      const p = base + s * n + i;
      const q = p + n;
      if (side > 0) out.idx.push(p, p + 1, q, q, p + 1, q + 1);
      else out.idx.push(p, q, p + 1, q, q + 1, p + 1);
    }
  }
}

function toGeometry(d: { pos: number[]; nor: number[]; uv: number[]; idx: number[]; col?: number[] }) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(d.pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(d.nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(d.uv, 2));
  if (d.col) g.setAttribute('color', new THREE.Float32BufferAttribute(d.col, 3));
  g.setIndex(d.idx);
  return g;
}

/** A round tyre, axle along x, centred on the origin. */
export function buildTyreGeometry(detail: 'near' | 'far'): THREE.BufferGeometry {
  const d = { pos: [], nor: [], uv: [], idx: [] };
  const section = detail === 'near' ? HALF_NEAR : HALF_FAR;
  const segments = detail === 'near' ? 72 : 36;
  sweep(d, section, segments, 1);
  sweep(d, section, segments, -1);
  return toGeometry(d);
}

const SPOKES = 10;

/** Rim, axle along x, outboard face towards +x: lip, barrel, twin-edged spokes and wheel nut. */
export function buildRimGeometry(detail: 'near' | 'far'): THREE.BufferGeometry {
  const d = { pos: [] as number[], nor: [] as number[], uv: [] as number[], idx: [] as number[], col: [] as number[] };
  const lip = new THREE.Color('#565b62');
  const barrel = new THREE.Color('#131518');
  const dark = new THREE.Color('#08090a');
  const spoke = new THREE.Color('#33373d');
  const nut = new THREE.Color('#8d8f94');
  const segments = detail === 'near' ? 48 : 24;

  // Sections run inwards here, so they face the axle and the camera, not the tyre.
  const flip = (points: ProfilePoint[]) => points.slice().reverse();
  const outer: ProfilePoint[] = [[0.146, RIM + 0.002], [0.156, 0.249], [0.157, 0.241], [0.147, 0.235], [0.05, 0.228]];
  sweep(d, flip(outer), segments, 1, (i) => (i <= 1 ? barrel : lip));
  sweep(d, flip([[0.05, 0.228], [0.045, 0.02]]), segments, 1, () => dark);
  sweep(d, flip([[0.146, RIM + 0.002], [0.152, 0.24], [0.1, 0.23]]), segments, -1, () => barrel);
  sweep(d, flip([[0.1, 0.23], [0.112, 0.2], [0.11, 0.02]]), segments, -1, () => dark);
  // Hub dish and nut
  sweep(d, flip([[0.118, 0.062], [0.134, 0.054], [0.136, 0.03]]), detail === 'near' ? 24 : 10, 1, () => spoke);
  sweep(d, flip([[0.134, 0.034], [0.158, 0.03], [0.168, 0.02], [0.168, 0.0005]]), detail === 'near' ? 16 : 8, 1, () => nut);

  // Spokes: tapered bars dished towards the hub, with side walls so they read as solid metal.
  const quad = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, e: THREE.Vector3, col: THREE.Color) => {
    const normal = b.clone().sub(a).cross(c.clone().sub(a)).normalize();
    const base = d.pos.length / 3;
    for (const p of [a, b, c, e]) {
      d.pos.push(p.x, p.y, p.z);
      d.nor.push(normal.x, normal.y, normal.z);
      d.uv.push(0, 0);
      d.col.push(col.r, col.g, col.b);
    }
    d.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  };
  for (let s = 0; s < SPOKES; s++) {
    const a = (s / SPOKES) * Math.PI * 2;
    const at = (x: number, r: number, off: number) =>
      new THREE.Vector3(x, r * Math.cos(a) - off * Math.sin(a), r * Math.sin(a) + off * Math.cos(a));
    const inL = at(0.13, 0.05, -0.009);
    const inR = at(0.13, 0.05, 0.009);
    const outL = at(0.149, 0.237, -0.019);
    const outR = at(0.149, 0.237, 0.019);
    quad(inL, outL, outR, inR, spoke);
    if (detail === 'far') continue;
    const back = (v: THREE.Vector3) => new THREE.Vector3(v.x - 0.034, v.y, v.z);
    quad(back(inL), back(outL), outL, inL, barrel);
    quad(inR, outR, back(outR), back(inR), barrel);
  }
  return toGeometry(d);
}

/** Thin dished disc just outside the spokes: what turning spokes blur into. */
function buildSpinDiscGeometry(): THREE.BufferGeometry {
  const d = { pos: [] as number[], nor: [] as number[], uv: [] as number[], idx: [] as number[], col: [] as number[] };
  const tones = ['#2b2f34', '#202327', '#34383e', '#3f444b'].map((c) => new THREE.Color(c));
  sweep(
    d,
    [[0.145, 0.04], [0.148, 0.11], [0.153, 0.19], [0.156, 0.236]],
    40,
    1,
    (i) => tones[i]
  );
  return toGeometry(d);
}

const TEX_W = 2048;
const TEX_H = 256;
let sidewallTexture: THREE.DataTexture | null = null;

/** Mean over a wrapped window of `half` texels each side, for one row. */
function blurRow(src: Float32Array, dst: Float32Array, half: number): void {
  const n = src.length;
  let sum = 0;
  for (let i = -half; i <= half; i++) sum += src[(i + n) % n];
  for (let i = 0; i < n; i++) {
    dst[i] = sum / (2 * half + 1);
    sum += src[(i + half + 1) % n] - src[(i - half + n) % n];
  }
}

/**
 * Tyre texture, tinted per car in the shader. Red: crisp lettering; green: the same smeared over
 * a tenth of a turn; blue: over the whole turn (a ring); alpha: rubber tone.
 */
export function getTyreTexture(): THREE.DataTexture {
  if (sidewallTexture) return sidewallTexture;
  const canvas = document.createElement('canvas');
  canvas.width = TEX_W;
  canvas.height = TEX_H;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, TEX_W, TEX_H);
  ctx.fillStyle = '#fff';
  ctx.strokeStyle = '#fff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  // Canvas y grows down and v grows up: the sidewall is the lower half, its top the shoulder.
  const y = (v: number) => TEX_H * (1 - v);
  const word = (text: string, u: number, width: number) => {
    ctx.save();
    ctx.translate(u * TEX_W, y(0.265));
    ctx.lineWidth = 5;
    ctx.lineJoin = 'round';
    ctx.font = `italic 900 80px "Arial Black", Arial, Helvetica, sans-serif`;
    ctx.scale((width * TEX_W) / ctx.measureText(text).width, 1);
    ctx.fillText(text, 0, 0);
    ctx.strokeText(text, 0, 0);
    ctx.restore();
  };
  word('PIRELLI', 0.25, 0.2);
  word('P ZERO', 0.75, 0.19);
  // Coloured bands sweeping between the two names.
  for (const [from, to] of [[0.385, 0.615], [0.885, 1.115]]) {
    for (const shift of [0, -1]) {
      ctx.fillRect((from + shift) * TEX_W, y(0.36), (to - from) * TEX_W, 9);
      ctx.fillRect((from + shift + 0.012) * TEX_W, y(0.2), (to - from - 0.024) * TEX_W, 5);
    }
  }
  const px = ctx.getImageData(0, 0, TEX_W, TEX_H).data;

  const data = new Uint8Array(TEX_W * TEX_H * 4);
  const row = new Float32Array(TEX_W);
  const a = new Float32Array(TEX_W);
  const b = new Float32Array(TEX_W);
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let j = 0; j < TEX_H; j++) {
    const v = (j + 0.5) / TEX_H;
    const srcRow = TEX_H - 1 - j; // DataTexture rows start at the bottom
    let mean = 0;
    for (let i = 0; i < TEX_W; i++) mean += row[i] = px[(srcRow * TEX_W + i) * 4];
    mean /= TEX_W;
    blurRow(row, a, 70);
    blurRow(a, b, 70);
    // Moulded rings on the wall; on the tread, wear bands that run around the tyre.
    const tone =
      v < 0.5
        ? 118 + (Math.abs(v - 0.43) < 0.012 || Math.abs(v - 0.09) < 0.012 ? 34 : 0)
        : 134 + (rnd() - 0.5) * 34 + (v > 0.62 ? 16 : 0);
    let grain = 0;
    for (let i = 0; i < TEX_W; i++) {
      const o = (j * TEX_W + i) * 4;
      grain += (rnd() - 0.5) * 20 - grain * 0.12;
      data[o] = row[i];
      data[o + 1] = b[i];
      data[o + 2] = Math.min(255, mean * 1.15);
      data[o + 3] = Math.max(0, Math.min(255, tone + (v < 0.5 ? 0 : grain)));
    }
  }
  const tex = new THREE.DataTexture(data, TEX_W, TEX_H, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  sidewallTexture = tex;
  return tex;
}

function createTyreMaterial(anisotropy: number): THREE.MeshStandardMaterial {
  const map = getTyreTexture();
  map.anisotropy = anisotropy;
  const mat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.78, metalness: 0, map });
  mat.name = 'car_tyre';
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nattribute vec4 ${WHEEL_ATTRIBUTE};\nvarying vec4 vWheel;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\nvWheel = ${WHEEL_ATTRIBUTE};`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec4 vWheel;')
      .replace(
        '#include <map_fragment>',
        /* glsl */ `
        vec4 tyre = texture2D(map, vMapUv);
        // The attribute packs the tread pattern and the blur: pattern * 2 + blur.
        float pattern = floor(vWheel.a * 0.5 + 0.001);
        float blur = clamp(vWheel.a - pattern * 2.0, 0.0, 1.0);
        float mark = blur < 0.5 ? mix(tyre.r, tyre.g, blur * 2.0) : mix(tyre.g, tyre.b, blur * 2.0 - 1.0);
        // Lettering belongs to the sidewall: far away its colour bled over the whole tread.
        mark *= 1.0 - smoothstep(0.455, 0.49, vMapUv.y);
        float groove = 0.0;
        if (pattern > 0.5 && vMapUv.y > 0.5) {
          // across: 0 mid-tread, 1 at the shoulder. Swept grooves meet in a V at the middle.
          float across = 1.0 - (vMapUv.y - 0.5) * 2.0;
          bool deep = pattern > 1.5;
          float at = vMapUv.x * (deep ? 26.0 : 34.0) + across * (deep ? 1.7 : 1.35);
          float width = deep ? 0.19 : 0.12;
          float soft = fwidth(at);
          float swept = 1.0 - smoothstep(width - soft, width + soft, abs(fract(at) - 0.5));
          // Turning or far away, the separate grooves average out.
          swept = mix(swept, width * 2.0, max(blur, smoothstep(0.35, 0.9, soft)));
          float ring = 1.0 - smoothstep(0.0, 0.02, abs(across - (deep ? 0.0 : 0.42)) - (deep ? 0.05 : 0.018));
          groove = max(swept * smoothstep(0.04, 0.12, across), ring) * (1.0 - smoothstep(0.93, 1.0, across));
        }
        diffuseColor.rgb = mix(vec3(0.024, 0.0238, 0.0245) * (0.2 + tyre.a * 1.55), vWheel.rgb, mark * 0.92) * (1.0 - groove * 0.8);`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        '#include <roughnessmap_fragment>\nroughnessFactor = mix(0.52, 0.94 - tyre.a * 0.34, smoothstep(0.44, 0.56, vMapUv.y));'
      );
  };
  return mat;
}

function createSpinDiscMaterial(): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.42,
    metalness: 0.7,
    transparent: true,
    depthWrite: false,
  });
  mat.name = 'car_spin_disc';
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>\nattribute vec4 ${WHEEL_ATTRIBUTE};\nvarying float vSpin;\nvarying float vHeat;\nvarying float vHub;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>\nvSpin = mod(${WHEEL_ATTRIBUTE}.a, 2.0);\nvHeat = ${WHEEL_ATTRIBUTE}.r;\nvHub = length(position.yz);`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vSpin;\nvarying float vHeat;\nvarying float vHub;')
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.a *= vSpin * 0.86;')
      .replace(
        '#include <emissivemap_fragment>',
        /* glsl */ `#include <emissivemap_fragment>
        {
          // The carbon disc seen through the turning spokes: orange at its working edge, red around.
          float disc = smoothstep(0.085, 0.115, vHub) * (1.0 - smoothstep(0.135, 0.17, vHub));
          float heat = vHeat * vHeat;
          totalEmissiveRadiance += disc * heat * mix(vec3(0.5, 0.02, 0.002), vec3(1.35, 0.3, 0.035), heat);
        }`
      );
  };
  return mat;
}

export interface CarWheelPose {
  /** Road-plane pose of the car (model space → world). */
  ground: THREE.Matrix4;
  layout: WheelLayout;
  spin: number;
  flAngle: number;
  frAngle: number;
  compound: TyreCompound;
  speedKmh: number;
  detail: 'near' | 'far';
  /** The selected car keeps the sculpted rim of its own model. */
  ownRim?: boolean;
  /** Glow of the brake discs, 0 (cold) to 1. */
  brakeHeat?: number;
}

export interface CarWheels {
  group: THREE.Group;
  begin(environment: THREE.Texture | null, wetness: number): void;
  add(car: CarWheelPose): void;
  commit(): void;
  dispose(): void;
}

export function createCarWheels(anisotropy: number, castShadow: boolean): CarWheels {
  const tyreMat = createTyreMaterial(anisotropy);
  const rimMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.36, metalness: 0.75 });
  const discMat = createSpinDiscMaterial();
  const group = new THREE.Group();
  group.name = 'CarWheels';

  const make = (geometry: THREE.BufferGeometry, material: THREE.Material, shadow: boolean) => {
    geometry.setAttribute(
      WHEEL_ATTRIBUTE,
      new THREE.InstancedBufferAttribute(new Float32Array(MAX_WHEELS * 4), 4).setUsage(THREE.DynamicDrawUsage)
    );
    const mesh = new THREE.InstancedMesh(geometry, material, MAX_WHEELS);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    mesh.castShadow = shadow && castShadow;
    mesh.receiveShadow = shadow && castShadow;
    mesh.count = 0;
    mesh.visible = false;
    group.add(mesh);
    return mesh;
  };
  const tyres = {
    near: make(buildTyreGeometry('near'), tyreMat, true),
    far: make(buildTyreGeometry('far'), tyreMat, true),
  };
  const rims = {
    near: make(buildRimGeometry('near'), rimMat, false),
    far: make(buildRimGeometry('far'), rimMat, false),
  };
  const discs = make(buildSpinDiscGeometry(), discMat, false);
  const meshes = [tyres.near, tyres.far, rims.near, rims.far, discs];

  const tints = new Map(
    (Object.keys(COMPOUND_SPECS) as TyreCompound[]).map((c) => [c, new THREE.Color(COMPOUND_SPECS[c].color)])
  );
  const heatTint = new THREE.Color();
  const euler = new THREE.Euler(0, 0, 0, 'YXZ');
  const quat = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  const mat = new THREE.Matrix4();

  const put = (mesh: THREE.InstancedMesh, tint: THREE.Color, blur: number) => {
    if (mesh.count >= MAX_WHEELS) return;
    mesh.setMatrixAt(mesh.count, mat);
    (mesh.geometry.getAttribute(WHEEL_ATTRIBUTE) as THREE.InstancedBufferAttribute).setXYZW(
      mesh.count,
      tint.r,
      tint.g,
      tint.b,
      blur
    );
    mesh.count++;
  };

  return {
    group,
    begin(environment, wetness) {
      for (const m of meshes) m.count = 0;
      for (const m of [tyreMat, rimMat, discMat]) if (m.envMap !== environment) m.envMap = environment;
      tyreMat.envMapIntensity = 0.55 + 0.5 * wetness;
      rimMat.envMapIntensity = discMat.envMapIntensity = 1.1;
    },
    add({ ground, layout, spin, flAngle, frAngle, compound, speedKmh, detail, ownRim, brakeHeat = 0 }) {
      const tint = tints.get(compound) ?? tints.get('MEDIUM')!;
      const blur = wheelBlur(speedKmh);
      const packed = treadPattern(compound) * 2 + blur;
      for (const k of WHEEL_CORNERS) {
        const fit = layout[k];
        // The outboard face is +x: wheels on the −x side are turned around, so they roll reversed.
        const turned = fit.center.x < 0;
        const steer = k === 'fl' ? flAngle : k === 'fr' ? frAngle : 0;
        euler.set(turned ? -spin : spin, steer + (turned ? Math.PI : 0), 0);
        quat.setFromEuler(euler);
        const r = fit.radius / RADIUS;
        scale.set(fit.width / WIDTH, r, r);
        mat.compose(fit.center, quat, scale).premultiply(ground);
        put(tyres[detail], tint, packed);
        if (!ownRim) put(rims[detail], tint, packed);
        // The blurred disc has no lettering to tint, so its red channel carries the brake heat.
        if (blur > 0.02) put(discs, heatTint.setRGB(brakeHeat * (k === 'fl' || k === 'fr' ? 1 : 0.7), 0, 0), packed);
      }
    },
    commit() {
      for (const m of meshes) {
        m.visible = m.count > 0;
        if (!m.visible) continue;
        m.instanceMatrix.needsUpdate = true;
        m.geometry.getAttribute(WHEEL_ATTRIBUTE).needsUpdate = true;
      }
    },
    dispose() {
      for (const m of meshes) {
        m.geometry.dispose();
        m.dispose();
      }
      for (const m of [tyreMat, rimMat, discMat]) m.dispose();
    },
  };
}
