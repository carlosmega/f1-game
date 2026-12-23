import { describe, expect, it } from 'vitest';
import { getCircuitById } from '../circuits/circuits';
import { DUEL_CROSS_M, DUEL_ROOM_M, duelGeometry, duelLanes, duelOutcome } from '../race/duels';
import { createInitialRaceState, stepRaceSimulation } from '../race/raceSimulator';
import { getSimTrack2D, sampleSimTrack2D } from '../race/simTrack2D';
import { getSpeedProfile } from '../race/speedProfile';
import { SeededRNG } from '../rng';
import type { DuelState } from '../types';

const circuit = getCircuitById('monza');
const track = getSimTrack2D(circuit);
const profile = getSpeedProfile(circuit);
const zone = profile.zones[0];
const L = track.worldLenM;
const span = duelGeometry(zone, zone.brake, L);
const inLane = zone.inside * (track.maxPassLane - 0.85);
/** Metres towards the outside of the corner. */
const outward = (lane: number) => (inLane - lane) * zone.inside;

const duel = (over: Partial<DuelState>): DuelState => ({
  targetId: 'x',
  zone: 0,
  style: 'DIVEBOMB',
  win: true,
  covers: false,
  side: zone.inside,
  sec: 3,
  startGapM: 20,
  startAtM: -300,
  ...over,
});
const at = (metres: number) => ({ ...span, at: metres });
const midExit = span.apex + 0.8 * (span.exit - span.apex);

describe('lines through the corner of an overtake', () => {
  it('the car that wins the apex runs out to the exit, and the other gives way', () => {
    const line = -inLane * 0.8;
    const side = duelLanes(duel({}), zone, at(midExit), -3, line, 0, track, inLane);
    // No longer pinned to the inside kerb: well on its way to the racing line.
    expect(outward(side.attacker)).toBeGreaterThan(2);
    // Still overlapped: the car on the outside keeps a width away, on the outside.
    expect(side.defender).not.toBeNull();
    expect(outward(side.defender!) - outward(side.attacker)).toBeGreaterThanOrEqual(0);
    expect(Math.abs(side.defender! - side.attacker)).toBeLessThanOrEqual(DUEL_ROOM_M + 1e-6);
    // Clear behind: it takes the racing line again, in single file.
    expect(duelLanes(duel({}), zone, at(midExit), -DUEL_CROSS_M - 1, line, 0, track, inLane).defender).toBeNull();
  });

  it('a lunge that is too late slides wide and is passed back on the inside', () => {
    const deep = duel({ win: false, deep: true });
    const before = duelLanes(deep, zone, at(span.apex * 0.8), 1, 0, 0, track, inLane);
    // Not clear yet: an ordinary fight for the apex, attacker inside.
    expect(Math.abs(before.attacker - inLane)).toBeLessThan(0.1);
    const clear = duelLanes(deep, zone, at(span.apex * 0.8), -DUEL_CROSS_M - 0.5, 0, 0, track, inLane);
    expect(outward(clear.attacker)).toBeGreaterThan(1);
    expect(clear.defender).toBeCloseTo(inLane, 6);
    // Once the lines have crossed they stay crossed, even with the cars level again.
    const crossed = duelLanes(deep, zone, at(midExit), 0.5, 0, inLane, track, inLane - zone.inside * 3);
    expect(crossed.defender).toBeCloseTo(inLane, 6);
    expect(outward(crossed.attacker)).toBeGreaterThan(3);
  });

  it('being ahead at the apex of a lunge that is too late is not the place', () => {
    const deep = duel({ win: false, deep: true });
    expect(duelOutcome(deep, at(span.apex), -8)).toBe('RUNNING');
    expect(duelOutcome(duel({}), at(span.apex), -8)).toBe('WON');
    expect(duelOutcome(deep, at(span.exit + 30), 6)).toBe('LOST');
  });

  it('a move held on the inside lets the car ahead take its exit', () => {
    const held = duelLanes(duel({ win: false }), zone, at(midExit), 2, 0, 0, track, inLane);
    expect(held.attacker).toBeCloseTo(inLane, 6);
    expect(held.defender).toBeNull();
  });

  it('round the outside and ahead: both cars use the whole exit, a width apart', () => {
    const out = duel({ style: 'OUTSIDE', side: zone.inside === 1 ? -1 : 1 });
    const apex = duelLanes(out, zone, at(span.apex), -1, 0, inLane, track);
    const exit = duelLanes(out, zone, at(span.exit), -3, 0, inLane, track);
    expect(outward(exit.attacker)).toBeGreaterThan(outward(apex.attacker) + 1);
    expect(exit.defender).not.toBeNull();
    expect(Math.abs(exit.attacker - exit.defender!)).toBeGreaterThanOrEqual(DUEL_ROOM_M - 1e-6);
  });
});

describe('cars in a move drive the planned line', () => {
  it('Monza: the attacker reaches the inside at the apex and nobody jumps sideways', () => {
    const state = createInitialRaceState({ circuitId: 'monza', playerTeamId: 'haas', seed: 51, forceWeather: 'DRY', difficulty: 'REALISTIC' });
    state.status = 'RACING';
    const rng = new SeededRNG(51);
    const prev = new Map<string, number>();
    let apexTicks = 0;
    let onLine = 0;
    let maxStep = 0;
    let crossings = 0;
    const side = new Map<string, number>();
    while (state.elapsedTime < 420) {
      stepRaceSimulation(state, 0.05, rng);
      for (const car of state.cars) {
        const lane = car.simLane ?? 0;
        const before = prev.get(car.driverId);
        const d = car.duel;
        if (d && before !== undefined && !car.incident) maxStep = Math.max(maxStep, Math.abs(lane - before));
        prev.set(car.driverId, lane);
        if (!d || d.zone < 0) {
          side.delete(car.driverId);
          continue;
        }
        const z = profile.zones[d.zone];
        const geo = duelGeometry(z, car.lapProgress, L);
        const target = state.cars.find((c) => c.driverId === d.targetId)!;
        // Which side of its rival the attacker is on: a change of sign is a crossing of lines.
        const rel = Math.sign(lane - (target.simLane ?? 0));
        const was = side.get(car.driverId);
        if (was !== undefined && rel !== 0 && was !== rel && geo.at > 0) crossings++;
        if (rel !== 0) side.set(car.driverId, rel);
        if (d.style !== 'DIVEBOMB' || !d.win || geo.at < geo.apex - 30 || geo.at > geo.apex) continue;
        apexTicks++;
        const want = duelLanes(d, z, geo, (target.totalProgress - car.totalProgress) * L, sampleSimTrack2D(track, car.lapProgress).racingLineLane, target.simLane ?? 0, track, lane);
        if (Math.abs(lane - want.attacker) < 0.9) onLine++;
      }
    }
    expect(apexTicks).toBeGreaterThan(15);
    // Before, the racing line swept the car along and it ended up on the kerb whatever the plan.
    expect(onLine / apexTicks).toBeGreaterThan(0.8);
    // 0.05 s at the fastest a car changes lane.
    expect(maxStep).toBeLessThan(0.35);
    // Cars swap sides during the corner: they fall in behind, or cut back underneath.
    expect(crossings).toBeGreaterThan(4);
  }, 60000);
});
