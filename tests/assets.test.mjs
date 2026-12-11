import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync, openSync, readSync, closeSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ALL, VEHICLES, BUILDINGS, PROPS, HDRIS, SURFACES } from '../scripts/assets/manifest.mjs';
import { CARS } from '../src/vehicle/specs.js';
import { PLAYER_ASSET, TRAFFIC_ASSET } from '../src/vehicle/vehicleLibrary.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const BUILD = join(ROOT, 'assets/build');
const catalogPath = join(BUILD, 'catalog.json');
const haveBuild = existsSync(catalogPath);

const head = (path, n) => {
  const fd = openSync(path, 'r');
  const b = Buffer.alloc(n);
  readSync(fd, b, 0, n, 0);
  closeSync(fd);
  return b;
};

test('manifest: every asset is CC0 with a source page and unique id', () => {
  const ids = new Set();
  for (const a of ALL) {
    assert.ok(a.id && !ids.has(`${a.source}:${a.id}`), `unique id ${a.id}`);
    ids.add(`${a.source}:${a.id}`);
    assert.equal(a.licence, 'CC0 1.0', `${a.id} licence`);
    assert.match(a.page, /^https:\/\//, `${a.id} page`);
  }
  assert.ok(BUILDINGS.length >= 15, 'at least 15 building variants');
  assert.ok(HDRIS.some((h) => h.weather === 'overcast') && HDRIS.some((h) => h.t >= 21) && HDRIS.some((h) => h.t > 17 && h.t < 19.5), 'golden-hour, night and overcast skies');
  for (const kind of ['tower', 'midrise', 'house']) assert.ok(BUILDINGS.some((b) => b.kind === kind), `has ${kind} buildings`);
});

test('manifest: all six player cars have a distinct vehicle model', () => {
  const used = VEHICLES.filter((v) => v.car).map((v) => v.car);
  for (const c of CARS) assert.ok(used.includes(c.id), `${c.id} has a model`);
  assert.equal(new Set(used).size, used.length, 'no model shared between player cars');
});

test('runtime car→model mapping agrees with the manifest', () => {
  for (const v of VEHICLES.filter((x) => x.car)) assert.equal(PLAYER_ASSET[v.car], v.id, `${v.car} uses ${v.id}`);
  const ids = new Set(VEHICLES.map((v) => v.id));
  for (const id of [...Object.values(PLAYER_ASSET), ...Object.values(TRAFFIC_ASSET)]) assert.ok(ids.has(id), `${id} is in the manifest`);
});

test('ASSET_REPORT.md lists the same player-car models as the code', () => {
  const doc = readFileSync(join(ROOT, 'docs/ASSET_REPORT.md'), 'utf8');
  for (const [car, id] of Object.entries(PLAYER_ASSET)) {
    const row = doc.split('\n').find((l) => l.startsWith(`| ${id} |`));
    assert.ok(row, `report row for ${id}`);
    assert.match(row, new RegExp(`player car \\*\\*${car}\\*\\*`), `report: ${id} is used by ${car}`);
  }
  const tagged = [...doc.matchAll(/player car \*\*(\w+)\*\*/g)].map((m) => m[1]);
  assert.equal(tagged.length, Object.keys(PLAYER_ASSET).length, 'no stale player-car tags in the report');
});

test('built catalog car tags match the runtime mapping', { skip: !haveBuild && 'assets/build not built (run npm run assets)' }, () => {
  const cat = JSON.parse(readFileSync(catalogPath, 'utf8'));
  const tags = Object.fromEntries(Object.values(cat.models).filter((m) => m.car).map((m) => [m.car, m.id]));
  assert.deepEqual(tags, PLAYER_ASSET, 'rebuild assets (node scripts/build-assets.mjs) after changing manifest car tags');
});

test('lock file pins a SHA-256 for every downloaded file', () => {
  const lock = JSON.parse(readFileSync(join(ROOT, 'assets/lock.json'), 'utf8'));
  const want = [
    ...[...VEHICLES, ...BUILDINGS, ...PROPS].map((a) => `models/${a.id}.glb`),
    ...HDRIS.map((h) => `hdri/${h.id}.hdr`),
    ...SURFACES.flatMap((s) => s.maps.map((m) => `tex/${s.id}_${m}.jpg`)),
  ];
  for (const f of want) {
    assert.ok(lock[f], `lock entry for ${f}`);
    assert.match(lock[f].sha256, /^[0-9a-f]{64}$/);
    assert.match(lock[f].url, /^https:\/\/(static\.poly\.pizza|dl\.polyhaven\.org)\//, `${f} from an approved CDN`);
  }
});

test('built catalog matches the manifest and files on disk', { skip: !haveBuild && 'assets/build not built (run npm run assets)' }, () => {
  const cat = JSON.parse(readFileSync(catalogPath, 'utf8'));
  for (const a of [...VEHICLES, ...BUILDINGS, ...PROPS]) {
    const m = cat.models[a.id];
    assert.ok(m, `catalog has model ${a.id}`);
    let prev = Infinity;
    for (const f of m.files) {
      const p = join(BUILD, f.path);
      assert.ok(existsSync(p), `${f.path} exists`);
      assert.equal(statSync(p).size, f.bytes, `${f.path} size`);
      assert.equal(head(p, 4).toString('latin1'), 'glTF', `${f.path} is GLB`);
      assert.ok(f.tris <= prev, `${a.id} LOD triangle counts never increase`);
      prev = f.tris;
    }
  }
  for (const h of HDRIS) {
    const s = cat.skies[h.id];
    assert.ok(s, `catalog has sky ${h.id}`);
    assert.equal(head(join(BUILD, s.sky.path), 12).subarray(1, 7).toString('latin1'), 'KTX 20', `${h.id} sky is KTX2`);
    assert.equal(statSync(join(BUILD, s.env.path)).size, s.env.width * s.env.height * 8, `${h.id} env is RGBA half-float`);
    assert.ok(s.sun.elevation > -90 && s.sun.elevation <= 90 && s.sun.u >= 0 && s.sun.u <= 1);
    assert.ok(s.scale > 0);
  }
  for (const sf of SURFACES) {
    const e = cat.surfaces[sf.id];
    assert.ok(e, `catalog has surface ${sf.id}`);
    for (const map of ['color', 'normal', 'arm']) for (const res of ['1k', '2k']) {
      const p = join(BUILD, e.maps[map][res].path);
      assert.equal(head(p, 12).subarray(1, 7).toString('latin1'), 'KTX 20', `${p} is KTX2`);
    }
  }
});
