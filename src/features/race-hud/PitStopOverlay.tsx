import { ArrowRight, CheckCircle2, Gauge, ShieldCheck, TrendingDown, Trophy, Wrench, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { COMPOUND_SPECS } from '../../domain/physics/physics';
import { momentTone, TOO_CLOSE_SEC, type PitExitDuel, type PitMoment } from '../../domain/race/pitDuel';
import { resolvePitStage } from '../../domain/race/pitStatus';
import type { CarState, DriverStrategyCommand, RaceState } from '../../domain/types';

interface PitStopOverlayProps {
  raceState: RaceState;
  selectedDriverId: string;
  /** By player car: who it is racing to the pit exit. */
  duels: Record<string, PitExitDuel>;
  /** A place just won or lost through the pit lane, or a car just back on track. */
  moment: PitMoment | null;
  onSelectDriver: (driverId: string) => void;
  onUpdateCommand: (driverId: string, patch: Partial<DriverStrategyCommand>) => void;
}

const sec = (v: number) => Math.abs(v).toFixed(1).replace('.', ',');

/** Half of the bar, in seconds. */
const BAR_SEC = 4;

/** The race to the pit exit: which side of the rival the car is going to come out on. */
function ExitDuelBar({ duel }: { duel: PitExitDuel }) {
  const m = duel.marginSec;
  const tight = Math.abs(m) < TOO_CLOSE_SEC;
  const tone = tight ? 'tight' : m > 0 ? 'ahead' : 'behind';
  const at = 50 + (Math.max(-BAR_SEC, Math.min(BAR_SEC, m)) / BAR_SEC) * 46;
  return (
    <div className={`psh-duel is-${tone}`}>
      <div className="psh-duel-text">
        <span>
          <i className="psh-duel-dot" style={{ backgroundColor: duel.rivalColor }} aria-hidden="true" />
          Contra <b>{duel.rivalCode}</b>
        </span>
        <strong>
          {tight ? '¡Van a la par!' : m > 0 ? `Sales ${sec(m)}\u00a0s delante` : `Sales ${sec(m)}\u00a0s detrás`}
        </strong>
      </div>
      <div className="psh-duel-track" aria-hidden="true">
        <span className="psh-duel-mid" />
        <span className="psh-duel-mark" style={{ left: `${at}%` }} />
      </div>
      <div className="psh-duel-ends" aria-hidden="true">
        <span>Detrás</span>
        <span>Delante</span>
      </div>
    </div>
  );
}

function momentText(m: PitMoment): { title: string; detail: string } {
  const rival = m.rivalCode ?? '';
  const gap = m.marginSec === null ? '' : `${sec(m.marginSec)}\u00a0s`;
  switch (m.kind) {
    case 'UNDERCUT':
      return { title: '¡Undercut logrado!', detail: `${m.code} paró antes y le gana la posición a ${rival} por ${gap}.` };
    case 'OVERCUT':
      return { title: '¡Overcut logrado!', detail: `${m.code} aguantó en pista y le gana la posición a ${rival} por ${gap}.` };
    case 'DEFENDED':
      return { title: '¡Posición defendida!', detail: `${rival} paró antes para pasar a ${m.code} y sale ${gap} detrás.` };
    case 'LOST':
      return { title: 'Posición perdida en boxes', detail: `${rival} sale ${gap} por delante de ${m.code}.` };
    case 'EXIT_AHEAD':
      return { title: `¡Sale delante de ${rival}!`, detail: `${m.code} vuelve a pista en P${m.position}, con ${gap} de margen.` };
    case 'EXIT_BEHIND':
      return { title: `Sale detrás de ${rival}`, detail: `${m.code} vuelve a pista en P${m.position}, a ${gap}.` };
    case 'EXIT_CLEAR':
      return { title: 'Sale con pista libre', detail: `${m.code} vuelve en P${m.position}, sin nadie cerca.` };
  }
}

function MomentCard({ moment, onSelect }: { moment: PitMoment; onSelect: () => void }) {
  const tone = momentTone(moment.kind);
  const big = !moment.kind.startsWith('EXIT_');
  const { title, detail } = momentText(moment);
  const Icon = tone === 'bad' ? TrendingDown : moment.kind === 'DEFENDED' ? ShieldCheck : big ? Trophy : CheckCircle2;
  return (
    <div
      key={moment.id}
      className={`pitstop-hud-card psh-moment tone-${tone}${big ? ' is-big' : ''}`}
      role="status"
      aria-live="polite"
      onClick={onSelect}
    >
      <Icon size={big ? 26 : 20} className="psh-moment-icon" />
      <div className="psh-moment-text">
        <strong>{title}</strong>
        <span>{detail}</span>
      </div>
      <b className="psh-moment-pos">P{moment.position}</b>
    </div>
  );
}

/**
 * Sleek F1 TV-style live Pit Stop status card shown above the bottom Pit Wall dock whenever
 * a player car has a pit stop scheduled, is entering pit lane, is in the pit box, or just exited.
 */
export function PitStopOverlay({
  raceState,
  selectedDriverId,
  duels,
  moment,
  onSelectDriver,
  onUpdateCommand,
}: PitStopOverlayProps) {
  const [pitInitMap, setPitInitMap] = useState<Record<string, number>>({});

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

  // Track initial pitTimer when a player car enters pit lane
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
  }, [raceState.elapsedTime, raceState.cars]);

  // Reset tracking when switching to a brand new race
  useEffect(() => {
    setPitInitMap({});
  }, [raceState.raceId]);

  if (raceState.status !== 'RACING') return null;

  // News first, unless the other car is in the middle of its own stop and this is a plain rejoin.
  if (moment && (!moment.kind.startsWith('EXIT_') || !activePitCar?.inPitLane)) {
    return <MomentCard moment={moment} onSelect={() => onSelectDriver(moment.driverId)} />;
  }
  if (!activePitCar) return null;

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
  const duel = stage === 'SCHEDULED' ? undefined : duels[activePitCar.driverId];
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
      {duel && <ExitDuelBar duel={duel} />}
    </div>
  );
}
