import { describe, expect, it } from 'vitest';
import { GRADE, GradeEffect, gradeCurve } from '../scene/GradeEffect';

describe('broadcast grade', () => {
  it('never leaves 0..1: a negative colour shows as white on some phones', () => {
    for (const v of [-0.2, -1e-6, 0, 1e-6, 0.01, 0.03, 0.05, 0.5, 0.99, 1, 4]) {
      expect(gradeCurve(v)).toBeGreaterThanOrEqual(0);
      expect(gradeCurve(v)).toBeLessThanOrEqual(1);
    }
  });

  it('keeps dark tones apart and rises all the way', () => {
    let last = gradeCurve(0);
    for (let v = 0.002; v <= 0.9; v += 0.002) {
      const g = gradeCurve(v);
      expect(g).toBeGreaterThan(last);
      last = g;
    }
  });

  it('leaves the middle of the range as the contrast asks', () => {
    expect(gradeCurve(0.5)).toBeCloseTo(0.5 + GRADE.brightness / (1 - GRADE.contrast), 6);
  });

  it('grades display values, and hands the shader the same numbers', () => {
    const fx = new GradeEffect();
    expect((fx as unknown as { inputColorSpace: string }).inputColorSpace).toBe('srgb');
    expect((fx.uniforms.get('uGrade')!.value as { w: number }).w).toBe(GRADE.toe);
  });
});
