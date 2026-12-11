// Mirror of the processed art assets (assets/build) as a GitHub Release file.
//
// Some CC0 sources (Poly Pizza's CDN) refuse datacenter IPs such as GitHub
// Actions runners, so CI restores the exact processed assets from a release
// instead of re-downloading and re-encoding them. The archive's SHA-256 is
// pinned in assets/mirror.json, so a tampered or stale file is rejected.
//
//   node scripts/assets-mirror.mjs pack     -> build/solacebay-assets-<tag>.tar.gz + assets/mirror.json
//   node scripts/assets-mirror.mjs restore  -> downloads, verifies, extracts into assets/build
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createReadStream, existsSync, mkdirSync, readFileSync, statSync, writeFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const MIRROR = join(ROOT, 'assets/mirror.json');
const REPO = 'developerwork49-ui/car-game';

const sha256File = (p) => new Promise((res, rej) => {
  const h = createHash('sha256');
  createReadStream(p).on('data', (d) => h.update(d)).on('end', () => res(h.digest('hex'))).on('error', rej);
});

const cmd = process.argv[2];
if (cmd === 'pack') {
  const tag = process.argv[3] || 'assets-v2';
  const name = `solacebay-${tag}.tar.gz`;
  const out = join(ROOT, 'build', name);
  mkdirSync(dirname(out), { recursive: true });
  // Deterministic-ish archive of the catalog and exactly the files it
  // references (stale outputs of older asset builds are left out).
  const cat = JSON.parse(readFileSync(join(ROOT, 'assets/build/catalog.json'), 'utf8'));
  const files = new Set(['build/catalog.json']);
  const walk = (o) => {
    if (!o || typeof o !== 'object') return;
    if (typeof o.path === 'string') files.add(`build/${o.path}`);
    for (const v of Object.values(o)) walk(v);
  };
  walk(cat);
  const list = join(ROOT, 'build', `${tag}.files`);
  writeFileSync(list, [...files].sort().join('\n') + '\n');
  execFileSync('tar', ['--sort=name', '--owner=0', '--group=0', '--numeric-owner', '--mtime=2026-12-11', '-czf', out, '-C', join(ROOT, 'assets'), '-T', list]);
  const sha = await sha256File(out);
  const catalog = JSON.parse(readFileSync(join(ROOT, 'assets/build/catalog.json'), 'utf8'));
  const info = { tag, file: name, url: `https://github.com/${REPO}/releases/download/${tag}/${name}`, bytes: statSync(out).size, sha256: sha, catalogGenerated: catalog.generated };
  writeFileSync(MIRROR, JSON.stringify(info, null, 1) + '\n');
  console.log(`packed ${out} (${(info.bytes / 1e6).toFixed(1)} MB) sha256 ${sha}`);
} else if (cmd === 'restore') {
  const info = JSON.parse(readFileSync(MIRROR, 'utf8'));
  const tmp = join(ROOT, 'build', info.file);
  mkdirSync(dirname(tmp), { recursive: true });
  if (!existsSync(tmp) || (await sha256File(tmp)) !== info.sha256) {
    console.log(`downloading ${info.url}`);
    const r = await fetch(info.url, { redirect: 'follow' });
    if (!r.ok) throw new Error(`mirror download failed: HTTP ${r.status}`);
    writeFileSync(tmp, Buffer.from(await r.arrayBuffer()));
  }
  const sha = await sha256File(tmp);
  if (sha !== info.sha256) throw new Error(`mirror SHA-256 mismatch: got ${sha}, expected ${info.sha256}`);
  rmSync(join(ROOT, 'assets/build'), { recursive: true, force: true });
  execFileSync('tar', ['-xzf', tmp, '-C', join(ROOT, 'assets')]);
  console.log(`restored assets/build from ${info.file} (${(info.bytes / 1e6).toFixed(1)} MB, sha256 verified)`);
} else {
  console.error('usage: assets-mirror.mjs pack [tag] | restore');
  process.exit(2);
}
