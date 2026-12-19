import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  computeFrontWheelSteerAngles,
  extractSteerableFrontWheels,
  wheelSpinStep,
} from '../geometry/frontWheelSteer';

describe('frontWheelSteer', () => {
  it('computes bounded Ackermann steering angles with tighter inside wheel', () => {
    // Turning left (negative signedCurvature in track convention -> positive Y rotation)
    const left = computeFrontWheelSteerAngles(-0.015, 0.04);
    expect(left.flAngle).toBeGreaterThan(0);
    expect(left.frAngle).toBeGreaterThan(0);
    expect(left.flAngle).toBeGreaterThan(left.frAngle);

    // Turning right (positive signedCurvature -> negative Y rotation)
    const right = computeFrontWheelSteerAngles(0.015, -0.04);
    expect(right.flAngle).toBeLessThan(0);
    expect(right.frAngle).toBeLessThan(0);
    expect(Math.abs(right.frAngle)).toBeGreaterThan(Math.abs(right.flAngle));

    // Extreme curvature stays safely clamped
    const extreme = computeFrontWheelSteerAngles(0.2, -0.3);
    expect(Math.abs(extreme.flAngle)).toBeLessThanOrEqual(0.37);
    expect(Math.abs(extreme.frAngle)).toBeLessThanOrEqual(0.37);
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
