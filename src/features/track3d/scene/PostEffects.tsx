import { Bloom, EffectComposer, N8AO, ToneMapping, Vignette } from '@react-three/postprocessing';
import { useFrame } from '@react-three/fiber';
import { ToneMappingMode } from 'postprocessing';
import { useEffect, useMemo, useRef } from 'react';
import { renderHeadingRad } from '../geometry/renderHold';
import { cameraCuts } from './cameraCuts';
import { carAudioFeed } from './carAudioFeed';
import { GradeEffect } from './GradeEffect';
import { tvLens } from './tvLens';
import { type BlurCar, MotionBlurEffect } from './MotionBlurEffect';

/**
 * Broadcast-style post-processing for the race view.
 *
 * The renderer outputs linear HDR (NoToneMapping); this chain adds, in order:
 * - N8AO ambient occlusion (full mode only): contact darkening where cars meet the
 *   asphalt, under kerbs, walls and grandstands — the biggest "depth" win.
 * - The TV lens: motion blur around the cars it follows, shallow focus and heat haze on long shots.
 * - Bloom on HDR highlights only (sun glints on clearcoat, LEDs, wet track).
 * - A light broadcast grade after the tone mapping (contrast and saturation).
 * - Khronos PBR Neutral tone mapping: keeps team liveries saturated and true to their hex
 *   colours while rolling off highlights (AgX looked washed-out on this art direction).
 * - 4x MSAA on the composer's render target: thin geometry (barriers, kerbs, building
 *   edges on curves) needs real geometric AA — SMAA alone left visible stair-stepping.
 * - Barely any vignette: broadcast lenses are corrected for it, dark corners read as a filter.
 */
export function PostEffects({ mode, clean = false }: { mode: 'full' | 'lite'; clean?: boolean }) {
  const blur = useMemo(() => new MotionBlurEffect(), []);
  useEffect(() => () => blur.dispose(), [blur]);
  const grade = useMemo(() => new GradeEffect(), []);
  useEffect(() => () => grade.dispose(), [grade]);
  const cutSeen = useRef(-1);
  const carsRef = useRef<BlurCar[]>([]);

  // Mounted after the cars and the camera, so both are already in this frame's place.
  useFrame(({ camera }, delta) => {
    const cars = carsRef.current;
    cars.length = 0;
    for (const [id, car] of carAudioFeed) {
      if (!car.active) continue;
      cars.push({
        x: car.x,
        y: car.y,
        z: car.z,
        vx: car.vx,
        vz: car.vz,
        climb: car.climb,
        camber: car.camber,
        heading: renderHeadingRad.get(id) ?? 0,
      });
    }
    blur.track(camera, delta, cutSeen.current !== cameraCuts.current, cars, tvLens);
    cutSeen.current = cameraCuts.current;
  });

  return (
    <EffectComposer multisampling={4} enableNormalPass={false}>
      {mode === 'full' ? (
        <N8AO
          aoRadius={2.4}
          distanceFalloff={1.2}
          intensity={2.2}
          quality="medium"
          halfRes
          depthAwareUpsampling
        />
      ) : (
        <></>
      )}
      <primitive object={blur} dispose={null} />
      {/* The clean style is flat and bright on purpose: no glow, no TV vignette. */}
      <Bloom
        mipmapBlur
        luminanceThreshold={1.0}
        luminanceSmoothing={0.2}
        intensity={clean ? 0 : mode === 'full' ? 0.45 : 0.3}
      />
      <ToneMapping mode={ToneMappingMode.NEUTRAL} />
      {/* A touch more contrast and colour than the neutral curve leaves, so the picture does not
          look washed out in full sun. */}
      {clean ? <></> : <primitive object={grade} dispose={null} />}
      <Vignette eskil={false} offset={0.3} darkness={clean ? 0 : 0.16} />
    </EffectComposer>
  );
}
