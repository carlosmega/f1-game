/**
 * What the lens on air is doing, written by the camera each frame and read by the picture
 * effects. Kept outside React state: it changes at display rate and nothing re-renders for it.
 */
export const tvLens = {
  /** Distance in focus, and how far around it stays sharp (world units). */
  focus: 0,
  depth: 6,
  /** Blur far behind the focus, as a share of the picture's height. 0 = everything is sharp. */
  blur: 0,
  /** Hot air over the asphalt, 0..1. */
  heat: 0,
  /** Height of the road under the followed car. */
  roadY: 0,
};
