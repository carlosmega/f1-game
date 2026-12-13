import { describe, expect, it } from 'vitest';
import { evaluateEngineerAdvice } from '../race/engineerAdvisor';
import { createInitialRaceState } from '../race/raceSimulator';

describe('Live Race Engineer Rookie Advisor', () => {
  it('reassures the player during a pit stop that position loss is temporary', () => {
    const state = createInitialRaceState({
      circuitId: 'mexico',
      playerTeamId: 'redbull',
      seed: 101,
      forceWeather: 'DRY',
    });
    state.status = 'RACING';
    const player = state.cars.find((c) => c.isPlayer)!;
    player.inPitLane = true;

    const advice = evaluateEngineerAdvice(state, player.driverId)!;
    expect(advice.id).toBe('in-pit-reassure');
    expect(advice.severity).toBe('info');
  });

  it('warns urgently with 1-click box fix when raining on slick tyres', () => {
    const state = createInitialRaceState({
      circuitId: 'spa',
      playerTeamId: 'redbull',
      seed: 102,
      forceWeather: 'DRY',
    });
    state.status = 'RACING';
    state.trackWetness = 35;
    const player = state.cars.find((c) => c.isPlayer)!;
    player.compound = 'MEDIUM';

    const advice = evaluateEngineerAdvice(state, player.driverId)!;
    expect(advice.id).toBe('wrong-tyre-wet');
    expect(advice.severity).toBe('critical');
    expect(advice.actionPatch).toEqual({ nextCompound: 'INTER', pitRequested: true });
  });

  it('detects imminent tyre cliff and recommends pitting before dropping places', () => {
    const state = createInitialRaceState({
      circuitId: 'silverstone',
      playerTeamId: 'ferrari',
      seed: 103,
      forceWeather: 'DRY',
    });
    state.status = 'RACING';
    const player = state.cars.find((c) => c.isPlayer)!;
    player.compound = 'SOFT';
    player.tyreWear = 68; // past 66% soft cliff

    const advice = evaluateEngineerAdvice(state, player.driverId)!;
    expect(advice.id).toBe('tyre-cliff');
    expect(advice.severity).toBe('critical');
    expect(advice.actionPatch?.pitRequested).toBe(true);
  });

  it('flags overheating tyres and offers a 1-click switch to CONSERVE pace', () => {
    const state = createInitialRaceState({
      circuitId: 'mexico',
      playerTeamId: 'mclaren',
      seed: 104,
      forceWeather: 'DRY',
    });
    state.status = 'RACING';
    const player = state.cars.find((c) => c.isPlayer)!;
    player.compound = 'MEDIUM';
    player.tyreTemp = 115; // > 108°C max
    player.strategy.paceMode = 'ATTACK';

    const advice = evaluateEngineerAdvice(state, player.driverId)!;
    expect(advice.id).toBe('tyre-overheat');
    expect(advice.actionPatch).toEqual({ paceMode: 'CONSERVE' });
  });

  it('highlights cheap pit-stop opportunity under Safety Car and Override attack window', () => {
    const state = createInitialRaceState({
      circuitId: 'monza',
      playerTeamId: 'redbull',
      seed: 105,
      forceWeather: 'DRY',
    });
    state.status = 'RACING';
    const player = state.cars.find((c) => c.isPlayer)!;
    player.tyreWear = 35;
    state.flag = 'SC';

    const scAdvice = evaluateEngineerAdvice(state, player.driverId)!;
    expect(scAdvice.id).toBe('sc-free-stop');
    expect(scAdvice.severity).toBe('opportunity');
    expect(scAdvice.actionPatch?.pitRequested).toBe(true);

    // Under green with override available
    state.flag = 'GREEN';
    player.tyreWear = 10;
    player.overrideAvailable = true;
    player.batteryPct = 70;
    const ovrAdvice = evaluateEngineerAdvice(state, player.driverId)!;
    expect(ovrAdvice.id).toBe('override-ready');
    expect(ovrAdvice.actionPatch).toEqual({ overrideArmed: true });
  });
});
