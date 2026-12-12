import { Bloom, EffectComposer, N8AO, SMAA, ToneMapping, Vignette } from '@react-three/postprocessing';
import { ToneMappingMode } from 'postprocessing';

/**
 * Broadcast-style post-processing for the race view.
 *
 * The renderer outputs linear HDR (NoToneMapping); this chain adds, in order:
 * - N8AO ambient occlusion (full mode only): contact darkening where cars meet the
 *   asphalt, under kerbs, walls and grandstands — the biggest "depth" win.
 * - Bloom on HDR highlights only (sun glints on clearcoat, LEDs, wet track).
 * - Khronos PBR Neutral tone mapping: keeps team liveries saturated and true to their hex
 *   colours while rolling off highlights (AgX looked washed-out on this art direction).
 * - SMAA anti-aliasing (replaces native MSAA, which the composer can't use cheaply).
 * - A light vignette to frame the shot like a TV camera.
 */
export function PostEffects({ mode }: { mode: 'full' | 'lite' }) {
  return (
    <EffectComposer multisampling={0} enableNormalPass={false}>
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
      <Bloom mipmapBlur luminanceThreshold={1.0} luminanceSmoothing={0.2} intensity={mode === 'full' ? 0.45 : 0.3} />
      <ToneMapping mode={ToneMappingMode.NEUTRAL} />
      <SMAA />
      <Vignette eskil={false} offset={0.32} darkness={0.38} />
    </EffectComposer>
  );
}
