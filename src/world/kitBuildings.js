// Kit buildings: CC0 Kenney / Quaternius building meshes placed on the city
// plan's lots, finished in a clean stylised look (1.2): flat pastel and
// stone colours per building, crisp procedural window grids with frames,
// soft street-level occlusion - no noisy photo textures.
//
//   LOD0  full kit mesh                 (near, casts shadows)
//   LOD1  simplified kit mesh            (mid distance)
//   LOD2  coloured box "impostor" from the 1.0 facade shader (far → horizon)
//
// All kit buildings share one material and colours live in the vertices,
// so each chunk/LOD is a single draw call and the shader needs no textures.
import * as THREE from 'three';
import { RNG, clamp } from '../core/rng.js';
import { STYLE } from './cityPlan.js';
import { nearestEdge } from './layout.js';
import { shared } from './environment.js';

export const CHUNK = 160;
// Class of each triangle, from the kit's material names.
export const CLS = { wall: 0, trim: 1, glass: 2, door: 3, roof: 4, windowWall: 5 };
export function classify(name) {
  const n = (name || '').toLowerCase();
  if (/roof/.test(n)) return CLS.roof;
  if (/door|brown/.test(n)) return CLS.door;
  if (/window|^trim|darkgrey|glass/.test(n)) return CLS.glass;
  if (/border|grey|gray|beige|lightyellow/.test(n)) return CLS.trim;
  return CLS.wall; // _defaultMat, BrickRed …
}

// Clean palettes (sRGB hex) per plan style: walls, trims, roofs.
const PALETTES = {
  office: { wall: [0xe2ddd3, 0xcbd2d9, 0xb7c4cf, 0xd8c6ad, 0xb4c1b9, 0xd0c3b6, 0xa5b4c0, 0xdccdbb, 0xc2b8c9], trim: [0xf4f1ea, 0x7d858c, 0x5d6670], roof: [0xc4c6c8, 0xb3b6b9] },
  glass: { wall: [0xc6d0d9, 0xb0bcc7, 0xd3d9de, 0xa4b3c0, 0x9fb0a9], trim: [0xeef1f4, 0x8a96a2], roof: [0xbfc3c7] },
  brick: { wall: [0xc9785f, 0xb86a52, 0xd08a6a, 0xa85f4a], trim: [0xefe6da, 0xd9cbb8], roof: [0x9c9fa3, 0xb0b3b6] },
  hotel: { wall: [0xeee5d6, 0xefd8bf, 0xd9e5e8, 0xf0d2c2, 0xe6d9a9], trim: [0xfbfbf9, 0xcfd8dc], roof: [0xc9cbcd] },
  house: { wall: [0xf4d9b8, 0xcfe3d4, 0xd6e4f0, 0xf2c9c2, 0xf3ecd5, 0xe2d4ec, 0xf6e7a8], trim: [0xfbfaf7, 0xefe9df], roof: [0xb5533c, 0x5f6b78, 0x8a4f3d, 0x6e7c6a] },
  warehouse: { wall: [0xa7b1b8, 0xb9b0a0, 0x93a3a0, 0xb4a99a], trim: [0x6b737a, 0x575f66], roof: [0x9aa0a6, 0x8c9196] },
};

/** sRGB hex → linear [r,g,b] (vertex colours are linear). */
export function linearRGB(hex) {
  const c = new THREE.Color().setHex(hex); // three converts sRGB hex to linear working space
  return [c.r, c.g, c.b];
}

/** Clean colours for a plan box style (deterministic via rng). */
export function paletteFor(style, rng) {
  const P = style === STYLE.house ? PALETTES.house : style === STYLE.warehouse ? PALETTES.warehouse : style === STYLE.hotel ? PALETTES.hotel
    : style === STYLE.brick ? PALETTES.brick : style === STYLE.glass ? PALETTES.glass : PALETTES.office;
  return {
    wall: linearRGB(rng.pick(P.wall)),
    trim: linearRGB(rng.pick(P.trim)),
    roof: linearRGB(rng.pick(P.roof)),
    windows: style !== STYLE.house && style !== STYLE.warehouse,
  };
}

/** Which kit kind suits a plan box. */
export function kindFor(style, height) {
  if (style === STYLE.house) return 'house';
  if (style === STYLE.glass || height > 55) return 'tower';
  return 'midrise';
}

/** Pick the model whose proportions best match the box (deterministic). */
export function pickModel(models, w, d, h, rng) {
  const target = h / Math.sqrt(w * d);
  const scored = models.map((m) => {
    const mw = m.size[0];
    const md = m.size[2];
    const a = m.size[1] / Math.sqrt(mw * md);
    return { m, s: Math.abs(Math.log(a / target)) + rng.float(0, 0.35) };
  });
  scored.sort((x, y) => x.s - y.s);
  return scored[0].m;
}

/** Rotation (multiple of 90°) turning the model's front towards a street direction. */
export function frontRotation(front, streetDir) {
  const base = { '-z': 0, '+x': Math.PI / 2, '+z': Math.PI, '-x': -Math.PI / 2 }[front] ?? 0;
  // Street direction → angle that maps model -Z onto it.
  const want = Math.atan2(-streetDir.x, -streetDir.z);
  const r = want + base; // R(r)·front = R(want)·(-Z) because R(base)·front = -Z
  return Math.round(r / (Math.PI / 2)) * (Math.PI / 2);
}

/** Unit vector from (x,z) towards the closest point of the nearest road. */
export function streetDirection(layout, x, z) {
  const { edge } = nearestEdge(layout, x, z);
  if (!edge) return new THREE.Vector3(0, 0, -1);
  const a = layout.nodes[edge.a];
  const b = layout.nodes[edge.b];
  const p = edge.axis === 'x' ? [clamp(x, a.x, b.x), a.z] : [a.x, clamp(z, a.z, b.z)];
  const v = new THREE.Vector3(p[0] - x, 0, p[1] - z);
  return v.lengthSq() > 1e-6 ? v.normalize() : new THREE.Vector3(0, 0, -1);
}

/** Extract classed triangles (local space, centred on the footprint) from a GLTF scene. */
function extract(scene) {
  scene.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(scene);
  const c = box.getCenter(new THREE.Vector3());
  const off = new THREE.Matrix4().makeTranslation(-c.x, -box.min.y, -c.z);
  const pos = [];
  const nrm = [];
  const cls = [];
  const v = new THREE.Vector3();
  const n = new THREE.Vector3();
  const nm = new THREE.Matrix3();
  scene.traverse((o) => {
    if (!o.isMesh) return;
    const m = new THREE.Matrix4().multiplyMatrices(off, o.matrixWorld);
    nm.getNormalMatrix(m);
    const g = o.geometry;
    const P = g.attributes.position;
    const N = g.attributes.normal;
    const I = g.index;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    const groups = g.groups.length ? g.groups : [{ start: 0, count: I ? I.count : P.count, materialIndex: 0 }];
    for (const grp of groups) {
      const k = classify((mats[grp.materialIndex] || mats[0]).name);
      for (let t = grp.start; t < grp.start + grp.count; t++) {
        const i = I ? I.getX(t) : t;
        v.fromBufferAttribute(P, i).applyMatrix4(m);
        n.fromBufferAttribute(N, i).applyMatrix3(nm).normalize();
        pos.push(v.x, v.y, v.z);
        nrm.push(n.x, n.y, n.z);
        if (t % 3 === 0) cls.push(k);
      }
    }
  });
  const size = box.getSize(new THREE.Vector3());
  // Kit towers without any glazing get procedural windows on their walls.
  const hasGlass = cls.includes(CLS.glass);
  return { pos: new Float32Array(pos), nrm: new Float32Array(nrm), cls, size: [size.x, size.y, size.z], hasGlass };
}

/**
 * One chunk/LOD: placements are queued, then written straight into
 * preallocated typed arrays (no per-vertex array pushes — keeps loading fast
 * on phones). Colours and material ids are stored as normalized bytes.
 */
class ChunkGeo {
  constructor() {
    this.jobs = [];
    this.verts = 0;
  }
  add(src, place, pal) {
    this.jobs.push({ src, place, pal });
    this.verts += src.cls.length * 3;
  }
  build() {
    const n = this.verts;
    const pos = new Float32Array(n * 3);
    // Compact vertex format (28 B instead of 43 B): byte normals and ids.
    const nrm = new Int8Array(n * 3);
    const uv = new Float32Array(n * 2);
    const col = new Uint8Array(n * 3);
    const mat = new Uint8Array(n * 2);
    let v = 0;
    const nm = new THREE.Matrix3();
    const byte = (c) => c.map((v) => Math.round(Math.min(1, v / 1.3) * 255));
    const glassC = byte([0.05, 0.065, 0.08]);
    const doorC = byte([0.12, 0.1, 0.09]);
    for (const { src, place, pal } of this.jobs) {
      const e = place.elements;
      nm.getNormalMatrix(place);
      const ne = nm.elements;
      const cw = byte(pal.wall);
      const ct = byte(pal.trim);
      const cr = byte(pal.roof);
      for (let t = 0; t < src.cls.length; t++) {
        let k = src.cls[t];
        if (k === CLS.wall && !src.hasGlass && pal.windows && Math.abs(src.nrm[t * 9 + 1]) < 0.5) k = CLS.windowWall;
        // Upward-facing wall/trim faces are roof tops (flat kit roofs).
        if ((k === CLS.wall || k === CLS.trim) && src.nrm[t * 9 + 1] > 0.8) k = CLS.roof;
        const layer = 0;
        const tc = k === CLS.roof ? cr : k === CLS.trim ? ct : k === CLS.glass ? glassC : k === CLS.door ? doorC : cw;
        for (let j = 0; j < 3; j++, v++) {
          const o = (t * 3 + j) * 3;
          const x = src.pos[o];
          const y = src.pos[o + 1];
          const z = src.pos[o + 2];
          const px = e[0] * x + e[4] * y + e[8] * z + e[12];
          const py = e[1] * x + e[5] * y + e[9] * z + e[13];
          const pz = e[2] * x + e[6] * y + e[10] * z + e[14];
          const a = src.nrm[o];
          const b = src.nrm[o + 1];
          const c = src.nrm[o + 2];
          let nx = ne[0] * a + ne[3] * b + ne[6] * c;
          let ny = ne[1] * a + ne[4] * b + ne[7] * c;
          let nz = ne[2] * a + ne[5] * b + ne[8] * c;
          const l = Math.hypot(nx, ny, nz) || 1;
          nx /= l; ny /= l; nz /= l;
          pos[v * 3] = px; pos[v * 3 + 1] = py; pos[v * 3 + 2] = pz;
          nrm[v * 3] = Math.round(nx * 127); nrm[v * 3 + 1] = Math.round(ny * 127); nrm[v * 3 + 2] = Math.round(nz * 127);
          // Box-projected UVs in world metres (the shader divides by tile size).
          const ax = Math.abs(nx);
          const ay = Math.abs(ny);
          const az = Math.abs(nz);
          if (ay > ax && ay > az) { uv[v * 2] = px; uv[v * 2 + 1] = pz; }
          else if (ax > az) { uv[v * 2] = pz * Math.sign(nx); uv[v * 2 + 1] = py; }
          else { uv[v * 2] = -px * Math.sign(nz); uv[v * 2 + 1] = py; }
          col[v * 3] = tc[0]; col[v * 3 + 1] = tc[1]; col[v * 3 + 2] = tc[2];
          mat[v * 2] = layer; mat[v * 2 + 1] = k;
        }
      }
    }
    this.jobs = null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3, true));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    // Tints up to 1.3x are stored /1.3 and restored by the material colour.
    g.setAttribute('color', new THREE.BufferAttribute(col, 3, true));
    g.setAttribute('aMat', new THREE.BufferAttribute(mat, 2, false));
    g.computeBoundingSphere();
    return g;
  }
}

/** The shared clean building material (vertex colours + procedural windows + night lights). */
export function kitMaterial(shared) {
  // color 1.3 undoes the /1.3 headroom of the byte vertex colours.
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.86, metalness: 0, color: new THREE.Color(1.3, 1.3, 1.3) });
  mat.name = 'kit-buildings';
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uNight = shared.uNight;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 aMat;\nvarying vec2 vMat;\nvarying vec2 vWuv;\nvarying vec3 vWpos;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvMat = aMat;\nvWuv = uv;\nvWpos = (modelMatrix * vec4(position, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
uniform float uNight;
varying vec2 vMat;
varying vec2 vWuv;
varying vec3 vWpos;
float kitHash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
float kCls = floor(vMat.y + 0.5);
bool kGlass = kCls == 2.0;
bool kFrame = false;
float kFar = 0.0;
float kBand = 0.0;
if (kCls == 5.0 && vWuv.y > 4.0) {
  // Clean window grid: 3.2 m bays, 3.6 m floors, glazing inside a thin frame.
  vec2 kc = vec2(vWuv.x / 3.2, (vWuv.y - 0.4) / 3.6);
  vec2 f = fract(kc);
  kFar = smoothstep(0.09, 0.24, max(fwidth(kc.x), fwidth(kc.y)));
  if (kFar < 0.5) {
    bool inner = f.x > 0.17 && f.x < 0.83 && f.y > 0.27 && f.y < 0.86;
    bool outer = f.x > 0.13 && f.x < 0.87 && f.y > 0.23 && f.y < 0.9;
    if (inner) kGlass = true;
    else if (outer) kFrame = true;
    // Slab line at each floor.
    kBand = 1.0 - smoothstep(0.0, 0.035, abs(f.y - 0.06));
  }
}
vec3 kBase = diffuseColor.rgb;
// Soft occlusion at street level, a touch lighter towards the sky.
float kAo = mix(0.74, 1.0, smoothstep(0.0, 3.5, vWpos.y)) * (1.0 + 0.05 * smoothstep(12.0, 70.0, vWpos.y));
if (kGlass) diffuseColor.rgb = vec3(0.045, 0.06, 0.075);
else if (kFrame) diffuseColor.rgb = min(kBase * 1.1 + 0.03, vec3(1.0));
else if (kCls == 3.0) diffuseColor.rgb = kBase;
else diffuseColor.rgb = kBase * kAo * (1.0 - 0.28 * kFar) * (1.0 - 0.12 * kBand);`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
roughnessFactor = kGlass ? 0.06 : kFrame ? 0.45 : kCls == 4.0 ? 0.92 : 0.84;`)
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
metalnessFactor = kGlass ? 0.85 : kFrame ? 0.2 : 0.0;`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
if (kFar > 0.0 && !kGlass) totalEmissiveRadiance += vec3(1.0, 0.75, 0.45) * 0.12 * kFar * uNight;
if (kGlass && uNight > 0.01) {
  // One random value per floor and ~8 m bay: whole rooms/offices light up.
  vec3 cell = floor(vec3(vWpos.x / 8.0, vWpos.y / 3.6, vWpos.z / 8.0));
  float r = kitHash(cell);
  float lit = step(0.45, r) * uNight;
  vec3 warm = mix(vec3(1.0, 0.78, 0.5), vec3(0.85, 0.9, 1.0), step(0.8, r));
  totalEmissiveRadiance += warm * lit * (0.35 + 0.35 * fract(r * 7.0));
}`);
  };
  mat.customProgramCacheKey = () => 'kit-buildings-clean-v2';
  return mat;
}

/**
 * Place kit buildings on the plan and build LOD chunk meshes.
 * @returns {Promise<null | {group, chunks: Map, material}>}
 */
export async function buildKitBuildings(plan, layout, assets, quality) {
  if (!assets || !assets.available) return null;
  const entries = assets.list('models').filter((m) => m.group === 'building');
  const lodOf = (e) => Math.min(2, e.files.length - 1);
  const loaded = await Promise.all(entries.map(async (e) => {
    const [s0, s1] = await Promise.all([assets.model(e.id, 0), assets.model(e.id, lodOf(e))]);
    if (!s0) return null;
    const l0 = extract(s0);
    return { id: e.id, kind: e.kind, front: e.front || '-z', size: l0.size, lods: [l0, s1 ? extract(s1) : l0] };
  }));
  const models = loaded.filter(Boolean);
  if (!models.length) return null;
  const byKind = { tower: [], midrise: [], house: [] };
  for (const m of models) (byKind[m.kind] || byKind.midrise).push(m);

  // Stack height per base box (base + tiers with the same centre).
  const boxes = plan.boxes;
  const top = new Map();
  for (const b of boxes) {
    const key = `${b.x.toFixed(1)},${b.z.toFixed(1)}`;
    top.set(key, Math.max(top.get(key) || 0, b.y + b.h));
  }
  const rng = new RNG(4242);
  const chunks = new Map();
  const chunkOf = (x, z) => {
    const key = `${Math.floor(x / CHUNK)},${Math.floor(z / CHUNK)}`;
    if (!chunks.has(key)) chunks.set(key, { key, lods: [new ChunkGeo(), new ChunkGeo()], x: (Math.floor(x / CHUNK) + 0.5) * CHUNK, z: (Math.floor(z / CHUNK) + 0.5) * CHUNK, count: 0 });
    return chunks.get(key);
  };
  const placed = [];
  const S = STYLE;
  const placeable = new Set([S.glass, S.office, S.brick, S.warehouse, S.house, S.hotel]);
  for (const b of boxes) {
    if (b.y !== 0 || !placeable.has(b.style) || b.w < 5 || b.d < 5) continue;
    const H = top.get(`${b.x.toFixed(1)},${b.z.toFixed(1)}`) || b.h;
    const kind = kindFor(b.style, H);
    const list = byKind[kind].length ? byKind[kind] : models;
    // Street the building should face.
    const street = streetDirection(layout, b.x, b.z);
    const model = pickModel(list, b.w, b.d, H, rng);
    const rot = frontRotation(model.front, street);
    const swap = Math.abs(Math.sin(rot)) > 0.5;
    const mw = swap ? model.size[2] : model.size[0];
    const md = swap ? model.size[0] : model.size[2];
    let sx;
    let sz;
    let sy;
    if (kind === 'house') {
      // Houses keep their proportions; fit inside the lot box.
      const s = Math.min(b.w / mw, b.d / md);
      sx = sz = sy = s;
    } else {
      sx = b.w / mw;
      sz = b.d / md;
      const horiz = Math.sqrt(sx * sz);
      sy = clamp(H / model.size[1], horiz * 0.6, horiz * 1.7);
    }
    const pal = paletteFor(b.style, rng);
    const place = new THREE.Matrix4().compose(new THREE.Vector3(b.x, 0, b.z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rot), new THREE.Vector3(swap ? sz : sx, sy, swap ? sx : sz));
    const ch = chunkOf(b.x, b.z);
    ch.lods[0].add(model.lods[0], place, pal);
    ch.lods[1].add(model.lods[1], place, pal);
    ch.count++;
    placed.push({ id: model.id, x: b.x, z: b.z, h: model.size[1] * sy, x0: b.x - b.w / 2 - 0.3, x1: b.x + b.w / 2 + 0.3, z0: b.z - b.d / 2 - 0.3, z1: b.z + b.d / 2 + 0.3, pal });
  }
  // Everything standing on a replaced lot (tiers, rooftop units, gable roofs)
  // becomes part of the far impostor instead of being drawn next to the kit mesh.
  const inside = (x, z) => placed.some((p) => x > p.x0 && x < p.x1 && z > p.z0 && z < p.z1);
  const replacedBoxes = [];
  const keptBoxes = [];
  for (const b of boxes) (b.style !== STYLE.container && inside(b.x, b.z) ? replacedBoxes : keptBoxes).push(b);
  // Far impostors take the kit building's palette so the LOD switch keeps its colour.
  for (const b of replacedBoxes) {
    const lot = placed.find((p) => b.x > p.x0 && b.x < p.x1 && b.z > p.z0 && b.z < p.z1);
    if (lot) b.color = b.y === 0 ? lot.pal.wall.slice() : lot.pal.trim.map((v, i) => (v + lot.pal.wall[i]) / 2);
  }
  const replacedRoofs = [];
  const keptRoofs = [];
  for (const r of plan.roofs) (inside(r.x, r.z) ? replacedRoofs : keptRoofs).push(r);
  const material = kitMaterial(shared);
  const group = new THREE.Group();
  group.name = 'kit-buildings';
  for (const ch of chunks.values()) {
    ch.meshes = ch.lods.map((g, i) => {
      const mesh = new THREE.Mesh(g.build(), material);
      mesh.castShadow = quality.shadows && i === 0;
      mesh.receiveShadow = quality.shadows;
      mesh.matrixAutoUpdate = false;
      mesh.visible = false;
      group.add(mesh);
      return mesh;
    });
    ch.r = ch.meshes[0].geometry.boundingSphere.radius;
    delete ch.lods;
  }
  return { group, chunks, material, placed, models: models.length, replacedBoxes, keptBoxes, replacedRoofs, keptRoofs };
}
