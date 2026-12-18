import { useEffect, useState } from 'react';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';

/**
 * Teams that have their own car model with the real livery and sponsors. Teams not listed here
 * (and Red Bull, whose RB22 is the base model) use the RB22 painted in team colours.
 *
 * - `near`: ~62K triangles, 1024 px textures. Used for the selected car, the garage and close rivals.
 * - `far`: ~25–42K triangles, 512 px textures, small parts removed. Used for distant rivals.
 *
 * Both are derived from the CC BY 4.0 Sketchfab models credited in CREDITS.md
 * (cockpit internals removed, simplified with meshoptimizer, WebP textures, Meshopt compression).
 */
export interface TeamCarModelSet {
  near: string;
  far: string;
}

export const TEAM_CAR_MODELS: Readonly<Record<string, TeamCarModelSet>> = {
  mercedes: { near: '/models/f1-2026-mercedes.glb', far: '/models/f1-2026-mercedes-far.glb' },
  ferrari: { near: '/models/f1-2026-ferrari.glb', far: '/models/f1-2026-ferrari-far.glb' },
};

export function teamCarModel(teamId: string): TeamCarModelSet | undefined {
  return TEAM_CAR_MODELS[teamId];
}

/** Sponsor decals and race numbers: thin shells on the bodywork that need a depth offset. */
export const isDecalMaterial = (name: string): boolean => /decal|number/i.test(name);

let sharedLoader: GLTFLoader | null = null;
function loader(): GLTFLoader {
  if (!sharedLoader) {
    sharedLoader = new GLTFLoader();
    sharedLoader.setMeshoptDecoder(MeshoptDecoder);
  }
  return sharedLoader;
}

const cache = new Map<string, Promise<GLTF>>();
/** Loads (once per URL) a team car GLB. */
export function loadTeamCarGLTF(url: string): Promise<GLTF> {
  let p = cache.get(url);
  if (!p) {
    p = loader().loadAsync(url);
    cache.set(url, p);
    p.catch(() => cache.delete(url));
  }
  return p;
}

export interface LoadedTeamModels {
  near: GLTF | null;
  far: GLTF | null;
}

/**
 * Non-suspending loader for every team model: returns what has arrived so far, far LODs first
 * (they are lighter and every car needs one), then the near ones. Until a team's model arrives
 * its cars keep using the RB22 painted in team colours, so the grid never shows empty.
 */
export function useTeamCarModelsWhenReady(): Record<string, LoadedTeamModels> {
  const [models, setModels] = useState<Record<string, LoadedTeamModels>>({});
  useEffect(() => {
    let alive = true;
    const store = (teamId: string, lod: 'near' | 'far', gltf: GLTF) => {
      if (!alive) return;
      setModels((prev) => ({
        ...prev,
        [teamId]: { near: prev[teamId]?.near ?? null, far: prev[teamId]?.far ?? null, [lod]: gltf },
      }));
    };
    const entries = Object.entries(TEAM_CAR_MODELS);
    (async () => {
      for (const lod of ['far', 'near'] as const) {
        await Promise.all(
          entries.map(([teamId, set]) =>
            loadTeamCarGLTF(set[lod]).then(
              (g) => store(teamId, lod, g),
              () => undefined // offline / failed: that team keeps the painted RB22
            )
          )
        );
      }
    })();
    return () => {
      alive = false;
    };
  }, []);
  return models;
}
