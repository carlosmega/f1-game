import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';

/**
 * Generates a high-poly, smooth compound-curved F1 2026 .glb model
 * with clean UV coordinates for 2K PBR sponsor liveries, carbon weave, and Pirelli P-Zero sidewalls.
 * Outputs: public/models/f1-2026-pro.glb
 */

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Builds a smooth lofted BufferGeometry from longitudinal cross-section rings.
 * Each ring is an array of { x, y, z, u, v } points (same length across all rings).
 */
function buildLoftGeometry(rings, closedLoop = true, capStart = true, capEnd = true) {
  const positions = [];
  const uvs = [];
  const indices = [];

  const ringCount = rings.length;
  const segCount = rings[0].length;

  for (let r = 0; r < ringCount; r++) {
    for (let s = 0; s < segCount; s++) {
      const p = rings[r][s];
      positions.push(p.x, p.y, p.z);
      uvs.push(p.u, p.v);
    }
  }

  for (let r = 0; r < ringCount - 1; r++) {
    const rowA = r * segCount;
    const rowB = (r + 1) * segCount;
    const limit = closedLoop ? segCount : segCount - 1;
    for (let s = 0; s < limit; s++) {
      const sNext = (s + 1) % segCount;
      const a = rowA + s;
      const b = rowA + sNext;
      const c = rowB + s;
      const d = rowB + sNext;
      indices.push(a, c, b);
      indices.push(b, c, d);
    }
  }

  if (capStart && closedLoop) {
    const firstRing = rings[0];
    let cx = 0, cy = 0, cz = 0;
    for (const p of firstRing) {
      cx += p.x; cy += p.y; cz += p.z;
    }
    cx /= segCount; cy /= segCount; cz /= segCount;
    const centerIdx = positions.length / 3;
    positions.push(cx, cy, cz);
    uvs.push(0.5, 0.5);
    for (let s = 0; s < segCount; s++) {
      const sNext = (s + 1) % segCount;
      indices.push(centerIdx, s, sNext);
    }
  }

  if (capEnd && closedLoop) {
    const lastRing = rings[ringCount - 1];
    const base = (ringCount - 1) * segCount;
    let cx = 0, cy = 0, cz = 0;
    for (const p of lastRing) {
      cx += p.x; cy += p.y; cz += p.z;
    }
    cx /= segCount; cy /= segCount; cz /= segCount;
    const centerIdx = positions.length / 3;
    positions.push(cx, cy, cz);
    uvs.push(0.5, 0.5);
    for (let s = 0; s < segCount; s++) {
      const sNext = (s + 1) % segCount;
      indices.push(centerIdx, base + sNext, base + s);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/** Smooth cubic interpolation along keyframed stations */
function sampleStations(stations, z) {
  if (z >= stations[0].z) return stations[0];
  if (z <= stations[stations.length - 1].z) return stations[stations.length - 1];
  for (let i = 0; i < stations.length - 1; i++) {
    const a = stations[i];
    const b = stations[i + 1];
    if (z <= a.z && z >= b.z) {
      const rawT = (a.z - z) / (a.z - b.z);
      const t = rawT * rawT * (3 - 2 * rawT); // smooth Hermite
      const out = { z };
      for (const k of Object.keys(a)) {
        if (k !== 'z') out[k] = lerp(a[k], b[k], t);
      }
      return out;
    }
  }
  return stations[0];
}

/** 1. Sculpted Lofted Monocoque + Nosecone + Airbox + Engine Cover */
function createSculptedChassis() {
  // Ordered from Nose Tip (+Z) to Gearbox Tail (-Z)
  const stations = [
    { z: 2.66, halfW: 0.045, yBot: 0.19, yTop: 0.23, flatTop: 0.1, airbox: 0.0, cockpitDip: 0.0 },
    { z: 2.52, halfW: 0.115, yBot: 0.175, yTop: 0.275, flatTop: 0.25, airbox: 0.0, cockpitDip: 0.0 },
    { z: 2.20, halfW: 0.165, yBot: 0.165, yTop: 0.34, flatTop: 0.35, airbox: 0.0, cockpitDip: 0.0 },
    { z: 1.72, halfW: 0.225, yBot: 0.155, yTop: 0.44, flatTop: 0.45, airbox: 0.0, cockpitDip: 0.0 },
    { z: 1.20, halfW: 0.30, yBot: 0.13, yTop: 0.54, flatTop: 0.52, airbox: 0.0, cockpitDip: 0.0 },
    { z: 0.72, halfW: 0.35, yBot: 0.12, yTop: 0.59, flatTop: 0.55, airbox: 0.0, cockpitDip: 0.02 },
    { z: 0.42, halfW: 0.37, yBot: 0.12, yTop: 0.58, flatTop: 0.4, airbox: 0.0, cockpitDip: 0.22 },
    { z: -0.05, halfW: 0.38, yBot: 0.12, yTop: 0.59, flatTop: 0.35, airbox: 0.0, cockpitDip: 0.26 },
    { z: -0.34, halfW: 0.36, yBot: 0.12, yTop: 0.68, flatTop: 0.2, airbox: 0.24, cockpitDip: 0.0 },
    { z: -0.52, halfW: 0.33, yBot: 0.13, yTop: 0.74, flatTop: 0.15, airbox: 0.25, cockpitDip: 0.0 },
    { z: -0.92, halfW: 0.28, yBot: 0.14, yTop: 0.69, flatTop: 0.1, airbox: 0.16, cockpitDip: 0.0 },
    { z: -1.42, halfW: 0.21, yBot: 0.15, yTop: 0.56, flatTop: 0.08, airbox: 0.06, cockpitDip: 0.0 },
    { z: -1.82, halfW: 0.145, yBot: 0.17, yTop: 0.42, flatTop: 0.08, airbox: 0.0, cockpitDip: 0.0 },
    { z: -2.14, halfW: 0.085, yBot: 0.20, yTop: 0.33, flatTop: 0.1, airbox: 0.0, cockpitDip: 0.0 },
  ];

  const zSteps = 64;
  const radialSegs = 36;
  const rings = [];

  for (let i = 0; i <= zSteps; i++) {
    const t = i / zSteps;
    const z = lerp(2.66, -2.14, t);
    const st = sampleStations(stations, z);
    const midY = (st.yBot + st.yTop) * 0.5;
    const halfH = (st.yTop - st.yBot) * 0.5;
    const ring = [];

    for (let s = 0; s < radialSegs; s++) {
      // Angle around cross-section: 0 = top center, PI/2 = +X right, PI = bottom center
      const ang = (s / radialSegs) * Math.PI * 2;
      const sinA = Math.sin(ang);
      const cosA = Math.cos(ang);

      // Superellipse power makes lower tub fuller & upper nose smoothly crowned
      const expX = cosA < 0 ? 0.78 : lerp(0.95, 0.75, st.flatTop);
      const expY = cosA < 0 ? 0.8 : 0.92;
      let x = Math.sign(sinA) * Math.pow(Math.abs(sinA), expX) * st.halfW;
      let y = midY + Math.sign(cosA) * Math.pow(Math.abs(cosA), expY) * halfH;

      // Sculpted tall overhead roll-hoop airbox scoop around top center (cosA > 0.55)
      if (st.airbox > 0 && cosA > 0.4) {
        const crown = Math.pow((cosA - 0.4) / 0.6, 1.5);
        y += st.airbox * crown;
        x *= 1 - 0.28 * crown;
      }

      // Recessed cockpit opening dip around driver zone
      if (st.cockpitDip > 0 && cosA > 0.5) {
        const dip = Math.pow((cosA - 0.5) / 0.5, 1.4);
        y -= st.cockpitDip * dip;
      }

      // Clean planar UV mapping: u along length (0 nose -> 1 tail), v wraps cleanly across top & sides
      const u = (2.66 - z) / 4.8;
      const v = 0.5 + (x / 0.42) * 0.45;
      ring.push({ x, y, z, u, v });
    }
    rings.push(ring);
  }

  return buildLoftGeometry(rings, true, true, true);
}

/** 2. Sculpted Compound-Curved Undercut Sidepod (side = +1 right, -1 left) */
function createSculptedSidepod(side) {
  const stations = [
    { z: 0.64, xIn: 0.25, xOut: 0.76, yBot: 0.28, yTop: 0.54, undercut: 0.14, gully: 0.0 },
    { z: 0.50, xIn: 0.25, xOut: 0.80, yBot: 0.22, yTop: 0.55, undercut: 0.16, gully: 0.02 },
    { z: 0.15, xIn: 0.24, xOut: 0.82, yBot: 0.16, yTop: 0.54, undercut: 0.15, gully: 0.04 },
    { z: -0.35, xIn: 0.22, xOut: 0.79, yBot: 0.14, yTop: 0.50, undercut: 0.13, gully: 0.05 },
    { z: -0.90, xIn: 0.18, xOut: 0.67, yBot: 0.14, yTop: 0.44, undercut: 0.11, gully: 0.03 },
    { z: -1.42, xIn: 0.13, xOut: 0.44, yBot: 0.16, yTop: 0.37, undercut: 0.06, gully: 0.01 },
    { z: -1.84, xIn: 0.09, xOut: 0.21, yBot: 0.18, yTop: 0.31, undercut: 0.02, gully: 0.0 },
  ];

  const zSteps = 42;
  const radialSegs = 28;
  const rings = [];

  for (let i = 0; i <= zSteps; i++) {
    const t = i / zSteps;
    const z = lerp(0.64, -1.84, t);
    const st = sampleStations(stations, z);
    const midX = (st.xIn + st.xOut) * 0.5;
    const halfW = (st.xOut - st.xIn) * 0.5;
    const midY = (st.yBot + st.yTop) * 0.5;
    const halfH = (st.yTop - st.yBot) * 0.5;
    const ring = [];

    for (let s = 0; s < radialSegs; s++) {
      const ang = (s / radialSegs) * Math.PI * 2;
      const sinA = Math.sin(ang); // +1 outer flank, -1 inner chassis side
      const cosA = Math.cos(ang); // +1 top shoulder, -1 lower undercut

      let lx = midX + Math.sign(sinA) * Math.pow(Math.abs(sinA), 0.72) * halfW;
      let ly = midY + Math.sign(cosA) * Math.pow(Math.abs(cosA), 0.78) * halfH;

      // Deep sculpted modern F1 lower undercut channel on outer lower quadrant
      if (sinA > 0 && cosA < 0.15) {
        const uFactor = Math.sin(Math.max(0, Math.min(1, (0.15 - cosA) / 1.15)) * Math.PI);
        lx -= st.undercut * uFactor * sinA;
      }

      // Waterslide downwash gully on upper top face
      if (cosA > 0.45 && Math.abs(sinA) < 0.65) {
        ly -= st.gully * (1 - Math.abs(sinA) / 0.65) * ((cosA - 0.45) / 0.55);
      }

      // Dedicated side-projected UVs: u = 0 front -> 1 rear, v = 0 bottom -> 1 top
      const u = (0.64 - z) / 2.48;
      const v = Math.max(0, Math.min(1, (ly - 0.14) / 0.44));
      ring.push({ x: lx * side, y: ly, z, u, v });
    }
    if (side === -1) ring.reverse();
    rings.push(ring);
  }

  return buildLoftGeometry(rings, true, true, true);
}

/** 3. Curved Cambered Wing Element (with spoon profile & airfoil cross-section) */
function createAirfoilWing({ span, chord, thickness, spoonDrop = 0, sweep = 0, arch = 0, segX = 28, segZ = 14 }) {
  const rings = [];
  for (let ix = 0; ix <= segX; ix++) {
    const fx = (ix / segX) * 2 - 1; // -1..+1 across span
    const x = fx * (span * 0.5);
    const localChord = chord * (1 - 0.16 * fx * fx);
    const localZShift = -Math.abs(fx) * sweep;
    const localYShift = (1 - fx * fx) * -spoonDrop + Math.cos(fx * Math.PI * 0.5) * arch;
    const ring = [];

    for (let iz = 0; iz < segZ; iz++) {
      const ang = (iz / segZ) * Math.PI * 2;
      // NACA-like cambered airfoil loop (leading edge at +chord/2, trailing at -chord/2)
      const zNorm = Math.cos(ang) * 0.5; // +0.5 leading .. -0.5 trailing
      const camber = (0.25 - zNorm * zNorm) * thickness * 1.4;
      const yAirfoil = Math.sin(ang) * thickness * (0.65 + 0.5 * (zNorm + 0.5)) + camber;
      const z = zNorm * localChord + localZShift;
      const y = yAirfoil + localYShift;
      const u = (fx + 1) * 0.5;
      const v = zNorm + 0.5;
      ring.push({ x, y, z, u, v });
    }
    rings.push(ring);
  }
  return buildLoftGeometry(rings, true, true, true);
}

/** 4. Sculpted Carbon Venturi Floor with Edge Scrolls */
function createVenturiFloor() {
  const s = new THREE.Shape();
  s.moveTo(-0.34, 1.42);
  s.lineTo(0.34, 1.42);
  s.lineTo(0.62, 1.05);
  s.lineTo(0.84, 0.72);
  s.lineTo(0.88, -0.95);
  s.lineTo(0.70, -1.68);
  s.lineTo(0.46, -2.06);
  s.lineTo(-0.46, -2.06);
  s.lineTo(-0.70, -1.68);
  s.lineTo(-0.88, -0.95);
  s.lineTo(-0.84, 0.72);
  s.lineTo(-0.62, 1.05);
  s.closePath();

  const geo = new THREE.ExtrudeGeometry(s, {
    depth: 0.036,
    bevelEnabled: true,
    bevelSegments: 2,
    bevelSize: 0.014,
    bevelThickness: 0.01,
  });
  geo.rotateX(-Math.PI / 2);
  geo.rotateY(Math.PI);
  geo.translate(0, 0.085, 0);
  geo.computeVertexNormals();
  return geo;
}

/** 5. Sculpted Dorsal Shark Fin with side UVs */
function createSharkFin() {
  const s = new THREE.Shape();
  s.moveTo(-0.48, 0.94);
  s.lineTo(-1.66, 0.87);
  s.quadraticCurveTo(-1.86, 0.65, -1.94, 0.40);
  s.lineTo(-0.48, 0.52);
  s.closePath();

  const geo = new THREE.ExtrudeGeometry(s, {
    depth: 0.026,
    bevelEnabled: true,
    bevelSegments: 1,
    bevelSize: 0.005,
    bevelThickness: 0.005,
  });
  geo.translate(0, 0, -0.013);
  geo.rotateY(-Math.PI / 2);

  // Clean side planar UVs for shark fin number/sponsor
  const pos = geo.attributes.position;
  const uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    const z = pos.getZ(i);
    const y = pos.getY(i);
    uv[i * 2] = (-0.48 - z) / 1.46;
    uv[i * 2 + 1] = (y - 0.40) / 0.54;
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.computeVertexNormals();
  return geo;
}

/** 6. Curved FIA Halo Tube + Pylon */
function createHalo() {
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.27, 0.57, -0.22),
    new THREE.Vector3(-0.30, 0.72, 0.14),
    new THREE.Vector3(-0.18, 0.77, 0.46),
    new THREE.Vector3(0, 0.78, 0.60),
    new THREE.Vector3(0.18, 0.77, 0.46),
    new THREE.Vector3(0.30, 0.72, 0.14),
    new THREE.Vector3(0.27, 0.57, -0.22),
  ]);
  return new THREE.TubeGeometry(curve, 36, 0.032, 12, false);
}

/** 7. High-Res Rounded 18" Pirelli Tyre Profile (48 radial segments) */
function createPirelliTyre(radius, width) {
  const hw = width * 0.5;
  const rRim = radius * 0.56;
  const pts = [
    new THREE.Vector2(rRim, -hw * 0.96),
    new THREE.Vector2(radius * 0.78, -hw),
    new THREE.Vector2(radius * 0.93, -hw * 0.96),
    new THREE.Vector2(radius * 0.99, -hw * 0.84),
    new THREE.Vector2(radius, -hw * 0.68),
    new THREE.Vector2(radius, hw * 0.68),
    new THREE.Vector2(radius * 0.99, hw * 0.84),
    new THREE.Vector2(radius * 0.93, hw * 0.96),
    new THREE.Vector2(radius * 0.78, hw),
    new THREE.Vector2(rRim, hw * 0.96),
  ];
  const geo = new THREE.LatheGeometry(pts, 44);
  geo.rotateZ(Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

/** Polar UV Disc for crisp radial "PIRELLI P ZERO" sidewall printing */
function createSidewallDisc(innerR, outerR) {
  const geo = new THREE.RingGeometry(innerR, outerR, 44, 1);
  const pos = geo.attributes.position;
  const uv = geo.attributes.uv;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    uv.setXY(i, 0.5 + x / (outerR * 2), 0.5 + y / (outerR * 2));
  }
  geo.rotateY(Math.PI / 2);
  return geo;
}

/** Curved Sculpted Wing Endplate */
function createSculptedEndplate(height, length, thickness) {
  const s = new THREE.Shape();
  s.moveTo(-length * 0.45, -height * 0.5);
  s.lineTo(length * 0.45, -height * 0.5);
  s.quadraticCurveTo(length * 0.54, 0, length * 0.42, height * 0.5);
  s.lineTo(-length * 0.38, height * 0.5);
  s.quadraticCurveTo(-length * 0.52, height * 0.15, -length * 0.45, -height * 0.5);
  s.closePath();

  const geo = new THREE.ExtrudeGeometry(s, {
    depth: thickness,
    bevelEnabled: true,
    bevelSegments: 2,
    bevelSize: 0.006,
    bevelThickness: 0.005,
  });
  geo.translate(0, 0, -thickness * 0.5);
  geo.rotateY(-Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

/** 2022-2026 Over-Wheel Carbon Wake Deflector Brow */
function createWheelBrow() {
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0.06, 0.36),
    new THREE.Vector3(0, 0.32, 0.25),
    new THREE.Vector3(0, 0.42, 0.0),
    new THREE.Vector3(0, 0.34, -0.22),
  ]);
  const geo = new THREE.TubeGeometry(curve, 16, 0.022, 6, false);
  geo.scale(3.4, 1, 1);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Pure minimal GLB 2.0 binary writer (zero browser FileReader dependencies, runs natively in Node.js!)
 * Exports named meshes with POSITION, NORMAL, TEXCOORD_0, and indices + exact local transforms.
 */
function exportSceneToGLB(meshes) {
  const bufferChunks = [];
  let byteOffset = 0;
  const bufferViews = [];
  const accessors = [];
  const gltfMeshes = [];
  const nodes = [];

  const pad4 = (n) => (4 - (n % 4)) % 4;

  function appendBufferView(typedArray, target) {
    const raw = Buffer.from(typedArray.buffer, typedArray.byteOffset, typedArray.byteLength);
    const pad = pad4(byteOffset);
    if (pad > 0) {
      bufferChunks.push(Buffer.alloc(pad));
      byteOffset += pad;
    }
    const bvIdx = bufferViews.length;
    bufferViews.push({
      buffer: 0,
      byteOffset,
      byteLength: raw.length,
      ...(target ? { target } : {}),
    });
    bufferChunks.push(raw);
    byteOffset += raw.length;
    return bvIdx;
  }

  for (const item of meshes) {
    const geo = item.geometry;
    const posAttr = geo.attributes.position;
    const normAttr = geo.attributes.normal;
    const uvAttr = geo.attributes.uv;

    const posArr = new Float32Array(posAttr.array);
    const normArr = new Float32Array(normAttr.array);
    const uvArr = uvAttr ? new Float32Array(uvAttr.array) : new Float32Array((posArr.length / 3) * 2);

    // Compute min/max for POSITION accessor (required by glTF 2.0 spec)
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < posArr.length; i += 3) {
      for (let k = 0; k < 3; k++) {
        if (posArr[i + k] < min[k]) min[k] = posArr[i + k];
        if (posArr[i + k] > max[k]) max[k] = posArr[i + k];
      }
    }

    const posBV = appendBufferView(posArr, 34962);
    const normBV = appendBufferView(normArr, 34962);
    const uvBV = appendBufferView(uvArr, 34962);

    const posAcc = accessors.length;
    accessors.push({
      bufferView: posBV,
      componentType: 5126,
      count: posArr.length / 3,
      type: 'VEC3',
      min,
      max,
    });

    const normAcc = accessors.length;
    accessors.push({
      bufferView: normBV,
      componentType: 5126,
      count: normArr.length / 3,
      type: 'VEC3',
    });

    const uvAcc = accessors.length;
    accessors.push({
      bufferView: uvBV,
      componentType: 5126,
      count: uvArr.length / 2,
      type: 'VEC2',
    });

    const primitive = {
      attributes: {
        POSITION: posAcc,
        NORMAL: normAcc,
        TEXCOORD_0: uvAcc,
      },
      mode: 4,
    };

    if (geo.index) {
      const idxArr =
        posArr.length / 3 > 65535
          ? new Uint32Array(geo.index.array)
          : new Uint16Array(geo.index.array);
      const idxBV = appendBufferView(idxArr, 34963);
      const idxAcc = accessors.length;
      accessors.push({
        bufferView: idxBV,
        componentType: idxArr instanceof Uint32Array ? 5125 : 5123,
        count: idxArr.length,
        type: 'SCALAR',
      });
      primitive.indices = idxAcc;
    }

    const meshIdx = gltfMeshes.length;
    gltfMeshes.push({ name: item.name, primitives: [primitive] });

    const node = { name: item.name, mesh: meshIdx };
    if (item.position) node.translation = item.position;
    if (item.rotation) {
      const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(...item.rotation));
      node.rotation = [q.x, q.y, q.z, q.w];
    }
    if (item.scale) node.scale = item.scale;
    nodes.push(node);
  }

  const binPad = pad4(byteOffset);
  if (binPad > 0) {
    bufferChunks.push(Buffer.alloc(binPad));
    byteOffset += binPad;
  }
  const binBuffer = Buffer.concat(bufferChunks);

  const gltf = {
    asset: { version: '2.0', generator: 'APEX26-F1-2026-Sculptor' },
    scene: 0,
    scenes: [{ name: 'F1_2026_Pro', nodes: nodes.map((_, i) => i) }],
    nodes,
    meshes: gltfMeshes,
    buffers: [{ byteLength: binBuffer.length }],
    bufferViews,
    accessors,
  };

  let jsonStr = JSON.stringify(gltf);
  while (Buffer.byteLength(jsonStr, 'utf8') % 4 !== 0) {
    jsonStr += ' ';
  }
  const jsonBuf = Buffer.from(jsonStr, 'utf8');

  const totalLength = 12 + 8 + jsonBuf.length + 8 + binBuffer.length;
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0); // "glTF"
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(totalLength, 8);

  const jsonHeader = Buffer.alloc(8);
  jsonHeader.writeUInt32LE(jsonBuf.length, 0);
  jsonHeader.writeUInt32LE(0x4e4f534a, 4); // "JSON"

  const binHeader = Buffer.alloc(8);
  binHeader.writeUInt32LE(binBuffer.length, 0);
  binHeader.writeUInt32LE(0x004e4942, 4); // "BIN\0"

  return Buffer.concat([header, jsonHeader, jsonBuf, binHeader, binBuffer]);
}

// Assemble full sculpted F1 2026 Pro Model parts
const parts = [
  { name: 'Body_Chassis', geometry: createSculptedChassis() },
  { name: 'Body_Sidepod_R', geometry: createSculptedSidepod(1) },
  { name: 'Body_Sidepod_L', geometry: createSculptedSidepod(-1) },
  { name: 'Body_SharkFin', geometry: createSharkFin() },
  { name: 'Floor_Carbon', geometry: createVenturiFloor() },
  { name: 'Halo_Carbon', geometry: createHalo() },
  {
    name: 'Halo_Pillar',
    geometry: new THREE.CylinderGeometry(0.018, 0.026, 0.25, 12),
    position: [0, 0.65, 0.62],
    rotation: [0.42, 0, 0],
  },
  // Cockpit dark interior tub & headrest
  {
    name: 'Cockpit_Interior',
    geometry: new THREE.BoxGeometry(0.42, 0.22, 0.82),
    position: [0, 0.44, 0.14],
  },
  // Sidepod Radiator Intake Cores
  {
    name: 'Intake_L',
    geometry: new THREE.BoxGeometry(0.42, 0.16, 0.10),
    position: [-0.50, 0.41, 0.62],
  },
  {
    name: 'Intake_R',
    geometry: new THREE.BoxGeometry(0.42, 0.16, 0.10),
    position: [0.50, 0.41, 0.62],
  },
  // Overhead Airbox Scoop Aperture
  {
    name: 'Intake_Airbox',
    geometry: new THREE.CylinderGeometry(0.095, 0.11, 0.08, 16),
    position: [0, 0.87, -0.35],
    rotation: [Math.PI / 2 - 0.15, 0, 0],
  },
  // Wing Mirrors on Twin Aero Stalks
  {
    name: 'Mirror_L',
    geometry: new THREE.BoxGeometry(0.15, 0.065, 0.11),
    position: [-0.56, 0.62, 0.36],
  },
  {
    name: 'Mirror_R',
    geometry: new THREE.BoxGeometry(0.15, 0.065, 0.11),
    position: [0.56, 0.62, 0.36],
  },
  {
    name: 'MirrorStalk_L',
    geometry: new THREE.BoxGeometry(0.24, 0.014, 0.045),
    position: [-0.44, 0.56, 0.36],
    rotation: [0, 0, 0.42],
  },
  {
    name: 'MirrorStalk_R',
    geometry: new THREE.BoxGeometry(0.24, 0.014, 0.045),
    position: [0.44, 0.56, 0.36],
    rotation: [0, 0, -0.42],
  },
  // T-Cam Broadcast Pod
  {
    name: 'TCam_Stem',
    geometry: new THREE.BoxGeometry(0.036, 0.12, 0.075),
    position: [0, 1.01, -0.46],
  },
  {
    name: 'TCam_Bar',
    geometry: new THREE.BoxGeometry(0.38, 0.036, 0.055),
    position: [0, 1.07, -0.46],
  },
  // Driver Helmet + Metallic Visor
  {
    name: 'Helmet_Shell',
    geometry: new THREE.SphereGeometry(0.145, 28, 22),
    position: [0, 0.63, 0.04],
    scale: [0.95, 1.0, 1.12],
  },
  {
    name: 'Helmet_Visor',
    geometry: new THREE.SphereGeometry(0.148, 24, 16, -Math.PI * 0.36, Math.PI * 0.72, Math.PI * 0.32, Math.PI * 0.25),
    position: [0, 0.635, 0.055],
    scale: [0.95, 1.0, 1.12],
  },
  // Multi-Element Active Front Wing (2026)
  {
    name: 'FrontWing_Main',
    geometry: createAirfoilWing({ span: 1.82, chord: 0.34, thickness: 0.022, spoonDrop: 0.03, sweep: 0.22 }),
    position: [0, 0.12, 2.48],
  },
  {
    name: 'FrontWing_Flap1',
    geometry: createAirfoilWing({ span: 1.76, chord: 0.22, thickness: 0.016, spoonDrop: 0.02, sweep: 0.19 }),
    position: [0, 0.19, 2.34],
    rotation: [0.22, 0, 0],
  },
  {
    name: 'FrontWing_ActiveFlap',
    geometry: createAirfoilWing({ span: 1.72, chord: 0.18, thickness: 0.014, spoonDrop: 0.015, sweep: 0.17 }),
    position: [0, 0.25, 2.22],
    rotation: [0.34, 0, 0],
  },
  {
    name: 'FrontWing_Endplate_L',
    geometry: createSculptedEndplate(0.32, 0.46, 0.022),
    position: [-0.91, 0.23, 2.26],
    rotation: [0, 0.04, 0.08],
  },
  {
    name: 'FrontWing_Endplate_R',
    geometry: createSculptedEndplate(0.32, 0.46, 0.022),
    position: [0.91, 0.23, 2.26],
    rotation: [0, -0.04, -0.08],
  },
  // Active Rear Wing + Swan-Neck Pylons + Beam Wing + Actuator Pod
  {
    name: 'RearWing_Beam',
    geometry: createAirfoilWing({ span: 0.96, chord: 0.20, thickness: 0.016, spoonDrop: 0.01 }),
    position: [0, 0.39, -2.02],
    rotation: [0.20, 0, 0],
  },
  {
    name: 'RearWing_Main',
    geometry: createAirfoilWing({ span: 1.02, chord: 0.30, thickness: 0.022, spoonDrop: 0.045 }),
    position: [0, 0.76, -2.02],
    rotation: [0.12, 0, 0],
  },
  {
    name: 'RearWing_ActiveFlap',
    geometry: createAirfoilWing({ span: 1.00, chord: 0.22, thickness: 0.016, spoonDrop: 0.035 }),
    position: [0, 0.90, -2.12],
    rotation: [0.46, 0, 0],
  },
  {
    name: 'RearWing_Endplate_L',
    geometry: createSculptedEndplate(0.68, 0.50, 0.026),
    position: [-0.52, 0.68, -2.06],
  },
  {
    name: 'RearWing_Endplate_R',
    geometry: createSculptedEndplate(0.68, 0.50, 0.026),
    position: [0.52, 0.68, -2.06],
  },
  {
    name: 'RearWing_Pylon_L',
    geometry: new THREE.BoxGeometry(0.022, 0.46, 0.12),
    position: [-0.09, 0.54, -1.96],
    rotation: [0.22, 0, 0],
  },
  {
    name: 'RearWing_Pylon_R',
    geometry: new THREE.BoxGeometry(0.022, 0.46, 0.12),
    position: [0.09, 0.54, -1.96],
    rotation: [0.22, 0, 0],
  },
  {
    name: 'RearWing_DRS_Pod',
    geometry: new THREE.BoxGeometry(0.055, 0.12, 0.22),
    position: [0, 0.85, -2.04],
  },
  {
    name: 'RearLight_LED',
    geometry: new THREE.BoxGeometry(0.055, 0.14, 0.04),
    position: [0, 0.27, -2.18],
  },
  // Rear Diffuser Strakes
  ...[-0.32, -0.16, 0.16, 0.32].map((x, idx) => ({
    name: `Diffuser_Strake_${idx}`,
    geometry: new THREE.BoxGeometry(0.022, 0.14, 0.38),
    position: [x, 0.13, -2.02],
    rotation: [0.24, 0, 0],
  })),
  // Front Floor Venturi Tunnel Entry Fences (3 per side)
  ...[-0.64, -0.50, -0.36, 0.36, 0.50, 0.64].map((x, idx) => ({
    name: `Venturi_Fence_${idx}`,
    geometry: new THREE.BoxGeometry(0.016, 0.16, 0.42),
    position: [x, 0.17, 0.92],
    rotation: [0, x > 0 ? -0.14 : 0.14, 0],
  })),
  // Over-Wheel Carbon Wake Brows (Front)
  {
    name: 'WheelBrow_FL',
    geometry: createWheelBrow(),
    position: [-0.67, 0.36, 1.70],
  },
  {
    name: 'WheelBrow_FR',
    geometry: createWheelBrow(),
    position: [0.67, 0.36, 1.70],
  },
];

// Double-wishbone + pushrod carbon suspension arms (Front & Rear)
const suspConfigs = [
  { z: 1.70, name: 'Front' },
  { z: -1.70, name: 'Rear' },
];
for (const sc of suspConfigs) {
  for (const side of [-1, 1]) {
    const tag = `${sc.name}_${side < 0 ? 'L' : 'R'}`;
    parts.push(
      {
        name: `Susp_Upper_${tag}`,
        geometry: new THREE.BoxGeometry(0.64, 0.018, 0.065),
        position: [side * 0.48, 0.40, sc.z],
        rotation: [0, side * 0.08, side * 0.06],
      },
      {
        name: `Susp_Lower_${tag}`,
        geometry: new THREE.BoxGeometry(0.66, 0.018, 0.065),
        position: [side * 0.48, 0.25, sc.z],
        rotation: [0, -side * 0.08, -side * 0.04],
      },
      {
        name: `Susp_Pushrod_${tag}`,
        geometry: new THREE.BoxGeometry(0.58, 0.016, 0.032),
        position: [side * 0.48, 0.34, sc.z - 0.06],
        rotation: [0, 0, -side * 0.32],
      }
    );
  }
}

// 4 High-Res 18" Pirelli P-Zero Wheels, Sidewall Discs, Multi-Spoke Forged Rims & Brakes
const tyreFrontGeo = createPirelliTyre(0.355, 0.305);
const tyreRearGeo = createPirelliTyre(0.365, 0.385);
const swFrontGeo = createSidewallDisc(0.205, 0.335);
const swRearGeo = createSidewallDisc(0.205, 0.345);
const rimBarrelGeo = new THREE.CylinderGeometry(0.215, 0.215, 0.28, 32);
rimBarrelGeo.rotateZ(Math.PI / 2);
const brakeDiscGeo = new THREE.CylinderGeometry(0.165, 0.165, 0.036, 24);
brakeDiscGeo.rotateZ(Math.PI / 2);

const wheels = [
  { tag: 'FL', x: -0.84, y: 0.355, z: 1.70, isRear: false, side: -1 },
  { tag: 'FR', x: 0.84, y: 0.355, z: 1.70, isRear: false, side: 1 },
  { tag: 'RL', x: -0.86, y: 0.365, z: -1.70, isRear: true, side: -1 },
  { tag: 'RR', x: 0.86, y: 0.365, z: -1.70, isRear: true, side: 1 },
];

for (const w of wheels) {
  const halfW = w.isRear ? 0.193 : 0.153;
  parts.push(
    {
      name: `Wheel_Tyre_${w.tag}`,
      geometry: w.isRear ? tyreRearGeo : tyreFrontGeo,
      position: [w.x, w.y, w.z],
    },
    {
      name: `Wheel_Sidewall_${w.tag}`,
      geometry: w.isRear ? swRearGeo : swFrontGeo,
      position: [w.x + w.side * (halfW + 0.002), w.y, w.z],
    },
    {
      name: `Wheel_Rim_${w.tag}`,
      geometry: rimBarrelGeo,
      position: [w.x, w.y, w.z],
    },
    {
      name: `Wheel_Nut_${w.tag}`,
      geometry: (() => {
        const g = new THREE.CylinderGeometry(0.052, 0.062, 0.045, 16);
        g.rotateZ(Math.PI / 2);
        return g;
      })(),
      position: [w.x + w.side * (halfW - 0.01), w.y, w.z],
    },
    {
      name: `Wheel_BrakeDisc_${w.tag}`,
      geometry: brakeDiscGeo,
      position: [w.x - w.side * 0.11, w.y, w.z],
    },
    {
      name: `Wheel_Caliper_${w.tag}`,
      geometry: new THREE.BoxGeometry(0.075, 0.17, 0.11),
      position: [w.x - w.side * 0.11, w.y - 0.02, w.z + 0.07],
    }
  );
}

const glbBuffer = exportSceneToGLB(parts);
const outDir = path.resolve('/home/antigravity/carlosmega/f1-game/public/models');
fs.mkdirSync(outDir, { recursive: true });
const outPath = path.join(outDir, 'f1-2026-pro.glb');
fs.writeFileSync(outPath, glbBuffer);

let totalTris = 0;
for (const p of parts) {
  totalTris += p.geometry.index ? p.geometry.index.count / 3 : p.geometry.attributes.position.count / 3;
}
console.log(
  `Generated ${outPath}: ${(glbBuffer.length / 1024).toFixed(1)} KB, ${parts.length} named sub-meshes, ${Math.round(totalTris)} triangles.`
);
