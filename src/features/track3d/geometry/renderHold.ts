/**
 * Metres each car is currently held back along the track by `holdBackOverlaps` (render only),
 * keyed by driver id. Written by RacingCars every frame and read by the camera, so the camera
 * stays on the car exactly where it is drawn.
 */
export const renderHoldMetres = new Map<string, number>();
