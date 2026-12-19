# Créditos y Licencias de Activos 3D y Datos de Circuitos

El código fuente de **APEX 26 — Simulador de Estrategia F1** utiliza los siguientes activos externos con licencias abiertas compatibles (CC BY 4.0, CC0 1.0 y MIT):

## Modelo 3D del Monoplaza F1 2026
- **Archivos**: `public/models/f1-2026-rb22.glb` (280,939 tris, Showroom/Garaje), `public/models/f1-2026-rb22-hero.glb` (69,850 tris, monoplaza protagonista en pista conservando el 100% de los patrocinadores y calcas originales con `lockBorder`) y `public/models/f1-2026-rb22-lod.glb` (55,020 tris, LOD de normales suaves con Meshopt para los rivales cercanos instanciados en GPU) y `public/models/f1-2026-rb22-far.glb` (~21,400 tris, versión simplificada con gltf-transform — `weld` + `simplify` + texturas a 512 px + Meshopt — para los rivales lejanos). Las versiones LOD son obras derivadas del modelo original, bajo la misma licencia CC BY 4.0
- **Modelo**: *"2026 Redbull RB22"* por **Tyler_Dave** (Sketchfab)
- **Licencia**: [Creative Commons Attribution 4.0 International (CC BY 4.0)](https://creativecommons.org/licenses/by/4.0/)
- **Modificaciones**: Simplificación Meshopt preservando normales (`lockBorder: true`) para protagonista Hero + LOD de rivales instanciados en GPU, filtrado anisotrópico 16×, repintado dinámico PBR *clearcoat* para las 10 escuderías de la parrilla 2026 y LED trasero interactivo de lluvia / Modo Override 350kW.

## Modelos 3D por Escudería (decoración y patrocinadores reales)
Los equipos con modelo propio lo usan en pista, en el garaje y como coche protagonista; el resto usa el RB22 pintado con sus colores. Cada uno tiene dos versiones derivadas del original (cabina interior retirada, simplificación con meshoptimizer, texturas WebP y compresión Meshopt): `f1-2026-<equipo>.glb` (~62K tris, texturas 1024 px) y `f1-2026-<equipo>-far.glb` (25–42K tris, texturas 512 px). Las versiones derivadas se publican bajo la misma licencia CC BY 4.0.
- **Mercedes**: `public/models/f1-2026-mercedes.glb`, `public/models/f1-2026-mercedes-far.glb` — basado en [*"2026 Mercedes W17"*](https://sketchfab.com/3d-models/2026-mercedes-w17-b806f1e70aa343219e7158169549b97b) por **Dave Love SketchFab** ([Tyler_Dave](https://sketchfab.com/Tyler_Dave)), [CC BY 4.0](http://creativecommons.org/licenses/by/4.0/)
- **Ferrari**: `public/models/f1-2026-ferrari.glb`, `public/models/f1-2026-ferrari-far.glb` — basado en [*"2026 Ferrari SF-26"*](https://sketchfab.com/3d-models/2026-ferrari-sf-26-e5ca6cecdc42449283f4bed27360f2a7) por **Dave Love SketchFab** ([Tyler_Dave](https://sketchfab.com/Tyler_Dave)), [CC BY 4.0](http://creativecommons.org/licenses/by/4.0/). La textura de los costados de las llantas se tomó del W17 del mismo autor (la descarga recibida venía incompleta).


## Escenarios de Circuito
Modelos de entorno real colocados alrededor del trazado GPS. La pista, los pianos y los muros son los del juego; del modelo se retiran sus calles y barreras a lo largo del recorrido, se simplifica con meshoptimizer (~250K tris), se pasan las texturas a WebP 512 px y se comprime con Meshopt (`scripts/build-circuit-scenery.mjs`). La versión derivada se publica bajo la misma licencia CC BY 4.0.
- **Singapur (Marina Bay)**: `public/models/circuit-marina-bay.glb` — basado en [*"Marina Bay Street Circuit"*](https://sketchfab.com/3d-models/marina-bay-street-circuit-e665d831c57546609d4c15287a6107b7) por **Dave Bored SketchFab** ([Tyler_Dave](https://sketchfab.com/Tyler_Dave)), [CC BY 4.0](http://creativecommons.org/licenses/by/4.0/)
- Trazado GPS: [bacinger/f1-circuits](https://github.com/bacinger/f1-circuits) (`sg-2008`, MIT)

## Texturas PBR Fotográficas de Circuito (Poly Haven)
- **Asfalto 2K**: `public/textures/asphalt_diff.webp`, `public/textures/asphalt_nor.webp`, `public/textures/asphalt_rough.webp` — [*"Asphalt Track"*](https://polyhaven.com/a/asphalt_track) por **Dimitrios Savva** (Poly Haven)
- **Césped 1K**: `public/textures/grass_diff.webp`, `public/textures/grass_nor.webp` — [*"Grass Ground"*](https://polyhaven.com/a/grass_ground) (Poly Haven)
- **Grava 1K**: `public/textures/gravel_diff.webp`, `public/textures/gravel_nor.webp` — [*"Gravelly Sand"*](https://polyhaven.com/a/gravelly_sand) (Poly Haven)
- **Cielo 360° HDRI 1K**: `public/hdri/gp_daylight_1k.hdr` — [*"Kloofendal 48d Partly Cloudy (Pure Sky)"*](https://polyhaven.com/a/kloofendal_48d_partly_cloudy_puresky) (Poly Haven)
- **Licencia**: [CC0 1.0 Universal (Dominio Público)](https://creativecommons.org/publicdomain/zero/1.0/)

## Activos Modulares 3D `.glb` de Pista (Poly Haven Fotogrametría)
- **Torres de Reflectores**: `public/models/track-floodlight.glb` — [*"Flood Lights"*](https://polyhaven.com/a/flood_lights)
- **Barreras de Concreto FIA**: `public/models/track-barrier.glb` — [*"Concrete Road Barrier 02"*](https://polyhaven.com/a/concrete_road_barrier_02)
- **Pilas de Llantas de Contención**: `public/models/track-tyre.glb` — [*"Old Tyre"*](https://polyhaven.com/a/old_tyre)
- **Vallas Perimetrales FIA**: `public/models/track-fence.glb` — [*"Modular Chainlink Fence"*](https://polyhaven.com/a/modular_chainlink_fence)
- **Árboles 3D por Bioma (Bosque Mixto)**: `public/models/track-tree-jacaranda.glb` ([*"Jacaranda Tree"*](https://polyhaven.com/a/jacaranda_tree)), `public/models/track-tree-pine.glb` ([*"Pine Tree 01"*](https://polyhaven.com/a/pine_tree_01)) y `public/models/track-tree-broadleaf.glb` ([*"Island Tree 01"*](https://polyhaven.com/a/island_tree_01))
- **Arbustos y Vegetación de Talud**: `public/models/track-shrub.glb` — [*"Shrub 02"*](https://polyhaven.com/a/shrub_02)
- **Afloramientos Rocosos / Acantilados**: `public/models/track-rock-face.glb` — [*"Rock Face 01"*](https://polyhaven.com/a/rock_face_01)
- **Licencia**: [CC0 1.0 Universal (Dominio Público)](https://creativecommons.org/publicdomain/zero/1.0/) (optimizados a `.glb` Meshopt con texturas 512px para renderizado instanciado en GPU).

## Trazados GPS de Circuitos FIA
- **Archivo**: `src/domain/circuits/circuitGpsData.ts`
- **Fuente**: [bacinger/f1-circuits](https://github.com/bacinger/f1-circuits) (`mx-1962`, `gb-1948`, `it-1922`, `be-1925`, `br-1940`, `mc-1929`, `sg-2008`)
- **Licencia**: [MIT License](https://github.com/bacinger/f1-circuits/blob/master/LICENSE)

## Técnicas de Movimiento y Efectos (referencias de código abierto)

Técnicas reimplementadas a partir de estos proyectos (ninguno de sus archivos se copió tal cual):

- **slop-newyork** — © 2026 Mr.doob, licencia MIT (https://github.com/mrdoob/slop-newyork): muelles de carrocería, seguimiento tipo IDM, separación lateral asimétrica sin empujes, cámara con campo de visión según velocidad y cámara de persecución que reacciona a las fuerzas g con un muelle.
- **racing-game** — © 2021 pmndrs y colaboradores, licencia MIT (https://github.com/pmndrs/racing-game) y su fork **jp-racing** (https://github.com/Jewgah/jp-racing): vibración de cámara según velocidad, marcas de neumático instanciadas en anillo.
- **REDLINE** — © 2026 Victor Galvez, licencia MIT (https://github.com/victorgalvez56/racing-game): reproducción con retardo fijo de los fotogramas de red.
- **HexGL** — © 2015 Thibaut Despoulain (https://github.com/BKcore/HexGL): solo la idea de que las chispas conserven parte de la velocidad del vehículo.

## Sonido de Motor Procedural

- **slop-newyork** — © 2026 Mr.doob, licencia MIT (https://github.com/mrdoob/slop-newyork): la síntesis de combustión del motor (dos bancos de escape mezclados con potencia constante, ruido mecánico, silbido del turbo y ruido de rodadura) está adaptada de su motor de audio a un V6 híbrido de F1 con caja de 8 marchas, efecto Doppler y paneo estéreo. Aviso de licencia MIT: "Permission is hereby granted, free of charge, to any person obtaining a copy of this software… The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software."
- **racing-game** (pmndrs, MIT): la idea de girar cada rueda según la distancia recorrida dividida entre su radio.
