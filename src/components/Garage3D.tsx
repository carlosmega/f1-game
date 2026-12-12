import { OrbitControls } from '@react-three/drei';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { getTheatreController } from '../choreography/theatre';
import { COMPOUND_SPECS } from '../engine/physics';
import type { TeamDefinition, TyreCompound } from '../engine/types';

interface Garage3DProps {
  team: TeamDefinition;
  compound: TyreCompound;
  aeroPreview: 'Z' | 'X';
}

/**
 * Detailed procedural F1 2026 car in the Garage Inspector.
 * Uses frameloop="demand" on Canvas + invalidation during Theatre.js Z/X wing choreography
 * to preserve battery on iOS Safari while remaining silky smooth during interaction.
 */
function GarageF1Car({ team, compound, aeroPreview }: Garage3DProps) {
  const { invalidate } = useThree();
  const carGroupRef = useRef<THREE.Group | null>(null);
  const rearUpperFlapRef = useRef<THREE.Mesh | null>(null);
  const frontUpperFlapRef = useRef<THREE.Mesh | null>(null);
  const aeroStreamRef = useRef<THREE.Group | null>(null);

  const theatre = useMemo(() => getTheatreController(), []);
  const targetFlapRef = useRef(aeroPreview === 'X' ? 1 : 0);
  const currentFlapRef = useRef(aeroPreview === 'X' ? 1 : 0);

  useEffect(() => {
    targetFlapRef.current = aeroPreview === 'X' ? 1 : 0;
    theatre.setGarageAeroTarget(aeroPreview);
    // Request animation frames while Theatre.js transitions the active-aero wings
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
  }, [team.id, compound, invalidate]);

  useFrame((_, delta) => {
    // Combine Theatre.js value with smooth fallback interpolation
    const theatreVal = theatre.garageWings.value.flapOpen;
    const target = targetFlapRef.current;
    currentFlapRef.current += (target - currentFlapRef.current) * Math.min(1, delta * 7);
    const open = Math.abs(theatreVal - target) < 0.45 ? theatreVal : currentFlapRef.current;

    if (rearUpperFlapRef.current) {
      // Z-Mode: 0.48 rad high downforce; X-Mode: 0.04 rad flat low drag
      rearUpperFlapRef.current.rotation.x = THREE.MathUtils.lerp(0.5, 0.04, open);
      rearUpperFlapRef.current.position.y = THREE.MathUtils.lerp(0.86, 0.92, open);
    }
    if (frontUpperFlapRef.current) {
      frontUpperFlapRef.current.rotation.x = THREE.MathUtils.lerp(0.32, 0.03, open);
    }
    if (carGroupRef.current) {
      carGroupRef.current.position.y = -theatre.garageWings.value.rideHeightDrop;
    }
    if (aeroStreamRef.current) {
      aeroStreamRef.current.scale.z = THREE.MathUtils.lerp(0.85, 1.35, open);
    }

    if (Math.abs(currentFlapRef.current - target) > 0.005) {
      invalidate();
    }
  });

  const tyreColor = COMPOUND_SPECS[compound].color;
  const wheelPositions: Array<[number, number, number]> = [
    [-0.86, 0.34, 1.48],
    [0.86, 0.34, 1.48],
    [-0.9, 0.36, -1.42],
    [0.9, 0.36, -1.42],
  ];

  return (
    <group ref={carGroupRef}>
      {/* Carbon Floor & Diffuser */}
      <mesh position={[0, 0.14, 0]}>
        <boxGeometry args={[1.48, 0.07, 4.15]} />
        <meshStandardMaterial color="#181c24" roughness={0.55} metalness={0.4} />
      </mesh>

      {/* Main Monocoque & Nosecone (2026 narrower agile chassis) */}
      <mesh position={[0, 0.38, 0.25]}>
        <boxGeometry args={[0.66, 0.4, 3.2]} />
        <meshStandardMaterial color={team.primaryColor} roughness={0.28} metalness={0.55} />
      </mesh>
      <mesh position={[0, 0.28, 2.05]} rotation={[0.08, 0, 0]}>
        <boxGeometry args={[0.36, 0.2, 1.15]} />
        <meshStandardMaterial color={team.primaryColor} roughness={0.28} metalness={0.55} />
      </mesh>

      {/* Sidepods */}
      <mesh position={[-0.58, 0.36, -0.25]}>
        <boxGeometry args={[0.48, 0.36, 1.85]} />
        <meshStandardMaterial color={team.primaryColor} roughness={0.3} metalness={0.5} />
      </mesh>
      <mesh position={[0.58, 0.36, -0.25]}>
        <boxGeometry args={[0.48, 0.36, 1.85]} />
        <meshStandardMaterial color={team.primaryColor} roughness={0.3} metalness={0.5} />
      </mesh>

      {/* Engine Cover Fin & Airbox */}
      <mesh position={[0, 0.68, -0.68]}>
        <boxGeometry args={[0.32, 0.34, 1.65]} />
        <meshStandardMaterial color={team.secondaryColor} roughness={0.35} metalness={0.45} />
      </mesh>
      <mesh position={[0, 0.86, -0.55]}>
        <boxGeometry args={[0.06, 0.26, 1.25]} />
        <meshStandardMaterial color={team.accentColor} roughness={0.3} metalness={0.5} />
      </mesh>

      {/* Halo & Driver Helmet */}
      <mesh position={[0, 0.64, 0.22]} rotation={[0.2, 0, 0]}>
        <torusGeometry args={[0.28, 0.035, 10, 20, Math.PI]} />
        <meshStandardMaterial color="#0f172a" roughness={0.3} metalness={0.7} />
      </mesh>
      <mesh position={[0, 0.62, 0.04]}>
        <sphereGeometry args={[0.16, 16, 16]} />
        <meshStandardMaterial color={team.accentColor} roughness={0.2} metalness={0.5} />
      </mesh>

      {/* Active Front Wing (2026 moveable flap) */}
      <group position={[0, 0.16, 2.55]}>
        <mesh>
          <boxGeometry args={[1.76, 0.05, 0.34]} />
          <meshStandardMaterial color="#111827" roughness={0.4} metalness={0.5} />
        </mesh>
        <mesh ref={frontUpperFlapRef} position={[0, 0.09, -0.06]} rotation={[0.32, 0, 0]}>
          <boxGeometry args={[1.68, 0.04, 0.22]} />
          <meshStandardMaterial color={team.accentColor} roughness={0.3} metalness={0.5} />
        </mesh>
      </group>

      {/* Active Rear Wing (Z-Mode / X-Mode animated via Theatre.js) */}
      <group position={[0, 0.56, -2.02]}>
        <mesh position={[-0.48, 0.18, 0]}>
          <boxGeometry args={[0.05, 0.64, 0.44]} />
          <meshStandardMaterial color={team.secondaryColor} roughness={0.4} metalness={0.5} />
        </mesh>
        <mesh position={[0.48, 0.18, 0]}>
          <boxGeometry args={[0.05, 0.64, 0.44]} />
          <meshStandardMaterial color={team.secondaryColor} roughness={0.4} metalness={0.5} />
        </mesh>
        {/* Main plane */}
        <mesh position={[0, 0.14, 0.04]}>
          <boxGeometry args={[0.96, 0.05, 0.28]} />
          <meshStandardMaterial color="#111827" roughness={0.35} metalness={0.5} />
        </mesh>
        {/* Active upper flap */}
        <mesh ref={rearUpperFlapRef} position={[0, 0.86 - 0.56, -0.05]} rotation={[0.5, 0, 0]}>
          <boxGeometry args={[0.94, 0.045, 0.24]} />
          <meshStandardMaterial
            color={aeroPreview === 'X' ? '#38bdf8' : team.primaryColor}
            emissive={aeroPreview === 'X' ? '#0ea5e9' : '#000000'}
            emissiveIntensity={aeroPreview === 'X' ? 0.5 : 0}
            roughness={0.25}
          />
        </mesh>
      </group>

      {/* 4 Wheels with Pirelli-style Compound Sidewall Rings */}
      {wheelPositions.map(([wx, wy, wz], idx) => (
        <group key={idx} position={[wx, wy, wz]}>
          <mesh rotation={[0, 0, Math.PI / 2]}>
            <cylinderGeometry args={[idx >= 2 ? 0.36 : 0.34, idx >= 2 ? 0.36 : 0.34, 0.34, 24]} />
            <meshStandardMaterial color="#14161a" roughness={0.85} />
          </mesh>
          {/* Outer sidewall compound stripe */}
          <mesh position={[wx > 0 ? 0.175 : -0.175, 0, 0]} rotation={[0, Math.PI / 2, 0]}>
            <ringGeometry args={[0.21, 0.27, 24]} />
            <meshBasicMaterial color={tyreColor} side={THREE.DoubleSide} />
          </mesh>
        </group>
      ))}

      {/* Subtle Aero Flow Ribbons illustrating Z vs X mode */}
      <group ref={aeroStreamRef} position={[0, 0.96, -0.2]}>
        <mesh position={[-0.38, 0, 0]}>
          <boxGeometry args={[0.025, 0.012, 3.8]} />
          <meshBasicMaterial
            color={aeroPreview === 'X' ? '#38bdf8' : '#f59e0b'}
            transparent
            opacity={0.45}
          />
        </mesh>
        <mesh position={[0.38, 0, 0]}>
          <boxGeometry args={[0.025, 0.012, 3.8]} />
          <meshBasicMaterial
            color={aeroPreview === 'X' ? '#38bdf8' : '#f59e0b'}
            transparent
            opacity={0.45}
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
        camera={{ position: [4.2, 2.2, 4.4], fov: 36 }}
        gl={{ antialias: true, powerPreference: 'low-power' }}
      >
        <color attach="background" args={['#0d121b']} />
        <ambientLight intensity={0.65} />
        <directionalLight position={[5, 8, 6]} intensity={1.8} color="#ffffff" />
        <directionalLight position={[-6, 4, -5]} intensity={0.75} color="#38bdf8" />
        <pointLight position={[0, 4, 0]} intensity={1.4} color="#f8fafc" />

        {/* Garage turntable platform */}
        <mesh position={[0, -0.02, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <circleGeometry args={[3.4, 40]} />
          <meshStandardMaterial color="#151c28" roughness={0.35} metalness={0.6} />
        </mesh>
        <mesh position={[0, -0.01, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[3.22, 3.36, 48]} />
          <meshBasicMaterial color={aeroPreview === 'X' ? '#38bdf8' : '#f59e0b'} />
        </mesh>

        <GarageF1Car team={team} compound={compound} aeroPreview={aeroPreview} />
        <OrbitControls
          enablePan={false}
          minDistance={3.2}
          maxDistance={8.5}
          maxPolarAngle={Math.PI / 2 - 0.06}
        />
      </Canvas>
      <div className="garage-badge">
        <span>Inspección 3D · frameloop="demand"</span>
        <strong>
          {aeroPreview === 'X'
            ? 'MODO X (Baja Resistencia — Rectas)'
            : 'MODO Z (Alta Carga — Curvas)'}
        </strong>
      </div>
    </div>
  );
}
