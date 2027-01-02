import { BlendFunction, Effect } from 'postprocessing';
import * as THREE from 'three';

/**
 * The grade of a broadcast camera: a touch of contrast and colour over the tone-mapped picture.
 *
 * It replaces the stock brightness/contrast and hue/saturation pair because those push the
 * darkest pixels (tyres, the shadow under a car) below zero. The conversion between colour
 * spaces that follows raises them to a power, and a negative number there has no result: some
 * GPUs, iPhones among them, paint it pure white. Here nothing ever leaves 0..1, and the toe of
 * the curve keeps a little of the detail of black rubber instead of crushing it.
 */
export const GRADE = { brightness: -0.012, contrast: 0.09, saturation: 0.03, toe: 0.4 } as const;

/** The curve of one channel (sRGB, 0..1), as the shader applies it. */
export function gradeCurve(v: number, g: typeof GRADE = GRADE): number {
  const c = Math.max(0, v);
  return Math.min(1, Math.max((c + g.brightness - 0.5) / (1 - g.contrast) + 0.5, c * g.toe));
}

const FRAGMENT = /* glsl */ `
uniform vec4 uGrade; // brightness, contrast, saturation, toe

void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
  vec3 c = max(inputColor.rgb, vec3(0.0));
  c = max((c + uGrade.x - 0.5) / (1.0 - uGrade.y) + 0.5, c * uGrade.w);
  float mean = (c.r + c.g + c.b) / 3.0;
  c += (c - mean) * uGrade.z;
  outputColor = vec4(clamp(c, 0.0, 1.0), inputColor.a);
}
`;

export class GradeEffect extends Effect {
  constructor() {
    super('GradeEffect', FRAGMENT, {
      blendFunction: BlendFunction.SRC,
      uniforms: new Map([
        ['uGrade', new THREE.Uniform(new THREE.Vector4(GRADE.brightness, GRADE.contrast, GRADE.saturation, GRADE.toe))],
      ]),
    });
    // The curve is meant for display values, as the stock effects were.
    this.inputColorSpace = THREE.SRGBColorSpace;
  }
}
