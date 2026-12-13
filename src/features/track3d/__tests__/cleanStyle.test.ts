import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { applyClean, restoreReal } from '../scene/CleanStyle';

function box(material: THREE.Material) {
  return new THREE.Mesh(new THREE.BoxGeometry(), material);
}

describe('clean visual style', () => {
  it('swaps lit materials for flat Lambert ones and restores the originals', () => {
    const scene = new THREE.Scene();
    const asphalt = new THREE.MeshStandardMaterial({ color: '#333333' });
    asphalt.userData.clean = '#4a4e5c';
    const paint = new THREE.MeshPhysicalMaterial({ color: '#ff0000', clearcoat: 1 });
    const halo = new THREE.MeshBasicMaterial({ color: '#ffffff' });
    const a = box(asphalt);
    const p = box(paint);
    const h = box(halo);
    scene.add(a, p, h);

    applyClean(scene);
    expect(a.material).toBeInstanceOf(THREE.MeshLambertMaterial);
    expect((a.material as THREE.MeshLambertMaterial).color.getHexString()).toBe('4a4e5c');
    expect(p.material).toBeInstanceOf(THREE.MeshLambertMaterial);
    expect(h.material).toBe(halo); // unlit materials are already flat

    applyClean(scene); // idempotent: no new materials on re-scan
    const flat = a.material;
    applyClean(scene);
    expect(a.material).toBe(flat);

    restoreReal(scene);
    expect(a.material).toBe(asphalt);
    expect(p.material).toBe(paint);
  });

  it('leaves subtrees marked cleanSkip untouched', () => {
    const scene = new THREE.Scene();
    const hero = new THREE.Group();
    hero.userData.cleanSkip = true;
    const mat = new THREE.MeshStandardMaterial();
    const m = box(mat);
    hero.add(m);
    scene.add(hero);
    applyClean(scene);
    expect(m.material).toBe(mat);
  });

  it('hides meshes tagged hide', () => {
    const scene = new THREE.Scene();
    const groove = new THREE.MeshBasicMaterial({ transparent: true });
    groove.userData.clean = 'hide';
    const m = box(groove);
    scene.add(m);
    applyClean(scene);
    expect((m.material as THREE.Material).visible).toBe(false);
  });
});
