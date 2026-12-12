import { describe, expect, it } from 'vitest';
import { runMonteCarloAnalysis } from '../strategy/monteCarlo';
import { applyDriverCommand, createInitialRaceState, stepRaceSimulation } from '../race/raceSimulator';
import { SeededRNG } from '../rng';
import type { RaceState } from '../types';

/**
 * Golden regression: a full race with a fixed seed must always produce the same result.
 * Any refactor that changes simulation behaviour (even by accident) breaks this snapshot.
 * If a behaviour change is intentional, update the snapshot with `npx vitest -u`.
 */
function fingerprint(state: RaceState) {
  return {
    status: state.status,
    currentLap: state.currentLap,
    elapsed: Number(state.elapsedTime.toFixed(2)),
    wetness: Number(state.trackWetness.toFixed(3)),
    events: state.events.length,
    classification: state.cars.map((c) => ({
      id: c.driverId,
      pos: c.position,
      lap: c.lap,
      time: Number(c.totalTime.toFixed(2)),
      pits: c.pitStops,
      tyre: c.compound,
      wear: Number(c.tyreWear.toFixed(2)),
      battery: Number(c.batteryPct.toFixed(2)),
      finished: c.finished,
      dnf: c.dnf,
    })),
  };
}

function runFullRace(circuitId: string, weather: 'DRY' | 'MIXED' | 'WET', seed: number) {
  const state = createInitialRaceState({
    circuitId,
    playerTeamId: 'redbull',
    seed,
    forceWeather: weather,
  });
  state.status = 'RACING';
  const rng = new SeededRNG(seed);
  const player = state.cars.find((c) => c.isPlayer)!;
  let pitted = false;
  for (let i = 0; i < 200_000 && state.status === 'RACING'; i++) {
    stepRaceSimulation(state, 0.25, rng);
    if (!pitted && state.currentLap >= 20) {
      applyDriverCommand(state, player.driverId, { pitRequested: true, nextCompound: 'HARD' });
      pitted = true;
    }
  }
  return state;
}

describe('golden regression', () => {
  it('Mexico dry race is deterministic', () => {
    const state = runFullRace('mexico', 'DRY', 2026);
    expect(state.status).toBe('FINISHED');
    expect(fingerprint(state)).toMatchSnapshot();
  });

  it('Spa mixed race is deterministic', () => {
    const state = runFullRace('spa', 'MIXED', 77);
    expect(fingerprint(state)).toMatchSnapshot();
  });

  it('Monte Carlo is deterministic for a given state', () => {
    const state = createInitialRaceState({
      circuitId: 'monza',
      playerTeamId: 'redbull',
      seed: 9,
      forceWeather: 'DRY',
    });
    state.status = 'RACING';
    const rng = new SeededRNG(9);
    for (let i = 0; i < 1200; i++) stepRaceSimulation(state, 0.25, rng);
    const player = state.cars.find((c) => c.isPlayer)!;
    const res = runMonteCarloAnalysis(state, player.driverId, 60);
    const { computeTimeMs: _t, ...deterministic } = res;
    expect(JSON.parse(JSON.stringify(deterministic))).toMatchSnapshot();
  });
});
