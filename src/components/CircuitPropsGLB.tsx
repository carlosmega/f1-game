import { useLoader, useThree } from '@react-three/fiber';
import { Suspense, useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { getInterpolatedTrackPose } from '../engine/circuits';
import { TEAMS } from '../engine/teams';
import type { CircuitDefinition } from '../engine/types';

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
}: {
  url: string;
  transforms: PropTransform[];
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
          castShadow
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

/** Detailed Covered F1 Grandstand with deep hillside plinth, concrete tiers, cantilever canopy roof & truss ribs */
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
  const columnCount = Math.max(4, Math.floor(length / 9));
  return (
    <group position={position} rotation={[0, rotationY, 0]}>
      {/* Deep concrete structural plinth so hillside grandstands (Spa, Monaco, Interlagos) never float */}
      <mesh position={[0, -1.0, 0]} castShadow receiveShadow>
        <boxGeometry args={[9.4, 6.4, length]} />
        <meshStandardMaterial color="#334155" roughness={0.86} metalness={0.08} />
      </mesh>
      {/* Tiered seating deck with crowd texture */}
      <mesh position={[-0.6, 3.8, 0]} rotation={[0, 0, -0.34]} castShadow receiveShadow>
        <boxGeometry args={[9.4, 1.1, length - 0.6]} />
        <meshStandardMaterial map={crowdTex} roughness={0.72} metalness={0.04} />
      </mesh>
      {/* Rear windbreak wall */}
      <mesh position={[-4.5, 4.9, 0]} castShadow receiveShadow>
        <boxGeometry args={[0.45, 7.2, length]} />
        <meshStandardMaterial color="#1e293b" roughness={0.6} metalness={0.25} />
      </mesh>
      {/* Cantilever canopy roof */}
      <mesh position={[0.4, 8.6, 0]} rotation={[0, 0, -0.09]} castShadow receiveShadow>
        <boxGeometry args={[11.6, 0.32, length + 2]} />
        <meshStandardMaterial color="#e2e8f0" roughness={0.35} metalness={0.48} />
      </mesh>
      {/* Country/FIA trim fascia along canopy front edge (Mexican tricolor for Foro Sol!) */}
      {tricolorFascia ? (
        <>
          <mesh position={[6.1, 8.05, -(length + 2) / 3]}>
            <boxGeometry args={[0.25, 0.72, (length + 2) / 3]} />
            <meshStandardMaterial color="#0b6e45" roughness={0.35} metalness={0.22} />
          </mesh>
          <mesh position={[6.1, 8.05, 0]}>
            <boxGeometry args={[0.25, 0.72, (length + 2) / 3]} />
            <meshStandardMaterial color="#f1f5f9" roughness={0.35} metalness={0.22} />
          </mesh>
          <mesh position={[6.1, 8.05, (length + 2) / 3]}>
            <boxGeometry args={[0.25, 0.72, (length + 2) / 3]} />
            <meshStandardMaterial color="#ce1126" roughness={0.35} metalness={0.22} />
          </mesh>
        </>
      ) : (
        <mesh position={[6.1, 8.05, 0]}>
          <boxGeometry args={[0.25, 0.65, length + 2]} />
          <meshStandardMaterial color={fasciaColor} roughness={0.35} metalness={0.25} />
        </mesh>
      )}
      {/* Steel roof support trusses */}
      {Array.from({ length: columnCount }, (_, i) => {
        const z = -length / 2 + 2 + (i / (columnCount - 1)) * (length - 4);
        return (
          <group key={i} position={[0, 0, z]}>
            <mesh position={[-4.3, 4.3, 0]}>
              <boxGeometry args={[0.4, 8.6, 0.4]} />
              <meshStandardMaterial color="#94a3b8" metalness={0.7} roughness={0.28} />
            </mesh>
            <mesh position={[0.5, 8.2, 0]} rotation={[0, 0, -0.09]}>
              <boxGeometry args={[10.5, 0.22, 0.24]} />
              <meshStandardMaterial color="#cbd5e1" metalness={0.75} roughness={0.25} />
            </mesh>
          </group>
        );
      })}
    </group>
  );
}

/**
 * Architectural F1 Pit Building (10 illuminated Team Garages + Paddock Club VIP + Race Control + Timing Tower)
 * + Circuit-Specific Iconic Grandstands (Mexico Foro Sol Stadium, Spa Eau Rouge Hillside)
 * + 6 Poly Haven CC0 Photogrammetry 3D GLB Props automatically adapted for permanent vs street circuits!
 */
export function CircuitModularArchitectureGLB({
  circuit,
  trackScale,
  batterySaver,
}: {
  circuit: CircuitDefinition;
  trackScale: number;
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

  // Biome selection: Jacarandas for Mexico/Interlagos/Monaco, Pines for Spa/Silverstone/Monza
  const useJacaranda =
    circuit.id === 'mexico' || circuit.id === 'interlagos' || circuit.id === 'monaco';
  const treeGlbUrl = useJacaranda
    ? '/models/track-tree-jacaranda.glb'
    : '/models/track-tree-pine.glb';

  const layout = useMemo(() => {
    const sf = getInterpolatedTrackPose(circuit, 0);

    const toWorld = (prog: number, lateral: number, yOff = 0) => {
      const p = getInterpolatedTrackPose(circuit, prog);
      const rx = Math.cos(p.heading);
      const rz = -Math.sin(p.heading);
      return {
        x: p.x * trackScale + rx * lateral,
        y: p.y * trackScale + yOff,
        z: p.z * trackScale + rz * lateral,
        heading: p.heading,
      };
    };

    // 1. Real 3D Photogrammetry Trees (clear of pit complex & Foro Sol; kept high on Monaco cliffs)
    const treeCount = isStreet ? (batterySaver ? 6 : 12) : batterySaver ? 16 : 28;
    const trees: PropTransform[] = [];
    for (let i = 0; i < treeCount; i++) {
      const prog = (i + 0.35) / treeCount;
      if (prog < 0.06 || prog > 0.94) continue;
      if (circuit.id === 'mexico' && prog > 0.77 && prog < 0.89) continue;
      const side = i % 2 === 0 ? 1 : -1;
      const dist = isStreet ? 28 + (i % 3) * 8 : 23 + (i % 4) * 5.5;
      const w = toWorld(prog, dist * side, -0.2);
      const sc = (useJacaranda ? 0.56 : 0.62) + (i % 3) * 0.14;
      trees.push({
        x: w.x,
        y: w.y,
        z: w.z,
        rotY: i * 1.37,
        scale: sc,
      });
    }

    // 2. Real 3D Stadium Floodlights mounted atop tall steel poles around the track
    const lightCount = batterySaver ? 14 : 24;
    const floodlights: PropTransform[] = [];
    const lightPoles: Array<{ x: number; y: number; z: number; heading: number }> = [];
    const poleOffset = isStreet ? 8.2 : 14.6;
    for (let i = 0; i < lightCount; i++) {
      const prog = i / lightCount;
      const side = i % 2 === 0 ? 1 : -1;
      const w = toWorld(prog, poleOffset * side, 0);
      lightPoles.push({ x: w.x, y: w.y, z: w.z, heading: w.heading });
      floodlights.push({
        x: w.x,
        y: w.y + 9.4,
        z: w.z,
        rotX: 0.25,
        rotY: w.heading + (side > 0 ? -Math.PI / 2 : Math.PI / 2),
        scale: 0.78,
      });
    }

    // 3. Real 3D FIA Concrete Jersey Road Barriers (pit divider + tight Monaco street walls / corner barriers)
    const barriers: PropTransform[] = [];
    const pitWallOff = isStreet ? 5.2 : 6.9;
    for (let b = 0; b < 22; b++) {
      const prog = (((1 - 0.08 + b * 0.0065) % 1) + 1) % 1;
      const w = toWorld(prog, pitWallOff, 0.02);
      barriers.push({
        x: w.x,
        y: w.y,
        z: w.z,
        rotY: w.heading + Math.PI / 2,
        scale: 1.15,
      });
    }
    const cornerBarrierCount = isStreet ? 42 : 16;
    const barrierLateral = isStreet ? 6.2 : 12.2;
    for (let b = 0; b < cornerBarrierCount; b++) {
      const prog = 0.08 + (b / cornerBarrierCount) * 0.84;
      const side = b % 2 === 0 ? -1 : 1;
      const w = toWorld(prog, barrierLateral * side, 0.02);
      barriers.push({
        x: w.x,
        y: w.y,
        z: w.z,
        rotY: w.heading + Math.PI / 2,
        scale: isStreet ? 1.15 : 1.2,
      });
    }

    // 4. Real 3D Tire Wall Stacks (3-high stacked Poly Haven old_tyre at braking zones)
    const tyres: PropTransform[] = [];
    const stackSpots = batterySaver ? 10 : 18;
    const tyreLateral = isStreet ? 5.8 : 11.4;
    for (let s = 0; s < stackSpots; s++) {
      const prog = 0.09 + (s / stackSpots) * 0.82;
      const side = s % 2 === 0 ? 1 : -1;
      for (let pair = -1; pair <= 1; pair++) {
        const w = toWorld((((prog + pair * 0.0018) % 1) + 1) % 1, tyreLateral * side, 0.03);
        for (let h = 0; h < 3; h++) {
          tyres.push({
            x: w.x,
            y: w.y + 0.14 + h * 0.28,
            z: w.z,
            rotX: Math.PI / 2,
            rotY: (s + h) * 0.8,
            scale: 1.45,
          });
        }
      }
    }

    // 5. Real 3D FIA Chainlink Debris Catch Fencing along Main Straight (and tight Monaco street walls)
    const fences: PropTransform[] = [];
    const fenceCount = isStreet ? (batterySaver ? 10 : 20) : batterySaver ? 6 : 12;
    const fenceLateral = isStreet ? -6.35 : -13.35;
    for (let f = 0; f < fenceCount; f++) {
      const prog = isStreet
        ? (f / fenceCount) * 0.92
        : (((1 - 0.065 + f * 0.0115) % 1) + 1) % 1;
      const w = toWorld(prog, fenceLateral, 0.02);
      fences.push({
        x: w.x,
        y: w.y,
        z: w.z,
        rotY: w.heading + Math.PI / 2,
        scale: 1.25,
      });
    }

    // Standard grandstands (adapted lateral offset for street vs permanent circuits)
    const gsOff = isStreet ? 14.5 : 20.5;
    const gsMain = toWorld(0.992, -gsOff, 0);
    const gsS2 = toWorld(0.36, -gsOff, 0);
    const gsS3 = toWorld(0.72, gsOff, 0);

    // Iconic circuit-specific landmark grandstands:
    // - Mexico City: Twin Foro Sol Stadium Grandstands framing T12-T15 stadium bowl!
    // - Spa-Francorchamps: Eau Rouge / Raidillon Hillside Grandstand!
    const landmarkStands: Array<{
      x: number;
      y: number;
      z: number;
      rotationY: number;
      length: number;
      tricolor?: boolean;
    }> = [];

    if (circuit.id === 'mexico') {
      const foroNorthA = toWorld(0.815, -18.5, 0);
      const foroSouthA = toWorld(0.815, 18.5, 0);
      const foroNorthB = toWorld(0.855, -18.5, 0);
      const foroSouthB = toWorld(0.855, 18.5, 0);
      landmarkStands.push(
        { x: foroNorthA.x, y: foroNorthA.y, z: foroNorthA.z, rotationY: foroNorthA.heading, length: 44, tricolor: true },
        { x: foroSouthA.x, y: foroSouthA.y, z: foroSouthA.z, rotationY: foroSouthA.heading + Math.PI, length: 44, tricolor: true },
        { x: foroNorthB.x, y: foroNorthB.y, z: foroNorthB.z, rotationY: foroNorthB.heading, length: 38, tricolor: true },
        { x: foroSouthB.x, y: foroSouthB.y, z: foroSouthB.z, rotationY: foroSouthB.heading + Math.PI, length: 38, tricolor: true }
      );
    } else if (circuit.id === 'spa') {
      const eauRougeGs = toWorld(0.115, -21.0, 0);
      landmarkStands.push({
        x: eauRougeGs.x,
        y: eauRougeGs.y,
        z: eauRougeGs.z,
        rotationY: eauRougeGs.heading,
        length: 54,
      });
    }

    return {
      sf: {
        x: sf.x * trackScale,
        y: sf.y * trackScale,
        z: sf.z * trackScale,
        heading: sf.heading,
      },
      gsMain,
      gsS2,
      gsS3,
      landmarkStands,
      trees,
      floodlights,
      lightPoles,
      barriers,
      tyres,
      fences,
    };
  }, [circuit, trackScale, batterySaver, useJacaranda, isStreet]);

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

  const pitBaseX = isStreet ? 14.2 : 17.8;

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

      {/* Architectural F1 Pit Building (10 Illuminated Team Garages + Paddock Club + Race Control + Timing Tower) */}
      <group position={[layout.sf.x, layout.sf.y, layout.sf.z]} rotation={[0, layout.sf.heading, 0]}>
        {/* Main 2-story Paddock Building Core (with foundation plinth extending downward) */}
        <mesh position={[pitBaseX, 2.6, -12]}>
          <boxGeometry args={[9.0, 9.2, 54]} />
          <meshStandardMaterial color="#182234" metalness={0.35} roughness={0.45} />
        </mesh>
        {/* Cantilever Pit Lane Roof Canopy */}
        <mesh position={[pitBaseX - 5.4, 4.1, -12]}>
          <boxGeometry args={[4.4, 0.35, 54]} />
          <meshStandardMaterial color="#e2e8f0" metalness={0.55} roughness={0.3} />
        </mesh>
        {/* 2nd-Floor Paddock Club VIP Panoramic Glass Facade */}
        <mesh position={[pitBaseX - 4.55, 5.65, -12]}>
          <boxGeometry args={[0.25, 2.3, 52]} />
          <meshStandardMaterial color="#0f172a" metalness={0.92} roughness={0.08} />
        </mesh>
        {/* 10 Distinct Illuminated F1 2026 Team Garage Bays */}
        {TEAMS.map((team, idx) => {
          const z = 11 - idx * 5.0;
          return (
            <group key={team.id} position={[pitBaseX - 4.55, 0, z]}>
              <mesh position={[0, 1.45, 0]}>
                <boxGeometry args={[0.22, 2.8, 3.9]} />
                <meshStandardMaterial color="#090d16" roughness={0.8} />
              </mesh>
              <mesh position={[0.12, 3.3, 0]}>
                <boxGeometry args={[0.16, 0.65, 4.4]} />
                <meshStandardMaterial
                  color={team.primaryColor}
                  emissive={team.primaryColor}
                  emissiveIntensity={0.38}
                  roughness={0.35}
                />
              </mesh>
            </group>
          );
        })}

        {/* Glass FIA Race Control Tower */}
        <mesh position={[pitBaseX - 3.6, 8.6, 8]}>
          <boxGeometry args={[5.4, 3.2, 11]} />
          <meshStandardMaterial color="#0b1322" metalness={0.9} roughness={0.1} />
        </mesh>
        <mesh position={[pitBaseX - 3.6, 10.35, 8]}>
          <boxGeometry args={[6.0, 0.3, 12]} />
          <meshStandardMaterial color="#f1f5f9" metalness={0.5} roughness={0.3} />
        </mesh>

        {/* Tall Illuminated FIA Live Position Timing Tower */}
        <group position={[pitBaseX - 7.0, 7.2, 17]}>
          <mesh>
            <boxGeometry args={[2.2, 14.4, 2.2]} />
            <meshStandardMaterial map={timingTowerTex} roughness={0.3} metalness={0.2} />
          </mesh>
          <mesh position={[0, 7.5, 0]}>
            <boxGeometry args={[2.5, 0.6, 2.5]} />
            <meshStandardMaterial color="#e10600" emissive="#e10600" emissiveIntensity={0.45} />
          </mesh>
        </group>
      </group>

      {/* 3 Covered Multi-Tier Grandstands along Main Straight, Sector 2 & Sector 3 */}
      <CoveredGrandstand
        position={[layout.gsMain.x, layout.gsMain.y, layout.gsMain.z]}
        rotationY={layout.gsMain.heading}
        length={50}
        crowdTex={crowdTex}
        fasciaColor={fasciaColor}
        tricolorFascia={circuit.id === 'mexico'}
      />
      <CoveredGrandstand
        position={[layout.gsS2.x, layout.gsS2.y, layout.gsS2.z]}
        rotationY={layout.gsS2.heading}
        length={36}
        crowdTex={crowdTex}
        fasciaColor={fasciaColor}
      />
      <CoveredGrandstand
        position={[layout.gsS3.x, layout.gsS3.y, layout.gsS3.z]}
        rotationY={layout.gsS3.heading + Math.PI}
        length={36}
        crowdTex={crowdTex}
        fasciaColor={fasciaColor}
      />

      {/* Iconic Circuit Landmarks (Mexico Foro Sol Stadium Bowl / Spa Eau Rouge Grandstand) */}
      {layout.landmarkStands.map((st, idx) => (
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

      {/* 6 Real Poly Haven CC0 3D Photogrammetry Modular GLBs (Instanced in GPU) */}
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
        <InstancedGLBProp url={treeGlbUrl} transforms={layout.trees} />
      </Suspense>
    </group>
  );
}
