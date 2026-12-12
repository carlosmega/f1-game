import { ContactShadows, Environment, Lightformer, OrbitControls } from '@react-three/drei';
import { Canvas } from '@react-three/fiber';
import { Suspense } from 'react';
import * as THREE from 'three';
import type { TeamDefinition, TyreCompound } from '../../domain/types';
import { RB22CarModel } from '../../shared/models/RB22CarModel';

interface Garage3DProps {
  team: TeamDefinition;
  compound: TyreCompound;
  aeroPreview: 'Z' | 'X';
}

export function Garage3D({ team, compound, aeroPreview }: Garage3DProps) {
  return (
    <div className="garage-3d-shell">
      <Canvas
        frameloop="demand"
        dpr={[1, 2]}
        camera={{ position: [3.8, 1.45, 4.1], fov: 35 }}
        gl={{
          antialias: true,
          powerPreference: 'low-power',
          toneMapping: THREE.ACESFilmicToneMapping,
          toneMappingExposure: 1.12,
        }}
      >
        <color attach="background" args={['#090d14']} />
        <Environment resolution={128} frames={1}>
          <Lightformer form="rect" intensity={3.2} color="#ffffff" position={[0, 5.5, 1]} rotation={[Math.PI / 2, 0, 0]} scale={[9, 3, 1]} />
          <Lightformer form="rect" intensity={2.2} color="#bae6fd" position={[-6, 2.5, 4]} rotation={[0, Math.PI / 3, 0]} scale={[6, 2.5, 1]} />
          <Lightformer form="rect" intensity={2.0} color="#fef3c7" position={[6, 3, -4]} rotation={[0, -Math.PI * 0.65, 0]} scale={[6, 2.5, 1]} />
        </Environment>

        <ambientLight intensity={0.35} />
        <directionalLight position={[5, 8, 6]} intensity={1.65} color="#ffffff" />
        <directionalLight position={[-6, 4, -5]} intensity={0.95} color="#7dd3fc" />

        <mesh position={[0, -0.02, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <circleGeometry args={[3.5, 48]} />
          <meshStandardMaterial color="#111722" roughness={0.28} metalness={0.62} />
        </mesh>
        <mesh position={[0, -0.012, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[3.28, 3.38, 56]} />
          <meshBasicMaterial color={aeroPreview === 'X' ? '#38bdf8' : team.primaryColor} />
        </mesh>

        <ContactShadows position={[0, 0.002, 0]} opacity={0.78} scale={8.8} blur={1.8} far={2.4} frames={1} />

        <Suspense fallback={null}>
          <RB22CarModel team={team} compound={compound} aeroMode={aeroPreview} />
        </Suspense>

        <OrbitControls
          enablePan={false}
          enableDamping={false}
          minDistance={2.8}
          maxDistance={7.8}
          target={[0, 0.36, 0.15]}
          maxPolarAngle={Math.PI / 2 - 0.05}
        />
      </Canvas>
      <div className="garage-badge">
        <span>Modelo F1 2026 Fotorrealista (CC BY 4.0) · frameloop="demand"</span>
        <strong>
          {aeroPreview === 'X'
            ? 'MODO X (Baja Resistencia — Rectas)'
            : 'MODO Z (Alta Carga — Curvas)'}
        </strong>
      </div>
    </div>
  );
}
