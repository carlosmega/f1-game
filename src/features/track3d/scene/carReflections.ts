import * as THREE from 'three';

/**
 * Sky reflections for car bodywork, brighter than the general sky fill. `envMapIntensity` only
 * acts on a material's own `envMap`, never on `scene.environment`, so cars point at the same
 * map explicitly and choose their own strength.
 */
const PAINT_GLOSS = 1.25;

export function applyCarReflections(
  materials: Iterable<THREE.Material>,
  environment: THREE.Texture | null,
  wetness: number
): void {
  const intensity = PAINT_GLOSS * (1 - 0.35 * wetness);
  for (const m of materials) {
    if (!(m instanceof THREE.MeshStandardMaterial)) continue;
    if (m.envMap !== environment) m.envMap = environment;
    m.envMapIntensity = intensity;
  }
}
