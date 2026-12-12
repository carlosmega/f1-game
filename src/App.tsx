import { useEffect } from 'react';
import { startApp } from './app/bootstrap';
import { Header } from './app/layout/Header';
import { Modals } from './app/layout/Modals';
import { Stage } from './app/layout/Stage';
import { useRaceStore } from './app/stores/raceStore';

export function App() {
  useEffect(() => startApp(), []);
  const ready = useRaceStore((s) => s.raceState !== null);

  if (!ready) {
    return (
      <div className="boot-screen">
        <h1>APEX 26</h1>
        <p>Inicializando motor físico F1 2026 en Web Worker...</p>
      </div>
    );
  }

  return (
    <div className="app-shell">
      <h1 className="sr-only">APEX 26 — Simulador de Estrategia de Fórmula 1 Reglamento 2026</h1>
      <Header />
      <Stage />
      <Modals />
    </div>
  );
}

export default App;
