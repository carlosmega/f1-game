import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import type { CircuitDefinition } from '../../../domain/types';
import type { SimWorkerClient } from '../../../sim/simClient';
import { gridSlotProgress } from '../../../domain/circuits/circuits';
import { startLightsLit } from '../../../domain/race/start';
import {
  type HighResTrackSample,
  sampleHighResPose,
  clampLateralOffset,
  densifyTrackSamples,
} from '../geometry/trackSamples';
import { buildTrackStripGeometry, buildDynamicBandGeometry, build3DBeveledKerbGeometry, buildApexRacingGrooveGeometry, buildDynamicRacingLineGeometry, buildOrganicEmbankmentGeometry,
  buildWallSkirtGeometry, build3DProfiledWallGeometry, buildCurvedArchBannerGeometry } from '../geometry/trackGeometry';
import {
  getRacingGrooveTexture,
  getRacingLineChevronTexture,
  getInstantAsphaltTexture,
  getInstantGrassTexture,
  getInstantGravelTexture,
  getAstroturfTexture,
  getCheckeredLineTexture,
  getBarrierWallTexture,
  getSponsorBridgeTexture,
  getCircuitKerbTexture,
  getPaintedRunoffTexture,
} from '../textures/proceduralTextures';
import { getCircuitVisualTheme } from '../themes/circuitThemes';

interface StreamedPbrPack {
  asphaltDiff: THREE.Texture;
  asphaltNor: THREE.Texture;
  asphaltRough: THREE.Texture;
  grassDiff: THREE.Texture;
  grassNor: THREE.Texture;
  gravelDiff: THREE.Texture;
  gravelNor: THREE.Texture;
}

let cachedPbrPack: StreamedPbrPack | null = null;
let pendingPbrPack: Promise<StreamedPbrPack> | null = null;

function loadPbrPackAsync(maxAniso: number): Promise<StreamedPbrPack> {
  if (cachedPbrPack) return Promise.resolve(cachedPbrPack);
  if (pendingPbrPack) return pendingPbrPack;
  const loader = new THREE.TextureLoader();
  const urls = [
    '/textures/asphalt_diff.webp',
    '/textures/asphalt_nor.webp',
    '/textures/asphalt_rough.webp',
    '/textures/grass_diff.webp',
    '/textures/grass_nor.webp',
    '/textures/gravel_diff.webp',
    '/textures/gravel_nor.webp',
  ] as const;
  pendingPbrPack = Promise.all(urls.map((u) => loader.loadAsync(u))).then(
    ([asphaltDiff, asphaltNor, asphaltRough, grassDiff, grassNor, gravelDiff, gravelNor]) => {
      for (const tex of [asphaltDiff, asphaltNor, asphaltRough, grassDiff, grassNor, gravelDiff, gravelNor]) {
        tex.wrapS = THREE.RepeatWrapping;
        tex.wrapT = THREE.RepeatWrapping;
        tex.anisotropy = maxAniso;
        tex.minFilter = THREE.LinearMipmapLinearFilter;
        tex.magFilter = THREE.LinearFilter;
        tex.needsUpdate = true;
      }
      asphaltDiff.colorSpace = THREE.SRGBColorSpace;
      grassDiff.colorSpace = THREE.SRGBColorSpace;
      gravelDiff.colorSpace = THREE.SRGBColorSpace;
      grassDiff.repeat.set(128, 128);
      grassNor.repeat.set(128, 128);
      cachedPbrPack = { asphaltDiff, asphaltNor, asphaltRough, grassDiff, grassNor, gravelDiff, gravelNor };
      return cachedPbrPack;
    }
  );
  return pendingPbrPack;
}

/**
 * Photorealistic Organic Grand Prix Circuit Surface (Híbrido Pro):
 * - 1,200-sample banked spline from all 180 FIA GPS points
 * - Dynamic outside-corner painted runoff & photographic gravel traps (no rigid slot-car bands!)
 * - True 3D Beveled Stepped FIA Kerbs in country colors (Mexico tricolor, Spa red/yellow, etc.)
 * - True 3D Solid Profiled Tecpro / Armco Barriers following the organic track envelope
 * - 4-ring undulating photographic grass hillside embankments with vertex-color AO shading
 * - Sculpted curved F1 steel arch gantries with circular LED FIA start pods
 */
export function CircuitEnvironment({
  circuit,
  samples,
  simClient,
  showRacingLine = true,
  withScenery = false,
}: {
  circuit: CircuitDefinition;
  samples: HighResTrackSample[];
  simClient: SimWorkerClient;
  showRacingLine?: boolean;
  /** A real scenery model surrounds the track: skip our generic ground and hillsides. */
  withScenery?: boolean;
}) {
  const { gl } = useThree();
  const maxAniso = useMemo(() => Math.min(16, gl.capabilities.getMaxAnisotropy()), [gl]);
  const theme = useMemo(() => getCircuitVisualTheme(circuit.id), [circuit.id]);
  const isStreet = Boolean(theme.isStreetCircuit);

  const gantryHalfSpan = isStreet ? 6.0 : 7.4;
  const checkeredWidth = isStreet ? 8.35 : 9.95;

  // Dynamic organic track cross-section strips + 3D beveled kerbs + 3D solid walls + sculpted terrain embankments
  const geometries = useMemo(() => {
    if (samples.length < 4) return null;
    // Meshes use a corner-densified copy (≤2° turn per segment) so edges, kerbs and walls stay round.
    const meshSamples = densifyTrackSamples(samples);

    const archCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-gantryHalfSpan, -0.4, 0),
      new THREE.Vector3(-gantryHalfSpan * 0.88, 4.9, 0),
      new THREE.Vector3(-gantryHalfSpan * 0.42, 7.25, 0),
      new THREE.Vector3(0, 7.85, 0),
      new THREE.Vector3(gantryHalfSpan * 0.42, 7.25, 0),
      new THREE.Vector3(gantryHalfSpan * 0.88, 4.9, 0),
      new THREE.Vector3(gantryHalfSpan, -0.4, 0),
    ]);
    const archTube = new THREE.TubeGeometry(archCurve, 32, 0.24, 10, false);
    const archBanner = buildCurvedArchBannerGeometry(gantryHalfSpan * 0.88, 5.45, 1.35, 1.38);

    if (isStreet) {
      return {
        asphalt: buildTrackStripGeometry(meshSamples, -4.2, 4.2, 0.08, 0.08, 9.0, 2, false, true, true),
        groove: buildApexRacingGrooveGeometry(meshSamples, 1.75, 2.85, 0.088, 12.0),
        racingLine: buildDynamicRacingLineGeometry(meshSamples, 0.54, 0.096, 8.5),
        whiteLineL: buildTrackStripGeometry(meshSamples, -4.16, -3.94, 0.095, 0.095, 10.0, 1),
        whiteLineR: buildTrackStripGeometry(meshSamples, 3.94, 4.16, 0.095, 0.095, 10.0, 1),
        shoulderL: buildDynamicBandGeometry(
          meshSamples,
          -1,
          () => 4.2,
          (s) => s.wallOffL,
          0.072,
          0.048,
          8.0,
          4.0
        ),
        shoulderR: buildDynamicBandGeometry(
          meshSamples,
          1,
          () => 4.2,
          (s) => s.wallOffR,
          0.072,
          0.048,
          8.0,
          4.0
        ),
        kerbL: build3DBeveledKerbGeometry(meshSamples, -1, 4.2, 5.12, 2.6),
        kerbR: build3DBeveledKerbGeometry(meshSamples, 1, 4.2, 5.12, 2.6),
        astroturfL: null as THREE.BufferGeometry | null,
        astroturfR: null as THREE.BufferGeometry | null,
        runoffL: null as THREE.BufferGeometry | null,
        runoffR: null as THREE.BufferGeometry | null,
        gravelL: null as THREE.BufferGeometry | null,
        gravelR: null as THREE.BufferGeometry | null,
        vergeGrassL: null as THREE.BufferGeometry | null,
        vergeGrassR: null as THREE.BufferGeometry | null,
        wallL: build3DProfiledWallGeometry(meshSamples, -1, -0.06, 1.24, 0.56, 34.0),
        wallR: build3DProfiledWallGeometry(meshSamples, 1, -0.06, 1.24, 0.56, 34.0),
        skirtL: buildWallSkirtGeometry(meshSamples, -1),
        skirtR: buildWallSkirtGeometry(meshSamples, 1),
        embankL: buildOrganicEmbankmentGeometry(meshSamples, -1, true, -0.34),
        embankR: buildOrganicEmbankmentGeometry(meshSamples, 1, true, -0.34),
        archTube,
        archBanner,
      };
    }

    return {
      asphalt: buildTrackStripGeometry(meshSamples, -5.0, 5.0, 0.08, 0.08, 9.0, 2, false, true, true),
      groove: buildApexRacingGrooveGeometry(meshSamples, 2.05, 3.65, 0.088, 12.0),
      racingLine: buildDynamicRacingLineGeometry(meshSamples, 0.66, 0.096, 9.0),
      whiteLineL: buildTrackStripGeometry(meshSamples, -4.96, -4.72, 0.095, 0.095, 10.0, 1),
      whiteLineR: buildTrackStripGeometry(meshSamples, 4.72, 4.96, 0.095, 0.095, 10.0, 1),
      shoulderL: buildTrackStripGeometry(meshSamples, -6.12, -5.0, 0.044, 0.072, 8.0, 1),
      shoulderR: buildTrackStripGeometry(meshSamples, 5.0, 6.12, 0.072, 0.044, 8.0, 1),
      kerbL: build3DBeveledKerbGeometry(meshSamples, -1, 5.0, 6.16, 2.8),
      kerbR: build3DBeveledKerbGeometry(meshSamples, 1, 5.0, 6.16, 2.8),
      astroturfL: buildTrackStripGeometry(meshSamples, -7.18, -6.14, 0.048, 0.056, 6.0, 1, true),
      astroturfR: buildTrackStripGeometry(meshSamples, 6.14, 7.18, 0.056, 0.048, 6.0, 1, true),
      // Dynamic FIA painted tarmac runoff: narrow on straights, sweeping wide on outside of corners
      runoffL: buildDynamicBandGeometry(
        meshSamples,
        -1,
        () => 6.1,
        (s) => s.runoffEndL,
        0.042,
        0.034,
        10.0,
        4.5
      ),
      runoffR: buildDynamicBandGeometry(
        meshSamples,
        1,
        () => 6.1,
        (s) => s.runoffEndR,
        0.042,
        0.034,
        10.0,
        4.5
      ),
      // Dynamic photographic gravel traps: ONLY bloom organically on outside of braking zones & corners!
      gravelL: buildDynamicBandGeometry(
        meshSamples,
        -1,
        (s) => s.runoffEndL,
        (s) => s.gravelEndL,
        0.034,
        0.02,
        10.0,
        6.0,
        0.22
      ),
      gravelR: buildDynamicBandGeometry(
        meshSamples,
        1,
        (s) => s.runoffEndR,
        (s) => s.gravelEndR,
        0.034,
        0.02,
        10.0,
        6.0,
        0.22
      ),
      // Lush photographic grass infield/outfield apron connecting narrow straight edges to the 3D barriers!
      vergeGrassL: buildDynamicBandGeometry(
        meshSamples,
        -1,
        (s) => s.gravelEndL,
        (s) => s.wallOffL + 0.25,
        0.024,
        0.015,
        14.0,
        14.0,
        0.06
      ),
      vergeGrassR: buildDynamicBandGeometry(
        meshSamples,
        1,
        (s) => s.gravelEndR,
        (s) => s.wallOffR + 0.25,
        0.024,
        0.015,
        14.0,
        14.0,
        0.06
      ),
      wallL: build3DProfiledWallGeometry(meshSamples, -1, -0.06, 1.18, 0.6, 36.0),
      wallR: build3DProfiledWallGeometry(meshSamples, 1, -0.06, 1.18, 0.6, 36.0),
      skirtL: buildWallSkirtGeometry(meshSamples, -1),
      skirtR: buildWallSkirtGeometry(meshSamples, 1),
      embankL: buildOrganicEmbankmentGeometry(meshSamples, -1, false, -0.34),
      embankR: buildOrganicEmbankmentGeometry(meshSamples, 1, false, -0.34),
      archTube,
      archBanner,
    };
  }, [samples, isStreet, gantryHalfSpan]);

  useEffect(() => {
    return () => {
      if (!geometries) return;
      Object.values(geometries).forEach((g) => g?.dispose());
    };
  }, [geometries]);

  // Instant procedural PBR maps render on Frame 1 (0 ms wait!), then 2K WebPs stream in non-blocking.
  const instantAsphalt = useMemo(() => getInstantAsphaltTexture(maxAniso), [maxAniso]);
  const instantGrass = useMemo(() => getInstantGrassTexture(maxAniso), [maxAniso]);
  const instantGravel = useMemo(() => getInstantGravelTexture(maxAniso), [maxAniso]);
  const [pbrPack, setPbrPack] = useState<StreamedPbrPack | null>(() => cachedPbrPack);

  useEffect(() => {
    let alive = true;
    loadPbrPackAsync(maxAniso)
      .then((pack) => {
        if (alive) setPbrPack(pack);
      })
      .catch(() => {
        /* fallback procedural textures remain active */
      });
    return () => {
      alive = false;
    };
  }, [maxAniso]);

  const asphaltDiff = pbrPack?.asphaltDiff ?? instantAsphalt;
  const asphaltNor = pbrPack?.asphaltNor ?? null;
  const asphaltRough = pbrPack?.asphaltRough ?? null;
  const gravelDiff = pbrPack?.gravelDiff ?? instantGravel;
  const gravelNor = pbrPack?.gravelNor ?? null;

  // 128x tiled meadow grass + 1:1 world-meter tiled grass clones for hillsides & verges
  const { grassDiff, grassNor, vergeGrassDiff, vergeGrassNor } = useMemo(() => {
    const srcDiff = pbrPack?.grassDiff ?? instantGrass;
    const srcNor = pbrPack?.grassNor ?? null;

    const meadowDiff = srcDiff.clone();
    meadowDiff.wrapS = THREE.RepeatWrapping;
    meadowDiff.wrapT = THREE.RepeatWrapping;
    meadowDiff.repeat.set(128, 128);
    meadowDiff.colorSpace = THREE.SRGBColorSpace;
    meadowDiff.anisotropy = maxAniso;
    meadowDiff.needsUpdate = true;

    const vergeD = srcDiff.clone();
    vergeD.wrapS = THREE.RepeatWrapping;
    vergeD.wrapT = THREE.RepeatWrapping;
    vergeD.repeat.set(1, 1);
    vergeD.colorSpace = THREE.SRGBColorSpace;
    vergeD.anisotropy = maxAniso;
    vergeD.needsUpdate = true;

    const vergeN = srcNor ? srcNor.clone() : null;
    if (vergeN) {
      vergeN.wrapS = THREE.RepeatWrapping;
      vergeN.wrapT = THREE.RepeatWrapping;
      vergeN.repeat.set(1, 1);
      vergeN.anisotropy = maxAniso;
      vergeN.needsUpdate = true;
    }
    return {
      grassDiff: meadowDiff,
      grassNor: srcNor,
      vergeGrassDiff: vergeD,
      vergeGrassNor: vergeN,
    };
  }, [pbrPack, instantGrass, maxAniso]);

  useEffect(() => {
    return () => {
      grassDiff.dispose();
      vergeGrassDiff.dispose();
      vergeGrassNor?.dispose();
    };
  }, [grassDiff, vergeGrassDiff, vergeGrassNor]);

  const kerbTex = useMemo(
    () => getCircuitKerbTexture(circuit.id, maxAniso),
    [circuit.id, maxAniso]
  );
  const runoffTex = useMemo(
    () => getPaintedRunoffTexture(circuit.id, maxAniso),
    [circuit.id, maxAniso]
  );
  const grooveTex = useMemo(() => getRacingGrooveTexture(maxAniso), [maxAniso]);
  const racingLineTex = useMemo(() => getRacingLineChevronTexture(maxAniso), [maxAniso]);
  const astroturfTex = useMemo(() => getAstroturfTexture(maxAniso), [maxAniso]);
  const checkeredTex = useMemo(() => getCheckeredLineTexture(maxAniso), [maxAniso]);
  const barrierWallTex = useMemo(() => getBarrierWallTexture(maxAniso), [maxAniso]);
  const bridgeTex = useMemo(() => getSponsorBridgeTexture(maxAniso), [maxAniso]);

  // Detect sharp corner apex peaks and place crisp Orange FIA Apex Bollards on the inside kerb edge
  const apexBollards = useMemo(() => {
    const spots: Array<{ x: number; y: number; z: number }> = [];
    const n = samples.length;
    if (n < 20) return spots;
    const kerbEdge = isStreet ? 4.82 : 5.75;
    let lastIdx = -40;
    for (let i = 0; i < n; i++) {
      const c = Math.abs(samples[i].signedCurvature);
      if (c < 0.0115) continue;
      const prevC = Math.abs(samples[(i - 1 + n) % n].signedCurvature);
      const nextC = Math.abs(samples[(i + 1) % n].signedCurvature);
      if (c >= prevC && c >= nextC && i - lastIdx >= 26) {
        const s = samples[i];
        const innerSign = s.signedCurvature > 0 ? 1 : -1;
        const off = clampLateralOffset(s, innerSign * kerbEdge);
        spots.push({
          x: s.x + s.rx * off,
          y: s.y + 0.34 - off * Math.sin(s.bankAngle),
          z: s.z + s.rz * off,
        });
        lastIdx = i;
        if (spots.length >= 16) break;
      }
    }
    return spots;
  }, [samples, isStreet]);

  const bollardRef = useRef<THREE.InstancedMesh | null>(null);
  useEffect(() => {
    if (!bollardRef.current || apexBollards.length === 0) return;
    const dummy = new THREE.Object3D();
    apexBollards.forEach((b, i) => {
      dummy.position.set(b.x, b.y, b.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      bollardRef.current!.setMatrixAt(i, dummy.matrix);
    });
    bollardRef.current.instanceMatrix.needsUpdate = true;
  }, [apexBollards]);

  // GPU-instanced steel Armco structural H-posts behind the 3D barriers for realistic roadside rhythm
  const barrierPosts = useMemo(() => {
    const pts: Array<{ x: number; y: number; z: number; heading: number }> = [];
    const n = samples.length;
    if (n < 20) return pts;
    const stride = 12;
    for (let i = 0; i < n; i += stride) {
      const s = samples[i];
      for (const side of [-1, 1] as const) {
        const mag = (side > 0 ? s.wallOffR : s.wallOffL) + 0.65;
        const off = clampLateralOffset(s, side * mag);
        pts.push({
          x: s.x + s.rx * off,
          y: s.y + 0.56 - off * Math.sin(s.bankAngle),
          z: s.z + s.rz * off,
          heading: s.heading,
        });
      }
    }
    return pts;
  }, [samples]);

  const postRef = useRef<THREE.InstancedMesh | null>(null);
  useEffect(() => {
    if (!postRef.current || barrierPosts.length === 0) return;
    const dummy = new THREE.Object3D();
    barrierPosts.forEach((p, i) => {
      dummy.position.set(p.x, p.y, p.z);
      dummy.rotation.set(0, p.heading, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      postRef.current!.setMatrixAt(i, dummy.matrix);
    });
    postRef.current.instanceMatrix.needsUpdate = true;
  }, [barrierPosts]);

  const asphaltMatRef = useRef<THREE.MeshStandardMaterial | null>(null);
  /** The five start-light lenses on the start gantry, lit by the race's start sequence. */
  const startLightMats = useRef<Array<THREE.MeshStandardMaterial | null>>([]);
  const rainInstRef = useRef<THREE.InstancedMesh | null>(null);
  const rainCount = 320;

  const rainSeeds = useMemo(
    () =>
      Array.from({ length: rainCount }, (_, i) => ({
        x: ((i * 79.3) % 240) - 120,
        y: (i * 2.1) % 32,
        z: ((i * 113.1) % 220) - 110,
        speed: 28 + (i % 7) * 3.0,
      })),
    []
  );
  const rainDummy = useMemo(() => new THREE.Object3D(), []);

  useFrame((_, delta) => {
    const state = simClient.latestFrame;
    const wetness = state ? state.trackWetness / 100 : 0;

    const lit =
      state && state.status === 'RACING' ? startLightsLit(state.elapsedTime, state.lightsOutAt) : 0;
    for (let i = 0; i < startLightMats.current.length; i++) {
      const m = startLightMats.current[i];
      if (m) m.emissiveIntensity = i < lit ? 6 : 0;
    }

    if (asphaltMatRef.current) {
      asphaltMatRef.current.roughness = 0.88 - wetness * 0.68;
      asphaltMatRef.current.metalness = 0.03 + wetness * 0.44;
      asphaltMatRef.current.envMapIntensity = 0.65 + wetness * 0.95;
    }

    if (rainInstRef.current) {
      const visible = wetness > 0.14;
      rainInstRef.current.visible = visible;
      if (visible) {
        const activeDrops = Math.floor(rainCount * Math.min(1, wetness * 1.2));
        for (let i = 0; i < rainCount; i++) {
          if (i >= activeDrops) {
            rainDummy.scale.set(0, 0, 0);
          } else {
            const s = rainSeeds[i];
            s.y -= s.speed * delta;
            if (s.y < 0) s.y = 32;
            rainDummy.position.set(s.x, s.y, s.z);
            rainDummy.scale.set(0.06, 1.3, 0.06);
          }
          rainDummy.updateMatrix();
          rainInstRef.current.setMatrixAt(i, rainDummy.matrix);
        }
        rainInstRef.current.instanceMatrix.needsUpdate = true;
      }
    }
  });

  const bridgePoses = useMemo(() => {
    return [0, 0.34, 0.68].map((prog) => {
      const pose = sampleHighResPose(samples, prog);
      return {
        x: pose.x,
        y: pose.y,
        z: pose.z,
        heading: pose.heading,
        isStart: prog === 0,
      };
    });
  }, [samples]);

  const gridSlots = useMemo(() => {
    const laneOffset = isStreet ? 1.5 : 1.75;
    return Array.from({ length: 20 }, (_, idx) => {
      // Same slot positions the sim uses, so every car sits in its own box.
      const prog = (((1 - gridSlotProgress(circuit, idx)) % 1) + 1) % 1;
      const pose = sampleHighResPose(samples, prog);
      const lane = idx % 2 === 0 ? -laneOffset : laneOffset;
      return {
        x: pose.x + pose.rx * lane,
        y: pose.y + 0.094 - lane * Math.sin(pose.bankAngle),
        z: pose.z + pose.rz * lane,
        heading: pose.heading,
        pitch: -pose.slopePitch,
        roll: pose.bankAngle,
      };
    });
  }, [samples, isStreet, circuit]);

  // Low-shimmer calibrated normal scales eliminate high-frequency specular grain at 300 km/h
  const asphaltNormalScale = useMemo(() => new THREE.Vector2(0.13, 0.13), []);
  const grassNormalScale = useMemo(() => new THREE.Vector2(0.16, 0.16), []);
  const gravelNormalScale = useMemo(() => new THREE.Vector2(0.2, 0.2), []);

  if (!geometries) return null;

  return (
    <group>
      {withScenery ? (
        <>
          <mesh geometry={geometries.skirtL} receiveShadow>
            <meshStandardMaterial color="#5b5f62" roughness={0.92} metalness={0.02} userData={{ clean: '#9aa0a8' }} />
          </mesh>
          <mesh geometry={geometries.skirtR} receiveShadow>
            <meshStandardMaterial color="#5b5f62" roughness={0.92} metalness={0.02} userData={{ clean: '#9aa0a8' }} />
          </mesh>
        </>
      ) : (
        <>
          {/* Real Poly Haven CC0 Photographic Turf / Grass Meadow */}
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.34, 0]} receiveShadow>
            <planeGeometry args={[6400, 6400]} />
            <meshStandardMaterial
              key={pbrPack ? 'grass-pbr' : 'grass-instant'}
              map={grassDiff}
              userData={{ clean: '#74b874' }}
              normalMap={grassNor}
              normalScale={grassNormalScale}
              roughness={0.94}
              metalness={0.01}
            />
          </mesh>

          {/* 4-Ring Sculpted Undulating Photographic Grass Hillsides (or Mediterranean Limestone Cliffs for Monaco) */}
          <mesh geometry={geometries.embankL} receiveShadow>
            {isStreet ? (
              <meshStandardMaterial vertexColors roughness={0.88} metalness={0.04} userData={{ clean: '#dccfb3' }} />
            ) : (
              <meshStandardMaterial
                key={pbrPack ? 'embankL-pbr' : 'embankL-instant'}
                map={vergeGrassDiff}
                userData={{ clean: '#82c37e' }}
                normalMap={vergeGrassNor}
                normalScale={grassNormalScale}
                vertexColors
                roughness={0.94}
                metalness={0.01}
              />
            )}
          </mesh>
          <mesh geometry={geometries.embankR} receiveShadow>
            {isStreet ? (
              <meshStandardMaterial vertexColors roughness={0.88} metalness={0.04} userData={{ clean: '#dccfb3' }} />
            ) : (
              <meshStandardMaterial
                key={pbrPack ? 'embankR-pbr' : 'embankR-instant'}
                map={vergeGrassDiff}
                userData={{ clean: '#82c37e' }}
                normalMap={vergeGrassNor}
                normalScale={grassNormalScale}
                vertexColors
                roughness={0.94}
                metalness={0.01}
              />
            )}
          </mesh>
        </>
      )}

      {/* Lush Photographic Trackside Grass Apron with Baked Barrier Contact Shadow AO */}
      {geometries.vergeGrassL && geometries.vergeGrassR && (
        <>
          <mesh geometry={geometries.vergeGrassL} receiveShadow>
            <meshStandardMaterial
              key={pbrPack ? 'vergeL-pbr' : 'vergeL-instant'}
              map={vergeGrassDiff}
              userData={{ clean: '#82c37e' }}
              normalMap={vergeGrassNor}
              normalScale={grassNormalScale}
              vertexColors
              roughness={0.94}
              metalness={0.01}
            />
          </mesh>
          <mesh geometry={geometries.vergeGrassR} receiveShadow>
            <meshStandardMaterial
              key={pbrPack ? 'vergeR-pbr' : 'vergeR-instant'}
              map={vergeGrassDiff}
              userData={{ clean: '#82c37e' }}
              normalMap={vergeGrassNor}
              normalScale={grassNormalScale}
              vertexColors
              roughness={0.94}
              metalness={0.01}
            />
          </mesh>
        </>
      )}

      {/* Dynamic Organic Poly Haven CC0 Gravel Traps with Baked Barrier AO */}
      {geometries.gravelL && geometries.gravelR && (
        <>
          <mesh geometry={geometries.gravelL} receiveShadow>
            <meshStandardMaterial
              key={pbrPack ? 'gravelL-pbr' : 'gravelL-instant'}
              map={gravelDiff}
              userData={{ clean: '#ecdcae' }}
              normalMap={gravelNor}
              normalScale={gravelNormalScale}
              vertexColors
              roughness={0.95}
              metalness={0.0}
            />
          </mesh>
          <mesh geometry={geometries.gravelR} receiveShadow>
            <meshStandardMaterial
              key={pbrPack ? 'gravelR-pbr' : 'gravelR-instant'}
              map={gravelDiff}
              userData={{ clean: '#ecdcae' }}
              normalMap={gravelNor}
              normalScale={gravelNormalScale}
              vertexColors
              roughness={0.95}
              metalness={0.0}
            />
          </mesh>
        </>
      )}

      {/* Dynamic FIA Painted High-Grip Asphalt Runoff Strips with Baked Outer AO */}
      {geometries.runoffL && geometries.runoffR && (
        <>
          <mesh geometry={geometries.runoffL} receiveShadow>
            <meshStandardMaterial map={runoffTex} userData={{ clean: '#6f8bc8' }} vertexColors roughness={0.85} metalness={0.03} />
          </mesh>
          <mesh geometry={geometries.runoffR} receiveShadow>
            <meshStandardMaterial map={runoffTex} userData={{ clean: '#6f8bc8' }} vertexColors roughness={0.85} metalness={0.03} />
          </mesh>
        </>
      )}

      {/* Green FIA Astroturf Corner Exit Verges */}
      {geometries.astroturfL && geometries.astroturfR && (
        <>
          <mesh geometry={geometries.astroturfL} receiveShadow>
            <meshStandardMaterial map={astroturfTex} userData={{ clean: '#55b56f' }} roughness={0.9} metalness={0.02} />
          </mesh>
          <mesh geometry={geometries.astroturfR} receiveShadow>
            <meshStandardMaterial map={astroturfTex} userData={{ clean: '#55b56f' }} roughness={0.9} metalness={0.02} />
          </mesh>
        </>
      )}

      {/* Concrete/Urban Track Shoulders + True 3D Beveled Country-Authentic FIA Kerbs with Baked Seam AO */}
      <mesh geometry={geometries.shoulderL} receiveShadow>
        <meshStandardMaterial color={isStreet ? '#48505c' : '#3c434f'} userData={{ clean: '#5d6372' }} vertexColors={isStreet} roughness={0.88} metalness={0.03} />
      </mesh>
      <mesh geometry={geometries.shoulderR} receiveShadow>
        <meshStandardMaterial color={isStreet ? '#48505c' : '#3c434f'} userData={{ clean: '#5d6372' }} vertexColors={isStreet} roughness={0.88} metalness={0.03} />
      </mesh>
      <mesh geometry={geometries.kerbL} receiveShadow>
        <meshStandardMaterial map={kerbTex} userData={{ clean: 'keep' }} vertexColors roughness={0.76} metalness={0.03} />
      </mesh>
      <mesh geometry={geometries.kerbR} receiveShadow>
        <meshStandardMaterial map={kerbTex} userData={{ clean: 'keep' }} vertexColors roughness={0.76} metalness={0.03} />
      </mesh>

      {/* Instant Procedural -> Streamed 2K Poly Haven Asphalt PBR Surface with Crown/Edge AO & Braking-Zone Darkening */}
      <mesh geometry={geometries.asphalt} receiveShadow>
        <meshStandardMaterial
          key={pbrPack ? 'asphalt-pbr' : 'asphalt-instant'}
          ref={asphaltMatRef}
          userData={{ clean: '#4a4e5c' }}
          map={asphaltDiff}
          normalMap={asphaltNor}
          normalScale={asphaltNormalScale}
          roughnessMap={asphaltRough}
          vertexColors
          roughness={0.88}
          metalness={0.03}
          envMapIntensity={0.65}
        />
      </mesh>

      {/* Apex-Hugging Rubberized Dark Racing Groove (1:1 with Optimal Outside-Inside-Outside Racing Line) */}
      <mesh geometry={geometries.groove}>
        <meshBasicMaterial map={grooveTex} userData={{ clean: 'hide' }} transparent depthWrite={false} opacity={0.34} />
      </mesh>

      {/* Dynamic F1 Telemetry Racing Line (Green: Full Throttle · Yellow: Apex/Turn-In · Red: Heavy Braking) */}
      {showRacingLine && (
        <mesh geometry={geometries.racingLine} renderOrder={1}>
          <meshBasicMaterial
            map={racingLineTex}
            vertexColors
            transparent
            depthWrite={false}
            opacity={0.84}
            polygonOffset
            polygonOffsetFactor={-2}
            polygonOffsetUnits={-2}
            toneMapped={false}
          />
        </mesh>
      )}

      {/* Crisp Painted FIA White Track-Limit Boundary Lines */}
      <mesh geometry={geometries.whiteLineL} receiveShadow>
        <meshStandardMaterial color="#f1f5f9" roughness={0.62} metalness={0.03} />
      </mesh>
      <mesh geometry={geometries.whiteLineR} receiveShadow>
        <meshStandardMaterial color="#f1f5f9" roughness={0.62} metalness={0.03} />
      </mesh>

      {/* Orange FIA Apex Bollards marking tight chicane & hairpin apexes */}
      {apexBollards.length > 0 && (
        <instancedMesh
          frustumCulled={false}
          ref={bollardRef}
          args={[undefined, undefined, apexBollards.length]}
        >
          <cylinderGeometry args={[0.075, 0.1, 0.58, 8]} />
          <meshStandardMaterial color="#f97316" roughness={0.35} metalness={0.08} />
        </instancedMesh>
      )}

      {/* Solid 3D Profiled Tecpro / Armco Trackside Barriers with Grounded Base-Contact Shadow AO */}
      <mesh geometry={geometries.wallL} receiveShadow>
        <meshStandardMaterial map={barrierWallTex} userData={{ clean: '#dfe2ee' }} vertexColors roughness={0.48} metalness={0.22} />
      </mesh>
      <mesh geometry={geometries.wallR} receiveShadow>
        <meshStandardMaterial map={barrierWallTex} userData={{ clean: '#dfe2ee' }} vertexColors roughness={0.48} metalness={0.22} />
      </mesh>

      {/* Galvanized Steel Barrier Support Posts */}
      {barrierPosts.length > 0 && (
        <instancedMesh
          frustumCulled={false}
          ref={postRef}
          args={[undefined, undefined, barrierPosts.length]}
        >
          <cylinderGeometry args={[0.07, 0.085, 1.32, 6]} />
          <meshStandardMaterial color="#64748b" metalness={0.74} roughness={0.32} />
        </instancedMesh>
      )}

      {/* 20 Crisp Painted FIA Starting Grid Boxes */}
      {gridSlots.map((gs, idx) => (
        <group
          key={idx}
          position={[gs.x, gs.y, gs.z]}
          rotation={[gs.pitch, gs.heading, gs.roll, 'YXZ']}
        >
          {/* Box marks just ahead of the car's nose (the group origin is the car centre). */}
          <mesh position={[0, 0, 2.35]} rotation={[-Math.PI / 2, 0, 0]}>
            <planeGeometry args={[1.85, 0.14]} />
            <meshBasicMaterial color="#f8fafc" transparent opacity={0.82} />
          </mesh>
          <mesh position={[-0.88, 0, 1.65]} rotation={[-Math.PI / 2, 0, 0]}>
            <planeGeometry args={[0.1, 1.35]} />
            <meshBasicMaterial color="#f8fafc" transparent opacity={0.72} />
          </mesh>
          <mesh position={[0.88, 0, 1.65]} rotation={[-Math.PI / 2, 0, 0]}>
            <planeGeometry args={[0.1, 1.35]} />
            <meshBasicMaterial color="#f8fafc" transparent opacity={0.72} />
          </mesh>
        </group>
      ))}

      {/* Modern Sculpted Curved Steel Arch Sponsor Gantries & FIA Start Light Pod */}
      {bridgePoses.map((bp, idx) => (
        <group key={idx} position={[bp.x, bp.y, bp.z]} rotation={[0, bp.heading, 0]}>
          {/* Twin Curved Tubular Steel Arch Ribs */}
          <mesh geometry={geometries.archTube} position={[0, 0, -0.45]} castShadow receiveShadow>
            <meshStandardMaterial color="#d4dce6" metalness={0.72} roughness={0.24} />
          </mesh>
          <mesh geometry={geometries.archTube} position={[0, 0, 0.45]} castShadow receiveShadow>
            <meshStandardMaterial color="#d4dce6" metalness={0.72} roughness={0.24} />
          </mesh>
          {/* Tapered Concrete Footing Pedestals */}
          <mesh position={[-gantryHalfSpan, 0.45, 0]} castShadow>
            <cylinderGeometry args={[0.42, 0.62, 1.2, 10]} />
            <meshStandardMaterial color="#475569" roughness={0.78} metalness={0.12} />
          </mesh>
          <mesh position={[gantryHalfSpan, 0.45, 0]} castShadow>
            <cylinderGeometry args={[0.42, 0.62, 1.2, 10]} />
            <meshStandardMaterial color="#475569" roughness={0.78} metalness={0.12} />
          </mesh>
          {/* Curved Arched Sponsor Banner */}
          <mesh geometry={geometries.archBanner} castShadow>
            <meshStandardMaterial
              map={bridgeTex}
          userData={{ clean: 'keep' }}
              roughness={0.35}
              metalness={0.22}
              side={THREE.DoubleSide}
            />
          </mesh>
          {bp.isStart && (
            <>
              {/* Sleek Aerodynamic FIA Start-Light Beam + 5 Circular Red LED Pods */}
              <mesh position={[0, 5.15, 0.42]} rotation={[0, 0, Math.PI / 2]}>
                <cylinderGeometry args={[0.12, 0.12, 6.2, 10]} />
                <meshStandardMaterial color="#1e293b" metalness={0.75} roughness={0.25} />
              </mesh>
              {[-2.4, -1.2, 0, 1.2, 2.4].map((lx, lIdx) => (
                <group key={lIdx} position={[lx, 4.88, 0.48]}>
                  <mesh rotation={[Math.PI / 2, 0, 0]}>
                    <cylinderGeometry args={[0.2, 0.22, 0.34, 12]} />
                    <meshStandardMaterial color="#0f172a" roughness={0.4} metalness={0.5} />
                  </mesh>
                  <mesh position={[0, 0, 0.18]} rotation={[Math.PI / 2, 0, 0]}>
                    <cylinderGeometry args={[0.14, 0.14, 0.04, 12]} />
                    <meshStandardMaterial
                      ref={(m) => {
                        startLightMats.current[lIdx] = m;
                      }}
                      color="#3a0d0d"
                      emissive="#ff2a2a"
                      emissiveIntensity={0}
                      toneMapped={false}
                    />
                  </mesh>
                </group>
              ))}
              <mesh position={[0, 0.094, 0]} rotation={[-Math.PI / 2, 0, 0]}>
                <planeGeometry args={[checkeredWidth, 1.35]} />
                <meshBasicMaterial map={checkeredTex} />
              </mesh>
            </>
          )}
        </group>
      ))}

      {/* Instanced Dynamic Rain Particles */}
      <instancedMesh
        frustumCulled={false}
        ref={rainInstRef}
        args={[undefined, undefined, rainCount]}
        visible={false}
      >
        <boxGeometry args={[1, 1, 1]} />
        <meshBasicMaterial color="#cbd5e1" transparent opacity={0.42} />
      </instancedMesh>
    </group>
  );
}
