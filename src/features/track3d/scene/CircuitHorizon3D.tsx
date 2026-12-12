import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { getInterpolatedTrackPose } from '../../../domain/circuits/circuits';
import type { CircuitDefinition } from '../../../domain/types';
import { getCircuitVisualTheme } from '../themes/circuitThemes';
import { getBrakingBoardTexture, getBuildingFacadeTexture } from '../textures/proceduralTextures';
import { buildHorizonRingGeometry, buildSculptedYachtHullGeometry, buildSculptedYachtCabinGeometry } from '../geometry/sceneryGeometry';

/**
 * 3D Circuit-Specific Horizon Landscape, Mediterranean Sea + Sculpted Superyachts (Monaco),
 * Architectural Textured Skylines, Airfield Hangars (Silverstone), and FIA Corner Braking Boards.
 */
export function CircuitHorizon3D({
  circuit,
  trackScale,
}: {
  circuit: CircuitDefinition;
  trackScale: number;
}) {
  const theme = useMemo(() => getCircuitVisualTheme(circuit.id), [circuit.id]);
  const seedOffset = useMemo(() => {
    let h = 0;
    for (let i = 0; i < circuit.id.length; i++) h = (h * 31 + circuit.id.charCodeAt(i)) % 97;
    return h * 0.13;
  }, [circuit.id]);

  const horizonGeo = useMemo(
    () => buildHorizonRingGeometry(theme, seedOffset),
    [theme, seedOffset]
  );
  const yachtHullGeo = useMemo(() => buildSculptedYachtHullGeometry(), []);
  const yachtCabinGeo = useMemo(() => buildSculptedYachtCabinGeometry(), []);

  useEffect(() => {
    return () => {
      horizonGeo.dispose();
      yachtHullGeo.dispose();
      yachtCabinGeo.dispose();
    };
  }, [horizonGeo, yachtHullGeo, yachtCabinGeo]);

  const facadeTex = useMemo(
    () =>
      getBuildingFacadeTexture(
        theme.hasSea ? 'monaco' : theme.hasHangars ? 'hangar' : 'city'
      ),
    [theme.hasSea, theme.hasHangars]
  );

  // Textured architectural towers + stepped penthouse crowns for Monaco, Mexico City & Interlagos
  const skylineRef = useRef<THREE.InstancedMesh | null>(null);
  const skylineCrownRef = useRef<THREE.InstancedMesh | null>(null);
  const skylineCount = theme.hasCitySkyline ? (theme.hasSea ? 80 : 60) : theme.hasHangars ? 16 : 0;

  useEffect(() => {
    if (!skylineRef.current || skylineCount === 0) return;
    const dummy = new THREE.Object3D();
    const colorTmp = new THREE.Color();
    const monacoPalette = ['#efe7db', '#e6d8c5', '#dce3eb', '#e2c9b0', '#f1eee8'];
    const cityPalette = ['#cbd5e1', '#b6c5d6', '#d1dbe6', '#a8b8c9', '#c2cedb'];

    for (let i = 0; i < skylineCount; i++) {
      if (theme.hasHangars) {
        const angle = (i / skylineCount) * Math.PI * 2;
        const dist = 390 + (i % 3) * 55;
        dummy.position.set(Math.cos(angle) * dist, 7.5, Math.sin(angle) * dist);
        dummy.rotation.set(0, angle + 0.4, 0);
        dummy.scale.set(32, 15, 20);
        dummy.updateMatrix();
        skylineRef.current.setMatrixAt(i, dummy.matrix);
        colorTmp.set(i % 2 === 0 ? '#94a3b8' : '#78889b');
        skylineRef.current.setColorAt(i, colorTmp);
        if (skylineCrownRef.current) {
          dummy.position.set(Math.cos(angle) * dist, 15.8, Math.sin(angle) * dist);
          dummy.scale.set(30, 3.2, 18);
          dummy.updateMatrix();
          skylineCrownRef.current.setMatrixAt(i, dummy.matrix);
        }
      } else {
        const angle = theme.hasSea
          ? Math.PI * 1.05 + (i / skylineCount) * Math.PI * 0.9
          : (i / skylineCount) * Math.PI * 2;
        const dist = theme.hasSea ? 320 + (i % 5) * 44 : 460 + (i % 4) * 65;
        const h = theme.hasSea ? 26 + (i % 6) * 12 : 34 + (i % 7) * 16;
        const w = 15 + (i % 4) * 6.5;
        const baseElev = theme.hasSea ? (i % 5) * 9.0 : 0;
        const bx = Math.cos(angle) * dist;
        const bz = Math.sin(angle) * dist;
        dummy.position.set(bx, baseElev + h * 0.5 - 0.5, bz);
        dummy.rotation.set(0, angle, 0);
        dummy.scale.set(w, h, w * 0.82);
        dummy.updateMatrix();
        skylineRef.current.setMatrixAt(i, dummy.matrix);
        const pal = theme.hasSea ? monacoPalette : cityPalette;
        colorTmp.set(pal[i % pal.length]);
        skylineRef.current.setColorAt(i, colorTmp);

        // Stepped architectural penthouse / terracotta crown to break rectangular rooflines!
        if (skylineCrownRef.current) {
          const ch = theme.hasSea ? 4.2 : 6.5 + (i % 3) * 3.5;
          dummy.position.set(bx, baseElev + h + ch * 0.45 - 0.5, bz);
          dummy.rotation.set(0, angle, 0);
          dummy.scale.set(w * 0.68, ch, w * 0.62);
          dummy.updateMatrix();
          skylineCrownRef.current.setMatrixAt(i, dummy.matrix);
        }
      }
    }
    skylineRef.current.instanceMatrix.needsUpdate = true;
    if (skylineRef.current.instanceColor) {
      skylineRef.current.instanceColor.needsUpdate = true;
    }
    if (skylineCrownRef.current) {
      skylineCrownRef.current.instanceMatrix.needsUpdate = true;
    }
  }, [skylineCount, theme]);

  // Detect up to 4 heavy braking zones around the circuit and place 150m / 100m / 50m FIA marker boards
  const brakingBoards = useMemo(() => {
    const spots: Array<{
      x: number;
      y: number;
      z: number;
      heading: number;
      label: '150' | '100' | '50';
    }> = [];
    const candidates: Array<{ prog: number; turn: number }> = [];
    const steps = 120;
    for (let i = 0; i < steps; i++) {
      const p0 = getInterpolatedTrackPose(circuit, i / steps);
      const p1 = getInterpolatedTrackPose(circuit, ((i + 3) % steps) / steps);
      let d = p1.heading - p0.heading;
      while (d > Math.PI) d -= Math.PI * 2;
      while (d < -Math.PI) d += Math.PI * 2;
      if (Math.abs(d) > 0.65) {
        candidates.push({ prog: i / steps, turn: Math.abs(d) });
      }
    }
    const picked: number[] = [];
    candidates.sort((a, b) => b.turn - a.turn);
    for (const c of candidates) {
      if (picked.length >= 4) break;
      const tooClose = picked.some((p) => {
        const diff = Math.abs(p - c.prog);
        return Math.min(diff, 1 - diff) < 0.16;
      });
      if (!tooClose) picked.push(c.prog);
    }

    const offsets: Array<{ delta: number; label: '150' | '100' | '50' }> = [
      { delta: 0.036, label: '150' },
      { delta: 0.024, label: '100' },
      { delta: 0.012, label: '50' },
    ];
    const boardLateral = theme.isStreetCircuit ? 6.8 : 9.1;
    for (const cornerProg of picked) {
      for (const off of offsets) {
        const bp = (((cornerProg - off.delta) % 1) + 1) % 1;
        const pose = getInterpolatedTrackPose(circuit, bp);
        const rx = Math.cos(pose.heading);
        const rz = -Math.sin(pose.heading);
        spots.push({
          x: pose.x * trackScale - rx * boardLateral,
          y: pose.y * trackScale + 1.05,
          z: pose.z * trackScale - rz * boardLateral,
          heading: pose.heading,
          label: off.label,
        });
      }
    }
    return spots;
  }, [circuit, trackScale, theme.isStreetCircuit]);

  // Sculpted Monte Carlo Port Hercule luxury superyachts moored along the Mediterranean harbour
  const yachtHullRef = useRef<THREE.InstancedMesh | null>(null);
  const yachtDeckRef = useRef<THREE.InstancedMesh | null>(null);
  const yachtGlassRef = useRef<THREE.InstancedMesh | null>(null);
  const yachtMastRef = useRef<THREE.InstancedMesh | null>(null);
  const yachtCount = theme.hasSea ? 26 : 0;

  useEffect(() => {
    if (
      !theme.hasSea ||
      !yachtHullRef.current ||
      !yachtDeckRef.current ||
      !yachtGlassRef.current ||
      !yachtMastRef.current
    ) {
      return;
    }
    const dummy = new THREE.Object3D();
    for (let i = 0; i < yachtCount; i++) {
      const row = i % 2;
      const col = Math.floor(i / 2);
      const x = -230 + col * 38 + (row === 1 ? 16 : 0);
      const z = 198 + row * 72 + ((i * 19) % 24);
      const yaw = (row === 0 ? 0.18 : -0.22) + ((i % 5) - 2) * 0.08;
      const len = 21 + (i % 4) * 6.0;
      const beam = 5.4 + (i % 3) * 1.25;

      // Sculpted pointed-bow white yacht hull
      dummy.position.set(x, 0.95, z);
      dummy.rotation.set(0, yaw, 0);
      dummy.scale.set(beam, 2.2, len);
      dummy.updateMatrix();
      yachtHullRef.current.setMatrixAt(i, dummy.matrix);

      // White upper bridge deck superstructure
      dummy.position.set(x, 2.55, z - len * 0.06);
      dummy.rotation.set(0, yaw, 0);
      dummy.scale.set(beam * 0.78, 1.55, len * 0.58);
      dummy.updateMatrix();
      yachtDeckRef.current.setMatrixAt(i, dummy.matrix);

      // Dark tinted wrap-around panoramic bridge glass
      dummy.position.set(x, 3.65, z - len * 0.07);
      dummy.rotation.set(0, yaw, 0);
      dummy.scale.set(beam * 0.62, 1.05, len * 0.42);
      dummy.updateMatrix();
      yachtGlassRef.current.setMatrixAt(i, dummy.matrix);

      // Swept radar mast / satcom arch
      dummy.position.set(x, 5.4, z - len * 0.06);
      dummy.rotation.set(-0.22, yaw, 0);
      dummy.scale.set(0.28, 3.4, 0.28);
      dummy.updateMatrix();
      yachtMastRef.current.setMatrixAt(i, dummy.matrix);
    }
    yachtHullRef.current.instanceMatrix.needsUpdate = true;
    yachtDeckRef.current.instanceMatrix.needsUpdate = true;
    yachtGlassRef.current.instanceMatrix.needsUpdate = true;
    yachtMastRef.current.instanceMatrix.needsUpdate = true;
  }, [theme.hasSea, yachtCount]);

  const boardTex150 = useMemo(() => getBrakingBoardTexture('150'), []);
  const boardTex100 = useMemo(() => getBrakingBoardTexture('100'), []);
  const boardTex50 = useMemo(() => getBrakingBoardTexture('50'), []);

  return (
    <group>
      {/* High-Resolution 360-degree Sculpted Horizon Hills / Mountains */}
      <mesh geometry={horizonGeo}>
        <meshStandardMaterial vertexColors roughness={0.94} metalness={0.02} />
      </mesh>

      {/* Shimmering Mediterranean Sea + Sculpted Port Hercule Superyachts for Monaco GP */}
      {theme.hasSea && (
        <group>
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.18, 490]}>
            <planeGeometry args={[1800, 840]} />
            <meshStandardMaterial
              color="#0b4f7a"
              roughness={0.14}
              metalness={0.42}
              envMapIntensity={1.75}
            />
          </mesh>
          {/* Port Hercule Limestone Quay Promenade */}
          <mesh position={[0, 0.35, 168]} receiveShadow>
            <boxGeometry args={[560, 1.4, 18]} />
            <meshStandardMaterial color="#d2ccc2" roughness={0.82} metalness={0.04} />
          </mesh>
          <instancedMesh
            frustumCulled={false}
            ref={yachtHullRef}
            args={[yachtHullGeo, undefined, yachtCount]}
          >
            <meshStandardMaterial color="#f8fafc" roughness={0.2} metalness={0.18} />
          </instancedMesh>
          <instancedMesh
            frustumCulled={false}
            ref={yachtDeckRef}
            args={[yachtCabinGeo, undefined, yachtCount]}
          >
            <meshStandardMaterial color="#eef2f6" roughness={0.24} metalness={0.16} />
          </instancedMesh>
          <instancedMesh
            frustumCulled={false}
            ref={yachtGlassRef}
            args={[yachtCabinGeo, undefined, yachtCount]}
          >
            <meshStandardMaterial color="#0f172a" roughness={0.08} metalness={0.86} />
          </instancedMesh>
          <instancedMesh
            frustumCulled={false}
            ref={yachtMastRef}
            args={[undefined, undefined, yachtCount]}
          >
            <cylinderGeometry args={[0.35, 0.65, 1, 8]} />
            <meshStandardMaterial color="#e2e8f0" roughness={0.28} metalness={0.62} />
          </instancedMesh>
        </group>
      )}

      {/* Textured Architectural City Skyline / Monte Carlo Riviera Towers / Silverstone Hangars */}
      {skylineCount > 0 && (
        <>
          <instancedMesh
            frustumCulled={false}
            ref={skylineRef}
            args={[undefined, undefined, skylineCount]}
          >
            <boxGeometry args={[1, 1, 1]} />
            <meshStandardMaterial map={facadeTex} roughness={0.56} metalness={0.24} />
          </instancedMesh>
          <instancedMesh
            frustumCulled={false}
            ref={skylineCrownRef}
            args={[undefined, undefined, skylineCount]}
          >
            <cylinderGeometry args={[0.45, 0.72, 1, 6]} />
            <meshStandardMaterial
              color={theme.hasSea ? '#b4654a' : '#3b4a5e'}
              roughness={0.68}
              metalness={0.22}
            />
          </instancedMesh>
        </>
      )}

      {/* FIA Corner Braking Distance Boards (150m / 100m / 50m) */}
      {brakingBoards.map((b, idx) => (
        <group key={idx} position={[b.x, b.y, b.z]} rotation={[0, b.heading + Math.PI, 0]}>
          <mesh position={[0, 0, 0]}>
            <boxGeometry args={[1.65, 1.05, 0.08]} />
            <meshStandardMaterial
              map={b.label === '150' ? boardTex150 : b.label === '100' ? boardTex100 : boardTex50}
              roughness={0.45}
            />
          </mesh>
          <mesh position={[-0.55, -0.75, 0]}>
            <cylinderGeometry args={[0.04, 0.04, 0.9, 6]} />
            <meshStandardMaterial color="#94a3b8" metalness={0.7} roughness={0.3} />
          </mesh>
          <mesh position={[0.55, -0.75, 0]}>
            <cylinderGeometry args={[0.04, 0.04, 0.9, 6]} />
            <meshStandardMaterial color="#94a3b8" metalness={0.7} roughness={0.3} />
          </mesh>
        </group>
      ))}
    </group>
  );
}
