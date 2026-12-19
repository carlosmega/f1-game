import { createEngineResources, createEngineVoice, type EngineResources, type EngineVoice } from './engineSynth';

/** Real speed of sound (m/s). */
const SOUND_MS = 343;
/** Engines heard at once: the nearest cars, the followed car always among them. */
export const MAX_ENGINE_VOICES = 6;
const MASTER_LEVEL = 0.8;

export interface AudibleCar {
  id: string;
  /** Drawn position and velocity, in world units (per rendered second). */
  x: number;
  y: number;
  z: number;
  vx: number;
  vz: number;
  /** Real road speed (m/s) and longitudinal acceleration (m/s²). */
  speedMs: number;
  longAccel: number;
  focus: boolean;
}

export interface AudioListenerPose {
  x: number;
  y: number;
  z: number;
  /** Camera velocity, world units per rendered second. */
  vx: number;
  vz: number;
  /** Camera's right-hand direction on the ground plane (unit length). */
  rightX: number;
  rightZ: number;
}

/** The cars worth a voice: the followed car first, then the nearest. */
export function pickAudibleCars(cars: readonly AudibleCar[], l: AudioListenerPose, max: number): AudibleCar[] {
  const d2 = (c: AudibleCar) => (c.x - l.x) ** 2 + (c.y - l.y) ** 2 + (c.z - l.z) ** 2;
  const sorted = [...cars].sort((a, b) => (a.focus === b.focus ? d2(a) - d2(b) : a.focus ? -1 : 1));
  return sorted.slice(0, max);
}

/**
 * Pitch factor from the motion of the car relative to the listener, in real m/s.
 * Positive radial speed (moving apart) lowers the pitch. Clamped as in slop-newyork.
 */
export function dopplerFactor(
  car: Pick<AudibleCar, 'x' | 'z' | 'vx' | 'vz'>,
  l: Pick<AudioListenerPose, 'x' | 'z' | 'vx' | 'vz'>,
  worldPerRealPerSecond: number
): number {
  const dx = car.x - l.x;
  const dz = car.z - l.z;
  const dist = Math.hypot(dx, dz);
  if (dist < 1e-3 || !(worldPerRealPerSecond > 0)) return 1;
  const radialWorld = ((car.vx - l.vx) * dx + (car.vz - l.vz) * dz) / dist;
  const radial = radialWorld / worldPerRealPerSecond;
  return Math.max(0.85, Math.min(1.18, SOUND_MS / (SOUND_MS + radial)));
}

/** Loudness by distance in real metres: close to 1 next to the car, fading smoothly. */
export function distanceGain(realMetres: number): number {
  return 1 / Math.pow(1 + Math.max(0, realMetres) / 14, 1.35);
}

/** Throttle estimate from acceleration: full on the power or holding speed, off on the brakes. */
export function throttleFromAccel(longAccel: number): number {
  return Math.max(0, Math.min(1, (longAccel + 7) / 5));
}

interface Slot {
  voice: EngineVoice;
  gain: GainNode;
  pan: StereoPannerNode;
  id: string | null;
}

/**
 * Engine sound for the race: a few procedural engine voices assigned to the cars nearest
 * the camera, each placed left/right and pitched by Doppler. The AudioContext is created
 * only after a user gesture (browser autoplay rules), and only when sound is enabled.
 */
export class EngineAudio {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private res: EngineResources | null = null;
  private slots: Slot[] = [];
  private enabled = false;

  setEnabled(on: boolean): void {
    this.enabled = on;
    if (!this.ctx || !this.master) return;
    const now = this.ctx.currentTime;
    this.master.gain.cancelScheduledValues(now);
    this.master.gain.setTargetAtTime(on ? MASTER_LEVEL : 0, now, 0.15);
    if (on) void this.ctx.resume();
  }

  /**
   * Call from a user gesture (click, key, touch) when sound is switched on: creates or
   * resumes the audio context. Before any gesture, browsers keep audio blocked.
   */
  unlock(): void {
    if (!this.ctx) {
      const Ctor =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return;
      this.ctx = new Ctor();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0;
      // A gentle limiter so a pack of cars passing together never clips.
      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -14;
      comp.ratio.value = 6;
      this.master.connect(comp).connect(this.ctx.destination);
      this.res = createEngineResources(this.ctx);
      for (let i = 0; i < MAX_ENGINE_VOICES; i++) {
        const voice = createEngineVoice(this.ctx, this.res, (i * 0.37) % 1);
        const gain = this.ctx.createGain();
        gain.gain.value = 0;
        const pan = this.ctx.createStereoPanner();
        voice.output.connect(gain).connect(pan).connect(this.master);
        this.slots.push({ voice, gain, pan, id: null });
      }
    }
    if (this.master) this.master.gain.value = 0;
    this.setEnabled(this.enabled);
    if (this.enabled) void this.ctx.resume();
  }

  get active(): boolean {
    return this.ctx !== null && this.ctx.state === 'running';
  }

  /**
   * @param worldPerReal world units per real metre
   * @param timeScale sim speed multiplier; sound plays at 1x and 2x only
   */
  update(
    cars: readonly AudibleCar[],
    listener: AudioListenerPose,
    worldPerReal: number,
    timeScale: number,
    running: boolean
  ): void {
    const ctx = this.ctx;
    const master = this.master;
    if (!ctx || !master || ctx.state !== 'running') return;
    const now = ctx.currentTime;
    const audible = running && this.enabled && timeScale > 0 && timeScale <= 2;
    master.gain.cancelScheduledValues(now);
    master.gain.setTargetAtTime(audible ? MASTER_LEVEL : 0, now, 0.2);
    if (!audible) return;

    const chosen = pickAudibleCars(cars, listener, this.slots.length);
    const chosenIds = new Set(chosen.map((c) => c.id));
    // Keep each car on the voice it already has, so its gear state carries on.
    for (const s of this.slots) if (s.id !== null && !chosenIds.has(s.id)) s.id = null;
    for (const car of chosen) {
      let slot = this.slots.find((s) => s.id === car.id);
      if (!slot) {
        slot = this.slots.find((s) => s.id === null);
        if (!slot) continue;
        slot.id = car.id;
      }
      const dx = car.x - listener.x;
      const dz = car.z - listener.z;
      const dist = Math.hypot(dx, dz, car.y - listener.y);
      const realDist = dist / Math.max(1e-6, worldPerReal);
      const doppler = dopplerFactor(car, listener, worldPerReal * Math.max(1, timeScale));
      slot.voice.update(car.speedMs, throttleFromAccel(car.longAccel), doppler, now);
      slot.gain.gain.setTargetAtTime(distanceGain(realDist) * (car.focus ? 1 : 0.8), now, 0.08);
      const side = dist > 1e-3 ? (dx * listener.rightX + dz * listener.rightZ) / dist : 0;
      slot.pan.pan.setTargetAtTime(Math.max(-0.85, Math.min(0.85, side)), now, 0.08);
    }
    for (const s of this.slots) {
      if (s.id === null) s.gain.gain.setTargetAtTime(0, now, 0.1);
    }
  }

  dispose(): void {
    for (const s of this.slots) {
      s.voice.dispose();
      s.gain.disconnect();
      s.pan.disconnect();
    }
    this.slots = [];
    if (this.ctx) void this.ctx.close();
    this.ctx = null;
    this.master = null;
  }
}
