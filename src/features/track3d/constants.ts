import { WORLD_TRACK_SCALE } from '../../domain/circuits/circuits';
import type { AppSettings } from '../../domain/types';

/**
 * Scale the spline world up 5.2x (~1.4–1.8 km 3D world loop) so:
 * 1) Visual F1 speed at 1x/2x/4x/16x feels thrillingly fast and authentic,
 * 2) Tight hairpins (Mexico Foro Sol, Monaco Loews, Spa La Source) have wide natural radii with ZERO ribbon folding,
 * 3) CAR_SCALE = 0.76 matches real FIA TV broadcast car-to-track proportions (~6.6 car widths permanent, ~5.5 Monaco).
 */
export const TRACK_SCALE = WORLD_TRACK_SCALE;

export const CAR_SCALE = 0.76;

export const HIGH_RES_TRACK_SAMPLES = 960;

export type GraphicsQuality = NonNullable<AppSettings['graphicsQuality']>;

/** Everything the 3D scene scales with the graphics setting, in one place. */
export interface QualityProfile {
  /** Device-pixel-ratio range for the canvas. */
  dpr: number | [number, number];
  /** Sun shadow maps (PCF soft). */
  shadows: boolean;
  shadowMapSize: number;
  /** Half-size in metres of the sun shadow frustum that follows the focused car. */
  shadowExtent: number;
  /** Photographic HDRI sky + image-based lighting (otherwise a procedural sky). */
  hdriSky: boolean;
  /**
   * Post-processing chain:
   * - full: ambient occlusion + bloom + SMAA + vignette + AgX tone mapping
   * - lite: bloom + SMAA + vignette + AgX tone mapping (no AO)
   * - off:  no composer; native MSAA + ACES tone mapping (cheapest)
   */
  postFx: 'full' | 'lite' | 'off';
  /** Rival cars farther than this (metres from camera) use the light far LOD. */
  farLodDistance: number;
  /** Trees planted, relative to the circuit's full forest. */
  treeDensity: number;
  /** Puffs of water and dust alive at once behind the cars. */
  sprayPuffs: number;
}

const PROFILES: Record<GraphicsQuality, QualityProfile> = {
  ULTRA: {
    dpr: [1, 2],
    shadows: true,
    shadowMapSize: 2048,
    shadowExtent: 44,
    hdriSky: true,
    postFx: 'full',
    farLodDistance: 70,
    treeDensity: 1,
    sprayPuffs: 420,
  },
  STANDARD: {
    dpr: [1, 2],
    shadows: true,
    shadowMapSize: 1536,
    shadowExtent: 40,
    hdriSky: false,
    postFx: 'off',
    farLodDistance: 40,
    treeDensity: 0.7,
    sprayPuffs: 240,
  },
  SAVER: {
    dpr: [1, 1.5],
    shadows: false,
    shadowMapSize: 512,
    shadowExtent: 44,
    hdriSky: false,
    postFx: 'off',
    farLodDistance: 24,
    treeDensity: 0.35,
    sprayPuffs: 110,
  },
};

/** Software renderers (no GPU) always get the cheapest path at 1x DPR. */
export function getQualityProfile(quality: GraphicsQuality, isSoftwareGpu: boolean): QualityProfile {
  if (isSoftwareGpu) return { ...PROFILES.SAVER, dpr: 1 };
  return PROFILES[quality];
}
