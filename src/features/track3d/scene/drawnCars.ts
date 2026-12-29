import * as THREE from 'three';

/** Where each car's body is drawn this frame, for cameras bolted to it. Written by RacingCars. */
export interface DrawnCar {
  position: THREE.Vector3;
  quaternion: THREE.Quaternion;
}

export const drawnCars = new Map<string, DrawnCar>();
