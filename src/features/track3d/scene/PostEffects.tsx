import { Bloom, EffectComposer, N8AO, ToneMapping, Vignette } from '@react-three/postprocessing';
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
 * - 4x MSAA on the composer's render target: thin geometry (barriers, kerbs, building
 *   edges on curves) needs real geometric AA — SMAA alone left visible stair-stepping.
 * - A light vignette to frame the shot like a TV camera.
 */
export function PostEffects({ mode, clean = false }: { mode: 'full' | 'lite'; clean?: boolean }) {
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
      {/* The clean style is flat and bright on purpose: no glow, no TV vignette. */}
      <Bloom
        mipmapBlur
        luminanceThreshold={1.0}
        luminanceSmoothing={0.2}
        intensity={clean ? 0 : mode === 'full' ? 0.45 : 0.3}
      />
      <ToneMapping mode={ToneMappingMode.NEUTRAL} />
      <Vignette eskil={false} offset={0.32} darkness={clean ? 0 : 0.38} />
    </EffectComposer>
  );
}
