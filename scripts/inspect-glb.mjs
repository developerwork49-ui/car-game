import { NodeIO } from '@gltf-transform/core';
const io = new NodeIO();
for (const f of process.argv.slice(2)) {
  const doc = await io.read(f); const root = doc.getRoot();
  console.log('==', f.split('/').pop());
  const walk = (n, d) => { const m = n.getMesh(); let tris = 0; if (m) for (const p of m.listPrimitives()) { const i = p.getIndices(); tris += (i ? i.getCount() : p.getAttribute('POSITION').getCount()) / 3; }
    console.log('  '.repeat(d) + n.getName(), m ? `mesh tris=${tris} prims=${m.listPrimitives().length} mats=${m.listPrimitives().map(p=>p.getMaterial()?.getName()).join(',')}` : '', 't=' + n.getTranslation().map(v=>v.toFixed(2)).join(','), 's=' + n.getScale().map(v=>v.toFixed(2)).join(','));
    for (const c of n.listChildren()) walk(c, d + 1); };
  for (const s of root.listScenes()) for (const n of s.listChildren()) walk(n, 1);
  console.log('  materials:', root.listMaterials().map(m => `${m.getName()}#${m.getBaseColorFactor().slice(0,3).map(v=>v.toFixed(2))}${m.getBaseColorTexture()?'+tex':''} r${m.getRoughnessFactor()} m${m.getMetallicFactor()}`).join(' | '));
  console.log('  textures:', root.listTextures().map(t => `${t.getName()} ${t.getMimeType()} ${t.getSize()}`).join(' | '));
  console.log('  attrs:', root.listMeshes()[0]?.listPrimitives()[0]?.listSemantics().join(','));
}
