// npm run concept -- <prompt id>   e.g.  npm run concept -- style/kitchen_overview
// Makes ONE image from pipeline/prompts/<id>.yaml and saves it to assets/concept/<id>.<ext>
// with a sidecar <id>.json (prompt, refs, model, seed). No automatic retries: every call costs money.
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, extname } from 'node:path';
import { loadPrompt, sniffExt } from './prompt';

function env(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is missing in .env`);
  return v;
}

const MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
};

function toDataUri(path: string): string {
  const mime = MIME[extname(path).toLowerCase()];
  if (!mime) throw new Error(`ref ${path}: use png, jpg or webp`);
  return `data:${mime};base64,${readFileSync(path).toString('base64')}`;
}

async function main() {
  const id = process.argv[2];
  if (!id) throw new Error('usage: npm run concept -- <prompt id>');
  if (existsSync('.env')) process.loadEnvFile('.env');
  const p = loadPrompt(id);
  // A ref may have been saved as jpg/webp although the prompt says .png.
  const refs = p.refs.map((r) => {
    const stem = r.slice(0, r.length - extname(r).length);
    const hit = [r, ...['png', 'jpg', 'webp'].map((e) => `${stem}.${e}`)].find(existsSync);
    if (!hit) throw new Error(`ref not found: ${r} (generate it first)`);
    return hit;
  });

  const model = env('SEEDREAM_MODEL');
  const body = {
    model,
    prompt: p.prompt,
    ...(refs.length ? { image: refs.map(toDataUri) } : {}),
    ...(p.seed !== undefined ? { seed: p.seed } : {}),
    size: p.size,
    output_format: 'png',
    response_format: 'b64_json',
    watermark: false,
  };
  console.log(`seedream: ${id} (${refs.length} refs, model ${model})`);
  const res = await fetch(`${env('SEEDREAM_BASE_URL').replace(/\/$/, '')}/images/generations`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${env('SEEDREAM_API_KEY')}`,
    },
    body: JSON.stringify(body),
  });
  const json = (await res.json().catch(() => null)) as {
    data?: { b64_json?: string; url?: string }[];
    error?: { message?: string };
  } | null;
  const img = json?.data?.[0];
  if (!res.ok || !(img?.b64_json || img?.url))
    throw new Error(`seedream failed (${res.status}): ${json?.error?.message ?? 'no image'}`);

  // b64_json is asked for; a url is accepted too in case the model ignores it.
  const buf = img.b64_json
    ? Buffer.from(img.b64_json, 'base64')
    : Buffer.from(await (await fetch(img.url!)).arrayBuffer());
  const out = `assets/concept/${id}.${sniffExt(buf)}`;
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, buf);
  const meta = {
    id,
    prompt: p.prompt,
    refs,
    model,
    seed: p.seed ?? null,
    size: p.size,
    createdAt: new Date().toISOString(),
  };
  writeFileSync(`assets/concept/${id}.json`, JSON.stringify(meta, null, 2) + '\n');

  if (!existsSync('pipeline/costs.csv'))
    writeFileSync('pipeline/costs.csv', 'date,provider,asset,task,units\n');
  appendFileSync('pipeline/costs.csv', `${meta.createdAt},seedream,${id},image,1\n`);
  console.log(`saved ${out}`);
}

main().catch((e: Error) => {
  console.error(e.message);
  process.exit(1);
});
