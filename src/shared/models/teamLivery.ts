import * as THREE from 'three';
import type { DriverDefinition, TeamDefinition } from '../../domain/types';

/**
 * Painted liveries for the teams that share the RB22 bodywork. The paint is computed in the
 * shader from the position on the car, so one instanced mesh can carry every team: a sweeping
 * two-tone body, accent pinstripes, coloured endplates, a dark halo, the driver's number and
 * the team's name in plain lettering (no sponsor logos).
 */
export interface LiveryStyle {
  /** Height (m) of the two-tone split at the sidepod inlet, and how much it climbs per metre rearwards. */
  line: number;
  climb: number;
  /** Half-width (m) of the accent stripe on the split; 0 for none. */
  stripe: number;
  /** Everything behind this z (m, front is +) takes the second colour; -9 for none. */
  rearSplit: number;
  /** Lean of the rear split: metres forward per metre of height. */
  rearLean: number;
  /** Length (m) of the accent nose tip; 0 for none. */
  noseTip: number;
  /** Wing endplate colour. */
  endplate: 'base' | 'second' | 'accent';
  /** Offset (m) of a second, thinner pinstripe above the split; 0 for none. */
  pinstripe: number;
  /** Pulls the second colour towards the base (0 = as in the roster). */
  secondMix: number;
  /** Short lettering for the sidepods, used while the team keeps its default name. */
  lettering?: string;
}

export const DEFAULT_LIVERY: LiveryStyle = {
  line: 0.37,
  climb: 0.12,
  stripe: 0.012,
  rearSplit: -9,
  rearLean: 0,
  noseTip: 0,
  endplate: 'second',
  pinstripe: 0,
  secondMix: 0,
};

export const LIVERY_STYLES: Readonly<Record<string, Partial<LiveryStyle>>> = {
  mclaren: { lettering: 'McLaren', line: 0.3, climb: 0.05, rearSplit: -0.72, rearLean: 1.5, stripe: 0.01 },
  // Two metallic greens with lime double pinstripes and lime endplates.
  aston: { lettering: 'Aston Martin', line: 0.41, climb: 0.1, stripe: 0.013, pinstripe: 0.042, noseTip: 0.07, endplate: 'accent', secondMix: 0.3 },
  williams: { lettering: 'Williams', line: 0.36, climb: 0.2, stripe: 0.009, endplate: 'base' },
  alpine: { lettering: 'Alpine', line: 0.27, climb: 0.02, rearSplit: 0.12, rearLean: -1.3, stripe: 0.016, endplate: 'accent' },
  rb: { lettering: 'Racing Bulls', line: 0.43, climb: 0.06, stripe: 0.016, noseTip: 0.22, endplate: 'second' },
  haas: { lettering: 'Haas', line: 0.4, climb: 0.02, rearSplit: -1.02, rearLean: 0.9, stripe: 0.016, endplate: 'second' },
  audi: { lettering: 'Audi', line: 0.26, climb: 0.02, rearSplit: 0.62, rearLean: 0.8, stripe: 0.02, noseTip: 0.1, endplate: 'base', secondMix: 0 },
};

export function liveryStyle(teamId: string): LiveryStyle {
  return { ...DEFAULT_LIVERY, ...LIVERY_STYLES[teamId] };
}

/** What the sidepods read: the short form, or the full name once a player has renamed the team. */
export function liveryLettering(teamId: string, name: string): string {
  const short = LIVERY_STYLES[teamId]?.lettering;
  return short && name.toLowerCase().includes(short.toLowerCase()) ? short : name;
}

const MAX_TEAMS = 12;
const ATLAS_W = 1024;
const NAME_W = 512;
const NAME_H = 64;
const NUM_W = 128;
const NUM_H = 96;
const NAME_ROWS = MAX_TEAMS / 2;
const NUM_COLS = ATLAS_W / NUM_W;
const NUM_ROWS = 3;
const NUMBERS_H = NAME_ROWS * NAME_H + NUM_ROWS * NUM_H;
/** The championship's own lettering, carried by every car. */
const SERIES = ['APEX 26', 'PIRELLI'];
const ATLAS_H = NUMBERS_H + NAME_H;
export const MAX_NUMBERS = NUM_COLS * NUM_ROWS;

function drawAtlas(names: string[], numbers: Array<number | null>): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = ATLAS_W;
  canvas.height = ATLAS_H;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const put = (text: string, cx: number, cy: number, px: number, maxW: number) => {
    ctx.font = `italic 900 ${px}px "Arial Black", Arial, Helvetica, sans-serif`;
    ctx.fillText(text, cx, cy, maxW);
  };
  names.slice(0, MAX_TEAMS).forEach((name, i) => {
    put(name.toUpperCase(), ((i % 2) + 0.5) * NAME_W, (Math.floor(i / 2) + 0.54) * NAME_H, 50, NAME_W - 28);
  });
  numbers.slice(0, MAX_NUMBERS).forEach((n, i) => {
    if (n === null) return;
    put(String(n), ((i % NUM_COLS) + 0.5) * NUM_W, NAME_ROWS * NAME_H + (Math.floor(i / NUM_COLS) + 0.54) * NUM_H, 82, NUM_W - 14);
  });
  SERIES.forEach((name, i) => put(name, (i + 0.5) * NAME_W, NUMBERS_H + 0.54 * NAME_H, 50, NAME_W - 28));
  const tex = new THREE.CanvasTexture(canvas);
  tex.anisotropy = 8;
  return tex;
}

export interface LiveryTable {
  uniforms: Record<string, THREE.IUniform>;
  teamIndex(teamId: string): number;
  driverIndex(driverId: string): number;
  dispose(): void;
}

type LiveryDriver = Pick<DriverDefinition, 'id' | 'number'>;
type LiveryTeam = Pick<TeamDefinition, 'id' | 'name' | 'primaryColor' | 'secondaryColor' | 'accentColor'>;

/** Colours, patterns and lettering of a set of teams, ready to be indexed from the shader. */
export function createLiveryTable(teams: ReadonlyArray<LiveryTeam>, drivers: ReadonlyArray<LiveryDriver>): LiveryTable {
  const base: THREE.Color[] = [];
  const second: THREE.Color[] = [];
  const accent: THREE.Color[] = [];
  const styleA: THREE.Vector4[] = [];
  const styleB: THREE.Vector4[] = [];
  for (let i = 0; i < MAX_TEAMS; i++) {
    const t = teams[Math.min(i, teams.length - 1)];
    const s = liveryStyle(t.id);
    base.push(new THREE.Color(t.primaryColor));
    second.push(new THREE.Color(t.secondaryColor).lerp(base[i], s.secondMix));
    accent.push(new THREE.Color(t.accentColor));
    styleA.push(new THREE.Vector4(s.line, s.climb, s.stripe, s.rearSplit));
    styleB.push(new THREE.Vector4(s.rearLean, s.noseTip, s.endplate === 'base' ? 0 : s.endplate === 'second' ? 1 : 2, s.pinstripe));
  }
  const atlas = drawAtlas(
    teams.map((t) => liveryLettering(t.id, t.name)),
    drivers.map((d) => d.number)
  );
  const teamIdx = new Map(teams.map((t, i) => [t.id, Math.min(i, MAX_TEAMS - 1)]));
  const driverIdx = new Map(drivers.map((d, i) => [d.id, Math.min(i, MAX_NUMBERS - 1)]));
  return {
    uniforms: {
      uBase: { value: base },
      uSecond: { value: second },
      uAccent: { value: accent },
      uStyleA: { value: styleA },
      uStyleB: { value: styleB },
      uLettering: { value: atlas },
    },
    teamIndex: (id) => teamIdx.get(id) ?? 0,
    driverIndex: (id) => driverIdx.get(id) ?? -1,
    dispose: () => atlas.dispose(),
  };
}

/** Colour of the roof camera, as the rules have it: black on a team's first car, yellow on its second. */
export function roofCameraColor(driverId: string, drivers: ReadonlyArray<Pick<DriverDefinition, 'id' | 'teamId'>>): string {
  const teamId = drivers.find((d) => d.id === driverId)?.teamId;
  return drivers.find((d) => d.teamId === teamId)?.id === driverId ? '#16181c' : '#dcf01e';
}

/** Per-instance attribute on instanced paint meshes: (team index, driver index). */
export const LIVERY_ATTRIBUTE = 'aLivery';

/**
 * Glossy clearcoat paint with the livery of `table`. `toCar` maps the mesh's vertices to car
 * space (metres, nose towards +z). Pass `slot` for a single car; instanced meshes read the
 * `aLivery` attribute instead.
 */
export function createLiveryPaint(
  table: LiveryTable,
  toCar: THREE.Matrix4,
  slot?: { team: number; driver: number }
): THREE.MeshPhysicalMaterial {
  const mat = new THREE.MeshPhysicalMaterial({
    color: '#ffffff',
    roughness: 0.3,
    metalness: 0.38,
    clearcoat: 1,
    clearcoatRoughness: 0.06,
  });
  mat.name = 'team_livery_paint';
  const uniforms = {
    ...table.uniforms,
    uToCar: { value: toCar.clone() },
    uLivery: { value: new THREE.Vector2(slot?.team ?? 0, slot?.driver ?? -1) },
  };
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
        ${slot ? 'uniform vec2 uLivery;' : `attribute vec2 ${LIVERY_ATTRIBUTE};`}
        uniform mat4 uToCar;
        uniform vec3 uBase[${MAX_TEAMS}];
        uniform vec3 uSecond[${MAX_TEAMS}];
        uniform vec3 uAccent[${MAX_TEAMS}];
        uniform vec4 uStyleA[${MAX_TEAMS}];
        uniform vec4 uStyleB[${MAX_TEAMS}];
        varying vec3 vCar;
        varying vec3 vCarN;
        flat varying vec3 vBase;
        flat varying vec3 vSecond;
        flat varying vec3 vAccent;
        flat varying vec4 vStyleA;
        flat varying vec4 vStyleB;
        flat varying vec2 vLivery;`
      )
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `#include <begin_vertex>
        {
          vec2 liv = ${slot ? 'uLivery' : LIVERY_ATTRIBUTE};
          int ti = int(liv.x + 0.5);
          vLivery = liv;
          vBase = uBase[ti]; vSecond = uSecond[ti]; vAccent = uAccent[ti];
          vStyleA = uStyleA[ti]; vStyleB = uStyleB[ti];
          vCar = (uToCar * vec4(position, 1.0)).xyz;
          vCarN = mat3(uToCar) * normal;
        }`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
        uniform sampler2D uLettering;
        varying vec3 vCar;
        varying vec3 vCarN;
        flat varying vec3 vBase;
        flat varying vec3 vSecond;
        flat varying vec3 vAccent;
        flat varying vec4 vStyleA;
        flat varying vec4 vStyleB;
        flat varying vec2 vLivery;
        // Antialiased step: 1 where d > 0.
        float livEdge(float d) { return clamp(0.5 + d / max(fwidth(d), 1e-5), 0.0, 1.0); }
        // Coverage of an atlas cell; uv is 0..1 inside the cell, origin at its bottom left.
        float livGlyph(vec2 uv, vec2 cell, vec2 size) {
          vec2 px = (cell + vec2(uv.x, 1.0 - uv.y)) * size;
          vec2 at = vec2(px.x / ${ATLAS_W.toFixed(1)}, 1.0 - px.y / ${ATLAS_H.toFixed(1)});
          float inside = step(0.02, uv.x) * step(uv.x, 0.98) * step(0.02, uv.y) * step(uv.y, 0.98);
          return texture2D(uLettering, at).a * inside;
        }`
      )
      .replace(
        '#include <map_fragment>',
        /* glsl */ `
        {
          vec3 p = vCar;
          vec3 n = normalize(vCarN);
          float ax = abs(p.x);
          float split = vStyleA.x + vStyleA.y * (0.9 - p.z);
          float below = split - p.y;
          float behind = (vStyleA.w + vStyleB.x * (p.y - 0.6) - p.z) / sqrt(1.0 + vStyleB.x * vStyleB.x);
          float d = max(below, behind);
          vec3 paint = mix(vBase, vSecond, livEdge(d));
          if (vStyleA.z > 0.0) paint = mix(paint, vAccent, livEdge(vStyleA.z - abs(d)));
          if (vStyleB.w > 0.0) paint = mix(paint, vAccent, livEdge(vStyleA.z * 0.45 - abs(d + vStyleB.w)));

          float ink = dot(vBase, vec3(0.3, 0.59, 0.11)) > 0.42 ? 0.0 : 1.0;
          vec3 letter = mix(vSecond * 0.6, vec3(0.94), ink);
          float side = p.x > 0.0 ? -1.0 : 1.0;
          // Team name along the sidepod, following the split line.
          if (ax > 0.3 && abs(n.x) > 0.3 && p.z > -1.0) {
            vec2 uv = vec2((p.z - 0.06) * side / 0.84 + 0.5, (-below - 0.062) / 0.105);
            float g = livGlyph(uv, vec2(mod(vLivery.x, 2.0), floor(vLivery.x / 2.0)), vec2(${NAME_W.toFixed(1)}, ${NAME_H.toFixed(1)}));
            paint = mix(paint, behind > 0.0 ? vec3(0.94) : letter, g);
          }
          // Race number on the engine cover and on top of the nose.
          if (vLivery.y >= 0.0) {
            vec2 cell = vec2(mod(vLivery.y, ${NUM_COLS.toFixed(1)}), ${((NAME_ROWS * NAME_H) / NUM_H).toFixed(4)} + floor(vLivery.y / ${NUM_COLS.toFixed(1)}));
            vec2 size = vec2(${NUM_W.toFixed(1)}, ${NUM_H.toFixed(1)});
            if (p.z < -0.6 && abs(n.x) > 0.3 && ax < 0.35) {
              float g = livGlyph(vec2((p.z + 0.98) * side / 0.31 + 0.5, (p.y - 0.735) / 0.2), cell, size);
              paint = mix(paint, behind > 0.0 ? vec3(0.94) : letter, g);
            }
            if (p.z > 1.5 && ax < 0.2 && n.y > 0.35) {
              float g = livGlyph(vec2(p.x / 0.24 + 0.5, (2.1 - p.z) / 0.28), cell, size);
              paint = mix(paint, letter, g);
            }
          }
          vec2 nameSize = vec2(${NAME_W.toFixed(1)}, ${NAME_H.toFixed(1)});
          vec2 nameCell = vec2(mod(vLivery.x, 2.0), floor(vLivery.x / 2.0));
          vec2 seriesCell = vec2(0.0, ${(NUMBERS_H / NAME_H).toFixed(4)});
          // Team name along the cockpit side; the series' name on the nose, ahead of the number.
          if (p.z > 0.95 && p.z < 1.75 && abs(n.x) > 0.45) {
            float g = livGlyph(vec2((p.z - 1.34) * side / 0.46 + 0.5, (p.y - 0.568 + 0.08 * (p.z - 1.34)) / 0.058), nameCell, nameSize);
            paint = mix(paint, letter, g);
          }
          if (p.z > 2.1 && p.z < 2.5 && n.y > 0.35) {
            float g = livGlyph(vec2(p.x / 0.17 + 0.5, (2.25 - p.z) / 0.045), seriesCell, nameSize);
            paint = mix(paint, letter, g);
          }
          // Shut lines between body panels.
          float seam = min(min(abs(p.z - 1.78), abs(p.z - 0.98)), min(abs(p.z + 0.42 + 0.25 * (p.y - 0.5)), abs(p.z + 1.3 - 0.3 * (p.y - 0.5))));
          paint *= 1.0 - 0.75 * livEdge(0.0016 - seam) * step(-1.9, p.z);
          if (vStyleB.y > 0.0) paint = mix(paint, vAccent, livEdge(p.z - (2.94 - vStyleB.y)) * step(ax, 0.3));

          // Wing endplates.
          if (p.z < -1.9 || (p.z > 1.9 && ax > 0.33)) {
            vec3 plate = vStyleB.z < 0.5 ? vBase : vStyleB.z < 1.5 ? vSecond : vAccent;
            vec3 trim = vStyleB.z > 1.5 ? vSecond : vAccent;
            float low = p.z < 0.0 ? 0.74 : 0.24;
            paint = mix(plate, trim, livEdge(low - p.y));
            // Lettering on the outer faces: the team behind, the tyre maker in front.
            if (n.x * p.x > 0.0 && abs(n.x) > 0.5) {
              float g = p.z < 0.0
                ? livGlyph(vec2((p.z + 2.19) * side / 0.4 + 0.5, (p.y - 0.8) / 0.05), nameCell, nameSize)
                : livGlyph(vec2((p.z - 2.3) * side / 0.36 + 0.5, (p.y - 0.255) / 0.045), seriesCell + vec2(1.0, 0.0), nameSize);
              float dark = step(0.42, dot(plate, vec3(0.3, 0.59, 0.11)));
              paint = mix(paint, mix(vec3(0.94), vec3(0.02), dark), g);
            }
          }
          // Halo hoop in bare carbon.
          float halo = step(0.04, p.z) * step(p.z, 1.2) * livEdge(p.y - 0.77);
          paint = mix(paint, vec3(0.018), halo);
          diffuseColor.rgb *= paint;
        }`
      );
  };
  mat.customProgramCacheKey = () => (slot ? 'livery-single-v2' : 'livery-instanced-v2');
  return mat;
}
