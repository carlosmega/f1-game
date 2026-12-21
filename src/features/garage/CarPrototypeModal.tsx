import {
  ContactShadows,
  Environment,
  Lightformer,
  OrbitControls,
} from '@react-three/drei';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Bloom, EffectComposer, Vignette } from '@react-three/postprocessing';
import { Camera, RotateCw, Sparkles, Sun, Wind, X } from 'lucide-react';
import { Suspense, useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { RB22CarModel } from '../../shared/models/RB22CarModel';
import { COMPOUND_SPECS } from '../../domain/physics/physics';
import { findTeam } from '../../domain/roster/roster';
import type { TyreCompound, Roster } from '../../domain/types';

type LightingPreset = 'STUDIO' | 'DAYLIGHT' | 'WET_NIGHT';
type CamPreset = 'HERO' | 'SIDE' | 'REAR' | 'COCKPIT';

const CAM_PRESETS: Record<
  CamPreset,
  { pos: [number, number, number]; target: [number, number, number]; label: string }
> = {
  HERO: { pos: [3.75, 1.32, 4.05], target: [0, 0.36, 0.2], label: '3/4 Frontal' },
  SIDE: { pos: [5.1, 0.88, 0.2], target: [0, 0.38, 0.2], label: 'Perfil Lateral' },
  REAR: { pos: [-2.85, 1.15, -3.55], target: [0, 0.42, -0.2], label: 'Trasera / Difusor' },
  COCKPIT: { pos: [0.0, 1.32, -0.45], target: [0, 0.56, 1.1], label: 'Cabina / Volante' },
};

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
      minDistance={1.6}
      maxDistance={8.5}
      maxPolarAngle={Math.PI / 2 - 0.04}
      onStart={() => {
        framesLeft.current = 0;
      }}
    />
  );
}

interface CarPrototypeModalProps {
  roster: Roster;
  initialTeamId: string;
  onClose: () => void;
}

const COMPOUNDS: TyreCompound[] = ['SOFT', 'MEDIUM', 'HARD', 'INTER', 'WET'];

export function CarPrototypeModal({ roster, initialTeamId, onClose }: CarPrototypeModalProps) {
  const teams = roster.teams;
  const drivers = roster.drivers;
  // Default to Red Bull RB22 when opened via ?prototype=1 so user immediately sees all original artist decals,
  // or keep selected team when opened from in-game
  const [teamId, setTeamId] = useState(() =>
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('prototype') === '1'
      ? 'redbull'
      : initialTeamId
  );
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

  const team = findTeam(roster, teamId);
  const leadDriver = drivers.find((d) => d.teamId === team.id) ?? drivers[0];

  const bgHex =
    lighting === 'DAYLIGHT' ? '#1c2a3a' : lighting === 'WET_NIGHT' ? '#070b12' : '#080b11';

  return (
    <div className="modal-backdrop">
      <div className="prototype-modal">
        <div className="modal-head">
          <div>
            <span className="kicker-tag">
              SHOWROOM FOTORREALISTA · SKETCHFAB GLB 280,939 TRIS (CC BY 4.0) · MESHOPT + WEBP
            </span>
            <h2>Monoplaza F1 2026 Fotorrealista — {team.name}</h2>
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
              toneMappingExposure: lighting === 'DAYLIGHT' ? 1.25 : 1.1,
            }}
          >
            <color attach="background" args={[bgHex]} />
            <fog attach="fog" args={[bgHex, 10, 28]} />

            <Environment resolution={128} frames={1}>
              {lighting === 'DAYLIGHT' ? (
                <>
                  <Lightformer form="circle" intensity={3.8} color="#fff7ed" position={[6, 10, 8]} scale={7} />
                  <Lightformer form="ring" intensity={2.0} color="#bae6fd" position={[0, 8, 0]} rotation={[Math.PI / 2, 0, 0]} scale={16} />
                  <Lightformer form="rect" intensity={1.4} color="#e2e8f0" position={[-8, 3, -4]} rotation={[0, Math.PI / 2, 0]} scale={[14, 4, 1]} />
                </>
              ) : (
                <>
                  <Lightformer form="rect" intensity={3.4} color="#ffffff" position={[0, 5.2, 0]} rotation={[Math.PI / 2, 0, 0]} scale={[2.4, 9.5, 1]} />
                  <Lightformer form="rect" intensity={2.4} color="#e0f2fe" position={[-4.5, 3.2, 1]} rotation={[Math.PI / 2.4, Math.PI / 4, 0]} scale={[1.6, 8, 1]} />
                  <Lightformer form="rect" intensity={2.4} color="#fef3c7" position={[4.5, 3.2, -1]} rotation={[Math.PI / 2.4, -Math.PI / 4, 0]} scale={[1.6, 8, 1]} />
                  <Lightformer form="rect" intensity={1.6} color={team.primaryColor} position={[0, 1.5, -7]} scale={[8, 2.2, 1]} />
                </>
              )}
            </Environment>

            <ambientLight intensity={lighting === 'DAYLIGHT' ? 0.55 : 0.28} />
            <directionalLight
              position={[6, 9, 6]}
              intensity={lighting === 'DAYLIGHT' ? 2.4 : 1.65}
              color="#ffffff"
            />
            <directionalLight
              position={[-6, 4, -5]}
              intensity={lighting === 'WET_NIGHT' ? 1.5 : 1.0}
              color="#7dd3fc"
            />

            <Suspense fallback={null}>
              <RB22CarModel
                team={team}
                driver={leadDriver}
                compound={compound}
                aeroMode={aeroMode}
                wetMode={lighting === 'WET_NIGHT'}
              />
            </Suspense>

            {/* Polished Showroom Floor + Illuminated Turntable Ring */}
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
              <ringGeometry args={[3.25, 3.34, 72]} />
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
              scale={9.2}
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

          <div className="proto-hud-overlay">
            <span className="proto-driver-tag" style={{ borderLeftColor: team.primaryColor }}>
              #{leadDriver.number} {leadDriver.name} · {team.shortName}
            </span>
            <span className="proto-spec-tag">
              Modelo 3D: &ldquo;2026 Redbull RB22&rdquo; por Tyler_Dave (CC BY 4.0) · 280.9K tris · Pirelli{' '}
              {COMPOUND_SPECS[compound].label}
            </span>
          </div>
        </div>

        <div className="prototype-controls">
          <div className="proto-row">
            <div className="proto-group">
              <span className="ctrl-title">Escudería (Prueba RBR para decals originales)</span>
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
              <span className="ctrl-title">Neumático Pirelli</span>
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
