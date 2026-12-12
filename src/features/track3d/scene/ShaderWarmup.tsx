import { useThree } from '@react-three/fiber';
import { useEffect } from 'react';
import type * as THREE from 'three';

/**
 * Compiles every material in the scene up front, hidden objects included.
 *
 * Three.js builds shader programs lazily, the first frame a material is drawn, and that frame
 * stalls while the GPU driver compiles: a visible hitch the first time the far-LOD cars, the
 * pit beacon or a new stretch of scenery appears. Place one inside each Suspense boundary that
 * streams in content, so its materials compile (in parallel where the browser supports
 * KHR_parallel_shader_compile) as soon as it loads rather than mid-race.
 */
export function ShaderWarmup() {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const camera = useThree((s) => s.camera);

  useEffect(() => {
    // compile() only visits visible objects; reveal hidden ones for the synchronous part of the
    // call (it collects the materials before compileAsync returns its promise), then restore.
    const revealed: THREE.Object3D[] = [];
    scene.traverse((o) => {
      if (!o.visible) {
        o.visible = true;
        revealed.push(o);
      }
    });
    let promise: Promise<unknown> | null = null;
    try {
      promise = gl.compileAsync(scene, camera);
    } finally {
      for (const o of revealed) o.visible = false;
    }
    promise?.catch(() => {});
  }, [gl, scene, camera]);

  return null;
}
