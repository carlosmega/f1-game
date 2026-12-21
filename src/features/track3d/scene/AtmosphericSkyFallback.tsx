import { Environment, Lightformer } from '@react-three/drei';
import { useFrame } from '@react-three/fiber';
import { useMemo, useRef } from 'react';
import * as THREE from 'three';
import type { SimWorkerClient } from '../../../sim/simClient';

/**
 * High-contrast GP afternoon sky dome + zero-download procedural IBL environment map.
 * Bakes a 360° outdoor reflection dome in ~2 ms on GPU (0 KB network cost) so metallic paint,
 * carbon fiber, visors, rims and wet tarmac catch realistic sun & sky-horizon reflections even
 * in STANDARD / mobile mode without downloading the 1.4 MB HDRI.
 */

/** Shared directional sun vector (late-afternoon ~31° elevation for sculpted shadows & highlights). */
export const GP_SUN_OFFSET = [78, 56, 48] as const;

const SUN_DIR_NORM = new THREE.Vector3(GP_SUN_OFFSET[0], GP_SUN_OFFSET[1], GP_SUN_OFFSET[2]).normalize();

/** Sky colours per style: [top, horizon, sunGlow] for dry / damp / wet. */
const SKY = {
  real: {
    top: ['#2461a6', '#2b3f56', '#1b2433'],
    horizon: ['#c8ddf0', '#7c90a6', '#465466'],
    sunGlow: ['#ffe7bd', '#cfd8e3', '#718096'],
    ground: '#263829',
  },
  clean: {
    top: ['#5fb4ea', '#8ea6c2', '#7d8ea3'],
    horizon: ['#e3f3fb', '#c9d5e1', '#b3bfcc'],
    sunGlow: ['#fff8e6', '#e2e8f0', '#cbd5e1'],
    ground: '#9fd49a',
  },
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
      uSunGlowColor: { value: new THREE.Color(sky.sunGlow[0]) },
      uGroundColor: { value: new THREE.Color(sky.ground) },
      uSunDir: { value: SUN_DIR_NORM.clone() },
      uClouds: { value: clean ? 0 : 1 },
      uSunStrength: { value: clean ? 0.35 : 1.0 },
    }),
    [sky, clean]
  );
  const targetTop = useMemo(() => new THREE.Color(), []);
  const targetHorizon = useMemo(() => new THREE.Color(), []);
  const targetGlow = useMemo(() => new THREE.Color(), []);

  useFrame((_, delta) => {
    if (!matRef.current) return;
    const w = simClient.latestFrame ? simClient.latestFrame.trackWetness / 100 : 0;
    const idx = w > 0.5 ? 2 : w > 0.16 ? 1 : 0;
    targetTop.set(sky.top[idx]);
    targetHorizon.set(sky.horizon[idx]);
    targetGlow.set(sky.sunGlow[idx]);
    const step = Math.min(1, delta * 1.2);
    matRef.current.uniforms.uTopColor.value.lerp(targetTop, step);
    matRef.current.uniforms.uHorizonColor.value.lerp(targetHorizon, step);
    matRef.current.uniforms.uSunGlowColor.value.lerp(targetGlow, step);
    const targetSunStrength = (clean ? 0.35 : 1.0) * Math.max(0.08, 1 - w * 1.35);
    matRef.current.uniforms.uSunStrength.value +=
      (targetSunStrength - matRef.current.uniforms.uSunStrength.value) * step;
  });

  return (
    <>
      <mesh scale={[2200, 2200, 2200]}>
        <sphereGeometry args={[1, 28, 18]} />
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
            uniform vec3 uSunGlowColor;
            uniform vec3 uGroundColor;
            uniform vec3 uSunDir;
            uniform float uSunStrength;
            uniform float uClouds;
            varying vec3 vWorldPos;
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
            float fbm(vec2 p) {
              float s = 0.0, a = 0.5;
              for (int i = 0; i < 5; i++) { s += a * vnoise(p); p = p * 2.03 + 17.1; a *= 0.5; }
              return s;
            }
            void main() {
              vec3 dir = normalize(vWorldPos);
              float h = dir.y;
              vec3 col = h >= 0.0
                ? mix(uHorizonColor, uTopColor, pow(clamp(h, 0.0, 1.0), 0.54))
                : mix(uHorizonColor, uGroundColor, clamp(-h * 3.2, 0.0, 1.0));
              // Warm afternoon atmospheric scatter + crisp solar aureole
              float sunDot = max(0.0, dot(dir, normalize(uSunDir)));
              float mieHalo = pow(sunDot, 7.0) * 0.36 * uSunStrength;
              float sunCore = smoothstep(0.9965, 0.9994, sunDot) * 1.15 * uSunStrength;
              float horizonWarm = pow(1.0 - abs(h), 5.0) * pow(sunDot, 2.0) * 0.24 * uSunStrength;
              col += uSunGlowColor * (mieHalo + sunCore + horizonWarm);
              if (uClouds > 0.0 && h > 0.015) {
                // Fair-weather cumulus on a flat layer; a second sample towards the sun shades it.
                vec2 cp = dir.xz / (h + 0.16) * 1.35;
                float n = fbm(cp);
                float cover = smoothstep(0.5, 0.68, n) * smoothstep(0.015, 0.12, h) * uClouds;
                float lit = clamp(0.72 + (n - fbm(cp + normalize(uSunDir).xz * 0.16)) * 3.2, 0.42, 1.0);
                vec3 cloud = mix(uTopColor * 0.75 + 0.18, vec3(0.93, 0.92, 0.9), lit) * (0.45 + 0.55 * uSunStrength);
                col = mix(col, cloud, cover * 0.9);
              }
              gl_FragColor = vec4(col, 1.0);
              #include <colorspace_fragment>
            }
          `}
        />
      </mesh>

      {/* Complete 360° GP Outdoor IBL Reflection Dome (0 KB download, ~2 ms one-shot bake) */}
      <Environment resolution={256} frames={1}>
        {/* Zenith sky hemisphere fill */}
        <Lightformer
          form="ring"
          intensity={clean ? 1.8 : 2.2}
          color={clean ? '#7cc4fa' : '#b9d8ef'}
          position={[0, 26, 0]}
          rotation={[Math.PI / 2, 0, 0]}
          scale={56}
        />
        {/* Crisp afternoon sun specular hotspot aligned with directional light */}
        <Lightformer
          form="circle"
          intensity={clean ? 3.0 : 8.5}
          color="#fff1d6"
          position={[38, 27, 23]}
          scale={11}
        />
        {/* Warm sun-side sky bounce strip for sleek car bodywork clearcoat reflections */}
        <Lightformer
          form="rect"
          intensity={clean ? 1.5 : 2.6}
          color="#fde8c8"
          position={[32, 9, 18]}
          rotation={[0, -Math.PI * 0.35, 0]}
          scale={[46, 12, 1]}
        />
        {/* Cool opposite-horizon sky reflection strip (gives two-tone metallic contrast on F1 sidepods) */}
        <Lightformer
          form="rect"
          intensity={clean ? 1.4 : 2.1}
          color={clean ? '#a8d5f7' : '#c3dbec'}
          position={[-32, 10, -18]}
          rotation={[0, Math.PI * 0.65, 0]}
          scale={[52, 14, 1]}
        />
        {/* Subtle left/right horizon sky continuity */}
        <Lightformer
          form="rect"
          intensity={clean ? 1.2 : 1.5}
          color="#d4e6f5"
          position={[-20, 8, 32]}
          rotation={[0, Math.PI * 0.15, 0]}
          scale={[44, 10, 1]}
        />
        {/* Realistic dark tarmac/turf ground reflection underneath so bottom bevels don't reflect black void */}
        <Lightformer
          form="rect"
          intensity={clean ? 1.0 : 0.75}
          color={clean ? '#8fc98b' : '#2f3c31'}
          position={[0, -14, 0]}
          rotation={[-Math.PI / 2, 0, 0]}
          scale={[70, 70, 1]}
        />
      </Environment>
    </>
  );
}
