import { describe, expect, it } from 'vitest';
import { getCircuitById } from '../circuits/circuits';
import { COOL_DOWN, isCoolDownRunning, stepCoolDown } from '../race/coolDownLap';
import { createInitialRaceState, stepRaceSimulation } from '../race/raceSimulator';
import { getSimTrack2D } from '../race/simTrack2D';
import { SeededRNG } from '../rng';
import type { RaceState } from '../types';

const DT = 0.05;

function runToFlag(circuitId: string, seed: number) {
  const state: RaceState = createInitialRaceState({
    circuitId,
    playerTeamId: 'redbull',
    seed,
    forceWeather: 'DRY',
    raceFormat: 'SPRINT',
  });
  state.status = 'RACING';
  const rng = new SeededRNG(seed ^ 0x9e3779b9);
  let firstFlagAt: number | null = null;
  let movedAfterFlag = 0;
  let winnerAtFlag = 0;
  for (let i = 0; i < 60000 && state.status === 'RACING'; i++) {
    stepRaceSimulation(state, DT, rng);
    const winner = state.cars.find((c) => c.finishRank === 1);
    if (winner && firstFlagAt === null) {
      firstFlagAt = state.elapsedTime;
      winnerAtFlag = winner.totalProgress;
    }
    if (winner) movedAfterFlag = winner.totalProgress - winnerAtFlag;
  }
  return { state, movedAfterFlag };
}

describe('cool-down lap and parc fermé', () => {
  for (const [circuitId, seed] of [
    ['mexico', 101],
    ['monaco', 7],
  ] as const) {
    it(`${circuitId}: cars roll on after the flag and park in the pit lane in single file`, () => {
      const circuit = getCircuitById(circuitId);
      const track = getSimTrack2D(circuit);
      const { state, movedAfterFlag } = runToFlag(circuitId, seed);
      expect(state.status).toBe('FINISHED');
      // The winner did not stop on the line while the others finished.
      expect(movedAfterFlag * track.worldLenM).toBeGreaterThan(200);

      // Classification is in flag order and finishing times go up.
      const classified = state.cars.filter((c) => !c.dnf);
      classified.forEach((c, i) => expect(c.finishRank).toBe(i + 1));
      const timed = classified.filter((c) => c.finishTime !== undefined);
      for (let i = 1; i < timed.length; i++) {
        expect(timed[i].finishTime!).toBeGreaterThanOrEqual(timed[i - 1].finishTime!);
      }
      const order = state.cars.map((c) => c.driverId).join(',');
      const gaps = state.cars.map((c) => c.gapToLeader).join(',');

      // Drive the cool-down lap the way the worker does after the flag.
      const realScale = track.worldLenM / (circuit.lengthKm * 1000);
      let minCruiseGapReal = Infinity;
      let t = 0;
      while (isCoolDownRunning(state.cars) && t < 300) {
        stepCoolDown(state.cars, circuit, DT);
        t += DT;
        // Cars classified where they were when the race ended can start close together;
        // give the following law a few seconds to string them out.
        if (t < 8) continue;
        const cruising = state.cars.filter((c) => c.coolDown?.phase === 'CRUISE');
        for (let a = 0; a < cruising.length; a++) {
          for (let b = a + 1; b < cruising.length; b++) {
            let ds = Math.abs(cruising[a].lapProgress - cruising[b].lapProgress) * track.worldLenM;
            ds = Math.min(ds, track.worldLenM - ds);
            if (Math.abs((cruising[a].simLane ?? 0) - (cruising[b].simLane ?? 0)) < 1.6) {
              minCruiseGapReal = Math.min(minCruiseGapReal, ds / realScale);
            }
          }
        }
      }
      expect(isCoolDownRunning(state.cars)).toBe(false);
      expect(t).toBeLessThan(240);
      // Nothing on the cool-down lap changes the result.
      expect(state.cars.map((c) => c.driverId).join(',')).toBe(order);
      expect(state.cars.map((c) => c.gapToLeader).join(',')).toBe(gaps);
      // Single file on the slow lap: never closer than a couple of car lengths.
      expect(minCruiseGapReal).toBeGreaterThan(9);

      // Parked in the pit lane, nose to tail, one bay each, just short of the line.
      const parked = classified
        .map((c) => c.coolDown!)
        .filter(Boolean)
        .sort((a, b) => a.bay! - b.bay!);
      expect(parked.length).toBe(classified.length);
      const byBay = classified.slice().sort((a, b) => a.coolDown!.bay! - b.coolDown!.bay!);
      for (const c of byBay) {
        expect(c.coolDown!.phase).toBe('PARKED');
        expect(c.speedKmh).toBe(0);
        expect(Math.abs((c.simLane ?? 0) - track.pitLane)).toBeLessThan(0.05);
      }
      const front = byBay[0];
      expect(front.lapProgress).toBeGreaterThan(COOL_DOWN.frontBay - 0.01);
      for (let i = 1; i < byBay.length; i++) {
        const gapM = (byBay[i - 1].lapProgress - byBay[i].lapProgress) * track.worldLenM;
        expect(gapM).toBeGreaterThan(5.5);
        expect(gapM).toBeLessThan(8);
      }
    }, 60000);
  }
});
