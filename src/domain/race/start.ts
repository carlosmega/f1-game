import type { SeededRNG } from '../rng';

/**
 * Standing start, as in a real Grand Prix:
 * - the five red lights come on one per second (t = 1…5 s after the formation finishes);
 * - after a random hold of 0.2–3 s they all go out together ("lights out and away we go");
 * - each driver reacts after their own reaction time (~0.18–0.35 s) and launches with a grip
 *   factor: most get away cleanly, a few bog down with wheelspin and lose places;
 * - cars accelerate from standstill (≈0–100 km/h in under 3 s) instead of instantly being at
 *   race pace.
 *
 * Fields live on RaceState / CarState as optional values, so saved races from before this
 * feature (no `lightsOutAt`) simply start "already launched".
 */

export const LIGHT_INTERVAL_SEC = 1;
export const LIGHT_COUNT = 5;

export interface StartTiming {
  /** Race clock (elapsedTime, s) at which the lights go out. */
  lightsOutAt: number;
}

export interface LaunchTraits {
  /** Seconds between lights out and the car moving. */
  reactionSec: number;
  /** Launch quality: 1 = perfect, < 0.8 = wheelspin / bogged down. */
  launchGrip: number;
}

export function rollStartTiming(rng: SeededRNG): StartTiming {
  return { lightsOutAt: LIGHT_COUNT * LIGHT_INTERVAL_SEC + rng.range(0.2, 3.0) };
}

export function rollLaunchTraits(rng: SeededRNG, consistency: number, wet: boolean): LaunchTraits {
  const reactionSec = 0.17 + rng.range(0, 0.12) + Math.max(0, 100 - consistency) * 0.002;
  let launchGrip = rng.range(0.86, 1.04);
  if (rng.next() < 0.08) launchGrip = rng.range(0.6, 0.75); // poor getaway
  if (wet) launchGrip *= 0.82;
  return { reactionSec, launchGrip };
}

/** Red lights lit right now (0 before the sequence starts, after lights out, or for old saves). */
export function startLightsLit(elapsedTime: number, lightsOutAt: number | undefined): number {
  if (lightsOutAt === undefined || elapsedTime >= lightsOutAt) return 0;
  return Math.max(0, Math.min(LIGHT_COUNT, Math.floor(elapsedTime / LIGHT_INTERVAL_SEC)));
}

/**
 * Fraction of race pace a car can use `elapsedTime` into the race: 0 until it reacts, then an
 * exponential rise (time constant ~1.5 s / grip) to 1. Returns 1 when there is no start sequence.
 */
export function launchPaceFactor(
  elapsedTime: number,
  lightsOutAt: number | undefined,
  traits: Partial<LaunchTraits>
): number {
  if (lightsOutAt === undefined) return 1;
  const tau = elapsedTime - lightsOutAt - (traits.reactionSec ?? 0.22);
  if (tau <= 0) return 0;
  const grip = traits.launchGrip ?? 1;
  const f = 1 - Math.exp(-tau / (1.5 / grip));
  return f > 0.999 ? 1 : f;
}
