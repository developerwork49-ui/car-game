// CC0 vegetation and street furniture from the asset catalog (Quaternius):
// textured palms, broadleaf trees (near LOD, with the cheap 1.0 trees as the
// far LOD) and street lights. Runs after buildProps(); anything that fails to
// load keeps its 1.0 procedural version.
import * as THREE from 'three';
import { RNG } from '../core/rng.js';
import { shared } from './environment.js';
import { CURB_H } from './layout.js';

const PROP_CHUNK = 260; // must match props.js CHUNK

/**
 * Split a GLB scene into variants (top-level mesh nodes, e.g. PalmTree_1..5):
 * each variant = [{geometry, material}] centred on its footprint, base at y=0.
 */
export function variantsOf(scene) {
  scene.updateMatrixWorld(true);
  // Kits lay their variants out side by side; meshes whose footprints overlap
  // (e.g. a trunk and its leaves) belong to the same variant.
  const meshes = [];
  scene.traverse((o) => { if (o.isMesh) meshes.push({ o, box: new THREE.Box3().setFromObject(o) }); });
  const clusters = [];
  for (const m of meshes) {
    const hit = clusters.filter((c) => c.box.min.x < m.box.max.x && c.box.max.x > m.box.min.x && c.box.min.z < m.box.max.z && c.box.max.z > m.box.min.z);
    if (!hit.length) { clusters.push({ box: m.box.clone(), list: [m.o] }); continue; }
    const into = hit[0];
    into.box.union(m.box);
    into.list.push(m.o);
    for (const other of hit.slice(1)) { into.box.union(other.box); into.list.push(...other.list); clusters.splice(clusters.indexOf(other), 1); }
  }
  return clusters.map((cl) => {
    const box = cl.box;
    const c = box.getCenter(new THREE.Vector3());
    const off = new THREE.Matrix4().makeTranslation(-c.x, -box.min.y, -c.z);
    const parts = new Map();
    cl.list.forEach((o) => {
      const g = toFloat(o.geometry).applyMatrix4(new THREE.Matrix4().multiplyMatrices(off, o.matrixWorld));
      const key = o.material.uuid;
      if (!parts.has(key)) parts.set(key, { material: o.material, geos: [] });
      parts.get(key).geos.push(g);
    });
    const list = [...parts.values()].map((p) => ({ material: p.material, geometry: merge(p.geos) }));
    return { name: cl.list[0].name, height: box.max.y - box.min.y, radius: Math.max(box.max.x - box.min.x, box.max.z - box.min.z) / 2, parts: list };
  });
}

/**
 * Copy a (possibly meshopt-quantized) geometry into plain Float32 attributes.
 * Quantized attributes are normalized int16 with the scale in the node
 * matrix; transforming them in place would clamp positions to ±1.
 */
export function toFloat(geo) {
  const out = new THREE.BufferGeometry();
  for (const [k, a] of Object.entries(geo.attributes)) {
    const data = new Float32Array(a.count * a.itemSize);
    // getX/Y/Z/W work for plain and interleaved attributes and denormalize.
    const get = [a.getX, a.getY, a.getZ, a.getW];
    for (let i = 0; i < a.count; i++) for (let c = 0; c < a.itemSize; c++) data[i * a.itemSize + c] = get[c].call(a, i);
    out.setAttribute(k, new THREE.BufferAttribute(data, a.itemSize));
  }
  if (geo.index) out.setIndex(geo.index.clone());
  return out;
}

function merge(geos) {
  if (geos.length === 1) return geos[0];
  // Lightweight merge for same-layout geometries.
  const attrs = Object.keys(geos[0].attributes).filter((k) => geos.every((g) => g.attributes[k]));
  const out = new THREE.BufferGeometry();
  for (const k of attrs) {
    const size = geos[0].attributes[k].itemSize;
    const arrs = geos.map((g) => (g.index ? g.toNonIndexed() : g).attributes[k]);
    const total = arrs.reduce((s, a) => s + a.count, 0);
    const data = new Float32Array(total * size);
    let o = 0;
    const get = ['getX', 'getY', 'getZ', 'getW'];
    for (const a of arrs) for (let i = 0; i < a.count; i++) for (let c = 0; c < size; c++) data[o++] = a[get[c]](i);
    out.setAttribute(k, new THREE.BufferAttribute(data, size));
  }
  return out;
}

/** Wind sway for instanced foliage (upper parts move more). */
function addSway(material, strength) {
  const m = material.clone();
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = shared.uTime;
    sh.uniforms.uRain = shared.uRain;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime; uniform float uRain;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        #ifdef USE_INSTANCING
          vec3 ip = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
        #else
          vec3 ip = vec3(0.0);
        #endif
        float hgt = max(position.y - 1.0, 0.0);
        float wind = (1.0 + uRain * 1.5) * ${strength.toFixed(4)};
        float ph = uTime * 1.3 + ip.x * 0.07 + ip.z * 0.05;
        transformed.x += sin(ph) * hgt * hgt * wind;
        transformed.z += cos(ph * 0.8 + 1.3) * hgt * hgt * wind * 0.6;`);
  };
  m.customProgramCacheKey = () => `veg-sway-${strength}-${material.uuid}`;
  if (m.map && m.transparent === false) m.alphaTest = Math.max(m.alphaTest || 0, 0.45);
  m.side = THREE.DoubleSide;
  m.roughness = Math.max(0.6, m.roughness);
  m.metalness = 0;
  return m;
}

/** Instanced meshes for a list of placements, chunked like props.js. */
function instancedChunks(variant, materials, items, place, opts) {
  const buckets = new Map();
  for (const it of items) {
    const key = `${Math.floor(it.x / PROP_CHUNK)},${Math.floor(it.z / PROP_CHUNK)}`;
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(it);
  }
  const out = new Map();
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const p = new THREE.Vector3();
  const s = new THREE.Vector3();
  const e = new THREE.Euler();
  for (const [key, list] of buckets) {
    const g = new THREE.Group();
    variant.parts.forEach((part, pi) => {
      const mesh = new THREE.InstancedMesh(part.geometry, materials[pi], list.length);
      list.forEach((it, i) => {
        place(it, p, e, s);
        q.setFromEuler(e);
        m.compose(p, q, s);
        mesh.setMatrixAt(i, m);
      });
      mesh.computeBoundingSphere();
      mesh.castShadow = !!opts.castShadow;
      mesh.matrixAutoUpdate = false;
      if (opts.cull) mesh.userData.cull = opts.cull;
      g.add(mesh);
    });
    out.set(key, g);
  }
  return out;
}

/**
 * Pair CC0 near-level chunks with the 1.0 procedural chunks as the far level.
 * @param fine Map chunk key → Group (CC0 instanced meshes)
 * @param coarse Group of procedural InstancedMeshes (one per chunk) from props.js
 */
function chunkLod(world, fine, coarse, near, far) {
  const farByKey = new Map();
  const list = [];
  coarse.traverse((o) => { if (o.isInstancedMesh) list.push(o); });
  for (const o of list) {
    delete o.userData.cull; // the LOD manager owns visibility now
    const c = o.boundingSphere.center;
    const key = `${Math.floor(c.x / PROP_CHUNK)},${Math.floor(c.z / PROP_CHUNK)}`;
    if (!farByKey.has(key)) { const g = new THREE.Group(); farByKey.set(key, g); coarse.add(g); }
    farByKey.get(key).add(o);
  }
  const holder = new THREE.Group();
  for (const g of fine.values()) holder.add(g);
  coarse.parent.add(holder);
  for (const key of new Set([...fine.keys(), ...farByKey.keys()])) {
    const [i, j] = key.split(',').map(Number);
    // Distance to the chunk centre (r = 0): the camera's chunk and its
    // neighbours get the detailed meshes.
    world.lod.add({ x: (i + 0.5) * PROP_CHUNK, z: (j + 0.5) * PROP_CHUNK, r: 0 }, [fine.get(key) || null, farByKey.get(key) || null], [near, far]);
  }
}

/** Merge several chunk maps (one per variant) into one Group per chunk. */
function mergeChunkMaps(maps) {
  const out = new Map();
  for (const m of maps) for (const [key, g] of m) {
    if (!out.has(key)) out.set(key, new THREE.Group());
    out.get(key).add(g);
  }
  return out;
}

/**
 * @param world World (needs .propGroups from buildProps and .lod)
 * @returns {Promise<string[]>} names of the upgraded prop types
 */
export async function upgradeVegetation(world, assets, quality) {
  if (!assets || !assets.available || !world.lod) return [];
  const pg = world.propGroups;
  if (!pg) return [];
  const props = world.plan.props;
  const done = [];
  const rng = new RNG(77);
  const shadow = quality.shadows;
  const near = quality.propNear || 240;
  const far = quality.drawDistance;

  // ---- Palms: textured CC0 palms near, 1.0 palms further out.
  const palmScene = await assets.model('palms');
  if (palmScene && pg.palms) {
    const vars = variantsOf(palmScene).sort((a, b) => b.height - a.height).slice(0, 3);
    if (vars.length) {
      const maps = vars.map((v, vi) => {
        const mats = v.parts.map((p) => addSway(p.material, 0.0022));
        const mine = props.palms.filter((_, i) => i % vars.length === vi);
        const k = 11 / v.height; // ~11 m tall coastal palms
        return instancedChunks(v, mats, mine, (it, p, e, s) => {
          p.set(it.x, CURB_H, it.z);
          e.set(0, rng.float(0, Math.PI * 2), 0);
          s.setScalar(k * it.s);
        }, { castShadow: shadow });
      });
      chunkLod(world, mergeChunkMaps(maps), pg.palms, near, far * 0.75);
      done.push('palms');
    }
  }

  // ---- Broadleaf trees and pines (simplified LOD1 meshes).
  const [maple, pine] = await Promise.all([assets.model('maples', 1), assets.model('pines', 1)]);
  const treeVars = [...(maple ? variantsOf(maple).slice(0, 2) : []), ...(pine ? variantsOf(pine).slice(0, 2) : [])];
  if (treeVars.length && pg.trees) {
    const maps = treeVars.map((v, vi) => {
      const mats = v.parts.map((p) => addSway(p.material, 0.003));
      const mine = props.trees.filter((_, i) => i % treeVars.length === vi);
      const k = 8.5 / v.height;
      return instancedChunks(v, mats, mine, (it, p, e, s) => {
        p.set(it.x, CURB_H, it.z);
        e.set(0, rng.float(0, Math.PI * 2), 0);
        s.setScalar(k * it.s);
      }, { castShadow: shadow });
    });
    chunkLod(world, mergeChunkMaps(maps), pg.trees, near * 0.8, far * 0.75);
    done.push('trees');
  }

  // ---- Street lights.
  const lampScene = await assets.model('street_light');
  if (lampScene && pg.lamps) {
    const v = variantsOf(lampScene)[0];
    if (v) {
      const k = 7.3 / v.height;
      const mats = v.parts.map((p) => new THREE.MeshStandardMaterial({ color: p.material.color, roughness: 0.45, metalness: 0.6 }));
      const chunks = instancedChunks(v, mats, props.lamps, (it, p, e, s) => {
        p.set(it.x, CURB_H, it.z);
        // The model's arm points +Z; turn it over the road.
        e.set(0, Math.atan2(it.dir.x, it.dir.z), 0);
        s.setScalar(k);
      }, { castShadow: shadow });
      chunkLod(world, chunks, pg.lamps, near, far * 0.6);
      done.push('street lights');
    }
  }
  return done;
}
