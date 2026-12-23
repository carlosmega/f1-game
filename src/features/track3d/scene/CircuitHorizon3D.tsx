import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import type { CircuitDefinition } from '../../../domain/types';
import { type HighResTrackSample } from '../geometry/trackSamples';
import { getCircuitVisualTheme } from '../themes/circuitThemes';
import { getBrakingBoardTexture, getBuildingFacadeTexture } from '../textures/proceduralTextures';
import { buildHorizonRingGeometry, buildSculptedYachtHullGeometry, buildSculptedYachtCabinGeometry } from '../geometry/sceneryGeometry';

/**
 * 3D Circuit-Specific Horizon Landscape, Mediterranean Sea + Sculpted Superyachts (Monaco),
 * Architectural Textured Skylines, Airfield Hangars (Silverstone), and FIA Corner Braking Boards.
 */
export function CircuitHorizon3D({
  circuit,
  samples,
  forestRadius = 0,
}: {
  circuit: CircuitDefinition;
  samples: HighResTrackSample[];
  /** Distance the planted forest reaches from the origin: the hills start behind it. */
  forestRadius?: number;
}) {
  const theme = useMemo(() => getCircuitVisualTheme(circuit.id), [circuit.id]);
  const seedOffset = useMemo(() => {
    let h = 0;
    for (let i = 0; i < circuit.id.length; i++) h = (h * 31 + circuit.id.charCodeAt(i)) % 97;
    return h * 0.13;
  }, [circuit.id]);

  const trackMaxR = useMemo(
    () => samples.reduce((m, s) => Math.max(m, Math.hypot(s.x, s.z)), 450),
    [samples]
  );
  const horizonInnerR = Math.max(600, trackMaxR + 180, forestRadius);

  const horizonGeo = useMemo(
    () => buildHorizonRingGeometry(theme, seedOffset, horizonInnerR),
    [theme, seedOffset, horizonInnerR]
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
    const cityPalette = ['#efe9de', '#b9c6d2', '#e3d2bc', '#9fb1c0', '#dedcd4', '#cdb79f', '#a9b4bb'];
    const hangarBaseDist = Math.max(540, trackMaxR + 110);
    const cityBaseDist = Math.max(640, trackMaxR + 140);

    for (let i = 0; i < skylineCount; i++) {
      if (theme.hasHangars) {
        const angle = (i / skylineCount) * Math.PI * 2;
        const dist = hangarBaseDist + (i % 3) * 72;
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
        const dist = theme.hasSea ? 560 + (i % 5) * 62 : cityBaseDist + (i % 4) * 85;
        // City blocks: mostly mid-rise with a tall one here and there, in no visible pattern.
        const rise = ((i * 0.618034) % 1) ** 2.2;
        const h = theme.hasSea ? 32 + (i % 6) * 15 : 26 + rise * 78;
        const w = theme.hasSea ? 18 + (i % 4) * 7.5 : 20 + ((i * 0.7548777) % 1) * 20;
        const baseElev = theme.hasSea ? (i % 5) * 12.0 : 0;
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
          dummy.position.set(bx, baseElev + h + ch * (theme.hasSea ? 0.45 : 0.28) - 0.5, bz);
          dummy.rotation.set(0, angle, 0);
          dummy.scale.set(w * 0.68, theme.hasSea ? ch : ch * 0.6, w * 0.62);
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
  }, [skylineCount, theme, trackMaxR]);

  // Detect up to 4 heavy braking zones around the circuit and place 150m / 100m / 50m FIA marker boards
  const brakingBoards = useMemo(() => {
    const spots: Array<{
      x: number;
      y: number;
      z: number;
      heading: number;
      label: '150' | '100' | '50';
    }> = [];
    const n = samples.length;
    if (n < 20) return spots;

    const isClearOfTrack = (wx: number, wz: number, minDist: number): boolean => {
      const minSq = minDist * minDist;
      for (let i = 0; i < n; i += 2) {
        const s = samples[i];
        const dx = wx - s.x;
        const dz = wz - s.z;
        if (dx * dx + dz * dz < minSq) return false;
      }
      return true;
    };

    const candidates: Array<{ idx: number; turn: number }> = [];
    for (let i = 0; i < n; i += 4) {
      const c = Math.abs(samples[i].signedCurvature);
      if (c > 0.0098) {
        candidates.push({ idx: i, turn: c });
      }
    }
    const picked: number[] = [];
    candidates.sort((a, b) => b.turn - a.turn);
    for (const c of candidates) {
      if (picked.length >= 4) break;
      const tooClose = picked.some((p) => {
        const diff = Math.abs(p - c.idx) / n;
        return Math.min(diff, 1 - diff) < 0.16;
      });
      if (!tooClose) picked.push(c.idx);
    }

    const offsets: Array<{ delta: number; label: '150' | '100' | '50' }> = [
      { delta: 0.036, label: '150' },
      { delta: 0.024, label: '100' },
      { delta: 0.012, label: '50' },
    ];
    const minClear = theme.isStreetCircuit ? 5.6 : 9.0;
    for (const cornerIdx of picked) {
      const cornerSample = samples[cornerIdx];
      // Outside of the corner: turning toward +rx (c > 0) puts LEFT (-1) on the outside
      const side: -1 | 1 = cornerSample.signedCurvature >= 0 ? -1 : 1;
      for (const off of offsets) {
        const bIdx = (cornerIdx - Math.round(off.delta * n) + n * 4) % n;
        const s = samples[bIdx];
        const lateral = ((side > 0 ? s.wallOffR : s.wallOffL) + 0.45) * side;
        const wx = s.x + s.rx * lateral;
        const wz = s.z + s.rz * lateral;
        if (!isClearOfTrack(wx, wz, minClear)) continue;
        spots.push({
          x: wx,
          y: s.y + 1.05 - lateral * Math.sin(s.bankAngle),
          z: wz,
          heading: s.heading,
          label: off.label,
        });
      }
    }
    return spots;
  }, [samples, theme.isStreetCircuit]);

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
      const x = -340 + col * 54 + (row === 1 ? 24 : 0);
      const z = 490 + row * 92 + ((i * 19) % 24);
      const yaw = (row === 0 ? 0.18 : -0.22) + ((i % 5) - 2) * 0.08;
      const len = 26 + (i % 4) * 6.5;
      const beam = 6.0 + (i % 3) * 1.35;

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
        <meshLambertMaterial vertexColors userData={{ clean: '#a6cf9c' }} />
      </mesh>

      {/* Shimmering Mediterranean Sea + Sculpted Port Hercule Superyachts for Monaco GP */}
      {theme.hasSea && (
        <group>
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.18, 1000]}>
            <planeGeometry args={[2800, 1120]} />
            <meshStandardMaterial
              color="#0b4f7a"
              roughness={0.14}
              metalness={0.42}
              envMapIntensity={1.75}
            />
          </mesh>
          {/* Port Hercule Limestone Quay Promenade */}
          <mesh position={[0, 0.35, 450]} receiveShadow>
            <boxGeometry args={[860, 1.4, 20]} />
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
            <meshLambertMaterial map={facadeTex} />
          </instancedMesh>
          <instancedMesh
            frustumCulled={false}
            ref={skylineCrownRef}
            args={[undefined, undefined, skylineCount]}
          >
            <cylinderGeometry args={[0.45, 0.72, 1, 6]} />
            <meshLambertMaterial color={theme.hasSea ? '#b4654a' : theme.hasHangars ? '#5b6675' : '#aeb4b8'} />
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
