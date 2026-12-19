import { ArrowRight, CheckCircle2, Gauge, Wrench, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { COMPOUND_SPECS } from '../../domain/physics/physics';
import { resolvePitStage } from '../../domain/race/pitStatus';
import type { CarState, DriverStrategyCommand, RaceState, TyreCompound } from '../../domain/types';

interface PitStopOverlayProps {
  raceState: RaceState;
  selectedDriverId: string;
  onSelectDriver: (driverId: string) => void;
  onUpdateCommand: (driverId: string, patch: Partial<DriverStrategyCommand>) => void;
}

interface RecentPitComplete {
  driverId: string;
  code: string;
  teamColor: string;
  position: number;
  compound: TyreCompound;
  expiresAtSimTime: number;
}

/**
 * Sleek F1 TV-style live Pit Stop status card shown above the bottom Pit Wall dock whenever
 * a player car has a pit stop scheduled, is entering pit lane, is in the pit box, or just exited.
 */
export function PitStopOverlay({
  raceState,
  selectedDriverId,
  onSelectDriver,
  onUpdateCommand,
}: PitStopOverlayProps) {
  const [pitInitMap, setPitInitMap] = useState<Record<string, number>>({});
  const [recentComplete, setRecentComplete] = useState<RecentPitComplete | null>(null);
  const prevStopsRef = useRef<Record<string, number>>({});

  const playerCars = raceState.cars.filter((c) => c.isPlayer && !c.dnf);

  // Pick the most urgent player car for the pit card: active pit > approaching > scheduled (preferring selected)
  const prioritized = [...playerCars].sort((a, b) => {
    const score = (c: CarState) =>
      (c.inPitLane
        ? 100
        : c.strategy.pitRequested && c.lapProgress >= 0.84
          ? 60
          : c.strategy.pitRequested
            ? 30
            : 0) + (c.driverId === selectedDriverId ? 5 : 0);
    return score(b) - score(a);
  });
  const activePitCar = prioritized.find((c) => c.inPitLane || c.strategy.pitRequested) ?? null;

  // Track initial pitTimer when a player car enters pit lane + detect completed stops for a brief toast
  useEffect(() => {
    const players = raceState.cars.filter((c) => c.isPlayer && !c.dnf);

    setPitInitMap((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const c of players) {
        if (c.inPitLane) {
          if (!next[c.driverId] || c.pitTimer > next[c.driverId]) {
            next[c.driverId] = Math.max(c.pitTimer, 1);
            changed = true;
          }
        } else if (next[c.driverId] !== undefined) {
          delete next[c.driverId];
          changed = true;
        }
      }
      return changed ? next : prev;
    });

    const prevStops = prevStopsRef.current;
    for (const c of players) {
      const oldStops = prevStops[c.driverId];
      if (oldStops !== undefined && c.pitStops > oldStops && !c.inPitLane) {
        setRecentComplete({
          driverId: c.driverId,
          code: c.code,
          teamColor: c.teamColor,
          position: c.position,
          compound: c.compound,
          expiresAtSimTime: raceState.elapsedTime + 5.5,
        });
      }
      prevStops[c.driverId] = c.pitStops;
    }
  }, [raceState.elapsedTime, raceState.cars]);

  // Reset tracking when switching to a brand new race
  useEffect(() => {
    prevStopsRef.current = {};
    setPitInitMap({});
    setRecentComplete(null);
  }, [raceState.raceId]);

  if (raceState.status !== 'RACING') return null;

  // Show brief green "BOX COMPLETADO" confirmation if no car is currently pitting/scheduled
  if (!activePitCar) {
    if (!recentComplete || raceState.elapsedTime > recentComplete.expiresAtSimTime) return null;
    const compSpec = COMPOUND_SPECS[recentComplete.compound];
    return (
      <div className="pitstop-hud-card stage-complete" role="status" aria-live="polite">
        <div className="psh-row">
          <span className="psh-driver" style={{ borderLeftColor: recentComplete.teamColor }}>
            <CheckCircle2 size={14} className="psh-ic-ok" />
            <strong>{recentComplete.code}</strong>
            <em className="psh-phase-tag tag-ok">BOX COMPLETADO</em>
          </span>
          <span className="psh-meta">
            Sale en <b>P{recentComplete.position}</b> ·{' '}
            <i className="psh-tyre-badge" style={{ borderColor: compSpec.color, color: compSpec.color }}>
              {compSpec.shortLabel}
            </i>{' '}
            {compSpec.label} (100%)
          </span>
        </div>
      </div>
    );
  }

  const initTimer = pitInitMap[activePitCar.driverId] ?? Math.max(activePitCar.pitTimer, 1);
  const { stage, progressPct } = resolvePitStage({
    inPitLane: activePitCar.inPitLane,
    pitRequested: activePitCar.strategy.pitRequested,
    lapProgress: activePitCar.lapProgress,
    pitTimer: activePitCar.pitTimer,
    initialPitTimer: initTimer,
  });

  if (stage === 'NONE') return null;

  const curSpec = COMPOUND_SPECS[activePitCar.compound];
  const nextSpec = COMPOUND_SPECS[activePitCar.strategy.nextCompound];
  const proj = raceState.pitProjections[activePitCar.driverId];
  const hasWingRepair = (activePitCar.damage ?? 0) >= 15;

  const phaseLabel =
    stage === 'SCHEDULED'
      ? `BOX PROGRAMADO · FIN V${activePitCar.lap}`
      : stage === 'APPROACH'
        ? 'ENTRANDO A CALLE DE BOXES'
        : stage === 'ENTRY'
          ? 'LIMITADOR 80 KM/H · ENTRADA'
          : stage === 'BOX_STOP'
            ? hasWingRepair
              ? 'EN CAJÓN · ALERÓN + GOMAS'
              : 'EN CAJÓN · CAMBIANDO GOMAS'
            : 'LUZ VERDE · SALIENDO A PISTA';

  const phaseClass =
    stage === 'EXIT'
      ? 'stage-exit'
      : stage === 'BOX_STOP'
        ? 'stage-box'
        : stage === 'ENTRY' || stage === 'APPROACH'
          ? 'stage-entry'
          : 'stage-scheduled';

  return (
    <div
      className={`pitstop-hud-card ${phaseClass}`}
      role="status"
      aria-live="polite"
      onClick={() => onSelectDriver(activePitCar.driverId)}
    >
      <div className="psh-row">
        <span className="psh-driver" style={{ borderLeftColor: activePitCar.teamColor }}>
          {stage === 'ENTRY' ? <Gauge size={13} /> : <Wrench size={13} />}
          <strong>{activePitCar.code}</strong>
          <em className="psh-phase-tag">{phaseLabel}</em>
        </span>

        <div className="psh-right">
          <span className="psh-tyre-swap" title={`${curSpec.label} → ${nextSpec.label}`}>
            <i className="psh-tyre-badge" style={{ borderColor: curSpec.color, color: curSpec.color }}>
              {curSpec.shortLabel}
            </i>
            <ArrowRight size={11} />
            <i className="psh-tyre-badge" style={{ borderColor: nextSpec.color, color: nextSpec.color }}>
              {nextSpec.shortLabel}
            </i>
          </span>

          {activePitCar.inPitLane ? (
            <span className="psh-timer">{activePitCar.pitTimer.toFixed(1)}s</span>
          ) : proj ? (
            <span className="psh-est">→ P{proj.predictedPosition}</span>
          ) : null}

          {!activePitCar.inPitLane && (
            <button
              type="button"
              className="psh-cancel-btn"
              title="Cancelar llamada a boxes"
              onClick={(e) => {
                e.stopPropagation();
                onUpdateCommand(activePitCar.driverId, { pitRequested: false });
              }}
            >
              <X size={12} />
            </button>
          )}
        </div>
      </div>

      {activePitCar.inPitLane ? (
        <div className="psh-progress-wrap">
          <div className="psh-steps">
            <span className={stage === 'ENTRY' ? 'active' : 'done'}>1. Entrada</span>
            <span className={stage === 'BOX_STOP' ? 'active' : stage === 'EXIT' ? 'done' : ''}>
              2. {hasWingRepair ? 'Gomas + Alerón' : 'Cambio Gomas'}
            </span>
            <span className={stage === 'EXIT' ? 'active' : ''}>3. Salida</span>
          </div>
          <div className="psh-bar-track">
            <div className="psh-bar-fill" style={{ width: `${progressPct}%` }} />
          </div>
        </div>
      ) : (
        <div className="psh-sub-line">
          <span>
            {stage === 'APPROACH'
              ? 'Reduciendo para entrar al carril de boxes…'
              : `Entra al cruzar meta (${Math.max(1, 100 - progressPct)}% de vuelta restante)`}
          </span>
          {proj && (
            <span className={proj.inTraffic ? 'psh-traffic' : 'psh-clean'}>
              {proj.inTraffic ? 'Salida con tráfico' : 'Salida en aire limpio'}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
