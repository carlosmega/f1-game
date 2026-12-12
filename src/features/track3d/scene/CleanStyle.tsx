import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useRef } from 'react';
import * as THREE from 'three';

/**
 * "Limpio" visual style (Starter-Kit-Racing look): every lit material in the scene is swapped
 * for a flat, matte Lambert material in a soft pastel version of its own colour. Lambert is
 * also the cheapest lit shader in three.js, so this style runs faster than the realistic one.
 *
 * Materials can steer the conversion through `material.userData.clean`:
 * - a colour string ('#6fbf8a'): use exactly that colour, drop texture + vertex colours;
 * - 'keep': keep the texture (kerb stripes, chequered line, banners);
 * - 'hide': don't draw the mesh in this style (rubber groove, rain decals…).
 * Without a hint the colour is material.color × the texture's average colour, pastelised;
 * glass becomes a light translucent blue. A subtree whose root has `userData.cleanSkip`
 * (the close-up hero car, whose livery is the point) keeps its real materials.
 *
 * The originals stay on `mesh.userData.__realMaterial`, so switching back is instant. The scene
 * is re-scanned twice a second because GLB props and cars stream in through Suspense.
 */

type CleanHint = string | undefined;

const flatCache = new WeakMap<THREE.Material, THREE.Material>();
const avgCache = new WeakMap<THREE.Texture, THREE.Color | null>();
const hsl = { h: 0, s: 0, l: 0 };

function textureAverage(tex: THREE.Texture): THREE.Color | null {
  if (avgCache.has(tex)) return avgCache.get(tex) ?? null;
  let result: THREE.Color | null = null;
  try {
    const img = tex.image as CanvasImageSource | undefined;
    if (img && typeof document !== 'undefined') {
      const canvas = document.createElement('canvas');
      canvas.width = 8;
      canvas.height = 8;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (ctx) {
        ctx.drawImage(img, 0, 0, 8, 8);
        const data = ctx.getImageData(0, 0, 8, 8).data;
        let r = 0;
        let g = 0;
        let b = 0;
        for (let i = 0; i < data.length; i += 4) {
          r += data[i];
          g += data[i + 1];
          b += data[i + 2];
        }
        const n = data.length / 4;
        // Pixels are sRGB; Color.setRGB with SRGBColorSpace converts to linear working space.
        result = new THREE.Color().setRGB(r / n / 255, g / n / 255, b / n / 255, THREE.SRGBColorSpace);
      }
    }
  } catch {
    result = null; // e.g. tainted or compressed image: fall back to material colour
  }
  avgCache.set(tex, result);
  return result;
}

/** Soft pastel: lift dark tones, calm saturation, so the scene reads like a toy diorama. */
function pastelise(c: THREE.Color): THREE.Color {
  c.getHSL(hsl, THREE.SRGBColorSpace);
  const l = 0.2 + hsl.l * 0.72;
  const s = Math.min(0.62, hsl.s * 0.9);
  return c.setHSL(hsl.h, s, l, THREE.SRGBColorSpace);
}

function isConvertible(m: THREE.Material): m is THREE.MeshStandardMaterial | THREE.MeshPhongMaterial | THREE.MeshLambertMaterial {
  return (
    m instanceof THREE.MeshStandardMaterial ||
    m instanceof THREE.MeshPhongMaterial ||
    m instanceof THREE.MeshLambertMaterial
  );
}

function flatFor(src: THREE.Material): THREE.Material {
  const cached = flatCache.get(src);
  if (cached) return cached;
  const hint = src.userData.clean as CleanHint;
  if (hint === 'hide' && !isConvertible(src)) {
    const hidden = src.clone();
    hidden.visible = false;
    flatCache.set(src, hidden);
    return hidden;
  }
  if (!isConvertible(src)) {
    flatCache.set(src, src);
    return src;
  }
  const flat = new THREE.MeshLambertMaterial({
    transparent: src.transparent,
    opacity: src.opacity,
    side: src.side,
    depthWrite: src.depthWrite,
    alphaTest: src.alphaTest,
    emissive: src.emissive.clone(),
    emissiveIntensity: src.emissiveIntensity,
    emissiveMap: src.emissiveMap,
  });
  flat.name = `${src.name}:clean`;
  if (hint === 'hide') {
    flat.visible = false;
  } else if (hint === 'keep') {
    flat.map = src.map;
    flat.color.copy(src.color);
    flat.vertexColors = src.vertexColors;
  } else if (hint) {
    flat.color.set(hint);
  } else if (/glass|window/i.test(src.name) || (src instanceof THREE.MeshPhysicalMaterial && src.transmission > 0)) {
    flat.color.set('#bfe3f2');
    flat.transparent = true;
    flat.opacity = 0.55;
  } else {
    const c = src.color.clone();
    const avg = src.map ? textureAverage(src.map) : null;
    if (avg) c.multiply(avg);
    flat.color.copy(pastelise(c));
  }
  flatCache.set(src, flat);
  return flat;
}

export function applyClean(root: THREE.Object3D) {
  const stack: THREE.Object3D[] = [root];
  while (stack.length) {
    const obj = stack.pop()!;
    if (obj.userData.cleanSkip) continue;
    for (const child of obj.children) stack.push(child);
    convertMesh(obj);
  }
}

function convertMesh(obj: THREE.Object3D) {
  {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh || !mesh.material) return;
    const current = mesh.material;
    const real = mesh.userData.__realMaterial as THREE.Material | THREE.Material[] | undefined;
    // Already converted and React hasn't swapped the material since.
    if (real && mesh.userData.__cleanMaterial === current) return;
    const next = Array.isArray(current) ? current.map(flatFor) : flatFor(current);
    mesh.userData.__realMaterial = current;
    mesh.userData.__cleanMaterial = next;
    mesh.material = next;
  }
}

export function restoreReal(root: THREE.Object3D) {
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    const real = mesh.userData.__realMaterial as THREE.Material | THREE.Material[] | undefined;
    if (!real) return;
    if (mesh.material === mesh.userData.__cleanMaterial) mesh.material = real;
    delete mesh.userData.__realMaterial;
    delete mesh.userData.__cleanMaterial;
  });
}

export function CleanStyle({ enabled }: { enabled: boolean }) {
  const scene = useThree((s) => s.scene);
  const invalidate = useThree((s) => s.invalidate);
  const lastScan = useRef(0);

  useEffect(() => {
    if (enabled) applyClean(scene);
    else restoreReal(scene);
    invalidate();
  }, [enabled, scene, invalidate]);

  // Twice a second: cheap (a plain traversal) and fast enough that streamed-in props never
  // show up photographic for more than a blink.
  useFrame(({ clock }) => {
    if (!enabled) return;
    const t = clock.elapsedTime;
    if (t - lastScan.current < 0.5) return;
    lastScan.current = t;
    applyClean(scene);
  });

  return null;
}
