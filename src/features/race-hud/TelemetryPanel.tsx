import { useEffect, useMemo, useRef, useState } from 'react';
import uPlot from 'uplot';
import 'uplot/dist/uPlot.min.css';
import { COMPOUND_SPECS } from '../../domain/physics/physics';
import type { RaceState } from '../../domain/types';

type ChartMetric = 'LAP_TIME' | 'TYRE_DEG' | 'GAP';

interface TelemetryPanelProps {
  raceState: RaceState;
  selectedDriverId: string;
}

export function TelemetryPanel({ raceState, selectedDriverId }: TelemetryPanelProps) {
  const [metric, setMetric] = useState<ChartMetric>('LAP_TIME');
  const containerRef = useRef<HTMLDivElement | null>(null);
  const plotRef = useRef<uPlot | null>(null);

  const selectedCar = useMemo(
    () => raceState.cars.find((c) => c.driverId === selectedDriverId) ?? raceState.cars[0],
    [raceState.cars, selectedDriverId]
  );

  const teammateCar = useMemo(
    () =>
      raceState.cars.find(
        (c) => c.teamId === selectedCar.teamId && c.driverId !== selectedCar.driverId
      ) ?? null,
    [raceState.cars, selectedCar]
  );

  const leaderCar = useMemo(
    () => raceState.cars.find((c) => c.position === 1) ?? raceState.cars[0],
    [raceState.cars]
  );

  // Build uPlot aligned data series
  const chartSpec = useMemo(() => {
    const lapsSet = new Set<number>();
    selectedCar.telemetry.forEach((p) => lapsSet.add(p.lap));
    teammateCar?.telemetry.forEach((p) => lapsSet.add(p.lap));
    leaderCar.telemetry.forEach((p) => lapsSet.add(p.lap));

    const laps = Array.from(lapsSet).sort((a, b) => a - b);
    if (laps.length === 0) {
      return null;
    }

    const byLap = (arr: typeof selectedCar.telemetry) => {
      const m = new Map<number, (typeof selectedCar.telemetry)[number]>();
      arr.forEach((item) => m.set(item.lap, item));
      return m;
    };

    const selMap = byLap(selectedCar.telemetry);
    const mateMap = teammateCar ? byLap(teammateCar.telemetry) : null;
    const leadMap = byLap(leaderCar.telemetry);

    if (metric === 'LAP_TIME') {
      const s1 = laps.map((l) => selMap.get(l)?.lapTime ?? null);
      const s2 = laps.map((l) => mateMap?.get(l)?.lapTime ?? null);
      const s3 = laps.map((l) => leadMap.get(l)?.lapTime ?? null);
      return {
        data: [laps, s1, s2, s3] as uPlot.AlignedData,
        series: [
          { label: 'Vuelta' },
          { label: `${selectedCar.code} (s)`, stroke: selectedCar.teamColor, width: 2.5 },
          { label: `${teammateCar?.code ?? 'Comp'} (s)`, stroke: '#38bdf8', width: 1.8, dash: [5, 4] },
          { label: `Líder ${leaderCar.code} (s)`, stroke: '#eab308', width: 1.6 },
        ] as uPlot.Series[],
        yLabel: 'seg',
      };
    }

    if (metric === 'TYRE_DEG') {
      const wear = laps.map((l) => selMap.get(l)?.tyreWear ?? null);
      const temp = laps.map((l) => selMap.get(l)?.tyreTemp ?? null);
      const cliff = COMPOUND_SPECS[selectedCar.compound].cliffWear;
      const cliffLine = laps.map(() => cliff);
      return {
        data: [laps, wear, temp, cliffLine] as uPlot.AlignedData,
        series: [
          { label: 'Vuelta' },
          { label: 'Desgaste (%)', stroke: '#ef4444', width: 2.5 },
          { label: 'Temp (°C)', stroke: '#f59e0b', width: 2 },
          { label: `Cliff (${cliff}%)`, stroke: 'rgba(248,113,113,0.55)', width: 1.4, dash: [4, 4] },
        ] as uPlot.Series[],
        yLabel: '% / °C',
      };
    }

    // GAP
    const g1 = laps.map((l) => selMap.get(l)?.gapToLeader ?? null);
    const g2 = laps.map((l) => mateMap?.get(l)?.gapToLeader ?? null);
    return {
      data: [laps, g1, g2] as uPlot.AlignedData,
      series: [
        { label: 'Vuelta' },
        { label: `Brecha ${selectedCar.code} (s)`, stroke: selectedCar.teamColor, width: 2.5 },
        { label: `Brecha ${teammateCar?.code ?? 'Comp'} (s)`, stroke: '#38bdf8', width: 1.8, dash: [5, 4] },
      ] as uPlot.Series[],
      yLabel: 'seg',
    };
  }, [selectedCar, teammateCar, leaderCar, metric]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    if (plotRef.current) {
      plotRef.current.destroy();
      plotRef.current = null;
    }

    if (!chartSpec) return;

    const width = Math.max(260, el.clientWidth - 4);
    const opts: uPlot.Options = {
      width,
      height: 150,
      cursor: { show: true },
      legend: { show: true },
      scales: {
        x: { time: false },
      },
      axes: [
        {
          stroke: '#94a3b8',
          grid: { stroke: 'rgba(148,163,184,0.1)', width: 1 },
          ticks: { stroke: 'rgba(148,163,184,0.2)' },
          values: (_u, vals) => vals.map((v) => `V${Math.round(v)}`),
        },
        {
          stroke: '#94a3b8',
          grid: { stroke: 'rgba(148,163,184,0.1)', width: 1 },
          ticks: { stroke: 'rgba(148,163,184,0.2)' },
          size: 48,
        },
      ],
      series: chartSpec.series,
    };

    const plot = new uPlot(opts, chartSpec.data, el);
    plotRef.current = plot;

    const ro = new ResizeObserver(() => {
      if (!plotRef.current || !containerRef.current) return;
      const w = Math.max(260, containerRef.current.clientWidth - 4);
      plotRef.current.setSize({ width: w, height: 150 });
    });
    ro.observe(el);

    return () => {
      ro.disconnect();
      plot.destroy();
      plotRef.current = null;
    };
  }, [chartSpec]);

  return (
    <div className="panel-card telemetry-panel">
      <div className="panel-header">
        <div>
          <h3>Telemetría en Vivo (uPlot)</h3>
          <span className="panel-sub">
            Piloto: <strong>{selectedCar.code}</strong> · {selectedCar.telemetry.length} vueltas registradas
          </span>
        </div>
        <div className="segmented-tabs" role="tablist">
          <button
            type="button"
            className={metric === 'LAP_TIME' ? 'active' : ''}
            onClick={() => setMetric('LAP_TIME')}
          >
            Tiempos
          </button>
          <button
            type="button"
            className={metric === 'TYRE_DEG' ? 'active' : ''}
            onClick={() => setMetric('TYRE_DEG')}
          >
            Neumáticos
          </button>
          <button
            type="button"
            className={metric === 'GAP' ? 'active' : ''}
            onClick={() => setMetric('GAP')}
          >
            Brechas
          </button>
        </div>
      </div>

      {!chartSpec ? (
        <div className="empty-telemetry">
          <p>Esperando cierre de la Vuelta 1 para graficar telemetría en Canvas 2D...</p>
          <div className="mini-live-stats">
            <span>Desgaste Mecánico: {selectedCar.tyreMechanicalDeg.toFixed(1)}%</span>
            <span>Desgaste Térmico: {selectedCar.tyreThermalDeg.toFixed(1)}%</span>
            <span>Temp Goma: {Math.round(selectedCar.tyreTemp)}°C</span>
          </div>
        </div>
      ) : (
        <div ref={containerRef} className="uplot-container" />
      )}
    </div>
  );
}
