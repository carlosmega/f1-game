import { describe, expect, it } from 'vitest';
import { getCircuitById } from '../circuits/circuits';
import {
  applyEngineeringToRoster,
  awardPostRaceEngineeringResources,
  canAffordUpgrade,
  createDefaultEngineeringState,
  developUpgrade,
  recommendedWingForCircuit,
  simulateCarOnCircuit,
  updateCarSetup,
} from '../engineering/engineering';
import { createDefaultRoster, findTeam } from '../roster/roster';

describe('F1 Car Engineering R&D & Wind Tunnel Simulator', () => {
  it('starts with budget and FIA ATR wind tunnel hours and leaves default roster unchanged', () => {
    const state = createDefaultEngineeringState();
    expect(state.budgetM).toBeGreaterThanOrEqual(15);
    expect(state.windTunnelHours).toBeGreaterThanOrEqual(30);

    const roster = createDefaultRoster();
    const applied = applyEngineeringToRoster(roster, state, 'redbull', 'mexico');
    expect(applied).toBe(roster);
  });

  it('develops standard and Wind Tunnel Pro upgrades, deducts resources, and improves simulated lap time', () => {
    const roster = createDefaultRoster();
    const start = createDefaultEngineeringState();

    const baseSim = simulateCarOnCircuit({
      roster,
      playerTeamId: 'ferrari',
      circuitId: 'monza',
      engineering: start,
    });

    const afterStd = developUpgrade(start, 'floor', false, 1000);
    expect(afterStd.upgrades.floor.level).toBe(1);
    expect(afterStd.upgrades.floor.windTunnelBoosted).toBe(0);
    expect(afterStd.budgetM).toBeLessThan(start.budgetM);
    expect(afterStd.windTunnelHours).toBeLessThan(start.windTunnelHours);

    const afterPro = developUpgrade(start, 'floor', true, 2000);
    expect(afterPro.upgrades.floor.level).toBe(1);
    expect(afterPro.upgrades.floor.windTunnelBoosted).toBe(1);
    expect(afterPro.windTunnelHours).toBeLessThan(afterStd.windTunnelHours);

    const stdSim = simulateCarOnCircuit({
      roster,
      playerTeamId: 'ferrari',
      circuitId: 'monza',
      engineering: afterStd,
    });
    const proSim = simulateCarOnCircuit({
      roster,
      playerTeamId: 'ferrari',
      circuitId: 'monza',
      engineering: afterPro,
    });

    expect(stdSim.projectedLapTimeSec).toBeLessThan(baseSim.projectedLapTimeSec);
    // Wind Tunnel Pro (+25%) must beat Standard development
    expect(proSim.projectedLapTimeSec).toBeLessThan(stdSim.projectedLapTimeSec);

    // Upgraded roster actually improves the player's team pace in races
    const nextRoster = applyEngineeringToRoster(roster, afterPro, 'ferrari', 'monza');
    const baseFerrari = findTeam(roster, 'ferrari');
    const upgFerrari = findTeam(nextRoster, 'ferrari');
    expect(upgFerrari.carPaceDelta).toBeLessThan(baseFerrari.carPaceDelta);
  });

  it('rewards matching wing setup to circuit profile (low drag for Monza, high downforce for Monaco)', () => {
    const roster = createDefaultRoster();
    const base = createDefaultEngineeringState();

    expect(recommendedWingForCircuit(getCircuitById('monza'))).toBe(-2);
    expect(recommendedWingForCircuit(getCircuitById('monaco'))).toBe(2);

    const monzaOptimal = updateCarSetup(base, { wingSetup: -2 });
    const monzaMismatch = updateCarSetup(base, { wingSetup: 2 });

    const simOpt = simulateCarOnCircuit({
      roster,
      playerTeamId: 'mclaren',
      circuitId: 'monza',
      engineering: monzaOptimal,
    });
    const simBad = simulateCarOnCircuit({
      roster,
      playerTeamId: 'mclaren',
      circuitId: 'monza',
      engineering: monzaMismatch,
    });

    expect(simOpt.setupSuitability).toBe('OPTIMAL');
    expect(simBad.setupSuitability).toBe('MISMATCH');
    expect(simOpt.projectedLapTimeSec).toBeLessThan(simBad.projectedLapTimeSec);
    expect(simOpt.projectedTopSpeedKmh).toBeGreaterThan(simBad.projectedTopSpeedKmh);
  });

  it('enforces budget/wind-tunnel limits and awards post-race ATR resources on a sliding scale', () => {
    const broke = { ...createDefaultEngineeringState(), budgetM: 0.5, windTunnelHours: 2 };
    expect(canAffordUpgrade(broke, 'floor', false).ok).toBe(false);
    expect(developUpgrade(broke, 'floor', false)).toBe(broke);

    const podiumReward = awardPostRaceEngineeringResources(broke, [
      { position: 1, points: 25 },
      { position: 4, points: 12 },
    ]);
    const backmarkerReward = awardPostRaceEngineeringResources(broke, [
      { position: 15, points: 0 },
      { position: 18, points: 0 },
    ]);

    expect(podiumReward.earnedBudgetM).toBeGreaterThan(backmarkerReward.earnedBudgetM);
    // FIA ATR sliding scale: struggling teams get more wind tunnel hours to catch up
    expect(backmarkerReward.earnedWindTunnelHours).toBeGreaterThan(
      podiumReward.earnedWindTunnelHours
    );
  });
});
