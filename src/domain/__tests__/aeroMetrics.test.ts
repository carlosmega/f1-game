import { describe, expect, it } from 'vitest';
import { aeroForceN, aeroLoadsAt, deriveAeroMetrics } from '../engineering/aeroMetrics';
import { createDefaultEngineeringState, simulateCarOnCircuit } from '../engineering/engineering';
import { createDefaultRoster } from '../roster/roster';

function metricsFor(wingSetup: -2 | 0 | 2, aeroLevel = 0) {
  const roster = createDefaultRoster();
  const engineering = createDefaultEngineeringState();
  engineering.setup.wingSetup = wingSetup;
  engineering.upgrades.aero.level = aeroLevel;
  const sim = simulateCarOnCircuit({ roster, playerTeamId: 'redbull', circuitId: 'mexico', engineering });
  return deriveAeroMetrics(engineering, sim);
}

describe('aero metrics', () => {
  it('uses the dynamic pressure formula', () => {
    // 0.5 · 1.2 · (100/3.6)² · 1 m²
    expect(aeroForceN(1, 100)).toBeCloseTo(462.96, 1);
  });

  it('has 2026-car magnitudes for the neutral car', () => {
    const m = metricsFor(0);
    expect(m.downforceKg250).toBeGreaterThan(1000);
    expect(m.downforceKg250).toBeLessThan(1700);
    expect(m.dragPowerKw300).toBeGreaterThan(300);
    expect(m.dragPowerKw300).toBeLessThan(500);
    expect(m.frontBalancePct).toBeGreaterThanOrEqual(m.balanceWindow[0]);
    expect(m.frontBalancePct).toBeLessThanOrEqual(m.balanceWindow[1]);
  });

  it('trades downforce for drag with the wing, and moves the balance rearwards', () => {
    const low = metricsFor(-2);
    const high = metricsFor(2);
    expect(high.downforceKg250).toBeGreaterThan(low.downforceKg250);
    expect(high.dragKg300).toBeGreaterThan(low.dragKg300);
    expect(high.topSpeedKmh).toBeLessThan(low.topSpeedKmh);
    expect(high.frontBalancePct).toBeLessThan(low.frontBalancePct);
  });

  it('improves efficiency with aero upgrades', () => {
    expect(metricsFor(0, 3).efficiency).toBeGreaterThan(metricsFor(0).efficiency);
  });
});

describe('aeroLoadsAt', () => {
  it('grows with the square of air speed and splits by the balance', () => {
    const m = { clA: 4, cdA: 1, frontBalancePct: 42 };
    const a = aeroLoadsAt(m, 150);
    const b = aeroLoadsAt(m, 300);
    expect(b.downforceKg / a.downforceKg).toBeCloseTo(4, 1);
    expect(b.dragKg / a.dragKg).toBeCloseTo(4, 1);
    expect(Math.abs(b.frontKg + b.rearKg - b.downforceKg)).toBeLessThanOrEqual(1);
    expect(b.frontKg / b.downforceKg).toBeCloseTo(0.42, 2);
    expect(b.weightRatio).toBeGreaterThan(1);
  });
});
