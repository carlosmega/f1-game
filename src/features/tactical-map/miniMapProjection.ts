export interface MiniMapPoint {
  x: number;
  z: number;
}

export interface TrackBounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  spanX: number;
  spanZ: number;
}

export interface DriverHitBox {
  driverId: string;
  x: number;
  y: number;
}

export function computeTrackBounds(pts: ReadonlyArray<MiniMapPoint>): TrackBounds {
  if (pts.length === 0) {
    return { minX: 0, maxX: 1, minZ: 0, maxZ: 1, spanX: 1, spanZ: 1 };
  }

  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;

  for (const p of pts) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.z < minZ) minZ = p.z;
    if (p.z > maxZ) maxZ = p.z;
  }

  return {
    minX,
    maxX,
    minZ,
    maxZ,
    spanX: Math.max(1, maxX - minX),
    spanZ: Math.max(1, maxZ - minZ),
  };
}

export function createMiniMapProjector(
  bounds: TrackBounds,
  width: number,
  height: number,
  padX = 14,
  padY = 14
): (x: number, z: number) => { sx: number; sy: number } {
  const availW = Math.max(1, width - padX * 2);
  const availH = Math.max(1, height - padY * 2);
  const scale = Math.min(availW / bounds.spanX, availH / bounds.spanZ);
  const offsetX = padX + (availW - bounds.spanX * scale) * 0.5;
  const offsetY = padY + (availH - bounds.spanZ * scale) * 0.5;

  return (x: number, z: number) => ({
    sx: offsetX + (x - bounds.minX) * scale,
    sy: offsetY + (z - bounds.minZ) * scale,
  });
}

export function findClosestDriverHit(
  hitBoxes: ReadonlyArray<DriverHitBox>,
  x: number,
  y: number,
  maxDist = 16
): string | null {
  let closestId: string | null = null;
  let closestDist = Infinity;

  for (const box of hitBoxes) {
    const dist = Math.hypot(box.x - x, box.y - y);
    if (dist <= maxDist && dist < closestDist) {
      closestDist = dist;
      closestId = box.driverId;
    }
  }

  return closestId;
}
