import { ContactShadows, Environment, Lightformer, OrbitControls } from '@react-three/drei';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { getTheatreController } from '../choreography/theatre';
import { COMPOUND_SPECS } from '../engine/physics';
import type { TeamDefinition, TyreCompound } from '../engine/types';
import { getCarbonTexture, getF1GeometryPack } from './f1CarGeometries';

interface Garage3DProps {
  team: TeamDefinition;
  compound: TyreCompound;
  aeroPreview: 'Z' | 'X';
}

/**
 * High-detail procedural F1 2026 monoplaza in the Garage Inspector.
 * Uses sculpted Extrude/Lathe/Tube geometries, PBR clearcoat metallic car paint,
 * woven carbon fiber, double-wishbone suspension, and Theatre.js Z/X active-aero choreography.
 */
function GarageF1Car({ team, compound, aeroPreview }: Garage3DProps) {
  const { invalidate } = useThree();
  const carGroupRef = useRef<THREE.Group | null>(null);
  const rearUpperFlapRef = useRef<THREE.Mesh | null>(null);
  const frontUpperFlapRef = useRef<THREE.Mesh | null>(null);
  const aeroStreamRef = useRef<THREE.Group | null>(null);

  const geo = useMemo(() => getF1GeometryPack(), []);
  const carbonTex = useMemo(() => getCarbonTexture(), []);

  const theatre = useMemo(() => getTheatreController(), []);
  const targetFlapRef = useRef(aeroPreview === 'X' ? 1 : 0);
  const currentFlapRef = useRef(aeroPreview === 'X' ? 1 : 0);

  useEffect(() => {
    targetFlapRef.current = aeroPreview === 'X' ? 1 : 0;
    theatre.setGarageAeroTarget(aeroPreview);
    let frames = 0;
    let raf = 0;
    const pump = () => {
      invalidate();
      frames++;
      if (frames < 75) {
        raf = requestAnimationFrame(pump);
      }
    };
    raf = requestAnimationFrame(pump);
    return () => cancelAnimationFrame(raf);
  }, [aeroPreview, theatre, invalidate]);

  useEffect(() => {
    invalidate();
  }, [team.id, team.primaryColor, compound, invalidate]);

  useFrame((_, delta) => {
    const theatreVal = theatre.garageWings.value.flapOpen;
    const target = targetFlapRef.current;
    currentFlapRef.current += (target - currentFlapRef.current) * Math.min(1, delta * 7);
    const open = Math.abs(theatreVal - target) < 0.45 ? theatreVal : currentFlapRef.current;

    if (rearUpperFlapRef.current) {
      // Z-Mode: 0.44 rad steep downforce; X-Mode: 0.03 rad flat low-drag plane
      rearUpperFlapRef.current.rotation.x = THREE.MathUtils.lerp(0.44, 0.03, open);
      rearUpperFlapRef.current.position.y = THREE.MathUtils.lerp(0.24, 0.29, open);
    }
    if (frontUpperFlapRef.current) {
      frontUpperFlapRef.current.rotation.x = THREE.MathUtils.lerp(0.28, 0.02, open);
      frontUpperFlapRef.current.position.y = THREE.MathUtils.lerp(0.085, 0.065, open);
    }
    if (carGroupRef.current) {
      carGroupRef.current.position.y = -theatre.garageWings.value.rideHeightDrop;
    }
    if (aeroStreamRef.current) {
      aeroStreamRef.current.scale.z = THREE.MathUtils.lerp(0.88, 1.32, open);
    }

    if (Math.abs(currentFlapRef.current - target) > 0.005) {
      invalidate();
    }
  });

  const tyreColor = COMPOUND_SPECS[compound].color;
  const wheelConfigs: Array<{ pos: [number, number, number]; isRear: boolean; isRight: boolean }> = [
    { pos: [-0.88, 0.35, 1.54], isRear: false, isRight: false },
    { pos: [0.88, 0.35, 1.54], isRear: false, isRight: true },
    { pos: [-0.92, 0.37, -1.48], isRear: true, isRight: false },
    { pos: [0.92, 0.37, -1.48], isRear: true, isRight: true },
  ];

  return (
    <group ref={carGroupRef}>
      {/* Carbon-Fiber Venturi Floor & Rear Diffuser */}
      <mesh geometry={geo.floor}>
        <meshPhysicalMaterial
          map={carbonTex}
          color="#1e2430"
          roughness={0.38}
          metalness={0.35}
          clearcoat={0.55}
          clearcoatRoughness={0.25}
        />
      </mesh>

      {/* Rear Diffuser Channels */}
      {[-0.24, -0.08, 0.08, 0.24].map((x, idx) => (
        <mesh key={idx} position={[x, 0.14, -2.02]} rotation={[0.24, 0, 0]}>
          <boxGeometry args={[0.025, 0.14, 0.38]} />
          <meshStandardMaterial color="#0f131a" roughness={0.5} metalness={0.4} />
        </mesh>
      ))}

      {/* Sculpted Glossy Metallic Monocoque & Tapered Nosecone */}
      <mesh geometry={geo.monocoque}>
        <meshPhysicalMaterial
          color={team.primaryColor}
          roughness={0.22}
          metalness={0.48}
          clearcoat={1.0}
          clearcoatRoughness={0.08}
        />
      </mesh>

      {/* Sculpted Undercut Sidepods (Left & Right) */}
      <mesh geometry={geo.sidepodLeft}>
        <meshPhysicalMaterial
          color={team.primaryColor}
          roughness={0.22}
          metalness={0.48}
          clearcoat={1.0}
          clearcoatRoughness={0.08}
        />
      </mesh>
      <mesh geometry={geo.sidepodRight}>
        <meshPhysicalMaterial
          color={team.primaryColor}
          roughness={0.22}
          metalness={0.48}
          clearcoat={1.0}
          clearcoatRoughness={0.08}
        />
      </mesh>

      {/* Sidepod Carbon Radiator Intake Scoops */}
      {[-0.46, 0.46].map((x, idx) => (
        <mesh key={idx} position={[x, 0.36, 0.52]}>
          <boxGeometry args={[0.36, 0.17, 0.08]} />
          <meshStandardMaterial color="#090c11" roughness={0.85} metalness={0.2} />
        </mesh>
      ))}

      {/* Accent Livery Racing Stripes along Sidepods */}
      {[-0.71, 0.71].map((x, idx) => (
        <mesh key={idx} position={[x, 0.36, -0.15]} rotation={[0, x > 0 ? -0.14 : 0.14, 0]}>
          <boxGeometry args={[0.025, 0.055, 1.32]} />
          <meshPhysicalMaterial
            color={team.accentColor}
            roughness={0.2}
            metalness={0.4}
            clearcoat={0.9}
          />
        </mesh>
      ))}

      {/* Overhead Airbox Intake Cavity & Dorsal Shark Fin */}
      <mesh position={[0, 0.82, -0.32]}>
        <cylinderGeometry args={[0.1, 0.12, 0.1, 14]} />
        <meshStandardMaterial color="#080a0f" roughness={0.9} />
      </mesh>
      <mesh geometry={geo.sharkFin}>
        <meshPhysicalMaterial
          color={team.secondaryColor}
          roughness={0.28}
          metalness={0.4}
          clearcoat={0.8}
        />
      </mesh>
      {/* Accent Dorsal Trim */}
      <mesh position={[0, 0.87, -1.0]}>
        <boxGeometry args={[0.042, 0.032, 1.15]} />
        <meshStandardMaterial color={team.accentColor} roughness={0.25} metalness={0.5} />
      </mesh>

      {/* T-Cam Broadcast Pod on top of Airbox */}
      <group position={[0, 0.99, -0.45]}>
        <mesh>
          <boxGeometry args={[0.05, 0.12, 0.08]} />
          <meshStandardMaterial color="#111827" roughness={0.4} />
        </mesh>
        <mesh position={[0, 0.06, 0]}>
          <boxGeometry args={[0.36, 0.038, 0.055]} />
          <meshStandardMaterial color={team.accentColor} roughness={0.3} metalness={0.4} />
        </mesh>
      </group>

      {/* Cockpit Surround, Carbon FIA Halo & Driver Helmet with Glossy Visor */}
      <mesh geometry={geo.halo}>
        <meshPhysicalMaterial
          map={carbonTex}
          color="#161b24"
          roughness={0.3}
          metalness={0.5}
          clearcoat={0.7}
        />
      </mesh>
      {/* Halo Center Pillar */}
      <mesh position={[0, 0.62, 0.56]} rotation={[0.42, 0, 0]}>
        <cylinderGeometry args={[0.024, 0.028, 0.24, 10]} />
        <meshStandardMaterial color="#151922" roughness={0.35} metalness={0.5} />
      </mesh>
      {/* Driver Helmet */}
      <group position={[0, 0.61, 0.06]}>
        <mesh>
          <sphereGeometry args={[0.145, 22, 18]} />
          <meshPhysicalMaterial
            color={team.accentColor}
            roughness={0.14}
            metalness={0.55}
            clearcoat={1}
          />
        </mesh>
        {/* Metallic Dark Visor */}
        <mesh position={[0, 0.015, 0.085]} rotation={[0.08, 0, 0]}>
          <sphereGeometry args={[0.115, 16, 12, -Math.PI * 0.35, Math.PI * 0.7, Math.PI * 0.32, Math.PI * 0.26]} />
          <meshPhysicalMaterial
            color="#0b1324"
            roughness={0.05}
            metalness={0.95}
            clearcoat={1}
          />
        </mesh>
      </group>

      {/* Active Front Wing (2026 Multi-Element + Endplates) */}
      <group position={[0, 0.14, 2.38]}>
        <mesh geometry={geo.frontWingMain}>
          <meshPhysicalMaterial
            map={carbonTex}
            color="#1c222e"
            roughness={0.35}
            metalness={0.45}
            clearcoat={0.6}
          />
        </mesh>
        <mesh ref={frontUpperFlapRef} geometry={geo.frontWingFlap} position={[0, 0.085, -0.05]} rotation={[0.28, 0, 0]}>
          <meshPhysicalMaterial
            color={aeroPreview === 'X' ? '#38bdf8' : team.primaryColor}
            emissive={aeroPreview === 'X' ? '#0284c7' : '#000000'}
            emissiveIntensity={aeroPreview === 'X' ? 0.35 : 0}
            roughness={0.22}
            metalness={0.5}
            clearcoat={0.95}
          />
        </mesh>
        {/* Sculpted Front Endplates */}
        {[-0.92, 0.92].map((x, idx) => (
          <mesh key={idx} position={[x, 0.14, -0.04]} rotation={[0, 0, x > 0 ? -0.1 : 0.1]}>
            <boxGeometry args={[0.032, 0.28, 0.42]} />
            <meshPhysicalMaterial
              color={team.primaryColor}
              roughness={0.25}
              metalness={0.45}
              clearcoat={0.9}
            />
          </mesh>
        ))}
      </group>

      {/* Active Rear Wing (2026 Swan-Neck Pylons, Beam Wing, Endplates & Z/X Flap) */}
      <group position={[0, 0.62, -2.02]}>
        {/* Dual Swan-Neck Pylons */}
        {[-0.1, 0.1].map((x, idx) => (
          <mesh key={idx} position={[x, -0.1, 0.08]} rotation={[0.22, 0, 0]}>
            <boxGeometry args={[0.025, 0.42, 0.11]} />
            <meshStandardMaterial color="#141821" roughness={0.4} metalness={0.5} />
          </mesh>
        ))}
        {/* Curved Endplates */}
        {[-0.52, 0.52].map((x, idx) => (
          <mesh key={idx} position={[x, 0.04, 0]}>
            <boxGeometry args={[0.036, 0.62, 0.46]} />
            <meshPhysicalMaterial
              color={team.secondaryColor}
              roughness={0.28}
              metalness={0.45}
              clearcoat={0.85}
            />
          </mesh>
        ))}
        {/* Lower Beam Wing */}
        <mesh position={[0, -0.22, 0.04]} rotation={[0.18, 0, 0]}>
          <boxGeometry args={[0.98, 0.03, 0.2]} />
          <meshStandardMaterial color="#151a24" roughness={0.45} metalness={0.4} />
        </mesh>
        {/* Main Plane */}
        <mesh geometry={geo.rearWingMain} position={[0, 0.1, 0.04]}>
          <meshPhysicalMaterial
            map={carbonTex}
            color="#1c222e"
            roughness={0.32}
            metalness={0.45}
            clearcoat={0.7}
          />
        </mesh>
        {/* Active Upper Flap (Z-Mode / X-Mode) */}
        <mesh ref={rearUpperFlapRef} geometry={geo.rearWingFlap} position={[0, 0.24, -0.06]} rotation={[0.44, 0, 0]}>
          <meshPhysicalMaterial
            color={aeroPreview === 'X' ? '#38bdf8' : team.primaryColor}
            emissive={aeroPreview === 'X' ? '#0ea5e9' : '#000000'}
            emissiveIntensity={aeroPreview === 'X' ? 0.55 : 0}
            roughness={0.2}
            metalness={0.5}
            clearcoat={1.0}
          />
        </mesh>
      </group>

      {/* Rear FIA Rain / ERS LED Strobe Light */}
      <mesh position={[0, 0.3, -2.14]}>
        <boxGeometry args={[0.055, 0.13, 0.04]} />
        <meshStandardMaterial
          color={aeroPreview === 'X' ? '#38bdf8' : '#ef4444'}
          emissive={aeroPreview === 'X' ? '#38bdf8' : '#ef4444'}
          emissiveIntensity={1.8}
        />
      </mesh>

      {/* Carbon Double-Wishbone Suspension Arms (Front & Rear) */}
      {[1.52, -1.46].map((z, axIdx) =>
        [-1, 1].map((side) => (
          <group key={`${axIdx}-${side}`}>
            <mesh position={[side * 0.52, 0.36, z]} rotation={[0, side * 0.08, side * 0.06]}>
              <boxGeometry args={[0.66, 0.022, 0.055]} />
              <meshStandardMaterial color="#141820" roughness={0.4} metalness={0.5} />
            </mesh>
            <mesh position={[side * 0.52, 0.24, z]} rotation={[0, -side * 0.1, -side * 0.04]}>
              <boxGeometry args={[0.68, 0.022, 0.055]} />
              <meshStandardMaterial color="#141820" roughness={0.4} metalness={0.5} />
            </mesh>
          </group>
        ))
      )}

      {/* 4 Sculpted Rounded 18" F1 Wheels with Metallic Aero Covers, Brake Calipers & Pirelli Rings */}
      {wheelConfigs.map((w, idx) => (
        <group key={idx} position={w.pos}>
          {/* Sculpted rounded rubber tyre */}
          <mesh geometry={w.isRear ? geo.tyreRear : geo.tyreFront}>
            <meshStandardMaterial color="#16181e" roughness={0.78} metalness={0.08} />
          </mesh>
          {/* Metallic Wheel Cover / Rim */}
          <mesh geometry={geo.rim}>
            <meshStandardMaterial color="#272e3b" roughness={0.28} metalness={0.82} />
          </mesh>
          {/* Center-Lock Hub Nut */}
          <mesh position={[w.isRight ? 0.175 : -0.175, 0, 0]} rotation={[0, 0, Math.PI / 2]}>
            <cylinderGeometry args={[0.055, 0.055, 0.04, 12]} />
            <meshStandardMaterial color={team.accentColor} roughness={0.25} metalness={0.85} />
          </mesh>
          {/* Glowing Brake Caliper visible inboard */}
          <mesh position={[w.isRight ? -0.14 : 0.14, 0, 0.05]}>
            <boxGeometry args={[0.07, 0.16, 0.12]} />
            <meshStandardMaterial color="#dc2626" emissive="#991b1b" emissiveIntensity={0.45} roughness={0.35} metalness={0.6} />
          </mesh>
          {/* Crisp Pirelli-style Compound Sidewall Ring */}
          <mesh
            geometry={geo.sidewallRing}
            position={[w.isRight ? (w.isRear ? 0.197 : 0.158) : w.isRear ? -0.197 : -0.158, 0, 0]}
            rotation={[0, Math.PI / 2, 0]}
          >
            <meshBasicMaterial color={tyreColor} side={THREE.DoubleSide} />
          </mesh>
        </group>
      ))}

      {/* Subtle Aero Flow Telemetry Streamlines */}
      <group ref={aeroStreamRef} position={[0, 0.98, -0.18]}>
        <mesh position={[-0.36, 0, 0]}>
          <boxGeometry args={[0.018, 0.008, 3.9]} />
          <meshBasicMaterial
            color={aeroPreview === 'X' ? '#38bdf8' : '#f59e0b'}
            transparent
            opacity={0.48}
          />
        </mesh>
        <mesh position={[0.36, 0, 0]}>
          <boxGeometry args={[0.018, 0.008, 3.9]} />
          <meshBasicMaterial
            color={aeroPreview === 'X' ? '#38bdf8' : '#f59e0b'}
            transparent
            opacity={0.48}
          />
        </mesh>
      </group>
    </group>
  );
}

export function Garage3D({ team, compound, aeroPreview }: Garage3DProps) {
  return (
    <div className="garage-3d-shell">
      <Canvas
        frameloop="demand"
        dpr={[1, 2]}
        camera={{ position: [3.8, 1.85, 4.1], fov: 35 }}
        gl={{
          antialias: true,
          powerPreference: 'low-power',
          toneMapping: THREE.ACESFilmicToneMapping,
          toneMappingExposure: 1.12,
        }}
      >
        <color attach="background" args={['#0b1018']} />

        {/* Procedural Studio Environment Reflections (100% offline, zero external HDRI) */}
        <Environment resolution={128}>
          <Lightformer
            form="rect"
            intensity={2.8}
            color="#ffffff"
            position={[0, 6, 1]}
            rotation={[Math.PI / 2, 0, 0]}
            scale={[10, 3, 1]}
          />
          <Lightformer
            form="rect"
            intensity={1.9}
            color="#bae6fd"
            position={[-6, 2.5, 4]}
            rotation={[0, Math.PI / 3, 0]}
            scale={[6, 2.5, 1]}
          />
          <Lightformer
            form="rect"
            intensity={1.6}
            color="#fef3c7"
            position={[6, 3, -4]}
            rotation={[0, -Math.PI * 0.65, 0]}
            scale={[6, 2.5, 1]}
          />
        </Environment>

        <ambientLight intensity={0.35} />
        <directionalLight position={[5, 8, 6]} intensity={1.6} color="#ffffff" />
        <directionalLight position={[-6, 4, -5]} intensity={0.85} color="#7dd3fc" />

        {/* Showroom Carbon Turntable */}
        <mesh position={[0, -0.025, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <circleGeometry args={[3.5, 48]} />
          <meshStandardMaterial color="#121824" roughness={0.28} metalness={0.65} />
        </mesh>
        <mesh position={[0, -0.015, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[3.28, 3.4, 56]} />
          <meshBasicMaterial color={aeroPreview === 'X' ? '#38bdf8' : '#f59e0b'} />
        </mesh>

        <ContactShadows
          position={[0, 0.002, 0]}
          opacity={0.72}
          scale={8.5}
          blur={1.8}
          far={2.6}
          frames={1}
        />

        <GarageF1Car team={team} compound={compound} aeroPreview={aeroPreview} />
        <OrbitControls
          enablePan={false}
          minDistance={3.0}
          maxDistance={7.8}
          target={[0, 0.35, 0]}
          maxPolarAngle={Math.PI / 2 - 0.06}
        />
      </Canvas>
      <div className="garage-badge">
        <span>Inspección 3D · PBR Clearcoat · frameloop="demand"</span>
        <strong>
          {aeroPreview === 'X'
            ? 'MODO X (Baja Resistencia — Rectas)'
            : 'MODO Z (Alta Carga — Curvas)'}
        </strong>
      </div>
    </div>
  );
}
