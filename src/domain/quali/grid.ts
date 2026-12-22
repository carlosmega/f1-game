import { getCircuitById, gridSlotProgress } from '../circuits/circuits';
import { COMPOUND_SPECS } from '../physics/physics';
import { initialGridLane2D } from '../race/lateralPhysics2D';
import { buildAiPitPlan, computePitExitProjections, startingWetness } from '../race/raceSimulator';
import { getSimTrack2D } from '../race/simTrack2D';
import { rollLaunchTraits, rollStartTiming } from '../race/start';
import { SeededRNG } from '../rng';
import { findDriver, findTeam } from '../roster/roster';
import { wearFactorOf } from '../strategy/rivalWall';
import { SLICKS } from '../strategy/stintModel';
import type { CarState, RaceState, TyreCompound, TyreSet } from '../types';
import { bestSetOf, fitTyres } from './tyreSets';
import { formatLap } from './qualifying';

/** Wet tyres everybody starts on when the race begins in the rain, or null in the dry. */
export function wetStart(state: RaceState): TyreCompound | null {
  const sky = state.forecast[0]?.condition;
  return sky === 'HEAVY_RAIN' ? 'WET' : sky === 'LIGHT_RAIN' ? 'INTER' : null;
}

/** Set the car should start on when the player does not choose: fresh rubber, two compounds in mind. */
export function suggestedStart(state: RaceState, car: CarState): TyreSet | undefined {
  const order: TyreCompound[] = state.raceFormat === 'SPRINT' ? ['SOFT', 'MEDIUM', 'HARD'] : ['MEDIUM', 'SOFT', 'HARD'];
  const sets = order.map((c) => bestSetOf({ tyreSets: car.tyreSets }, c)).filter((s) => s !== undefined);
  return sets.find((s) => s.wear < 4) ?? sets.sort((a, b) => a.wear - b.wear)[0];
}

/**
 * Forms the race grid from a finished qualifying: cars in the order they earned, each with the
 * tyre sets it has left. `startSets` holds the player's choice (driver id → set id). MUTATES `state`.
 */
export function formGrid(state: RaceState, startSets: Record<string, number> = {}): void {
  if (state.quali?.phase !== 'DONE') return;
  const circuit = getCircuitById(state.circuitId);
  const track = getSimTrack2D(circuit);
  const rng = new SeededRNG((state.seed ^ 0x51a1f1ed) >>> 0);
  const format = state.raceFormat ?? 'GP';
  const wet = wetStart(state);
  const segments = state.quali.segments;
  const poleSec = state.cars[0].quali!.best[segments[segments.length - 1]];

  state.cars.forEach((car, idx) => {
    const rack = { tyreSets: car.tyreSets };
    let set: TyreSet | undefined;
    if (!wet) {
      if (car.isPlayer) {
        set = car.tyreSets?.find((s) => s.id === startSets[car.driverId]) ?? suggestedStart(state, car);
      } else {
        const roll = rng.next();
        const want: TyreCompound =
          format === 'SPRINT'
            ? roll < 0.6 ? 'SOFT' : 'MEDIUM'
            : idx < 6
              ? roll < 0.35 ? 'SOFT' : 'MEDIUM'
              : idx < 14
                ? roll < 0.25 ? 'SOFT' : roll < 0.8 ? 'MEDIUM' : 'HARD'
                : roll < 0.55 ? 'HARD' : 'MEDIUM';
        set = bestSetOf(rack, want);
        // Nobody chooses to start on a worn set when there is a fresh one.
        if (set && set.wear > 14) set = bestSetOf(rack, want === 'MEDIUM' ? 'HARD' : 'MEDIUM') ?? set;
      }
    }
    const compound = wet ?? set?.compound ?? 'MEDIUM';
    car.tyreSetId = undefined;
    fitTyres(car, compound, set);
    const spec = COMPOUND_SPECS[compound];
    const plan = buildAiPitPlan(
      circuit,
      compound,
      rng,
      format,
      wearFactorOf(findTeam(state.roster, car.teamId), findDriver(state.roster, car.driverId)),
      (c) => bestSetOf(car, c)?.wear ?? 0
    );
    const offset = gridSlotProgress(circuit, idx);
    Object.assign(car, {
      position: idx + 1,
      gridPosition: idx + 1,
      lap: 1,
      lapProgress: (1 - offset) % 1,
      totalProgress: -offset,
      totalTime: 0,
      currentLapTime: 0,
      lastLapTime: 0,
      bestLapTime: 0,
      gapToLeader: idx * 0.42,
      interval: idx === 0 ? 0 : 0.42,
      speedKmh: 0,
      longSpeed: undefined,
      tyreTemp: (spec.optTempMin + spec.optTempMax) * 0.5 - 4,
      activeAero: 'Z',
      dirtyAir: 0,
      dnf: false,
      incident: undefined,
      quali: undefined,
      inGarage: undefined,
      usedDryCompounds: spec.isWet ? [] : [compound],
      stints: [{ compound, fromLap: 1 }],
      aiPlannedPitLaps: plan.laps,
      aiNextCompounds: plan.compounds,
      simDev: 0,
      simLatVel: 0,
      simSide: undefined,
      simLane: initialGridLane2D(track, idx + 1),
    } satisfies Partial<CarState>);
    car.strategy = {
      ...car.strategy,
      pitRequested: false,
      nextCompound: wet ? 'INTER' : SLICKS.find((c) => c !== compound && c !== 'SOFT') ?? 'HARD',
    };
  });

  state.lightsOutAt = rollStartTiming(rng).lightsOutAt;
  for (const car of state.cars) {
    Object.assign(car, rollLaunchTraits(rng, findDriver(state.roster, car.driverId).consistency, wet !== null));
  }
  const pole = state.cars[0];
  state.quali = undefined;
  state.qualified = true;
  state.status = 'PRE_RACE';
  state.elapsedTime = 0;
  state.currentLap = 1;
  state.flag = 'GREEN';
  state.weather = state.forecast[0].condition;
  state.trackWetness = startingWetness(state.weather);
  state.events = [
    {
      id: `evt-start-${state.seed}`,
      lap: 1,
      timestampSec: 0,
      type: 'RACE_CONTROL',
      severity: 'info',
      title: 'Parrilla formada en pista',
      message: `Pole de ${pole.code}${poleSec ? ` con ${formatLap(poleSec)}` : ''}. Los autos quedan en parque cerrado.`,
    },
  ];
  state.pitProjections = computePitExitProjections(state, circuit);
}
