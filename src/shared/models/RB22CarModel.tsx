import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useLoader, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { COMPOUND_SPECS } from '../../domain/physics/physics';
import type { TeamDefinition, TyreCompound } from '../../domain/types';

/**
 * Shared loader hook for the real 280K-triangle Sketchfab F1 2026 model (`f1-2026-rb22.glb`).
 * Credit: "2026 Redbull RB22" by Tyler_Dave (Sketchfab), licensed under CC BY 4.0.
 * Uses Three.js built-in MeshoptDecoder (EXT_meshopt_compression + EXT_texture_webp).
 */
export function useRB22GLTF() {
  return useLoader(GLTFLoader, '/models/f1-2026-rb22.glb', (loader) => {
    loader.setMeshoptDecoder(MeshoptDecoder);
  });
}

/**
 * Shared loader hook for the 28.7K-triangle Meshopt-simplified track LOD of the real RB22 model
 * (`f1-2026-rb22-lod.glb`), used via GPU InstancedMesh for all 20 cars on track at 60 FPS.
 * Derived from "2026 Redbull RB22" by Tyler_Dave (Sketchfab), licensed under CC BY 4.0.
 */
export function useRB22LodGLTF() {
  return useLoader(GLTFLoader, '/models/f1-2026-rb22-lod.glb', (loader) => {
    loader.setMeshoptDecoder(MeshoptDecoder);
  });
}

export interface RB22CarInstanceProps {
  team: TeamDefinition;
  compound: TyreCompound;
  aeroMode?: 'Z' | 'X';
  wetMode?: boolean;
  scale?: number;
  showDriver?: boolean;
  castShadow?: boolean;
}

/**
 * Renders the real artist-sculpted F1 2026 GLB (`f1-2026-rb22.glb`) with:
 * - Authentic Red Bull RB22 livery when team is `redbull`
 * - Dynamic metallic clearcoat team repaint + accent trim for all other 9 F1 2026 teams
 * - Dynamic FIA Rear Rain / 350kW Override LED glow
 * - Optional driver helmet & mirrored visor inside the cockpit for on-track realism
 */
export function RB22CarModel({
  team,
  compound,
  aeroMode = 'Z',
  wetMode = false,
  scale = 1,
  showDriver = false,
  castShadow = false,
}: RB22CarInstanceProps) {
  const { invalidate } = useThree();
  const gltf = useRB22GLTF();
  const cloned = useMemo(() => gltf.scene.clone(true), [gltf.scene]);
  const rearLedMatRef = useRef<THREE.MeshStandardMaterial | null>(null);

  useEffect(() => {
    const isRedBull = team.id === 'redbull';
    const disposedMats: THREE.Material[] = [];

    const teamPaintMat = new THREE.MeshPhysicalMaterial({
      color: team.primaryColor,
      roughness: 0.2,
      metalness: 0.42,
      clearcoat: 1.0,
      clearcoatRoughness: 0.06,
      envMapIntensity: 1.45,
    });
    disposedMats.push(teamPaintMat);

    const teamAccentMat = new THREE.MeshPhysicalMaterial({
      color: team.accentColor,
      roughness: 0.18,
      metalness: 0.5,
      clearcoat: 1.0,
      envMapIntensity: 1.4,
    });
    disposedMats.push(teamAccentMat);

    const ledMat = new THREE.MeshStandardMaterial({
      color: aeroMode === 'X' ? '#38bdf8' : '#ff1e1e',
      emissive: aeroMode === 'X' ? '#38bdf8' : '#ff1e1e',
      emissiveIntensity: aeroMode === 'X' ? 2.6 : 1.9,
      toneMapped: false,
    });
    rearLedMatRef.current = ledMat;
    disposedMats.push(ledMat);

    cloned.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      if (!obj.userData.origMaterial) {
        const firstMat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
        obj.userData.origMaterial = firstMat;
        obj.userData.origMatName = firstMat?.name ?? '';
      }
      const origMat = obj.userData.origMaterial as THREE.Material | undefined;
      const matName = (obj.userData.origMatName as string) ?? '';

      obj.visible = true;
      obj.castShadow = castShadow;
      obj.receiveShadow = castShadow;

      if (matName === 'redbull_paint.007') {
        if (isRedBull && origMat) {
          const mat = (origMat as THREE.MeshStandardMaterial).clone();
          mat.envMapIntensity = 1.45;
          obj.material = mat;
          disposedMats.push(mat);
        } else {
          // Preserve real artist normal/roughness detail while repainting in team color
          const src = origMat as THREE.MeshStandardMaterial | undefined;
          const repainted = teamPaintMat.clone();
          if (src?.normalMap) repainted.normalMap = src.normalMap;
          if (src?.aoMap) repainted.aoMap = src.aoMap;
          obj.material = repainted;
          disposedMats.push(repainted);
        }
      } else if (matName === 'redbull_color.005') {
        if (isRedBull && origMat) {
          const mat = (origMat as THREE.MeshStandardMaterial).clone();
          mat.envMapIntensity = 1.4;
          obj.material = mat;
          disposedMats.push(mat);
        } else {
          obj.material = teamAccentMat;
        }
      } else if (matName === 'redbull_decals.005' || matName === 'redbull_number_3.005') {
        // Hide Red Bull specific sponsor decals on other 9 teams so liveries look clean & authentic
        obj.visible = isRedBull;
        if (isRedBull && origMat) {
          obj.material = origMat;
        }
      } else if (matName === 'rear_light_2.007') {
        obj.material = ledMat;
      } else if (matName === 'sidewall.007' && origMat) {
        const mat = (origMat as THREE.MeshStandardMaterial).clone();
        mat.roughness = wetMode ? 0.34 : 0.78;
        mat.envMapIntensity = wetMode ? 1.35 : 0.65;
        obj.material = mat;
        disposedMats.push(mat);
      } else if (origMat && 'envMapIntensity' in origMat) {
        const mat = (origMat as THREE.MeshStandardMaterial).clone();
        mat.envMapIntensity = 1.3;
        obj.material = mat;
        disposedMats.push(mat);
      }
    });

    invalidate();
    return () => {
      disposedMats.forEach((m) => m.dispose());
    };
  }, [cloned, team, compound, aeroMode, wetMode, castShadow, invalidate]);

  useFrame(({ clock }) => {
    if (!rearLedMatRef.current) return;
    if (aeroMode === 'X') {
      rearLedMatRef.current.color.set('#38bdf8');
      rearLedMatRef.current.emissive.set('#38bdf8');
      rearLedMatRef.current.emissiveIntensity = 2.6;
    } else if (wetMode) {
      const pulse = Math.sin(clock.elapsedTime * 10) > 0 ? 3.2 : 0.4;
      rearLedMatRef.current.color.set('#ff1e1e');
      rearLedMatRef.current.emissive.set('#ff1e1e');
      rearLedMatRef.current.emissiveIntensity = pulse;
    }
  });

  // Authentic Pirelli P-Zero sidewalls are built directly into the 280K-tri RB22 GLB;
  // avoid floating manual rings so tires sit flush with zero visual clipping.
  void COMPOUND_SPECS[compound];

  return (
    <group scale={[scale, scale, scale]} position={[0, 0.032 * scale, 0]}>
      <primitive object={cloned} />
      {showDriver && (
        <group position={[0, 0.68, 0.08]}>
          {/* Glossy F1 Driver Helmet */}
          <mesh scale={[0.92, 0.96, 1.1]} castShadow={castShadow}>
            <sphereGeometry args={[0.155, 20, 16]} />
            <meshPhysicalMaterial
              color={team.accentColor}
              roughness={0.14}
              metalness={0.35}
              clearcoat={1}
              clearcoatRoughness={0.05}
              envMapIntensity={1.6}
            />
          </mesh>
          {/* Mirrored Dark Iridescent Visor */}
          <mesh position={[0, 0.015, 0.075]} scale={[0.94, 0.42, 0.85]}>
            <sphereGeometry args={[0.145, 16, 12, 0, Math.PI * 2, Math.PI * 0.25, Math.PI * 0.45]} />
            <meshPhysicalMaterial
              color="#0b1220"
              roughness={0.06}
              metalness={0.92}
              clearcoat={1}
              envMapIntensity={2.0}
            />
          </mesh>
          {/* Fireproof Racing Suit Shoulders & HANS Collar */}
          <mesh position={[0, -0.17, 0.03]} scale={[1.3, 0.7, 0.85]}>
            <sphereGeometry args={[0.16, 12, 10]} />
            <meshStandardMaterial color={team.secondaryColor} roughness={0.85} />
          </mesh>
        </group>
      )}
    </group>
  );
}
