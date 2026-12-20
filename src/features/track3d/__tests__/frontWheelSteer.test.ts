import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  extractSteerableFrontWheels,
  splitAckermann,
  steerAngleFromMotion,
  wheelSpinStep,
} from '../geometry/frontWheelSteer';

describe('frontWheelSteer', () => {
  it('steers the front wheels along the arc the car is actually drawn on', () => {
    const wheelbase = 2.74;
    // 1 m travelled while the nose turns left by 0.02 rad: a 50 m radius left-hander.
    const left = steerAngleFromMotion(0.02, 1, wheelbase)!;
    expect(left).toBeGreaterThan(0.05);
    expect(left).toBeLessThan(0.12);
    expect(steerAngleFromMotion(-0.02, 1, wheelbase)).toBeCloseTo(-left, 9);
    // Straight ahead: wheels straight.
    expect(steerAngleFromMotion(0, 1, wheelbase)).toBe(0);
    // A hairpin stays inside the steering lock; a parked car keeps its last angle.
    expect(Math.abs(steerAngleFromMotion(0.5, 0.4, wheelbase)!)).toBeLessThanOrEqual(0.3);
    expect(steerAngleFromMotion(0.01, 0.001, wheelbase)).toBeNull();
  });

  it('turns the inside wheel a little tighter than the outside one', () => {
    const left = splitAckermann(0.2);
    expect(left.flAngle).toBeGreaterThan(left.frAngle);
    const right = splitAckermann(-0.2);
    expect(Math.abs(right.frAngle)).toBeGreaterThan(Math.abs(right.flAngle));
    expect(splitAckermann(0)).toEqual({ flAngle: 0, frAngle: 0 });
  });

  it('splits merged wheel geometry into steering front pivots and four spinning wheels, restoring on dispose', () => {
    const root = new THREE.Group();
    const geom = new THREE.BufferGeometry();
    // 4 triangles: FL (+z, -x), FR (+z, +x), RL (-z, -x), RR (-z, +x)
    const positions = new Float32Array([
      // FL
      -0.8, 0.3, 1.5, -0.7, 0.4, 1.6, -0.9, 0.3, 1.4,
      // FR
      0.8, 0.3, 1.5, 0.7, 0.4, 1.6, 0.9, 0.3, 1.4,
      // RL
      -0.8, 0.3, -1.5, -0.7, 0.4, -1.6, -0.9, 0.3, -1.4,
      // RR
      0.8, 0.3, -1.5, 0.7, 0.4, -1.6, 0.9, 0.3, -1.4,
    ]);
    geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const mat = new THREE.MeshStandardMaterial({ name: 'sidewall.007' });
    const mesh = new THREE.Mesh(geom, mat);
    root.add(mesh);

    const wheels = extractSteerableFrontWheels(root);
    expect(wheels).not.toBeNull();
    expect(wheels!.flPivot.position.x).toBeLessThan(-0.5);
    expect(wheels!.flPivot.position.z).toBeGreaterThan(1.0);
    expect(wheels!.frPivot.position.x).toBeGreaterThan(0.5);
    expect(wheels!.frPivot.position.z).toBeGreaterThan(1.0);
    // All four wheels now roll: the original mesh keeps nothing, each wheel has a spin group
    expect(mesh.geometry.getIndex()?.count).toBe(0);
    expect(wheels!.spins).toHaveLength(4);
    const rear = wheels!.spins.filter((g) => g.parent === root);
    expect(rear).toHaveLength(2);
    for (const g of rear) expect(g.position.z).toBeLessThan(-1.0);

    wheels!.dispose();
    expect(mesh.geometry).toBe(geom);
    geom.dispose();
    mat.dispose();
  });

  it('rolls a wheel by distance over radius, capped so it never seems to spin backwards', () => {
    expect(wheelSpinStep(0.1, 0.34)).toBeCloseTo(0.1 / 0.34, 6);
    expect(wheelSpinStep(5, 0.34)).toBe(0.48);
    expect(wheelSpinStep(-1, 0.34)).toBe(0);
  });
});
