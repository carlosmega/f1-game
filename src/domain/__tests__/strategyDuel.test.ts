import { beforeAll, describe, expect, it } from 'vitest';
import { getCircuitById } from '../circuits/circuits';
import { evaluateEngineerAdvice } from '../race/engineerAdvisor';
import {
  applyDriverCommand,
  createInitialRaceState,
  stepRaceSimulation,
  type CreateRaceOptions,
} from '../race/raceSimulator';
import { getSpeedProfile, progressAtTime, timeProgress } from '../race/speedProfile';
import { applyTyreRule, needsSecondCompound, TYRE_RULE_PENALTY_SEC } from '../race/tyreRule';
import { SeededRNG } from '../rng';
import { applyRaceResultToSeason, createDefaultSeason } from '../season/season';
import {
  captureCheckpoint,
  checkpointDue,
  comparePositions,
  divergenceLap,
  exhibitionFrom,
  isClear,
  planDebrief,
  replayPosition,
  stopsOf,
} from '../strategy/debrief';
import { decideRivalWall, WALL_STYLES, wallStyleOf } from '../strategy/rivalWall';
import type { CarState, RaceState } from '../types';

const OPTIONS: CreateRaceOptions = {
  circuitId: 'monza',
  playerTeamId: 'mclaren',
  seed: 11,
  forceWeather: 'DRY',
  difficulty: 'REALISTIC',
};

/** Runs a whole race; the player's cars stop on `boxLap` unless it is 0. */
function runRace(options: CreateRaceOptions, boxLap: number) {
  const state = createInitialRaceState(options);
  state.status = 'RACING';
  const rng = new SeededRNG(options.seed!);
  const checkpoints: RaceState[] = [];
  for (let i = 0; i < 30000 && (state.status as string) === 'RACING'; i++) {
    stepRaceSimulation(state, 0.25, rng);
    if (checkpointDue(state, checkpoints.at(-1))) checkpoints.push(captureCheckpoint(state));
    for (const car of state.cars) {
      if (car.isPlayer && boxLap > 0 && car.lap === boxLap && car.pitStops === 0 && !car.strategy.pitRequested) {
        applyDriverCommand(state, car.driverId, {
          pitRequested: true,
          nextCompound: car.compound === 'HARD' ? 'MEDIUM' : 'HARD',
        });
      }
    }
  }
  return { state, checkpoints };
}

describe('two-compound rule', () => {
  const field = () => {
    const state = createInitialRaceState(OPTIONS);
    state.cars.forEach((car, i) => {
      car.finished = true;
      car.finishRank = i + 1;
      car.finishTime = 5000 + i * 4;
      car.usedDryCompounds = ['MEDIUM', 'HARD'];
    });
    return state;
  };
  const byRank = (s: RaceState) => [...s.cars].sort((a, b) => a.finishRank! - b.finishRank!);

  it('disqualifies the offender and keeps it out of the points', () => {
    const state = field();
    const [winner, second] = byRank(state);
    winner.usedDryCompounds = ['MEDIUM'];
    expect(applyTyreRule(state, 80)).toEqual([winner]);
    expect(winner.disqualified).toBe(true);
    expect(winner.finishRank).toBe(20);
    expect(second.finishRank).toBe(1);

    byRank(state).forEach((car, i) => (car.position = i + 1));
    winner.position = 1; // even if every other car had retired
    second.position = 2;
    const season = applyRaceResultToSeason(createDefaultSeason('mclaren'), state);
    const entry = season.standings.find((s) => s.driverId === winner.driverId)!;
    expect([entry.points, entry.wins, entry.podiums]).toEqual([0, 0, 0]);
  });

  it('adds time instead on rookie difficulty', () => {
    const state = field();
    state.difficulty = 'ROOKIE';
    const winner = byRank(state)[0];
    winner.usedDryCompounds = ['SOFT'];
    applyTyreRule(state, 80);
    expect(winner.penaltySec).toBe(TYRE_RULE_PENALTY_SEC);
    expect(winner.disqualified).toBeUndefined();
    expect(winner.finishRank).toBe(8); // 30 s behind cars spaced 4 s apart
  });

  it('is lifted by wet tyres and in sprints', () => {
    const state = field();
    const car = state.cars[0];
    car.usedDryCompounds = ['MEDIUM'];
    expect(needsSecondCompound(state, car)).toBe(true);
    car.stints = [{ compound: 'INTER', fromLap: 1 }, { compound: 'MEDIUM', fromLap: 9 }];
    expect(needsSecondCompound(state, car)).toBe(false);
    car.stints = [{ compound: 'MEDIUM', fromLap: 1 }];
    state.raceFormat = 'SPRINT';
    expect(needsSecondCompound(state, car)).toBe(false);
  });

  it('is announced by the engineer with a one-click stop on another compound', () => {
    const state = createInitialRaceState(OPTIONS);
    state.status = 'RACING';
    const car = state.cars.find((c) => c.isPlayer)!;
    car.compound = 'HARD';
    car.usedDryCompounds = ['HARD'];
    car.lap = state.totalLaps - 2;
    const advice = evaluateEngineerAdvice(state, car.driverId)!;
    expect(advice.id).toBe('two-compounds');
    expect(advice.severity).toBe('critical');
    expect(advice.actionPatch!.pitRequested).toBe(true);
    expect(advice.actionPatch!.nextCompound).not.toBe('HARD');
  });
});

describe('rival pit walls', () => {
  /** A rival leading the player by `gapSec` on the lap where the player has just stopped. */
  function duel(teamId: string, gapSec: number) {
    const state = createInitialRaceState(OPTIONS);
    state.status = 'RACING';
    const circuit = getCircuitById(state.circuitId);
    state.cars.forEach((c, i) => {
      c.totalProgress = 5 - i * 0.03; // everyone else out of the way
      c.pitStops = 1;
      c.tyreAge = 9;
    });
    const rival = state.cars.find((c) => c.teamId === teamId)!;
    const me = state.cars.find((c) => c.isPlayer)!;
    const place = (c: CarState, progress: number) => {
      c.totalProgress = progress;
      c.lap = Math.floor(progress) + 1;
      c.lapProgress = progress % 1;
    };
    place(rival, 15.6);
    const profile = getSpeedProfile(circuit);
    const behind = timeProgress(profile, 15.6) - gapSec / circuit.baseLapTimeSec;
    place(me, progressAtTime(profile, behind));
    Object.assign(rival, { compound: 'MEDIUM', tyreAge: 15, tyreWear: 45, pitStops: 0 });
    Object.assign(rival, { usedDryCompounds: ['MEDIUM'], aiPlannedPitLaps: [18], aiNextCompounds: ['HARD'] });
    Object.assign(me, { compound: 'HARD', tyreAge: 1, pitStops: 1 });
    return { state, rival, me, circuit };
  }

  it('answers the stop that would cost it the position', () => {
    // Every seed is a different roll of the same situation.
    const answers = (teamId: string) => {
      let covers = 0;
      for (let seed = 0; seed < 200; seed++) {
        const { state, rival, me, circuit } = duel(teamId, 24);
        state.seed = seed;
        const decision = decideRivalWall(rival, state, circuit);
        if (decision?.call.kind === 'COVER') {
          expect(decision.call.targetId).toBe(me.driverId);
          expect(decision.pitFor).toBe('HARD');
          covers++;
        }
      }
      return covers / 200;
    };
    expect(answers('audi')).toBeGreaterThan(0.8); // copies
    expect(answers('mercedes')).toBeLessThan(0.4); // waits
  });

  it('ignores a stop too far behind, safety cars and the rain', () => {
    const far = duel('audi', 45);
    expect(decideRivalWall(far.rival, far.state, far.circuit)?.call.kind).not.toBe('COVER');
    const { state, rival, circuit } = duel('audi', 24);
    state.flag = 'SC';
    expect(decideRivalWall(rival, state, circuit)).toBeNull();
    state.flag = 'GREEN';
    state.trackWetness = 40;
    expect(decideRivalWall(rival, state, circuit)).toBeNull();
  });

  it('gives custom teams a fixed style', () => {
    expect(wallStyleOf('mi-equipo')).toBe(wallStyleOf('mi-equipo'));
    expect(Object.values(WALL_STYLES)).toContain(wallStyleOf('otro-equipo'));
  });

  it('tells the player how to answer a rival that has just stopped', () => {
    const { state, rival, me } = duel('audi', 24);
    // Swap roles: the player is ahead with old tyres and the rival has stopped.
    [rival.totalProgress, me.totalProgress] = [me.totalProgress, rival.totalProgress];
    Object.assign(me, { compound: 'MEDIUM', usedDryCompounds: ['MEDIUM'], pitStops: 0, tyreAge: 15 });
    Object.assign(me, { tyreWear: 40, lap: rival.lap, damage: 0 });
    Object.assign(rival, { tyreAge: 1, pitStops: 1 });
    const advice = evaluateEngineerAdvice(state, me.driverId)!;
    expect(['undercut-answer', 'undercut-lost']).toContain(advice.id);
    expect(advice.title).toContain(rival.code);
  });
});

describe('race debrief', () => {
  let race: ReturnType<typeof runRace>;
  let car: CarState;
  beforeAll(() => {
    race = runRace(OPTIONS, 20);
    car = race.state.cars.find((c) => c.isPlayer && !c.dnf)!;
  });

  it('records the race: stints, one checkpoint per lap, and rivals inside the rules', () => {
    expect(race.state.status).toBe('FINISHED');
    expect(stopsOf(car)).toHaveLength(1);
    expect(stopsOf(car)[0].lap).toBe(20);
    expect(race.checkpoints.length).toBeGreaterThan(race.state.totalLaps - 4);
    expect(race.state.chronicle!.calls.length).toBeGreaterThan(0);
    for (const rival of race.state.cars.filter((c) => !c.isPlayer)) {
      expect(rival.disqualified, rival.code).toBeUndefined();
    }
  });

  it('offers legal alternatives that can be replayed', () => {
    const plan = planDebrief(race.state, race.checkpoints, car.driverId)!;
    expect(plan.scenarios.length).toBeGreaterThanOrEqual(3);
    for (const s of plan.scenarios) {
      expect(s.stops).not.toEqual(plan.actual);
      const at = plan.checkpoint.cars.find((c) => c.driverId === car.driverId)!;
      expect(at.lap).toBeLessThanOrEqual(divergenceLap(plan.actual, s.stops));
    }
  });

  it('replays the same strategy deterministically without touching the inputs', () => {
    const plan = planDebrief(race.state, race.checkpoints, car.driverId)!;
    const before = JSON.stringify([plan.checkpoint, race.state.chronicle]);
    const run = () => replayPosition(plan.checkpoint, race.state, car.driverId, plan.actual, 5);
    const position = run();
    expect(run()).toBe(position);
    expect(position).toBeGreaterThanOrEqual(1);
    expect(position).toBeLessThanOrEqual(20);
    expect(JSON.stringify([plan.checkpoint, race.state.chronicle])).toBe(before);
  });

  it('shows that never stopping costs the race', () => {
    const plan = planDebrief(race.state, race.checkpoints, car.driverId)!;
    const none = replayPosition(plan.checkpoint, race.state, car.driverId, [], 5);
    expect(none).toBeGreaterThan(replayPosition(plan.checkpoint, race.state, car.driverId, plan.actual, 5));
  });

  it('marks a race replayed from a lap as an exhibition', () => {
    const cp = race.checkpoints[5];
    const replay = exhibitionFrom(cp, car.driverId);
    expect(replay.exhibition).toBe(true);
    expect(replay.raceId).not.toBe(race.state.raceId);
    expect(replay.currentLap).toBe(cp.currentLap);
    expect(cp.exhibition).toBeUndefined();
  });

  it('only calls clear a difference that is large and steady', () => {
    const base = [8, 9, 8, 10, 9, 8, 9, 9];
    expect(isClear(comparePositions(base, base.map((p) => p - 3)))).toBe('BETTER');
    expect(isClear(comparePositions(base, base.map((p) => p + 3)))).toBe('WORSE');
    expect(isClear(comparePositions(base, [9, 8, 9, 9, 8, 9, 8, 10]))).toBeNull();
    expect(isClear(comparePositions(base, [2, 14, 9, 3, 13, 8, 4, 12]))).toBeNull();
    expect(isClear(comparePositions(base.slice(0, 2), [1, 1]))).toBeNull(); // too few runs
  });
});
