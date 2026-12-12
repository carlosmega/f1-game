import { getCircuitById } from '../circuits/circuits';
import {
  COMPOUND_SPECS,
  computeTyreWearPenalty,
  computeWetnessPenalty,
} from '../physics/physics';
import { SeededRNG } from '../rng';
import { findDriver, findTeam } from '../roster/roster';
import type {
  CarState,
  CircuitDefinition,
  MonteCarloCompoundSummary,
  MonteCarloLapScore,
  MonteCarloResult,
  RaceState,
  TyreCompound,
} from '../types';

function estimateWetnessAtLap(state: RaceState, lap: number, noise: number): number {
  const slot =
    state.forecast.find((f) => lap >= f.fromLap && lap <= f.toLap) ??
    state.forecast[state.forecast.length - 1];
  const base = slot ? slot.expectedWetness : state.trackWetness;
  const blend = lap <= state.currentLap + 1 ? state.trackWetness : base;
  return Math.max(0, Math.min(100, blend + noise));
}

function simulateStintTotalTime(params: {
  car: CarState;
  circuit: CircuitDefinition;
  state: RaceState;
  pitLap: number;
  nextCompound: TyreCompound;
  rng: SeededRNG;
  scLap: number | null;
  weatherNoise: number;
}): number {
  const { car, circuit, state, pitLap, nextCompound, rng, scLap, weatherNoise } = params;
  const team = findTeam(state.roster, car.teamId);
  const driver = findDriver(state.roster, car.driverId);

  let wear = car.tyreWear;
  let compound = car.compound;
  let fuelKg = car.fuelKg;
  let totalSec = 0;

  const startLap = Math.max(1, state.currentLap);
  const fuelPerLap = 74 / state.totalLaps;
  const driverDelta = (95 - driver.pace) * 0.055;
  const driverWearFactor = 1 + (92 - driver.tyreManagement) * 0.012;

  for (let lap = startLap; lap <= state.totalLaps; lap++) {
    const wetness = estimateWetnessAtLap(state, lap, weatherNoise);
    const isSc = scLap !== null && lap >= scLap && lap <= scLap + 2;

    if (lap === pitLap) {
      const pitNoise = rng.gaussian() * 0.45;
      const scDiscount = isSc ? 0.52 : 1.0;
      totalSec += Math.max(8, (circuit.pitLaneLossSec + (team.pitCrewTime - 2.5) + pitNoise) * scDiscount);
      compound = nextCompound;
      wear = 0;
    }

    const spec = COMPOUND_SPECS[compound];
    const wearPen = computeTyreWearPenalty(compound, wear);
    const wetPen = computeWetnessPenalty(compound, wetness);
    const fuelPen = fuelKg * 0.032;
    const lapNoise = rng.gaussian() * 0.16;

    let lapTime =
      circuit.baseLapTimeSec +
      team.carPaceDelta +
      driverDelta +
      spec.basePaceDelta +
      wearPen +
      wetPen +
      fuelPen +
      (wetness / 100) * 5.8 +
      lapNoise;

    if (isSc) {
      lapTime = Math.max(lapTime, circuit.baseLapTimeSec * 1.4);
    }

    totalSec += lapTime;

    const wearStep =
      spec.mechWearPerLap *
      circuit.tyreStress *
      team.tyreWearFactor *
      driverWearFactor *
      (isSc ? 0.4 : 1.0) *
      (1 + (wetness < spec.optWetMin && spec.isWet ? 0.35 : 0));

    wear = Math.min(100, wear + wearStep);
    fuelKg = Math.max(0.5, fuelKg - fuelPerLap);
  }

  return totalSec;
}

/**
 * Runs a fast stochastic Monte Carlo analysis to determine:
 * - Optimal pit lap & pit window
 * - Best next tyre compound (including rain crossover detection)
 * - Undercut & Overcut probability vs target rival ahead
 */
export function runMonteCarloAnalysis(
  state: RaceState,
  driverId: string,
  iterations = 240
): MonteCarloResult {
  const t0 = performance.now();
  const circuit = getCircuitById(state.circuitId);
  const car = state.cars.find((c) => c.driverId === driverId) ?? state.cars[0];
  const currentLap = Math.max(1, state.currentLap);
  const remainingLaps = Math.max(1, state.totalLaps - currentLap);

  // Target rival: car immediately ahead (or behind if leading)
  const ordered = [...state.cars].sort((a, b) => a.position - b.position);
  const carIdx = ordered.findIndex((c) => c.driverId === car.driverId);
  const rival = carIdx > 0 ? ordered[carIdx - 1] : ordered[1] ?? null;

  // Determine candidate compounds based on current & forecasted wetness
  const maxUpcomingWetness = Math.max(
    state.trackWetness,
    ...state.forecast
      .filter((f) => f.toLap >= currentLap && f.fromLap <= currentLap + 12)
      .map((f) => f.expectedWetness)
  );

  const candidateCompounds: TyreCompound[] =
    maxUpcomingWetness >= 54
      ? ['WET', 'INTER', 'MEDIUM']
      : maxUpcomingWetness >= 20
        ? ['INTER', 'MEDIUM', 'HARD']
        : ['SOFT', 'MEDIUM', 'HARD'];

  // Candidate pit laps
  const maxCandidateLap = Math.min(state.totalLaps - 1, currentLap + Math.min(16, remainingLaps));
  const candidateLaps: number[] = [];
  if (remainingLaps <= 2) {
    candidateLaps.push(state.totalLaps + 1); // Stay out to finish
  } else {
    const startSearch = currentLap + 1;
    const step = maxCandidateLap - startSearch > 10 ? 2 : 1;
    for (let lap = startSearch; lap <= maxCandidateLap; lap += step) {
      candidateLaps.push(lap);
    }
    if (!candidateLaps.includes(maxCandidateLap) && maxCandidateLap >= startSearch) {
      candidateLaps.push(maxCandidateLap);
    }
  }

  const trialsPerOption = Math.max(30, Math.floor(iterations / Math.max(1, candidateLaps.length)));
  const rng = new SeededRNG(state.seed ^ (currentLap * 7919) ^ (iterations * 31));

  // Pre-estimate baseline finish times for the rest of the field
  const fieldBaselineGap = (other: CarState): number => {
    const otherTeam = findTeam(state.roster, other.teamId);
    const otherDriver = findDriver(state.roster, other.driverId);
    const pacePerLap =
      otherTeam.carPaceDelta +
      (95 - otherDriver.pace) * 0.055 +
      COMPOUND_SPECS[other.compound].basePaceDelta * 0.35;
    // Account for whether rival still needs a pit stop
    const needsStop = other.pitStops === 0 && remainingLaps > 4 ? circuit.pitLaneLossSec * 0.85 : 0;
    return (
      (other.gapToLeader - car.gapToLeader) +
      pacePerLap * remainingLaps +
      needsStop
    );
  };

  const otherCars = state.cars.filter((c) => c.driverId !== car.driverId);
  const carBaselinePace =
    findTeam(state.roster, car.teamId).carPaceDelta + (95 - findDriver(state.roster, car.driverId).pace) * 0.055;

  const lapScores: MonteCarloLapScore[] = [];
  const compoundTotals = new Map<TyreCompound, { sumTime: number; sumPos: number; count: number }>();

  for (const pitLap of candidateLaps) {
    let bestCompoundForLap: TyreCompound = candidateCompounds[0];
    let bestLapAvgTime = Number.POSITIVE_INFINITY;
    let bestLapScore: MonteCarloLapScore | null = null;

    for (const compound of candidateCompounds) {
      // Avoid suggesting same dry compound if driver hasn't fulfilled 2-compound rule in dry race
      const dryRulePenalty =
        maxUpcomingWetness < 20 &&
        car.usedDryCompounds.length === 1 &&
        car.usedDryCompounds[0] === compound &&
        pitLap <= state.totalLaps
          ? 20
          : 0;

      let sumTime = 0;
      let sumPos = 0;
      let bestPos = 20;
      let worstPos = 1;
      let podiumCount = 0;
      let pointsCount = 0;

      for (let t = 0; t < trialsPerOption; t++) {
        const scOccurs = rng.next() < 0.18 + (maxUpcomingWetness > 25 ? 0.14 : 0);
        const scLap = scOccurs
          ? Math.floor(rng.range(currentLap + 1, Math.max(currentLap + 2, state.totalLaps - 1)))
          : null;
        const weatherNoise = rng.gaussian() * (maxUpcomingWetness > 15 ? 8 : 2.5);

        const simTime =
          simulateStintTotalTime({
            car,
            circuit,
            state,
            pitLap,
            nextCompound: compound,
            rng,
            scLap,
            weatherNoise,
          }) + dryRulePenalty;

        // Reference time for an average neutral remaining run of our car
        const refRemaining =
          remainingLaps * (circuit.baseLapTimeSec + carBaselinePace + 0.9) +
          (car.pitStops === 0 ? circuit.pitLaneLossSec : 0);
        const ourDeltaVsRef = simTime - refRemaining;

        // Estimate finishing position against the 19 other cars with stochastic variance
        let pos = 1;
        for (const other of otherCars) {
          const otherExpectedDelta = fieldBaselineGap(other) + rng.gaussian() * 2.6;
          if (otherExpectedDelta < ourDeltaVsRef) {
            pos++;
          }
        }
        pos = Math.max(1, Math.min(20, pos));

        sumTime += simTime;
        sumPos += pos;
        if (pos < bestPos) bestPos = pos;
        if (pos > worstPos) worstPos = pos;
        if (pos <= 3) podiumCount++;
        if (pos <= 10) pointsCount++;
      }

      const avgTime = sumTime / trialsPerOption;
      const avgPos = sumPos / trialsPerOption;

      const prev = compoundTotals.get(compound) ?? { sumTime: 0, sumPos: 0, count: 0 };
      prev.sumTime += avgTime;
      prev.sumPos += avgPos;
      prev.count += 1;
      compoundTotals.set(compound, prev);

      if (avgTime < bestLapAvgTime) {
        bestLapAvgTime = avgTime;
        bestCompoundForLap = compound;
        bestLapScore = {
          pitLap,
          compound: bestCompoundForLap,
          expectedPosition: Number(avgPos.toFixed(1)),
          bestPosition: bestPos,
          worstPosition: worstPos,
          expectedTotalTime: Number(avgTime.toFixed(2)),
          deltaToBestSec: 0,
          podiumProb: Math.round((podiumCount / trialsPerOption) * 100),
          pointsProb: Math.round((pointsCount / trialsPerOption) * 100),
        };
      }
    }

    if (bestLapScore) {
      lapScores.push(bestLapScore);
    }
  }

  // Sort to find overall best pit lap & normalize deltaToBestSec
  const minTime = Math.min(...lapScores.map((s) => s.expectedTotalTime));
  lapScores.forEach((s) => {
    s.deltaToBestSec = Number((s.expectedTotalTime - minTime).toFixed(2));
  });

  const bestScore =
    lapScores.reduce((best, cur) => (cur.expectedTotalTime < best.expectedTotalTime ? cur : best), lapScores[0]) ?? {
      pitLap: currentLap + 1,
      compound: candidateCompounds[0],
      expectedPosition: car.position,
      bestPosition: car.position,
      worstPosition: car.position,
      expectedTotalTime: 0,
      deltaToBestSec: 0,
      podiumProb: 0,
      pointsProb: 0,
    };

  // Optimal window: laps within +1.6s of optimal expected time
  const windowLaps = lapScores
    .filter((s) => s.deltaToBestSec <= 1.65)
    .map((s) => s.pitLap);
  const pitWindowStart = windowLaps.length > 0 ? Math.min(...windowLaps) : bestScore.pitLap;
  const pitWindowEnd = windowLaps.length > 0 ? Math.max(...windowLaps) : bestScore.pitLap;

  // Undercut vs Overcut probability against rival ahead
  let undercutWins = 0;
  let overcutWins = 0;
  const duelTrials = Math.max(60, Math.floor(iterations * 0.5));

  if (rival && remainingLaps >= 3) {
    const rivalPitLap =
      rival.aiPlannedPitLaps[0] && rival.aiPlannedPitLaps[0] > currentLap
        ? rival.aiPlannedPitLaps[0]
        : Math.min(state.totalLaps - 2, currentLap + 3);
    const gapToRival = Math.max(0.2, car.gapToLeader - rival.gapToLeader);
    const undercutLap = Math.max(currentLap + 1, rivalPitLap - 1);
    const overcutLap = Math.min(state.totalLaps - 1, rivalPitLap + 2);

    for (let i = 0; i < duelTrials; i++) {
      const weatherNoise = rng.gaussian() * 3;
      const ourUndercut = simulateStintTotalTime({
        car,
        circuit,
        state,
        pitLap: undercutLap,
        nextCompound: bestScore.compound,
        rng,
        scLap: null,
        weatherNoise,
      });
      const ourOvercut = simulateStintTotalTime({
        car,
        circuit,
        state,
        pitLap: overcutLap,
        nextCompound: bestScore.compound,
        rng,
        scLap: null,
        weatherNoise,
      });
      const rivalTime = simulateStintTotalTime({
        car: rival,
        circuit,
        state,
        pitLap: rivalPitLap,
        nextCompound: rival.aiNextCompounds[0] ?? bestScore.compound,
        rng,
        scLap: null,
        weatherNoise,
      });

      // Account for current track gap + fresh tyre undercut outlap burst (~0.85s advantage)
      if (ourUndercut + gapToRival - 0.85 < rivalTime) undercutWins++;
      if (ourOvercut + gapToRival < rivalTime) overcutWins++;
    }
  }

  const undercutProbability = rival ? Math.round((undercutWins / duelTrials) * 100) : 0;
  const overcutProbability = rival ? Math.round((overcutWins / duelTrials) * 100) : 0;

  // Compound comparison summary
  const compoundSummariesRaw = candidateCompounds.map((compound) => {
    const agg = compoundTotals.get(compound);
    return {
      compound,
      avgTime: agg ? agg.sumTime / agg.count : minTime + 10,
      avgPos: agg ? agg.sumPos / agg.count : car.position,
    };
  });
  const bestCompTime = Math.min(...compoundSummariesRaw.map((c) => c.avgTime));
  const compoundComparison: MonteCarloCompoundSummary[] = compoundSummariesRaw.map((c) => {
    const delta = Number((c.avgTime - bestCompTime).toFixed(2));
    return {
      compound: c.compound,
      expectedPosition: Number(c.avgPos.toFixed(1)),
      expectedDeltaSec: delta,
      viability: delta <= 0.8 ? 'OPTIMAL' : delta <= 2.6 ? 'VIABLE' : 'RISKY',
    };
  });

  // Generate actionable Spanish Chief Strategist recommendation
  const compLabel = COMPOUND_SPECS[bestScore.compound].label;
  let recommendation: string;
  if (state.flag === 'SC' || state.flag === 'VSC') {
    recommendation = `¡VENTANA ${state.flag}! Parar ahora a ${compLabel} ahorra ~${Math.round(
      circuit.pitLaneLossSec * 0.45
    )}s de pérdida en boxes.`;
  } else if (maxUpcomingWetness >= 22 && !COMPOUND_SPECS[car.compound].isWet) {
    recommendation = `Lluvia detectada en radar. Preparar parada en V${bestScore.pitLap} para montar ${compLabel}.`;
  } else if (rival && undercutProbability >= 58) {
    recommendation = `Undercut muy favorable (${undercutProbability}%) sobre ${rival.code}. Ventana óptima V${pitWindowStart}–V${pitWindowEnd} con ${compLabel}.`;
  } else if (rival && overcutProbability > undercutProbability + 10) {
    recommendation = `Extender stint (Overcut ${overcutProbability}% vs ${rival.code}). Parar entre V${pitWindowStart}–V${pitWindowEnd} a ${compLabel}.`;
  } else {
    recommendation = `Ventana óptima V${pitWindowStart}–V${pitWindowEnd} montando ${compLabel} (Posición esperada P${bestScore.expectedPosition}).`;
  }

  return {
    driverId: car.driverId,
    driverCode: car.code,
    rivalCode: rival?.code ?? null,
    iterations: trialsPerOption * candidateLaps.length * candidateCompounds.length,
    computeTimeMs: Number((performance.now() - t0).toFixed(1)),
    currentLap,
    optimalPitLap: bestScore.pitLap,
    pitWindowStart,
    pitWindowEnd,
    recommendedCompound: bestScore.compound,
    undercutProbability,
    overcutProbability,
    expectedFinishPosition: bestScore.expectedPosition,
    recommendation,
    lapScores,
    compoundComparison,
  };
}
