import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  extractSteerableFrontWheels,
  poseWheels,
  WHEEL_SPIN_MAX_STEP,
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

  it('rolls true at walking pace and never fast enough to look like it spins backwards', () => {
    // Slow: distance over radius.
    expect(wheelSpinStep(0.005, 0.34)).toBeCloseTo(0.005 / 0.34, 3);
    // Fast: stays under half the spoke pitch of a 10-spoke rim (18°), whatever the speed.
    const half10Spoke = (18 * Math.PI) / 180;
    for (const d of [0.2, 1, 5, 50]) {
      expect(wheelSpinStep(d, 0.34, 1)).toBeLessThan(half10Spoke);
      expect(wheelSpinStep(d, 0.34, 1)).toBeLessThanOrEqual(WHEEL_SPIN_MAX_STEP);
    }
    // Monotone in distance, and a faster car still shows a quicker wheel.
    expect(wheelSpinStep(0.05, 0.34)).toBeGreaterThan(wheelSpinStep(0.02, 0.34));
    expect(wheelSpinStep(5, 0.34, 1)).toBeGreaterThan(wheelSpinStep(5, 0.34, 0.3));
    expect(wheelSpinStep(-1, 0.34)).toBe(0);
    expect(wheelSpinStep(1, 0)).toBe(0);
  });

  it('keeps the wheels planted on the road while the body above them rolls', () => {
    const car = new THREE.Group(); // sprung body: gets pitch and roll
    const root = new THREE.Group();
    car.add(root);
    const flPivot = new THREE.Group();
    const frPivot = new THREE.Group();
    const rear = new THREE.Group();
    flPivot.position.set(-0.78, 0.33, 1.7);
    frPivot.position.set(0.78, 0.33, 1.7);
    rear.position.set(0.74, 0.33, -1.7);
    const flSpin = new THREE.Group();
    const frSpin = new THREE.Group();
    flPivot.add(flSpin);
    frPivot.add(frSpin);
    root.add(flPivot, frPivot, rear);
    const wheels = { flPivot, frPivot, spins: [flSpin, frSpin, rear] };

    car.position.set(10, 0, 5);
    const flat = new THREE.Matrix4().compose(car.position, new THREE.Quaternion(), new THREE.Vector3(1, 1, 1));
    car.updateMatrixWorld(true);
    const planted = new THREE.Vector3().setFromMatrixPosition(rear.matrixWorld);

    // Roll the body 4°: without the fix the wheel lifts with it.
    car.rotation.z = (4 * Math.PI) / 180;
    car.updateMatrixWorld(true);
    const lifted = new THREE.Vector3().setFromMatrixPosition(rear.matrixWorld);
    expect(Math.abs(lifted.y - planted.y)).toBeGreaterThan(0.03);

    const fix = flat.clone().multiply(car.matrixWorld.clone().invert());
    poseWheels(root, wheels, 0.1, 0.09, 1.2, fix);
    car.updateMatrixWorld(true);
    for (const holder of [rear, flPivot, frPivot]) {
      const p = new THREE.Vector3().setFromMatrixPosition(holder.matrixWorld);
      expect(p.y).toBeCloseTo(0.33, 5);
    }
    expect(new THREE.Vector3().setFromMatrixPosition(rear.matrixWorld).distanceTo(planted)).toBeLessThan(1e-5);
    // The axle stays level: the wheel's local X axis has no vertical component.
    const axle = new THREE.Vector3(1, 0, 0).transformDirection(rear.matrixWorld);
    expect(Math.abs(axle.y)).toBeLessThan(1e-5);
    // Steering and roll are still applied.
    expect(flPivot.rotation.y).toBe(0.1);
    expect(rear.rotation.x).toBe(1.2);

    // Dropping the fix hands the wheels back to the body.
    poseWheels(root, wheels, 0, 0, 0, null);
    car.updateMatrixWorld(true);
    expect(new THREE.Vector3().setFromMatrixPosition(rear.matrixWorld).distanceTo(lifted)).toBeLessThan(1e-5);
  });
});
