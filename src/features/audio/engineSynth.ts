/**
 * Procedural F1 engine voice, synthesised with the Web Audio API (no sound files).
 *
 * Adapted from the combustion synthesis in slop-newyork's `js/audio-synthesis.js`
 * (© 2026 Mr.doob, MIT licence: https://github.com/mrdoob/slop-newyork), retuned
 * for a 1.6 L V6 turbo hybrid revving to ~12,000 rpm with an 8-speed gearbox.
 *
 * Each engine pulse is written into a loop buffer at a fixed reference rpm; playback
 * rate then follows the live rpm. Two banks (4,000 and 10,000 rpm) are crossfaded with
 * equal power so pulses keep their shape across the rev range instead of turning into a
 * thin buzz. A gearbox couples rpm to road speed, with fast F1 shifts and a short
 * ignition cut on upshifts, which is what makes acceleration audible.
 */

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

function randomSequence(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function normalizeLoop(buffer: AudioBuffer, rms: number, ceiling = 0.9): AudioBuffer {
  const data = buffer.getChannelData(0);
  let mean = 0;
  for (let i = 0; i < data.length; i++) mean += data[i];
  mean /= data.length;
  let energy = 0;
  let peak = 0;
  for (let i = 0; i < data.length; i++) {
    data[i] -= mean;
    energy += data[i] * data[i];
    peak = Math.max(peak, Math.abs(data[i]));
  }
  const scale = Math.min(
    ceiling / Math.max(peak, 0.0001),
    rms / Math.max(Math.sqrt(energy / data.length), 0.0001)
  );
  for (let i = 0; i < data.length; i++) data[i] *= scale;
  return buffer;
}

export const F1_ENGINE = {
  cylinders: 6,
  idleRpm: 4200,
  limiterRpm: 12000,
  referenceRpm: 4000,
  highReferenceRpm: 10000,
  /** rpm per m/s of road speed in each gear: 1st tops out near 95 km/h, 8th near 340 km/h. */
  ratios: [440, 340, 275, 228, 192, 165, 143, 126],
} as const;

export interface EngineResources {
  exhaust: AudioBuffer;
  highExhaust: AudioBuffer;
  mechanical: AudioBuffer;
  noise: AudioBuffer;
}

/** Build the shared loop buffers once per AudioContext (a few hundred ms of samples). */
export function createEngineResources(ctx: BaseAudioContext, seed = 0x46315636): EngineResources {
  const rate = ctx.sampleRate;
  const { cylinders, referenceRpm, highReferenceRpm } = F1_ENGINE;
  const cycles = 20; // twenty full four-stroke cycles, so the loop never sounds like one repeated wave
  const random = randomSequence(seed);
  const cylinderStrength = Array.from({ length: cylinders }, () => 0.85 + random() * 0.3);
  const cylinderDelay = Array.from({ length: cylinders }, () => (random() - 0.5) * 0.03);
  // A short, hard exhaust: higher resonance and faster decay than a road car.
  const resonance = 235 * (0.97 + random() * 0.06);
  const duration = Math.round(rate * 0.03);
  const mechanical = ctx.createBuffer(1, Math.round(((cycles * 120) / referenceRpm) * rate), rate);

  const exhaustBuffer = (rpm: number, clatter: Float32Array | null) => {
    const length = Math.round(((cycles * 120) / rpm) * rate);
    const buffer = ctx.createBuffer(1, length, rate);
    const pressure = buffer.getChannelData(0);
    const interval = length / (cycles * cylinders);
    const timing = randomSequence(seed);
    const noise = randomSequence(seed ^ 0x65786861);
    for (let firing = 0; firing < cycles * cylinders; firing++) {
      const cyl = firing % cylinders;
      let index = Math.round((firing + cylinderDelay[cyl] + (timing() - 0.5) * 0.01) * interval);
      index = (index + length) % length;
      const strength = cylinderStrength[cyl] * (0.93 + timing() * 0.14);
      const decay = 0.0075 * (0.95 + timing() * 0.1);
      let lowNoise = 0;
      for (let i = 0; i < duration; i++) {
        const t = i / rate;
        const white = noise() * 2 - 1;
        lowNoise += (white - lowNoise) * 0.22;
        const attack = 1 - Math.exp(-t / 0.0004);
        const tail = Math.exp(-t / decay);
        const release = Math.exp(-t / 0.0014) - 0.34 * Math.exp(-t / 0.006);
        const body = Math.sin(2 * Math.PI * resonance * t) * tail * 0.32;
        pressure[index] += strength * attack * (release + body + lowNoise * tail * 0.3);
        if (clatter) {
          const valveT = Math.max(0, t - 0.005);
          const valve =
            t > 0.005 ? Math.exp(-valveT / 0.001) * (white * 0.65 + Math.sin(valveT * 18000) * 0.12) : 0;
          clatter[index] += strength * (white * attack * Math.exp(-t / 0.0016) + valve * 0.3);
        }
        if (++index === length) index = 0;
      }
    }
    return normalizeLoop(buffer, 0.3);
  };

  const noise = ctx.createBuffer(1, Math.round(rate * 2), rate);
  const samples = noise.getChannelData(0);
  const rnd = randomSequence(0x6e796361);
  for (let i = 0; i < samples.length; i++) samples[i] = rnd() * 2 - 1;
  // Low-pass the noise twice around the loop so the wrap point is seamless.
  const k = Math.exp((-2 * Math.PI * 7000) / rate);
  for (let pass = 0; pass < 2; pass++) {
    let prev = 0;
    for (let i = 0; i < samples.length; i++) prev += (samples[i] - prev) * (1 - k);
    for (let i = 0; i < samples.length; i++) {
      prev += (samples[i] - prev) * (1 - k);
      samples[i] = prev;
    }
  }
  normalizeLoop(noise, 0.3, 0.95);

  return {
    exhaust: exhaustBuffer(referenceRpm, mechanical.getChannelData(0)),
    highExhaust: exhaustBuffer(highReferenceRpm, null),
    mechanical: normalizeLoop(mechanical, 0.16, 0.85),
    noise,
  };
}

/** Pure gearbox/rpm model, separated from Web Audio so it can be tested. */
export class F1Gearbox {
  gear = 0;
  rpm: number = F1_ENGINE.idleRpm;
  throttle = 0;
  private gearLockUntil = 0;
  private cutUntil = 0;
  private started = false;

  /** @returns true while the ignition is cut for an upshift. */
  step(speedMs: number, load: number, now: number, dt: number): { upshift: boolean; cut: boolean } {
    const { ratios, idleRpm, limiterRpm } = F1_ENGINE;
    const first = !this.started;
    this.started = true;
    this.throttle = first
      ? load
      : this.throttle + (load - this.throttle) * (1 - Math.exp(-dt / (load > this.throttle ? 0.06 : 0.1)));
    const shiftRpm = 10600 + this.throttle * 1100;
    let upshift = false;
    if (speedMs < 1) {
      this.gear = 0;
      this.gearLockUntil = 0;
    } else if (first) {
      while (this.gear < ratios.length - 1 && speedMs * ratios[this.gear] > shiftRpm) this.gear++;
    } else if (now >= this.gearLockUntil) {
      const old = this.gear;
      const wheelRpm = speedMs * ratios[this.gear];
      if (this.gear < ratios.length - 1 && wheelRpm > shiftRpm) this.gear++;
      // F1 drivers downshift through the braking zone and keep revs high.
      else if (this.gear > 0 && speedMs * ratios[this.gear - 1] < shiftRpm * 0.93 && wheelRpm < 9800) this.gear--;
      if (this.gear !== old) {
        this.gearLockUntil = now + 0.14;
        upshift = this.gear > old;
        if (upshift) this.cutUntil = now + 0.045;
      }
    }
    // A little clutch slip off the line; otherwise rpm is locked to the wheels.
    const slip = this.throttle * 2500 * Math.max(0, 1 - speedMs / 12);
    const target = clamp(Math.max(idleRpm, speedMs * ratios[this.gear]) + slip, idleRpm, limiterRpm);
    this.rpm =
      first || upshift
        ? target
        : this.rpm + (target - this.rpm) * (1 - Math.exp(-dt / (target > this.rpm ? 0.05 : 0.04)));
    return { upshift, cut: now < this.cutUntil };
  }
}

/** Ease an AudioParam toward a value, skipping updates that would not be heard. */
function smoother(param: AudioParam, tc: number, epsilon: number) {
  let target = Number.NaN;
  return (value: number, now: number, timeConstant = tc) => {
    if (Math.abs(value - target) < epsilon) return;
    param.cancelScheduledValues(now);
    if (Number.isNaN(target)) param.setValueAtTime(value, now);
    else param.setTargetAtTime(value, now, timeConstant);
    target = value;
  };
}

export interface EngineVoice {
  /** Mono output of this engine; connect it to a panner/gain chain. */
  output: GainNode;
  /**
   * @param speedMs real road speed (m/s)
   * @param load 0 (lift/brake) .. 1 (full throttle)
   * @param doppler pitch factor from relative motion (1 = none)
   */
  update(speedMs: number, load: number, doppler: number, now: number): void;
  dispose(): void;
}

export function createEngineVoice(
  ctx: AudioContext,
  res: EngineResources,
  variation = 0.5
): EngineVoice {
  const nodes: AudioNode[] = [];
  const sources: AudioBufferSourceNode[] = [];
  const own = <T extends AudioNode>(n: T) => {
    nodes.push(n);
    return n;
  };
  const gain = (v = 0) => {
    const g = own(ctx.createGain());
    g.gain.value = v;
    return g;
  };
  const filter = (type: BiquadFilterType, freq: number, q = 0.7) => {
    const f = own(ctx.createBiquadFilter());
    f.type = type;
    f.frequency.value = Math.min(freq, ctx.sampleRate * 0.45);
    f.Q.value = q;
    return f;
  };
  const loop = (buffer: AudioBuffer) => {
    const s = own(ctx.createBufferSource());
    s.buffer = buffer;
    s.loop = true;
    sources.push(s);
    return s;
  };

  const output = gain(1);
  const bankRatio = res.highExhaust.duration / res.exhaust.duration;
  const exhaust = loop(res.exhaust);
  const highExhaust = loop(res.highExhaust);
  const lowBank = gain(1);
  const highBank = gain(0);
  const exhaustFilter = filter('lowpass', 1800, 0.8);
  const exhaustGain = gain(0);
  exhaust.connect(lowBank).connect(exhaustFilter);
  highExhaust.connect(highBank).connect(exhaustFilter);
  exhaustFilter.connect(exhaustGain).connect(output);

  const mech = loop(res.mechanical);
  const mechFilter = filter('bandpass', 2600, 0.5);
  const mechGain = gain(0);
  mech.connect(mechFilter).connect(mechGain).connect(output);

  // Turbo whistle: a faint sine that rises with boost.
  const turbo = own(ctx.createOscillator());
  turbo.type = 'sine';
  turbo.frequency.value = 2500;
  const turboGain = gain(0);
  turbo.connect(turboGain).connect(output);

  const road = loop(res.noise);
  const roadHp = filter('highpass', 140, 0.5);
  const roadLp = filter('lowpass', 1600, 0.5);
  const roadGain = gain(0);
  road.connect(roadHp).connect(roadLp).connect(roadGain).connect(output);

  const exhaustRate = smoother(exhaust.playbackRate, 0.025, 0.0005);
  const highRate = smoother(highExhaust.playbackRate, 0.025, 0.0005);
  const lowLevel = smoother(lowBank.gain, 0.05, 0.0005);
  const highLevel = smoother(highBank.gain, 0.05, 0.0005);
  const mechRate = smoother(mech.playbackRate, 0.025, 0.0005);
  const cutoff = smoother(exhaustFilter.frequency, 0.04, 2);
  const exhaustLevel = smoother(exhaustGain.gain, 0.03, 0.0005);
  const mechLevel = smoother(mechGain.gain, 0.06, 0.0005);
  const turboFreq = smoother(turbo.frequency, 0.15, 2);
  const turboLevel = smoother(turboGain.gain, 0.12, 0.0002);
  const roadLevel = smoother(roadGain.gain, 0.2, 0.0005);

  const now0 = ctx.currentTime;
  // Start every loop at once so both exhaust banks keep their firing phases in step.
  for (const s of sources) s.start(now0);
  turbo.start(now0);

  const box = new F1Gearbox();
  let prevT = -1;
  const pitchVar = 0.97 + variation * 0.06;

  return {
    output,
    update(speedMs, load, doppler, now) {
      const dt = prevT < 0 ? 0.05 : clamp(now - prevT, 0, 0.5);
      prevT = now;
      const { cut } = box.step(speedMs, load, now, dt);
      const rpm = box.rpm;
      const pitch = pitchVar * doppler;
      const rateLow = (rpm / F1_ENGINE.referenceRpm) * pitch;
      exhaustRate(rateLow, now);
      // The high bank was written at highReferenceRpm: its rate is rpm / highReferenceRpm.
      highRate(rateLow * bankRatio, now);
      const bank = clamp(
        (rpm - F1_ENGINE.referenceRpm) / (F1_ENGINE.highReferenceRpm - F1_ENGINE.referenceRpm),
        0,
        1
      );
      const blend = bank * bank * (3 - 2 * bank);
      lowLevel(Math.cos((blend * Math.PI) / 2), now);
      highLevel(Math.sin((blend * Math.PI) / 2), now);
      mechRate(rateLow, now);
      const effort = cut ? 0.05 : Math.min(1, box.throttle + 0.1);
      cutoff(900 + rpm * 0.32 + effort * 2400, now, cut ? 0.01 : 0.04);
      exhaustLevel(0.12 + effort * 0.3, now, cut ? 0.01 : 0.03);
      mechLevel(0.03 + (rpm / F1_ENGINE.limiterRpm) * 0.06, now);
      turboFreq((2200 + rpm * 0.38) * doppler, now);
      turboLevel(box.throttle * (rpm / F1_ENGINE.limiterRpm) * 0.018, now);
      roadLevel(Math.min(1, speedMs / 90) * 0.08, now);
    },
    dispose() {
      for (const s of sources) {
        try {
          s.stop();
        } catch {
          /* already stopped */
        }
      }
      try {
        turbo.stop();
      } catch {
        /* already stopped */
      }
      for (const n of nodes) n.disconnect();
    },
  };
}
