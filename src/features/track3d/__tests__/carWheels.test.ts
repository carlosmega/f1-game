import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { isTyreMaterialName, isWheelMaterialName } from '../geometry/frontWheelSteer';
import { buildRimGeometry, buildTyreGeometry, measureWheels, treadPattern, tyreV, wheelBlur } from '../scene/carWheels';

/** Largest and smallest distance from the axle around the tread, over the edges of the polygon. */
function treadRadii(geo: THREE.BufferGeometry): { min: number; max: number } {
  const pos = geo.getAttribute('position');
  const angles = new Set<number>();
  let max = 0;
  for (let i = 0; i < pos.count; i++) {
    const r = Math.hypot(pos.getY(i), pos.getZ(i));
    max = Math.max(max, r);
    if (Math.abs(pos.getX(i)) < 1e-6) {
      angles.add(Math.round(((Math.atan2(pos.getZ(i), pos.getY(i)) + Math.PI * 2) % (Math.PI * 2)) * 1e4));
    }
  }
  const steps = angles.size - (angles.has(0) && angles.has(Math.round(Math.PI * 2e4)) ? 1 : 0);
  return { min: max * Math.cos(Math.PI / steps), max };
}

describe('shared car wheels', () => {
  it('recognises every name the models give their rubber, including the Mercedes tread', () => {
    for (const name of ['sidewall.007', 'tread_medium.007', 'tyre_sides']) {
      expect(isTyreMaterialName(name)).toBe(true);
      expect(isWheelMaterialName(name)).toBe(true);
    }
    expect(isTyreMaterialName('mercedes_wheel_hub.007')).toBe(false);
    expect(isWheelMaterialName('mercedes_wheel_hub.007')).toBe(true);
    expect(isWheelMaterialName('mercedes_carbon1.007')).toBe(false);
  });

  it('draws tyres round enough that rolling never lifts them visibly', () => {
    const near = treadRadii(buildTyreGeometry('near'));
    const far = treadRadii(buildTyreGeometry('far'));
    // Model metres: under a millimetre close up, under two far away.
    expect(near.max - near.min).toBeLessThan(0.001);
    expect(far.max - far.min).toBeLessThan(0.002);
  });

  it('faces every tyre triangle outwards, matching its normals', () => {
    for (const geo of [buildTyreGeometry('near'), buildTyreGeometry('far'), buildRimGeometry('near')]) {
      const pos = geo.getAttribute('position');
      const nor = geo.getAttribute('normal');
      const idx = geo.getIndex()!;
      const [a, b, c, n] = [0, 1, 2, 3].map(() => new THREE.Vector3());
      let wrong = 0;
      for (let t = 0; t < idx.count; t += 3) {
        a.fromBufferAttribute(pos, idx.getX(t));
        b.fromBufferAttribute(pos, idx.getX(t + 1)).sub(a);
        c.fromBufferAttribute(pos, idx.getX(t + 2)).sub(a);
        n.set(0, 0, 0);
        for (let k = 0; k < 3; k++) n.add(new THREE.Vector3().fromBufferAttribute(nor, idx.getX(t + k)));
        if (b.cross(c).dot(n) < -1e-9) wrong++;
      }
      expect(wrong).toBe(0);
    }
  });

  it('keeps the lettering on the wall and the tread clear of it', () => {
    expect(tyreV(0.143, 0.248)).toBe(0);
    expect(tyreV(0.175, 0.3)).toBeGreaterThan(0.2);
    expect(tyreV(0.175, 0.3)).toBeLessThan(0.36);
    expect(tyreV(0, 0.354)).toBe(1);
  });

  it('smears with speed: crisp when stopped, a ring at racing pace', () => {
    expect(wheelBlur(0)).toBe(0);
    expect(wheelBlur(20)).toBe(0);
    expect(wheelBlur(80)).toBeGreaterThan(0.2);
    expect(wheelBlur(80)).toBeLessThan(0.8);
    expect(wheelBlur(300)).toBe(1);
  });

  it('cuts grooves only into the wet-weather tyres', () => {
    expect((['SOFT', 'MEDIUM', 'HARD'] as const).map(treadPattern)).toEqual([0, 0, 0]);
    expect(treadPattern('INTER')).toBe(1);
    expect(treadPattern('WET')).toBe(2);
  });

  it('finds the four tyres of a model from its rubber alone', () => {
    const root = new THREE.Group();
    const tyre = (x: number, z: number) => {
      const m = new THREE.Mesh(
        new THREE.CylinderGeometry(0.35, 0.35, 0.3, 32).rotateZ(Math.PI / 2).translate(x, 0.33, z),
        new THREE.MeshStandardMaterial({ name: x < 0 ? 'sidewall.007' : 'tread_medium.007' })
      );
      root.add(m);
    };
    for (const z of [1.7, -1.7]) for (const x of [-0.78, 0.78]) tyre(x, z);
    // A brake duct in the hub material must not shift the axle.
    root.add(
      new THREE.Mesh(
        new THREE.BoxGeometry(0.1, 0.9, 0.1).translate(0.7, 0.6, 1.4),
        new THREE.MeshStandardMaterial({ name: 'wheel_hub' })
      )
    );
    const fit = measureWheels(root)!;
    expect(fit.fr.center.y).toBeCloseTo(0.33, 3);
    expect(fit.fr.center.z).toBeCloseTo(1.7, 2);
    expect(fit.fl.center.x).toBeCloseTo(-0.78, 3);
    expect(fit.rr.radius).toBeCloseTo(0.35, 2);
    expect(measureWheels(new THREE.Group())).toBeNull();
  });
});
