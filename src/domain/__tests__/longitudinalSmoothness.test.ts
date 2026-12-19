import { describe, expect, it } from 'vitest';
import { CIRCUITS } from '../circuits/circuits';
import { createInitialRaceState, stepRaceSimulation } from '../race/raceSimulator';
import { SeededRNG } from '../rng';

/**
 * Cars must speed up and slow down like real cars: a pass, a tow or catching
 * another car eases the speed over a few tenths of a second, never stops it dead.
 * Measured on the distance each car actually covers, over 0.25 s windows.
 */
function harshShare(circuitId: string, seed: number, seconds: number) {
  const circuit = CIRCUITS.find((c) => c.id === circuitId)!;
  const lenReal = circuit.lengthKm * 1000;
  const state = createInitialRaceState({ circuitId, playerTeamId: 'redbull', seed, forceWeather: 'DRY' });
  state.status = 'RACING';
  const rng = new SeededRNG(seed);
  const dt = 0.05;
  const hist = new Map<string, number[]>();
  for (let t = 0; t < seconds; t += dt) {
    stepRaceSimulation(state, dt, rng);
    for (const c of state.cars) {
      let h = hist.get(c.driverId);
      if (!h) hist.set(c.driverId, (h = []));
      h.push(c.dnf || c.inPitLane || c.incident ? NaN : c.totalProgress * lenReal);
    }
  }
  const W = 5;
  let n = 0;
  let harsh = 0;
  for (const s of hist.values()) {
    // Skip the standing start and the first-lap Turn 1 funnel settling.
    for (let k = 2 * W + Math.round(25 / dt); k < s.length; k++) {
      const v1 = (s[k] - s[k - W]) / (W * dt);
      const v0 = (s[k - W] - s[k - 2 * W]) / (W * dt);
      if (!Number.isFinite(v1) || !Number.isFinite(v0)) continue;
      n++;
      // 5.5 g is beyond an F1 car's peak braking.
      if (Math.abs((v1 - v0) / (W * dt)) > 55) harsh++;
    }
  }
  return harsh / Math.max(1, n);
}

describe('longitudinal motion', () => {
  for (const id of ['mexico', 'monza', 'singapore']) {
    it(`${id}: no impossible surges or stops`, () => {
      // Before longitudinal inertia 2.5–4.3 % of samples were harsher than 5.5 g.
      expect(harshShare(id, 101, 90)).toBeLessThan(0.006);
    });
  }
});
