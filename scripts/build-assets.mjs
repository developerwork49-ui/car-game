// Turn assets/raw/ (see fetch-assets.mjs) into runtime assets in assets/build/:
//
//   models/*.glb        glTF-Transform: dedup, weld, prune, meshopt-compressed
//   models/*_lod1/2.glb meshoptimizer-simplified levels for buildings & trees
//   tex/<set>_<map>_<1k|2k>.ktx2   KTX2 (ETC1S colour/ARM, UASTC normals)
//   sky/<id>.ktx2       upper-hemisphere LDR sky panorama (4096x1024)
//   sky/<id>.env.bin    256x128 RGB half-float radiance for PMREM lighting
//   catalog.json        everything the runtime needs to know (sizes, tris,
//                       bounding boxes, sun angles, texture tile sizes …)
//
// Work is cached: outputs newer than their inputs are skipped. Run with
// --force to rebuild everything. Peak RAM ≈ 150 MB (one 4k HDR at a time).
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';
import { NodeIO } from '@gltf-transform/core';
import { EXTMeshoptCompression, KHRMeshQuantization } from '@gltf-transform/extensions';
import { dedup, prune, weld, simplify, meshopt } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import { VEHICLES, BUILDINGS, PROPS, HDRIS, SURFACES } from './assets/manifest.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const RAW = join(ROOT, 'assets/raw');
const OUT = join(ROOT, 'assets/build');
const force = process.argv.includes('--force');
const only = (process.argv.find((a) => a.startsWith('--only=')) || '').slice(7);

const fresh = (out, ...inputs) => !force && existsSync(out) && inputs.every((i) => statSync(out).mtimeMs >= statSync(i).mtimeMs);
const ensureDir = (p) => mkdirSync(dirname(p), { recursive: true });
const size = (p) => statSync(p).size;
const log = (...a) => console.log('[build-assets]', ...a);

await MeshoptEncoder.ready;
await MeshoptSimplifier.ready;
const io = new NodeIO().registerExtensions([EXTMeshoptCompression, KHRMeshQuantization]).registerDependencies({ 'meshopt.encoder': MeshoptEncoder });

const prevCatalog = existsSync(join(OUT, 'catalog.json')) ? JSON.parse(readFileSync(join(OUT, 'catalog.json'), 'utf8')) : {};
const catalog = { version: 1, generated: new Date().toISOString(), models: {}, surfaces: {}, skies: {} };

// ---------------------------------------------------------------- models
function countTris(doc) {
  let t = 0;
  for (const m of doc.getRoot().listMeshes()) for (const p of m.listPrimitives()) {
    const i = p.getIndices();
    t += (i ? i.getCount() : p.getAttribute('POSITION').getCount()) / 3;
  }
  return Math.round(t);
}

function bounds(doc) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  const scene = doc.getRoot().getDefaultScene() || doc.getRoot().listScenes()[0];
  scene.traverse((node) => {
    const mesh = node.getMesh();
    if (!mesh) return;
    const wm = node.getWorldMatrix();
    for (const p of mesh.listPrimitives()) {
      const pos = p.getAttribute('POSITION');
      const v = [0, 0, 0];
      for (let i = 0; i < pos.getCount(); i++) {
        pos.getElement(i, v);
        const x = wm[0] * v[0] + wm[4] * v[1] + wm[8] * v[2] + wm[12];
        const y = wm[1] * v[0] + wm[5] * v[1] + wm[9] * v[2] + wm[13];
        const z = wm[2] * v[0] + wm[6] * v[1] + wm[10] * v[2] + wm[14];
        if (x < min[0]) min[0] = x; if (y < min[1]) min[1] = y; if (z < min[2]) min[2] = z;
        if (x > max[0]) max[0] = x; if (y > max[1]) max[1] = y; if (z > max[2]) max[2] = z;
      }
    }
  });
  return { min: min.map((v) => +v.toFixed(3)), max: max.map((v) => +v.toFixed(3)) };
}

/** Which side a building's doors are on ('+x','-x','+z','-z'), default '-z'. */
function frontSide(doc) {
  const acc = { door: [0, 0, 0], all: [0, 0, 0] };
  doc.getRoot().getDefaultScene().traverse((node) => {
    const mesh = node.getMesh();
    if (!mesh) return;
    const m = node.getWorldMatrix();
    for (const p of mesh.listPrimitives()) {
      const name = (p.getMaterial()?.getName() || '').toLowerCase();
      const pos = p.getAttribute('POSITION');
      const v = [0, 0, 0];
      for (let i = 0; i < pos.getCount(); i++) {
        pos.getElement(i, v);
        const x = m[0] * v[0] + m[4] * v[1] + m[8] * v[2] + m[12];
        const z = m[2] * v[0] + m[6] * v[1] + m[10] * v[2] + m[14];
        for (const k of ['all', ...(/door|brown/.test(name) ? ['door'] : [])]) { acc[k][0] += x; acc[k][1] += z; acc[k][2]++; }
      }
    }
  });
  if (!acc.door[2]) return '-z';
  const dx = acc.door[0] / acc.door[2] - acc.all[0] / acc.all[2];
  const dz = acc.door[1] / acc.door[2] - acc.all[1] / acc.all[2];
  return Math.abs(dx) > Math.abs(dz) ? (dx > 0 ? '+x' : '-x') : (dz > 0 ? '+z' : '-z');
}

async function buildModel(a, group, lods) {
  const src = join(RAW, `models/${a.id}.glb`);
  const entry = { id: a.id, group, title: a.title, creator: a.creator, licence: a.licence, page: a.page, kind: a.kind || group, files: [] };
  const levels = [null, ...lods]; // lods: [{ratio, error}] per extra level
  for (let li = 0; li < levels.length; li++) {
    const out = join(OUT, `models/${a.id}${li ? `_lod${li}` : ''}.glb`);
    const prev = prevCatalog.models && prevCatalog.models[a.id];
    if (fresh(out, src) && prev && prev.files[li]) {
      entry.files.push(prev.files[li]);
      if (li === 0) { entry.bounds = prev.bounds; entry.nodes = prev.nodes; entry.materials = prev.materials; entry.front = prev.front; }
      continue;
    }
    const doc = await io.read(src);
    if (li === 0) {
      entry.bounds = bounds(doc);
      entry.nodes = doc.getRoot().listNodes().filter((n) => n.getMesh()).map((n) => n.getName());
      entry.materials = doc.getRoot().listMaterials().map((m) => m.getName());
      if (group === 'building') entry.front = frontSide(doc);
    }
    // Vehicles: normals are recomputed at runtime (creased), so drop them on
    // simplified levels to let the simplifier weld across flat-shading seams.
    if (li > 0 && group === 'vehicle') {
      for (const m of doc.getRoot().listMeshes()) for (const p of m.listPrimitives()) p.setAttribute('NORMAL', null);
    }
    const steps = [dedup(), weld(), prune()];
    if (li > 0) steps.push(simplify({ simplifier: MeshoptSimplifier, ratio: levels[li].ratio, error: levels[li].error, lockBorder: false }), prune());
    await doc.transform(...steps);
    const tris = countTris(doc);
    await doc.transform(meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
    ensureDir(out);
    await io.write(out, doc);
    entry.files.push({ path: `models/${a.id}${li ? `_lod${li}` : ''}.glb`, bytes: size(out), tris });
  }
  for (const k of ['car', 'traffic', 'fixedPaint']) if (a[k] !== undefined) entry[k] = a[k];
  catalog.models[a.id] = entry;
}

// ---------------------------------------------------------------- textures
function toktx(args, out, src) {
  if (fresh(out, src)) return;
  ensureDir(out);
  execFileSync('toktx', ['--t2', ...args, out, src], { stdio: ['ignore', 'ignore', 'inherit'] });
}

function buildSurface(s) {
  const entry = { id: s.id, size: s.size, source: s.page, licence: s.licence, maps: {} };
  for (const [map, key] of [['Diffuse', 'color'], ['nor_gl', 'normal'], ['arm', 'arm']]) {
    const src = join(RAW, `tex/${s.id}_${map}.jpg`);
    entry.maps[key] = {};
    for (const res of ['1k', '2k']) {
      const out = join(OUT, `tex/${s.id}_${key}_${res}.ktx2`);
      const resize = res === '1k' ? ['--resize', '1024x1024'] : [];
      if (key === 'normal') toktx(['--encode', 'uastc', '--uastc_quality', '1', '--uastc_rdo_l', '1.0', '--zcmp', '12', '--assign_oetf', 'linear', '--genmipmap', ...resize], out, src);
      else toktx(['--encode', 'etc1s', '--clevel', '1', '--qlevel', '160', '--assign_oetf', key === 'color' ? 'srgb' : 'linear', '--genmipmap', ...resize], out, src);
      entry.maps[key][res] = { path: `tex/${s.id}_${key}_${res}.ktx2`, bytes: size(out) };
    }
  }
  catalog.surfaces[s.id] = entry;
}

// Building walls/roofs as 2D texture arrays (one layer per surface) so all
// buildings of a chunk share one material and one draw call.
export const WALL_LAYERS = ['plaster_beige', 'plaster_white', 'plaster_grey', 'brick', 'facade_tiles', 'concrete_wall', 'corrugated', 'roof_tiles', 'roof_grey', 'concrete'];
function buildWallArrays() {
  const entry = { layers: WALL_LAYERS, sizes: WALL_LAYERS.map((id) => SURFACES.find((s) => s.id === id).size), maps: {} };
  for (const [map, key] of [['Diffuse', 'color'], ['nor_gl', 'normal'], ['arm', 'arm']]) {
    const srcs = WALL_LAYERS.map((id) => join(RAW, `tex/${id}_${map}.jpg`));
    const out = join(OUT, `tex/walls_${key}_1k.ktx2`);
    const args = key === 'normal'
      ? ['--encode', 'uastc', '--uastc_quality', '1', '--uastc_rdo_l', '1.0', '--zcmp', '12', '--assign_oetf', 'linear']
      : ['--encode', 'etc1s', '--clevel', '1', '--qlevel', '160', '--assign_oetf', key === 'color' ? 'srgb' : 'linear'];
    if (!srcs.every((src) => fresh(out, src))) {
      ensureDir(out);
      execFileSync('toktx', ['--t2', ...args, '--genmipmap', '--resize', '1024x1024', '--layers', String(srcs.length), out, ...srcs], { stdio: ['ignore', 'ignore', 'inherit'] });
    }
    entry.maps[key] = { path: `tex/walls_${key}_1k.ktx2`, bytes: size(out) };
  }
  catalog.wallArray = entry;
}

// ---------------------------------------------------------------- HDR skies
/** Decode a Radiance .hdr (RGBE, new-style RLE) into Float32 RGB. */
function readHDR(buf) {
  let pos = 0;
  const line = () => { let s = ''; while (buf[pos] !== 0x0a) s += String.fromCharCode(buf[pos++]); pos++; return s; };
  if (!line().startsWith('#?')) throw new Error('not a Radiance HDR');
  for (let l = line(); l !== ''; l = line());
  const dims = line().match(/-Y (\d+) \+X (\d+)/);
  const h = +dims[1];
  const w = +dims[2];
  const out = new Float32Array(w * h * 3);
  const scan = new Uint8Array(w * 4);
  for (let y = 0; y < h; y++) {
    if (buf[pos] !== 2 || buf[pos + 1] !== 2) throw new Error('unsupported HDR encoding (expected RLE)');
    pos += 4;
    for (let c = 0; c < 4; c++) {
      for (let x = 0; x < w;) {
        let n = buf[pos++];
        if (n > 128) { n -= 128; const v = buf[pos++]; while (n--) scan[(x++) * 4 + c] = v; }
        else while (n--) scan[(x++) * 4 + c] = buf[pos++];
      }
    }
    for (let x = 0; x < w; x++) {
      const e = scan[x * 4 + 3];
      const f = e ? Math.pow(2, e - 136) : 0;
      const o = (y * w + x) * 3;
      out[o] = scan[x * 4] * f; out[o + 1] = scan[x * 4 + 1] * f; out[o + 2] = scan[x * 4 + 2] * f;
    }
  }
  return { w, h, data: out };
}

/** Minimal RGB8 PNG encoder. */
function writePNG(path, w, h, rgb) {
  const crcTable = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
  const crc = (b) => { let c = -1; for (const v of b) c = crcTable[(c ^ v) & 0xff] ^ (c >>> 8); return (c ^ -1) >>> 0; };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) rgb.copy ? rgb.copy(raw, y * (w * 3 + 1) + 1, y * w * 3, (y + 1) * w * 3) : raw.set(rgb.subarray(y * w * 3, (y + 1) * w * 3), y * (w * 3 + 1) + 1);
  ensureDir(path);
  writeFileSync(path, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 6 })), chunk('IEND', Buffer.alloc(0))]));
}

const toHalf = (() => {
  const f = new Float32Array(1);
  const i = new Uint32Array(f.buffer);
  return (v) => {
    f[0] = v;
    const x = i[0];
    const s = (x >> 16) & 0x8000;
    let e = ((x >> 23) & 0xff) - 112;
    let m = x & 0x7fffff;
    if (e <= 0) return s; // flush tiny to zero
    if (e >= 31) return s | 0x7bff; // clamp to max half
    return s | (e << 10) | (m >> 13);
  };
})();

const SKY_W = 4096;
const SKY_H = 1024;
const SKY_MIN_ELEV = -10; // degrees: rows span +90° (top) … -10° (bottom)

function buildSky(a) {
  const src = join(RAW, `hdri/${a.id}.hdr`);
  const png = join(RAW, `hdri/${a.id}.sky.png`);
  const ktx = join(OUT, `sky/${a.id}.ktx2`);
  const env = join(OUT, `sky/${a.id}.env.bin`);
  const prev = prevCatalog.skies && prevCatalog.skies[a.id];
  if (prev && fresh(ktx, src) && fresh(env, src)) { catalog.skies[a.id] = prev; return; }

  const { w, h, data } = readHDR(readFileSync(src));
  const lum = (o) => 0.2126 * data[o] + 0.7152 * data[o + 1] + 0.0722 * data[o + 2];
  // Sun: brightest pixel in the upper hemisphere (equirect u,v as three.js uses them).
  let best = -1;
  let bx = 0;
  let by = 0;
  for (let y = 0; y < h / 2; y++) for (let x = 0; x < w; x++) {
    const l = lum((y * w + x) * 3);
    if (l > best) { best = l; bx = x; by = y; }
  }
  const sunU = (bx + 0.5) / w;
  const sunElev = 90 - ((by + 0.5) / h) * 180;
  // Sky statistics excluding the sun's neighbourhood.
  const samples = [];
  const horizon = [0, 0, 0];
  const zenith = [0, 0, 0];
  let hn = 0;
  let zn = 0;
  for (let y = 0; y < h / 2; y += 2) for (let x = 0; x < w; x += 4) {
    const o = (y * w + x) * 3;
    const du = Math.min(Math.abs(x - bx), w - Math.abs(x - bx));
    if (du < w * 0.02 && Math.abs(y - by) < h * 0.04) continue;
    samples.push(lum(o));
    const elev = 90 - ((y + 0.5) / h) * 180;
    if (elev < 4) { horizon[0] += data[o]; horizon[1] += data[o + 1]; horizon[2] += data[o + 2]; hn++; }
    if (elev > 70) { zenith[0] += data[o]; zenith[1] += data[o + 1]; zenith[2] += data[o + 2]; zn++; }
  }
  samples.sort((x, y) => x - y);
  const p98 = samples[Math.floor(samples.length * 0.98)] || 1;
  // Store sky so its 98th percentile maps to ~0.85 in display range; the
  // shader multiplies by `scale` to recover radiance.
  const scale = p98 / 0.85;

  // LDR upper-hemisphere panorama (sRGB) for the visible sky.
  const rgb = Buffer.alloc(SKY_W * SKY_H * 3);
  for (let y = 0; y < SKY_H; y++) {
    const elev = 90 - (y + 0.5) / SKY_H * (90 - SKY_MIN_ELEV);
    const sy = Math.min(h - 1, Math.max(0, Math.floor((90 - elev) / 180 * h)));
    for (let x = 0; x < SKY_W; x++) {
      const sx = Math.min(w - 1, Math.floor((x + 0.5) / SKY_W * w));
      const o = (sy * w + sx) * 3;
      for (let c = 0; c < 3; c++) {
        const v = Math.min(1, data[o + c] / scale);
        const s = v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
        rgb[(y * SKY_W + x) * 3 + c] = Math.round(s * 255);
      }
    }
  }
  writePNG(png, SKY_W, SKY_H, rgb);
  toktx(['--encode', 'etc1s', '--clevel', '1', '--qlevel', '200', '--assign_oetf', 'srgb', '--genmipmap'], ktx, png);

  // Small radiance map for image-based lighting (sun clamped so the
  // directional light is not counted twice).
  const EW = 256;
  const EH = 128;
  const half = new Uint16Array(EW * EH * 4);
  const clampTo = p98 * 4;
  const bxs = w / EW;
  const bys = h / EH;
  for (let y = 0; y < EH; y++) for (let x = 0; x < EW; x++) {
    const acc = [0, 0, 0];
    let n = 0;
    for (let yy = Math.floor(y * bys); yy < Math.floor((y + 1) * bys); yy += 2) for (let xx = Math.floor(x * bxs); xx < Math.floor((x + 1) * bxs); xx += 2) {
      const o = (yy * w + xx) * 3;
      const l = lum(o);
      const k = l > clampTo ? clampTo / l : 1;
      acc[0] += data[o] * k; acc[1] += data[o + 1] * k; acc[2] += data[o + 2] * k;
      n++;
    }
    const o = (y * EW + x) * 4;
    for (let c = 0; c < 3; c++) half[o + c] = toHalf(acc[c] / n / scale);
    half[o + 3] = toHalf(1);
  }
  ensureDir(env);
  writeFileSync(env, Buffer.from(half.buffer));

  catalog.skies[a.id] = {
    id: a.id, hour: a.t, weather: a.weather || 'clear', source: a.page, licence: a.licence,
    sky: { path: `sky/${a.id}.ktx2`, bytes: size(ktx), width: SKY_W, height: SKY_H, minElevation: SKY_MIN_ELEV },
    env: { path: `sky/${a.id}.env.bin`, bytes: size(env), width: EW, height: EH, format: 'rgba16f' },
    scale: +scale.toFixed(5),
    sun: { u: +sunU.toFixed(5), elevation: +sunElev.toFixed(2), peak: +(best / scale).toFixed(2) },
    horizon: horizon.map((v) => +(v / Math.max(1, hn) / scale).toFixed(4)),
    zenith: zenith.map((v) => +(v / Math.max(1, zn) / scale).toFixed(4)),
  };
}

// ---------------------------------------------------------------- run
const want = (g) => !only || only.split(',').includes(g);
const t0 = Date.now();
if (want('models')) {
  for (const v of VEHICLES) await buildModel(v, 'vehicle', [{ ratio: 0.35, error: 0.04 }]); // LOD1: traffic & parked cars
  for (const b of BUILDINGS) await buildModel(b, 'building', [{ ratio: 0.45, error: 0.05 }, { ratio: 0.2, error: 0.12 }]);
  for (const p of PROPS) await buildModel(p, p.kind === 'prop' ? 'prop' : 'vegetation', p.kind === 'tree' ? [{ ratio: 0.18, error: 0.08 }] : []);
  log('models done', Object.keys(catalog.models).length);
} else catalog.models = prevCatalog.models || {};
if (want('skies')) {
  for (const s of HDRIS) { buildSky(s); log('sky', s.id); }
} else catalog.skies = prevCatalog.skies || {};
if (want('surfaces')) {
  for (const s of SURFACES) { buildSurface(s); log('surface', s.id); }
} else catalog.surfaces = prevCatalog.surfaces || {};
// 1.2: buildings use clean procedural colours; the photo-scanned wall
// arrays are no longer built or shipped (buildWallArrays kept for reference).
void buildWallArrays;

let total = 0;
const tally = (o) => { for (const v of Object.values(o)) { if (v && typeof v === 'object') { if (typeof v.bytes === 'number' && v.path) total += v.bytes; tally(v); } } };
tally(catalog);
catalog.totalBytes = total;
ensureDir(join(OUT, 'catalog.json'));
writeFileSync(join(OUT, 'catalog.json'), JSON.stringify(catalog, null, 1));
log(`catalog written: ${(total / 1e6).toFixed(1)} MB in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
