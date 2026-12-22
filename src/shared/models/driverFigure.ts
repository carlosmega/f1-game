import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { DriverDefinition, TeamDefinition } from '../../domain/types';

/**
 * The driver in the cockpit: a full-face helmet, neck restraint, overalls, arms and steering
 * wheel in one mesh. The paint is worked out in the shader from the position on the helmet, so
 * all twenty drivers share one instanced draw and each still wears a design of their own.
 */

/** Centre of the helmet in car space (metres, nose towards +z). */
const HEAD = new THREE.Vector3(0, 0.68, 0.08);
/** Where the hands hold the RB22's steering wheel. */
const HANDS = new THREE.Vector3(0.122, 0.588, 0.65);

const PART = { helmet: 0, suit: 1, glove: 2, carbon: 3, wheel: 4 } as const;

const smooth = (a: number, b: number, v: number) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Shell of a racing helmet: chin bar pushed forward, tucked neck, flat base and a rear lip. */
function helmetShell(cols: number, rows: number): THREE.BufferGeometry {
  const pos: number[] = [0, 0.15, -0.004];
  const index: number[] = [];
  for (let r = 1; r <= rows; r++) {
    const polar = (r / rows) * Math.PI * 0.86;
    for (let c = 0; c < cols; c++) {
      const turn = (c / cols) * Math.PI * 2;
      const dx = Math.sin(polar) * Math.sin(turn);
      const dy = Math.cos(polar);
      const dz = Math.sin(polar) * Math.cos(turn);
      const chin = smooth(0.3, 0.9, dz) * smooth(0.05, -0.5, dy);
      const neck = smooth(0.1, 0.8, -dz) * smooth(-0.1, -0.75, dy);
      const lip = smooth(0.45, 0.85, -dz) * Math.max(0, 1 - Math.abs(dy - 0.3) / 0.16);
      const visor = smooth(-0.34, -0.2, dy) * smooth(0.44, 0.3, dy) * smooth(-0.25, 0.05, dz);
      const swell = 1 + 0.022 * visor;
      const x = 0.134 * dx * swell * (1 - 0.13 * chin);
      const y = Math.max(0.15 * dy, -0.112 - 0.014 * chin);
      const z = 0.166 * dz * swell + 0.02 * chin + 0.034 * neck - 0.013 * lip;
      pos.push(x, y, z);
    }
  }
  for (let c = 0; c < cols; c++) index.push(0, 1 + c, 1 + ((c + 1) % cols));
  for (let r = 1; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const a = 1 + (r - 1) * cols + c;
      const b = 1 + (r - 1) * cols + ((c + 1) % cols);
      index.push(a, a + cols, b, b, a + cols, b + cols);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(index);
  geo.computeVertexNormals();
  return geo.translate(HEAD.x, HEAD.y, HEAD.z);
}

/** Marks which part a piece is and how far each vertex follows the hands to the wheel. */
function tag(geo: THREE.BufferGeometry, part: number, reach: number | ((i: number) => number)): THREE.BufferGeometry {
  const n = geo.getAttribute('position').count;
  const data = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    data[i * 2] = part;
    data[i * 2 + 1] = typeof reach === 'number' ? reach : reach(i);
  }
  geo.setAttribute('aPart', new THREE.BufferAttribute(data, 2));
  geo.deleteAttribute('uv');
  if (!geo.index) geo.setIndex([...Array(n).keys()]);
  return geo;
}

function arm(side: number): THREE.BufferGeometry {
  const steps = 8;
  const around = 8;
  const path = new THREE.CatmullRomCurve3([
    new THREE.Vector3(side * 0.165, 0.5, 0.12),
    new THREE.Vector3(side * 0.195, 0.475, 0.3),
    new THREE.Vector3(side * 0.18, 0.5, 0.48),
    new THREE.Vector3(side * HANDS.x, HANDS.y, HANDS.z - 0.035),
  ]);
  const geo = new THREE.TubeGeometry(path, steps, 0.046, around, false);
  const p = geo.getAttribute('position');
  const c = new THREE.Vector3();
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    const t = Math.floor(i / (around + 1)) / steps;
    path.getPointAt(t, c);
    v.fromBufferAttribute(p, i).sub(c).multiplyScalar(1.12 - 0.42 * t).add(c);
    p.setXYZ(i, v.x, v.y, v.z);
  }
  return tag(geo, PART.suit, (i) => (Math.floor(i / (around + 1)) / steps) ** 1.4);
}

function steeringWheel(): THREE.BufferGeometry {
  const s = new THREE.Shape();
  s.moveTo(-0.085, -0.055);
  s.quadraticCurveTo(0, -0.075, 0.085, -0.055);
  s.quadraticCurveTo(0.14, -0.045, 0.138, 0.01);
  s.quadraticCurveTo(0.135, 0.058, 0.095, 0.05);
  s.lineTo(-0.095, 0.05);
  s.quadraticCurveTo(-0.135, 0.058, -0.138, 0.01);
  s.quadraticCurveTo(-0.14, -0.045, -0.085, -0.055);
  const geo = new THREE.ExtrudeGeometry(s, { depth: 0.014, bevelSize: 0.005, bevelThickness: 0.006, bevelSegments: 1, curveSegments: 4 });
  return tag(geo.rotateX(0.25).translate(0, HANDS.y, HANDS.z + 0.02), PART.wheel, 1);
}

let shared: THREE.BufferGeometry | null = null;
/** Shared by every car; about 2.6K triangles. */
export function driverFigureGeometry(): THREE.BufferGeometry {
  if (shared) return shared;
  const parts = [
    tag(helmetShell(34, 24), PART.helmet, 0),
    tag(new THREE.SphereGeometry(0.16, 16, 10).scale(1.34, 0.72, 0.9).translate(0, 0.49, 0.1), PART.suit, 0),
    // Neck restraint: a carbon yoke behind the helmet with two arms over the shoulders.
    tag(new THREE.TorusGeometry(0.098, 0.02, 6, 14, Math.PI).rotateX(-Math.PI / 2).translate(0, 0.575, 0.07), PART.carbon, 0),
    ...[-1, 1].flatMap((side) => [
      tag(new THREE.CapsuleGeometry(0.021, 0.12, 2, 8).rotateX(1.25).translate(side * 0.092, 0.572, 0.145), PART.carbon, 0),
      arm(side),
      tag(new THREE.SphereGeometry(0.036, 10, 8).scale(0.85, 1.25, 1.1).translate(side * HANDS.x, HANDS.y, HANDS.z), PART.glove, 1),
    ]),
    steeringWheel(),
  ];
  shared = mergeGeometries(parts)!;
  parts.forEach((g) => g.dispose());
  return shared;
}

/** How far the hands move from the RB22's wheel, and whether the car needs a wheel drawn. */
export interface CockpitFit {
  hands: readonly [number, number, number];
  wheel: boolean;
}

const RB22_FIT: CockpitFit = { hands: [0, 0, 0], wheel: false };
/** The team models came without their steering wheel; only its lights are left. */
const FITS: Readonly<Record<string, CockpitFit>> = {
  mercedes: { hands: [0, -0.02, -0.085], wheel: true },
  ferrari: { hands: [0, 0.05, -0.2], wheel: true },
};
/** `ownModel` is false while a team still races the stand-in RB22. */
export const cockpitFit = (teamId: string, ownModel = true): CockpitFit => (ownModel ? FITS[teamId] : undefined) ?? RB22_FIT;

/** 0 stripe over the crown, 1 sweep from chin to nape, 2 zigzag flash, 3 ringed crown. */
export type HelmetPattern = 0 | 1 | 2 | 3;
export interface HelmetDesign {
  base: string;
  second: string;
  accent: string;
  pattern: HelmetPattern;
}

/** Colours in the spirit of each driver's helmet; no sponsor or personal marks. */
const DESIGNS: Readonly<Record<string, HelmetDesign>> = {
  nor: { base: '#d8f21a', second: '#14171d', accent: '#ff5fa2', pattern: 2 },
  pia: { base: '#1d4fa8', second: '#ff8000', accent: '#f2f4f6', pattern: 1 },
  lec: { base: '#f3f3f1', second: '#d5001f', accent: '#15161a', pattern: 1 },
  ham: { base: '#f7e600', second: '#6a1fb0', accent: '#15161a', pattern: 0 },
  ver: { base: '#f2f3f5', second: '#13244f', accent: '#e8202c', pattern: 3 },
  had: { base: '#101c3d', second: '#e23030', accent: '#f2f3f5', pattern: 2 },
  rus: { base: '#1549c8', second: '#0b0f18', accent: '#ff2a3c', pattern: 1 },
  ant: { base: '#f4f5f6', second: '#00a19b', accent: '#e02a35', pattern: 0 },
  alo: { base: '#1b6fe0', second: '#ffd200', accent: '#e4002b', pattern: 1 },
  str: { base: '#f2f3f4', second: '#c8102e', accent: '#0d3b36', pattern: 3 },
  sai: { base: '#e6202b', second: '#0c2350', accent: '#ffd23a', pattern: 2 },
  alb: { base: '#f3f4f6', second: '#d01932', accent: '#12327a', pattern: 0 },
  gas: { base: '#eef1f5', second: '#0a57c2', accent: '#ff5aa5', pattern: 2 },
  col: { base: '#6cb8ee', second: '#f5f7f9', accent: '#f4c430', pattern: 0 },
  law: { base: '#15171c', second: '#f0f2f4', accent: '#e0262f', pattern: 3 },
  tsu: { base: '#f4f4f4', second: '#d8001d', accent: '#163a8c', pattern: 3 },
  oco: { base: '#e9ecef', second: '#1a56c4', accent: '#e02634', pattern: 1 },
  bea: { base: '#1c2b52', second: '#f1f3f5', accent: '#e9333f', pattern: 0 },
  hul: { base: '#dfe64a', second: '#16181c', accent: '#f0f2f4', pattern: 1 },
  bor: { base: '#0f8f4c', second: '#f7d417', accent: '#1746a8', pattern: 2 },
};

type FigureDriver = Pick<DriverDefinition, 'id' | 'teamId'>;
type FigureTeam = Pick<TeamDefinition, 'id' | 'primaryColor' | 'secondaryColor' | 'accentColor'>;

/** A driver's helmet; anyone without a design gets one in team colours that team mates do not share. */
export function helmetDesign(driverId: string, team: FigureTeam): HelmetDesign {
  const own = DESIGNS[driverId];
  if (own) return own;
  let hash = 7;
  for (const ch of driverId) hash = (hash * 31 + ch.charCodeAt(0)) % 9973;
  const swap = hash % 2 === 1;
  return {
    base: swap ? '#f1f3f5' : team.accentColor,
    second: team.primaryColor,
    accent: swap ? team.accentColor : team.secondaryColor,
    pattern: (Math.floor(hash / 2) % 4) as HelmetPattern,
  };
}

/** Teams whose overalls follow the dark of the car instead of the bright colour. */
const DARK_SUITS = new Set(['redbull', 'mercedes']);

const MAX_RIDERS = 24;

export interface DriverFigureTable {
  material: THREE.MeshStandardMaterial;
  index(driverId: string): number;
  /** Main helmet colour of each driver, by index. */
  colors: ReadonlyArray<THREE.Color>;
}

/** The material that dresses the figures of `drivers`; `RIDER_ATTRIBUTE` picks which one. */
export function createDriverFigureTable(
  drivers: ReadonlyArray<FigureDriver>,
  teams: ReadonlyArray<FigureTeam>
): DriverFigureTable {
  const colour = (c: string) => new THREE.Color(c);
  const base: THREE.Color[] = [];
  const second: THREE.Color[] = [];
  const accent: THREE.Color[] = [];
  const suit: THREE.Color[] = [];
  const pattern: number[] = [];
  for (let i = 0; i < MAX_RIDERS; i++) {
    const driver = drivers[Math.min(i, drivers.length - 1)];
    const team = teams.find((t) => t.id === driver?.teamId) ?? teams[0];
    const d = helmetDesign(driver?.id ?? '', team);
    base.push(colour(d.base));
    second.push(colour(d.second));
    accent.push(colour(d.accent));
    suit.push(colour(DARK_SUITS.has(team.id) ? team.secondaryColor : team.primaryColor));
    pattern.push(d.pattern);
  }
  const material = new THREE.MeshStandardMaterial({ roughness: 0.2, metalness: 0.05 });
  material.name = 'driver_figure';
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, {
      uHelmBase: { value: base },
      uHelmSecond: { value: second },
      uHelmAccent: { value: accent },
      uSuit: { value: suit },
      uPattern: { value: pattern },
    });
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
        attribute vec2 aPart;
        attribute float ${RIDER_ATTRIBUTE};
        attribute vec4 ${FIT_ATTRIBUTE};
        uniform vec3 uHelmBase[${MAX_RIDERS}];
        uniform vec3 uHelmSecond[${MAX_RIDERS}];
        uniform vec3 uHelmAccent[${MAX_RIDERS}];
        uniform vec3 uSuit[${MAX_RIDERS}];
        uniform float uPattern[${MAX_RIDERS}];
        varying vec3 vBody;
        varying vec3 vBodyN;
        flat varying float vPart;
        flat varying vec3 vHelmBase;
        flat varying vec3 vHelmSecond;
        flat varying vec3 vHelmAccent;
        flat varying vec3 vSuit;
        flat varying float vPattern;`
      )
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `#include <begin_vertex>
        {
          int who = int(${RIDER_ATTRIBUTE} + 0.5);
          vPart = aPart.x;
          vHelmBase = uHelmBase[who]; vHelmSecond = uHelmSecond[who]; vHelmAccent = uHelmAccent[who];
          vSuit = uSuit[who]; vPattern = uPattern[who];
          vBody = position - vec3(${HEAD.x.toFixed(3)}, ${HEAD.y.toFixed(3)}, ${HEAD.z.toFixed(3)});
          vBodyN = normal;
          transformed += ${FIT_ATTRIBUTE}.xyz * aPart.y;
          // Cars that model their own wheel fold this one away.
          if (aPart.x > 3.5) transformed *= ${FIT_ATTRIBUTE}.w;
        }`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
        varying vec3 vBody;
        varying vec3 vBodyN;
        flat varying float vPart;
        flat varying vec3 vHelmBase;
        flat varying vec3 vHelmSecond;
        flat varying vec3 vHelmAccent;
        flat varying vec3 vSuit;
        flat varying float vPattern;
        float figEdge(float d) { return clamp(0.5 + d / max(fwidth(d), 1e-5), 0.0, 1.0); }
        // Pattern field: second colour above 0, accent line around 0.
        float helmField(vec3 h, float kind) {
          if (kind < 0.5) return max(0.026 - abs(h.x), -0.072 - h.y);
          if (kind < 1.5) return -h.y - 0.5 * h.z - 0.028 + 0.9 * h.z * h.z;
          if (kind < 2.5) return 0.018 * (abs(fract(h.z * 9.0) * 2.0 - 1.0) * 2.0 - 1.0) - h.y - 0.016 - 0.2 * h.z;
          float r = length(h.xz * vec2(1.0, 0.85));
          return h.y > 0.0 ? 0.062 - r : -0.07 - h.y;
        }`
      )
      .replace(
        '#include <map_fragment>',
        /* glsl */ `
        float figRough = 0.85;
        float figMetal = 0.0;
        {
          vec3 h = vBody;
          vec3 n = normalize(vBodyN);
          vec3 c;
          if (vPart < 0.5) {
            float d = helmField(h, vPattern);
            c = mix(vHelmBase, vHelmSecond, figEdge(d));
            c = mix(c, vHelmAccent, figEdge(0.0055 - abs(d)));
            if (vPattern > 2.5) c = mix(c, vHelmAccent, figEdge(0.003 - abs(d + 0.017)));
            // Visor opening: wide at the front, closing towards the pivots.
            float around = abs(atan(h.x, h.z));
            float open = smoothstep(2.0, 1.2, around);
            float eye = min(min(h.y + 0.03 + 0.012 * open, 0.02 + 0.03 * open - h.y), (1.92 - around) * 0.12);
            float glass = figEdge(eye);
            float seal = figEdge(eye + 0.006);
            float strip = figEdge(h.y - 0.028) * glass;
            c = mix(c, vec3(0.012), seal);
            // Coated visor: smoky, turning gold to blue at a grazing angle.
            float graze = 1.0 - abs(dot(normalize(vViewPosition), normalize(vNormal)));
            vec3 coat = mix(vec3(0.05, 0.055, 0.07), mix(vec3(0.42, 0.26, 0.08), vec3(0.1, 0.24, 0.5), graze), 0.2 + 0.5 * graze);
            c = mix(c, coat, glass);
            c = mix(c, vHelmAccent * 0.8, strip);
            // Air intakes on the crown and in the chin bar.
            float vent = max(
              figEdge(0.006 - abs(h.z - 0.074)) * figEdge(0.013 - abs(abs(h.x) - 0.034)) * step(0.06, h.y),
              figEdge(0.005 - abs(h.y + 0.082)) * figEdge(0.034 - abs(h.x)) * step(0.08, h.z));
            c = mix(c, vec3(0.01), vent);
            // Rubber trim around the base.
            c = mix(c, vec3(0.014), figEdge(-0.106 - h.y));
            figRough = mix(mix(0.2, 0.06, glass - strip), 0.7, max(vent, figEdge(-0.106 - h.y)));
            figMetal = 0.75 * (glass - strip);
          } else if (vPart < 1.5) {
            c = vSuit * 0.8;
            // Shoulder belts and pale piping over the overalls.
            if (h.z < 0.18) {
              float belt = abs(abs(h.x) - 0.088);
              c = mix(c, vec3(0.03), figEdge(0.026 - belt) * step(0.0, n.y));
              c = mix(c, vec3(0.75), figEdge(0.002 - abs(abs(h.x) - 0.165)));
            }
            figRough = 0.92;
          } else if (vPart < 2.5) {
            c = mix(vec3(0.03), vSuit, figEdge(n.y - 0.35));
          } else if (vPart < 3.5) {
            c = vec3(0.022);
            figRough = 0.35;
          } else {
            c = vec3(0.02);
            vec2 w = vec2(h.x, h.y + 0.092);
            float facing = step(n.z, -0.5);
            float screen = facing * figEdge(0.042 - abs(w.x)) * figEdge(0.022 - abs(w.y - 0.008));
            c = mix(c, vec3(0.03, 0.09, 0.12), screen);
            vec2 knob = vec2(abs(w.x) - 0.066, w.y - 0.012);
            c = mix(c, vec3(0.5, 0.06, 0.04), facing * figEdge(0.007 - length(knob)));
            c = mix(c, vec3(0.05, 0.32, 0.12), facing * figEdge(0.007 - length(knob + vec2(0.0, 0.03))));
            figRough = 0.45;
          }
          diffuseColor.rgb = c;
        }`
      )
      // The instance colour is only for the flat-coloured visual style (see CleanStyle.tsx).
      .replace('#include <color_fragment>', '')
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = figRough;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = figMetal;');
  };
  material.customProgramCacheKey = () => 'driver-figure-v1';
  const at = new Map(drivers.map((d, i) => [d.id, Math.min(i, MAX_RIDERS - 1)]));
  return { material, index: (id) => at.get(id) ?? 0, colors: base };
}

/** Per-instance attributes: which driver, and the cockpit's fit (hand offset xyz, wheel 0/1). */
export const RIDER_ATTRIBUTE = 'aRider';
export const FIT_ATTRIBUTE = 'aFit';

/** Instanced figures for up to `count` cars. Owns its attributes, not the shared geometry. */
export function createDriverFigures(table: DriverFigureTable, count: number): THREE.InstancedMesh {
  const source = driverFigureGeometry();
  const geo = new THREE.BufferGeometry();
  geo.setIndex(source.index);
  for (const [name, attr] of Object.entries(source.attributes)) geo.setAttribute(name, attr);
  geo.setAttribute(RIDER_ATTRIBUTE, new THREE.InstancedBufferAttribute(new Float32Array(count), 1).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute(FIT_ATTRIBUTE, new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4).setUsage(THREE.DynamicDrawUsage));
  const mesh = new THREE.InstancedMesh(geo, table.material, count);
  mesh.frustumCulled = false;
  for (let i = 0; i < count; i++) mesh.setColorAt(i, table.colors[0]);
  mesh.count = 0;
  return mesh;
}

export function seatDriver(
  mesh: THREE.InstancedMesh,
  slot: number,
  matrix: THREE.Matrix4,
  table: DriverFigureTable,
  driverId: string,
  fit: CockpitFit
): void {
  const rider = table.index(driverId);
  mesh.setMatrixAt(slot, matrix);
  mesh.setColorAt(slot, table.colors[rider]);
  (mesh.geometry.getAttribute(RIDER_ATTRIBUTE) as THREE.InstancedBufferAttribute).setX(slot, rider);
  (mesh.geometry.getAttribute(FIT_ATTRIBUTE) as THREE.InstancedBufferAttribute).setXYZW(slot, ...fit.hands, fit.wheel ? 1 : 0);
}

export function commitDrivers(mesh: THREE.InstancedMesh, count: number): void {
  mesh.count = count;
  mesh.visible = count > 0;
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.geometry.getAttribute(RIDER_ATTRIBUTE).needsUpdate = true;
  mesh.geometry.getAttribute(FIT_ATTRIBUTE).needsUpdate = true;
}
