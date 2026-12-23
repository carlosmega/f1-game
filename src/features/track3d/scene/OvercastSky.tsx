import { useFrame } from '@react-three/fiber';
import { useMemo, useRef } from 'react';
import * as THREE from 'three';
import type { SimWorkerClient } from '../../../sim/simClient';
import { overcastAmount } from './overcast';

/**
 * Low grey cloud drawn over whichever sky the scene uses, fading in as the track gets wet. Its
 * horizon matches the rain mist, so the far end of the straight dissolves instead of ending.
 */
export function OvercastSky({ simClient, night = false }: { simClient: SimWorkerClient; night?: boolean }) {
  const meshRef = useRef<THREE.Mesh | null>(null);
  const matRef = useRef<THREE.ShaderMaterial | null>(null);
  const amountRef = useRef(-1);
  const uniforms = useMemo(() => ({ uAmount: { value: 0 }, uTime: { value: 0 }, uLight: { value: 1 } }), []);

  useFrame(({ camera }, delta) => {
    const mesh = meshRef.current;
    const mat = matRef.current;
    if (!mesh || !mat) return;
    const goal = overcastAmount((simClient.latestFrame?.trackWetness ?? 0) / 100);
    const now = amountRef.current;
    amountRef.current = now < 0 ? goal : now + (goal - now) * Math.min(1, delta * 1.2);
    // The material holds its own copy of the uniforms, so write to that one.
    mat.uniforms.uAmount.value = amountRef.current;
    mat.uniforms.uTime.value += delta;
    // After dark the cloud is only what the city lights reach.
    mat.uniforms.uLight.value = night ? 0.09 : 1;
    mesh.visible = amountRef.current > 0.01;
    mesh.position.copy(camera.position);
  });

  return (
    <mesh ref={meshRef} visible={false} scale={2300} renderOrder={-1} frustumCulled={false}>
      <sphereGeometry args={[1, 28, 14]} />
      <shaderMaterial
        ref={matRef}
        side={THREE.BackSide}
        transparent
        depthWrite={false}
        uniforms={uniforms}
        vertexShader={`
          varying vec3 vDir;
          void main() {
            vDir = position;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `}
        fragmentShader={`
          uniform float uAmount;
          uniform float uTime;
          uniform float uLight;
          varying vec3 vDir;
          float hash(vec2 p) {
            vec3 q = fract(vec3(p.xyx) * 0.1031);
            q += dot(q, q.yzx + 33.33);
            return fract((q.x + q.y) * q.z);
          }
          float vnoise(vec2 p) {
            vec2 i = floor(p), f = fract(p);
            f = f * f * (3.0 - 2.0 * f);
            return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
                       mix(hash(i + vec2(0.0, 1.0)), hash(i + 1.0), f.x), f.y);
          }
          void main() {
            vec3 dir = normalize(vDir);
            float h = max(dir.y, 0.0);
            vec2 p = dir.xz / (h + 0.22) * 1.1 + uTime * 0.004;
            float n = vnoise(p) * 0.55 + vnoise(p * 2.1 + 7.0) * 0.28 + vnoise(p * 4.3 + 19.0) * 0.17;
            // sRGB greys turned linear: #939ea6 at the horizon (the mist), darker folds above.
            vec3 mist = vec3(0.292, 0.342, 0.381);
            vec3 lid = mix(vec3(0.115, 0.135, 0.158), vec3(0.36, 0.40, 0.44), n);
            gl_FragColor = vec4(mix(mist, lid, smoothstep(0.02, 0.32, h)) * uLight, uAmount);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }
        `}
      />
    </mesh>
  );
}
