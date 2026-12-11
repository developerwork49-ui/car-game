// Download every third-party asset listed in scripts/assets/manifest.mjs
// into assets/raw/. Each file's URL, size and SHA-256 are pinned in
// assets/lock.json (committed); re-runs skip files that already match and
// fail loudly if a source ever serves different bytes.
//
//   node scripts/fetch-assets.mjs            fetch missing files
//   node scripts/fetch-assets.mjs --verify   re-hash everything on disk
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { VEHICLES, BUILDINGS, PROPS, HDRIS, SURFACES } from './assets/manifest.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const RAW = join(ROOT, 'assets/raw');
const LOCK = join(ROOT, 'assets/lock.json');
const UA = 'SolaceBay-asset-fetch/1.0 (+https://github.com/developerwork49-ui/car-game)';
const verify = process.argv.includes('--verify');

const lock = existsSync(LOCK) ? JSON.parse(readFileSync(LOCK, 'utf8')) : {};
const sha = (buf) => createHash('sha256').update(buf).digest('hex');

async function get(url, tries = 3) {
  for (let i = 1; ; i++) {
    try {
      const r = await fetch(url, { headers: { 'User-Agent': UA } });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return Buffer.from(await r.arrayBuffer());
    } catch (e) {
      if (i >= tries) throw new Error(`${url}: ${e.message}`);
      await new Promise((res) => setTimeout(res, 1500 * i));
    }
  }
}

async function polyHavenFiles(id) {
  const buf = await get(`https://api.polyhaven.com/files/${id}`);
  return JSON.parse(buf.toString());
}

// Build the job list: [{ file, url }]
const jobs = [];
for (const a of [...VEHICLES, ...BUILDINGS, ...PROPS]) jobs.push({ file: `models/${a.id}.glb`, url: a.url });
const needPH = [...HDRIS, ...SURFACES].filter((a) => {
  const files = a.maps ? a.maps.map((m) => `tex/${a.id}_${m}.jpg`) : [`hdri/${a.id}.hdr`];
  return files.some((f) => !lock[f]);
});
const phCache = {};
for (const a of needPH) phCache[a.polyhaven] = await polyHavenFiles(a.polyhaven);
for (const a of HDRIS) {
  const file = `hdri/${a.id}.hdr`;
  const url = lock[file]?.url || phCache[a.polyhaven].hdri[a.res].hdr.url;
  jobs.push({ file, url });
}
for (const a of SURFACES) {
  for (const m of a.maps) {
    const file = `tex/${a.id}_${m}.jpg`;
    const url = lock[file]?.url || phCache[a.polyhaven][m]['2k'].jpg.url;
    jobs.push({ file, url });
  }
}

let fetched = 0;
let skipped = 0;
let bytes = 0;
const failures = [];
async function run(job) {
  const path = join(RAW, job.file);
  const pinned = lock[job.file];
  if (existsSync(path) && pinned && (!verify || sha(readFileSync(path)) === pinned.sha256)) {
    skipped++;
    bytes += pinned.bytes;
    return;
  }
  try {
    const buf = await get(job.url);
    const h = sha(buf);
    if (pinned && pinned.sha256 !== h) throw new Error(`SHA-256 mismatch for ${job.file} (source changed)`);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, buf);
    lock[job.file] = { url: job.url, bytes: buf.length, sha256: h };
    fetched++;
    bytes += buf.length;
    process.stdout.write(`  ${job.file} ${(buf.length / 1e6).toFixed(1)} MB\n`);
  } catch (e) {
    failures.push(`${job.file}: ${e.message}`);
  }
}

// Small concurrency: polite to the CDNs and light on a 4 GB machine.
const queue = [...jobs];
await Promise.all([0, 1, 2].map(async () => { while (queue.length) await run(queue.shift()); }));

const sorted = Object.fromEntries(Object.keys(lock).sort().map((k) => [k, lock[k]]));
writeFileSync(LOCK, JSON.stringify(sorted, null, 1) + '\n');
console.log(`[assets] fetched ${fetched}, up to date ${skipped}, total ${(bytes / 1e6).toFixed(1)} MB`);
if (failures.length) {
  console.error(`[assets] ${failures.length} failed:\n  ` + failures.join('\n  '));
  process.exit(1);
}
