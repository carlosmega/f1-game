import type { CarState, RaceState } from '../types';
import {
  engineerPlan,
  findStopDuels,
  isClear,
  samePlan,
  stopsOf,
  type DebriefPlan,
  type ScenarioComparison,
} from './debrief';

/**
 * The player's mark as a strategist. It rates the decisions, not the result: the same race is
 * repeated many times with the player's stops, with the engineer's and with other options, and
 * the mark says how good the player's were. Nothing is claimed that the repeats do not show.
 */

export type GradeLetter = 'S' | 'A' | 'B' | 'C' | 'D';

export interface GradeLine {
  text: string;
  points: number;
}

export interface StrategistGrade {
  letter: GradeLetter;
  /** 0 to 100. */
  score: number;
  headline: string;
  /** Places the player's stops were worth over the engineer's plan; null without a plan to beat. */
  overEngineer: number | null;
  /** The call that paid off most, or null when none stands out. */
  bestCall: string | null;
  lines: GradeLine[];
}

const START = 70;
const LETTERS: ReadonlyArray<readonly [number, GradeLetter]> = [
  [90, 'S'],
  [78, 'A'],
  [60, 'B'],
  [45, 'C'],
];

export const letterFor = (score: number): GradeLetter => LETTERS.find(([min]) => score >= min)?.[1] ?? 'D';

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

const places = (n: number) => {
  const text = Math.abs(n).toFixed(1).replace('.', ',').replace(',0', '');
  return `${text} ${text === '1' ? 'puesto' : 'puestos'}`;
};

/** The call worth remembering: a place won in the pits, a neutralization used, a lap well chosen. */
function pickBestCall(race: RaceState, car: CarState, plan: DebriefPlan, results: Record<string, ScenarioComparison>) {
  const duels = findStopDuels(race, car, 6);
  const won = duels.filter((d) => d.swap === 'WON').sort((a, b) => b.gainSec - a.gainSec)[0];
  if (won) {
    return won.myLap < won.rivalLap
      ? `Parar en la vuelta ${won.myLap}, antes que ${won.rivalCode}: le ganaste la posición.`
      : `Aguantar hasta la vuelta ${won.myLap}: le ganaste la posición a ${won.rivalCode}.`;
  }
  const wrong = plan.scenarios.some((s) => results[s.id] && isClear(results[s.id]) === 'BETTER');
  const flag = wrong ? undefined : (race.chronicle?.flags ?? []).find((f) =>
    plan.actual.some((s) => s.lap >= f.lap && s.lap < f.lap + f.laps)
  );
  if (flag) return `Parar con el ${flag.type === 'SC' ? 'Safety Car' : 'VSC'} en la vuelta ${flag.lap}: una parada casi regalada.`;
  const avoided = plan.scenarios
    .filter((s) => !s.engineer && results[s.id] && isClear(results[s.id]) === 'WORSE')
    .sort((a, b) => results[a.id].gain - results[b.id].gain)[0];
  if (avoided) {
    const { label } = avoided;
    return `Descartar «${label.charAt(0).toLowerCase()}${label.slice(1)}»: te habría costado unos ${places(results[avoided.id].gain)}.`;
  }
  return null;
}

/** Marks a finished race, from the repeats of the debrief. Null for a car that did not finish. */
export function gradeStrategy(
  race: RaceState,
  car: CarState,
  plan: DebriefPlan,
  results: Record<string, ScenarioComparison>
): StrategistGrade | null {
  if (car.dnf) return null;
  if (car.disqualified) {
    return {
      letter: 'D',
      score: 0,
      headline: 'Fuera de la clasificación por no usar dos compuestos',
      overEngineer: null,
      bestCall: null,
      lines: [{ text: 'Descalificación evitable con una parada', points: -START }],
    };
  }

  const lines: GradeLine[] = [];
  const engineer = plan.scenarios.find((s) => s.engineer);
  const versus = engineer && results[engineer.id];
  const paper = engineerPlan(race, car);
  const followed = paper !== null && samePlan(paper, stopsOf(car));
  const clear = versus ? isClear(versus) : null;
  let overEngineer: number | null = null;
  let headline = 'Tu estrategia, frente a las alternativas';

  if (versus) {
    overEngineer = versus.gain === 0 ? 0 : -versus.gain;
    if (clear) {
      lines.push({
        text: `${places(overEngineer)} ${overEngineer > 0 ? 'más' : 'menos'} que con el plan del ingeniero`,
        points: Math.round(overEngineer > 0 ? clamp(overEngineer * 6, 6, 20) : clamp(overEngineer * 8, -45, -8)),
      });
      headline =
        overEngineer > 0
          ? `Tu estrategia valió +${places(overEngineer)} frente al ingeniero`
          : `El plan del ingeniero te daba ${places(overEngineer)} más`;
    } else {
      // Within what chance alone explains: neither won nor lost.
      lines.push({ text: 'Igual de buena que el plan del ingeniero', points: 0 });
      headline = 'Empataste con el plan del ingeniero';
    }
  } else if (followed) {
    lines.push({ text: 'Seguiste el plan del ingeniero', points: 0 });
    headline = 'Ejecutaste el plan del ingeniero';
  }

  const missed = plan.scenarios
    .filter((s) => !s.engineer && results[s.id] && isClear(results[s.id]) === 'BETTER')
    .sort((a, b) => results[b.id].gain - results[a.id].gain)[0];
  // What the engineer's plan already cost is not charged again: only what is beyond it.
  const beyond = missed ? results[missed.id].gain - (clear === 'BETTER' && versus ? versus.gain : 0) : 0;
  if (missed && beyond >= 1) {
    const gain = results[missed.id].gain;
    lines.push({ text: `${missed.label} te daba ${places(gain)} más`, points: -Math.round(clamp(beyond * 6, 6, 24)) });
    if (!versus && !followed) headline = `Dejaste ${places(gain)} en la mesa`;
  } else if (!missed && clear !== 'BETTER') {
    lines.push({ text: 'Ninguna alternativa probada era claramente mejor', points: 10 });
    if (!versus && !followed) headline = 'Ninguna alternativa era claramente mejor';
  }

  const duels = findStopDuels(race, car, 6);
  const won = duels.filter((d) => d.swap === 'WON');
  const lost = duels.filter((d) => d.swap === 'LOST');
  const codes = (list: typeof duels) => list.map((d) => d.rivalCode).join(', ');
  // Places won by a plan that was the wrong one do not make it right.
  const each = missed || clear === 'BETTER' ? 3 : 6;
  if (won.length > 0) lines.push({ text: `Ganaste la posición en boxes a ${codes(won)}`, points: Math.min(2, won.length) * each });
  if (lost.length > 0) lines.push({ text: `Perdiste la posición en boxes con ${codes(lost)}`, points: -Math.min(2, lost.length) * 6 });

  const score = clamp(
    lines.reduce((sum, l) => sum + l.points, START),
    0,
    100
  );
  return { letter: letterFor(score), score, headline, overEngineer, bestCall: pickBestCall(race, car, plan, results), lines };
}
