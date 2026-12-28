import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { TeamDefinition } from '../../../domain/types';
import { liveryLettering } from '../../../shared/models/teamLivery';

/** Extent of the building along the pit straight, in the pit group's frame. */
const Z0 = -15;
const Z1 = 39;
const LENGTH = Z1 - Z0;
const HEIGHT = 8.3;
const BAY = 5;
const FIRST_BAY_Z = 35;

/**
 * Front of the pit building drawn on one texture: an open, lit garage per team under its name
 * board, and a glazed hospitality floor above.
 */
function drawFacade(teams: readonly TeamDefinition[], fascia: string, title: string, anisotropy: number) {
  const W = 3072;
  const H = 480;
  const pxm = W / LENGTH;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;
  const X = (z: number) => (z - Z0) * pxm;
  const Y = (y: number) => H - (y / HEIGHT) * H;
  const box = (z0: number, y0: number, z1: number, y1: number, fill: string | CanvasGradient) => {
    ctx.fillStyle = fill;
    ctx.fillRect(X(z0), Y(y1), (z1 - z0) * pxm, Y(y0) - Y(y1));
  };
  const text = (s: string, z: number, y: number, metres: number, fill: string, maxM: number) => {
    ctx.fillStyle = fill;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `italic 900 ${Math.round(metres * pxm)}px "Arial Black", Arial, sans-serif`;
    ctx.fillText(s, X(z), Y(y), maxM * pxm);
  };

  box(Z0, 0, Z1, HEIGHT, '#e4e7ea');
  for (let z = Z0; z < Z1; z += 2.5) box(z, 0, z + 0.03, HEIGHT, '#c3c9cf');

  teams.slice(0, 10).forEach((team, i) => {
    const z = FIRST_BAY_Z - i * BAY;
    const [a, b] = [z - 2.15, z + 2.15];
    // Lit interior: bright ceiling strips, team-coloured back wall, benches and a grey floor.
    const g = ctx.createLinearGradient(0, Y(3.1), 0, Y(0));
    g.addColorStop(0, '#f4f7fa');
    g.addColorStop(0.35, '#aeb6bf');
    g.addColorStop(0.8, '#6d747d');
    g.addColorStop(1, '#4b5159');
    box(a, 0, b, 3.1, g);
    const wall = `#${new THREE.Color(team.primaryColor).multiplyScalar(0.42).getHexString()}`;
    box(a + 0.5, 0.7, b - 0.5, 2.5, wall);
    box(a + 0.5, 2.3, b - 0.5, 2.38, team.accentColor);
    box(a + 0.5, 0.7, b - 0.5, 1.0, '#20252b');
    for (let k = 0; k < 4; k++) box(z - 0.98 + k * 0.5, 1.72, z - 0.56 + k * 0.5, 2.0, k % 2 ? '#3a6f86' : '#4b7f97');
    for (const t of [-1.35, 0, 1.35]) box(z + t - 0.45, 2.74, z + t + 0.45, 2.86, '#ffffff');
    for (const side of [a, b - 0.62]) {
      box(side, 0, side + 0.62, 2.5, '#2a3038');
      for (let y = 0.3; y < 2.4; y += 0.48) box(side + 0.06, y, side + 0.56, y + 0.3, y < 1.2 ? '#59626c' : '#8b949e');
    }
    box(a - 0.2, 3.1, b + 0.2, 3.95, team.primaryColor);
    box(a - 0.2, 3.1, b + 0.2, 3.18, team.accentColor);
    const light = new THREE.Color(team.primaryColor).getHSL({ h: 0, s: 0, l: 0 }).l > 0.6;
    text(liveryLettering(team.id, team.name).toUpperCase(), z, 3.55, 0.5, light ? '#14181d' : '#ffffff', 4);
  });

  // Hospitality floor: sky-tinted glass with mullions.
  const sky = ctx.createLinearGradient(0, Y(7.1), 0, Y(4.5));
  sky.addColorStop(0, '#5d86a8');
  sky.addColorStop(0.5, '#9fc0d6');
  sky.addColorStop(0.52, '#4c6d7c');
  sky.addColorStop(1, '#2b414d');
  box(Z0 + 0.6, 4.55, Z1 - 0.6, 7.05, sky);
  for (let z = Z0 + 0.6; z < Z1; z += 1.7) box(z, 4.55, z + 0.07, 7.05, '#dfe4e8');
  box(Z0 + 0.6, 5.5, Z1 - 0.6, 5.56, '#dfe4e8');
  box(Z0, 7.2, Z1, HEIGHT, fascia);
  text(title.toUpperCase(), (Z0 + Z1) / 2, 7.72, 0.72, '#ffffff', 40);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = anisotropy;
  return tex;
}

/** Depth of the building, front to back. */
const DEPTH = 8.7;

/**
 * Ends and back of the building: cladding panels, a glazed stair core, the paddock doors and
 * the same fascia band as the front. One tile is one building depth wide.
 */
function drawCladding(fascia: string, anisotropy: number) {
  const S = 512;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = S;
  const ctx = canvas.getContext('2d')!;
  const px = S / DEPTH;
  const Y = (y: number) => S - (y / HEIGHT) * S;
  const box = (x0: number, y0: number, x1: number, y1: number, fill: string | CanvasGradient) => {
    ctx.fillStyle = fill;
    ctx.fillRect(x0 * px, Y(y1), (x1 - x0) * px, Y(y0) - Y(y1));
  };
  box(0, 0, DEPTH, HEIGHT, '#dfe3e6');
  // Panel joints, and the shade each row of panels throws on the one below.
  for (let x = 0; x < DEPTH; x += 1.45) box(x, 0, x + 0.03, HEIGHT, '#bcc3c9');
  for (let y = 1.2; y < 7; y += 1.2) box(0, y, DEPTH, y + 0.035, '#c6ccd1');
  // Stair core behind glass.
  const glass = ctx.createLinearGradient(0, Y(7), 0, Y(0.4));
  glass.addColorStop(0, '#6c93b1');
  glass.addColorStop(0.45, '#a9c6d8');
  glass.addColorStop(0.47, '#49697a');
  glass.addColorStop(1, '#2a3f4b');
  box(3.3, 0.4, 5.4, 7.0, glass);
  for (let y = 0.4; y < 7; y += 1.1) box(3.3, y, 5.4, y + 0.05, '#dfe4e8');
  box(4.32, 0.4, 4.38, 7.0, '#dfe4e8');
  // Paddock doors and a service shutter.
  box(0.7, 0, 1.7, 2.2, '#3a424b');
  box(6.3, 0, 8.1, 2.9, '#aab1b8');
  for (let y = 0.25; y < 2.9; y += 0.25) box(6.3, y, 8.1, y + 0.02, '#8f979f');
  box(0, 0, DEPTH, 0.35, '#8d949b');
  box(0, 7.2, DEPTH, HEIGHT, fascia);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.anisotropy = anisotropy;
  return tex;
}

/** The pit building beside the start straight: garages, hospitality floor, podium and roof. */
export function PitComplex({
  baseX,
  teams,
  fascia,
  title,
  podium,
  anisotropy,
}: {
  /** Distance from the track centreline to the middle of the building. */
  baseX: number;
  teams: readonly TeamDefinition[];
  fascia: string;
  title: string;
  /** Balcony over the pit lane; the street circuits have no room for it. */
  podium: boolean;
  anisotropy: number;
}) {
  const facade = useMemo(() => drawFacade(teams, fascia, title, anisotropy), [teams, fascia, title, anisotropy]);
  useEffect(() => () => facade.dispose(), [facade]);
  const cladding = useMemo(() => drawCladding(fascia, anisotropy), [fascia, anisotropy]);
  useEffect(() => () => cladding.dispose(), [cladding]);

  const front = baseX - 4.4;
  const mid = (Z0 + Z1) / 2;
  // The two ends and the back, which were bare walls: one sheet each over the body.
  const walls = useMemo(() => {
    const x0 = front + 4.38 - DEPTH / 2;
    const end = (z: number, turn: number) =>
      new THREE.PlaneGeometry(DEPTH, HEIGHT).rotateY(turn).translate(x0 + DEPTH / 2, HEIGHT / 2, z);
    const back = new THREE.PlaneGeometry(LENGTH - 0.1, HEIGHT);
    const uv = back.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setX(i, uv.getX(i) * Math.round(LENGTH / DEPTH));
    back.rotateY(Math.PI / 2).translate(x0 + DEPTH + 0.03, HEIGHT / 2, mid);
    const list = [end(Z0 + 0.02, Math.PI), end(Z1 - 0.02, 0), back];
    const merged = mergeGeometries(list)!;
    list.forEach((g) => g.dispose());
    return merged;
  }, [front, mid]);
  useEffect(() => () => walls.dispose(), [walls]);

  const { white, glass } = useMemo(() => {
    const merge = (list: THREE.BufferGeometry[]) => {
      const g = mergeGeometries(list)!;
      list.forEach((x) => x.dispose());
      return g;
    };
    const box = (w: number, h: number, l: number, x: number, y: number, z: number) =>
      new THREE.BoxGeometry(w, h, l).translate(x, y, z);
    const podiumZ = 12;
    return {
      white: merge([
        // Body (its footings reach down any slope), over-hanging roof with a thin leading edge, floor slab and podium balcony.
        box(DEPTH, HEIGHT + 9, LENGTH - 0.1, front + 4.38, HEIGHT / 2 - 4.5, mid),
        box(12.6, 0.28, LENGTH + 2.4, front + 2.7, HEIGHT + 0.55, mid),
        box(10.4, 0.3, LENGTH + 1, front + 3.6, HEIGHT + 0.28, mid),
        box(1.5, 0.14, LENGTH, front - 0.75, 4.2, mid),
        ...(podium
          ? [
              new THREE.CylinderGeometry(3.0, 2.7, 0.34, 32).translate(front - 0.6, 4.35, podiumZ),
              box(0.9, 0.55, 1.1, front - 0.9, 4.8, podiumZ),
              box(0.9, 0.35, 1.1, front - 0.9, 4.7, podiumZ - 1.1),
              box(0.9, 0.22, 1.1, front - 0.9, 4.63, podiumZ + 1.1),
            ]
          : []),
        // Race control, on the roof.
        new THREE.CylinderGeometry(3.7, 3.5, 0.3, 24).translate(front + 1.2, HEIGHT + 3.65, -8),
      ]),
      glass: merge([
        ...(podium
          ? [new THREE.CylinderGeometry(3.05, 3.05, 0.95, 32, 1, true).translate(front - 0.6, 5.0, podiumZ)]
          : []),
        new THREE.CylinderGeometry(3.3, 3.0, 2.8, 24, 1, true).translate(front + 1.2, HEIGHT + 2.1, -8),
      ]),
    };
  }, [front, mid, podium]);
  useEffect(
    () => () => {
      white.dispose();
      glass.dispose();
    },
    [white, glass]
  );

  return (
    <group>
      <mesh geometry={white} castShadow receiveShadow>
        <meshStandardMaterial color="#dfe2e5" roughness={0.6} metalness={0.05} />
      </mesh>
      <mesh position={[front - 0.03, HEIGHT / 2, mid]} rotation={[0, -Math.PI / 2, 0]} receiveShadow>
        <planeGeometry args={[LENGTH, HEIGHT]} />
        {/* A little self-light: the garages are lit from inside and stay readable in the shade. */}
        <meshStandardMaterial
          map={facade}
          emissiveMap={facade}
          emissive="#ffffff"
          emissiveIntensity={0.3}
          roughness={0.5}
          metalness={0.05}
          userData={{ clean: 'keep' }}
        />
      </mesh>
      <mesh geometry={walls} receiveShadow>
        <meshStandardMaterial map={cladding} roughness={0.6} metalness={0.05} userData={{ clean: 'keep' }} />
      </mesh>
      <mesh geometry={glass}>
        <meshStandardMaterial
          name="pit_glass"
          color="#8fb4c9"
          roughness={0.08}
          metalness={0.6}
          transparent
          opacity={0.55}
          depthWrite={false}
          side={THREE.DoubleSide}
        />
      </mesh>
    </group>
  );
}
