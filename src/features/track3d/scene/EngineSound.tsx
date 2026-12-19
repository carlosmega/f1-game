import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import type { SimSpeed } from '../../../domain/types';
import { type AudibleCar, EngineAudio } from '../../audio/engineAudio';
import { carAudioFeed, carAudioMeta } from './carAudioFeed';

/** Engine parameters are pushed to the audio graph at this rate; Web Audio eases between. */
const CONTROL_HZ = 20;

/**
 * Race engine sound: the nearest cars to the camera (and always the followed car) each get
 * a procedural F1 engine voice, panned by side and pitched by Doppler. Silent until the
 * first click/tap/key (browser autoplay rules), when paused, and at 4x/16x time-lapse.
 */
export function EngineSound({
  enabled,
  simSpeed,
  selectedDriverId,
  paused,
}: {
  enabled: boolean;
  simSpeed: SimSpeed;
  selectedDriverId: string;
  paused: boolean;
}) {
  const audio = useMemo(() => new EngineAudio(), []);
  const lastControl = useRef(0);
  const prevCam = useRef<THREE.Vector3 | null>(null);
  const right = useMemo(() => new THREE.Vector3(), []);
  const cars = useRef<AudibleCar[]>([]);
  const audibleNow = enabled && !paused && simSpeed > 0 && simSpeed <= 2;

  const enabledRef = useRef(enabled);
  useEffect(() => {
    enabledRef.current = enabled;
  }, [enabled]);

  useEffect(() => {
    const unlock = () => {
      if (enabledRef.current) audio.unlock();
    };
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);
    window.addEventListener('touchstart', unlock);
    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
      window.removeEventListener('touchstart', unlock);
    };
  }, [audio]);

  // Pausing stops the render loop, so the mute must not wait for a frame.
  useEffect(() => {
    audio.setEnabled(audibleNow);
  }, [audio, audibleNow]);

  useEffect(() => {
    const onVisibility = () => audio.setEnabled(audibleNow && document.visibilityState === 'visible');
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [audio, audibleNow]);

  useEffect(() => () => audio.dispose(), [audio]);

  useFrame(({ camera, clock }) => {
    if (!audio.active) return;
    const t = clock.elapsedTime;
    const dt = t - lastControl.current;
    if (dt < 1 / CONTROL_HZ) return;
    lastControl.current = t;

    const cam = camera.position;
    let vx = 0;
    let vz = 0;
    if (prevCam.current && dt < 0.5) {
      vx = (cam.x - prevCam.current.x) / dt;
      vz = (cam.z - prevCam.current.z) / dt;
    }
    if (!prevCam.current) prevCam.current = new THREE.Vector3();
    prevCam.current.copy(cam);
    right.setFromMatrixColumn(camera.matrixWorld, 0);
    right.y = 0;
    if (right.lengthSq() < 1e-6) right.set(1, 0, 0);
    right.normalize();

    const list = cars.current;
    list.length = 0;
    for (const [id, c] of carAudioFeed) {
      if (!c.active) continue;
      list.push({
        id,
        x: c.x,
        y: c.y,
        z: c.z,
        vx: c.vx,
        vz: c.vz,
        speedMs: c.speedKmh / 3.6,
        longAccel: c.longAccel,
        focus: id === selectedDriverId,
      });
    }
    audio.update(
      list,
      { x: cam.x, y: cam.y, z: cam.z, vx, vz, rightX: right.x, rightZ: right.z },
      carAudioMeta.worldPerReal,
      simSpeed,
      audibleNow
    );
  });

  return null;
}
