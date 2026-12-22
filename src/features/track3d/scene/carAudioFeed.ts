/**
 * What the engine sound needs from each drawn car, written by RacingCars every frame and
 * read by EngineSound. Kept outside React state (like renderHoldMetres): it changes at
 * display rate and nothing should re-render for it.
 */
export interface CarAudioSample {
  x: number;
  y: number;
  z: number;
  /** Drawn velocity, world units per rendered second. */
  vx: number;
  vz: number;
  /** Rise of the road under the car, per metre forwards and per metre to its +x side. */
  climb: number;
  camber: number;
  speedKmh: number;
  /** Real longitudinal acceleration, m/s². */
  longAccel: number;
  /** False once the car is out of the race (retired and cleared away). */
  active: boolean;
}

export const carAudioFeed = new Map<string, CarAudioSample>();
/** World units per real metre on the current circuit. */
export const carAudioMeta = { worldPerReal: 0.58 };
