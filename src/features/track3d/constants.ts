import type { AppSettings } from '../../domain/types';

/**
 * Scale the spline world up 5.2x (~1.4–1.8 km 3D world loop) so:
 * 1) Visual F1 speed at 1x/2x/4x/16x feels thrillingly fast and authentic,
 * 2) Tight hairpins (Mexico Foro Sol, Monaco Loews, Spa La Source) have wide natural radii with ZERO ribbon folding,
 * 3) CAR_SCALE = 0.76 matches real FIA TV broadcast car-to-track proportions (~6.6 car widths permanent, ~5.5 Monaco).
 */
export const TRACK_SCALE = 5.2;

export const CAR_SCALE = 0.76;

export const HIGH_RES_TRACK_SAMPLES = 960;

export type GraphicsQuality = NonNullable<AppSettings['graphicsQuality']>;
