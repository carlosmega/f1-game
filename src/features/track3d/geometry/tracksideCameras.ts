import type { HighResTrackSample } from './trackSamples';

export interface TracksideCameraStation {
  /** Station index (0..count-1) around the circuit. */
  index: number;
  /** Normalized lap progress (0..1) of the focal apex / straight point. */
  progress: number;
  /** World-space fixed camera tripod position (elevated trackside gantry/crane). */
  x: number;
  y: number;
  z: number;
  /** Base telephoto FOV (degrees) tuned to the openness of this section. */
  baseFov: number;
}

const STATION_COUNT = 12;

function wrapSignedProgressDelta(delta: number): number {
  let d = delta;
  while (d > 0.5) d -= 1;
  while (d < -0.5) d += 1;
  return d;
}

/**
 * Generates 12 realistic F1 TV trackside camera crane positions around any circuit.
 * Places each tripod safely outside the barrier overlooking apexes and braking zones,
 * keeping start/finish clear of the pit building roof.
 */
export function buildTracksideCameras(
  samples: HighResTrackSample[],
  isStreet: boolean
): TracksideCameraStation[] {
  const n = samples.length;
  if (n < 12) return [];

  const stations: TracksideCameraStation[] = [];
  const segSize = n / STATION_COUNT;

  for (let z = 0; z < STATION_COUNT; z++) {
    const startIdx = Math.floor(z * segSize);
    const endIdx = Math.max(startIdx + 1, Math.floor((z + 1) * segSize));

    // Pick the sharpest corner apex inside this zone (or zone midpoint on pure straights)
    let bestIdx = Math.floor((startIdx + endIdx) / 2) % n;
    let bestCurv = -1;
    for (let i = startIdx; i < endIdx; i++) {
      const idx = i % n;
      const c = Math.abs(samples[idx].signedCurvature);
      if (c > bestCurv) {
        bestCurv = c;
        bestIdx = idx;
      }
    }

    const s = samples[bestIdx];
    const progress = bestIdx / n;

    // Place start/finish camera on the left (pit-wall opposite side) so pit roof never blocks the shot.
    // Elsewhere place on the outside of corners for classic F1 TV sweeping-apex framing.
    let side: number;
    if (progress < 0.08 || progress > 0.92) {
      side = -1;
    } else if (bestCurv > 0.008) {
      // signedCurvature > 0 = right turn -> outside is left (-1); < 0 = left turn -> outside is right (+1)
      side = s.signedCurvature > 0 ? -1 : 1;
    } else {
      side = z % 2 === 0 ? -1 : 1;
    }

    const wallMag = side > 0 ? s.wallOffR : s.wallOffL;
    const lateralDist = wallMag + (isStreet ? 3.2 : 4.6);
    const height = isStreet ? 5.4 : 6.0;
    // Place camera slightly downstream of the apex (+12 m along tangent) so cars charge toward the lens
    const leadX = Math.sin(s.heading) * 12;
    const leadZ = Math.cos(s.heading) * 12;

    stations.push({
      index: z,
      progress,
      x: s.x + s.rx * (side * lateralDist) + leadX,
      y: s.y + height - side * lateralDist * Math.sin(s.bankAngle),
      z: s.z + s.rz * (side * lateralDist) + leadZ,
      baseFov: bestCurv > 0.014 ? 30 : 27,
    });
  }

  return stations;
}

/**
 * Selects the active F1 TV trackside camera for the focused car with hysteresis.
 * Keeps the shot steady from approach (~9% lap ahead) until cleanly past (~2.4% lap behind)
 * so cuts feel like a real F1 broadcast director and never flicker.
 */
export function selectTracksideCamera(
  stations: readonly TracksideCameraStation[],
  lapProgress: number,
  currentIdx: number | null
): TracksideCameraStation | null {
  if (stations.length === 0) return null;

  if (currentIdx !== null && currentIdx >= 0 && currentIdx < stations.length) {
    const cur = stations[currentIdx];
    const dsAhead = wrapSignedProgressDelta(cur.progress - lapProgress);
    if (dsAhead >= -0.024 && dsAhead <= 0.115) {
      return cur;
    }
  }

  // Pick the nearest upcoming station just ahead of the car (preferring cars charging into frame)
  let best = stations[0];
  let bestScore = Infinity;
  for (const st of stations) {
    const dsAhead = wrapSignedProgressDelta(st.progress - lapProgress);
    // Ideal fresh cut: station is 0.01..0.09 lap ahead of the car
    const score = dsAhead >= -0.012 ? dsAhead : dsAhead + 1.0;
    if (score < bestScore) {
      bestScore = score;
      best = st;
    }
  }
  return best;
}
