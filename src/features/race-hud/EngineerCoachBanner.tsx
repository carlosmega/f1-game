import {
  AlertTriangle,
  CheckCircle2,
  Headphones,
  HelpCircle,
  Info,
  Sparkles,
  X,
} from 'lucide-react';
import { evaluateEngineerAdvice } from '../../domain/race/engineerAdvisor';
import type { DriverStrategyCommand, RaceState } from '../../domain/types';

interface EngineerCoachBannerProps {
  raceState: RaceState;
  selectedDriverId: string;
  /** Leave out the plain all-is-well reading: something else is using the space. */
  onlyNews?: boolean;
  onUpdateCommand: (driverId: string, patch: Partial<DriverStrategyCommand>) => void;
  onSelectDriver: (driverId: string) => void;
  onOpenGuide: () => void;
  onHideCoach: () => void;
}

export function EngineerCoachBanner({
  raceState,
  selectedDriverId,
  onlyNews,
  onUpdateCommand,
  onSelectDriver,
  onOpenGuide,
  onHideCoach,
}: EngineerCoachBannerProps) {
  // Don't compete with Pre-Race / Finish banners right at the top
  if (raceState.status === 'PRE_RACE' || raceState.status === 'FINISHED') return null;

  const advice = evaluateEngineerAdvice(raceState, selectedDriverId);
  if (!advice || (onlyNews && advice.severity === 'ok')) return null;

  const Icon =
    advice.severity === 'critical' || advice.severity === 'warning'
      ? AlertTriangle
      : advice.severity === 'opportunity'
        ? Sparkles
        : advice.severity === 'ok'
          ? CheckCircle2
          : Info;

  const handleAction = () => {
    if (advice.switchDriverId) {
      onSelectDriver(advice.switchDriverId);
    } else if (advice.actionPatch) {
      onUpdateCommand(advice.driverId, advice.actionPatch);
    }
  };

  return (
    <aside
      className={`engineer-coach-bar sev-${advice.severity}`}
      role="status"
      aria-live="polite"
      aria-label="Ingeniero de pista en vivo"
    >
      <div className="ec-lead">
        <span className="ec-badge" title="Radio del Ingeniero de Pista">
          <Headphones size={13} />
          <Icon size={13} />
        </span>
        <div className="ec-text">
          <strong>{advice.title}</strong>
          <span>{advice.reason}</span>
        </div>
      </div>

      <div className="ec-actions">
        {advice.actionLabel && (advice.actionPatch || advice.switchDriverId) && (
          <button type="button" className="ec-fix-btn" onClick={handleAction}>
            {advice.actionLabel}
          </button>
        )}
        <button
          type="button"
          className="ec-icon-btn"
          onClick={onOpenGuide}
          title="Abrir Guía Rápida para Novatos"
          aria-label="Abrir guía para novatos"
        >
          <HelpCircle size={14} />
        </button>
        <button
          type="button"
          className="ec-icon-btn"
          onClick={onHideCoach}
          title="Ocultar consejos del ingeniero (puedes reactivarlo arriba)"
          aria-label="Ocultar ingeniero"
        >
          <X size={14} />
        </button>
      </div>
    </aside>
  );
}
