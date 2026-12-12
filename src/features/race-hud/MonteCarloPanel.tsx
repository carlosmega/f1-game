import { CheckCircle2, Cpu, RefreshCw, TrendingUp } from 'lucide-react';
import { COMPOUND_SPECS } from '../../domain/physics/physics';
import type { MonteCarloResult, TyreCompound } from '../../domain/types';

interface MonteCarloPanelProps {
  result: MonteCarloResult | null;
  loading: boolean;
  onRunSimulation: () => void;
  onApplyRecommendation: (compound: TyreCompound, pitNow: boolean) => void;
}

export function MonteCarloPanel({
  result,
  loading,
  onRunSimulation,
  onApplyRecommendation,
}: MonteCarloPanelProps) {
  return (
    <div className="panel-card mc-panel">
      <div className="panel-header">
        <div>
          <h3>
            <Cpu size={15} /> Motor Predictivo Monte Carlo
          </h3>
          <span className="panel-sub">
            {result
              ? `${result.iterations} escenarios en Web Worker (${result.computeTimeMs} ms) · ${result.driverCode}`
              : 'Simulación estocástica de ventanas de parada y undercut'}
          </span>
        </div>
        <button
          type="button"
          className="btn-run-mc"
          onClick={onRunSimulation}
          disabled={loading}
        >
          <RefreshCw size={13} className={loading ? 'spin' : ''} />
          <span>{loading ? 'Calculando...' : 'Simular'}</span>
        </button>
      </div>

      {!result ? (
        <div className="empty-telemetry">
          <p>Ejecuta el predictor Monte Carlo para calcular la ventana óptima de parada y probabilidad de undercut.</p>
          <button type="button" className="btn-primary" onClick={onRunSimulation}>
            Ejecutar Análisis Monte Carlo
          </button>
        </div>
      ) : (
        <div className="mc-body">
          {/* Chief Strategist Recommendation Banner */}
          <div className="mc-recommendation">
            <div className="mc-rec-text">
              <span className="mc-kicker">RECOMENDACIÓN DEL MURO</span>
              <p>{result.recommendation}</p>
            </div>
            <button
              type="button"
              className="btn-apply-mc"
              onClick={() =>
                onApplyRecommendation(
                  result.recommendedCompound,
                  result.optimalPitLap <= result.currentLap + 1
                )
              }
            >
              <CheckCircle2 size={14} />
              <span>
                {result.optimalPitLap <= result.currentLap + 1
                  ? `Parar a ${COMPOUND_SPECS[result.recommendedCompound].shortLabel}`
                  : `Preparar ${COMPOUND_SPECS[result.recommendedCompound].shortLabel}`}
              </span>
            </button>
          </div>

          {/* KPI Strip */}
          <div className="mc-kpi-grid">
            <div className="mc-kpi">
              <span>Ventana Óptima</span>
              <strong>
                V{result.pitWindowStart}–V{result.pitWindowEnd}
              </strong>
              <small>Pico: Vuelta {result.optimalPitLap}</small>
            </div>

            <div className="mc-kpi">
              <span>Posición Esperada</span>
              <strong>P{result.expectedFinishPosition}</strong>
              <small>
                Compuesto:{' '}
                <b style={{ color: COMPOUND_SPECS[result.recommendedCompound].color }}>
                  {COMPOUND_SPECS[result.recommendedCompound].label}
                </b>
              </small>
            </div>

            <div className="mc-kpi">
              <span>
                Undercut vs {result.rivalCode ?? 'Rival'}
              </span>
              <strong className={result.undercutProbability >= 55 ? 'text-ok' : ''}>
                {result.undercutProbability}%
              </strong>
              <div className="mini-gauge">
                <i style={{ width: `${result.undercutProbability}%`, backgroundColor: '#22c55e' }} />
              </div>
            </div>

            <div className="mc-kpi">
              <span>
                Overcut vs {result.rivalCode ?? 'Rival'}
              </span>
              <strong className={result.overcutProbability >= 55 ? 'text-cyan' : ''}>
                {result.overcutProbability}%
              </strong>
              <div className="mini-gauge">
                <i style={{ width: `${result.overcutProbability}%`, backgroundColor: '#38bdf8' }} />
              </div>
            </div>
          </div>

          {/* Pit Window Lap-by-Lap Bar Chart */}
          <div className="mc-chart-block">
            <div className="ctrl-title">
              <TrendingUp size={12} /> Delta de Tiempo Esperado por Vuelta de Parada
            </div>
            <div className="mc-bars">
              {result.lapScores.map((score) => {
                const isOptimal = score.pitLap === result.optimalPitLap;
                const inWindow =
                  score.pitLap >= result.pitWindowStart && score.pitLap <= result.pitWindowEnd;
                // Shorter bar = better (inverted height for score strength)
                const scoreQuality = Math.max(18, Math.min(100, 100 - score.deltaToBestSec * 12));
                const compSpec = COMPOUND_SPECS[score.compound];

                return (
                  <div
                    key={score.pitLap}
                    className={`mc-bar-col ${isOptimal ? 'optimal' : inWindow ? 'in-win' : ''}`}
                    title={`Vuelta ${score.pitLap} (${compSpec.label}): Pos esp. P${score.expectedPosition}, +${score.deltaToBestSec}s`}
                  >
                    <small className="mc-pos-tag">P{score.expectedPosition.toFixed(0)}</small>
                    <div className="mc-bar-track">
                      <div
                        className="mc-bar-fill"
                        style={{
                          height: `${scoreQuality}%`,
                          backgroundColor: isOptimal
                            ? '#22c55e'
                            : inWindow
                              ? '#38bdf8'
                              : '#475569',
                        }}
                      />
                    </div>
                    <span className="mc-lap-tag">V{score.pitLap}</span>
                    <span className="mc-comp-dot" style={{ color: compSpec.color }}>
                      {compSpec.shortLabel}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Compound Comparison */}
          <div className="mc-compound-row">
            {result.compoundComparison.map((c) => {
              const spec = COMPOUND_SPECS[c.compound];
              return (
                <div key={c.compound} className={`mc-comp-card ${c.viability.toLowerCase()}`}>
                  <span style={{ color: spec.color, fontWeight: 700 }}>{spec.label}</span>
                  <strong>P{c.expectedPosition}</strong>
                  <small>{c.expectedDeltaSec === 0 ? 'Óptimo' : `+${c.expectedDeltaSec}s`}</small>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
