/**
 * Short musical cues for the moments worth a reaction. Synthesised on the spot, so they cost no
 * download, and quiet enough to sit over the engines.
 */
export type Cue = 'good' | 'bad' | 'great';

/** Notes as [frequency Hz, start s, length s]. */
const NOTES: Record<Cue, ReadonlyArray<readonly [number, number, number]>> = {
  good: [
    [587, 0, 0.1],
    [880, 0.1, 0.22],
  ],
  great: [
    [587, 0, 0.1],
    [740, 0.1, 0.1],
    [880, 0.2, 0.1],
    [1175, 0.3, 0.4],
  ],
  bad: [
    [330, 0, 0.16],
    [247, 0.15, 0.32],
  ],
};

let ctx: AudioContext | null = null;

export function playCue(cue: Cue): void {
  if (typeof window === 'undefined' || typeof window.AudioContext !== 'function') return;
  try {
    ctx ??= new AudioContext();
    if (ctx.state === 'suspended') void ctx.resume().catch(() => {});
    const t0 = ctx.currentTime + 0.02;
    for (const [freq, at, length] of NOTES[cue]) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0, t0 + at);
      gain.gain.linearRampToValueAtTime(0.13, t0 + at + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0008, t0 + at + length);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t0 + at);
      osc.stop(t0 + at + length + 0.03);
    }
  } catch {
    // A browser that refuses to play sound is no reason to stop the race.
  }
}
