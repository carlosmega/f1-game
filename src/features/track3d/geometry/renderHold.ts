/**
 * Metres each car is currently held back along the track by `holdBackOverlaps` (render only),
 * keyed by driver id. Written by RacingCars every frame and read by the camera, so the camera
 * stays on the car exactly where it is drawn.
 */
export const renderHoldMetres = new Map<string, number>();

/**
 * Actual rendered lateral lane (metres from centreline) written by RacingCars every frame
 * and read by BroadcastCamera so ONBOARD/CHASE cameras follow the car during overtakes
 * instead of clipping straight through the rival ahead.
 */
export const renderLaneMetres = new Map<string, number>();

/**
 * Actual rendered world heading (radians) written by RacingCars every frame
 * and read by BroadcastCamera so ONBOARD T-Cam tracks the car's true cornering angle.
 */
export const renderHeadingRad = new Map<string, number>();
