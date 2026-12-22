// Rebuilds the bodywork of the RB22's two rival models from the hero one: rounder panels
// (fewer, longer triangles made the reflections look crumpled) and the sponsors and race
// number that were missing. Not part of the app build; tools as in build-team-car.mjs.
// Usage (from the folder with the tools):
//   node refine-rb22-lods.mjs <hero.glb> <lod.glb> <out.glb> <paint triangles, 0 = all> <texture px>
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { copyToDocument, dedup, meshopt, prune, textureCompress } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';

await Promise.all([MeshoptSimplifier.ready, MeshoptEncoder.ready, MeshoptDecoder.ready]);
const [heroPath, lodPath, out, paintStr, texStr] = process.argv.slice(2);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
  'meshopt.encoder': MeshoptEncoder,
  'meshopt.decoder': MeshoptDecoder,
});
const hero = await io.read(heroPath);
const lod = await io.read(lodPath);
const PAINT = /redbull_paint/;
const EXTRA = /redbull_(decals|number)/;
const nodesWith = (doc, re) =>
  doc.getRoot().listNodes().filter((n) => n.getMesh()?.listPrimitives().some((p) => re.test(p.getMaterial()?.getName() ?? '')));
const floats = (acc) => {
  const size = acc.getElementSize();
  const a = new Float32Array(acc.getCount() * size);
  const el = [];
  for (let i = 0; i < acc.getCount(); i++) a.set(acc.getElement(i, el), i * size);
  return a;
};

/** Collapses edges while weighing how much the shading would change, not only the outline. */
function simplify(doc, prim, triangles) {
  const position = floats(prim.getAttribute('POSITION'));
  const normal = floats(prim.getAttribute('NORMAL'));
  let extent = 0;
  for (const v of position) extent = Math.max(extent, Math.abs(v));
  for (let i = 0; i < position.length; i++) position[i] /= extent;
  const index = new Uint32Array(prim.getIndices().getArray());
  const [kept] = MeshoptSimplifier.simplifyWithAttributes(index, position, 3, normal, 3, [0.6, 0.6, 0.6], null, triangles * 3, 0.02);
  prim.setIndices(doc.createAccessor().setType('SCALAR').setArray(kept).setBuffer(doc.getRoot().listBuffers()[0]));
}

/** Starts every separate print at the first tile, so sheets can be stacked per driver. */
function settleTiles(doc, prim) {
  const uv = floats(prim.getAttribute('TEXCOORD_0'));
  const index = prim.getIndices().getArray();
  const parent = Array.from({ length: uv.length / 2 }, (_, i) => i);
  const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (let i = 0; i < index.length; i += 3) {
    parent[find(index[i])] = find(index[i + 1]);
    parent[find(index[i + 2])] = find(index[i + 1]);
  }
  const sum = new Map();
  parent.forEach((_, i) => {
    const s = sum.get(find(i)) ?? [0, 0];
    sum.set(find(i), [s[0] + uv[i * 2 + 1], s[1] + 1]);
  });
  parent.forEach((_, i) => {
    const [total, n] = sum.get(find(i));
    uv[i * 2 + 1] -= Math.floor(total / n);
  });
  prim.setAttribute('TEXCOORD_0', doc.createAccessor().setType('VEC2').setArray(uv).setBuffer(doc.getRoot().listBuffers()[0]));
}

const scene = lod.getRoot().listScenes()[0];
const lodPaint = nodesWith(lod, PAINT);
const paintMaterial = lodPaint[0].getMesh().listPrimitives()[0].getMaterial();
for (const node of [...lodPaint, ...nodesWith(lod, EXTRA)]) node.dispose();
for (const node of [...nodesWith(hero, PAINT), ...nodesWith(hero, EXTRA)]) {
  const mesh = copyToDocument(lod, hero, [node.getMesh()]).get(node.getMesh());
  for (const acc of lod.getRoot().listAccessors()) acc.setBuffer(lod.getRoot().listBuffers()[0]);
  const copy = lod.createNode(node.getName()).setMesh(mesh).setMatrix(node.getWorldMatrix());
  scene.addChild(copy);
  for (const prim of mesh.listPrimitives()) {
    const name = prim.getMaterial().getName();
    if (PAINT.test(name)) {
      prim.setMaterial(paintMaterial);
      if (+paintStr) simplify(lod, prim, +paintStr);
    } else if (/number/.test(name)) settleTiles(lod, prim);
    console.log(name, prim.getIndices().getCount() / 3);
  }
}
const [first, ...rest] = lod.getRoot().listBuffers();
for (const acc of lod.getRoot().listAccessors()) acc.setBuffer(first);
rest.forEach((b) => b.dispose());
await lod.transform(
  dedup(),
  prune(),
  textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [+texStr, +texStr], quality: 82, pattern: /.*/ }),
  meshopt({ encoder: MeshoptEncoder, level: 'medium', quantizeTexcoord: 14, quantizePosition: 15 })
);
await io.write(out, lod);
