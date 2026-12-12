import { Environment, Lightformer } from '@react-three/drei';
import { useFrame } from '@react-three/fiber';
import { useMemo, useRef } from 'react';
import * as THREE from 'three';
import type { SimWorkerClient } from '../../../sim/simClient';

/** Lightweight procedural sky fallback (used in Eco mode or before HDRI finishes loading) */
export function AtmosphericSkyFallback({ simClient }: { simClient: SimWorkerClient }) {
  const matRef = useRef<THREE.ShaderMaterial | null>(null);
  const uniforms = useMemo(
    () => ({
      uTopColor: { value: new THREE.Color('#194980') },
      uHorizonColor: { value: new THREE.Color('#a3c8e2') },
      uGroundColor: { value: new THREE.Color('#273b2c') },
    }),
    []
  );
  const targetTop = useMemo(() => new THREE.Color(), []);
  const targetHorizon = useMemo(() => new THREE.Color(), []);

  useFrame((_, delta) => {
    if (!matRef.current) return;
    const w = simClient.latestFrame ? simClient.latestFrame.trackWetness / 100 : 0;
    targetTop.set(w > 0.5 ? '#1c2635' : w > 0.16 ? '#2d4057' : '#194980');
    targetHorizon.set(w > 0.5 ? '#425164' : w > 0.16 ? '#677c94' : '#a3c8e2');
    const step = Math.min(1, delta * 1.2);
    matRef.current.uniforms.uTopColor.value.lerp(targetTop, step);
    matRef.current.uniforms.uHorizonColor.value.lerp(targetHorizon, step);
  });

  return (
    <>
      <mesh scale={[1350, 1350, 1350]}>
        <sphereGeometry args={[1, 24, 16]} />
        <shaderMaterial
          ref={matRef}
          side={THREE.BackSide}
          depthWrite={false}
          uniforms={uniforms}
          vertexShader={`
            varying vec3 vWorldPos;
            void main() {
              vec4 wp = modelMatrix * vec4(position, 1.0);
              vWorldPos = normalize(wp.xyz);
              gl_Position = projectionMatrix * viewMatrix * wp;
            }
          `}
          fragmentShader={`
            uniform vec3 uTopColor;
            uniform vec3 uHorizonColor;
            uniform vec3 uGroundColor;
            varying vec3 vWorldPos;
            void main() {
              float h = vWorldPos.y;
              vec3 col = h >= 0.0
                ? mix(uHorizonColor, uTopColor, pow(clamp(h, 0.0, 1.0), 0.52))
                : mix(uHorizonColor, uGroundColor, clamp(-h * 3.0, 0.0, 1.0));
              gl_FragColor = vec4(col, 1.0);
            }
          `}
        />
      </mesh>
      <Environment resolution={128} frames={1}>
        <Lightformer form="circle" intensity={3.5} color="#fff7ed" position={[18, 28, 16]} scale={16} />
        <Lightformer
          form="ring"
          intensity={1.9}
          color="#bae6fd"
          position={[0, 18, 0]}
          rotation={[Math.PI / 2, 0, 0]}
          scale={26}
        />
      </Environment>
    </>
  );
}
