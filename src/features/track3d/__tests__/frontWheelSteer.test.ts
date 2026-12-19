import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  computeFrontWheelSteerAngles,
  extractSteerableFrontWheels,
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

  it('splits merged wheel geometry into FL and FR kingpin pivots and restores cleanly on dispose', () => {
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
    // Original mesh should retain only the 2 rear triangles (6 indices)
    expect(mesh.geometry.getIndex()?.count).toBe(6);

    wheels!.dispose();
    expect(mesh.geometry).toBe(geom);
    geom.dispose();
    mat.dispose();
  });
});
