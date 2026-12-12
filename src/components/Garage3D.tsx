import { ContactShadows, Environment, Lightformer, OrbitControls, useGLTF } from '@react-three/drei';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Suspense, useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { getTheatreController } from '../choreography/theatre';
import { getActiveDrivers } from '../engine/teams';
import type { TeamDefinition, TyreCompound } from '../engine/types';
import {
  getPirelliSidewallTexture,
  getProCarbonTextures,
  getTeamPBRTextures,
} from '../prototype/pbrLiveries';

interface Garage3DProps {
  team: TeamDefinition;
  compound: TyreCompound;
  aeroPreview: 'Z' | 'X';
}

function GarageGLBCar({ team, compound, aeroPreview }: Garage3DProps) {
  const { invalidate } = useThree();
  const gltf = useGLTF('/models/f1-2026-pro.glb');
  const cloned = useMemo(() => gltf.scene.clone(true), [gltf.scene]);

  const drivers = getActiveDrivers();
  const leadDriver = drivers.find((d) => d.teamId === team.id) ?? drivers[0];

  const livery = useMemo(
    () => getTeamPBRTextures(team, leadDriver.number, leadDriver.code),
    [team, leadDriver.number, leadDriver.code]
  );
  const pirelliTex = useMemo(() => getPirelliSidewallTexture(compound), [compound]);
  const carbon = useMemo(() => getProCarbonTextures(), []);

  const rearFlapRef = useRef<THREE.Object3D | null>(null);
  const frontFlapRef = useRef<THREE.Object3D | null>(null);
  const theatre = useMemo(() => getTheatreController(), []);
  const currentFlapRef = useRef(aeroPreview === 'X' ? 1 : 0);

  useEffect(() => {
    const chassisMat = new THREE.MeshPhysicalMaterial({
      map: livery.chassisMap,
      bumpMap: livery.panelBumpMap,
      bumpScale: 0.008,
      roughnessMap: livery.panelRoughnessMap,
      roughness: 0.72,
      metalness: 0.44,
      clearcoat: 1.0,
      clearcoatRoughness: 0.06,
      envMapIntensity: 1.4,
    });
    const sidepodMat = new THREE.MeshPhysicalMaterial({
      map: livery.sidepodMap,
      bumpMap: livery.panelBumpMap,
      bumpScale: 0.008,
      roughnessMap: livery.panelRoughnessMap,
      roughness: 0.72,
      metalness: 0.44,
      clearcoat: 1.0,
      clearcoatRoughness: 0.06,
      envMapIntensity: 1.45,
    });
    const rearWingMat = new THREE.MeshPhysicalMaterial({
      map: livery.rearWingMap,
      roughness: 0.24,
      metalness: 0.35,
      clearcoat: 0.9,
    });
    const sharkFinMat = new THREE.MeshPhysicalMaterial({
      map: livery.sharkFinMap,
      roughness: 0.26,
      metalness: 0.35,
      clearcoat: 0.9,
    });
    const paintMat = new THREE.MeshPhysicalMaterial({
      color: team.primaryColor,
      roughness: 0.22,
      metalness: 0.46,
      clearcoat: 1.0,
      clearcoatRoughness: 0.06,
    });
    const secMat = new THREE.MeshPhysicalMaterial({
      color: team.secondaryColor,
      roughness: 0.28,
      metalness: 0.42,
      clearcoat: 0.85,
    });
    const accentMat = new THREE.MeshPhysicalMaterial({
      color: team.accentColor,
      roughness: 0.18,
      metalness: 0.55,
      clearcoat: 1.0,
    });
    const carbonMat = new THREE.MeshStandardMaterial({
      map: carbon.map,
      color: '#202632',
      roughness: 0.38,
      metalness: 0.35,
    });
    const darkMat = new THREE.MeshStandardMaterial({ color: '#070a10', roughness: 0.9 });
    const rubberMat = new THREE.MeshStandardMaterial({ color: '#17191f', roughness: 0.78 });
    const sidewallMat = new THREE.MeshStandardMaterial({
      map: pirelliTex,
      roughness: 0.72,
      side: THREE.DoubleSide,
    });
    const rimMat = new THREE.MeshStandardMaterial({ color: '#242b38', roughness: 0.24, metalness: 0.86 });
    const discMat = new THREE.MeshStandardMaterial({ color: '#71717a', roughness: 0.34, metalness: 0.9 });
    const calMat = new THREE.MeshStandardMaterial({ color: '#dc2626', roughness: 0.3, metalness: 0.6 });
    const visorMat = new THREE.MeshPhysicalMaterial({
      color: '#071324',
      roughness: 0.05,
      metalness: 0.95,
      clearcoat: 1,
    });
    const ledMat = new THREE.MeshStandardMaterial({
      color: aeroPreview === 'X' ? '#38bdf8' : '#ef4444',
      emissive: aeroPreview === 'X' ? '#38bdf8' : '#ef4444',
      emissiveIntensity: 1.8,
    });

    cloned.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const n = obj.name;
      if (n === 'Body_Chassis') obj.material = chassisMat;
      else if (n === 'Body_Sidepod_L' || n === 'Body_Sidepod_R') obj.material = sidepodMat;
      else if (n === 'Body_SharkFin') obj.material = sharkFinMat;
      else if (n === 'RearWing_ActiveFlap') {
        obj.material = rearWingMat;
        rearFlapRef.current = obj;
      } else if (n === 'FrontWing_ActiveFlap') {
        obj.material = paintMat;
        frontFlapRef.current = obj;
      } else if (n === 'FrontWing_Flap1' || n.startsWith('FrontWing_Endplate') || n.startsWith('Mirror_')) {
        obj.material = paintMat;
      } else if (n.startsWith('RearWing_Endplate')) obj.material = secMat;
      else if (n === 'TCam_Bar' || n.startsWith('Wheel_Nut_') || n === 'Helmet_Shell') obj.material = accentMat;
      else if (n === 'Helmet_Visor') obj.material = visorMat;
      else if (n.startsWith('Intake_') || n === 'Cockpit_Interior') obj.material = darkMat;
      else if (n.startsWith('Wheel_Tyre_')) obj.material = rubberMat;
      else if (n.startsWith('Wheel_Sidewall_')) obj.material = sidewallMat;
      else if (n.startsWith('Wheel_Rim_')) obj.material = rimMat;
      else if (n.startsWith('Wheel_BrakeDisc_')) obj.material = discMat;
      else if (n.startsWith('Wheel_Caliper_')) obj.material = calMat;
      else if (n === 'RearLight_LED') obj.material = ledMat;
      else obj.material = carbonMat;
    });

    invalidate();
    return () => {
      [
        chassisMat,
        sidepodMat,
        rearWingMat,
        sharkFinMat,
        paintMat,
        secMat,
        accentMat,
        carbonMat,
        darkMat,
        rubberMat,
        sidewallMat,
        rimMat,
        discMat,
        calMat,
        visorMat,
        ledMat,
      ].forEach((m) => m.dispose());
    };
  }, [cloned, livery, pirelliTex, carbon, team, aeroPreview, invalidate]);

  useEffect(() => {
    theatre.setGarageAeroTarget(aeroPreview);
    invalidate();
  }, [aeroPreview, theatre, invalidate]);

  useFrame((_, delta) => {
    const target = aeroPreview === 'X' ? 1 : 0;
    const diff = Math.abs(target - currentFlapRef.current);
    currentFlapRef.current += (target - currentFlapRef.current) * Math.min(1, delta * 9);
    if (rearFlapRef.current) {
      rearFlapRef.current.rotation.x = THREE.MathUtils.lerp(0.46, 0.04, currentFlapRef.current);
      rearFlapRef.current.position.y = THREE.MathUtils.lerp(0.89, 0.93, currentFlapRef.current);
    }
    if (frontFlapRef.current) {
      frontFlapRef.current.rotation.x = THREE.MathUtils.lerp(0.34, 0.06, currentFlapRef.current);
    }
    if (diff > 0.015) invalidate();
  });

  return <primitive object={cloned} />;
}

export function Garage3D({ team, compound, aeroPreview }: Garage3DProps) {
  return (
    <div className="garage-3d-shell">
      <Canvas
        frameloop="demand"
        dpr={[1, 2]}
        camera={{ position: [3.7, 1.5, 4.0], fov: 35 }}
        gl={{
          antialias: true,
          powerPreference: 'low-power',
          toneMapping: THREE.ACESFilmicToneMapping,
          toneMappingExposure: 1.12,
        }}
      >
        <color attach="background" args={['#090d14']} />
        <Environment resolution={128} frames={1}>
          <Lightformer form="rect" intensity={3.0} color="#ffffff" position={[0, 5.5, 1]} rotation={[Math.PI / 2, 0, 0]} scale={[9, 3, 1]} />
          <Lightformer form="rect" intensity={2.0} color="#bae6fd" position={[-6, 2.5, 4]} rotation={[0, Math.PI / 3, 0]} scale={[6, 2.5, 1]} />
          <Lightformer form="rect" intensity={1.8} color="#fef3c7" position={[6, 3, -4]} rotation={[0, -Math.PI * 0.65, 0]} scale={[6, 2.5, 1]} />
        </Environment>

        <ambientLight intensity={0.35} />
        <directionalLight position={[5, 8, 6]} intensity={1.6} color="#ffffff" />
        <directionalLight position={[-6, 4, -5]} intensity={0.9} color="#7dd3fc" />

        <mesh position={[0, -0.02, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <circleGeometry args={[3.5, 48]} />
          <meshStandardMaterial color="#111722" roughness={0.28} metalness={0.62} />
        </mesh>
        <mesh position={[0, -0.012, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[3.28, 3.38, 56]} />
          <meshBasicMaterial color={aeroPreview === 'X' ? '#38bdf8' : team.primaryColor} />
        </mesh>

        <ContactShadows position={[0, 0.002, 0]} opacity={0.78} scale={8.5} blur={1.8} far={2.4} frames={1} />

        <Suspense fallback={null}>
          <GarageGLBCar team={team} compound={compound} aeroPreview={aeroPreview} />
        </Suspense>

        <OrbitControls
          enablePan={false}
          enableDamping={false}
          minDistance={2.9}
          maxDistance={7.8}
          target={[0, 0.34, 0]}
          maxPolarAngle={Math.PI / 2 - 0.05}
        />
      </Canvas>
      <div className="garage-badge">
        <span>GLB 25K Tris · Patrocinadores PBR · frameloop="demand"</span>
        <strong>
          {aeroPreview === 'X'
            ? 'MODO X (Baja Resistencia — Rectas)'
            : 'MODO Z (Alta Carga — Curvas)'}
        </strong>
      </div>
    </div>
  );
}
