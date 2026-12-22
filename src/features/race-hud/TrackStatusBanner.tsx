import { AlertTriangle, CloudDrizzle, CloudRain, Flag, ShieldAlert, Trophy } from 'lucide-react';
import type { RaceState } from '../../domain/types';

interface TrackStatusBannerProps {
  raceState: RaceState;
}

/**
 * Full-width F1 TV broadcast-style Track Status banner rendered along the top edge of the game
 * viewport. Displays a high-visibility colored status line and clear flag/safety-car text for
 * all track states (Pre-Race, Green, Yellow, VSC, SC, and Checkered Flag).
 */
export function TrackStatusBanner({ raceState }: TrackStatusBannerProps) {
  const isFinished = raceState.status === 'FINISHED';
  const isPreRace = raceState.status === 'PRE_RACE';
  const flag = raceState.flag;

  let statusClass = 'status-green';
  let badge = 'VERDE';
  let title = 'BANDERA VERDE · PISTA LIBRE';
  let shortTitle = 'BANDERA VERDE';
  let hint = '';
  let Icon = Flag;

  if (isFinished) {
    statusClass = 'status-finished';
    badge = 'FIN';
    title = 'BANDERA A CUADROS';
    shortTitle = 'BANDERA A CUADROS';
    hint = 'Carrera finalizada';
    Icon = Trophy;
  } else if (isPreRace) {
    statusClass = 'status-prerace';
    badge = 'PARRILLA';
    title = 'PARRILLA DE SALIDA';
    shortTitle = 'PARRILLA DE SALIDA';
    hint = 'Formación lista para la largada';
    Icon = Flag;
  } else if (flag === 'SC') {
    statusClass = 'status-sc';
    badge = 'SC';
    title = 'SAFETY CAR DESPLEGADO';
    shortTitle = 'SAFETY CAR';
    hint = 'Ritmo controlado · Ventana ideal de pits';
    Icon = ShieldAlert;
  } else if (flag === 'VSC') {
    statusClass = 'status-vsc';
    badge = 'VSC';
    title = 'VIRTUAL SAFETY CAR';
    shortTitle = 'VIRTUAL SC';
    hint = 'Delta obligatorio · Parada rápida en boxes';
    Icon = ShieldAlert;
  } else if (flag === 'YELLOW') {
    statusClass = 'status-yellow';
    badge = 'AMARILLA';
    title = 'BANDERA AMARILLA · PRECAUCIÓN';
    shortTitle = 'BANDERA AMARILLA';
    hint = 'Sin adelantamientos en sector';
    Icon = AlertTriangle;
  }
  if (raceState.exhibition) hint = 'Repetición · no suma puntos';

  const showLaps = !isFinished && !isPreRace && (flag === 'SC' || flag === 'VSC');
  const isWet = raceState.weather !== 'DRY';
  const WeatherIcon = raceState.weather === 'HEAVY_RAIN' ? CloudRain : CloudDrizzle;
  const wetLabel = raceState.weather === 'HEAVY_RAIN' ? 'LLUVIA' : 'LLOVIZNA';

  return (
    <div className={`track-status-banner ${statusClass}`} role="status" aria-live="polite">
      <div className="tsb-line" aria-hidden="true" />
      <div className="tsb-bar">
        <div className="tsb-main">
          <span className="tsb-badge">
            <Icon size={13} />
            <span>{badge}</span>
          </span>
          <strong className="tsb-title hide-tsb-sm">{title}</strong>
          <strong className="tsb-title show-tsb-sm">{shortTitle}</strong>
          {showLaps && (
            <span className="tsb-laps">
              <span className="hide-tsb-sm">{raceState.scLapsRemaining}V RESTANTES</span>
              <span className="show-tsb-sm">{raceState.scLapsRemaining}V</span>
            </span>
          )}
          {hint && <span className="tsb-hint">{hint}</span>}
        </div>

        {isWet && (
          <div className="tsb-weather" title="Condición de pista húmeda">
            <WeatherIcon size={13} />
            <span className="hide-tsb-sm">{wetLabel}</span>
            <b>{Math.round(raceState.trackWetness)}%</b>
          </div>
        )}
      </div>
    </div>
  );
}
