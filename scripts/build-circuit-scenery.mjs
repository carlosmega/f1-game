// Builds a circuit scenery GLB (e.g. public/models/circuit-marina-bay.glb) in game-world coordinates.
//
// Usage: node scripts/build-circuit-scenery.mjs <scene.gltf> <fit.json> <samples.json> <base> <out.glb> [targetTris]
//   scene.gltf   the downloaded Sketchfab model (unzipped)
//   fit.json     similarity that maps game-world x/z onto the model (scripts/data/marina-bay-fit.json),
//                found by fitting the circuit's GPS centreline to the model's track-surface vertices (ICP)
//   samples.json the circuit's buildHighResTrackSamples() output ({x,y,z,rx,rz,wl,wr}) dumped from a test
//   base         model height of the lowest track point (also in fit.json)
// Needs: @gltf-transform/core|extensions|functions, meshoptimizer, sharp.
//
// Steps: bake node transforms; move the model into game-world metres; cut every triangle standing on
// the track corridor (their road, kerbs, barriers — ours are drawn instead); merge; simplify to the
// triangle budget; WebP textures at 512 px; meshopt compression.
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import {
  dedup, prune, weld, flatten, cloneDocument, clearNodeTransform, simplifyPrimitive, textureCompress, meshopt, join,
} from '@gltf-transform/functions';
import { MeshoptSimplifier, MeshoptEncoder } from 'meshoptimizer';
import sharp from 'sharp';
import fs from 'fs';

const [src, xfPath, samplesPath, baseStr, out, targetStr] = process.argv.slice(2);
const target = Number(targetStr ?? 220000);
const xf = JSON.parse(fs.readFileSync(xfPath, 'utf8'));
const S = JSON.parse(fs.readFileSync(samplesPath, 'utf8'));
const base = Number(baseStr);
await MeshoptSimplifier.ready;
await MeshoptEncoder.ready;

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
let doc = await io.read(src);
let root = doc.getRoot();

// --- 1. Bake every node transform into its mesh, then the model -> world similarity. ---
await doc.transform(flatten());
for (const n of root.listNodes()) if (n.getMesh()) clearNodeTransform(n);
const [[r00, r01], [r10, r11]] = xf.R; // world(x,z) -> model(x,z): m = s R w + t
const s = xf.s, [tx, tz] = xf.t;
const SINK = 0.07; // model sits a hair under our asphalt so our track always wins
const TRACK_Y0 = 0.74; // world height of the lowest track point
function toWorld(x, y, z) {
  const dx = (x - tx) / s, dz = (z - tz) / s; // R^T (m - t) / s
  return [r00 * dx + r10 * dz, (y - base) / s + TRACK_Y0 - SINK, r01 * dx + r11 * dz];
}
// Meshes may be shared between nodes after flatten: transform each accessor once.
const done = new Set();
for (const mesh of root.listMeshes()) for (const p of mesh.listPrimitives()) {
  const pos = p.getAttribute('POSITION');
  if (done.has(pos)) continue; done.add(pos);
  const a = [0, 0, 0];
  for (let i = 0; i < pos.getCount(); i++) { pos.getElement(i, a); pos.setElement(i, toWorld(a[0], a[1], a[2])); }
  // Mirror-free rotation keeps winding; normals rotate too.
  const nor = p.getAttribute('NORMAL');
  if (nor && !done.has(nor)) {
    done.add(nor);
    for (let i = 0; i < nor.getCount(); i++) {
      nor.getElement(i, a);
      const nx = r00 * a[0] + r10 * a[2], nz = r01 * a[0] + r11 * a[2];
      const l = Math.hypot(nx, a[1], nz) || 1;
      nor.setElement(i, [nx / l, a[1] / l, nz / l]);
    }
  }
}

// --- 2. Cut everything that stands on our track corridor (their roads, kerbs, barriers, poles). ---
const CELL = 6;
const grid = new Map();
const dense = [];
for (let i = 0; i < S.length; i++) {
  const a = S[i], b = S[(i + 1) % S.length];
  const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 0.8));
  for (let k = 0; k < n; k++) {
    const u = k / n;
    dense.push({ x: a.x + (b.x - a.x) * u, z: a.z + (b.z - a.z) * u, y: a.y + (b.y - a.y) * u, r: Math.max(a.wl, a.wr) + 1.1 });
  }
}
for (const d of dense) {
  const key = `${Math.floor(d.x / CELL)},${Math.floor(d.z / CELL)}`;
  (grid.get(key) ?? grid.set(key, []).get(key)).push(d);
}
/** Track sample whose corridor contains (x,z), or null. */
function corridor(x, z) {
  const cx = Math.floor(x / CELL), cz = Math.floor(z / CELL);
  let best = null, bd = Infinity;
  for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) {
    const arr = grid.get(`${cx + i},${cz + j}`); if (!arr) continue;
    for (const d of arr) { const dd = Math.hypot(d.x - x, d.z - z); if (dd < d.r && dd < bd) { bd = dd; best = d; } }
  }
  return best;
}
let cut = 0, kept = 0;
for (const mesh of root.listMeshes()) for (const p of mesh.listPrimitives()) {
  const pos = p.getAttribute('POSITION'); const idx = p.getIndices();
  if (!idx) continue;
  const keep = [];
  const A = [0, 0, 0], B = [0, 0, 0], C = [0, 0, 0];
  for (let t = 0; t < idx.getCount(); t += 3) {
    const ia = idx.getScalar(t), ib = idx.getScalar(t + 1), ic = idx.getScalar(t + 2);
    pos.getElement(ia, A); pos.getElement(ib, B); pos.getElement(ic, C);
    const probes = [A, B, C, [(A[0] + B[0] + C[0]) / 3, (A[1] + B[1] + C[1]) / 3, (A[2] + B[2] + C[2]) / 3]];
    let hit = false;
    for (const q of probes) {
      const d = corridor(q[0], q[2]);
      // Inside the corridor and between just under the road and 6 m above it (overhead bridges stay).
      if (d && q[1] > d.y - 0.35 && q[1] < d.y + 6) { hit = true; break; }
    }
    if (hit) cut++; else { keep.push(ia, ib, ic); kept++; }
  }
  const arr = new (idx.getArray().constructor)(keep);
  idx.setArray(arr);
}
console.log('triangles cut', cut, 'kept', kept);
for (const mesh of root.listMeshes()) for (const p of mesh.listPrimitives()) if ((p.getIndices()?.getCount() ?? 0) === 0) p.dispose();
for (const mesh of root.listMeshes()) if (mesh.listPrimitives().length === 0) mesh.dispose();

// --- 3. Merge, weld, simplify to the triangle budget, compress. ---
await doc.transform(prune(), dedup(), weld(), join({ keepNamed: false }), weld());
const countOf = (d) => { let n = 0; for (const m of d.getRoot().listMeshes()) for (const p of m.listPrimitives()) n += (p.getIndices()?.getCount() ?? 0) / 3; return n; };
const simplified = (d, e) => { const c = cloneDocument(d); for (const m of c.getRoot().listMeshes()) for (const p of m.listPrimitives()) simplifyPrimitive(p, { simplifier: MeshoptSimplifier, ratio: 0, error: e, lockBorder: false }); return c; };
console.log('before simplify', countOf(doc));
let lo = 0.0002, hi = 0.05, bestDoc = null;
for (let it = 0; it < 9; it++) {
  const e = Math.sqrt(lo * hi);
  const c = simplified(doc, e); const n = countOf(c);
  console.log('error', e.toFixed(5), 'tris', n);
  if (n > target) lo = e; else { hi = e; bestDoc = c; }
}
doc = bestDoc ?? simplified(doc, hi);
root = doc.getRoot();
console.log('final tris', countOf(doc));
for (const m of root.listMeshes()) for (const p of m.listPrimitives()) {
  if ((p.getIndices()?.getCount() ?? 0) < 3 || p.getAttribute('POSITION').getCount() < 3) p.dispose();
  else for (const sem of ['TEXCOORD_1', 'TEXCOORD_2', 'TEXCOORD_3']) if (p.getAttribute(sem)) p.setAttribute(sem, null);
}
for (const n of root.listNodes()) { const m = n.getMesh(); if (m && m.listPrimitives().length === 0) { n.setMesh(null); m.dispose(); } }
await doc.transform(
  prune(),
  textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [512, 512], quality: 78 }),
  meshopt({ encoder: MeshoptEncoder, level: 'medium' }),
);
await io.write(out, doc);
console.log('wrote', out, (fs.statSync(out).size / 1e6).toFixed(2), 'MB');
