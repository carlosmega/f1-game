import { useEffect, useState } from 'react';
import { LIGHT_COUNT, startLightsLit } from '../../domain/race/start';
import type { SimWorkerClient } from '../../sim/simClient';

type Phase = { kind: 'hidden' } | { kind: 'lights'; lit: number } | { kind: 'out' };

/** How long "luces fuera" stays on screen after the lights go out. */
const OUT_BANNER_SEC = 1.8;

/**
 * TV-style start-light graphic: five red lights coming on one per second, then all out.
 * Reads the live sim frame (20 Hz) on animation frames and only re-renders when the phase
 * changes, so it costs nothing for the rest of the race.
 */
export function StartLightsOverlay({ simClient }: { simClient: SimWorkerClient }) {
  const [phase, setPhase] = useState<Phase>({ kind: 'hidden' });

  useEffect(() => {
    let raf = 0;
    let last = '';
    const tick = () => {
      const f = simClient.latestFrame;
      let next: Phase = { kind: 'hidden' };
      if (f && f.status === 'RACING' && f.lightsOutAt !== undefined) {
        if (f.elapsedTime < f.lightsOutAt) next = { kind: 'lights', lit: startLightsLit(f.elapsedTime, f.lightsOutAt) };
        else if (f.elapsedTime < f.lightsOutAt + OUT_BANNER_SEC) next = { kind: 'out' };
      }
      const key = next.kind === 'lights' ? `l${next.lit}` : next.kind;
      if (key !== last) {
        last = key;
        setPhase(next);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [simClient]);

  if (phase.kind === 'hidden') return null;
  return (
    <div className="start-lights" role="status" aria-live="polite">
      <div className="start-lights-gantry">
        {Array.from({ length: LIGHT_COUNT }, (_, i) => (
          <div key={i} className="start-lights-pod">
            <span className={phase.kind === 'lights' && i < phase.lit ? 'lamp on' : 'lamp'} />
            <span className={phase.kind === 'lights' && i < phase.lit ? 'lamp on' : 'lamp'} />
          </div>
        ))}
      </div>
      {phase.kind === 'out' && <div className="start-lights-out">¡LUCES FUERA!</div>}
    </div>
  );
}
