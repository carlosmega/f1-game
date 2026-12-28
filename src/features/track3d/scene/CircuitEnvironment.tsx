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
import { buildTrackStripGeometry, buildDynamicBandGeometry, build3DBeveledKerbGeometry, buildApexRacingGrooveGeometry, buildDynamicRacingLineGeometry,
  buildWallSkirtGeometry, build3DProfiledWallGeometry, buildCurvedArchBannerGeometry } from '../geometry/trackGeometry';
import {
  getRacingGrooveTexture,
  getRacingLineTexture,
  getInstantAsphaltTexture,
  getInstantGrassTexture,
  getInstantGravelTexture,
  getAstroturfTexture,
  getCheckeredLineTexture,
  getBarrierWallTexture,
  getSponsorBridgeTexture,
  getCircuitKerbTexture,
  getPaintedRunoffTexture,
  getConcreteTexture,
} from '../textures/proceduralTextures';
import { getCircuitVisualTheme } from '../themes/circuitThemes';
import {
  createAsphaltMaterial,
  createGrassMaterial,
  setAsphaltRush,
  setAsphaltWetness,
  type CanopyMap,
} from '../materials/surfaceMaterials';
import { createGroundProbe, buildTerrainGeometry, buildTerrainLipGeometry } from '../geometry/terrain';
import { wrapAround } from '../geometry/wrapAround';
import { rasterizeCanopy, type ForestLayout } from '../geometry/vegetation';
import { inPitStraight } from '../geometry/tracksideLayout';
import { cameraCuts } from './cameraCuts';

interface StreamedPbrPack {
  asphaltDiff: THREE.Texture;
  asphaltNor: THREE.Texture;
  asphaltRough: THREE.Texture;
  grassDiff: THREE.Texture;
  grassNor: THREE.Texture;
  gravelDiff: THREE.Texture;
  gravelNor: THREE.Texture;
}

/** The rain falls inside a box this wide and tall (m) that travels with the camera. */
const RAIN_BOX = 30;
/** How long the shutter stays open for the road's grain, in seconds. */
const ROAD_SHUTTER_S = 0.012;
const RAIN_TOP = 15;

/** Pulls the orange sand photo towards the grey-beige pebbles of a real gravel trap. */
const GRAVEL_TINT = new THREE.Color().setRGB(0.86, 1.12, 1.5);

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
 * - one continuous grass terrain around the whole lap, with vertex-color AO shading
 * - Sculpted curved F1 steel arch gantries with circular LED FIA start pods
 */
export function CircuitEnvironment({
  circuit,
  samples,
  simClient,
  showRacingLine = true,
  withScenery = false,
  forest = null,
  rushingRoad = false,
}: {
  circuit: CircuitDefinition;
  samples: HighResTrackSample[];
  simClient: SimWorkerClient;
  showRacingLine?: boolean;
  /** A real scenery model surrounds the track: skip our generic ground and hillsides. */
  withScenery?: boolean;
  /** Vegetation layout, used to darken the ground under the trees. */
  forest?: ForestLayout | null;
  /** Smear the asphalt's grain with speed, for the qualities without motion blur on screen. */
  rushingRoad?: boolean;
}) {
  const { gl } = useThree();
  const maxAniso = useMemo(() => Math.min(16, gl.capabilities.getMaxAnisotropy()), [gl]);
  const theme = useMemo(() => getCircuitVisualTheme(circuit.id), [circuit.id]);
  const isStreet = Boolean(theme.isStreetCircuit);
  const night = Boolean(theme.night);

  const gantryHalfSpan = isStreet ? 6.0 : 7.4;
  const checkeredWidth = isStreet ? 8.35 : 9.95;

  // Dynamic organic track cross-section strips + 3D beveled kerbs + 3D solid walls + sculpted terrain embankments
  const geometries = useMemo(() => {
    if (samples.length < 4) return null;
    // Meshes use a corner-densified copy (≤2° turn per segment) so edges, kerbs and walls stay round.
    const meshSamples = densifyTrackSamples(samples);
    const ground = createGroundProbe(samples, isStreet);
    const lastSample = samples[samples.length - 1];
    const lapLength = lastSample.arcDist + Math.hypot(samples[0].x - lastSample.x, samples[0].z - lastSample.z);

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
        asphalt: buildTrackStripGeometry(meshSamples, -4.2, 4.2, 0.08, 0.08, 9.0, 2, true, true),
        groove: buildApexRacingGrooveGeometry(meshSamples, 4.2, 1.75, 2.85, 0.088, 12.0),
        racingLine: buildDynamicRacingLineGeometry(meshSamples, 4.2, 0.54, 0.096, 8.5),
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
        pitApron: null as THREE.BufferGeometry | null,
        wallL: build3DProfiledWallGeometry(meshSamples, -1, -0.06, 1.24, 0.56, 34.0),
        wallR: build3DProfiledWallGeometry(meshSamples, 1, -0.06, 1.24, 0.56, 34.0),
        skirtL: buildWallSkirtGeometry(meshSamples, -1),
        skirtR: buildWallSkirtGeometry(meshSamples, 1),
        terrain: withScenery ? null : buildTerrainGeometry(samples, ground, isStreet),
        lipL: withScenery ? null : buildTerrainLipGeometry(meshSamples, ground, -1, isStreet),
        lipR: withScenery ? null : buildTerrainLipGeometry(meshSamples, ground, 1, isStreet),
        archTube,
        archBanner,
      };
    }

    return {
      asphalt: buildTrackStripGeometry(meshSamples, -5.0, 5.0, 0.08, 0.08, 9.0, 2, true, true),
      groove: buildApexRacingGrooveGeometry(meshSamples, 5.0, 2.05, 3.65, 0.088, 12.0),
      racingLine: buildDynamicRacingLineGeometry(meshSamples, 5.0, 0.66, 0.096, 9.0),
      whiteLineL: buildTrackStripGeometry(meshSamples, -4.96, -4.72, 0.095, 0.095, 10.0, 1),
      whiteLineR: buildTrackStripGeometry(meshSamples, 4.72, 4.96, 0.095, 0.095, 10.0, 1),
      shoulderL: buildTrackStripGeometry(meshSamples, -6.12, -5.0, 0.044, 0.072, 8.0, 1),
      shoulderR: buildTrackStripGeometry(meshSamples, 5.0, 6.12, 0.072, 0.044, 8.0, 1),
      kerbL: build3DBeveledKerbGeometry(meshSamples, -1, 5.0, 6.16, 2.8),
      kerbR: build3DBeveledKerbGeometry(meshSamples, 1, 5.0, 6.16, 2.8),
      astroturfL: buildDynamicBandGeometry(
        meshSamples,
        -1,
        () => 6.14,
        (s) => 6.14 + 1.04 * Math.min(1, s.kerbWeightL / 0.4),
        0.06,
        0.056,
        6.0,
        1.04,
        0.02
      ),
      astroturfR: buildDynamicBandGeometry(
        meshSamples,
        1,
        () => 6.14,
        (s) => 6.14 + 1.04 * Math.min(1, s.kerbWeightR / 0.4),
        0.06,
        0.056,
        6.0,
        1.04,
        0.02
      ),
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
      // The pit straight has no outer wall on the right: the apron runs up to the garages.
      wallR: build3DProfiledWallGeometry(meshSamples, 1, -0.06, 1.18, 0.6, 36.0, (s) => !inPitStraight(s, lapLength)),
      pitApron: buildDynamicBandGeometry(
        meshSamples,
        1,
        () => 5.42,
        (s) => (inPitStraight(s, lapLength) ? 14.6 : 5.44),
        0.076,
        0.076,
        10.0,
        4.5,
        0.5
      ),
      skirtL: buildWallSkirtGeometry(meshSamples, -1),
      skirtR: buildWallSkirtGeometry(meshSamples, 1),
      terrain: withScenery ? null : buildTerrainGeometry(samples, ground, isStreet),
      lipL: withScenery ? null : buildTerrainLipGeometry(meshSamples, ground, -1, isStreet),
      lipR: withScenery ? null : buildTerrainLipGeometry(meshSamples, ground, 1, isStreet),
      archTube,
      archBanner,
    };
  }, [samples, isStreet, gantryHalfSpan, withScenery]);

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

  const gravelDiff = pbrPack?.gravelDiff ?? instantGravel;
  const gravelNor = pbrPack?.gravelNor ?? null;

  // Soft map of the tree canopy: the grass shader darkens the ground beneath it.
  const canopy = useMemo<CanopyMap | null>(() => {
    if (!forest || forest.trees.length === 0) return null;
    const size = 512;
    const texture = new THREE.DataTexture(rasterizeCanopy(forest, size), size, size, THREE.RedFormat);
    texture.minFilter = THREE.LinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.needsUpdate = true;
    return { texture, center: forest.center, halfSize: forest.halfSize };
  }, [forest]);
  useEffect(() => () => canopy?.texture.dispose(), [canopy]);

  // One grass for the plain and one (with baked shading) for banks and verges, both in world space.
  const { plainGrass, bankGrass } = useMemo(() => {
    const common = {
      map: pbrPack?.grassDiff ?? instantGrass,
      normalMap: pbrPack?.grassNor ?? null,
      palette: theme.grass,
      canopy,
      paved: Boolean(theme.pavedGround),
    };
    return {
      plainGrass: createGrassMaterial({ ...common, vertexColors: false }),
      bankGrass: createGrassMaterial({ ...common, vertexColors: true }),
    };
  }, [pbrPack, instantGrass, theme.grass, theme.pavedGround, canopy]);
  useEffect(
    () => () => {
      plainGrass.dispose();
      bankGrass.dispose();
    },
    [plainGrass, bankGrass]
  );

  const asphaltMat = useMemo(
    () =>
      createAsphaltMaterial({
        map: pbrPack?.asphaltDiff ?? instantAsphalt,
        normalMap: pbrPack?.asphaltNor ?? null,
        roughnessMap: pbrPack?.asphaltRough ?? null,
        halfWidth: isStreet ? 4.2 : 5.0,
      }),
    [pbrPack, instantAsphalt, isStreet]
  );
  useEffect(() => () => asphaltMat.dispose(), [asphaltMat]);

  const apronTex = useMemo(() => getConcreteTexture(maxAniso), [maxAniso]);
  const pitTex = useMemo(() => getConcreteTexture(maxAniso, 'floor'), [maxAniso]);
  const kerbTex = useMemo(
    () => getCircuitKerbTexture(circuit.id, maxAniso),
    [circuit.id, maxAniso]
  );
  const runoffTex = useMemo(
    () => getPaintedRunoffTexture(circuit.id, maxAniso),
    [circuit.id, maxAniso]
  );
  const grooveTex = useMemo(() => getRacingGrooveTexture(maxAniso), [maxAniso]);
  const racingLineTex = useMemo(() => getRacingLineTexture(maxAniso), [maxAniso]);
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
    const lapLength = samples[n - 1].arcDist;
    for (let i = 0; i < n; i += stride) {
      const s = samples[i];
      for (const side of [-1, 1] as const) {
        if (!isStreet && side > 0 && inPitStraight(s, lapLength)) continue;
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
  }, [samples, isStreet]);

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

  /** The five start-light lenses on the start gantry, lit by the race's start sequence. */
  const startLightMats = useRef<Array<THREE.MeshStandardMaterial | null>>([]);
  const rainInstRef = useRef<THREE.InstancedMesh | null>(null);
  const rainCount = 420;

  const rainSeeds = useMemo(
    () =>
      Array.from({ length: rainCount }, (_, i) => ({
        x: (i * 7.93) % RAIN_BOX,
        y: (i * 2.1) % RAIN_TOP,
        z: (i * 11.31) % RAIN_BOX,
        speed: 11 + (i % 7) * 0.9,
      })),
    []
  );
  const rainDummy = useMemo(() => new THREE.Object3D(), []);
  /** Last frame's camera, to know how fast the road runs under it. */
  const roadCam = useRef({ x: 0, z: 0, cut: -1, speed: 0 });

  useFrame(({ scene, camera }, delta) => {
    const state = simClient.latestFrame;
    const wetness = state ? state.trackWetness / 100 : 0;

    const lit =
      state && state.status === 'RACING' ? startLightsLit(state.elapsedTime, state.lightsOutAt) : 0;
    for (let i = 0; i < startLightMats.current.length; i++) {
      const m = startLightMats.current[i];
      if (m) m.emissiveIntensity = i < lit ? 6 : 0;
    }

    asphaltMat.roughness = 0.92 - wetness * 0.2;
    setAsphaltWetness(asphaltMat, wetness);
    if (rushingRoad) {
      const last = roadCam.current;
      const { x, z } = camera.position;
      if (last.cut === cameraCuts.current && delta > 0) {
        const speed = Math.min(95, Math.hypot(x - last.x, z - last.z) / delta);
        last.speed += (speed - last.speed) * Math.min(1, delta * 10);
      }
      last.x = x;
      last.z = z;
      last.cut = cameraCuts.current;
      setAsphaltRush(asphaltMat, last.speed * ROAD_SHUTTER_S);
    }
    // Its own reference to the sky: `envMapIntensity` has no effect on `scene.environment`.
    if (asphaltMat.envMap !== scene.environment) asphaltMat.envMap = scene.environment;
    // The map is the clear sky: under the grey lid of a shower it has to give back less light.
    // At night the map holds the lamp banks instead, and a wet road throws them back.
    asphaltMat.envMapIntensity = night ? 0.8 + wetness * 1.5 : 0.72 - wetness * 0.2;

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
            if (s.y < 0) s.y += RAIN_TOP;
            // The shower travels with the camera: each drop wraps round a box centred on it.
            rainDummy.position.set(
              wrapAround(s.x, camera.position.x, RAIN_BOX),
              camera.position.y + s.y - RAIN_TOP * 0.45,
              wrapAround(s.z, camera.position.z, RAIN_BOX)
            );
            // None right on the lens, where one drop would be a thick white bar.
            const near = rainDummy.position.distanceToSquared(camera.position) < 36;
            rainDummy.scale.set(near ? 0 : 0.008, near ? 0 : 0.42, near ? 0 : 0.008);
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
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.34, 0]} material={plainGrass} receiveShadow>
            <planeGeometry args={[6400, 6400]} />
          </mesh>

          {/* One continuous terrain from the barriers down to the plain, with a grass lip or a pavement behind each wall. */}
          {geometries.terrain && <mesh geometry={geometries.terrain} material={bankGrass} receiveShadow />}
          {[geometries.lipL, geometries.lipR].map((geometry, i) =>
            !geometry ? null : isStreet ? (
              <mesh key={i} geometry={geometry} receiveShadow>
                <meshStandardMaterial map={apronTex} color="#b9b6ae" vertexColors roughness={0.92} userData={{ clean: '#dccfb3' }} />
              </mesh>
            ) : (
              <mesh key={i} geometry={geometry} material={bankGrass} receiveShadow />
            )
          )}
        </>
      )}

      {/* Lush Photographic Trackside Grass Apron with Baked Barrier Contact Shadow AO */}
      {geometries.vergeGrassL && geometries.vergeGrassR && (
        <>
          <mesh geometry={geometries.vergeGrassL} material={bankGrass} receiveShadow />
          <mesh geometry={geometries.vergeGrassR} material={bankGrass} receiveShadow />
        </>
      )}

      {/* Dynamic Organic Poly Haven CC0 Gravel Traps with Baked Barrier AO */}
      {geometries.gravelL && geometries.gravelR && (
        <>
          <mesh geometry={geometries.gravelL} receiveShadow>
            <meshStandardMaterial
              key={pbrPack ? 'gravelL-pbr' : 'gravelL-instant'}
              map={gravelDiff}
              color={GRAVEL_TINT}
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
              color={GRAVEL_TINT}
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
      <mesh geometry={geometries.asphalt} material={asphaltMat} receiveShadow />

      {/* Pit lane and garage apron */}
      {geometries.pitApron && (
        <mesh geometry={geometries.pitApron} receiveShadow>
          <meshStandardMaterial map={pitTex} color="#b9b9b6" roughness={0.9} userData={{ clean: '#a5abb8' }} />
        </mesh>
      )}

      {/* Apex-Hugging Rubberized Dark Racing Groove (1:1 with Optimal Outside-Inside-Outside Racing Line) */}
      <mesh geometry={geometries.groove}>
        <meshBasicMaterial map={grooveTex} userData={{ clean: 'hide' }} transparent depthWrite={false} opacity={0.72} polygonOffset polygonOffsetFactor={-1.5} polygonOffsetUnits={-6} />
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
        <meshStandardMaterial map={barrierWallTex} userData={{ clean: '#dfe2ee' }} vertexColors roughness={0.5} metalness={0.3} />
      </mesh>
      <mesh geometry={geometries.wallR} receiveShadow>
        <meshStandardMaterial map={barrierWallTex} userData={{ clean: '#dfe2ee' }} vertexColors roughness={0.5} metalness={0.3} />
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
              roughness={0.4}
              metalness={0.05}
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
        <meshBasicMaterial color="#dbe3ea" transparent opacity={0.38} depthWrite={false} />
      </instancedMesh>
    </group>
  );
}
