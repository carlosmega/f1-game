import { PerformanceMonitor } from '@react-three/drei';
import { Canvas } from '@react-three/fiber';
import { Suspense, useMemo, useState } from 'react';
import * as THREE from 'three';
import { getCircuitById } from '../../domain/circuits/circuits';
import type { AppSettings, Roster, SimSpeed } from '../../domain/types';
import type { SimWorkerClient } from '../../sim/simClient';
import { getQualityProfile, type GraphicsQuality } from './constants';
import { WebGLErrorBoundary, SilentPropBoundary } from './scene/boundaries';
import { buildHighResTrackSamples } from './geometry/trackSamples';
import { CircuitEnvironment } from './scene/CircuitEnvironment';
import { RacingCarsRB22Instanced } from './scene/RacingCars';
import { EngineSound } from './scene/EngineSound';
import { BroadcastCameraAndAtmosphere } from './scene/BroadcastCamera';
import { detectSoftwareWebGLSync } from './webgl';
import { PostEffects } from './scene/PostEffects';
import { PerfHud, usePerfHudEnabled } from './scene/PerfHud';
import { CircuitHorizon3D } from './scene/CircuitHorizon3D';
import { ShaderWarmup } from './scene/ShaderWarmup';
import { CircuitModularArchitectureGLB } from './scene/CircuitArchitecture';
import { CleanStyle } from './scene/CleanStyle';
import { CircuitScenery, hasCircuitScenery } from './scene/CircuitScenery';

interface TrackScene3DProps {
  simClient: SimWorkerClient;
  circuitId: string;
  selectedDriverId: string;
  cameraMode: AppSettings['cameraMode'];
  simSpeed?: SimSpeed;
  batterySaver: boolean;
  graphicsQuality?: GraphicsQuality;
  visualStyle?: AppSettings['visualStyle'];
  showRacingLine?: boolean;
  paused?: boolean;
  /** Procedural engine sound of the nearby cars. */
  soundEnabled?: boolean;
  /** Teams & drivers of the current race (hero car livery, pit garages). */
  roster: Roster;
  onFallback2D: () => void;
}

export function TrackScene3D({
  simClient,
  circuitId,
  selectedDriverId,
  cameraMode,
  simSpeed = 1,
  batterySaver,
  graphicsQuality,
  visualStyle = 'REALISTIC',
  showRacingLine = true,
  paused = false,
  soundEnabled = true,
  roster,
  onFallback2D,
}: TrackScene3DProps) {
  const circuit = useMemo(() => getCircuitById(circuitId), [circuitId]);
  const samples = useMemo(() => buildHighResTrackSamples(circuit), [circuit]);
  const isSoftware = useMemo(() => detectSoftwareWebGLSync(), []);
  const quality: GraphicsQuality = graphicsQuality ?? (batterySaver ? 'SAVER' : 'ULTRA');
  const profile = useMemo(() => getQualityProfile(quality, isSoftware), [quality, isSoftware]);
  const withComposer = profile.postFx !== 'off';
  const perfHud = usePerfHudEnabled();
  const clean = visualStyle === 'CLEAN';

  // Adaptive resolution: PerformanceMonitor samples the real frame rate and we scale the pixel
  // ratio between 75% of native-1x and the profile's cap. Driven through the `dpr` prop (React
  // state) because the Canvas re-applies that prop on every render.
  const maxDpr = useMemo(() => {
    const [lo, hi] = Array.isArray(profile.dpr) ? profile.dpr : [profile.dpr, profile.dpr];
    const device = typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1;
    return Math.min(hi, Math.max(lo, device));
  }, [profile.dpr]);
  const [perf, setPerf] = useState({ quality, factor: 1 });
  const perfFactor = perf.quality === quality ? perf.factor : 1; // a new tier starts at full res
  const minDpr = Math.min(maxDpr, 0.75);
  const dpr = Math.round((minDpr + (maxDpr - minDpr) * perfFactor) * 20) / 20;

  return (
    <div className="viewport-canvas-wrap">
      <WebGLErrorBoundary onFallback={onFallback2D}>
        <Canvas
          // Remount when the composer is toggled: the GL context attributes differ.
          key={withComposer ? 'fx' : 'plain'}
          // 'percentage' = PCFShadowMap (already soft). 'soft' maps to PCFSoftShadowMap, deprecated in r182.
          shadows={profile.shadows ? 'percentage' : false}
          flat={withComposer}
          frameloop={paused ? 'demand' : 'always'}
          dpr={dpr}
          camera={{ position: [0, 32, 48], fov: 45, near: 0.5, far: 6400 }}
          gl={{
            // With post-processing, MSAA happens on the composer's buffers and tone mapping moves
            // to the end of the effect chain, so the renderer itself outputs linear HDR.
            antialias: !withComposer && quality !== 'SAVER',
            stencil: false,
            powerPreference: quality === 'SAVER' ? 'low-power' : 'high-performance',
            toneMapping: withComposer ? THREE.NoToneMapping : THREE.ACESFilmicToneMapping,
            toneMappingExposure: 1.04,
          }}
        >
          <CleanStyle enabled={clean} />
          <Suspense fallback={null}>
            <CircuitEnvironment
              circuit={circuit}
              samples={samples}
              simClient={simClient}
              showRacingLine={showRacingLine}
              withScenery={hasCircuitScenery(circuit.id)}
            />
            <ShaderWarmup />
          </Suspense>
          {hasCircuitScenery(circuit.id) ? (
            <CircuitScenery circuitId={circuit.id} />
          ) : (
            <CircuitHorizon3D circuit={circuit} samples={samples} />
          )}
          <SilentPropBoundary>
            <Suspense fallback={null}>
              <CircuitModularArchitectureGLB
                circuit={circuit}
                samples={samples}
                batterySaver={quality === 'SAVER' || isSoftware}
                teams={roster.teams}
                withScenery={hasCircuitScenery(circuit.id)}
              />
              <ShaderWarmup />
            </Suspense>
          </SilentPropBoundary>
          {/* Mounted before BroadcastCamera so useFrame writes this frame's pose/heading before camera reads it. */}
          <Suspense fallback={null}>
            <RacingCarsRB22Instanced
              simClient={simClient}
              circuit={circuit}
              samples={samples}
              selectedDriverId={selectedDriverId}
              simSpeed={simSpeed}
              shadowsEnabled={profile.shadows}
              farLodDistance={profile.farLodDistance}
              roster={roster}
            />
            <ShaderWarmup />
          </Suspense>
          <BroadcastCameraAndAtmosphere
            simClient={simClient}
            circuit={circuit}
            samples={samples}
            selectedDriverId={selectedDriverId}
            cameraMode={cameraMode}
            simSpeed={simSpeed}
            profile={profile}
            clean={clean}
          />
          <EngineSound
            enabled={soundEnabled}
            simSpeed={simSpeed}
            selectedDriverId={selectedDriverId}
            paused={paused}
          />
          {withComposer && <PostEffects mode={profile.postFx === 'full' ? 'full' : 'lite'} clean={clean} />}
          {!isSoftware && !paused && (
            <PerformanceMonitor
              factor={1}
              step={0.2}
              bounds={(refreshRate) => (refreshRate > 90 ? [50, 85] : [45, 57])}
              key={quality}
              onChange={({ factor }) => setPerf({ quality, factor })}
            />
          )}
          {perfHud && <PerfHud quality={quality} />}
        </Canvas>
      </WebGLErrorBoundary>
    </div>
  );
}
