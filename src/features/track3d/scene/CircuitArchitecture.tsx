import { useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import type { CircuitDefinition, TeamDefinition } from '../../../domain/types';
import { type HighResTrackSample } from '../geometry/trackSamples';
import { getCrowdTexture, getTimingTowerTexture } from '../textures/proceduralTextures';
import type { StandPlacement } from '../geometry/tracksideLayout';
import { buildCurvedGrandstandCanopy } from '../geometry/sceneryGeometry';
import { PitComplex } from './PitComplex';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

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

  const { canopyGeo, ribGeo, tiersGeo, baseGeo } = useMemo(() => {
    const canopy = buildCurvedGrandstandCanopy(length);
    const ribCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-4.9, 0.0, 0),
      new THREE.Vector3(-5.3, 4.4, 0),
      new THREE.Vector3(-4.2, 7.6, 0),
      new THREE.Vector3(0.5, 9.3, 0),
      new THREE.Vector3(6.2, 8.65, 0),
    ]);
    const ribs = Array.from({ length: columnCount }, (_, i) =>
      new THREE.TubeGeometry(ribCurve, 14, 0.2, 6, false).translate(
        0,
        0,
        -length / 2 + 1.8 + (i / (columnCount - 1)) * (length - 3.6)
      )
    );
    const tierAt = (tier: number) => [3.0 - tier * 2.1, 1.9 + tier * 0.92] as const;
    // Concrete steps, and the crowd as a sheet over the front of each one.
    const steps = [0, 1, 2, 3].map((tier) =>
      new THREE.BoxGeometry(2.25, 0.92, length - 0.5).translate(...tierAt(tier), 0)
    );
    const rows = [0, 1, 2, 3].map((tier) => {
      const [x, y] = tierAt(tier);
      const row = new THREE.PlaneGeometry(length - 0.6, 1.05);
      // One tile of crowd every 42 m, whatever the stand's length, and each tier starts
      // somewhere else along it so the same faces never line up above one another.
      const uv = row.attributes.uv;
      for (let i = 0; i < uv.count; i++) uv.setX(i, uv.getX(i) * (length / 42) + tier * 0.37);
      return row
        .rotateX(-0.12)
        .rotateY(Math.PI / 2)
        .translate(x + 1.2, y + 0.1, 0);
    });
    const plinth = new THREE.BoxGeometry(9.8, 5.8, length).translate(-0.2, -1.2, 0);
    const built = {
      canopyGeo: canopy,
      ribGeo: mergeGeometries(ribs)!,
      tiersGeo: mergeGeometries(rows)!,
      baseGeo: mergeGeometries([plinth, ...steps])!,
    };
    [...ribs, ...rows, ...steps, plinth].forEach((g) => g.dispose());
    return built;
  }, [length, columnCount]);

  useEffect(() => {
    return () => {
      canopyGeo.dispose();
      ribGeo.dispose();
      tiersGeo.dispose();
      baseGeo.dispose();
    };
  }, [canopyGeo, ribGeo, tiersGeo, baseGeo]);

  return (
    <group position={position} rotation={[0, rotationY, 0]}>
      {/* Concrete steps on a deep plinth, so hillside stands never float */}
      <mesh geometry={baseGeo} receiveShadow>
        <meshStandardMaterial color="#a9adb0" roughness={0.9} metalness={0.08} />
      </mesh>
      {/* Spectators */}
      <mesh geometry={tiersGeo} receiveShadow>
        <meshStandardMaterial map={crowdTex} roughness={0.74} metalness={0.04} />
      </mesh>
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
        <meshStandardMaterial color="#c5cad0" roughness={0.6} metalness={0.1} />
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
      <mesh geometry={ribGeo}>
        <meshStandardMaterial color="#cbd5e1" metalness={0.78} roughness={0.24} />
      </mesh>
    </group>
  );
}

/**
 * Pit building, timing tower and light masts
 * + Sculpted Curved Grandstands (Mexico Foro Sol Stadium, Spa Eau Rouge Hillside)
 */
export function CircuitModularArchitectureGLB({
  circuit,
  samples,
  batterySaver,
  teams,
  stands,
  withScenery = false,
  night = false,
}: {
  /** Floodlit race: the masts are the light of the scene. */
  night?: boolean;
  circuit: CircuitDefinition;
  samples: HighResTrackSample[];
  batterySaver: boolean;
  /** A real scenery model brings its own stands, trees and buildings: skip the generic ones. */
  withScenery?: boolean;
  /** Teams of the current race: one illuminated pit garage each. */
  teams: readonly TeamDefinition[];
  /** Grandstands already placed clear of every leg of the track. */
  stands: readonly StandPlacement[];
}) {
  const { gl } = useThree();
  const maxAniso = useMemo(() => Math.min(16, gl.capabilities.getMaxAnisotropy()), [gl]);
  const crowdTex = useMemo(() => getCrowdTexture(maxAniso, circuit.id), [maxAniso, circuit.id]);
  const timingTowerTex = useMemo(() => getTimingTowerTexture(maxAniso), [maxAniso]);

  const isStreet = Boolean(circuit.isStreetCircuit);
  const fasciaColor =
    circuit.id === 'spa'
      ? '#d4a31c'
      : circuit.id === 'interlagos'
        ? '#147842'
        : circuit.id === 'monza'
          ? '#157347'
          : '#e10600';

  const sf = samples[0];
  const lightPoles = useMemo(() => {
    // Only the street races run under masts; the parkland circuits race in daylight without them.
    if (!isStreet || samples.length < 10) return [];
    // By day a few masts mark the street circuit; at night they are what lights it, one every
    // 40 m or so on alternate sides, as the real rigs stand.
    const count = night ? (batterySaver ? 60 : 130) : batterySaver ? 14 : 24;
    return Array.from({ length: count }, (_, i) => {
      const s = samples[Math.floor((i / count) * samples.length) % samples.length];
      const side = i % 2 === 0 ? 1 : -1;
      const off = side * ((side > 0 ? s.wallOffR : s.wallOffL) + 2.1);
      return { x: s.x + s.rx * off, y: s.y, z: s.z + s.rz * off, heading: s.heading, side };
    }).filter((p) =>
      samples.every((s) => (s.x - p.x) ** 2 + (s.z - p.z) ** 2 > 7.6 * 7.6)
    );
  }, [samples, isStreet, batterySaver, night]);

  const poleInstRef = useRef<THREE.InstancedMesh | null>(null);
  const headInstRef = useRef<THREE.InstancedMesh | null>(null);
  useEffect(() => {
    if (!poleInstRef.current || !headInstRef.current) return;
    const dummy = new THREE.Object3D();
    dummy.rotation.order = 'YXZ';
    lightPoles.forEach((lp, i) => {
      dummy.position.set(lp.x, lp.y + 4.9, lp.z);
      dummy.rotation.set(0, lp.heading, 0);
      dummy.updateMatrix();
      poleInstRef.current!.setMatrixAt(i, dummy.matrix);
      // Lamp bank at the top, tilted down towards the track.
      dummy.position.set(lp.x, lp.y + 9.9, lp.z);
      dummy.rotation.set(0.5, lp.heading + (lp.side > 0 ? Math.PI / 2 : -Math.PI / 2), 0);
      dummy.updateMatrix();
      headInstRef.current!.setMatrixAt(i, dummy.matrix);
    });
    poleInstRef.current.instanceMatrix.needsUpdate = true;
    headInstRef.current.instanceMatrix.needsUpdate = true;
  }, [lightPoles]);

  const pitBaseX = isStreet ? 14.5 : 18.2;

  return (
    <group>
      {/* Light masts of the street circuits: pole and lamp bank */}
      {lightPoles.length > 0 && (
        <group>
          <instancedMesh frustumCulled={false} ref={poleInstRef} args={[undefined, undefined, lightPoles.length]}>
            <cylinderGeometry args={[0.12, 0.24, 9.8, 8]} />
            <meshStandardMaterial color="#7a848e" metalness={0.7} roughness={0.35} />
          </instancedMesh>
          <instancedMesh frustumCulled={false} ref={headInstRef} args={[undefined, undefined, lightPoles.length]}>
            <boxGeometry args={[2.6, 1.0, 0.18]} />
            <meshStandardMaterial color="#cfd6dc" emissive={night ? '#f3f6ff' : '#fff3d6'} emissiveIntensity={night ? 9 : 0.7} metalness={0.3} roughness={0.35} />
          </instancedMesh>
        </group>
      )}

      {/* Modern FIA Grade 1 Architectural Pit Complex (on +s.rx Pit Lane side, facing the track) */}
      <group
        position={[sf.x, sf.y, sf.z]}
        rotation={[0, sf.heading + Math.PI, 0]}
      >
        <PitComplex
          baseX={pitBaseX}
          teams={teams}
          fascia={fasciaColor}
          title={circuit.name}
          podium={!isStreet}
          anisotropy={maxAniso}
        />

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
      {!withScenery && stands.map((st, idx) => (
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
    </group>
  );
}
