import { Environment } from '@react-three/drei';
import { useFrame, useThree } from '@react-three/fiber';
import { Suspense, useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { getTheatreController } from '../../../shared/theatre/theatre';
import type { AppSettings, CircuitDefinition, SimSpeed } from '../../../domain/types';
import type { SimWorkerClient } from '../../../sim/simClient';
import { isSoftwareWebGL } from '../webgl';
import type { QualityProfile } from '../constants';
import { SilentPropBoundary } from './boundaries';
import { type HighResTrackSample, sampleHighResPose } from '../geometry/trackSamples';
import { AtmosphericSkyFallback } from './AtmosphericSkyFallback';

/**
 * Broadcast Camera, Photographic 360-degree HDRI Sky & Dynamic Tracking Sun Shadow Camera Rig.
 * Keeps a tight shadow frustum (±44–64 m depending on quality) centered on the focused car.
 */
/** Key-light strength; fill (ambient/hemisphere) was lowered with it so the sun reads as directional. */
const SUN_INTENSITY = 3.0;

export function BroadcastCameraAndAtmosphere({
  simClient,
  circuit,
  samples,
  selectedDriverId,
  cameraMode,
  simSpeed,
  profile,
  clean = false,
}: {
  simClient: SimWorkerClient;
  circuit: CircuitDefinition;
  samples: HighResTrackSample[];
  selectedDriverId: string;
  cameraMode: AppSettings['cameraMode'];
  simSpeed: SimSpeed;
  profile: QualityProfile;
  /** Flat pastel "Limpio" style: gradient sky, bright soft fill, no HDRI. */
  clean?: boolean;
}) {
  const { camera, scene, gl, invalidate } = useThree();
  const dirLightRef = useRef<THREE.DirectionalLight | null>(null);
  const sunTargetRef = useRef<THREE.Object3D | null>(null);
  const scLightRef = useRef<THREE.PointLight | null>(null);

  const selectedRef = useRef(selectedDriverId);
  selectedRef.current = selectedDriverId;
  const modeRef = useRef(cameraMode);
  modeRef.current = cameraMode;
  const speedRef = useRef<SimSpeed>(simSpeed);
  speedRef.current = simSpeed;

  const targetPos = useMemo(() => new THREE.Vector3(), []);
  // Reused every frame: allocating in the loop causes periodic GC frame spikes
  const fogTarget = useMemo(() => new THREE.Color(), []);
  const lookAtPos = useMemo(() => new THREE.Vector3(), []);
  const smoothLookAt = useMemo(() => new THREE.Vector3(0, 0, 0), []);
  // Follow-camera state, kept relative to the followed car (see the smoothing block in useFrame)
  const followOffset = useMemo(() => new THREE.Vector3(), []);
  const followLookOffset = useMemo(() => new THREE.Vector3(), []);
  const followBaseY = useRef(0);
  const followingMode = useRef<string | null>(null);
  const wasInPitRef = useRef(false);
  const theatre = useMemo(() => getTheatreController(), []);

  const isSoftwareGpu = useMemo(() => isSoftwareWebGL(gl), [gl]);
  const shadowsEnabled = profile.shadows && !isSoftwareGpu;
  const shadowMapSize = profile.shadowMapSize;
  const shadowExtent = profile.shadowExtent;
  const useHdriSky = profile.hdriSky && !isSoftwareGpu;

  useEffect(() => {
    if (dirLightRef.current && sunTargetRef.current) {
      dirLightRef.current.target = sunTargetRef.current;
    }
  }, []);

  // Three.js does not rebuild the shadow map or its camera when these change at runtime.
  useEffect(() => {
    const light = dirLightRef.current;
    if (!light) return;
    light.shadow.map?.dispose();
    light.shadow.map = null;
    light.shadow.camera.updateProjectionMatrix();
    invalidate();
  }, [shadowMapSize, shadowExtent, invalidate]);

  useEffect(() => {
    theatre.playGridSweep();
  }, [circuit.id, theatre]);

  useEffect(() => {
    followingMode.current = null; // re-anchor (glide) when the followed car or mode changes
    invalidate();
  }, [cameraMode, selectedDriverId, invalidate]);

  useFrame(({ clock }, delta) => {
    const state = simClient.latestFrame;
    if (!state || samples.length === 0) return;

    const selected =
      state.cars.find((c) => c.driverId === selectedRef.current) ?? state.cars[0];

    const clampedDt = Math.min(0.05, delta);
    const activeSpeed = speedRef.current;
    // Same interpolated progress the car itself is drawn with, so camera and car never drift apart
    const camProg = simClient.renderLapProgress(selected.driverId) ?? selected.lapProgress;

    const pose = sampleHighResPose(samples, camProg);
    const sx = pose.x;
    const sy = pose.y;
    const sz = pose.z;

    if (dirLightRef.current && sunTargetRef.current) {
      sunTargetRef.current.position.set(sx, sy, sz);
      sunTargetRef.current.updateMatrixWorld();
      dirLightRef.current.position.set(sx + 58, sy + 86, sz + 44);
    }

    if (selected.inPitLane && !wasInPitRef.current) {
      theatre.playPitStopSequence();
    }
    wasInPitRef.current = selected.inPitLane;

    const rigVal = theatre.broadcastRig.value;
    const pitVal = theatre.pitCam.value;
    const mode = modeRef.current;
    const zoom = pitVal.zoomFactor;

    if (mode === 'OVERVIEW') {
      targetPos.set(Math.sin(rigVal.sweepAngle) * 70, 265 + rigVal.heightBoost, 220 * zoom);
      lookAtPos.set(0, 0, 0);
    } else if (mode === 'CHASE') {
      const dist = 7.4 * zoom;
      const slopeLift = Math.sin(pose.slopePitch);
      targetPos.set(
        sx - Math.sin(pose.heading) * dist,
        sy + 2.65 * zoom - slopeLift * dist * 0.45 + rigVal.heightBoost * 0.1,
        sz - Math.cos(pose.heading) * dist
      );
      lookAtPos.set(
        sx + Math.sin(pose.heading) * 8.2,
        sy + 0.72 + slopeLift * 8.2,
        sz + Math.cos(pose.heading) * 8.2
      );
    } else if (mode === 'ONBOARD') {
      const slopeLift = Math.sin(pose.slopePitch);
      targetPos.set(
        sx - Math.sin(pose.heading) * 0.34,
        sy + 1.12,
        sz - Math.cos(pose.heading) * 0.34
      );
      lookAtPos.set(
        sx + Math.sin(pose.heading) * 26,
        sy + 0.72 + slopeLift * 26,
        sz + Math.cos(pose.heading) * 26
      );
    } else {
      const angle = clock.elapsedTime * 0.055 + rigVal.sweepAngle * 0.6;
      const dist = 16.2 * zoom;
      targetPos.set(
        sx + Math.sin(angle) * dist,
        sy + 8.8 * zoom + rigVal.heightBoost * 0.5,
        sz + Math.cos(angle) * dist
      );
      lookAtPos.set(
        sx + Math.sin(pose.heading) * 2.5,
        sy + 0.55,
        sz + Math.cos(pose.heading) * 2.5
      );
    }

    // Frame-rate independent damping: the same response at 30, 60 or 120 fps (a linear
    // `dt * rate` factor eases more per second on slow frames and less on fast ones).
    const speedBoost = Math.max(1, Math.min(4.2, activeSpeed * 0.9));
    const baseRate = mode === 'ONBOARD' ? 20 : mode === 'CHASE' ? 9 : 7.5;
    const k = 1 - Math.exp(-Math.min(delta, 0.1) * baseRate * speedBoost);

    if (mode === 'OVERVIEW') {
      followingMode.current = null;
      camera.position.lerp(targetPos, k);
      smoothLookAt.lerp(lookAtPos, k);
    } else {
      // Smoothed in the followed car's frame, not in world space. A world-space follower trails
      // a moving target by a distance that depends on frame time (≈ speed × dt), so uneven frames
      // made the car surge back and forth on screen, worst through corners. Relative to the car,
      // a steady run keeps the framing steady while turns and camera moves are still eased.
      if (followingMode.current !== mode) {
        // Mode or car switch: start from where the camera is and glide to the new framing
        followingMode.current = mode;
        followBaseY.current = sy;
        followOffset.set(camera.position.x - sx, camera.position.y - sy, camera.position.z - sz);
        followLookOffset.set(smoothLookAt.x - sx, smoothLookAt.y - sy, smoothLookAt.z - sz);
      }
      followBaseY.current += (sy - followBaseY.current) * k;
      followOffset.lerp(targetPos.set(targetPos.x - sx, targetPos.y - sy, targetPos.z - sz), k);
      followLookOffset.lerp(lookAtPos.set(lookAtPos.x - sx, lookAtPos.y - sy, lookAtPos.z - sz), k);
      camera.position.set(sx, followBaseY.current, sz).add(followOffset);
      smoothLookAt.set(sx, followBaseY.current, sz).add(followLookOffset);
    }
    camera.lookAt(smoothLookAt);
    camera.rotation.z += pitVal.dutchRoll;

    if (camera instanceof THREE.PerspectiveCamera) {
      const targetFov = mode === 'ONBOARD' ? 58 : mode === 'CHASE' ? 45 : rigVal.fov;
      if (Math.abs(camera.fov - targetFov) > 0.1) {
        camera.fov += (targetFov - camera.fov) * (1 - Math.exp(-Math.min(delta, 0.1) * 4));
        camera.updateProjectionMatrix();
      }
    }

    const wetness = state.trackWetness / 100;
    if (dirLightRef.current) {
      dirLightRef.current.intensity = (clean ? 2.4 : SUN_INTENSITY) - wetness * 1.6;
    }
    if ('backgroundIntensity' in scene) {
      scene.backgroundIntensity = 1.0 - wetness * 0.52;
      scene.environmentIntensity = 1.05 - wetness * 0.35;
    }
    if (scene.fog instanceof THREE.FogExp2) {
      const fogHex = clean
        ? wetness > 0.5 ? '#b3bfcc' : wetness > 0.16 ? '#c9d5e1' : '#dcedf6'
        : wetness > 0.5 ? '#425164' : wetness > 0.16 ? '#677c94' : '#a8c6dc';
      scene.fog.color.lerp(fogTarget.set(fogHex), Math.min(1, clampedDt * 1.2));
      const targetDensity = 0.00048 + wetness * 0.0022;
      scene.fog.density += (targetDensity - scene.fog.density) * Math.min(1, clampedDt * 2);
    }

    if (scLightRef.current) {
      const isSc = state.flag === 'SC' || state.flag === 'VSC';
      scLightRef.current.intensity = isSc
        ? (0.5 + 0.5 * Math.sin(clock.elapsedTime * 9)) * 22
        : 0;
      scLightRef.current.position.set(sx, sy + 9, sz);
    }
  });

  return (
    <>
      {useHdriSky && !clean ? (
        <SilentPropBoundary fallback={<AtmosphericSkyFallback simClient={simClient} />}>
          <Suspense fallback={<AtmosphericSkyFallback simClient={simClient} />}>
            <Environment
              files="/hdri/gp_daylight_1k.hdr"
              background
              environmentIntensity={1.05}
            />
          </Suspense>
        </SilentPropBoundary>
      ) : (
        <AtmosphericSkyFallback simClient={simClient} clean={clean} />
      )}

      <fogExp2 attach="fog" args={['#a8c6dc', 0.00048]} />
      <object3D ref={sunTargetRef} />

      <ambientLight intensity={clean ? 0.45 : 0.2} color="#dbeafe" />
      <directionalLight
        ref={dirLightRef}
        position={[58, 86, 44]}
        intensity={SUN_INTENSITY}
        color="#fff6e5"
        castShadow={shadowsEnabled}
        shadow-mapSize={[shadowMapSize, shadowMapSize]}
        shadow-camera-left={-shadowExtent}
        shadow-camera-right={shadowExtent}
        shadow-camera-top={shadowExtent}
        shadow-camera-bottom={-shadowExtent}
        shadow-camera-near={10}
        shadow-camera-far={240}
        shadow-bias={-0.0004}
        shadow-normalBias={0.04}
      />
      <hemisphereLight
        key={clean ? 'clean' : 'real'}
        args={clean ? ['#f1f8ff', '#9ccf96', 1.0] : ['#bae6fd', '#2b472f', 0.46]}
      />
      <pointLight ref={scLightRef} color="#f59e0b" intensity={0} distance={75} />
    </>
  );
}
