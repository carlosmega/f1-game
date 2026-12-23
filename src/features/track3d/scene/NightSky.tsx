import { Environment, Lightformer } from '@react-three/drei';
import { useMemo } from 'react';
import * as THREE from 'three';

/**
 * Night over a floodlit street circuit. The sky is a dark dome with the glow a big city leaves
 * on the haze; the reflection map is what the cars and a wet road mirror: two rows of lamp banks
 * overhead, the lit skyline low around, and nothing else.
 */

/** Lamp banks seen from the track: a row on each side, receding along the straight. */
const LAMP_ROWS = [-1, 1].flatMap((side) =>
  [-48, -30, -14, 0, 14, 30, 48].map((along) => ({
    position: [side * 17, 15 - Math.abs(along) * 0.08, along] as [number, number, number],
    side,
  }))
);

export function NightSky() {
  const uniforms = useMemo(
    () => ({
      uTop: { value: new THREE.Color('#03050b') },
      uHaze: { value: new THREE.Color('#151a2c') },
      uGlow: { value: new THREE.Color('#4a3a30') },
      uGround: { value: new THREE.Color('#05070a') },
    }),
    []
  );
  return (
    <>
      <mesh scale={[2200, 2200, 2200]} frustumCulled={false}>
        <sphereGeometry args={[1, 28, 18]} />
        <shaderMaterial
          side={THREE.BackSide}
          depthWrite={false}
          fog={false}
          uniforms={uniforms}
          vertexShader={`
            varying vec3 vDir;
            void main() {
              vDir = normalize((modelMatrix * vec4(position, 0.0)).xyz);
              gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0);
            }
          `}
          fragmentShader={`
            uniform vec3 uTop;
            uniform vec3 uHaze;
            uniform vec3 uGlow;
            uniform vec3 uGround;
            varying vec3 vDir;
            void main() {
              vec3 dir = normalize(vDir);
              float h = dir.y;
              // City light caught by the humid air: strongest on the horizon, gone by 40 degrees.
              float haze = pow(1.0 - clamp(h, 0.0, 1.0), 5.0);
              vec3 col = mix(uTop, uHaze, haze) + uGlow * pow(1.0 - clamp(h, 0.0, 1.0), 14.0) * 0.55;
              if (h < 0.0) col = mix(uHaze + uGlow * 0.55, uGround, clamp(-h * 5.0, 0.0, 1.0));
              gl_FragColor = vec4(col, 1.0);
              #include <colorspace_fragment>
            }
          `}
        />
      </mesh>

      <Environment resolution={256} frames={1}>
        <color attach="background" args={['#04060b']} />
        {/* The night sky gives little back: only the haze the floodlights light up over the track. */}
        <Lightformer form="ring" intensity={0.55} color="#566184" position={[0, 30, 0]} rotation={[Math.PI / 2, 0, 0]} scale={60} />
        {LAMP_ROWS.map((lamp, i) => (
          <Lightformer
            key={i}
            form="rect"
            intensity={26}
            color="#f4f7ff"
            position={lamp.position}
            rotation={[0, lamp.side > 0 ? -Math.PI / 2 : Math.PI / 2, 0]}
            scale={[7.5, 2.4, 1]}
          />
        ))}
        {/* Lit skyline low on both sides and the glow of the stands. */}
        <Lightformer form="rect" intensity={1.5} color="#ffd9a8" position={[-34, 5, 0]} rotation={[0, Math.PI / 2, 0]} scale={[90, 9, 1]} />
        <Lightformer form="rect" intensity={1.2} color="#bcd4ff" position={[34, 5, 0]} rotation={[0, -Math.PI / 2, 0]} scale={[90, 9, 1]} />
        <Lightformer form="rect" intensity={0.9} color="#c9d6f0" position={[0, 6, -44]} scale={[70, 10, 1]} />
        <Lightformer form="rect" intensity={0.9} color="#e8d2b4" position={[0, 6, 44]} rotation={[0, Math.PI, 0]} scale={[70, 10, 1]} />
        {/* Floodlit asphalt under the car. */}
        <Lightformer form="rect" intensity={0.5} color="#3a3e46" position={[0, -14, 0]} rotation={[-Math.PI / 2, 0, 0]} scale={[70, 70, 1]} />
      </Environment>
    </>
  );
}
