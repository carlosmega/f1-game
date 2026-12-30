import { Effect, EffectAttribute } from 'postprocessing';
import * as THREE from 'three';

/**
 * What a TV camera does to the picture, in one pass.
 *
 * Motion blur as a film camera records it: whatever moves across the frame while the shutter is
 * open smears along its path. Travelling with a car, the car stays sharp and the road, the walls
 * and the trees streak past, which is most of what makes 300 km/h look like 300 km/h.
 *
 * Each pixel's path comes from its depth and the camera of the previous frame. Cars move on
 * their own, so pixels inside a car's box use the car's displacement instead of the ground's,
 * and background pixels never pick up colour from a car (no ghost around it).
 *
 * The same samples also give the shallow focus of a long lens (what is well in front of or behind
 * the car goes soft), and hot air over the asphalt bends the far end of the shot. `tvLens` says
 * how much of each the camera on air has.
 */

export const MAX_BLUR_CARS = 8;

const FRAGMENT = /* glsl */ `
uniform mat4 uInvProj;
uniform mat3 uCamRot;
uniform mat4 uPrevClip;
uniform vec3 uCarPos[${MAX_BLUR_CARS}];
uniform vec4 uCarMove[${MAX_BLUR_CARS}];
uniform vec2 uCarTilt[${MAX_BLUR_CARS}];
uniform int uCarCount;
uniform float uShutter;
uniform vec4 uLens; // focus distance, sharp depth around it, blur, height of the road
uniform vec2 uHeat; // strength, as a share of the picture's height, and time

vec3 mbPosition(const in vec2 at, const in float d) {
  vec4 v = uInvProj * vec4(vec3(at, d) * 2.0 - 1.0, 1.0);
  return uCamRot * (v.xyz / v.w);
}
// Index of the car a point belongs to, or -1. road is how clear the road under it is of cars:
// 1 out in the open, falling to 0 under one, where the shadow travels along with the car.
int mbCar(const in vec3 p, out float road) {
  road = 1.0;
  for (int i = 0; i < ${MAX_BLUR_CARS}; i++) {
    if (i >= uCarCount) break;
    vec3 d = p - uCarPos[i];
    vec2 h = uCarMove[i].xy;
    float along = dot(d.xz, h);
    float across = d.x * h.y - d.z * h.x;
    float lift = d.y - along * uCarTilt[i].x - across * uCarTilt[i].y;
    vec2 out2 = max(abs(vec2(along, across)) - vec2(2.3, 0.92), 0.0);
    if (lift > 1.1 || lift < -0.4) continue;
    if (lift > 0.035 && out2.x + out2.y == 0.0) return i;
    road = min(road, smoothstep(0.0, 1.4, length(out2)));
  }
  return -1;
}

// Bend of the light through hot air: slow cells that rise, with a finer ripple inside them.
vec2 mbHaze(const in vec2 at) {
  vec2 q = at * vec2(aspect, 1.0) * 46.0;
  float t = uHeat.y;
  float a = sin(q.x * 0.9 + 1.8 * sin(q.y * 0.6 - t * 4.1) + t * 1.3);
  float b = sin(q.y * 1.1 - t * 6.3 + 1.9 * sin(q.x * 0.7 + t * 1.7));
  float c = sin(q.x * 2.3 - q.y * 1.9 + t * 7.7);
  return vec2(a * 0.7 + c * 0.3, b * 0.5 + c * 0.2);
}

void mainImage(const in vec4 inputColor, const in vec2 uv, const in float depth, out vec4 outputColor) {
  outputColor = inputColor;
  if (uShutter < 0.0) return;
  vec2 from = uv;
  vec3 here = mbPosition(uv, depth);
  vec4 centre = inputColor;
  if (uHeat.x > 0.0) {
    // Only far away, and only in the layer of air right over the road.
    float far = smoothstep(45.0, 240.0, length(here));
    float low = exp(-max(0.0, here.y - uLens.w) * 0.35);
    float bend = uHeat.x * far * low;
    if (bend > 0.0001) {
      from = clamp(uv + mbHaze(uv) * bend * vec2(1.0 / aspect, 1.0), 0.001, 0.999);
      here = mbPosition(from, readDepth(from));
      centre = texture2D(inputBuffer, from);
      outputColor.rgb = centre.rgb;
    }
  }
  float road;
  int car = mbCar(here, road);
  vec3 before = here;
  if (car >= 0) before.xz -= uCarMove[car].zw;
  vec4 clip = uPrevClip * vec4(before, 1.0);
  vec2 path = clip.w <= 0.01 ? vec2(0.0) : (from - (clip.xy / clip.w * 0.5 + 0.5)) * uShutter;
  // The operator tracks the cars, so whatever slip is left on them is a lag, not speed.
  path *= car < 0 ? mix(0.3, 1.0, road) : 0.3;
  float reach = length(path * vec2(aspect, 1.0));
  path *= min(1.0, 0.042 / max(reach, 1e-5));
  // Circle of confusion of a thin lens, with a stretch around the focus kept sharp.
  float away = length(here);
  float soft = uLens.z * max(0.0, abs(away - uLens.x) - uLens.y) / max(away, 1.0);
  soft = min(soft, 0.008);
  if (reach < 0.0012 && soft < 0.0007) return;

  // Interleaved gradient noise hides the separate samples as fine grain.
  float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  vec3 sum = centre.rgb;
  float weight = 1.0;
  float unused;
  for (int i = 0; i < 9; i++) {
    float n = float(i) + jitter;
    float turn = n * 2.399963;
    vec2 disc = sqrt(n / 9.0) * soft * vec2(cos(turn) / aspect, sin(turn));
    vec2 at = from + path * (n / 9.0 - 0.5) + disc;
    if (at.x < 0.0 || at.x > 1.0 || at.y < 0.0 || at.y > 1.0) continue;
    if (car < 0 && uCarCount > 0 && mbCar(mbPosition(at, readDepth(at)), unused) >= 0) continue;
    sum += min(texture2D(inputBuffer, at).rgb, vec3(12.0));
    weight += 1.0;
  }
  outputColor.rgb = sum / weight;
}
`;

export interface LensSetting {
  focus: number;
  depth: number;
  blur: number;
  heat: number;
  roadY: number;
}

export interface BlurCar {
  x: number;
  y: number;
  z: number;
  heading: number;
  /** Drawn velocity, world units per rendered second. */
  vx: number;
  vz: number;
  /** Rise of the road per metre forwards and per metre to the car's +side. */
  climb: number;
  camber: number;
}

/** Time the shutter stays open (s). A touch longer than TV's, which reads better at 60 Hz. */
const SHUTTER_SEC = 1 / 70;

/** Angle hot air bends the light by (as the tangent), before the lens magnifies it. */
const HEAT_BEND = 0.00011;
/** On a long lens the bend would otherwise smear the car; TV pictures ripple, they do not melt. */
const HEAT_MAX = 0.0017;

/** Ripple of the picture, as a share of its height, on a lens of `fovDeg`. */
export function heatRipple(heat: number, fovDeg: number): number {
  const half = Math.tan((Math.max(1, fovDeg) * Math.PI) / 360);
  const ripple = Math.min(HEAT_MAX, HEAT_BEND / (2 * half)) * heat;
  // Too fine to see on a wide lens: skip the work.
  return ripple < 0.00025 ? 0 : ripple;
}

/** Share of the last frame's motion to smear, whatever the frame rate. */
export function shutterShare(frameSec: number): number {
  if (!(frameSec > 0)) return 0;
  return Math.min(1.2, SHUTTER_SEC / frameSec);
}

export class MotionBlurEffect extends Effect {
  private readonly prevProj = new THREE.Matrix4();
  private readonly prevRot = new THREE.Matrix4();
  private readonly prevPos = new THREE.Vector3();
  private readonly shift = new THREE.Matrix4();
  private hasPrev = false;

  constructor() {
    super('MotionBlurEffect', FRAGMENT, {
      // Samples the picture around each pixel, so it cannot be merged after another such effect.
      attributes: EffectAttribute.DEPTH | EffectAttribute.CONVOLUTION,
      uniforms: new Map<string, THREE.Uniform>([
        ['uInvProj', new THREE.Uniform(new THREE.Matrix4())],
        ['uCamRot', new THREE.Uniform(new THREE.Matrix3())],
        ['uPrevClip', new THREE.Uniform(new THREE.Matrix4())],
        ['uCarPos', new THREE.Uniform(Array.from({ length: MAX_BLUR_CARS }, () => new THREE.Vector3()))],
        ['uCarMove', new THREE.Uniform(Array.from({ length: MAX_BLUR_CARS }, () => new THREE.Vector4()))],
        ['uCarTilt', new THREE.Uniform(Array.from({ length: MAX_BLUR_CARS }, () => new THREE.Vector2()))],
        ['uCarCount', new THREE.Uniform(0)],
        ['uShutter', new THREE.Uniform(-1)],
        ['uLens', new THREE.Uniform(new THREE.Vector4(0, 0, 0, 0))],
        ['uHeat', new THREE.Uniform(new THREE.Vector2(0, 0))],
      ]),
    });
  }

  /** Call once per frame with the final camera. `cut` drops the blur across a change of shot. */
  track(camera: THREE.Camera, frameSec: number, cut: boolean, cars: Iterable<BlurCar>, lens: LensSetting): void {
    camera.updateMatrixWorld();
    const u = this.uniforms;
    const eye = camera.position;
    const still = !this.hasPrev || cut || frameSec > 0.2;
    u.get('uShutter')!.value = still ? 0 : shutterShare(frameSec);
    (u.get('uInvProj')!.value as THREE.Matrix4).copy(camera.projectionMatrixInverse);
    (u.get('uCamRot')!.value as THREE.Matrix3).setFromMatrix4(camera.matrixWorld);
    // Everything is relative to the current camera, which keeps the numbers small and precise.
    (u.get('uPrevClip')!.value as THREE.Matrix4)
      .multiplyMatrices(this.prevProj, this.prevRot)
      .multiply(
        this.shift.makeTranslation(eye.x - this.prevPos.x, eye.y - this.prevPos.y, eye.z - this.prevPos.z)
      );

    (u.get('uLens')!.value as THREE.Vector4).set(lens.focus, lens.depth, lens.blur, lens.roadY - eye.y);
    const heat = u.get('uHeat')!.value as THREE.Vector2;
    heat.x = camera instanceof THREE.PerspectiveCamera ? heatRipple(lens.heat, camera.fov) : 0;
    heat.y = (heat.y + Math.min(frameSec, 0.1)) % 1000;

    // The cars in the shot: a trackside lens may be watching them from the other end of a straight.
    const range = Math.max(130, lens.focus + 60);
    const pos = u.get('uCarPos')!.value as THREE.Vector3[];
    const move = u.get('uCarMove')!.value as THREE.Vector4[];
    const tilt = u.get('uCarTilt')!.value as THREE.Vector2[];
    const near: Array<{ car: BlurCar; d: number }> = [];
    for (const car of cars) {
      const d = (car.x - eye.x) ** 2 + (car.z - eye.z) ** 2;
      if (d > range * range) continue;
      // On a long lens the cars that matter are the ones around the focus, not the nearest.
      near.push({ car, d: lens.focus > 0 ? Math.abs(Math.sqrt(d) - lens.focus) : d });
    }
    near.sort((a, b) => a.d - b.d);
    const count = Math.min(MAX_BLUR_CARS, near.length);
    for (let i = 0; i < count; i++) {
      const { car } = near[i];
      pos[i].set(car.x - eye.x, car.y - eye.y, car.z - eye.z);
      move[i].set(Math.sin(car.heading), Math.cos(car.heading), car.vx * frameSec, car.vz * frameSec);
      tilt[i].set(car.climb, car.camber);
    }
    u.get('uCarCount')!.value = count;

    this.prevProj.copy(camera.projectionMatrix);
    this.prevRot.extractRotation(camera.matrixWorld).invert();
    this.prevPos.copy(eye);
    this.hasPrev = true;
  }
}
