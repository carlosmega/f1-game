import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { SimWorkerClient } from '../../../sim/simClient';
import type { CircuitDefinition, TeamDefinition } from '../../../domain/types';
import { buildBarrierGeometry } from '../geometry/trackGeometry';
import { clampLateralOffset, densifyTrackSamples, type HighResTrackSample } from '../geometry/trackSamples';
import {
  buildBankingRelicGeometry,
  findBankingRelicSite,
  inPitStraight,
  PIT_WALL_OFFSET,
} from '../geometry/tracksideLayout';
import { getCatchFenceTexture, getConcreteTexture } from '../textures/proceduralTextures';

const FENCE_BOTTOM = 1.08;
const FENCE_TOP = 3.5;
const POST_EVERY = 4;
const TECPRO_LENGTH = 1.5;

/** Writes a list of matrices (and optional colours) into an instanced mesh. */
function useInstances(
  matrices: THREE.Matrix4[],
  colors?: THREE.Color[]
): React.RefObject<THREE.InstancedMesh | null> {
  const ref = useRef<THREE.InstancedMesh | null>(null);
  useEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    matrices.forEach((m, i) => {
      mesh.setMatrixAt(i, m);
      if (colors) mesh.setColorAt(i, colors[i]);
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [matrices, colors]);
  return ref;
}

/**
 * Safety hardware along the lap: the continuous pit wall with the teams' perches, debris
 * fencing where people stand or cars could leave the road, TecPro blocks on the outside of the
 * fast corners, FIA light panels that follow the race flag and, at Monza, the old banked oval
 * crossing over the circuit.
 */
export function TracksideStructures({
  circuit,
  samples,
  simClient,
  teams,
  castShadow,
}: {
  circuit: CircuitDefinition;
  samples: HighResTrackSample[];
  simClient: SimWorkerClient;
  teams: readonly TeamDefinition[];
  castShadow: boolean;
}) {
  const gl = useThree((s) => s.gl);
  const maxAniso = useMemo(() => Math.min(16, gl.capabilities.getMaxAnisotropy()), [gl]);
  const isStreet = Boolean(circuit.isStreetCircuit);

  const built = useMemo(() => {
    const mesh = densifyTrackSamples(samples);
    const last = samples[samples.length - 1];
    const lapLen = last.arcDist + Math.hypot(samples[0].x - last.x, samples[0].z - last.z);
    const wantsFence = (side: -1 | 1) => (s: HighResTrackSample) => {
      if (!isStreet && side > 0 && inPitStraight(s, lapLen)) return false;
      const fromLine = Math.min(s.arcDist, lapLen - s.arcDist);
      if (side < 0 && fromLine < 150) return true;
      return isStreet || (side < 0 ? s.outsideWeightL : s.outsideWeightR) > 0.22;
    };
    const fences = ([-1, 1] as const).map((side) =>
      buildBarrierGeometry(mesh, side, {
        offset: (s) => (side > 0 ? s.wallOffR : s.wallOffL) + 0.42,
        yBottom: FENCE_BOTTOM,
        yTop: FENCE_TOP,
        thickness: 0.02,
        metersPerTileU: 1.25,
        include: wantsFence(side),
      })
    );
    const pitWall = isStreet
      ? null
      : buildBarrierGeometry(mesh, 1, {
          offset: () => PIT_WALL_OFFSET,
          yBottom: 0,
          yTop: 1.02,
          thickness: 0.2,
          metersPerTileU: 4,
          include: (s) => inPitStraight(s, lapLen),
        });

    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    const place = (s: HighResTrackSample, lateral: number, y: number, extraYaw = 0, roll = 0): THREE.Matrix4 => {
      const off = clampLateralOffset(s, lateral);
      e.set(0, s.heading + extraYaw, roll, 'YXZ');
      return m
        .clone()
        .compose(
          new THREE.Vector3(s.x + s.rx * off, s.y + y - off * Math.sin(s.bankAngle), s.z + s.rz * off),
          q.setFromEuler(e),
          new THREE.Vector3(1, 1, 1)
        );
    };

    const posts: THREE.Matrix4[] = [];
    const tecpro: THREE.Matrix4[] = [];
    const tecproColors: THREE.Color[] = [];
    const white = new THREE.Color('#e9ecef');
    const accent = new THREE.Color('#c1121f');
    for (const side of [-1, 1] as const) {
      const include = wantsFence(side);
      let nextPost = 0;
      // TecPro stands as one unbroken row: blocks follow each other along the barrier itself, which
      // is longer than the track on the outside of a corner.
      let from: { x: number; y: number; z: number } | null = null;
      let left = 0;
      for (const s of mesh) {
        const wall = side > 0 ? s.wallOffR : s.wallOffL;
        if (s.arcDist >= nextPost && include(s)) {
          posts.push(place(s, side * (wall + 0.5), FENCE_TOP / 2));
          nextPost = s.arcDist + POST_EVERY;
        }
        const heavy = (side < 0 ? s.outsideWeightL : s.outsideWeightR) > 0.62;
        if (isStreet || !heavy) {
          from = null;
          continue;
        }
        const off = clampLateralOffset(s, side * (wall - 0.36));
        const to = { x: s.x + s.rx * off, y: s.y + 0.56 - off * Math.sin(s.bankAngle), z: s.z + s.rz * off };
        if (from) {
          const span = Math.hypot(to.x - from.x, to.z - from.z);
          e.set(0, Math.atan2(to.x - from.x, to.z - from.z), 0, 'YXZ');
          for (; left <= span; left += TECPRO_LENGTH) {
            const t = left / span;
            tecpro.push(
              m.clone().compose(
                new THREE.Vector3(from.x + (to.x - from.x) * t, from.y + (to.y - from.y) * t, from.z + (to.z - from.z) * t),
                q.setFromEuler(e),
                new THREE.Vector3(1, 1, 1)
              )
            );
            tecproColors.push(tecpro.length % 4 === 0 ? accent : white);
          }
          left -= span;
        } else left = 0;
        from = to;
      }
    }

    // Team perches on the pit wall and flag light panels round the lap.
    const n = samples.length;
    const perches: THREE.Matrix4[] = [];
    if (!isStreet) {
      const from = -34;
      teams.forEach((_, i) => {
        const arc = (((from + i * 5) % lapLen) + lapLen) % lapLen;
        const s = samples[Math.floor((arc / lapLen) * n) % n];
        perches.push(place(s, PIT_WALL_OFFSET + 0.34, 0));
      });
    }
    const panels: THREE.Matrix4[] = [];
    const PANELS = 18;
    for (let i = 0; i < PANELS; i++) {
      const s = samples[Math.floor(((i + 0.5) / PANELS) * n) % n];
      const side = s.outsideWeightL > s.outsideWeightR ? -1 : 1;
      if (side > 0 && inPitStraight(s, lapLen)) continue;
      const wall = side > 0 ? s.wallOffR : s.wallOffL;
      panels.push(place(s, side * (wall + 0.28), 2.15, Math.PI + side * 0.5));
    }

    const relicSite = circuit.id === 'monza' ? findBankingRelicSite(samples) : null;
    const relic = relicSite ? buildBankingRelicGeometry(relicSite) : null;
    return { fences, pitWall, posts, tecpro, tecproColors, perches, panels, relic };
  }, [samples, isStreet, teams, circuit.id]);

  useEffect(
    () => () => {
      built.fences.forEach((g) => g.dispose());
      built.pitWall?.dispose();
      built.relic?.deck.dispose();
      built.relic?.piers.dispose();
    },
    [built]
  );

  const fenceTex = useMemo(() => {
    const t = getCatchFenceTexture(maxAniso).clone();
    t.repeat.set(1, (FENCE_TOP - FENCE_BOTTOM) / 1.25);
    t.needsUpdate = true;
    return t;
  }, [maxAniso]);
  useEffect(() => () => fenceTex.dispose(), [fenceTex]);
  const concreteTex = useMemo(() => getConcreteTexture(maxAniso), [maxAniso]);

  const teamColors = useMemo(() => teams.map((t) => new THREE.Color(t.primaryColor)), [teams]);
  const postRef = useInstances(built.posts);
  const tecproRef = useInstances(built.tecpro, built.tecproColors);
  const perchRef = useInstances(built.perches);
  const perchRoofRef = useInstances(built.perches, teamColors);
  const panelRef = useInstances(built.panels);

  const { perchGeo, perchRoofGeo } = useMemo(() => {
    // Desk with monitors and stools' silhouette, seen mostly from the track side.
    const part = (w: number, h: number, l: number, x: number, y: number, z: number) =>
      new THREE.BoxGeometry(w, h, l).translate(x, y, z);
    const parts = [
      part(0.5, 0.1, 2.5, 0, 1.12, 0),
      part(0.12, 0.46, 2.2, 0.16, 1.42, 0),
      part(0.07, 2.4, 0.07, -0.28, 1.2, -1.35),
      part(0.07, 2.4, 0.07, -0.28, 1.2, 1.35),
    ];
    const desk = mergeGeometries(parts)!;
    parts.forEach((g) => g.dispose());
    return { perchGeo: desk, perchRoofGeo: part(1.2, 0.09, 3.0, -0.1, 2.42, 0) };
  }, []);
  useEffect(
    () => () => {
      perchGeo.dispose();
      perchRoofGeo.dispose();
    },
    [perchGeo, perchRoofGeo]
  );

  const panelGeometry = useMemo(() => {
    // The screen and the post that holds it up from behind the barrier.
    const screen = new THREE.BoxGeometry(1.0, 0.72, 0.12);
    const post = new THREE.BoxGeometry(0.09, 2, 0.09).translate(0, -1.3, 0);
    return mergeGeometries([screen, post])!;
  }, []);
  useEffect(() => () => panelGeometry.dispose(), [panelGeometry]);
  const panelMat = useRef<THREE.MeshStandardMaterial | null>(null);
  useFrame(({ clock }) => {
    const mat = panelMat.current;
    if (!mat) return;
    const flag = simClient.latestFrame?.flag;
    const caution = flag !== undefined && flag !== 'GREEN';
    mat.emissive.set(caution ? '#ffb300' : '#16c45a');
    // Dark while the track is clear, as the real ones are.
    mat.emissiveIntensity = caution ? (Math.sin(clock.elapsedTime * 9) > 0 ? 3.2 : 0.3) : 0.03;
  });

  return (
    <group>
      {built.fences.map((g, i) => (
        <mesh key={i} geometry={g} renderOrder={2}>
          <meshStandardMaterial
            map={fenceTex}
            transparent
            depthWrite={false}
            roughness={0.5}
            metalness={0.4}
            userData={{ clean: 'hide' }}
          />
        </mesh>
      ))}
      {built.posts.length > 0 && (
        <instancedMesh key={`posts${built.posts.length}`} ref={postRef} args={[undefined, undefined, built.posts.length]}>
          <boxGeometry args={[0.09, FENCE_TOP + 0.1, 0.12]} />
          <meshStandardMaterial color="#8b949c" roughness={0.42} metalness={0.7} />
        </instancedMesh>
      )}
      {built.tecpro.length > 0 && (
        <instancedMesh
          key={`tecpro${built.tecpro.length}`}
          ref={tecproRef}
          args={[undefined, undefined, built.tecpro.length]}
          castShadow={castShadow}
          receiveShadow
        >
          <boxGeometry args={[0.66, 1.12, TECPRO_LENGTH - 0.06]} />
          <meshStandardMaterial roughness={0.62} metalness={0} />
        </instancedMesh>
      )}
      {built.pitWall && (
        <mesh geometry={built.pitWall} castShadow={castShadow} receiveShadow>
          <meshStandardMaterial
            map={concreteTex}
            emissiveMap={concreteTex}
            emissive="#ffffff"
            emissiveIntensity={0.1}
            vertexColors
            roughness={0.85} userData={{ clean: '#e6e8ee' }} />
        </mesh>
      )}
      {built.perches.length > 0 && (
        <>
          <instancedMesh key={`perch${built.perches.length}`} ref={perchRef} args={[perchGeo, undefined, built.perches.length]} castShadow={castShadow}>
            <meshStandardMaterial color="#59626b" roughness={0.45} metalness={0.3} />
          </instancedMesh>
          <instancedMesh key={`roof${built.perches.length}`} ref={perchRoofRef} args={[perchRoofGeo, undefined, built.perches.length]} castShadow={castShadow}>
            <meshStandardMaterial roughness={0.35} metalness={0.2} />
          </instancedMesh>
        </>
      )}
      {built.panels.length > 0 && (
        <instancedMesh key={`panels${built.panels.length}`} ref={panelRef} args={[undefined, undefined, built.panels.length]}>
          <primitive object={panelGeometry} attach="geometry" />
          <meshStandardMaterial ref={panelMat} color="#0c0f12" emissive="#16c45a" roughness={0.5} />
        </instancedMesh>
      )}
      {built.relic && (
        <>
          <mesh geometry={built.relic.deck} castShadow={castShadow} receiveShadow>
            <meshStandardMaterial map={concreteTex} color="#d8d3c6" side={THREE.DoubleSide} roughness={0.93} userData={{ clean: '#d9d4c8' }} />
          </mesh>
          <mesh geometry={built.relic.piers} castShadow={castShadow} receiveShadow>
            <meshStandardMaterial map={concreteTex} color="#c9c3b5" roughness={0.93} userData={{ clean: '#c9c3b5' }} />
          </mesh>
        </>
      )}
    </group>
  );
}
