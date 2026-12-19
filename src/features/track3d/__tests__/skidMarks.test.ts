import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { createSkidMarks } from '../scene/skidMarks';

describe('skid marks', () => {
  it('joins a sliding wheel into one streak and starts over after a lift', () => {
    const s = createSkidMarks(50);
    for (let i = 0; i <= 10; i++) s.mark('a:fl', i * 0.5, 0, 0, 0.2, 1);
    expect(s.mesh.count).toBe(10);
    // Each segment spans the 0.5 step plus a small joint overlap, lying along +x.
    const m = new THREE.Matrix4();
    s.mesh.getMatrixAt(3, m);
    const pos = new THREE.Vector3();
    const scale = new THREE.Vector3();
    m.decompose(pos, new THREE.Quaternion(), scale);
    expect(pos.x).toBeCloseTo(1.75, 5);
    expect(scale.y).toBeCloseTo(0.6, 5);
    s.lift('a:fl');
    s.mark('a:fl', 20, 0, 0, 0.2, 1); // first point of a new streak: no segment yet
    expect(s.mesh.count).toBe(10);
  });

  it('never bridges a jump and recycles the oldest marks', () => {
    const s = createSkidMarks(8);
    s.mark('b', 0, 0, 0, 0.2, 1);
    s.mark('b', 50, 0, 0, 0.2, 1); // teleport: re-anchor, no 50-unit stripe
    expect(s.mesh.count).toBe(0);
    for (let i = 1; i <= 30; i++) s.mark('b', 50 + i, 0, 0, 0.2, 1);
    expect(s.mesh.count).toBe(8);
    s.clear();
    expect(s.mesh.count).toBe(0);
    expect(s.mesh.visible).toBe(false);
  });
});
