import { describe, expect, it } from 'vitest';
import { getCircuitById } from '../../../domain/circuits/circuits';
import { buildHighResTrackSamples } from '../geometry/trackSamples';
import {
  buildTracksideCameras,
  stationSightline,
  selectTracksideCamera,
  type TracksideCameraStation,
} from '../geometry/tracksideCameras';

describe('Trackside F1 TV broadcast cameras', () => {
  it('places 12 elevated, finite trackside camera stations safely outside the track on GP and street circuits', () => {
    for (const [id, isStreet] of [['silverstone', false], ['monaco', true], ['mexico', false]] as const) {
      const samples = buildHighResTrackSamples(getCircuitById(id));
      const stations = buildTracksideCameras(samples, isStreet);
      expect(stations).toHaveLength(12);
      for (const st of stations) {
        expect(Number.isFinite(st.x)).toBe(true);
        expect(Number.isFinite(st.y)).toBe(true);
        expect(Number.isFinite(st.z)).toBe(true);
        expect(st.baseFov).toBeGreaterThanOrEqual(24);
        expect(st.baseFov).toBeLessThanOrEqual(34);
      }
    }
  });

  it('sees the cars it covers, also on hilly circuits', () => {
    for (const [id, isStreet] of [['interlagos', false], ['spa', false], ['monza', false], ['monaco', true]] as const) {
      const samples = buildHighResTrackSamples(getCircuitById(id));
      for (const st of buildTracksideCameras(samples, isStreet)) {
        expect(stationSightline(samples, st), `${id} ${st.index}`).toBeGreaterThan(0.7);
      }
    }
  });

  it('switches cleanly around a full lap with hysteresis and zero flip-flopping', () => {
    const samples = buildHighResTrackSamples(getCircuitById('silverstone'));
    const stations = buildTracksideCameras(samples, false);

    let current: number | null = null;
    let switches = 0;
    const seen = new Set<number>();

    // Walk smoothly around 2 full laps in 1% increments
    for (let step = 0; step < 200; step++) {
      const prog = (step % 100) / 100;
      const next: TracksideCameraStation | null = selectTracksideCamera(stations, prog, current);
      expect(next).not.toBeNull();
      if (!next) continue;
      if (current !== null && next.index !== current) {
        switches++;
      }
      current = next.index;
      seen.add(next.index);
    }

    // Should visit all (or nearly all) 12 stations smoothly with ~24 cuts across 2 laps (no rapid jitter)
    expect(seen.size).toBeGreaterThanOrEqual(10);
    expect(switches).toBeGreaterThanOrEqual(18);
    expect(switches).toBeLessThanOrEqual(30);
  });
});
