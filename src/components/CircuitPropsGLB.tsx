import { useLoader, useThree } from '@react-three/fiber';
import { Suspense, useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { TEAMS } from '../engine/teams';
import type { CircuitDefinition } from '../engine/types';

import type { HighResTrackSample } from './TrackScene3D';

export interface PropTransform {
  x: number;
  y: number;
  z: number;
  rotX?: number;
  rotY?: number;
  rotZ?: number;
  scale?: number;
  scaleX?: number;
  scaleY?: number;
  scaleZ?: number;
}

interface ExtractedMeshEntry {
  key: string;
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
  worldMatrix: THREE.Matrix4;
}

/**
 * Reusable GPU-instanced loader for Meshopt-compressed Poly Haven CC0 3D photogrammetry GLBs.
 * Preserves KHR_mesh_quantization Int16 buffers by composing instanceMatrix * entry.worldMatrix.
 */
function InstancedGLBProp({
  url,
  transforms,
  castShadow = false,
}: {
  url: string;
  transforms: PropTransform[];
  castShadow?: boolean;
}) {
  const { gl } = useThree();
  const maxAniso = useMemo(() => Math.min(16, gl.capabilities.getMaxAnisotropy()), [gl]);

  const gltf = useLoader(GLTFLoader, url, (loader) => {
    loader.setMeshoptDecoder(MeshoptDecoder);
  });

  const entries = useMemo<ExtractedMeshEntry[]>(() => {
    gltf.scene.updateMatrixWorld(true);
    const list: ExtractedMeshEntry[] = [];
    gltf.scene.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh) || !obj.geometry) return;
      const origMat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
      const clonedMat = origMat.clone();
      if (clonedMat instanceof THREE.MeshStandardMaterial) {
        clonedMat.envMapIntensity = 1.15;
        if (clonedMat.map) clonedMat.map.anisotropy = maxAniso;
        if (clonedMat.normalMap) clonedMat.normalMap.anisotropy = maxAniso;
        // Eliminate harsh alpha-card foliage shimmer while moving at high speed
        if (clonedMat.alphaMap || clonedMat.transparent || clonedMat.alphaTest > 0) {
          clonedMat.alphaTest = 0.48;
          clonedMat.transparent = false;
          clonedMat.roughness = Math.max(clonedMat.roughness, 0.88);
        }
      }
      list.push({
        key: `${obj.name}_${list.length}`,
        geometry: obj.geometry,
        material: clonedMat,
        worldMatrix: obj.matrixWorld.clone(),
      });
    });
    return list;
  }, [gltf.scene, maxAniso]);

  useEffect(() => {
    return () => {
      entries.forEach((e) => e.material.dispose());
    };
  }, [entries]);

  const instRefs = useRef<Array<THREE.InstancedMesh | null>>([]);

  useEffect(() => {
    if (transforms.length === 0) return;
    const dummy = new THREE.Object3D();
    const finalMat = new THREE.Matrix4();

    for (let m = 0; m < entries.length; m++) {
      const inst = instRefs.current[m];
      if (!inst) continue;
      const localMat = entries[m].worldMatrix;

      for (let i = 0; i < transforms.length; i++) {
        const t = transforms[i];
        dummy.position.set(t.x, t.y, t.z);
        dummy.rotation.set(t.rotX ?? 0, t.rotY ?? 0, t.rotZ ?? 0);
        const s = t.scale ?? 1;
        dummy.scale.set(t.scaleX ?? s, t.scaleY ?? s, t.scaleZ ?? s);
        dummy.updateMatrix();
        finalMat.multiplyMatrices(dummy.matrix, localMat);
        inst.setMatrixAt(i, finalMat);
      }
      inst.instanceMatrix.needsUpdate = true;
    }
  }, [entries, transforms]);

  if (transforms.length === 0) return null;

  return (
    <group>
      {entries.map((entry, idx) => (
        <instancedMesh
          key={entry.key}
          castShadow={castShadow}
          receiveShadow
          frustumCulled={false}
          ref={(el) => {
            instRefs.current[idx] = el;
          }}
          args={[entry.geometry, entry.material, transforms.length]}
        />
      ))}
    </group>
  );
}

/** Procedural terraced grandstand seating & crowd texture */
let cachedCrowdTex: THREE.CanvasTexture | null = null;
function getCrowdTexture(anisotropy: number): THREE.CanvasTexture {
  if (cachedCrowdTex) return cachedCrowdTex;
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#1e293b';
  ctx.fillRect(0, 0, 512, 512);
  const crowdColors = ['#e10600', '#f5c518', '#38bdf8', '#f8fafc', '#ff8000', '#10b981', '#1e41ff'];
  for (let row = 0; row < 16; row++) {
    const y = row * 32;
    ctx.fillStyle = row % 2 === 0 ? '#273449' : '#1e293b';
    ctx.fillRect(0, y, 512, 26);
    for (let seat = 0; seat < 32; seat++) {
      ctx.fillStyle = crowdColors[(row * 13 + seat * 7) % crowdColors.length];
      ctx.fillRect(seat * 16 + 3, y + 6, 10, 14);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(4, 1);
  tex.anisotropy = anisotropy;
  tex.colorSpace = THREE.SRGBColorSpace;
  cachedCrowdTex = tex;
  return tex;
}

/** High-res FIA illuminated Timing Tower facade texture */
let cachedTimingTowerTex: THREE.CanvasTexture | null = null;
function getTimingTowerTexture(anisotropy: number): THREE.CanvasTexture {
  if (cachedTimingTowerTex) return cachedTimingTowerTex;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 512;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#090d16';
  ctx.fillRect(0, 0, 256, 512);
  ctx.fillStyle = '#e10600';
  ctx.fillRect(0, 0, 256, 48);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 26px "Barlow Condensed", sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('APEX 26 LIVE', 128, 33);

  const rows = [
    ['1', 'VER', '#1E41FF'],
    ['2', 'NOR', '#FF8000'],
    ['3', 'LEC', '#E8002D'],
    ['4', 'HAM', '#E8002D'],
    ['5', 'PIA', '#FF8000'],
    ['6', 'RUS', '#00D2BE'],
    ['7', 'ALO', '#006F62'],
    ['8', 'LAW', '#1E41FF'],
  ];
  rows.forEach(([pos, code, col], idx) => {
    const y = 72 + idx * 52;
    ctx.fillStyle = col;
    ctx.fillRect(18, y, 10, 36);
    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 28px "JetBrains Mono", monospace';
    ctx.textAlign = 'left';
    ctx.fillText(`${pos}  ${code}`, 44, y + 28);
  });

  const tex = new THREE.CanvasTexture(c);
  tex.anisotropy = anisotropy;
  tex.colorSpace = THREE.SRGBColorSpace;
  cachedTimingTowerTex = tex;
  return tex;
}

/**
 * Builds a sleek curved cantilevered F1 tension-membrane roof canopy (zero boxy flat slabs!)
 */
function buildCurvedGrandstandCanopy(length: number): THREE.BufferGeometry {
  const segsX = 8;
  const segsZ = Math.max(6, Math.round(length / 5));
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let iz = 0; iz <= segsZ; iz++) {
    const tz = iz / segsZ;
    const z = (tz - 0.5) * (length + 2.4);
    const wave = Math.sin(tz * Math.PI * Math.max(2, Math.round(length / 10))) * 0.28;
    for (let ix = 0; ix <= segsX; ix++) {
      const tx = ix / segsX;
      const x = -5.2 + tx * 12.0;
      const archY =
        7.4 + Math.sin(tx * Math.PI * 0.85) * 2.15 + tx * 0.55 + wave * Math.sin(tx * Math.PI);
      positions.push(x, archY, z);
      uvs.push(tx, tz * 4);
    }
  }

  const row = segsX + 1;
  for (let iz = 0; iz < segsZ; iz++) {
    for (let ix = 0; ix < segsX; ix++) {
      const a = iz * row + ix;
      const b = a + 1;
      const c = (iz + 1) * row + ix;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Modern Sculpted FIA Grade 1 Grandstand:
 * - Sweeping curved tension-fabric cantilever roof (parabolic wave membrane)
 * - Curved tubular steel C-arch support ribs (TubeGeometry)
 * - 4 sculpted concrete seating tiers with glass front balustrade
 * - Deep contoured foundation plinth so hillside grandstands (Spa, Monaco, Interlagos) never float
 */
function CoveredGrandstand({
  position,
  rotationY,
  length = 42,
  crowdTex,
  fasciaColor = '#e10600',
  tricolorFascia = false,
}: {
  position: [number, number, number];
  rotationY: number;
  length?: number;
  crowdTex: THREE.CanvasTexture;
  fasciaColor?: string;
  tricolorFascia?: boolean;
}) {
  const columnCount = Math.max(4, Math.floor(length / 10.5));

  const { canopyGeo, ribGeo } = useMemo(() => {
    const canopy = buildCurvedGrandstandCanopy(length);
    const ribCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-4.9, 0.0, 0),
      new THREE.Vector3(-5.3, 4.4, 0),
      new THREE.Vector3(-4.2, 7.6, 0),
      new THREE.Vector3(0.5, 9.3, 0),
      new THREE.Vector3(6.2, 8.65, 0),
    ]);
    const rib = new THREE.TubeGeometry(ribCurve, 14, 0.2, 6, false);
    return { canopyGeo: canopy, ribGeo: rib };
  }, [length]);

  useEffect(() => {
    return () => {
      canopyGeo.dispose();
      ribGeo.dispose();
    };
  }, [canopyGeo, ribGeo]);

  return (
    <group position={position} rotation={[0, rotationY, 0]}>
      {/* Deep beveled hillside foundation plinth */}
      <mesh position={[-0.2, -1.2, 0]} receiveShadow>
        <boxGeometry args={[9.8, 5.8, length]} />
        <meshStandardMaterial color="#334155" roughness={0.86} metalness={0.08} />
      </mesh>
      {/* 4 Sculpted Stepped Concrete Seating Tiers */}
      {[0, 1, 2, 3].map((tier) => (
        <mesh key={tier} position={[3.0 - tier * 2.1, 1.9 + tier * 0.92, 0]} receiveShadow>
          <boxGeometry args={[2.25, 0.92, length - 0.5]} />
          <meshStandardMaterial map={crowdTex} roughness={0.74} metalness={0.04} />
        </mesh>
      ))}
      {/* Tinted Safety Glass Front Balustrade */}
      <mesh position={[4.25, 2.25, 0]}>
        <boxGeometry args={[0.1, 0.95, length - 0.8]} />
        <meshStandardMaterial
          color="#94a3b8"
          roughness={0.12}
          metalness={0.65}
          transparent
          opacity={0.55}
        />
      </mesh>
      {/* Curved Rear Acoustic Back-Shell */}
      <mesh position={[-4.85, 4.8, 0]} rotation={[0, 0, -0.06]}>
        <boxGeometry args={[0.36, 6.4, length]} />
        <meshStandardMaterial color="#1e293b" roughness={0.52} metalness={0.32} />
      </mesh>
      {/* Sweeping Curved Architectural Tension-Membrane Canopy Roof */}
      <mesh geometry={canopyGeo} castShadow receiveShadow>
        <meshStandardMaterial
          color="#eef2f6"
          roughness={0.32}
          metalness={0.38}
          side={THREE.DoubleSide}
        />
      </mesh>
      {/* Sleek Rounded Trim Fascia Tube along Front Canopy Lip */}
      {tricolorFascia ? (
        <>
          <mesh position={[6.72, 8.78, -(length + 2) / 3]} rotation={[Math.PI / 2, 0, 0]}>
            <cylinderGeometry args={[0.24, 0.24, (length + 2) / 3, 8]} />
            <meshStandardMaterial color="#0b6e45" roughness={0.32} metalness={0.28} />
          </mesh>
          <mesh position={[6.72, 8.78, 0]} rotation={[Math.PI / 2, 0, 0]}>
            <cylinderGeometry args={[0.24, 0.24, (length + 2) / 3, 8]} />
            <meshStandardMaterial color="#f8fafc" roughness={0.32} metalness={0.28} />
          </mesh>
          <mesh position={[6.72, 8.78, (length + 2) / 3]} rotation={[Math.PI / 2, 0, 0]}>
            <cylinderGeometry args={[0.24, 0.24, (length + 2) / 3, 8]} />
            <meshStandardMaterial color="#ce1126" roughness={0.32} metalness={0.28} />
          </mesh>
        </>
      ) : (
        <mesh position={[6.72, 8.78, 0]} rotation={[Math.PI / 2, 0, 0]}>
          <cylinderGeometry args={[0.22, 0.22, length + 2.2, 8]} />
          <meshStandardMaterial color={fasciaColor} roughness={0.32} metalness={0.3} />
        </mesh>
      )}
      {/* Curved Tubular Steel C-Arch Roof Support Ribs */}
      {Array.from({ length: columnCount }, (_, i) => {
        const z = -length / 2 + 1.8 + (i / (columnCount - 1)) * (length - 3.6);
        return (
          <mesh key={i} geometry={ribGeo} position={[0, 0, z]}>
            <meshStandardMaterial color="#cbd5e1" metalness={0.78} roughness={0.24} />
          </mesh>
        );
      })}
    </group>
  );
}

/**
 * Architectural F1 Pit Building (Wave Canopy + Cylindrical Colonnade + 10 Illuminated Garages + Cylindrical FIA Timing Tower)
 * + Sculpted Curved Grandstands (Mexico Foro Sol Stadium, Spa Eau Rouge Hillside)
 * + 9 Real Poly Haven CC0 Photogrammetry 3D GLBs (Mixed Trees, Lush Shrubs, Rock Cliffs, Floodlights, Barriers, Tyres, Fences)
 */
export function CircuitModularArchitectureGLB({
  circuit,
  samples,
  batterySaver,
}: {
  circuit: CircuitDefinition;
  samples: HighResTrackSample[];
  batterySaver: boolean;
}) {
  const { gl } = useThree();
  const maxAniso = useMemo(() => Math.min(16, gl.capabilities.getMaxAnisotropy()), [gl]);
  const crowdTex = useMemo(() => getCrowdTexture(maxAniso), [maxAniso]);
  const timingTowerTex = useMemo(() => getTimingTowerTexture(maxAniso), [maxAniso]);

  const isStreet = circuit.id === 'monaco';
  const fasciaColor =
    circuit.id === 'spa'
      ? '#d4a31c'
      : circuit.id === 'interlagos'
        ? '#147842'
        : circuit.id === 'monza'
          ? '#157347'
          : '#e10600';

  const useJacaranda =
    circuit.id === 'mexico' || circuit.id === 'interlagos' || circuit.id === 'monaco';
  const primaryTreeUrl = useJacaranda
    ? '/models/track-tree-jacaranda.glb'
    : '/models/track-tree-pine.glb';

  const pitWaveCanopyGeo = useMemo(() => {
    const geo = new THREE.PlaneGeometry(7.2, 56, 6, 20);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      const waveY = Math.sin((z / 56) * Math.PI * 5) * 0.35 + ((x + 3.6) / 7.2) * 0.45;
      pos.setY(i, waveY);
    }
    geo.computeVertexNormals();
    return geo;
  }, []);

  useEffect(() => {
    return () => pitWaveCanopyGeo.dispose();
  }, [pitWaveCanopyGeo]);

  const layout = useMemo(() => {
    const n = samples.length;
    if (n < 10) {
      return {
        sf: { x: 0, y: 0, z: 0, heading: 0 },
        stands: [] as Array<{
          x: number;
          y: number;
          z: number;
          rotationY: number;
          length: number;
          tricolor?: boolean;
        }>,
        trees: [] as PropTransform[],
        broadleafTrees: [] as PropTransform[],
        shrubs: [] as PropTransform[],
        rocks: [] as PropTransform[],
        floodlights: [] as PropTransform[],
        lightPoles: [] as Array<{ x: number; y: number; z: number; heading: number }>,
        barriers: [] as PropTransform[],
        tyres: [] as PropTransform[],
        fences: [] as PropTransform[],
      };
    }

    // Strict all-segment spatial clearance guard: guarantees ZERO trees, shrubs, rocks, barriers,
    // or grandstands can EVER land on ANY leg of a hairpin, chicane, or parallel straight!
    const isClearOfTrack = (wx: number, wz: number, minDist: number): boolean => {
      const minSq = minDist * minDist;
      for (let j = 0; j < n; j += 2) {
        const s = samples[j];
        const dx = s.x - wx;
        const dz = s.z - wz;
        if (dx * dx + dz * dz < minSq) return false;
      }
      return true;
    };

    const sampleAt = (prog: number): HighResTrackSample => {
      const norm = ((prog % 1) + 1) % 1;
      return samples[Math.floor(norm * n) % n];
    };

    // Note: in local Three.js group with rotationY = heading, local +X = (cos h, -sin h) = -s.rx!
    // To stay 100% consistent with our TrackScene3D lateral coordinates, we place along s.rx / s.rz directly.
    const toWorld = (prog: number, lateralAlongRight: number, yOff = 0) => {
      const s = sampleAt(prog);
      return {
        x: s.x + s.rx * lateralAlongRight,
        y: s.y + yOff - lateralAlongRight * Math.sin(s.bankAngle) * 0.25,
        z: s.z + s.rz * lateralAlongRight,
        heading: s.heading,
        wallL: s.wallOffL,
        wallR: s.wallOffR,
      };
    };

    // Check full footprint of a grandstand (both ends & front/back edges) so it never clips a nearby corner!
    const isGrandstandClear = (
      cx: number,
      cz: number,
      heading: number,
      length: number,
      minClear: number
    ): boolean => {
      const fx = Math.sin(heading);
      const fz = Math.cos(heading);
      const lx = Math.cos(heading);
      const lz = -Math.sin(heading);
      for (const zFrac of [-0.5, -0.25, 0, 0.25, 0.5]) {
        for (const xOff of [-4.0, 0, 4.5]) {
          const px = cx + fx * (zFrac * length) + lx * xOff;
          const pz = cz + fz * (zFrac * length) + lz * xOff;
          if (!isClearOfTrack(px, pz, minClear)) return false;
        }
      }
      return true;
    };

    // 1. Mixed Real 3D Photogrammetry Trees (strictly outside 21.5m of EVERY point of the circuit!)
    const treeMinClear = isStreet ? 14.5 : 21.5;
    const primaryTreeCount = isStreet ? (batterySaver ? 6 : 12) : batterySaver ? 16 : 32;
    const trees: PropTransform[] = [];
    for (let i = 0; i < primaryTreeCount; i++) {
      const prog = (i + 0.35) / primaryTreeCount;
      if (prog < 0.07 || prog > 0.93) continue;
      if (circuit.id === 'mexico' && prog > 0.77 && prog < 0.89) continue;
      const side = i % 2 === 0 ? 1 : -1;
      const s = sampleAt(prog);
      const baseWall = side > 0 ? s.wallOffR : s.wallOffL;
      const dist = baseWall + (isStreet ? 11 + (i % 3) * 6 : 12 + (i % 4) * 5.5);
      const w = toWorld(prog, dist * side, -0.25);
      if (!isClearOfTrack(w.x, w.z, treeMinClear)) continue;
      const sc = (useJacaranda ? 0.58 : 0.66) + (i % 3) * 0.16;
      trees.push({ x: w.x, y: w.y, z: w.z, rotY: i * 1.37, scale: sc });
    }

    const broadleafCount = isStreet ? (batterySaver ? 5 : 10) : batterySaver ? 10 : 22;
    const broadleafTrees: PropTransform[] = [];
    for (let i = 0; i < broadleafCount; i++) {
      const prog = (i + 0.68) / broadleafCount;
      if (prog < 0.08 || prog > 0.92) continue;
      if (circuit.id === 'mexico' && prog > 0.77 && prog < 0.89) continue;
      const side = i % 2 === 0 ? -1 : 1;
      const s = sampleAt(prog);
      const baseWall = side > 0 ? s.wallOffR : s.wallOffL;
      const dist = baseWall + (isStreet ? 15 + (i % 3) * 6 : 16 + (i % 4) * 6.5);
      const w = toWorld(prog, dist * side, -0.3);
      if (!isClearOfTrack(w.x, w.z, treeMinClear + 1.0)) continue;
      const sc = 1.35 + (i % 4) * 0.22;
      broadleafTrees.push({ x: w.x, y: w.y, z: w.z, rotY: i * 2.13, scale: sc });
    }

    // 2. Real 3D Photogrammetry Roadside Bushes / Shrubs (strictly outside 17.5m of ANY track segment!)
    const shrubMinClear = isStreet ? 11.0 : 17.5;
    const shrubCount = isStreet ? (batterySaver ? 8 : 16) : batterySaver ? 16 : 36;
    const shrubs: PropTransform[] = [];
    for (let i = 0; i < shrubCount; i++) {
      const prog = (i + 0.21) / shrubCount;
      if (prog < 0.06 || prog > 0.94) continue;
      if (circuit.id === 'mexico' && prog > 0.78 && prog < 0.88) continue;
      const side = i % 2 === 0 ? 1 : -1;
      const s = sampleAt(prog);
      const baseWall = side > 0 ? s.wallOffR : s.wallOffL;
      const dist = baseWall + (isStreet ? 6.5 + (i % 3) * 3.5 : 6.2 + (i % 4) * 3.8);
      const w = toWorld(prog, dist * side, -0.15);
      if (!isClearOfTrack(w.x, w.z, shrubMinClear)) continue;
      const sc = 1.05 + (i % 3) * 0.35;
      shrubs.push({ x: w.x, y: w.y, z: w.z, rotY: i * 1.91, scale: sc });
    }

    // 3. Real 3D Photogrammetry Rock Cliff Outcrops (strictly outside 22m of ANY track segment!)
    const rockMinClear = isStreet ? 13.5 : 22.0;
    const rockCount =
      circuit.id === 'spa' || circuit.id === 'monaco'
        ? batterySaver
          ? 10
          : 20
        : batterySaver
          ? 8
          : 14;
    const rocks: PropTransform[] = [];
    for (let i = 0; i < rockCount; i++) {
      const prog = 0.08 + (i / rockCount) * 0.84;
      if (circuit.id === 'mexico' && prog > 0.78 && prog < 0.88) continue;
      const side = i % 2 === 0 ? -1 : 1;
      const s = sampleAt(prog);
      const baseWall = side > 0 ? s.wallOffR : s.wallOffL;
      const dist = baseWall + (isStreet ? 9.5 + (i % 3) * 4.0 : 12.5 + (i % 4) * 5.0);
      const w = toWorld(prog, dist * side, -0.65);
      if (!isClearOfTrack(w.x, w.z, rockMinClear)) continue;
      const sc = (isStreet ? 1.8 : 2.1) + (i % 3) * 0.65;
      rocks.push({
        x: w.x,
        y: w.y,
        z: w.z,
        rotY: w.heading + (side > 0 ? -Math.PI * 0.5 : Math.PI * 0.5) + ((i % 3) - 1) * 0.35,
        scaleX: sc * 1.35,
        scaleY: sc * 0.92,
        scaleZ: sc,
      });
    }

    // 4. Real 3D Stadium Floodlights mounted outside the dynamic 3D barrier wall
    const lightCount = batterySaver ? 14 : 24;
    const floodlights: PropTransform[] = [];
    const lightPoles: Array<{ x: number; y: number; z: number; heading: number }> = [];
    for (let i = 0; i < lightCount; i++) {
      const prog = i / lightCount;
      const side = i % 2 === 0 ? 1 : -1;
      const s = sampleAt(prog);
      const dist = (side > 0 ? s.wallOffR : s.wallOffL) + 2.1;
      const w = toWorld(prog, dist * side, 0);
      if (!isClearOfTrack(w.x, w.z, isStreet ? 7.6 : 11.0)) continue;
      lightPoles.push({ x: w.x, y: w.y, z: w.z, heading: w.heading });
      floodlights.push({
        x: w.x,
        y: w.y + 9.4,
        z: w.z,
        rotX: 0.25,
        rotY: w.heading + (side > 0 ? Math.PI / 2 : -Math.PI / 2),
        scale: 0.78,
      });
    }

    // 5. Real 3D FIA Concrete Jersey Road Barriers (pit divider along +rx pit lane + corner outside barriers)
    const barriers: PropTransform[] = [];
    const pitWallOff = isStreet ? 5.15 : 6.75;
    for (let b = 0; b < 22; b++) {
      const prog = (((1 - 0.08 + b * 0.0065) % 1) + 1) % 1;
      const w = toWorld(prog, pitWallOff, 0.02);
      if (!isClearOfTrack(w.x, w.z, isStreet ? 4.8 : 6.2)) continue;
      barriers.push({ x: w.x, y: w.y, z: w.z, rotY: w.heading + Math.PI / 2, scale: 1.15 });
    }
    const cornerBarrierCount = isStreet ? 38 : 16;
    for (let b = 0; b < cornerBarrierCount; b++) {
      const prog = 0.08 + (b / cornerBarrierCount) * 0.84;
      const side = b % 2 === 0 ? -1 : 1;
      const s = sampleAt(prog);
      const dist = (side > 0 ? s.wallOffR : s.wallOffL) - 0.15;
      const w = toWorld(prog, dist * side, 0.02);
      if (!isClearOfTrack(w.x, w.z, isStreet ? 5.5 : 9.0)) continue;
      barriers.push({
        x: w.x,
        y: w.y,
        z: w.z,
        rotY: w.heading + Math.PI / 2,
        scale: isStreet ? 1.15 : 1.2,
      });
    }

    // 6. Real 3D Tire Wall Stacks tucked neatly against the outer dynamic barrier on braking zones
    const tyres: PropTransform[] = [];
    const stackSpots = batterySaver ? 10 : 18;
    for (let sIdx = 0; sIdx < stackSpots; sIdx++) {
      const prog = 0.09 + (sIdx / stackSpots) * 0.82;
      const s = sampleAt(prog);
      const side: -1 | 1 = s.outsideWeightL >= s.outsideWeightR ? -1 : 1;
      const dist = (side > 0 ? s.wallOffR : s.wallOffL) - 0.65;
      for (let pair = -1; pair <= 1; pair++) {
        const w = toWorld((((prog + pair * 0.0018) % 1) + 1) % 1, dist * side, 0.03);
        if (!isClearOfTrack(w.x, w.z, isStreet ? 5.2 : 8.5)) continue;
        for (let h = 0; h < 3; h++) {
          tyres.push({
            x: w.x,
            y: w.y + 0.14 + h * 0.28,
            z: w.z,
            rotX: Math.PI / 2,
            rotY: (sIdx + h) * 0.8,
            scale: 1.45,
          });
        }
      }
    }

    // 7. Real 3D FIA Chainlink Debris Catch Fencing directly atop/behind the main straight wall
    const fences: PropTransform[] = [];
    const fenceCount = isStreet ? (batterySaver ? 10 : 18) : batterySaver ? 6 : 12;
    for (let f = 0; f < fenceCount; f++) {
      const prog = isStreet
        ? (f / fenceCount) * 0.92
        : (((1 - 0.065 + f * 0.0115) % 1) + 1) % 1;
      const s = sampleAt(prog);
      const w = toWorld(prog, -(s.wallOffL + 0.35), 0.02);
      if (!isClearOfTrack(w.x, w.z, isStreet ? 5.6 : 9.2)) continue;
      fences.push({ x: w.x, y: w.y, z: w.z, rotY: w.heading + Math.PI / 2, scale: 1.25 });
    }

    // 8. Sculpted Curved Grandstands — EVERY stand footprint verified clear of ALL track segments!
    const stands: Array<{
      x: number;
      y: number;
      z: number;
      rotationY: number;
      length: number;
      tricolor?: boolean;
    }> = [];

    const tryAddStand = (
      prog: number,
      side: -1 | 1,
      extraOff: number,
      length: number,
      tricolor = false
    ) => {
      const s = sampleAt(prog);
      const dist = (side > 0 ? s.wallOffR : s.wallOffL) + extraOff;
      const w = toWorld(prog, dist * side, 0);
      // CoveredGrandstand seating faces local +X = (cos h, -sin h) = -s.rx.
      // When placed at -s.rx (side = -1), it should face +s.rx -> rotationY = heading + Math.PI!
      // When placed at +s.rx (side = +1), it should face -s.rx -> rotationY = heading!
      const rotY = side > 0 ? w.heading : w.heading + Math.PI;
      if (isGrandstandClear(w.x, w.z, rotY, length, isStreet ? 10.5 : 14.5)) {
        stands.push({ x: w.x, y: w.y, z: w.z, rotationY: rotY, length, tricolor });
      }
    };

    tryAddStand(0.992, -1, isStreet ? 8.5 : 9.5, 48, circuit.id === 'mexico');
    tryAddStand(0.36, -1, isStreet ? 8.5 : 9.5, 36, false);
    tryAddStand(0.72, 1, isStreet ? 8.5 : 9.5, 36, false);

    if (circuit.id === 'mexico') {
      tryAddStand(0.815, -1, 8.8, 38, true);
      tryAddStand(0.815, 1, 8.8, 38, true);
      tryAddStand(0.855, -1, 8.8, 34, true);
      tryAddStand(0.855, 1, 8.8, 34, true);
    } else if (circuit.id === 'spa') {
      tryAddStand(0.115, -1, 9.5, 50, false);
    }

    const sf = sampleAt(0);
    return {
      sf: { x: sf.x, y: sf.y, z: sf.z, heading: sf.heading },
      stands,
      trees,
      broadleafTrees,
      shrubs,
      rocks,
      floodlights,
      lightPoles,
      barriers,
      tyres,
      fences,
    };
  }, [circuit.id, samples, batterySaver, useJacaranda, isStreet]);

  const poleInstRef = useRef<THREE.InstancedMesh | null>(null);
  useEffect(() => {
    if (!poleInstRef.current) return;
    const dummy = new THREE.Object3D();
    layout.lightPoles.forEach((lp, i) => {
      dummy.position.set(lp.x, lp.y + 4.9, lp.z);
      dummy.rotation.set(0, lp.heading, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      poleInstRef.current!.setMatrixAt(i, dummy.matrix);
    });
    poleInstRef.current.instanceMatrix.needsUpdate = true;
  }, [layout.lightPoles]);

  const pitBaseX = isStreet ? 14.5 : 18.2;

  return (
    <group>
      {/* Steel Stadium Floodlight Poles supporting the real Poly Haven 3D floodlight fixtures */}
      <instancedMesh
        frustumCulled={false}
        ref={poleInstRef}
        args={[undefined, undefined, layout.lightPoles.length]}
      >
        <cylinderGeometry args={[0.14, 0.28, 9.8, 8]} />
        <meshStandardMaterial color="#64748b" metalness={0.72} roughness={0.28} />
      </instancedMesh>

      {/* Modern FIA Grade 1 Architectural Pit Complex (on +s.rx Pit Lane side, facing the track) */}
      <group
        position={[layout.sf.x, layout.sf.y, layout.sf.z]}
        rotation={[0, layout.sf.heading + Math.PI, 0]}
      >
        {/* Main 2-story Paddock Core */}
        <mesh position={[pitBaseX, 2.5, 12]} castShadow receiveShadow>
          <boxGeometry args={[8.8, 9.0, 54]} />
          <meshStandardMaterial color="#182234" metalness={0.35} roughness={0.45} />
        </mesh>
        {/* Sculpted Wave-Profile Cantilever Roof Canopy */}
        <mesh
          geometry={pitWaveCanopyGeo}
          position={[pitBaseX - 4.4, 7.65, 12]}
          castShadow
          receiveShadow
        >
          <meshStandardMaterial
            color="#eef2f6"
            metalness={0.48}
            roughness={0.28}
            side={THREE.DoubleSide}
          />
        </mesh>
        {/* Lower Pit-Lane Overhang Awning */}
        <mesh position={[pitBaseX - 5.2, 4.15, 12]} castShadow>
          <boxGeometry args={[4.2, 0.24, 54.4]} />
          <meshStandardMaterial color="#e2e8f0" metalness={0.55} roughness={0.28} />
        </mesh>
        {/* Cylindrical Architectural Colonnade Pillars supporting the Pit Awning */}
        {Array.from({ length: 10 }, (_, idx) => {
          const z = 37.5 - idx * 5.6;
          return (
            <mesh key={idx} position={[pitBaseX - 6.9, 2.1, z]} castShadow>
              <cylinderGeometry args={[0.16, 0.2, 4.2, 10]} />
              <meshStandardMaterial color="#cbd5e1" metalness={0.75} roughness={0.25} />
            </mesh>
          );
        })}
        {/* 2nd-Floor Paddock Club VIP Panoramic Glass Facade + Horizontal Sun Louvers */}
        <mesh position={[pitBaseX - 4.45, 5.75, 12]}>
          <boxGeometry args={[0.25, 2.45, 52]} />
          <meshStandardMaterial color="#0f172a" metalness={0.92} roughness={0.08} />
        </mesh>
        <mesh position={[pitBaseX - 4.65, 4.6, 12]}>
          <boxGeometry args={[0.6, 0.14, 53]} />
          <meshStandardMaterial color="#e2e8f0" metalness={0.6} roughness={0.25} />
        </mesh>
        <mesh position={[pitBaseX - 4.65, 7.05, 12]}>
          <boxGeometry args={[0.7, 0.18, 53.5]} />
          <meshStandardMaterial color={fasciaColor} metalness={0.35} roughness={0.3} />
        </mesh>
        {/* 10 Distinct Illuminated F1 2026 Team Garage Bays */}
        {TEAMS.map((team, idx) => {
          const z = 35 - idx * 5.0;
          return (
            <group key={team.id} position={[pitBaseX - 4.45, 0, z]}>
              <mesh position={[0, 1.45, 0]}>
                <boxGeometry args={[0.22, 2.8, 3.9]} />
                <meshStandardMaterial color="#090d16" roughness={0.8} />
              </mesh>
              <mesh position={[0.12, 3.3, 0]}>
                <boxGeometry args={[0.16, 0.62, 4.4]} />
                <meshStandardMaterial
                  color={team.primaryColor}
                  emissive={team.primaryColor}
                  emissiveIntensity={0.42}
                  roughness={0.32}
                />
              </mesh>
            </group>
          );
        })}

        {/* Sleek Cantilevered Glass FIA Race Control Pod (tapered architectural silhouette) */}
        <mesh position={[pitBaseX - 4.2, 8.95, -8]} rotation={[0, 0, 0.08]} castShadow>
          <cylinderGeometry args={[3.4, 2.6, 3.2, 16]} />
          <meshStandardMaterial color="#0b1322" metalness={0.92} roughness={0.08} />
        </mesh>
        <mesh position={[pitBaseX - 4.2, 10.65, -8]} castShadow>
          <cylinderGeometry args={[3.9, 3.6, 0.35, 16]} />
          <meshStandardMaterial color="#f1f5f9" metalness={0.55} roughness={0.25} />
        </mesh>

        {/* Sleek Cylindrical Illuminated FIA Live Position Timing Tower */}
        <group position={[pitBaseX - 7.1, 7.4, -17]}>
          <mesh castShadow>
            <cylinderGeometry args={[1.38, 1.46, 14.8, 20]} />
            <meshStandardMaterial map={timingTowerTex} roughness={0.28} metalness={0.24} />
          </mesh>
          {/* Glowing FIA Red Halo Crown */}
          <mesh position={[0, 7.65, 0]}>
            <cylinderGeometry args={[1.55, 1.48, 0.55, 20]} />
            <meshStandardMaterial color="#e10600" emissive="#e10600" emissiveIntensity={0.55} />
          </mesh>
          {/* Broadcast Antenna Spire */}
          <mesh position={[0, 9.6, 0]}>
            <cylinderGeometry args={[0.05, 0.14, 3.5, 8]} />
            <meshStandardMaterial color="#cbd5e1" metalness={0.8} roughness={0.2} />
          </mesh>
        </group>
      </group>

      {/* Clearance-Verified Curved Tension-Membrane Grandstands & Circuit Landmarks (Foro Sol / Eau Rouge) */}
      {layout.stands.map((st, idx) => (
        <CoveredGrandstand
          key={idx}
          position={[st.x, st.y, st.z]}
          rotationY={st.rotationY}
          length={st.length}
          crowdTex={crowdTex}
          fasciaColor={fasciaColor}
          tricolorFascia={st.tricolor}
        />
      ))}

      {/* 9 Real Poly Haven CC0 3D Photogrammetry Modular GLBs (GPU-Instanced!) */}
      <Suspense fallback={null}>
        <InstancedGLBProp url="/models/track-floodlight.glb" transforms={layout.floodlights} />
      </Suspense>
      <Suspense fallback={null}>
        <InstancedGLBProp url="/models/track-barrier.glb" transforms={layout.barriers} />
      </Suspense>
      <Suspense fallback={null}>
        <InstancedGLBProp url="/models/track-tyre.glb" transforms={layout.tyres} />
      </Suspense>
      <Suspense fallback={null}>
        <InstancedGLBProp url="/models/track-fence.glb" transforms={layout.fences} />
      </Suspense>
      <Suspense fallback={null}>
        <InstancedGLBProp url={primaryTreeUrl} transforms={layout.trees} />
      </Suspense>
      <Suspense fallback={null}>
        <InstancedGLBProp url="/models/track-tree-broadleaf.glb" transforms={layout.broadleafTrees} />
      </Suspense>
      <Suspense fallback={null}>
        <InstancedGLBProp url="/models/track-shrub.glb" transforms={layout.shrubs} />
      </Suspense>
      <Suspense fallback={null}>
        <InstancedGLBProp url="/models/track-rock-face.glb" transforms={layout.rocks} />
      </Suspense>
    </group>
  );
}
