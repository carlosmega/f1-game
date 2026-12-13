import { Environment, Lightformer } from '@react-three/drei';
import { useFrame } from '@react-three/fiber';
import { useMemo, useRef } from 'react';
import * as THREE from 'three';
import type { SimWorkerClient } from '../../../sim/simClient';

/** Lightweight procedural sky fallback (used in Eco mode or before HDRI finishes loading) */
/** Sky colours per style: [top, horizon] for dry / damp / wet. */
const SKY = {
  real: { top: ['#194980', '#2d4057', '#1c2635'], horizon: ['#a3c8e2', '#677c94', '#425164'], ground: '#273b2c' },
  clean: { top: ['#5fb4ea', '#8ea6c2', '#7d8ea3'], horizon: ['#e3f3fb', '#c9d5e1', '#b3bfcc'], ground: '#9fd49a' },
} as const;

export function AtmosphericSkyFallback({
  simClient,
  clean = false,
}: {
  simClient: SimWorkerClient;
  clean?: boolean;
}) {
  const sky = clean ? SKY.clean : SKY.real;
  const matRef = useRef<THREE.ShaderMaterial | null>(null);
  const uniforms = useMemo(
    () => ({
      uTopColor: { value: new THREE.Color(sky.top[0]) },
      uHorizonColor: { value: new THREE.Color(sky.horizon[0]) },
      uGroundColor: { value: new THREE.Color(sky.ground) },
    }),
    [sky]
  );
  const targetTop = useMemo(() => new THREE.Color(), []);
  const targetHorizon = useMemo(() => new THREE.Color(), []);

  useFrame((_, delta) => {
    if (!matRef.current) return;
    const w = simClient.latestFrame ? simClient.latestFrame.trackWetness / 100 : 0;
    const idx = w > 0.5 ? 2 : w > 0.16 ? 1 : 0;
    targetTop.set(sky.top[idx]);
    targetHorizon.set(sky.horizon[idx]);
    const step = Math.min(1, delta * 1.2);
    matRef.current.uniforms.uTopColor.value.lerp(targetTop, step);
    matRef.current.uniforms.uHorizonColor.value.lerp(targetHorizon, step);
  });

  return (
    <>
      <mesh scale={[2200, 2200, 2200]}>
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
