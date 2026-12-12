import { Canvas } from '@react-three/fiber';
import { Suspense, useMemo } from 'react';
import * as THREE from 'three';
import { getCircuitById } from '../../domain/circuits/circuits';
import type { AppSettings, Roster, SimSpeed } from '../../domain/types';
import type { SimWorkerClient } from '../../sim/simClient';
import { getQualityProfile, type GraphicsQuality } from './constants';
import { WebGLErrorBoundary, SilentPropBoundary } from './scene/boundaries';
import { buildHighResTrackSamples } from './geometry/trackSamples';
import { CircuitEnvironment } from './scene/CircuitEnvironment';
import { RacingCarsRB22Instanced } from './scene/RacingCars';
import { BroadcastCameraAndAtmosphere } from './scene/BroadcastCamera';
import { detectSoftwareWebGLSync } from './webgl';
import { PostEffects } from './scene/PostEffects';
import { PerfHud, usePerfHudEnabled } from './scene/PerfHud';
import { CircuitHorizon3D } from './scene/CircuitHorizon3D';
import { CircuitModularArchitectureGLB } from './scene/CircuitArchitecture';

interface TrackScene3DProps {
  simClient: SimWorkerClient;
  circuitId: string;
  selectedDriverId: string;
  cameraMode: AppSettings['cameraMode'];
  simSpeed?: SimSpeed;
  batterySaver: boolean;
  graphicsQuality?: GraphicsQuality;
  paused?: boolean;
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
  paused = false,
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

  return (
    <div className="viewport-canvas-wrap">
      <WebGLErrorBoundary onFallback={onFallback2D}>
        <Canvas
          // Remount when the composer is toggled: the GL context attributes differ.
          key={withComposer ? 'fx' : 'plain'}
          shadows={profile.shadows ? 'soft' : false}
          flat={withComposer}
          frameloop={paused ? 'demand' : 'always'}
          dpr={profile.dpr}
          camera={{ position: [0, 32, 48], fov: 45, near: 0.5, far: 2400 }}
          gl={{
            // With post-processing, SMAA replaces native MSAA and tone mapping moves to the
            // end of the effect chain (AgX), so the renderer itself outputs linear HDR.
            antialias: !withComposer && quality !== 'SAVER',
            stencil: false,
            powerPreference: quality === 'SAVER' ? 'low-power' : 'high-performance',
            toneMapping: withComposer ? THREE.NoToneMapping : THREE.ACESFilmicToneMapping,
            toneMappingExposure: 1.04,
          }}
        >
          <BroadcastCameraAndAtmosphere
            simClient={simClient}
            circuit={circuit}
            samples={samples}
            selectedDriverId={selectedDriverId}
            cameraMode={cameraMode}
            simSpeed={simSpeed}
            profile={profile}
          />
          <Suspense fallback={null}>
            <CircuitEnvironment circuit={circuit} samples={samples} simClient={simClient} />
          </Suspense>
          <CircuitHorizon3D circuit={circuit} samples={samples} />
          <SilentPropBoundary>
            <Suspense fallback={null}>
              <CircuitModularArchitectureGLB
                circuit={circuit}
                samples={samples}
                batterySaver={quality === 'SAVER' || isSoftware}
                teams={roster.teams}
              />
            </Suspense>
          </SilentPropBoundary>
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
          </Suspense>
          {withComposer && <PostEffects mode={profile.postFx === 'full' ? 'full' : 'lite'} />}
          {perfHud && <PerfHud quality={quality} />}
        </Canvas>
      </WebGLErrorBoundary>
    </div>
  );
}
