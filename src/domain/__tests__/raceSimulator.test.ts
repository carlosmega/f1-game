import { describe, expect, it } from 'vitest';
import { runMonteCarloAnalysis } from '../strategy/monteCarlo';
import {
  applyDriverCommand,
  createInitialRaceState,
  stepRaceSimulation,
  triggerManualSafetyCar,
} from '../race/raceSimulator';
import { SeededRNG } from '../rng';

describe('Race Simulator & Monte Carlo Predictor', () => {
  it('simulates multi-lap 20-car race progression, telemetry capture, pit stops, and Safety Car', () => {
    const state = createInitialRaceState({
      circuitId: 'mexico',
      playerTeamId: 'mclaren',
      seed: 2026,
      forceWeather: 'DRY',
    });
    state.status = 'RACING';
    const rng = new SeededRNG(2026);

    const playerCar = state.cars.find((c) => c.isPlayer)!;
    applyDriverCommand(state, playerCar.driverId, {
      pitRequested: true,
      nextCompound: 'HARD',
    });

    // Advance ~165 seconds (~2 laps)
    for (let i = 0; i < 660; i++) {
      stepRaceSimulation(state, 0.25, rng);
    }

    expect(state.cars).toHaveLength(20);
    expect(state.currentLap).toBeGreaterThanOrEqual(2);
    expect(playerCar.pitStops).toBeGreaterThanOrEqual(1);
    expect(playerCar.compound).toBe('HARD');
    expect(playerCar.telemetry.length).toBeGreaterThanOrEqual(1);

    // Pit exit projections must be computed for player drivers
    expect(state.pitProjections[playerCar.driverId]).toBeDefined();
    expect(state.pitProjections[playerCar.driverId].predictedPosition).toBeGreaterThanOrEqual(1);
    expect(state.pitProjections[playerCar.driverId].predictedPosition).toBeLessThanOrEqual(20);

    // Manual Safety Car lowers estimated pit loss significantly (ensure GREEN baseline if an early crash triggered SC)
    if (state.flag !== 'GREEN') {
      state.flag = 'GREEN';
      state.scLapsRemaining = 0;
      stepRaceSimulation(state, 0.25, rng);
    }
    const greenPitLoss = state.pitProjections[playerCar.driverId].estimatedPitLossSec;
    triggerManualSafetyCar(state, 'SC');
    stepRaceSimulation(state, 0.25, rng);
    const scPitLoss = state.pitProjections[playerCar.driverId].estimatedPitLossSec;
    expect(scPitLoss).toBeLessThan(greenPitLoss * 0.65);
  });

  it('runs Monte Carlo strategy analysis fast and recommends wet tyres during rain', () => {
    const dryState = createInitialRaceState({
      circuitId: 'silverstone',
      playerTeamId: 'ferrari',
      seed: 99,
      forceWeather: 'DRY',
    });
    dryState.status = 'RACING';
    const player = dryState.cars.find((c) => c.isPlayer)!;

    const mcDry = runMonteCarloAnalysis(dryState, player.driverId, 180);
    expect(mcDry.lapScores.length).toBeGreaterThan(2);
    expect(mcDry.optimalPitLap).toBeGreaterThanOrEqual(dryState.currentLap + 1);
    expect(mcDry.pitWindowStart).toBeLessThanOrEqual(mcDry.pitWindowEnd);
    expect(mcDry.undercutProbability).toBeGreaterThanOrEqual(0);
    expect(mcDry.undercutProbability).toBeLessThanOrEqual(100);
    expect(['SOFT', 'MEDIUM', 'HARD']).toContain(mcDry.recommendedCompound);

    // Wet scenario should recommend INTER or WET
    const wetState = createInitialRaceState({
      circuitId: 'spa',
      playerTeamId: 'ferrari',
      seed: 100,
      forceWeather: 'WET',
    });
    wetState.status = 'RACING';
    const wetPlayer = wetState.cars.find((c) => c.isPlayer)!;
    const mcWet = runMonteCarloAnalysis(wetState, wetPlayer.driverId, 180);
    expect(['INTER', 'WET']).toContain(mcWet.recommendedCompound);
  });
});
