import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';

/**
 * Generates a realistic, muscular, compound-curved F1 2026 .glb model
 * with true modern FIA proportions, solid closed wheel rims, sculpted seamless sidepods,
 * curved front wing pylons, multi-element wings, cockpit steering wheel, and clean UV maps.
 * Outputs: public/models/f1-2026-pro.glb
 */

function lerp(a, b, t) {
  return a + (b - a) * t;
}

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

function sampleStations(stations, z) {
  if (z >= stations[0].z) return stations[0];
  if (z <= stations[stations.length - 1].z) return stations[stations.length - 1];
  for (let i = 0; i < stations.length - 1; i++) {
    const a = stations[i];
    const b = stations[i + 1];
    if (z <= a.z && z >= b.z) {
      const rawT = (a.z - z) / (a.z - b.z);
      const t = rawT * rawT * (3 - 2 * rawT);
      const out = { z };
      for (const k of Object.keys(a)) {
        if (k !== 'z') out[k] = lerp(a[k], b[k], t);
      }
      return out;
    }
  }
  return stations[0];
}

/** 1. Low-slung sculpted F1 2026 Monocoque + Sleek Nosecone + Airbox + Engine Cover */
function createSculptedChassis(zSteps = 64, radialSegs = 36) {
  const stations = [
    { z: 2.72, halfW: 0.055, yBot: 0.145, yTop: 0.185, flatTop: 0.25, airbox: 0.0, cockpitDip: 0.0 },
    { z: 2.55, halfW: 0.125, yBot: 0.135, yTop: 0.235, flatTop: 0.42, airbox: 0.0, cockpitDip: 0.0 },
    { z: 2.18, halfW: 0.175, yBot: 0.125, yTop: 0.315, flatTop: 0.48, airbox: 0.0, cockpitDip: 0.0 },
    { z: 1.65, halfW: 0.245, yBot: 0.115, yTop: 0.435, flatTop: 0.55, airbox: 0.0, cockpitDip: 0.0 },
    { z: 1.12, halfW: 0.32, yBot: 0.105, yTop: 0.535, flatTop: 0.58, airbox: 0.0, cockpitDip: 0.0 },
    { z: 0.68, halfW: 0.365, yBot: 0.10, yTop: 0.585, flatTop: 0.55, airbox: 0.0, cockpitDip: 0.02 },
    { z: 0.38, halfW: 0.385, yBot: 0.10, yTop: 0.58, flatTop: 0.42, airbox: 0.0, cockpitDip: 0.22 },
    { z: -0.06, halfW: 0.395, yBot: 0.10, yTop: 0.59, flatTop: 0.36, airbox: 0.0, cockpitDip: 0.24 },
    { z: -0.36, halfW: 0.375, yBot: 0.10, yTop: 0.69, flatTop: 0.2, airbox: 0.25, cockpitDip: 0.0 },
    { z: -0.58, halfW: 0.345, yBot: 0.105, yTop: 0.75, flatTop: 0.16, airbox: 0.24, cockpitDip: 0.0 },
    { z: -1.02, halfW: 0.29, yBot: 0.115, yTop: 0.68, flatTop: 0.12, airbox: 0.14, cockpitDip: 0.0 },
    { z: -1.52, halfW: 0.215, yBot: 0.125, yTop: 0.53, flatTop: 0.1, airbox: 0.04, cockpitDip: 0.0 },
    { z: -1.88, halfW: 0.145, yBot: 0.15, yTop: 0.39, flatTop: 0.08, airbox: 0.0, cockpitDip: 0.0 },
    { z: -2.18, halfW: 0.085, yBot: 0.18, yTop: 0.31, flatTop: 0.1, airbox: 0.0, cockpitDip: 0.0 },
  ];

  const rings = [];

  for (let i = 0; i <= zSteps; i++) {
    const t = i / zSteps;
    const z = lerp(2.72, -2.18, t);
    const st = sampleStations(stations, z);
    const midY = (st.yBot + st.yTop) * 0.5;
    const halfH = (st.yTop - st.yBot) * 0.5;
    const ring = [];

    for (let s = 0; s < radialSegs; s++) {
      const ang = (s / radialSegs) * Math.PI * 2;
      const sinA = Math.sin(ang);
      const cosA = Math.cos(ang);

      const expX = cosA < 0 ? 0.72 : lerp(0.92, 0.7, st.flatTop);
      const expY = cosA < 0 ? 0.76 : 0.88;
      let x = Math.sign(sinA) * Math.pow(Math.abs(sinA), expX) * st.halfW;
      let y = midY + Math.sign(cosA) * Math.pow(Math.abs(cosA), expY) * halfH;

      if (st.airbox > 0 && cosA > 0.38) {
        const crown = Math.pow((cosA - 0.38) / 0.62, 1.45);
        y += st.airbox * crown;
        x *= 1 - 0.32 * crown;
      }

      if (st.cockpitDip > 0 && cosA > 0.48) {
        const dip = Math.pow((cosA - 0.48) / 0.52, 1.35);
        y -= st.cockpitDip * dip;
      }

      const u = (2.72 - z) / 4.9;
      const v = 0.5 + (x / 0.44) * 0.45;
      ring.push({ x, y, z, u, v });
    }
    rings.push(ring);
  }

  return buildLoftGeometry(rings, true, true, true);
}

/** 2. Fuller, seamless muscular F1 2026 Sidepods merging cleanly into chassis tub */
function createSculptedSidepod(side, zSteps = 44, radialSegs = 28) {
  const stations = [
    { z: 0.68, xIn: 0.16, xOut: 0.77, yBot: 0.25, yTop: 0.55, undercut: 0.12, gully: 0.0 },
    { z: 0.48, xIn: 0.16, xOut: 0.84, yBot: 0.17, yTop: 0.57, undercut: 0.14, gully: 0.02 },
    { z: 0.12, xIn: 0.15, xOut: 0.86, yBot: 0.12, yTop: 0.56, undercut: 0.13, gully: 0.04 },
    { z: -0.38, xIn: 0.14, xOut: 0.83, yBot: 0.11, yTop: 0.52, undercut: 0.12, gully: 0.05 },
    { z: -0.92, xIn: 0.12, xOut: 0.71, yBot: 0.115, yTop: 0.46, undercut: 0.09, gully: 0.03 },
    { z: -1.45, xIn: 0.10, xOut: 0.46, yBot: 0.13, yTop: 0.38, undercut: 0.05, gully: 0.01 },
    { z: -1.88, xIn: 0.06, xOut: 0.20, yBot: 0.16, yTop: 0.31, undercut: 0.01, gully: 0.0 },
  ];

  const rings = [];

  for (let i = 0; i <= zSteps; i++) {
    const t = i / zSteps;
    const z = lerp(0.68, -1.88, t);
    const st = sampleStations(stations, z);
    const midX = (st.xIn + st.xOut) * 0.5;
    const halfW = (st.xOut - st.xIn) * 0.5;
    const midY = (st.yBot + st.yTop) * 0.5;
    const halfH = (st.yTop - st.yBot) * 0.5;
    const ring = [];

    for (let s = 0; s < radialSegs; s++) {
      const ang = (s / radialSegs) * Math.PI * 2;
      const sinA = Math.sin(ang);
      const cosA = Math.cos(ang);

      let lx = midX + Math.sign(sinA) * Math.pow(Math.abs(sinA), 0.68) * halfW;
      let ly = midY + Math.sign(cosA) * Math.pow(Math.abs(cosA), 0.74) * halfH;

      if (sinA > 0 && cosA < 0.1) {
        const uFactor = Math.sin(Math.max(0, Math.min(1, (0.1 - cosA) / 1.1)) * Math.PI);
        lx -= st.undercut * uFactor * sinA;
      }

      if (cosA > 0.45 && Math.abs(sinA) < 0.65) {
        ly -= st.gully * (1 - Math.abs(sinA) / 0.65) * ((cosA - 0.45) / 0.55);
      }

      const u = (0.68 - z) / 2.56;
      const v = Math.max(0, Math.min(1, (ly - 0.11) / 0.47));
      ring.push({ x: lx * side, y: ly, z, u, v });
    }
    if (side === -1) ring.reverse();
    rings.push(ring);
  }

  return buildLoftGeometry(rings, true, true, true);
}

/** 3. Curved Cambered Wing Element */
function createAirfoilWing({ span, chord, thickness, spoonDrop = 0, sweep = 0, arch = 0, segX = 28, segZ = 14 }) {
  const rings = [];
  for (let ix = 0; ix <= segX; ix++) {
    const fx = (ix / segX) * 2 - 1;
    const x = fx * (span * 0.5);
    const localChord = chord * (1 - 0.16 * fx * fx);
    const localZShift = -Math.abs(fx) * sweep;
    const localYShift = (1 - fx * fx) * -spoonDrop + Math.cos(fx * Math.PI * 0.5) * arch;
    const ring = [];

    for (let iz = 0; iz < segZ; iz++) {
      const ang = (iz / segZ) * Math.PI * 2;
      const zNorm = Math.cos(ang) * 0.5;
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

/** 4. Low-slung Carbon Venturi Floor */
function createVenturiFloor() {
  const s = new THREE.Shape();
  s.moveTo(-0.34, 1.38);
  s.lineTo(0.34, 1.38);
  s.lineTo(0.66, 0.98);
  s.lineTo(0.89, 0.68);
  s.lineTo(0.92, -0.96);
  s.lineTo(0.72, -1.72);
  s.lineTo(0.46, -2.08);
  s.lineTo(-0.46, -2.08);
  s.lineTo(-0.72, -1.72);
  s.lineTo(-0.92, -0.96);
  s.lineTo(-0.89, 0.68);
  s.lineTo(-0.66, 0.98);
  s.closePath();

  const geo = new THREE.ExtrudeGeometry(s, {
    depth: 0.032,
    bevelEnabled: true,
    bevelSegments: 2,
    bevelSize: 0.012,
    bevelThickness: 0.008,
  });
  geo.rotateX(-Math.PI / 2);
  geo.rotateY(Math.PI);
  geo.translate(0, 0.068, 0);
  geo.computeVertexNormals();
  return geo;
}

/** 5. Sculpted Dorsal Shark Fin */
function createSharkFin() {
  const s = new THREE.Shape();
  s.moveTo(-0.48, 0.94);
  s.lineTo(-1.68, 0.86);
  s.quadraticCurveTo(-1.88, 0.64, -1.96, 0.38);
  s.lineTo(-0.48, 0.50);
  s.closePath();

  const geo = new THREE.ExtrudeGeometry(s, {
    depth: 0.024,
    bevelEnabled: true,
    bevelSegments: 1,
    bevelSize: 0.004,
    bevelThickness: 0.004,
  });
  geo.translate(0, 0, -0.012);
  geo.rotateY(-Math.PI / 2);

  const pos = geo.attributes.position;
  const uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    const z = pos.getZ(i);
    const y = pos.getY(i);
    uv[i * 2] = (-0.48 - z) / 1.48;
    uv[i * 2 + 1] = (y - 0.38) / 0.56;
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.computeVertexNormals();
  return geo;
}

/** 6. Curved FIA Halo */
function createHalo() {
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.27, 0.56, -0.22),
    new THREE.Vector3(-0.30, 0.71, 0.14),
    new THREE.Vector3(-0.18, 0.76, 0.46),
    new THREE.Vector3(0, 0.77, 0.60),
    new THREE.Vector3(0.18, 0.76, 0.46),
    new THREE.Vector3(0.30, 0.71, 0.14),
    new THREE.Vector3(0.27, 0.56, -0.22),
  ]);
  return new THREE.TubeGeometry(curve, 36, 0.031, 12, false);
}

/** 7. Rounded 18" Pirelli Tyre Profile (closed inner bead so no transparent gap!) */
function createPirelliTyre(radius, width) {
  const hw = width * 0.5;
  const rRim = radius * 0.54;
  const pts = [
    new THREE.Vector2(rRim, -hw * 0.94),
    new THREE.Vector2(radius * 0.76, -hw),
    new THREE.Vector2(radius * 0.93, -hw * 0.96),
    new THREE.Vector2(radius * 0.99, -hw * 0.84),
    new THREE.Vector2(radius, -hw * 0.68),
    new THREE.Vector2(radius, hw * 0.68),
    new THREE.Vector2(radius * 0.99, hw * 0.84),
    new THREE.Vector2(radius * 0.93, hw * 0.96),
    new THREE.Vector2(radius * 0.76, hw),
    new THREE.Vector2(rRim, hw * 0.94),
  ];
  const geo = new THREE.LatheGeometry(pts, 44);
  geo.rotateZ(Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

/** Polar UV Disc for radial "PIRELLI P ZERO" sidewall */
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

/** Sleek Curved Over-Wheel Wake Brow */
function createWheelBrow() {
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0.08, 0.35),
    new THREE.Vector3(0, 0.32, 0.24),
    new THREE.Vector3(0, 0.41, 0.0),
    new THREE.Vector3(0, 0.33, -0.22),
  ]);
  const geo = new THREE.TubeGeometry(curve, 16, 0.02, 6, false);
  geo.scale(3.1, 1, 1);
  geo.computeVertexNormals();
  return geo;
}

/** Curved Aerodynamic Wing Mirror Housing */
function createAeroMirror() {
  const geo = new THREE.SphereGeometry(0.068, 16, 12);
  geo.scale(1.45, 0.62, 1.05);
  geo.computeVertexNormals();
  return geo;
}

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
    accessors.push({ bufferView: posBV, componentType: 5126, count: posArr.length / 3, type: 'VEC3', min, max });
    const normAcc = accessors.length;
    accessors.push({ bufferView: normBV, componentType: 5126, count: normArr.length / 3, type: 'VEC3' });
    const uvAcc = accessors.length;
    accessors.push({ bufferView: uvBV, componentType: 5126, count: uvArr.length / 2, type: 'VEC2' });

    const primitive = {
      attributes: { POSITION: posAcc, NORMAL: normAcc, TEXCOORD_0: uvAcc },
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
    asset: { version: '2.0', generator: 'APEX26-F1-2026-Sculptor-v2' },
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
  header.writeUInt32LE(0x46546c67, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(totalLength, 8);

  const jsonHeader = Buffer.alloc(8);
  jsonHeader.writeUInt32LE(jsonBuf.length, 0);
  jsonHeader.writeUInt32LE(0x4e4f534a, 4);

  const binHeader = Buffer.alloc(8);
  binHeader.writeUInt32LE(binBuffer.length, 0);
  binHeader.writeUInt32LE(0x004e4942, 4);

  return Buffer.concat([header, jsonHeader, jsonBuf, binHeader, binBuffer]);
}

const mirrorGeo = createAeroMirror();

const parts = [
  { name: 'Body_Chassis', geometry: createSculptedChassis() },
  { name: 'Body_Sidepod_R', geometry: createSculptedSidepod(1) },
  { name: 'Body_Sidepod_L', geometry: createSculptedSidepod(-1) },
  { name: 'Body_SharkFin', geometry: createSharkFin() },
  { name: 'Floor_Carbon', geometry: createVenturiFloor() },
  { name: 'Halo_Carbon', geometry: createHalo() },
  {
    name: 'Halo_Pillar',
    geometry: new THREE.CylinderGeometry(0.017, 0.025, 0.25, 12),
    position: [0, 0.64, 0.62],
    rotation: [0.42, 0, 0],
  },
  // Cockpit dark tub & steering wheel
  {
    name: 'Cockpit_Interior',
    geometry: new THREE.BoxGeometry(0.42, 0.22, 0.82),
    position: [0, 0.42, 0.14],
  },
  {
    name: 'Steering_Wheel',
    geometry: new THREE.BoxGeometry(0.24, 0.12, 0.04),
    position: [0, 0.56, 0.42],
    rotation: [-0.32, 0, 0],
  },
  // Sidepod Radiator Intakes (contoured dark apertures)
  {
    name: 'Intake_L',
    geometry: new THREE.BoxGeometry(0.44, 0.17, 0.10),
    position: [-0.48, 0.41, 0.64],
  },
  {
    name: 'Intake_R',
    geometry: new THREE.BoxGeometry(0.44, 0.17, 0.10),
    position: [0.48, 0.41, 0.64],
  },
  {
    name: 'Intake_Airbox',
    geometry: new THREE.CylinderGeometry(0.092, 0.108, 0.08, 16),
    position: [0, 0.87, -0.36],
    rotation: [Math.PI / 2 - 0.15, 0, 0],
  },
  // Sculpted Aerodynamic Mirrors & Thin Carbon Stalks
  { name: 'Mirror_L', geometry: mirrorGeo, position: [-0.57, 0.61, 0.36] },
  { name: 'Mirror_R', geometry: mirrorGeo, position: [0.57, 0.61, 0.36] },
  {
    name: 'MirrorStalk_L',
    geometry: new THREE.BoxGeometry(0.24, 0.01, 0.032),
    position: [-0.45, 0.56, 0.36],
    rotation: [0, 0, 0.38],
  },
  {
    name: 'MirrorStalk_R',
    geometry: new THREE.BoxGeometry(0.24, 0.01, 0.032),
    position: [0.45, 0.56, 0.36],
    rotation: [0, 0, -0.38],
  },
  // T-Cam Broadcast Pod
  { name: 'TCam_Stem', geometry: new THREE.BoxGeometry(0.032, 0.12, 0.07), position: [0, 1.01, -0.46] },
  { name: 'TCam_Bar', geometry: new THREE.BoxGeometry(0.38, 0.034, 0.052), position: [0, 1.07, -0.46] },
  // Driver Helmet + Glossy Visor
  {
    name: 'Helmet_Shell',
    geometry: new THREE.SphereGeometry(0.145, 28, 22),
    position: [0, 0.62, 0.04],
    scale: [0.95, 1.0, 1.12],
  },
  {
    name: 'Helmet_Visor',
    geometry: new THREE.SphereGeometry(0.148, 24, 16, -Math.PI * 0.36, Math.PI * 0.72, Math.PI * 0.32, Math.PI * 0.25),
    position: [0, 0.625, 0.055],
    scale: [0.95, 1.0, 1.12],
  },
  // Multi-Element Active Front Wing + Curved Nose Pylons
  {
    name: 'FrontWing_Main',
    geometry: createAirfoilWing({ span: 1.84, chord: 0.34, thickness: 0.02, spoonDrop: 0.025, sweep: 0.24 }),
    position: [0, 0.105, 2.52],
  },
  {
    name: 'FrontWing_Flap1',
    geometry: createAirfoilWing({ span: 1.78, chord: 0.22, thickness: 0.015, spoonDrop: 0.018, sweep: 0.21 }),
    position: [0, 0.175, 2.38],
    rotation: [0.22, 0, 0],
  },
  {
    name: 'FrontWing_ActiveFlap',
    geometry: createAirfoilWing({ span: 1.72, chord: 0.18, thickness: 0.013, spoonDrop: 0.014, sweep: 0.19 }),
    position: [0, 0.235, 2.26],
    rotation: [0.34, 0, 0],
  },
  {
    name: 'FrontWing_Endplate_L',
    geometry: createSculptedEndplate(0.30, 0.46, 0.02),
    position: [-0.92, 0.21, 2.28],
    rotation: [0, 0.04, 0.08],
  },
  {
    name: 'FrontWing_Endplate_R',
    geometry: createSculptedEndplate(0.30, 0.46, 0.02),
    position: [0.92, 0.21, 2.28],
    rotation: [0, -0.04, -0.08],
  },
  // Active Rear Wing + Swan-Neck Pylons + Beam Wing + Actuator Pod
  {
    name: 'RearWing_Beam',
    geometry: createAirfoilWing({ span: 0.96, chord: 0.20, thickness: 0.015, spoonDrop: 0.01 }),
    position: [0, 0.38, -2.04],
    rotation: [0.20, 0, 0],
  },
  {
    name: 'RearWing_Main',
    geometry: createAirfoilWing({ span: 1.02, chord: 0.30, thickness: 0.02, spoonDrop: 0.045 }),
    position: [0, 0.75, -2.04],
    rotation: [0.12, 0, 0],
  },
  {
    name: 'RearWing_ActiveFlap',
    geometry: createAirfoilWing({ span: 1.00, chord: 0.22, thickness: 0.015, spoonDrop: 0.035 }),
    position: [0, 0.89, -2.14],
    rotation: [0.46, 0, 0],
  },
  {
    name: 'RearWing_Endplate_L',
    geometry: createSculptedEndplate(0.68, 0.50, 0.024),
    position: [-0.52, 0.67, -2.08],
  },
  {
    name: 'RearWing_Endplate_R',
    geometry: createSculptedEndplate(0.68, 0.50, 0.024),
    position: [0.52, 0.67, -2.08],
  },
  {
    name: 'RearWing_Pylon_L',
    geometry: new THREE.BoxGeometry(0.02, 0.46, 0.11),
    position: [-0.09, 0.53, -1.98],
    rotation: [0.22, 0, 0],
  },
  {
    name: 'RearWing_Pylon_R',
    geometry: new THREE.BoxGeometry(0.02, 0.46, 0.11),
    position: [0.09, 0.53, -1.98],
    rotation: [0.22, 0, 0],
  },
  { name: 'RearWing_DRS_Pod', geometry: new THREE.BoxGeometry(0.05, 0.11, 0.22), position: [0, 0.84, -2.06] },
  { name: 'RearLight_LED', geometry: new THREE.BoxGeometry(0.055, 0.14, 0.04), position: [0, 0.26, -2.20] },
  // Rear Diffuser Strakes
  ...[-0.32, -0.16, 0.16, 0.32].map((x, idx) => ({
    name: `Diffuser_Strake_${idx}`,
    geometry: new THREE.BoxGeometry(0.02, 0.13, 0.38),
    position: [x, 0.12, -2.04],
    rotation: [0.24, 0, 0],
  })),
  // Sleek Swept Venturi Floor Edge Fences
  ...[-0.66, -0.46, 0.46, 0.66].map((x, idx) => ({
    name: `Venturi_Fence_${idx}`,
    geometry: new THREE.BoxGeometry(0.012, 0.12, 0.38),
    position: [x, 0.14, 0.88],
    rotation: [0, x > 0 ? -0.18 : 0.18, 0],
  })),
  // Over-Wheel Carbon Wake Brows (Front)
  { name: 'WheelBrow_FL', geometry: createWheelBrow(), position: [-0.67, 0.355, 1.72] },
  { name: 'WheelBrow_FR', geometry: createWheelBrow(), position: [0.67, 0.355, 1.72] },
];

// Double-wishbone + pushrod carbon suspension arms (Front & Rear)
for (const sc of [
  { z: 1.72, name: 'Front' },
  { z: -1.72, name: 'Rear' },
]) {
  for (const side of [-1, 1]) {
    const tag = `${sc.name}_${side < 0 ? 'L' : 'R'}`;
    parts.push(
      {
        name: `Susp_Upper_${tag}`,
        geometry: new THREE.BoxGeometry(0.64, 0.016, 0.058),
        position: [side * 0.48, 0.39, sc.z],
        rotation: [0, side * 0.08, side * 0.06],
      },
      {
        name: `Susp_Lower_${tag}`,
        geometry: new THREE.BoxGeometry(0.66, 0.016, 0.058),
        position: [side * 0.48, 0.24, sc.z],
        rotation: [0, -side * 0.08, -side * 0.04],
      },
      {
        name: `Susp_Pushrod_${tag}`,
        geometry: new THREE.BoxGeometry(0.58, 0.014, 0.028),
        position: [side * 0.48, 0.33, sc.z - 0.06],
        rotation: [0, 0, -side * 0.32],
      }
    );
  }
}

// 4 Closed Solid 18" Pirelli P-Zero Wheels (full-width rim barrel + inner/outer sidewall discs!)
const tyreFrontGeo = createPirelliTyre(0.355, 0.31);
const tyreRearGeo = createPirelliTyre(0.365, 0.39);
const swFrontGeo = createSidewallDisc(0.195, 0.335);
const swRearGeo = createSidewallDisc(0.195, 0.345);
const rimFrontGeo = new THREE.CylinderGeometry(0.212, 0.212, 0.295, 32);
rimFrontGeo.rotateZ(Math.PI / 2);
const rimRearGeo = new THREE.CylinderGeometry(0.215, 0.215, 0.375, 32);
rimRearGeo.rotateZ(Math.PI / 2);
const brakeDiscGeo = new THREE.CylinderGeometry(0.175, 0.175, 0.04, 24);
brakeDiscGeo.rotateZ(Math.PI / 2);

const wheels = [
  { tag: 'FL', x: -0.84, y: 0.355, z: 1.72, isRear: false, side: -1 },
  { tag: 'FR', x: 0.84, y: 0.355, z: 1.72, isRear: false, side: 1 },
  { tag: 'RL', x: -0.86, y: 0.365, z: -1.72, isRear: true, side: -1 },
  { tag: 'RR', x: 0.86, y: 0.365, z: -1.72, isRear: true, side: 1 },
];

for (const w of wheels) {
  const halfW = w.isRear ? 0.196 : 0.156;
  parts.push(
    {
      name: `Wheel_Tyre_${w.tag}`,
      geometry: w.isRear ? tyreRearGeo : tyreFrontGeo,
      position: [w.x, w.y, w.z],
    },
    {
      name: `Wheel_Sidewall_${w.tag}`,
      geometry: w.isRear ? swRearGeo : swFrontGeo,
      position: [w.x + w.side * (halfW + 0.001), w.y, w.z],
    },
    {
      name: `Wheel_Rim_${w.tag}`,
      geometry: w.isRear ? rimRearGeo : rimFrontGeo,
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
      position: [w.x - w.side * 0.12, w.y, w.z],
    },
    {
      name: `Wheel_Caliper_${w.tag}`,
      geometry: new THREE.BoxGeometry(0.075, 0.16, 0.11),
      position: [w.x - w.side * 0.12, w.y - 0.02, w.z + 0.06],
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

// Also generate a lightweight 60fps Track LOD model (~1.6K tris/car -> ~32K tris total for all 20 instanced cars!)
const trackTyre = (() => {
  const hw = 0.19;
  const r = 0.36;
  const pts = [
    new THREE.Vector2(r * 0.56, -hw),
    new THREE.Vector2(r * 0.94, -hw),
    new THREE.Vector2(r, -hw * 0.72),
    new THREE.Vector2(r, hw * 0.72),
    new THREE.Vector2(r * 0.94, hw),
    new THREE.Vector2(r * 0.56, hw),
  ];
  const g = new THREE.LatheGeometry(pts, 14);
  g.rotateZ(Math.PI / 2);
  g.computeVertexNormals();
  return g;
})();

const trackSidewall = (() => {
  const g = new THREE.RingGeometry(0.22, 0.32, 16, 1);
  g.rotateY(Math.PI / 2);
  return g;
})();

const trackHalo = (() => {
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.27, 0.56, -0.22),
    new THREE.Vector3(-0.29, 0.71, 0.16),
    new THREE.Vector3(0, 0.77, 0.60),
    new THREE.Vector3(0.29, 0.71, 0.16),
    new THREE.Vector3(0.27, 0.56, -0.22),
  ]);
  return new THREE.TubeGeometry(curve, 12, 0.032, 6, false);
})();

const trackParts = [
  { name: 'Body_Chassis', geometry: createSculptedChassis(16, 12) },
  { name: 'Body_Sidepod_R', geometry: createSculptedSidepod(1, 12, 10) },
  { name: 'Body_Sidepod_L', geometry: createSculptedSidepod(-1, 12, 10) },
  { name: 'Body_SharkFin', geometry: createSharkFin() },
  { name: 'Floor_Carbon', geometry: createVenturiFloor() },
  { name: 'Halo_Carbon', geometry: trackHalo },
  {
    name: 'FrontWing_Main',
    geometry: createAirfoilWing({ span: 1.84, chord: 0.34, thickness: 0.02, spoonDrop: 0.02, sweep: 0.24, segX: 10, segZ: 6 }),
  },
  {
    name: 'FrontWing_ActiveFlap',
    geometry: createAirfoilWing({ span: 1.72, chord: 0.18, thickness: 0.014, spoonDrop: 0.014, sweep: 0.19, segX: 10, segZ: 6 }),
  },
  {
    name: 'RearWing_Main',
    geometry: createAirfoilWing({ span: 1.02, chord: 0.30, thickness: 0.02, spoonDrop: 0.04, segX: 10, segZ: 6 }),
  },
  {
    name: 'RearWing_ActiveFlap',
    geometry: createAirfoilWing({ span: 1.00, chord: 0.22, thickness: 0.015, spoonDrop: 0.03, segX: 10, segZ: 6 }),
  },
  { name: 'RearWing_Endplate_L', geometry: createSculptedEndplate(0.68, 0.50, 0.024) },
  { name: 'RearWing_Endplate_R', geometry: createSculptedEndplate(0.68, 0.50, 0.024) },
  { name: 'Helmet_Shell', geometry: new THREE.SphereGeometry(0.145, 10, 8) },
  { name: 'Wheel_Tyre_RL', geometry: trackTyre },
  { name: 'Wheel_Sidewall_RL', geometry: trackSidewall },
];

const trackBuf = exportSceneToGLB(trackParts);
const trackOut = path.join(outDir, 'f1-2026-track.glb');
fs.writeFileSync(trackOut, trackBuf);
let trackTris = 0;
for (const p of trackParts) {
  trackTris += p.geometry.index ? p.geometry.index.count / 3 : p.geometry.attributes.position.count / 3;
}
console.log(
  `Generated ${trackOut}: ${(trackBuf.length / 1024).toFixed(1)} KB, ${trackParts.length} sub-meshes, ${Math.round(trackTris)} triangles.`
);

