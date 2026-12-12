import {
  ContactShadows,
  Environment,
  Lightformer,
  OrbitControls,
  useGLTF,
} from '@react-three/drei';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Bloom, EffectComposer, Vignette } from '@react-three/postprocessing';
import { Camera, RotateCw, Sparkles, Sun, Wind, X } from 'lucide-react';
import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { COMPOUND_SPECS } from '../engine/physics';
import { getActiveDrivers, getActiveTeams, getTeamById } from '../engine/teams';
import type { TeamDefinition, TyreCompound } from '../engine/types';
import {
  getPirelliSidewallTexture,
  getProCarbonTextures,
  getTeamPBRTextures,
} from './pbrLiveries';

type LightingPreset = 'STUDIO' | 'DAYLIGHT' | 'WET_NIGHT';
type CamPreset = 'HERO' | 'SIDE' | 'REAR' | 'TOP';

const CAM_PRESETS: Record<CamPreset, { pos: [number, number, number]; target: [number, number, number]; label: string }> = {
  HERO: { pos: [3.65, 1.38, 3.85], target: [0, 0.36, 0.1], label: '3/4 Frontal' },
  SIDE: { pos: [4.85, 0.92, 0.05], target: [0, 0.38, 0.0], label: 'Perfil Lateral' },
  REAR: { pos: [-2.85, 1.18, -3.55], target: [0, 0.42, -0.3], label: 'Trasera / Difusor' },
  TOP: { pos: [0.05, 5.2, 0.4], target: [0, 0.25, 0.0], label: 'Cenital Aero' },
};

interface F1ProGLBCarProps {
  team: TeamDefinition;
  driverNumber: number;
  driverCode: string;
  compound: TyreCompound;
  aeroMode: 'Z' | 'X';
  lighting: LightingPreset;
}

function F1ProGLBCar({
  team,
  driverNumber,
  driverCode,
  compound,
  aeroMode,
  lighting,
}: F1ProGLBCarProps) {
  const { invalidate } = useThree();
  const gltf = useGLTF('/models/f1-2026-pro.glb');
  const clonedScene = useMemo(() => gltf.scene.clone(true), [gltf.scene]);

  const livery = useMemo(
    () => getTeamPBRTextures(team, driverNumber, driverCode),
    [team, driverNumber, driverCode]
  );
  const pirelliTex = useMemo(() => getPirelliSidewallTexture(compound), [compound]);
  const carbon = useMemo(() => getProCarbonTextures(), []);

  const rearFlapRef = useRef<THREE.Object3D | null>(null);
  const frontFlapRef = useRef<THREE.Object3D | null>(null);
  const rearLedMatRef = useRef<THREE.MeshStandardMaterial | null>(null);
  const aeroT = useRef(aeroMode === 'X' ? 1 : 0);

  // Assign authentic PBR materials to each of the 81 named sub-meshes in f1-2026-pro.glb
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
      envMapIntensity: 1.45,
    });

    const sidepodMat = new THREE.MeshPhysicalMaterial({
      map: livery.sidepodMap,
      bumpMap: livery.panelBumpMap,
      bumpScale: 0.009,
      roughnessMap: livery.panelRoughnessMap,
      roughness: 0.72,
      metalness: 0.44,
      clearcoat: 1.0,
      clearcoatRoughness: 0.06,
      envMapIntensity: 1.5,
    });

    const rearWingFlapMat = new THREE.MeshPhysicalMaterial({
      map: livery.rearWingMap,
      roughness: 0.24,
      metalness: 0.35,
      clearcoat: 0.95,
      clearcoatRoughness: 0.08,
      envMapIntensity: 1.35,
    });

    const sharkFinMat = new THREE.MeshPhysicalMaterial({
      map: livery.sharkFinMap,
      roughness: 0.26,
      metalness: 0.35,
      clearcoat: 0.9,
      envMapIntensity: 1.35,
    });

    const paintedWingMat = new THREE.MeshPhysicalMaterial({
      color: team.primaryColor,
      roughness: 0.2,
      metalness: 0.46,
      clearcoat: 1.0,
      clearcoatRoughness: 0.06,
      envMapIntensity: 1.45,
    });

    const secondaryPaintMat = new THREE.MeshPhysicalMaterial({
      color: team.secondaryColor,
      roughness: 0.26,
      metalness: 0.42,
      clearcoat: 0.85,
      envMapIntensity: 1.3,
    });

    const accentMat = new THREE.MeshPhysicalMaterial({
      color: team.accentColor,
      roughness: 0.18,
      metalness: 0.55,
      clearcoat: 1.0,
      envMapIntensity: 1.4,
    });

    const carbonMat = new THREE.MeshPhysicalMaterial({
      map: carbon.map,
      bumpMap: carbon.bump,
      bumpScale: 0.006,
      color: '#202632',
      roughness: 0.36,
      metalness: 0.32,
      clearcoat: 0.55,
      clearcoatRoughness: 0.22,
      envMapIntensity: 1.25,
    });

    const intakeDarkMat = new THREE.MeshStandardMaterial({
      color: '#06080d',
      roughness: 0.92,
      metalness: 0.1,
    });

    const rubberMat = new THREE.MeshStandardMaterial({
      color: '#17191f',
      roughness: lighting === 'WET_NIGHT' ? 0.32 : 0.78,
      metalness: 0.06,
      envMapIntensity: lighting === 'WET_NIGHT' ? 1.4 : 0.65,
    });

    const sidewallMat = new THREE.MeshStandardMaterial({
      map: pirelliTex,
      roughness: lighting === 'WET_NIGHT' ? 0.36 : 0.72,
      metalness: 0.06,
      side: THREE.DoubleSide,
    });

    const rimMat = new THREE.MeshStandardMaterial({
      color: '#242b38',
      roughness: 0.22,
      metalness: 0.88,
      envMapIntensity: 1.5,
    });

    const brakeDiscMat = new THREE.MeshStandardMaterial({
      color: '#71717a',
      roughness: 0.32,
      metalness: 0.92,
    });

    const caliperMat = new THREE.MeshStandardMaterial({
      color: '#dc2626',
      emissive: '#7f1d1d',
      emissiveIntensity: 0.4,
      roughness: 0.28,
      metalness: 0.65,
    });

    const helmetMat = new THREE.MeshPhysicalMaterial({
      color: team.accentColor,
      roughness: 0.1,
      metalness: 0.55,
      clearcoat: 1.0,
      clearcoatRoughness: 0.04,
      envMapIntensity: 1.7,
    });

    const visorMat = new THREE.MeshPhysicalMaterial({
      color: '#061224',
      roughness: 0.05,
      metalness: 0.95,
      clearcoat: 1.0,
      envMapIntensity: 1.8,
    });

    const ledMat = new THREE.MeshStandardMaterial({
      color: '#ff2222',
      emissive: '#ff1a1a',
      emissiveIntensity: 2.4,
      toneMapped: false,
    });
    rearLedMatRef.current = ledMat;

    clonedScene.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const n = obj.name;

      if (n === 'Body_Chassis') obj.material = chassisMat;
      else if (n === 'Body_Sidepod_L' || n === 'Body_Sidepod_R') obj.material = sidepodMat;
      else if (n === 'Body_SharkFin') obj.material = sharkFinMat;
      else if (n === 'RearWing_ActiveFlap') {
        obj.material = rearWingFlapMat;
        rearFlapRef.current = obj;
      } else if (n === 'FrontWing_ActiveFlap') {
        obj.material = paintedWingMat;
        frontFlapRef.current = obj;
      } else if (n === 'FrontWing_Flap1' || n.startsWith('FrontWing_Endplate') || n.startsWith('Mirror_')) {
        obj.material = paintedWingMat;
      } else if (n.startsWith('RearWing_Endplate')) {
        obj.material = secondaryPaintMat;
      } else if (n === 'TCam_Bar' || n.startsWith('Wheel_Nut_')) {
        obj.material = accentMat;
      } else if (n === 'Helmet_Shell') {
        obj.material = helmetMat;
      } else if (n === 'Helmet_Visor') {
        obj.material = visorMat;
      } else if (n.startsWith('Intake_') || n === 'Cockpit_Interior') {
        obj.material = intakeDarkMat;
      } else if (n.startsWith('Wheel_Tyre_')) {
        obj.material = rubberMat;
      } else if (n.startsWith('Wheel_Sidewall_')) {
        obj.material = sidewallMat;
      } else if (n.startsWith('Wheel_Rim_')) {
        obj.material = rimMat;
      } else if (n.startsWith('Wheel_BrakeDisc_')) {
        obj.material = brakeDiscMat;
      } else if (n.startsWith('Wheel_Caliper_')) {
        obj.material = caliperMat;
      } else if (n === 'RearLight_LED') {
        obj.material = ledMat;
      } else {
        obj.material = carbonMat;
      }
    });

    invalidate();
    return () => {
      chassisMat.dispose();
      sidepodMat.dispose();
      rearWingFlapMat.dispose();
      sharkFinMat.dispose();
      paintedWingMat.dispose();
      secondaryPaintMat.dispose();
      accentMat.dispose();
      carbonMat.dispose();
      intakeDarkMat.dispose();
      rubberMat.dispose();
      sidewallMat.dispose();
      rimMat.dispose();
      brakeDiscMat.dispose();
      caliperMat.dispose();
      helmetMat.dispose();
      visorMat.dispose();
      ledMat.dispose();
    };
  }, [clonedScene, livery, pirelliTex, carbon, team, lighting, invalidate]);

  useEffect(() => {
    invalidate();
  }, [aeroMode, invalidate]);

  useFrame(({ clock }, delta) => {
    const target = aeroMode === 'X' ? 1 : 0;
    const diff = Math.abs(target - aeroT.current);
    aeroT.current += (target - aeroT.current) * Math.min(1, delta * 9);

    if (rearFlapRef.current) {
      rearFlapRef.current.rotation.x = THREE.MathUtils.lerp(0.46, 0.04, aeroT.current);
      rearFlapRef.current.position.y = THREE.MathUtils.lerp(0.90, 0.94, aeroT.current);
    }
    if (frontFlapRef.current) {
      frontFlapRef.current.rotation.x = THREE.MathUtils.lerp(0.34, 0.06, aeroT.current);
    }
    if (rearLedMatRef.current) {
      if (aeroMode === 'X') {
        rearLedMatRef.current.color.set('#38bdf8');
        rearLedMatRef.current.emissive.set('#38bdf8');
        rearLedMatRef.current.emissiveIntensity = 2.6;
      } else {
        rearLedMatRef.current.color.set('#ff1e1e');
        rearLedMatRef.current.emissive.set('#ff1e1e');
        const pulse = lighting === 'WET_NIGHT' ? (Math.sin(clock.elapsedTime * 11) > 0 ? 3.2 : 0.4) : 1.9;
        rearLedMatRef.current.emissiveIntensity = pulse;
      }
    }
    if (diff > 0.015) {
      invalidate();
    }
  });

  return <primitive object={clonedScene} />;
}

function CameraAnimator({
  preset,
  autoRotate,
}: {
  preset: CamPreset;
  autoRotate: boolean;
}) {
  const { camera, invalidate } = useThree();
  const controlsRef = useRef<React.ComponentRef<typeof OrbitControls>>(null);
  const goalPos = useRef(new THREE.Vector3(...CAM_PRESETS[preset].pos));
  const goalTarget = useRef(new THREE.Vector3(...CAM_PRESETS[preset].target));
  const framesLeft = useRef(0);

  useEffect(() => {
    goalPos.current.set(...CAM_PRESETS[preset].pos);
    goalTarget.current.set(...CAM_PRESETS[preset].target);
    framesLeft.current = 32;
    invalidate();
  }, [preset, invalidate]);

  useFrame((_, delta) => {
    if (framesLeft.current <= 0 || !controlsRef.current) return;
    framesLeft.current -= 1;
    const step = framesLeft.current === 0 ? 1 : Math.min(1, delta * 9);
    camera.position.lerp(goalPos.current, step);
    controlsRef.current.target.lerp(goalTarget.current, step);
    controlsRef.current.update();
    if (framesLeft.current > 0) {
      invalidate();
    }
  });

  return (
    <OrbitControls
      ref={controlsRef}
      enablePan={false}
      enableDamping={false}
      autoRotate={autoRotate}
      autoRotateSpeed={0.85}
      minDistance={2.5}
      maxDistance={8.5}
      maxPolarAngle={Math.PI / 2 - 0.04}
      onStart={() => {
        framesLeft.current = 0;
      }}
    />
  );
}

interface CarPrototypeModalProps {
  initialTeamId: string;
  onClose: () => void;
}

const COMPOUNDS: TyreCompound[] = ['SOFT', 'MEDIUM', 'HARD', 'INTER', 'WET'];

export function CarPrototypeModal({ initialTeamId, onClose }: CarPrototypeModalProps) {
  const teams = getActiveTeams();
  const drivers = getActiveDrivers();
  const [teamId, setTeamId] = useState(initialTeamId);
  const [compound, setCompound] = useState<TyreCompound>('SOFT');
  const [aeroMode, setAeroMode] = useState<'Z' | 'X'>('Z');
  const [lighting, setLighting] = useState<LightingPreset>('STUDIO');
  const [camPreset, setCamPreset] = useState<CamPreset>('HERO');
  const [autoRotate, setAutoRotate] = useState(false);
  const [bloomEnabled, setBloomEnabled] = useState(() => {
    if (typeof window === 'undefined') return false;
    if (new URLSearchParams(window.location.search).get('noBloom') === '1') return false;
    try {
      const c = document.createElement('canvas');
      const gl = c.getContext('webgl2') || c.getContext('webgl');
      if (!gl) return false;
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      const renderer = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : '';
      return !/swiftshader|llvmpipe|software/i.test(renderer);
    } catch {
      return false;
    }
  });

  const team = getTeamById(teamId);
  const leadDriver = drivers.find((d) => d.teamId === team.id) ?? drivers[0];

  const bgHex =
    lighting === 'DAYLIGHT' ? '#1c2a3a' : lighting === 'WET_NIGHT' ? '#070b12' : '#080b11';

  return (
    <div className="modal-backdrop">
      <div className="prototype-modal">
        <div className="modal-head">
          <div>
            <span className="kicker-tag">
              PROTOTIPO SHOWROOM · GLB 24.3K TRIS · PBR 2K PATROCINADORES · POST-PROCESSING BLOOM
            </span>
            <h2>Prototipo Monoplaza F1 2026 Realista — {team.name}</h2>
          </div>
          <button type="button" className="btn-icon-close" onClick={onClose} aria-label="Cerrar">
            <X size={18} />
          </button>
        </div>

        <div className="prototype-stage">
          <Canvas
            frameloop={autoRotate ? 'always' : 'demand'}
            dpr={[1, 2]}
            camera={{ position: CAM_PRESETS.HERO.pos, fov: 34, near: 0.1, far: 120 }}
            gl={{
              antialias: true,
              toneMapping: THREE.ACESFilmicToneMapping,
              toneMappingExposure: lighting === 'DAYLIGHT' ? 1.25 : 1.08,
            }}
          >
            <color attach="background" args={[bgHex]} />
            <fog attach="fog" args={[bgHex, 10, 28]} />

            {/* Studio / Track Procedural HDR Lightformers (100% offline, fast 128px PMREM) */}
            <Environment resolution={128} frames={1}>
              {lighting === 'DAYLIGHT' ? (
                <>
                  <Lightformer form="circle" intensity={3.8} color="#fff7ed" position={[6, 10, 8]} scale={7} />
                  <Lightformer form="ring" intensity={2.0} color="#bae6fd" position={[0, 8, 0]} rotation={[Math.PI / 2, 0, 0]} scale={16} />
                  <Lightformer form="rect" intensity={1.4} color="#e2e8f0" position={[-8, 3, -4]} rotation={[0, Math.PI / 2, 0]} scale={[14, 4, 1]} />
                </>
              ) : (
                <>
                  {/* Overhead Showroom Softbox Strips */}
                  <Lightformer form="rect" intensity={3.2} color="#ffffff" position={[0, 5.2, 0]} rotation={[Math.PI / 2, 0, 0]} scale={[2.4, 9.5, 1]} />
                  <Lightformer form="rect" intensity={2.2} color="#e0f2fe" position={[-4.5, 3.2, 1]} rotation={[Math.PI / 2.4, Math.PI / 4, 0]} scale={[1.6, 8, 1]} />
                  <Lightformer form="rect" intensity={2.2} color="#fef3c7" position={[4.5, 3.2, -1]} rotation={[Math.PI / 2.4, -Math.PI / 4, 0]} scale={[1.6, 8, 1]} />
                  <Lightformer form="rect" intensity={1.6} color={team.primaryColor} position={[0, 1.5, -7]} scale={[8, 2.2, 1]} />
                </>
              )}
            </Environment>

            <ambientLight intensity={lighting === 'DAYLIGHT' ? 0.55 : 0.25} />
            <directionalLight
              position={[6, 9, 6]}
              intensity={lighting === 'DAYLIGHT' ? 2.4 : 1.5}
              color="#ffffff"
            />
            <directionalLight
              position={[-6, 4, -5]}
              intensity={lighting === 'WET_NIGHT' ? 1.4 : 0.9}
              color="#7dd3fc"
            />

            <Suspense fallback={null}>
              <F1ProGLBCar
                team={team}
                driverNumber={leadDriver.number}
                driverCode={leadDriver.code}
                compound={compound}
                aeroMode={aeroMode}
                lighting={lighting}
              />
            </Suspense>

            {/* Glossy Polished Showroom Floor + Illuminated Turntable Ring (Single-Pass iOS 60fps) */}
            <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.004, 0]}>
              <planeGeometry args={[48, 48]} />
              <meshStandardMaterial
                color={lighting === 'DAYLIGHT' ? '#1c2430' : '#0b0f17'}
                roughness={lighting === 'WET_NIGHT' ? 0.16 : 0.3}
                metalness={0.62}
                envMapIntensity={1.25}
              />
            </mesh>
            <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.001, 0]}>
              <ringGeometry args={[3.15, 3.24, 72]} />
              <meshStandardMaterial
                color={aeroMode === 'X' ? '#38bdf8' : team.primaryColor}
                emissive={aeroMode === 'X' ? '#38bdf8' : team.primaryColor}
                emissiveIntensity={1.6}
                toneMapped={false}
              />
            </mesh>

            <ContactShadows
              position={[0, 0.003, 0]}
              opacity={0.82}
              scale={8.8}
              blur={1.8}
              far={2.4}
              frames={1}
            />

            <CameraAnimator preset={camPreset} autoRotate={autoRotate} />

            {bloomEnabled && (
              <EffectComposer multisampling={0}>
                <Bloom
                  mipmapBlur
                  luminanceThreshold={1.15}
                  intensity={lighting === 'WET_NIGHT' ? 0.68 : 0.42}
                />
                <Vignette eskil={false} offset={0.26} darkness={0.48} />
              </EffectComposer>
            )}
          </Canvas>

          {/* Overlay Tech Spec Badge */}
          <div className="proto-hud-overlay">
            <span className="proto-driver-tag" style={{ borderLeftColor: team.primaryColor }}>
              #{leadDriver.number} {leadDriver.name} · {team.shortName}
            </span>
            <span className="proto-spec-tag">
              GLB Lofted 24,300 tris · PBR Clearcoat · Pirelli {COMPOUND_SPECS[compound].label}
            </span>
          </div>
        </div>

        {/* Interactive Showroom Control Bar */}
        <div className="prototype-controls">
          <div className="proto-row">
            <div className="proto-group">
              <span className="ctrl-title">Escudería & Patrocinadores</span>
              <div className="proto-pills">
                {teams.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    className={`team-chip ${t.id === team.id ? 'active' : ''}`}
                    style={t.id === team.id ? { borderColor: t.primaryColor } : undefined}
                    onClick={() => setTeamId(t.id)}
                  >
                    <i style={{ backgroundColor: t.primaryColor }} />
                    <span>{t.shortName}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="proto-group">
              <span className="ctrl-title">Neumático Pirelli P-Zero</span>
              <div className="proto-pills">
                {COMPOUNDS.map((c) => {
                  const s = COMPOUND_SPECS[c];
                  return (
                    <button
                      key={c}
                      type="button"
                      className={`ctrl-btn ${compound === c ? 'active' : ''}`}
                      style={
                        compound === c
                          ? { backgroundColor: `${s.color}33`, borderColor: s.color, color: '#fff' }
                          : undefined
                      }
                      onClick={() => setCompound(c)}
                    >
                      {s.shortLabel}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="proto-row">
            <div className="proto-group">
              <span className="ctrl-title">
                <Camera size={12} /> Ángulos de Cámara
              </span>
              <div className="proto-pills">
                {(Object.keys(CAM_PRESETS) as CamPreset[]).map((k) => (
                  <button
                    key={k}
                    type="button"
                    className={`ctrl-btn ${camPreset === k ? 'active-cyan' : ''}`}
                    onClick={() => setCamPreset(k)}
                  >
                    {CAM_PRESETS[k].label}
                  </button>
                ))}
                <button
                  type="button"
                  className={`ctrl-btn ${autoRotate ? 'active-cyan' : ''}`}
                  onClick={() => setAutoRotate((v) => !v)}
                >
                  <RotateCw size={12} /> Girar 360°
                </button>
              </div>
            </div>

            <div className="proto-group">
              <span className="ctrl-title">
                <Sun size={12} /> Iluminación & Aero Activa 2026
              </span>
              <div className="proto-pills">
                {(
                  [
                    { id: 'STUDIO', label: 'Garaje Studio' },
                    { id: 'DAYLIGHT', label: 'Día Pista' },
                    { id: 'WET_NIGHT', label: 'Lluvia Noche' },
                  ] as const
                ).map((l) => (
                  <button
                    key={l.id}
                    type="button"
                    className={`ctrl-btn ${lighting === l.id ? 'active-cyan' : ''}`}
                    onClick={() => setLighting(l.id)}
                  >
                    {l.label}
                  </button>
                ))}
                <button
                  type="button"
                  className={`ctrl-btn ${aeroMode === 'Z' ? 'active' : ''}`}
                  onClick={() => setAeroMode('Z')}
                >
                  <Wind size={12} /> Modo Z
                </button>
                <button
                  type="button"
                  className={`ctrl-btn ${aeroMode === 'X' ? 'active-cyan' : ''}`}
                  onClick={() => setAeroMode('X')}
                >
                  <Sparkles size={12} /> Modo X
                </button>
                <button
                  type="button"
                  className={`ctrl-btn ${bloomEnabled ? 'active-cyan' : ''}`}
                  onClick={() => setBloomEnabled((b) => !b)}
                >
                  Bloom {bloomEnabled ? 'ON' : 'OFF'}
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

useGLTF.preload('/models/f1-2026-pro.glb');
