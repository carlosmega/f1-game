import { Canvas } from '@react-three/fiber';
import { Suspense, useMemo } from 'react';
import * as THREE from 'three';
import { getCircuitById } from '../../domain/circuits/circuits';
import type { AppSettings, Roster, SimSpeed } from '../../domain/types';
import type { SimWorkerClient } from '../../sim/simClient';
import { type GraphicsQuality } from './constants';
import { WebGLErrorBoundary, SilentPropBoundary } from './scene/boundaries';
import { buildHighResTrackSamples } from './geometry/trackSamples';
import { CircuitEnvironment } from './scene/CircuitEnvironment';
import { RacingCarsRB22Instanced } from './scene/RacingCars';
import { BroadcastCameraAndAtmosphere } from './scene/BroadcastCamera';
import { detectSoftwareWebGLSync } from './webgl';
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
  const shadowsEnabled = quality !== 'SAVER' && !isSoftware;

  return (
    <div className="viewport-canvas-wrap">
      <WebGLErrorBoundary onFallback={onFallback2D}>
        <Canvas
          shadows={shadowsEnabled}
          frameloop={paused ? 'demand' : 'always'}
          dpr={isSoftware ? 1 : quality === 'SAVER' ? [1, 1.35] : [1, 2]}
          camera={{ position: [0, 32, 48], fov: 45, near: 0.5, far: 2400 }}
          gl={{
            antialias: quality !== 'SAVER',
            powerPreference: quality === 'SAVER' ? 'low-power' : 'high-performance',
            toneMapping: THREE.ACESFilmicToneMapping,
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
            graphicsQuality={quality}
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
              shadowsEnabled={shadowsEnabled}
              roster={roster}
            />
          </Suspense>
        </Canvas>
      </WebGLErrorBoundary>
    </div>
  );
}
