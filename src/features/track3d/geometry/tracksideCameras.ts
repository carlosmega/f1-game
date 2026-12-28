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
  /** Share of the lap before the corner from which the car stays in view until it arrives. */
  reach: number;
}

const STATION_COUNT = 12;

function wrapSignedProgressDelta(delta: number): number {
  let d = delta;
  while (d > 0.5) d -= 1;
  while (d < -0.5) d += 1;
  return d;
}

/** Part of the lap before and after its corner that a station covers (see the selection below). */
const COVER_BEFORE = 0.09;
const COVER_AFTER = 0.024;
/** Furthest ahead of the car, as a share of the lap, a station may be when it takes over. */
const MAX_AHEAD = 0.115;
/** Furthest past a station the car may run while the next one still has a hill in the way. */
const MAX_BEHIND = 0.065;
/**
 * Stretch of the lap, as [from, to] progress, over which a station is the one on air: from where
 * it first sees the car coming until the car is past it.
 */
export function stationCoverage(station: Pick<TracksideCameraStation, 'progress' | 'reach'>): [number, number] {
  const before = Math.min(MAX_AHEAD, Math.max(0.02, station.reach));
  return [station.progress - before, station.progress + COVER_AFTER + 0.01];
}

/** Tallest crane, over the usual tripod height (m). */
const MAX_EXTRA_HEIGHT = 14;
/** Anything lower than this over the road on the line of sight hides the car: barriers, banks. */
const SIGHT_CLEARANCE = 0.9;
const BARRIER_TOP = 1.3;

/** Rough height of the ground `d` metres outside a barrier, on the high side (`terrain.ts` has the real one). */
function bankHeight(roadY: number, d: number): number {
  if (d < 9) return roadY * (1 - (0.3 * d) / 9) + 0.8;
  if (d < 24) return roadY * (0.7 - (0.46 * (d - 9)) / 15) + 0.8;
  if (d < 48) return roadY * (0.24 - (0.24 * (d - 24)) / 24);
  return 0;
}

/**
 * Share (0..1) of the stretch a station covers from which its camera sees the car, over the
 * barriers and the banks that carry the rest of the track. On hilly circuits a low tripod can
 * have a whole hillside in front of it.
 */
export function stationSightline(
  samples: readonly HighResTrackSample[],
  station: Pick<TracksideCameraStation, 'progress' | 'x' | 'y' | 'z'>
): number {
  const n = samples.length;
  const from = Math.round((station.progress - COVER_BEFORE) * n);
  const to = Math.round((station.progress + COVER_AFTER) * n);
  const step = Math.max(1, Math.round((to - from) / 24));
  let seen = 0;
  let total = 0;
  for (let i = from; i <= to; i += step) {
    total++;
    if (seesCar(samples, station, i)) seen++;
  }
  return total > 0 ? seen / total : 1;
}

/** Whether a camera at `station` sees a car on sample `i` of the track. */
function seesCar(
  samples: readonly HighResTrackSample[],
  station: Pick<TracksideCameraStation, 'x' | 'y' | 'z'>,
  i: number
): boolean {
  const n = samples.length;
  const car = samples[((i % n) + n) % n];
  const reach = Math.max(1, Math.hypot(car.x - station.x, car.z - station.z));
  const carY = car.y + 0.95;
  // The barrier beside the car itself, which hides it from a camera down the hill.
  const lateral = (station.x - car.x) * car.rx + (station.z - car.z) * car.rz;
  const ownWall = lateral > 0 ? car.wallOffR : car.wallOffL;
  if (
    Math.abs(lateral) > ownWall &&
    carY + ((station.y - carY) * ownWall) / Math.abs(lateral) < car.y + BARRIER_TOP
  ) {
    return false;
  }
  for (let j = 0; j < n; j += 3) {
    const s = samples[j];
    // Where along the line of sight this bit of track lies, and how far to its side.
    const px = s.x - station.x;
    const pz = s.z - station.z;
    const t = (px * (car.x - station.x) + pz * (car.z - station.z)) / (reach * reach);
    if (t <= 0.02 || t >= 1) continue;
    const side = Math.abs(px * (car.z - station.z) - pz * (car.x - station.x)) / reach;
    const edge = Math.max(s.wallOffL, s.wallOffR) + 0.6;
    const ground = side <= edge ? s.y + SIGHT_CLEARANCE : bankHeight(s.y, side - edge);
    if (ground < 1) continue;
    // The open road right around the car is not in the way.
    if ((1 - t) * reach < edge * 0.6) continue;
    if (station.y + (carY - station.y) * t < ground) return false;
  }
  return true;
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

    const station: TracksideCameraStation = {
      index: z,
      progress,
      x: s.x + s.rx * (side * lateralDist) + leadX,
      y: s.y + height - side * lateralDist * Math.sin(s.bankAngle),
      z: s.z + s.rz * (side * lateralDist) + leadZ,
      baseFov: bestCurv > 0.014 ? 30 : 27,
      reach: 0,
    };
    // Raise the crane only as far as it takes to see over what is in front of it.
    const baseY = station.y;
    let bestY = baseY;
    let bestSeen = stationSightline(samples, station);
    for (let extra = 2; extra <= MAX_EXTRA_HEIGHT && bestSeen < 0.75; extra += 2) {
      const seen = stationSightline(samples, { ...station, y: baseY + extra });
      if (seen > bestSeen + 0.02) {
        bestSeen = seen;
        bestY = baseY + extra;
      }
    }
    station.y = bestY;
    const stride = Math.max(1, Math.round(n / 240));
    let back = 0;
    while (back < MAX_AHEAD * n && seesCar(samples, station, bestIdx - back - stride)) back += stride;
    station.reach = back / n;
    stations.push(station);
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
    if (dsAhead >= -COVER_AFTER && dsAhead <= MAX_AHEAD) {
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
  // Stay on the last camera until the next one can actually see the car coming.
  const cur = currentIdx !== null ? stations[currentIdx] : undefined;
  if (cur && cur !== best) {
    const past = wrapSignedProgressDelta(lapProgress - cur.progress);
    const toNext = wrapSignedProgressDelta(best.progress - lapProgress);
    if (past > 0 && past <= MAX_BEHIND && toNext > best.reach) return cur;
  }
  return best;
}
