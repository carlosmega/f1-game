// Builds the two on-track versions of a team car from a Sketchfab glTF download.
// Not part of the app build; its tools are installed separately, e.g. in a scratch folder:
//   npm i @gltf-transform/core@4 @gltf-transform/functions@4 @gltf-transform/extensions@4 meshoptimizer sharp
// Usage (from that folder):
//   node build-team-car.mjs <scene.gltf> public/models/f1-2026-<team>.glb 62000 1024
//   node build-team-car.mjs <scene.gltf> public/models/f1-2026-<team>-far.glb 25000 512 far
// Then register the team in src/shared/models/teamCarModels.ts and credit the author in CREDITS.md.
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, prune, weld, simplifyPrimitive, textureCompress, meshopt, cloneDocument } from '@gltf-transform/functions';
import { MeshoptSimplifier, MeshoptEncoder, MeshoptDecoder } from 'meshoptimizer';
import sharp from 'sharp';
await Promise.all([MeshoptSimplifier.ready, MeshoptEncoder.ready, MeshoptDecoder.ready]);
const [inp, out, targetStr, texStr, farMode] = process.argv.slice(2);
const target = +targetStr, texSize = +texStr;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
  'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });
const doc = await io.read(inp);
const root = doc.getRoot();
// Cockpit internals hidden behind the helmet: steering wheel, belts, screens, interior.
const DROP = /(^|_)(sw|sw_carbon|sw_decals|lcd|cinture|interior|colordriver|driver_color)(\.|$|_)|_sw(\.|$)|generics_lcd|plastic_interior|gp21_cinture|sw_carbon|sw_decals|_lcd/i;
const tris = () => { let t = 0; for (const m of root.listMeshes()) for (const p of m.listPrimitives()) t += (p.getIndices()?.getCount() ?? p.getAttribute('POSITION').getCount()) / 3; return t; };
for (const m of root.listMeshes()) for (const p of m.listPrimitives()) {
  const n = p.getMaterial()?.getName() ?? '';
  const t = (p.getIndices()?.getCount() ?? 0) / 3;
  if (DROP.test(n) || (farMode && t < 60 && !/rear_light|number/i.test(n))) { p.dispose(); }
}
await doc.transform(dedup(), prune(), weld());
const before = tris();
const PROTECT = /decal|number|glass|light|led|mirror|kers/i;
async function simp(d, e) {
  for (const m of d.getRoot().listMeshes()) for (const p of m.listPrimitives()) {
    if (PROTECT.test(p.getMaterial()?.getName() ?? '')) continue;
    const round = /tyre|tread|sidewall|wheel|hub|disc/i.test(p.getMaterial()?.getName() ?? '');
    simplifyPrimitive(p, { simplifier: MeshoptSimplifier, ratio: 0, error: round ? e * 0.35 : e, lockBorder: false });
  }
}
// Binary-search the geometric error (ratio 0 = simplify as far as the error allows).
let lo = 0.0002, hi = farMode ? 0.012 : 0.004, best = null;
for (let i = 0; i < 10 && before > target; i++) {
  const e = Math.sqrt(lo * hi);
  const d = cloneDocument(doc);
  await simp(d, e);
  let t = 0; for (const m of d.getRoot().listMeshes()) for (const p of m.listPrimitives()) t += p.getIndices().getCount() / 3;
  if (t > target) lo = e; else { hi = e; best = { e, t }; }
}
if (!best) best = { e: hi, t: 0 };
if (best) { await simp(doc, best.e); console.log('error', best.e.toFixed(5)); }
await doc.transform(
  prune(),
  textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [texSize, texSize], quality: 82 }),
  meshopt({ encoder: MeshoptEncoder, level: 'medium' })
);
await io.write(out, doc);
console.log(out, 'tris', Math.round(before), '->', Math.round(tris()));
