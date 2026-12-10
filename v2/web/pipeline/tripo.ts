// npm run tripo -- <id> [<id> ...]        image assets/concept/<id>.png → 3D → assets/raw/<id>.glb
// npm run tripo -- <id> --task <task_id>  only poll + download an existing task (no new credits)
// Copied from game-kitchen (without the character rigging).
// Tripo API v3 (developers.tripo3d.ai). Every created task costs credits: no automatic retries,
// at most MAX_TASKS new tasks per run, every task id is logged in pipeline/costs.csv right away.
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { loadPrompt } from './prompt';

const BASE = 'https://openapi.tripo3d.ai/v3';
/** Per-run cap: a batch of more than 10 assets needs Oli's OK first. */
const MAX_TASKS = 10;
const POLL_MS = 5000;
const TIMEOUT_MS = 15 * 60 * 1000;
const DEFAULT_TASK = {
  model: 'v3.1-20260211',
  texture: true,
  pbr: true,
  texture_quality: 'detailed', // sharper windows and edges; ~60 credits instead of ~30 (tested on house_1_villa)
  geometry_quality: 'detailed',
  // Without it Tripo returns ~1.4M tris; the docs advise not going below 20k. optimize.ts cuts further.
  face_limit: 20000,
};

type Api<T> = { code: number; data?: T; message?: string };

async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const key = process.env.TRIPO_API_KEY;
  if (!key) throw new Error('TRIPO_API_KEY is missing in .env');
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${key}`, ...init.headers },
  });
  const json = (await res.json().catch(() => null)) as Api<T> | null;
  if (!res.ok || !json || json.code !== 0 || !json.data)
    throw new Error(`tripo ${path} failed (${res.status}, code ${json?.code}): ${json?.message ?? ''}`);
  return json.data;
}

function log(id: string, task: string, units: string) {
  if (!existsSync('pipeline/costs.csv'))
    writeFileSync('pipeline/costs.csv', 'date,provider,asset,task,units\n');
  appendFileSync('pipeline/costs.csv', `${new Date().toISOString()},tripo,${id},${task},${units}\n`);
}

async function create(id: string): Promise<string> {
  const p = loadPrompt(id);
  const img = `assets/concept/${id}.png`;
  if (!existsSync(img)) throw new Error(`${img} not found (make the reference image first)`);
  const form = new FormData();
  form.append('file', new Blob([readFileSync(img)], { type: 'image/png' }), `${id}.png`);
  const { file_token } = await api<{ file_token: string }>('/files', { method: 'POST', body: form });
  const body = { ...DEFAULT_TASK, ...(p.tripo as Record<string, unknown> | undefined), input: file_token };
  const { task_id } = await api<{ task_id: string }>('/generation/image-to-model', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  log(id, task_id, 'created'); // before polling, so a crash never loses a paid task
  console.log(`${id}: task ${task_id} (${body.model})`);
  return task_id;
}

type Task = {
  status: string;
  progress?: number;
  error_code?: number;
  error_message?: string;
  credits_consumed?: number;
  output?: { model_url?: string };
};

async function finish(id: string, taskId: string) {
  const end = Date.now() + TIMEOUT_MS;
  let t: Task;
  for (;;) {
    t = await api<Task>(`/tasks/${taskId}`);
    if (!['queued', 'running'].includes(t.status)) break;
    if (Date.now() > end)
      throw new Error(`${id}: still ${t.status} after 15 min. Resume: npm run tripo -- ${id} --task ${taskId}`);
    process.stdout.write(`\r${id}: ${t.status} ${t.progress ?? 0}%   `);
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
  console.log();
  if (t.status !== 'success' || !t.output?.model_url)
    throw new Error(`${id}: task ${taskId} ${t.status} (${t.error_code ?? ''} ${t.error_message ?? ''})`);
  const buf = Buffer.from(await (await fetch(t.output.model_url)).arrayBuffer());
  if (buf.subarray(0, 4).toString() !== 'glTF') throw new Error(`${id}: download is not a GLB`);
  mkdirSync('assets/raw', { recursive: true });
  writeFileSync(`assets/raw/${id}.glb`, buf);
  log(id, taskId, String(t.credits_consumed ?? '?'));
  console.log(`${id}: saved assets/raw/${id}.glb (${(buf.length / 1e6).toFixed(1)} MB, ${t.credits_consumed} credits)`);
}

async function main() {
  if (existsSync('.env')) process.loadEnvFile('.env');
  const args = process.argv.slice(2);
  const ti = args.indexOf('--task');
  if (ti >= 0) {
    const [id] = args;
    const task = args[ti + 1];
    if (!id || ti === 0 || !task) throw new Error('usage: npm run tripo -- <id> --task <task_id>');
    return finish(id, task);
  }
  if (!args.length) throw new Error('usage: npm run tripo -- <id> [<id> ...]');
  if (args.length > MAX_TASKS) throw new Error(`${args.length} assets: the cap is ${MAX_TASKS} per run`);
  const bal = await api<{ balance: number }>('/account/balance');
  console.log(`balance: ${bal.balance} credits`);
  const need = args.length * 60; // about 60 credits per detailed textured task
  if (bal.balance < need) throw new Error(`not enough credits: ${need} needed`);
  let failed = 0;
  // One at a time: a failure stops nothing else, and nothing is retried.
  for (const id of args) {
    try {
      await finish(id, await create(id));
    } catch (e) {
      failed++;
      console.error((e as Error).message);
    }
  }
  if (failed) process.exit(1);
}

main().catch((e: Error) => {
  console.error(e.message);
  process.exit(1);
});
