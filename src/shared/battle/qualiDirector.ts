import type { RaceFrame } from '../../sim/protocol';

/**
 * Who the cameras follow in qualifying. While the player's chosen car is on track, it is that
 * car; while it waits in the garage, the most interesting lap in progress, held until it ends.
 */
export const qualiFocus: { driverId: string | null } = { driverId: null };

export function watchedQualiCar(frame: RaceFrame, selectedId: string): string {
  const find = (id: string | null) => frame.cars.find((c) => c.driverId === id);
  const onTrack = (c: RaceFrame['cars'][number] | undefined) => c && !c.inGarage && !c.dnf;
  const pick = (id: string) => (qualiFocus.driverId = id);

  if (onTrack(find(selectedId))) return pick(selectedId);
  const held = find(qualiFocus.driverId);
  if (held && onTrack(held) && held.quali?.phase === 'FLY') return held.driverId;

  const flying = frame.cars.filter((c) => onTrack(c) && c.quali?.phase === 'FLY');
  const best =
    flying.find((c) => c.isPlayer) ??
    // The lap that has just begun lasts longest on screen; the leaders come first in a tie.
    flying.sort((a, b) => a.lapProgress - b.lapProgress)[0] ??
    (held && onTrack(held) ? held : undefined) ??
    frame.cars.find((c) => onTrack(c) && c.isPlayer) ??
    frame.cars.find((c) => onTrack(c));
  return pick(best?.driverId ?? selectedId);
}
