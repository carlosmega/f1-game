import { useEffect, useRef } from 'react';
import { getCircuitById, getInterpolatedTrackPose } from '../../domain/circuits/circuits';
import { COMPOUND_SPECS } from '../../domain/physics/physics';
import { TRACK_SCALE } from '../track3d/constants';
import { evaluateDnfRecovery } from '../track3d/geometry/carKinematics';
import { buildHighResTrackSamples } from '../track3d/geometry/trackSamples';
import { getCircuitVisualTheme } from '../track3d/themes/circuitThemes';
import type { RaceFrame } from '../../sim/protocol';
import type { SimWorkerClient } from '../../sim/simClient';

function racingLineStrokeCss(signal: number): string {
  const s = Math.max(-1, Math.min(1, signal));
  if (s < 0) {
    // -1 red (#ff3b3b) -> 0 yellow (#facc15)
    const t = s + 1;
    const r = Math.round(255 + (250 - 255) * t);
    const g = Math.round(59 + (204 - 59) * t);
    const b = Math.round(59 + (21 - 59) * t);
    return `rgba(${r}, ${g}, ${b}, 0.92)`;
  }
  // 0 yellow (#facc15) -> +0.72..+1 green (#22c55e)
  const t = Math.min(1, s / 0.72);
  const r = Math.round(250 + (34 - 250) * t);
  const g = Math.round(204 + (197 - 204) * t);
  const b = Math.round(21 + (94 - 21) * t);
  return `rgba(${r}, ${g}, ${b}, 0.9)`;
}

interface TacticalMap2DProps {
  simClient: SimWorkerClient;
  circuitId: string;
  selectedDriverId: string;
  showRacingLine?: boolean;
  onSelectDriver: (driverId: string) => void;
}

export function TacticalMap2D({
  simClient,
  circuitId,
  selectedDriverId,
  showRacingLine = true,
  onSelectDriver,
}: TacticalMap2DProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const selectedRef = useRef(selectedDriverId);
  selectedRef.current = selectedDriverId;
  const showRacingLineRef = useRef(showRacingLine);
  showRacingLineRef.current = showRacingLine;

  const hitBoxesRef = useRef<Array<{ driverId: string; x: number; y: number }>>([]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const circuit = getCircuitById(circuitId);
    const pts = circuit.sampledPoints ?? [];
    const highResSamples = buildHighResTrackSamples(circuit);
    const isStreet = Boolean(getCircuitVisualTheme(circuit.id).isStreetCircuit);
    const maxLineMag = isStreet ? 2.75 : 3.55;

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

    const spanX = Math.max(1, maxX - minX);
    const spanZ = Math.max(1, maxZ - minZ);

    let width = 600;
    let height = 380;

    const resize = () => {
      const parent = canvas.parentElement;
      if (!parent) return;
      const rect = parent.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      width = Math.max(260, rect.width);
      height = Math.max(220, rect.height);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    resize();
    const ro = new ResizeObserver(resize);
    if (canvas.parentElement) ro.observe(canvas.parentElement);

    const project = (x: number, z: number) => {
      const padX = 40;
      const padTop = 76;
      const padBottom = 88;
      const availW = Math.max(120, width - padX * 2);
      const availH = Math.max(120, height - padTop - padBottom);
      const scale = Math.min(availW / spanX, availH / spanZ);
      const offsetX = (width - spanX * scale) * 0.5;
      const offsetY = padTop + (availH - spanZ * scale) * 0.5;
      return {
        sx: offsetX + (x - minX) * scale,
        sy: offsetY + (z - minZ) * scale,
      };
    };

    let animId = 0;

    const renderFrame = (timeMs: number) => {
      const state: RaceFrame | null = simClient.latestFrame;
      const drawRacingLine = showRacingLineRef.current;

      // Background carbon tarmac
      ctx.fillStyle = '#0c1017';
      ctx.fillRect(0, 0, width, height);

      // Subtle tactical vignette
      const grad = ctx.createRadialGradient(
        width * 0.5,
        height * 0.5,
        20,
        width * 0.5,
        height * 0.5,
        Math.max(width, height) * 0.7
      );
      grad.addColorStop(0, '#141b26');
      grad.addColorStop(1, '#090c12');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, width, height);

      if (pts.length > 2) {
        // Outer kerb / track border
        ctx.beginPath();
        pts.forEach((p, idx) => {
          const { sx, sy } = project(p.x, p.z);
          if (idx === 0) ctx.moveTo(sx, sy);
          else ctx.lineTo(sx, sy);
        });
        ctx.closePath();
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        ctx.strokeStyle = state && state.trackWetness > 20 ? '#1e3a5f' : '#263042';
        ctx.lineWidth = drawRacingLine ? 20 : 17;
        ctx.stroke();

        // Main asphalt ribbon
        ctx.strokeStyle = state && state.trackWetness > 30 ? '#182436' : '#1b2230';
        ctx.lineWidth = drawRacingLine ? 14 : 11;
        ctx.stroke();

        if (drawRacingLine && highResSamples.length > 4) {
          // Optimal F1 Outside-Inside-Outside Racing Line color-coded by braking/apex/throttle
          const step = 2;
          const n = highResSamples.length;
          ctx.lineWidth = 2.6;
          for (let i = 0; i < n; i += step) {
            const a = highResSamples[i];
            const b = highResSamples[(i + step) % n];
            const pa = project(a.x / TRACK_SCALE, a.z / TRACK_SCALE);
            const pb = project(b.x / TRACK_SCALE, b.z / TRACK_SCALE);
            const offA = (a.racingLineLane / maxLineMag) * 5.2;
            const offB = (b.racingLineLane / maxLineMag) * 5.2;
            ctx.beginPath();
            ctx.moveTo(pa.sx + a.rx * offA, pa.sy + a.rz * offA);
            ctx.lineTo(pb.sx + b.rx * offB, pb.sy + b.rz * offB);
            ctx.strokeStyle = racingLineStrokeCss(a.racingLineSignal);
            ctx.stroke();
          }
        } else {
          // X-Mode Active Aero Straight Zones highlight
          ctx.lineWidth = 3.2;
          for (let i = 0; i < pts.length; i++) {
            const a = pts[i];
            const b = pts[(i + 1) % pts.length];
            const pa = project(a.x, a.z);
            const pb = project(b.x, b.z);
            ctx.beginPath();
            ctx.moveTo(pa.sx, pa.sy);
            ctx.lineTo(pb.sx, pb.sy);
            if (a.isStraight) {
              ctx.strokeStyle = state && state.trackWetness > 38 ? 'rgba(148,163,184,0.35)' : 'rgba(56, 189, 248, 0.72)';
            } else {
              ctx.strokeStyle =
                a.sector === 1
                  ? 'rgba(248, 113, 113, 0.35)'
                  : a.sector === 2
                    ? 'rgba(250, 204, 21, 0.35)'
                    : 'rgba(74, 222, 128, 0.35)';
            }
            ctx.stroke();
          }
        }

        // Start / Finish line marker
        const sf = project(pts[0].x, pts[0].z);
        const sfNext = project(pts[2].x, pts[2].z);
        const ang = Math.atan2(sfNext.sy - sf.sy, sfNext.sx - sf.sx) + Math.PI / 2;
        ctx.strokeStyle = '#f8fafc';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(sf.sx - Math.cos(ang) * 10, sf.sy - Math.sin(ang) * 10);
        ctx.lineTo(sf.sx + Math.cos(ang) * 10, sf.sy + Math.sin(ang) * 10);
        ctx.stroke();

        ctx.fillStyle = 'rgba(226,232,240,0.75)';
        ctx.font = '600 10px "JetBrains Mono", monospace';
        ctx.fillText('META / BOX', sf.sx - 28, Math.min(height - 8, sf.sy + 21));
      }

      // Dynamic rain overlay in 2D mode
      if (state && state.trackWetness > 15) {
        const dropCount = Math.min(90, Math.floor(state.trackWetness * 0.9));
        ctx.strokeStyle = 'rgba(125, 211, 252, 0.25)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        for (let i = 0; i < dropCount; i++) {
          const rx = ((i * 97 + timeMs * 0.14) % width);
          const ry = ((i * 61 + timeMs * 0.42) % height);
          ctx.moveTo(rx, ry);
          ctx.lineTo(rx - 4, ry + 10);
        }
        ctx.stroke();
      }

      if (state) {
        // Draw Pit Exit Projection Ghost for selected player car
        const proj = state.pitProjections[selectedRef.current];
        if (proj) {
          const ghostPose = getInterpolatedTrackPose(circuit, proj.predictedLapProgress);
          const gp = project(ghostPose.x, ghostPose.z);
          const pulse = 1 + Math.sin(timeMs * 0.008) * 0.16;

          ctx.save();
          ctx.setLineDash([4, 3]);
          ctx.strokeStyle = proj.inTraffic ? '#f97316' : '#22c55e';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(gp.sx, gp.sy, 11 * pulse, 0, Math.PI * 2);
          ctx.stroke();
          ctx.setLineDash([]);

          ctx.fillStyle = proj.inTraffic ? 'rgba(249, 115, 22, 0.94)' : 'rgba(34, 197, 94, 0.94)';
          ctx.font = '700 10px "JetBrains Mono", monospace';
          const tag = `BOX → P${proj.predictedPosition}`;
          const tw = ctx.measureText(tag).width + 8;
          const tagX = Math.max(12, Math.min(width - tw - 12, gp.sx - tw / 2));
          const tagY = gp.sy < 46 ? gp.sy + 14 : gp.sy - 26;
          ctx.fillRect(tagX, tagY, tw, 15);
          ctx.fillStyle = '#090c12';
          ctx.fillText(tag, tagX + 4, tagY + 11);
          ctx.restore();
        }

        // Draw all 20 cars (non-player first, selected player on top)
        const sortedForDraw = [...state.cars].sort((a, b) => {
          if (a.driverId === selectedRef.current) return 1;
          if (b.driverId === selectedRef.current) return -1;
          if (a.isPlayer !== b.isPlayer) return a.isPlayer ? 1 : -1;
          return b.position - a.position;
        });

        const nextHitBoxes: Array<{ driverId: string; x: number; y: number }> = [];

        for (const car of sortedForDraw) {
          if (car.inGarage) continue;
          const pose = getInterpolatedTrackPose(
            circuit,
            simClient.renderLapProgress(car.driverId) ?? car.lapProgress
          );
          const p = project(pose.x, pose.z);
          const isSelected = car.driverId === selectedRef.current;
          const radius = isSelected ? 7.5 : car.isPlayer ? 6.5 : 4.8;

          nextHitBoxes.push({ driverId: car.driverId, x: p.sx, y: p.sy });

          if (car.dnf) {
            const recovery = evaluateDnfRecovery(state.elapsedTime, car.incident, true);
            if (recovery.removed) continue;
            // Temporary hazard marker while marshals clear the retired car
            ctx.save();
            ctx.globalAlpha = Math.max(0.15, recovery.scale);
            ctx.strokeStyle = '#ef4444';
            ctx.lineWidth = 2.2;
            const r = 5.5;
            ctx.beginPath();
            ctx.moveTo(p.sx - r, p.sy - r);
            ctx.lineTo(p.sx + r, p.sy + r);
            ctx.moveTo(p.sx + r, p.sy - r);
            ctx.lineTo(p.sx - r, p.sy + r);
            ctx.stroke();
            ctx.restore();
            continue;
          }

          // Active incident / wing damage warning pulse
          if (car.incident || (car.damage ?? 0) >= 20) {
            const pulse = 1 + Math.sin(timeMs * 0.012) * 0.22;
            ctx.beginPath();
            ctx.arc(p.sx, p.sy, (radius + 5.5) * pulse, 0, Math.PI * 2);
            ctx.strokeStyle = car.incident ? 'rgba(239, 68, 68, 0.85)' : 'rgba(245, 158, 11, 0.72)';
            ctx.lineWidth = 1.8;
            ctx.stroke();
          }

          // Override halo
          if (car.overrideActive) {
            ctx.beginPath();
            ctx.arc(p.sx, p.sy, radius + 5, 0, Math.PI * 2);
            ctx.fillStyle = 'rgba(56, 189, 248, 0.35)';
            ctx.fill();
          }

          // Tyre compound outer ring
          ctx.beginPath();
          ctx.arc(p.sx, p.sy, radius + 1.8, 0, Math.PI * 2);
          ctx.fillStyle = COMPOUND_SPECS[car.compound].color;
          ctx.fill();

          // Team color body
          ctx.beginPath();
          ctx.arc(p.sx, p.sy, radius, 0, Math.PI * 2);
          ctx.fillStyle = car.teamColor;
          ctx.fill();

          if (isSelected) {
            ctx.strokeStyle = '#ffffff';
            ctx.lineWidth = 1.8;
            ctx.stroke();
          }

          // Label for player cars and top 3
          if (isSelected || car.isPlayer || car.position <= 3) {
            ctx.font = isSelected ? '700 10.5px "JetBrains Mono", monospace' : '600 9.5px "JetBrains Mono", monospace';
            const label = car.inPitLane ? `${car.code} BOX` : car.code;
            ctx.fillStyle = 'rgba(9, 12, 18, 0.85)';
            const w = ctx.measureText(label).width + 6;
            ctx.fillRect(p.sx + 9, p.sy - 8, w, 14);
            ctx.fillStyle = isSelected ? '#ffffff' : '#e2e8f0';
            ctx.fillText(label, p.sx + 12, p.sy + 2.5);
          }
        }

        hitBoxesRef.current = nextHitBoxes;
      }

      // Legend badge top-right (clear of the top status banner and floating Tiempos toggle chip)
      if (drawRacingLine) {
        const boxW = 312;
        const bx = Math.max(12, width - boxW - 14);
        ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
        ctx.fillRect(bx, 44, boxW, 26);
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.24)';
        ctx.lineWidth = 1;
        ctx.strokeRect(bx, 44, boxW, 26);
        ctx.font = '600 10px "Inter", sans-serif';
        ctx.fillStyle = '#22c55e';
        ctx.fillRect(bx + 10, 54, 12, 4);
        ctx.fillStyle = '#cbd5e1';
        ctx.fillText('GAS', bx + 26, 60);
        ctx.fillStyle = '#facc15';
        ctx.fillRect(bx + 58, 54, 12, 4);
        ctx.fillStyle = '#cbd5e1';
        ctx.fillText('VÉRTICE', bx + 74, 60);
        ctx.fillStyle = '#ff3b3b';
        ctx.fillRect(bx + 128, 54, 12, 4);
        ctx.fillStyle = '#cbd5e1';
        ctx.fillText('FRENADA', bx + 144, 60);
        ctx.fillStyle = '#22c55e';
        ctx.beginPath();
        ctx.arc(bx + 212, 56, 4, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#cbd5e1';
        ctx.fillText('SALIDA BOX', bx + 222, 60);
      } else {
        const boxW = 224;
        const bx = Math.max(12, width - boxW - 14);
        ctx.fillStyle = 'rgba(15, 23, 42, 0.84)';
        ctx.fillRect(bx, 44, boxW, 26);
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.2)';
        ctx.lineWidth = 1;
        ctx.strokeRect(bx, 44, boxW, 26);
        ctx.fillStyle = '#38bdf8';
        ctx.fillRect(bx + 10, 54, 14, 4);
        ctx.fillStyle = '#cbd5e1';
        ctx.font = '600 10px "Inter", sans-serif';
        ctx.fillText('ZONA MODO X', bx + 30, 60);
        ctx.fillStyle = '#22c55e';
        ctx.beginPath();
        ctx.arc(bx + 114, 56, 4, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#cbd5e1';
        ctx.fillText('SALIDA BOX', bx + 124, 60);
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
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;

    let closest: { driverId: string; dist: number } | null = null;
    for (const box of hitBoxesRef.current) {
      const dist = Math.hypot(box.x - x, box.y - y);
      if (dist < 22 && (!closest || dist < closest.dist)) {
        closest = { driverId: box.driverId, dist };
      }
    }
    if (closest) {
      onSelectDriver(closest.driverId);
    }
  };

  return (
    <div className="viewport-canvas-wrap">
      <canvas
        ref={canvasRef}
        onClick={handleClick}
        className="tactical-canvas-2d"
        aria-label="Mapa Táctico 2D de la carrera"
      />
    </div>
  );
}
