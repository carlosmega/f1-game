# APEX 26 — Simulador de Estrategia de Fórmula 1 (PWA Multiplataforma)

Simulador táctico de estrategia de Fórmula 1 basado en el **Reglamento F1 2026**, diseñado como **PWA offline-first** para iOS (Safari), Android (Chrome) y escritorio, listo para desplegarse en **Cloudflare Pages** (\$0/mes) y preparado para empaquetado nativo futuro en **App Store (Capacitor 8)** y **Google Play (TWA / Bubblewrap)**.

## Características Implementadas

- **Motor Físico F1 2026 en Web Worker** ([`src/domain/physics/physics.ts`](src/domain/physics/physics.ts), [`src/domain/race/raceSimulator.ts`](src/domain/race/raceSimulator.ts), [`src/sim/sim.worker.ts`](src/sim/sim.worker.ts)):
  - **Aerodinámica Activa (Modo Z / Modo X)**: Conmutación automática por rectas/curvas con restricción FIA en lluvia intensa y control manual desde el muro de boxes.
  - **Energía Híbrida 350kW + Botón Override**: Gestión de recarga/despliegue de batería MGU-K y activación táctica de Override cuando el piloto está a < 1.0s del rival.
  - **Degradación Térmica y Mecánica Diferenciada**: Ventanas óptimas de temperatura por compuesto (Blando C5, Medio C3, Duro C1, Intermedio, Lluvia Extrema), curva *cliff*, aire sucio (< 1.6s), combustible y penalizaciones de humedad.
  - **Eventos de Carrera**: Safety Car (SC), Virtual Safety Car (VSC), paradas en boxes con *double-stack*, proyecciones en vivo de salida de boxes y radar meteorológico por tramos.
- **Motor Predictivo Monte Carlo** ([`src/domain/strategy/monteCarlo.ts`](src/domain/strategy/monteCarlo.ts), en su propio worker [`src/sim/mc.worker.ts`](src/sim/mc.worker.ts)):
  - Simula cientos de escenarios estocásticos dentro del Web Worker sin bloquear los 60 fps para estimar ventanas óptimas de parada, compuesto recomendado y probabilidad de *undercut* / *overcut*.
- **Presentación Híbrida 3D + 2D con Disciplina iOS**:
  - **Vista 3D** ([`src/features/track3d/`](src/features/track3d/TrackScene3D.tsx)): Three.js + React Three Fiber v9, `dpr={[1, 2]}`, `InstancedMesh` para los 20 monoplazas, lluvia y entorno, mutación directa de `refs` en `useFrame` (sin `setState`).
  - **Coreografía Theatre.js** ([`src/shared/theatre/theatre.ts`](src/shared/theatre/theatre.ts)): `@theatre/core` (Apache-2.0) en producción para barridos de parrilla, pit stops y garaje; `@theatre/studio` (AGPL-3.0) importado dinámicamente solo en desarrollo (`import.meta.env.DEV`) y excluido del build final.
  - **Garaje 3D** ([`src/features/garage/Garage3D.tsx`](src/features/garage/Garage3D.tsx)): Inspección interactiva del monoplaza 2026 con `frameloop="demand"` y prueba en vivo de alerones Modo Z / Modo X.
  - **Vista Táctica 2D** ([`src/features/tactical-map/TacticalMap2D.tsx`](src/features/tactical-map/TacticalMap2D.tsx)): HTML5 Canvas 2D ultrarrápido con proyección de salida de boxes y modo ahorro de batería.
- **Telemetría uPlot, Editor de Ligas y Persistencia Offline-First**:
  - Gráficas en vivo en Canvas 2D con **uPlot** ([`src/features/race-hud/TelemetryPanel.tsx`](src/features/race-hud/TelemetryPanel.tsx)).
  - **Editor de Temporadas y Ligas Personalizadas** ([`src/features/season/LeagueEditor.tsx`](src/features/season/LeagueEditor.tsx)): Personaliza el calendario de rondas, escuderías, colores, ritmo de chasis y estadísticas de los 20 pilotos, con exportación/importación en JSON.
  - **Dexie.js (IndexedDB)** + respaldo completo **Exportar / Importar JSON** ([`src/storage/db.ts`](src/storage/db.ts)) y caché offline Workbox con **vite-plugin-pwa**.
  - **Respuesta Háptica Multiplataforma** ([`src/shared/haptics.ts`](src/shared/haptics.ts)): Usa `Capacitor.Plugins.Haptics` automáticamente en iOS nativo y Web Vibration API en Android PWA.

## Arquitectura

El código está organizado en capas con dependencias en una sola dirección: `domain ← sim ← app ← features`.

```
src/
  domain/      TypeScript puro (sin React/DOM/Three): física, carrera, Monte Carlo,
               circuitos, roster, temporada, liga y tipos. Todo lo testeable vive aquí.
  sim/         Protocolo tipado y versionado + workers (carrera y Monte Carlo) + cliente.
  storage/     Solo persistencia (Dexie / IndexedDB) y respaldos JSON.
  app/         Stores de Zustand (race, campaign, ui), casos de uso (actions.ts),
               arranque (bootstrap.ts) y contenedores de layout.
  features/    UI por funcionalidad: race-hud, track3d, tactical-map, garage, season, pre-race.
  shared/      Código compartido: modelo GLB del RB22, Theatre.js, hápticos.
  styles/      CSS global dividido por secciones (el orden de importación importa).
```

Decisiones clave:

- **Roster explícito**: equipos y pilotos viajan dentro de `CreateRaceOptions` y `RaceState`; no hay estado global mutable. Las partidas guardadas conservan su propio roster (`domain/race/migrations.ts` migra las antiguas).
- **Dos canales desde el worker** (`sim/protocol.ts`): un `FRAME` ligero a 20 Hz que la vista 3D/2D lee por `ref` a 60 fps, y un `SNAPSHOT` completo a ~5 Hz (y al instante ante cambios discretos) que alimenta React.
- **Monte Carlo en su propio worker**, cancelable: el análisis nunca detiene la carrera.
- **El motor muta el estado en sitio** (`stepRaceSimulation(...): void`) por rendimiento; está documentado en las firmas.
- **Regresión golden** (`domain/__tests__/golden.test.ts`): carreras completas con semilla fija quedan fijadas en snapshots. Si cambias la simulación a propósito, actualízalos con `npx vitest run -u`.

CI (GitHub Actions) ejecuta lint, pruebas y build en cada push a `main` y en cada PR.

## Calidad gráfica y rendimiento

El selector de calidad (Ajustes) aplica perfiles reales definidos en `src/features/track3d/constants.ts`:

| Perfil | DPR | Sombras | Post-procesado | LOD lejano a partir de |
|---|---|---|---|---|
| ULTRA | 1–2 | Suaves, mapa 2048, ±64 m | AO (N8AO) + bloom + tone mapping Neutral + SMAA + viñeta | 70 m |
| STANDARD | 1–1.5 | Suaves, mapa 1024, ±44 m | Bloom + tone mapping + SMAA + viñeta | 45 m |
| SAVER | 1–1.25 | No | No (MSAA nativo desactivado) | 25 m |

Las GPUs por software (SwiftShader/llvmpipe) siempre usan SAVER con DPR 1. Los rivales fuera de cámara no se dibujan (culling por frustum con instancias compactadas) y los lejanos usan `f1-2026-rb22-far.glb` (~21K tris).

La resolución es adaptativa: si los FPS caen, el juego baja la resolución de render poco a poco (hasta el 75 % de 1x) y la recupera cuando hay margen.

**Estilo visual (botón «Real» / «Limpio» en la barra superior).** «Limpio» es un look de maqueta tipo Starter-Kit-Racing: `scene/CleanStyle.tsx` cambia los materiales PBR por `MeshLambertMaterial` de color plano pastel (los colores de pista se fijan con `material.userData.clean`; las texturas que importan, como pianos y banderas, se conservan con `'keep'`), cielo en degradado claro, luz de relleno más suave y sin bloom ni viñeta. Es además el estilo más ligero. El coche seleccionado mantiene su decoración real.

Añade `?perf` a la URL para ver un HUD con FPS, DPR, draw calls y triángulos por frame.

## Skills de Three.js para Claude Code

`.claude/skills/` incluye los skills de [CloudAI-X/threejs-skills](https://github.com/CloudAI-X/threejs-skills) (licencia MIT): documentación actualizada de Three.js, React Three Fiber y gltf-transform que Claude Code carga al trabajar en el 3D de este repo.

## Comandos

```bash
npm install        # Instalar dependencias
npm run dev        # Servidor de desarrollo (incluye acceso opcional a @theatre/studio)
npm test           # Ejecutar suite de pruebas unitarias en Vitest
npm run lint       # Lint con oxlint
npm run build      # Compilación TypeScript + bundle de producción PWA en dist/
npm run preview    # Previsualizar el build de producción localmente
```

## Despliegue en Vercel

El proyecto incluye [`vercel.json`](vercel.json) con cabeceras optimizadas para PWA (`/sw.js` sin caché, `/assets/*` inmutable y MIME correcto para `manifest.webmanifest`):

1. Importa `carlosmega/f1-game` en [Vercel](https://vercel.com/new) (o ejecuta `npx vercel --prod`).
2. Vercel detecta automáticamente **Vite**, `npm run build` y salida `dist`.

## Despliegue Alternativo en Cloudflare Pages (\$0/mes)

1. Conecta este repositorio en **Cloudflare Pages**.
2. Configura:
   - **Build command**: `npm run build`
   - **Build output directory**: `dist`
3. Incluye [`public/_headers`](public/_headers) con cabeceras optimizadas para el Service Worker (`/sw.js` sin caché) y activos inmutables (`/assets/*`). El build en `dist/` pesa ~15 MB: ~2 MB de código (`dist/assets/`) y ~13 MB de modelos GLB, texturas y HDRI. Ningún archivo supera el límite de 25 MiB por archivo.

## Empaquetado Nativo Futuro (Tiendas Oficiales)

### iOS App Store (Capacitor 8)
El archivo [`capacitor.config.ts`](capacitor.config.ts) está configurado para servir el 100% de la aplicación desde `dist/` de forma local (cumpliendo la Regla 4.2 de Apple) y conectar vibración háptica nativa:

```bash
npm install @capacitor/core @capacitor/haptics
npm install -D @capacitor/cli @capacitor/ios
npm run build
npx cap add ios && npx cap sync ios && npx cap open ios
```

### Google Play (Android TWA / Bubblewrap)
Los archivos [`twa-manifest.json`](twa-manifest.json) y [`public/.well-known/assetlinks.json`](public/.well-known/assetlinks.json) dejan lista la plantilla de Trusted Web Activity:

1. Actualiza el dominio de Cloudflare Pages en `twa-manifest.json` y tu huella `SHA-256` en `public/.well-known/assetlinks.json`.
2. Genera el bundle `.aab` para Google Play con Bubblewrap:
```bash
npx @bubblewrap/cli build
```
