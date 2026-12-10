// npm run optimize -- <id>   assets/raw/<id>.glb → assets/models/<id>.glb  (copied from game-kitchen)
// Cuts the mesh to `budget_tris` (prompt file, default 10000: tested on an iPhone with 116 villas) and the
// textures to `texture_size` (default 1024), then meshopt-compresses the result.
// No Blender step: the game scales each model to its lot when it loads it (src/models.js).
import { NodeIO, type Document } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTMeshoptCompression } from '@gltf-transform/extensions';
import { dedup, prune, simplify, textureCompress, weld } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { loadPrompt } from './prompt';

export function triangles(doc: Document): number {
  let n = 0;
  for (const mesh of doc.getRoot().listMeshes())
    for (const prim of mesh.listPrimitives()) {
      const idx = prim.getIndices();
      n += (idx ? idx.getCount() : (prim.getAttribute('POSITION')?.getCount() ?? 0)) / 3;
    }
  return n;
}

export async function optimize(doc: Document, budgetTris: number, textureSize: number) {
  await MeshoptSimplifier.ready;
  const before = triangles(doc);
  await doc.transform(dedup(), weld());
  // simplify() stops at `error` even if the ratio is not reached, so loop with a growing error.
  for (const error of [0.001, 0.005, 0.02, 0.05]) {
    const now = triangles(doc);
    if (now <= budgetTris) break;
    await doc.transform(
      simplify({
        simplifier: MeshoptSimplifier,
        ratio: budgetTris / now,
        error,
        lockBorder: false,
      }),
    );
  }
  // shortcut: WebP, not KTX2 (no toktx on this machine); switch to KTX2 if GPU memory becomes a problem.
  await doc.transform(
    textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [textureSize, textureSize] }),
    prune(),
  );
  return { before, after: triangles(doc) };
}

async function main() {
  const id = process.argv[2];
  if (!id) throw new Error('usage: npm run optimize -- <id>');
  const src = `assets/raw/${id}.glb`;
  if (!existsSync(src)) throw new Error(`${src} not found (run npm run tripo -- ${id} first)`);
  const p = loadPrompt(id) as { budget_tris?: number; texture_size?: number };
  await MeshoptEncoder.ready;
  const io = new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
  const doc = await io.read(src);
  const r = await optimize(doc, p.budget_tris ?? 10000, p.texture_size ?? 1024);
  doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({
    method: EXTMeshoptCompression.EncoderMethod.QUANTIZE,
  });
  const out = `assets/models/${id}.glb`;
  mkdirSync('assets/models', { recursive: true });
  await io.write(out, doc);
  // The game loads models by id through the manifest (src/models.js).
  const manifest = existsSync('assets/manifest.json')
    ? (JSON.parse(readFileSync('assets/manifest.json', 'utf8')) as Record<string, unknown>)
    : {};
  manifest[id] = { file: `models/${id}.glb`, tris: r.after };
  const sorted = Object.fromEntries(
    Object.entries(manifest).sort(([a], [b]) => a.localeCompare(b)),
  );
  writeFileSync('assets/manifest.json', JSON.stringify(sorted, null, 2) + '\n');
  const mb = (f: string) => (statSync(f).size / 1e6).toFixed(2);
  console.log(`${id}: ${r.before} → ${r.after} tris, ${mb(src)} MB → ${mb(out)} MB (${out})`);
}

if (process.argv[1]?.endsWith('optimize.ts'))
  main().catch((e: Error) => {
    console.error(e.message);
    process.exit(1);
  });
