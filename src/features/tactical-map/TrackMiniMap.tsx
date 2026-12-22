import { useEffect, useRef } from 'react';
import { getCircuitById, getInterpolatedTrackPose } from '../../domain/circuits/circuits';
import { COMPOUND_SPECS } from '../../domain/physics/physics';
import type { RaceFrame } from '../../sim/protocol';
import type { SimWorkerClient } from '../../sim/simClient';
import { evaluateDnfRecovery } from '../track3d/geometry/carKinematics';
import {
  computeTrackBounds,
  createMiniMapProjector,
  findClosestDriverHit,
  type DriverHitBox,
} from './miniMapProjection';

interface TrackMiniMapProps {
  simClient: SimWorkerClient;
  circuitId: string;
  selectedDriverId: string;
  onSelectDriver: (driverId: string) => void;
}

/**
 * Lightweight live circuit mini-map rendered on top of 3D camera views.
 * Reads interpolated car progress directly from `simClient` inside rAF so it causes zero
 * React re-renders per simulation tick.
 */
export function TrackMiniMap({
  simClient,
  circuitId,
  selectedDriverId,
  onSelectDriver,
}: TrackMiniMapProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const selectedRef = useRef(selectedDriverId);
  const hitBoxesRef = useRef<DriverHitBox[]>([]);

  useEffect(() => {
    selectedRef.current = selectedDriverId;
  }, [selectedDriverId]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const circuit = getCircuitById(circuitId);
    const pts = circuit.sampledPoints ?? [];
    const bounds = computeTrackBounds(pts);

    let width = 212;
    let height = 146;
    let project = createMiniMapProjector(bounds, width, height, 14, 14);

    const resize = () => {
      const parent = canvas.parentElement;
      if (!parent) return;
      const rect = parent.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      width = Math.max(80, rect.width);
      height = Math.max(60, rect.height);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      project = createMiniMapProjector(bounds, width, height, 14, 14);
    };

    resize();
    const ro = new ResizeObserver(resize);
    if (canvas.parentElement) ro.observe(canvas.parentElement);

    let animId = 0;

    const renderFrame = (timeMs: number) => {
      const state: RaceFrame | null = simClient.latestFrame;
      const isWet = Boolean(state && state.trackWetness > 25);
      const showStraights = !state || state.trackWetness <= 38;

      ctx.clearRect(0, 0, width, height);

      if (pts.length > 2) {
        // Outer track casing
        ctx.beginPath();
        pts.forEach((p, idx) => {
          const { sx, sy } = project(p.x, p.z);
          if (idx === 0) ctx.moveTo(sx, sy);
          else ctx.lineTo(sx, sy);
        });
        ctx.closePath();
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        ctx.strokeStyle = isWet ? '#1e3a5f' : 'rgba(148, 163, 184, 0.34)';
        ctx.lineWidth = 7.5;
        ctx.stroke();

        // Inner asphalt ribbon
        ctx.strokeStyle = isWet ? '#172554' : '#1e293b';
        ctx.lineWidth = 4.5;
        ctx.stroke();

        // Subtle X-mode straight highlights when dry enough
        if (showStraights) {
          ctx.lineWidth = 2;
          ctx.strokeStyle = 'rgba(56, 189, 248, 0.55)';
          ctx.beginPath();
          for (let i = 0; i < pts.length; i++) {
            const a = pts[i];
            if (!a.isStraight) continue;
            const b = pts[(i + 1) % pts.length];
            const pa = project(a.x, a.z);
            const pb = project(b.x, b.z);
            ctx.moveTo(pa.sx, pa.sy);
            ctx.lineTo(pb.sx, pb.sy);
          }
          ctx.stroke();
        }

        // Start / finish perpendicular tick
        const sf = project(pts[0].x, pts[0].z);
        const sfNext = project(pts[2 % pts.length].x, pts[2 % pts.length].z);
        const ang = Math.atan2(sfNext.sy - sf.sy, sfNext.sx - sf.sx) + Math.PI / 2;
        ctx.strokeStyle = '#f8fafc';
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.moveTo(sf.sx - Math.cos(ang) * 5.5, sf.sy - Math.sin(ang) * 5.5);
        ctx.lineTo(sf.sx + Math.cos(ang) * 5.5, sf.sy + Math.sin(ang) * 5.5);
        ctx.stroke();
      }

      if (state) {
        const selectedId = selectedRef.current;

        // Pit exit projection ghost for selected car
        const proj = state.pitProjections[selectedId];
        if (proj) {
          const ghostPose = getInterpolatedTrackPose(circuit, proj.predictedLapProgress);
          const gp = project(ghostPose.x, ghostPose.z);
          const pulse = 1 + Math.sin(timeMs * 0.008) * 0.16;
          const color = proj.inTraffic ? '#f97316' : '#22c55e';

          ctx.save();
          ctx.setLineDash([2.5, 2]);
          ctx.strokeStyle = color;
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.arc(gp.sx, gp.sy, 6.5 * pulse, 0, Math.PI * 2);
          ctx.stroke();
          ctx.setLineDash([]);

          ctx.font = '700 8px "JetBrains Mono", monospace';
          const tag = `P${proj.predictedPosition}`;
          const tw = ctx.measureText(tag).width + 4;
          const tagX = Math.max(4, Math.min(width - tw - 4, gp.sx - tw / 2));
          const tagY = gp.sy < 20 ? gp.sy + 14 : gp.sy - 8;
          ctx.fillStyle = 'rgba(9, 12, 18, 0.86)';
          ctx.fillRect(tagX, tagY - 7, tw, 10);
          ctx.fillStyle = color;
          ctx.fillText(tag, tagX + 2, tagY + 1);
          ctx.restore();
        }

        // Draw cars back-to-front: rivals -> player teammate -> selected car
        const sortedForDraw = [...state.cars].sort((a, b) => {
          if (a.driverId === selectedId) return 1;
          if (b.driverId === selectedId) return -1;
          if (a.isPlayer !== b.isPlayer) return a.isPlayer ? 1 : -1;
          return b.position - a.position;
        });

        const nextHitBoxes: DriverHitBox[] = [];

        for (const car of sortedForDraw) {
          if (car.inGarage) continue;
          const pose = getInterpolatedTrackPose(
            circuit,
            simClient.renderLapProgress(car.driverId) ?? car.lapProgress
          );
          const p = project(pose.x, pose.z);
          const isSelected = car.driverId === selectedId;
          const radius = isSelected ? 4.8 : car.isPlayer ? 4.0 : 2.8;

          nextHitBoxes.push({ driverId: car.driverId, x: p.sx, y: p.sy });

          if (car.dnf) {
            const recovery = evaluateDnfRecovery(state.elapsedTime, car.incident, true);
            if (recovery.removed) continue;
            ctx.save();
            ctx.globalAlpha = Math.max(0.2, recovery.scale);
            ctx.strokeStyle = '#ef4444';
            ctx.lineWidth = 1.8;
            const r = 3.5;
            ctx.beginPath();
            ctx.moveTo(p.sx - r, p.sy - r);
            ctx.lineTo(p.sx + r, p.sy + r);
            ctx.moveTo(p.sx + r, p.sy - r);
            ctx.lineTo(p.sx - r, p.sy + r);
            ctx.stroke();
            ctx.restore();
            continue;
          }

          // Incident or heavy damage pulse ring
          if (car.incident || (car.damage ?? 0) >= 20) {
            const pulse = 1 + Math.sin(timeMs * 0.012) * 0.24;
            ctx.beginPath();
            ctx.arc(p.sx, p.sy, (radius + 3.5) * pulse, 0, Math.PI * 2);
            ctx.strokeStyle = car.incident ? 'rgba(239, 68, 68, 0.9)' : 'rgba(245, 158, 11, 0.8)';
            ctx.lineWidth = 1.4;
            ctx.stroke();
          }

          // Override active glow
          if (car.overrideActive) {
            ctx.beginPath();
            ctx.arc(p.sx, p.sy, radius + 3.5, 0, Math.PI * 2);
            ctx.fillStyle = 'rgba(56, 189, 248, 0.42)';
            ctx.fill();
          }

          if (isSelected) {
            const haloPulse = 1 + Math.sin(timeMs * 0.006) * 0.14;
            ctx.beginPath();
            ctx.arc(p.sx, p.sy, (radius + 3.4) * haloPulse, 0, Math.PI * 2);
            ctx.strokeStyle = 'rgba(255, 255, 255, 0.52)';
            ctx.lineWidth = 1.2;
            ctx.stroke();
          }

          if (isSelected || car.isPlayer) {
            // Tyre compound outer ring
            ctx.beginPath();
            ctx.arc(p.sx, p.sy, radius + 1.4, 0, Math.PI * 2);
            ctx.fillStyle = COMPOUND_SPECS[car.compound].color;
            ctx.fill();

            // Team color body
            ctx.beginPath();
            ctx.arc(p.sx, p.sy, radius, 0, Math.PI * 2);
            ctx.fillStyle = car.teamColor;
            ctx.fill();

            if (isSelected) {
              ctx.strokeStyle = '#ffffff';
              ctx.lineWidth = 1.2;
              ctx.stroke();
            }
          } else {
            ctx.beginPath();
            ctx.arc(p.sx, p.sy, radius, 0, Math.PI * 2);
            ctx.fillStyle = car.teamColor;
            ctx.fill();
            ctx.strokeStyle = 'rgba(9, 12, 18, 0.85)';
            ctx.lineWidth = 1;
            ctx.stroke();
          }

          // Compact code pill for selected, player cars, and race leader
          if (isSelected || car.isPlayer || car.position === 1) {
            ctx.font = isSelected
              ? '700 8.5px "JetBrains Mono", monospace'
              : '600 8.5px "JetBrains Mono", monospace';
            const label = car.code;
            const labelW = ctx.measureText(label).width + 5;
            const preferredX = p.sx + 7;
            const lx =
              preferredX + labelW > width - 4
                ? Math.max(4, p.sx - labelW - 6)
                : Math.max(4, preferredX);
            const ly = Math.max(12, Math.min(height - 4, p.sy - 2));

            ctx.fillStyle = 'rgba(9, 12, 18, 0.86)';
            ctx.fillRect(lx, ly - 8, labelW, 11);
            ctx.fillStyle = isSelected ? '#ffffff' : '#e2e8f0';
            ctx.fillText(label, lx + 2.5, ly + 0.5);
          }
        }

        hitBoxesRef.current = nextHitBoxes;
      }

      animId = requestAnimationFrame(renderFrame);
    };

    animId = requestAnimationFrame(renderFrame);

    return () => {
      cancelAnimationFrame(animId);
      ro.disconnect();
    };
  }, [simClient, circuitId]);

  const handleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const hit = findClosestDriverHit(hitBoxesRef.current, e.clientX - rect.left, e.clientY - rect.top, 16);
    if (hit) {
      onSelectDriver(hit);
    }
  };

  return (
    <canvas
      ref={canvasRef}
      onClick={handleClick}
      className="minimap-canvas"
      aria-label="Minimapa en vivo del circuito"
    />
  );
}
