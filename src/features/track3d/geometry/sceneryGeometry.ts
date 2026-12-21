import * as THREE from 'three';
import { type CircuitVisualTheme } from '../themes/circuitThemes';

/**
 * Builds a high-resolution 360-degree sculpted mountain/hill ring (180x14 segments, multi-octave FBM ridgelines)
 * so the circuit sits inside a rich, organic natural valley/coastline.
 */
export function buildHorizonRingGeometry(
  theme: CircuitVisualTheme,
  seedOffset: number,
  innerR = 600
): THREE.BufferGeometry {
  const segs = 128;
  const rings = 10;
  const outerR = innerR + 1150;

  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  const lowCol = new THREE.Color(theme.hillLowColor);
  const highCol = new THREE.Color(theme.hillHighColor);
  const mistCol = new THREE.Color('#b6cde0');
  const tmpCol = new THREE.Color();

  for (let r = 0; r <= rings; r++) {
    const t = r / rings;
    const radius = innerR + (outerR - innerR) * Math.pow(t, 1.08);
    const envelope = Math.sin(Math.min(1, t * 1.12) * Math.PI * 0.82);

    for (let s = 0; s <= segs; s++) {
      const a = (s / segs) * Math.PI * 2;
      const x = Math.cos(a) * radius;
      const z = Math.sin(a) * radius;

      const seaFlatten = theme.hasSea && z > 420 ? Math.max(0, 1 - (z - 420) / 260) : 1;

      // Multi-octave organic FBM ridgeline (sharp alpine peaks + rolling foothills)
      const f1 = Math.sin(a * 4 + seedOffset) * 0.34;
      const f2 = Math.cos(a * 9 - seedOffset * 1.6 + t * 1.8) * 0.22;
      const f3 = Math.sin(a * 17 + t * 4.5 + seedOffset * 0.7) * 0.12;
      const f4 = Math.cos(a * 31 - t * 6.2) * 0.06;
      const ridge = 1 - Math.abs(Math.sin(a * 6 + seedOffset * 1.1 + t * 1.4));
      const wave = 0.44 + f1 + f2 + f3 + f4 + ridge * 0.24;

      const h =
        r === 0
          ? -0.36
          : -0.32 + theme.hillHeight * 1.55 * envelope * Math.max(0.08, wave) * seaFlatten;

      positions.push(x, h, z);

      const heightRatio = Math.min(1, Math.max(0, h / Math.max(15, theme.hillHeight * 1.45)));
      tmpCol.copy(lowCol).lerp(highCol, heightRatio);
      // Atmospheric perspective mist matched 1:1 to BroadcastCamera dry fog (#b6cde0)
      tmpCol.lerp(mistCol, Math.pow(t, 1.9) * 0.56);
      colors.push(tmpCol.r, tmpCol.g, tmpCol.b);
    }
  }

  const rowLen = segs + 1;
  for (let r = 0; r < rings; r++) {
    for (let s = 0; s < segs; s++) {
      const a = r * rowLen + s;
      const b = a + 1;
      const c = (r + 1) * rowLen + s;
      const d = c + 1;
      // Wound to face up: the slopes looking at the circuit are the ones to draw.
      indices.push(a, b, c, b, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/** Sculpted pointed-bow Mediterranean Superyacht Hull geometry (replaces boxy yacht rectangles!) */
export function buildSculptedYachtHullGeometry(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  // Unit yacht footprint in XZ (extruded vertically along Y)
  shape.moveTo(0, 0.52); // Sharp pointed bow
  shape.quadraticCurveTo(0.46, 0.2, 0.48, -0.25);
  shape.lineTo(0.42, -0.5);
  shape.lineTo(-0.42, -0.5); // Square aft swim platform
  shape.lineTo(-0.48, -0.25);
  shape.quadraticCurveTo(-0.46, 0.2, 0, 0.52);

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 1.0,
    bevelEnabled: true,
    bevelThickness: 0.08,
    bevelSize: 0.04,
    bevelSegments: 2,
  });
  // Rotate so extrusion depth runs upward (+Y) and pointed bow points along +Z
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, -0.5, 0);
  geo.computeVertexNormals();
  return geo;
}

/** Sculpted streamlined upper deck superstructure for Monaco superyachts */
export function buildSculptedYachtCabinGeometry(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(0, 0.46);
  shape.quadraticCurveTo(0.36, 0.15, 0.38, -0.26);
  shape.lineTo(0.32, -0.46);
  shape.lineTo(-0.32, -0.46);
  shape.lineTo(-0.38, -0.26);
  shape.quadraticCurveTo(-0.36, 0.15, 0, 0.46);

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 1.0,
    bevelEnabled: true,
    bevelThickness: 0.12,
    bevelSize: 0.06,
    bevelSegments: 2,
  });
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, -0.5, 0);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a sleek curved cantilevered F1 tension-membrane roof canopy (zero boxy flat slabs!)
 */
export function buildCurvedGrandstandCanopy(length: number): THREE.BufferGeometry {
  const segsX = 8;
  const segsZ = Math.max(6, Math.round(length / 5));
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let iz = 0; iz <= segsZ; iz++) {
    const tz = iz / segsZ;
    const z = (tz - 0.5) * (length + 2.4);
    const wave = Math.sin(tz * Math.PI * Math.max(2, Math.round(length / 10))) * 0.28;
    for (let ix = 0; ix <= segsX; ix++) {
      const tx = ix / segsX;
      const x = -5.2 + tx * 12.0;
      const archY =
        7.4 + Math.sin(tx * Math.PI * 0.85) * 2.15 + tx * 0.55 + wave * Math.sin(tx * Math.PI);
      positions.push(x, archY, z);
      uvs.push(tx, tz * 4);
    }
  }

  const row = segsX + 1;
  for (let iz = 0; iz < segsZ; iz++) {
    for (let ix = 0; ix < segsX; ix++) {
      const a = iz * row + ix;
      const b = a + 1;
      const c = (iz + 1) * row + ix;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}
