/** How closed the sky is for a given track wetness: blue when dry, a solid grey lid in the rain. */
export function overcastAmount(wetness01: number): number {
  const t = Math.max(0, Math.min(1, (wetness01 - 0.06) / 0.4));
  return t * t * (3 - 2 * t);
}
