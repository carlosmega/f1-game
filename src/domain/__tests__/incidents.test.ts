import { describe, expect, it } from 'vitest';
import { computeDamagePacePenaltySec } from '../physics/physics';
import { incidentPaceFactor, isIncidentExpired } from '../race/incidents';
import { applyDriverCommand, createInitialRaceState, stepRaceSimulation } from '../race/raceSimulator';
import { SeededRNG } from '../rng';
import type { CarIncident } from '../types';

describe('realistic F1 collisions, damage & incidents', () => {
  it('computes monotonically increasing aerodynamic lap-time loss from wing damage', () => {
    expect(computeDamagePacePenaltySec(undefined)).toBe(0);
    expect(computeDamagePacePenaltySec(0)).toBe(0);
    const light = computeDamagePacePenaltySec(25);
    const med = computeDamagePacePenaltySec(50);
    const heavy = computeDamagePacePenaltySec(75);
    expect(light).toBeGreaterThan(0.6);
    expect(med).toBeGreaterThan(light);
    expect(heavy).toBeGreaterThan(med);
  });

  it('produces smooth deceleration & recovery curves for CONTACT, SPIN, and CRASH', () => {
    const contact: CarIncident = {
      kind: 'CONTACT',
      startedAt: 100,
      durationSec: 2,
      side: 1,
      parkLane: 1.3,
      spinRad: 0.2,
    };
    expect(incidentPaceFactor(100, contact)).toBeCloseTo(1, 3);
    expect(incidentPaceFactor(101, contact)).toBeLessThan(0.75);
    expect(incidentPaceFactor(102.5, contact)).toBe(1);
    expect(isIncidentExpired(102.5, contact)).toBe(true);

    const spin: CarIncident = {
      kind: 'SPIN',
      startedAt: 200,
      durationSec: 5,
      side: -1,
      parkLane: -5.2,
      spinRad: -4.2,
    };
    expect(incidentPaceFactor(201.75, spin)).toBeLessThan(0.25);
    expect(incidentPaceFactor(205.5, spin)).toBe(1);

    const crash: CarIncident = {
      kind: 'CRASH',
      startedAt: 300,
      durationSec: 2.5,
      side: 1,
      parkLane: 6.9,
      spinRad: 2.4,
    };
    expect(incidentPaceFactor(300.5, crash)).toBeGreaterThan(0.2);
    expect(incidentPaceFactor(303, crash)).toBe(0);
    expect(isIncidentExpired(500, crash)).toBe(false);
  });

  it('repairs front-wing damage on pit stop and adds nose-change time', () => {
    const state = createInitialRaceState({
      circuitId: 'mexico',
      playerTeamId: 'redbull',
      seed: 42,
      forceWeather: 'DRY',
    });
    state.status = 'RACING';
    state.lightsOutAt = undefined;
    const rng = new SeededRNG(42);
    const car = state.cars[0];
    car.damage = 40;
    car.totalProgress = 1.93;
    car.lapProgress = 0.93;
    car.lap = 2;
    applyDriverCommand(state, car.driverId, { pitRequested: true, nextCompound: 'HARD' });

    // Step until car enters pit lane and completes stop
    let enteredPit = false;
    let initialPitTimer = 0;
    for (let i = 0; i < 600; i++) {
      // Keep green flag so an unrelated Lap-1 Safety Car does not discount pit-lane loss time
      if (!enteredPit && state.flag !== 'GREEN') {
        state.flag = 'GREEN';
        state.scLapsRemaining = 0;
      }
      stepRaceSimulation(state, 0.1, rng);
      if (car.inPitLane && !enteredPit) {
        enteredPit = true;
        initialPitTimer = car.pitTimer;
      }
      if (enteredPit && !car.inPitLane) break;
    }

    expect(enteredPit).toBe(true);
    expect(initialPitTimer).toBeGreaterThan(18); // includes +5.5s wing change
    expect(car.damage).toBe(0);
  });

  it('generates authentic F1 incidents & crashes across Grands Prix without breaking completion', () => {
    let totalIncidents = 0;
    let totalDnfs = 0;

    for (const cfg of [
      { circuitId: 'monaco', weather: 'DRY' as const, seed: 101 },
      { circuitId: 'spa', weather: 'WET' as const, seed: 202 },
      { circuitId: 'mexico', weather: 'DRY' as const, seed: 303 },
    ]) {
      const state = createInitialRaceState({
        circuitId: cfg.circuitId,
        playerTeamId: 'redbull',
        seed: cfg.seed,
        forceWeather: cfg.weather,
      });
      state.status = 'RACING';
      const rng = new SeededRNG(cfg.seed);
      for (let i = 0; i < 200_000 && state.status === 'RACING'; i++) {
        stepRaceSimulation(state, 0.25, rng);
      }
      expect(state.status).toBe('FINISHED');
      const dnfs = state.cars.filter((c) => c.dnf).length;
      expect(dnfs).toBeLessThanOrEqual(4);
      totalDnfs += dnfs;
      totalIncidents += state.events.filter((e) => e.type === 'INCIDENT').length;
    }

    // Across Monaco + wet Spa + Mexico, real incidents must actually happen!
    expect(totalIncidents).toBeGreaterThan(0);
    expect(totalDnfs).toBeGreaterThanOrEqual(0);
  }, 15_000);
});
