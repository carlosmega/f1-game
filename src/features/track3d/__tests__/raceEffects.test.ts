import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { wrapAround } from '../geometry/wrapAround';
import { heatRipple, MotionBlurEffect, shutterShare } from '../scene/MotionBlurEffect';
import { overcastAmount } from '../scene/overcast';
import { sprayStrength } from '../scene/tyreSpray';

describe('motion blur', () => {
  const wide = { focus: 0, depth: 6, blur: 0, heat: 0, roadY: 0 };
  const car = (x: number) => ({ x, y: 0, z: 0, heading: 0, vx: 0, vz: 60, climb: 0, camber: 0 });

  it('smears the same distance whatever the frame rate, and never more than a frame or so', () => {
    expect(shutterShare(1 / 60) / 60).toBeCloseTo(shutterShare(1 / 30) / 30, 5);
    expect(shutterShare(1 / 144)).toBeLessThanOrEqual(1.2);
    expect(shutterShare(0)).toBe(0);
  });

  it('is off on the first frame and across a cut', () => {
    const fx = new MotionBlurEffect();
    const cam = new THREE.PerspectiveCamera(40, 1.8, 0.5, 6400);
    const shutter = () => fx.uniforms.get('uShutter')!.value as number;
    fx.track(cam, 1 / 60, false, [], wide);
    expect(shutter()).toBe(0);
    cam.position.z += 1;
    fx.track(cam, 1 / 60, false, [], wide);
    expect(shutter()).toBeGreaterThan(0);
    fx.track(cam, 1 / 60, true, [], wide);
    expect(shutter()).toBe(0);
  });

  it('projects a still point to where the previous frame saw it, also far from the origin', () => {
    const fx = new MotionBlurEffect();
    const cam = new THREE.PerspectiveCamera(40, 1.8, 0.5, 6400);
    cam.position.set(900, 2, -700);
    cam.updateMatrixWorld();
    const point = new THREE.Vector3(903, 1, -730);
    const seen = point.clone().project(cam);
    fx.track(cam, 1 / 60, false, [], wide);
    cam.position.z -= 1.4;
    cam.rotation.y = 0.02;
    fx.track(cam, 1 / 60, false, [], wide);
    const rel = point.clone().sub(cam.position);
    const clip = new THREE.Vector4(rel.x, rel.y, rel.z, 1).applyMatrix4(
      fx.uniforms.get('uPrevClip')!.value as THREE.Matrix4
    );
    expect(clip.x / clip.w).toBeCloseTo(seen.x, 4);
    expect(clip.y / clip.w).toBeCloseTo(seen.y, 4);
  });

  it('tracks only the nearest cars', () => {
    const fx = new MotionBlurEffect();
    const cam = new THREE.PerspectiveCamera();
    fx.track(cam, 1 / 60, false, [500, 40, 30, 20, 10, 5, 60, 70, 80, 90].map(car), wide);
    expect(fx.uniforms.get('uCarCount')!.value).toBe(8);
    expect((fx.uniforms.get('uCarPos')!.value as THREE.Vector3[])[0].x).toBe(5);
  });

  it('keeps the filmed car on a long lens, however far it is and whoever passes in between', () => {
    const fx = new MotionBlurEffect();
    const cam = new THREE.PerspectiveCamera(4);
    const between = [5, 10, 15, 20, 25, 30, 35, 40, 45];
    fx.track(cam, 1 / 60, false, [...between, 180].map(car), { ...wide, focus: 180 });
    expect((fx.uniforms.get('uCarPos')!.value as THREE.Vector3[])[0].x).toBe(180);
  });

  it('shows hot air only through a long lens, and never enough to melt the car', () => {
    expect(heatRipple(1, 60)).toBe(0);
    expect(heatRipple(0, 4)).toBe(0);
    expect(heatRipple(1, 4)).toBeGreaterThan(0.0005);
    expect(heatRipple(1, 0.5)).toBeLessThan(0.002);
  });
});

describe('rain', () => {
  it('raises spray only from a wet track and a moving car', () => {
    expect(sprayStrength(0, 300)).toBe(0);
    expect(sprayStrength(0.9, 20)).toBe(0);
    expect(sprayStrength(0.9, 300)).toBeGreaterThan(sprayStrength(0.9, 120));
    expect(sprayStrength(1, 350)).toBeLessThanOrEqual(1);
  });

  it('closes the sky as the track gets wet', () => {
    expect(overcastAmount(0)).toBe(0);
    expect(overcastAmount(0.25)).toBeGreaterThan(0);
    expect(overcastAmount(0.8)).toBe(1);
  });

  it('keeps the shower around the camera', () => {
    for (const centre of [-912.3, 0, 77.7, 1500]) {
      const x = wrapAround(12.5, centre, 30);
      expect(Math.abs(x - centre)).toBeLessThanOrEqual(15);
      expect(Math.abs((x - 12.5) / 30 - Math.round((x - 12.5) / 30))).toBeLessThan(1e-9);
    }
  });
});
