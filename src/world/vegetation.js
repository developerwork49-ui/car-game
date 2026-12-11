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
  const roots = [];
  scene.traverse((o) => {
    if (o.isMesh && !roots.some((r) => isAncestor(r, o))) {
      // The variant root is the outermost named node under the scene.
      let r = o;
      while (r.parent && r.parent !== scene && r.parent.parent) r = r.parent;
      if (!roots.includes(r)) roots.push(r);
    }
  });
  return roots.map((root) => {
    const box = new THREE.Box3().setFromObject(root);
    const c = box.getCenter(new THREE.Vector3());
    const off = new THREE.Matrix4().makeTranslation(-c.x, -box.min.y, -c.z);
    const parts = new Map();
    root.traverse((o) => {
      if (!o.isMesh) return;
      const g = o.geometry.clone().applyMatrix4(new THREE.Matrix4().multiplyMatrices(off, o.matrixWorld));
      const key = o.material.uuid;
      if (!parts.has(key)) parts.set(key, { material: o.material, geos: [] });
      parts.get(key).geos.push(g);
    });
    const list = [...parts.values()].map((p) => ({ material: p.material, geometry: merge(p.geos) }));
    return { name: root.name, height: box.max.y - box.min.y, radius: Math.max(box.max.x - box.min.x, box.max.z - box.min.z) / 2, parts: list };
  });
}

function isAncestor(a, o) {
  for (let p = o.parent; p; p = p.parent) if (p === a) return true;
  return false;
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
    for (const a of arrs) for (let i = 0; i < a.count; i++) for (let c = 0; c < size; c++) data[o++] = a.getComponent(i, c);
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
 * @param world World (needs .propGroups from buildProps and .lod)
 * @returns {Promise<string[]>} names of the upgraded prop types
 */
export async function upgradeVegetation(world, assets, quality) {
  if (!assets || !assets.available) return [];
  const pg = world.propGroups;
  if (!pg) return [];
  const props = world.plan.props;
  const done = [];
  const rng = new RNG(77);
  const shadow = quality.shadows;

  // ---- Palms: two textured variants, all distance-culled like before.
  const palmScene = await assets.model('palms');
  if (palmScene && pg.palms) {
    const vars = variantsOf(palmScene).sort((a, b) => b.height - a.height).slice(0, 2);
    if (vars.length) {
      const holder = new THREE.Group();
      vars.forEach((v, vi) => {
        const mats = v.parts.map((p) => addSway(p.material, 0.0022));
        const mine = props.palms.filter((_, i) => i % vars.length === vi);
        const k = 11 / v.height; // ~11 m tall coastal palms
        const chunks = instancedChunks(v, mats, mine, (it, p, e, s) => {
          p.set(it.x, CURB_H, it.z);
          e.set(0, rng.float(0, Math.PI * 2), 0);
          s.setScalar(k * it.s);
        }, { castShadow: shadow, cull: 0.75 });
        for (const g of chunks.values()) holder.add(g);
      });
      pg.palms.parent.add(holder);
      pg.palms.parent.remove(pg.palms);
      done.push('palms');
    }
  }

  // ---- Broadleaf trees: CC0 meshes near the camera, 1.0 trees further out.
  const [maple, pine] = await Promise.all([assets.model('maples', 1), assets.model('pines', 1)]);
  const treeVars = [...(maple ? variantsOf(maple).slice(0, 2) : []), ...(pine ? variantsOf(pine).slice(0, 1) : [])];
  if (treeVars.length && pg.trees && world.lod) {
    const holder = new THREE.Group();
    const near = new Map(); // chunk key → Group of all variants
    treeVars.forEach((v, vi) => {
      const mats = v.parts.map((p) => addSway(p.material, 0.003));
      const mine = props.trees.filter((_, i) => i % treeVars.length === vi);
      const k = 8.5 / v.height;
      const chunks = instancedChunks(v, mats, mine, (it, p, e, s) => {
        p.set(it.x, CURB_H, it.z);
        e.set(0, rng.float(0, Math.PI * 2), 0);
        s.setScalar(k * it.s);
      }, { castShadow: shadow });
      for (const [key, g] of chunks) {
        if (!near.has(key)) { const ng = new THREE.Group(); near.set(key, ng); holder.add(ng); }
        near.get(key).add(g);
      }
    });
    // Far level: the existing procedural tree chunks (strip their cull tags; LOD owns them).
    const farByKey = new Map();
    pg.trees.traverse((o) => {
      if (!o.isInstancedMesh) return;
      delete o.userData.cull;
      const c = o.boundingSphere.center;
      const key = `${Math.floor(c.x / PROP_CHUNK)},${Math.floor(c.z / PROP_CHUNK)}`;
      if (!farByKey.has(key)) farByKey.set(key, []);
      farByKey.get(key).push(o);
    });
    const farGroups = new Map();
    for (const [key, list] of farByKey) {
      const g = new THREE.Group();
      for (const o of list) g.add(o);
      farGroups.set(key, g);
      pg.trees.add(g);
    }
    const keys = new Set([...near.keys(), ...farGroups.keys()]);
    const d = quality.drawDistance;
    for (const key of keys) {
      const [i, j] = key.split(',').map(Number);
      world.lod.add({ x: (i + 0.5) * PROP_CHUNK, z: (j + 0.5) * PROP_CHUNK, r: PROP_CHUNK * 0.71 }, [near.get(key) || null, farGroups.get(key) || null], [140, d * 0.75]);
    }
    pg.trees.parent.add(holder);
    done.push('trees');
  }

  // ---- Street lights.
  const lampScene = await assets.model('street_light');
  if (lampScene && pg.lamps) {
    const v = variantsOf(lampScene)[0];
    if (v) {
      const k = 7.3 / v.height;
      const mats = v.parts.map((p) => {
        const m = new THREE.MeshStandardMaterial({ color: p.material.color, roughness: 0.45, metalness: 0.6 });
        return m;
      });
      const chunks = instancedChunks(v, mats, props.lamps, (it, p, e, s) => {
        p.set(it.x, CURB_H, it.z);
        // The model's arm points +Z; turn it over the road.
        e.set(0, Math.atan2(it.dir.x, it.dir.z), 0);
        s.setScalar(k);
      }, { castShadow: shadow, cull: 0.6 });
      const holder = new THREE.Group();
      for (const g of chunks.values()) holder.add(g);
      pg.lamps.parent.add(holder);
      pg.lamps.parent.remove(pg.lamps);
      done.push('street lights');
    }
  }
  return done;
}
