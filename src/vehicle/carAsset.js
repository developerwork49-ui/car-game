// Converts a CC0 vehicle GLB (Quaternius car kit) into the game's car rig:
//   root ─ body (suspension pitch/roll) ─ paint / glass / trim / lights
//        └ wheel pivots (steer) ─ spin (roll)
//
// Steps: classify every triangle into a "part" (paint, glass, rubber, trim,
// fixed-colour, headlight, taillight) from its material name – or, for
// texture-atlas models, from the atlas colour under it – then orient the car
// so it faces -Z, scale it to the physics wheelbase, smooth faceted normals
// on curved panels, and separate the wheels so they can steer and roll.
import * as THREE from 'three';
import { mergeGeometries, toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export const PART = { paint: 0, glass: 1, rubber: 2, trim: 3, fixed: 4, headlight: 5, taillight: 6 };
const PART_NAMES = Object.keys(PART);

function classifyByName(name) {
  const n = (name || '').toLowerCase();
  if (/window|glass|windshield/.test(n)) return PART.glass;
  // Police light bars and sirens keep their own colours when repainted.
  if (/(blue|red|white) ?lights?|siren|beacon/.test(n)) return PART.fixed;
  if (/head ?light|front ?light/.test(n)) return PART.headlight;
  if (/tail|brake|back ?light|rear ?light/.test(n)) return PART.taillight;
  if (/black|tire|tyre|rubber|dark/.test(n)) return PART.rubber;
  if (/grey|gray|chrome|silver|metal|rim|steel/.test(n)) return PART.trim;
  if (/atlas/.test(n)) return -1; // decide per triangle from the texture
  return PART.paint; // colour-named materials ("Blue", "Red", "Yellow"…)
}

function rgbToHsl(r, g, b) {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const s = max === min ? 0 : l > 0.5 ? (max - min) / (2 - max - min) : (max - min) / (max + min);
  return { s, l };
}

let sampleCanvas = null;
function imagePixels(image) {
  if (!image) return null;
  if (image.__px) return image.__px;
  const w = image.width;
  const h = image.height;
  sampleCanvas = sampleCanvas || document.createElement('canvas');
  sampleCanvas.width = w;
  sampleCanvas.height = h;
  const ctx = sampleCanvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(image, 0, 0);
  image.__px = { w, h, data: ctx.getImageData(0, 0, w, h).data };
  return image.__px;
}

const tmpV = new THREE.Vector3();

/**
 * Collect triangles of all meshes into per-part arrays (car space).
 * Returns { parts: {part: {pos:[], col:[]}}, wheels: [{name, front, side, pos, col, part}] }
 */
function harvest(src, xf) {
  src.updateMatrixWorld(true);
  const out = { parts: {}, wheels: new Map() };
  const color = new THREE.Color();
  src.traverse((o) => {
    if (!o.isMesh) return;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    const g = o.geometry;
    const pos = g.attributes.position;
    const uv = g.attributes.uv;
    const idx = g.index;
    const m = new THREE.Matrix4().multiplyMatrices(xf, o.matrixWorld);
    // Name of the node that carries the wheel (glTF primitives are split into child meshes).
    let wheelNode = null;
    // Outermost node with "wheel" in its name (multi-material wheels are split into child meshes).
    for (let n = o; n && n !== src; n = n.parent) if (/wheel/i.test(n.name)) wheelNode = n;
    const nodeName = wheelNode ? wheelNode.name : o.name;
    const wheelMatch = !!wheelNode;
    const groups = g.groups.length ? g.groups : [{ start: 0, count: idx ? idx.count : pos.count, materialIndex: 0 }];
    for (const grp of groups) {
      const mat = mats[grp.materialIndex] || mats[0];
      const byName = classifyByName(mat.name);
      const px = byName < 0 && mat.map ? imagePixels(mat.map.image) : null;
      const base = mat.color ? mat.color : color.setRGB(1, 1, 1);
      for (let t = grp.start; t < grp.start + grp.count; t += 3) {
        const ids = [0, 1, 2].map((k) => (idx ? idx.getX(t + k) : t + k));
        let r = base.r;
        let gg = base.g;
        let b = base.b;
        if (px && uv) {
          // Atlas: sample the texel under the triangle's centroid.
          let u = 0;
          let v = 0;
          for (const i of ids) { u += uv.getX(i) / 3; v += uv.getY(i) / 3; }
          const x = Math.min(px.w - 1, Math.max(0, Math.floor((u - Math.floor(u)) * px.w)));
          const y = Math.min(px.h - 1, Math.max(0, Math.floor((v - Math.floor(v)) * px.h)));
          const o4 = (y * px.w + x) * 4;
          r = Math.pow(px.data[o4] / 255, 2.2);
          gg = Math.pow(px.data[o4 + 1] / 255, 2.2);
          b = Math.pow(px.data[o4 + 2] / 255, 2.2);
        }
        let part = byName;
        if (part < 0) {
          const { s, l } = rgbToHsl(r, gg, b);
          if (l < 0.035) part = PART.rubber;
          else if (s < 0.12) part = PART.trim;
          else part = PART.fixed; // decided below: dominant saturated colour → paint
        }
        const key = wheelMatch ? wheelNode.uuid : null;
        let bucket;
        if (key) {
          if (!out.wheels.has(key)) out.wheels.set(key, { name: nodeName, pos: [], col: [], part: [] });
          bucket = out.wheels.get(key);
        } else {
          out.parts[part] = out.parts[part] || { pos: [], col: [] };
          bucket = out.parts[part];
        }
        for (const i of ids) {
          tmpV.fromBufferAttribute(pos, i).applyMatrix4(m);
          bucket.pos.push(tmpV.x, tmpV.y, tmpV.z);
          bucket.col.push(r, gg, b);
          if (key) bucket.part.push(part);
        }
      }
    }
  });
  return out;
}

/** Atlas models: the most common saturated colour (by area) is the paint. */
function promoteDominantPaint(parts, hintHue = null) {
  const fixed = parts[PART.fixed];
  if (!fixed || parts[PART.paint]) return;
  const area = new Map();
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  for (let i = 0; i < fixed.pos.length; i += 9) {
    a.fromArray(fixed.pos, i);
    b.fromArray(fixed.pos, i + 3);
    c.fromArray(fixed.pos, i + 6);
    const ar = b.sub(a).cross(c.sub(a)).length() / 2;
    const key = fixed.col.slice(i, i + 3).map((v) => Math.round(v * 20)).join(',');
    area.set(key, (area.get(key) || 0) + ar);
  }
  let best = null;
  let bestA = 0;
  for (const [k, v] of area) if (v > bestA) { bestA = v; best = k; }
  // A hue hint (degrees) picks the largest colour near that hue instead,
  // for models whose body colour covers less area than their armour/trim.
  if (hintHue !== null) {
    let hb = null;
    let ha = 0;
    for (const [k, v] of area) {
      const [r, g, b] = k.split(',').map((x) => Number(x) / 20);
      const d = Math.abs(((hueOf(r, g, b) - hintHue + 540) % 360) - 180);
      if (d < 35 && v > ha) { ha = v; hb = k; }
    }
    if (hb) best = hb;
  }
  const paint = { pos: [], col: [] };
  const rest = { pos: [], col: [] };
  for (let i = 0; i < fixed.pos.length; i += 9) {
    const key = fixed.col.slice(i, i + 3).map((v) => Math.round(v * 20)).join(',');
    const dst = key === best ? paint : rest;
    dst.pos.push(...fixed.pos.slice(i, i + 9));
    dst.col.push(...fixed.col.slice(i, i + 9));
  }
  parts[PART.paint] = paint;
  parts[PART.fixed] = rest;
  parts.paintColor = best.split(',').map((v) => Number(v) / 20);
}

function hueOf(r, g, b) {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  if (max === min) return 0;
  const d = max - min;
  let h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return h * 60;
}

function geometryFrom(bucket, crease) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(bucket.pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(bucket.col, 3));
  g.computeVertexNormals();
  return crease ? toCreasedNormals(g, crease) : g;
}

/**
 * Prepare a vehicle from a loaded GLB scene.
 * @param {THREE.Object3D} src GLTF scene (not modified)
 * @param {{length?:number, wheelbase?:number, a?:number, b?:number, lod?:number}} opts
 * @returns rig description with geometries per part, wheels and metrics
 */
export function prepareVehicle(src, opts = {}) {
  // 1) Orientation: find where the headlights are to know which way is front.
  const probe = harvest(src, new THREE.Matrix4());
  const head = probe.parts[PART.headlight];
  const tail = probe.parts[PART.taillight];
  const centroidZ = (bk) => { if (!bk) return 0; let z = 0; for (let i = 2; i < bk.pos.length; i += 3) z += bk.pos[i]; return z / (bk.pos.length / 3); };
  let flip = false;
  if (head && tail) flip = centroidZ(head) > centroidZ(tail);
  else if (head) flip = centroidZ(head) > 0;
  else {
    // Wheel names: front wheels' z decides.
    for (const w of probe.wheels.values()) if (/front/i.test(w.name)) { flip = centroidZ(w) > 0; break; }
  }
  // 2) Measure in the flipped frame (front = -Z).
  const orient = new THREE.Matrix4().makeRotationY(flip ? Math.PI : 0);
  const raw = harvest(src, orient);
  const box = new THREE.Box3();
  const extend = (arr) => { for (let i = 0; i < arr.length; i += 3) box.expandByPoint(tmpV.set(arr[i], arr[i + 1], arr[i + 2])); };
  for (const k of Object.keys(raw.parts)) extend(raw.parts[k].pos);
  for (const w of raw.wheels.values()) extend(w.pos);
  const wheelInfo = [...raw.wheels.values()].map((w) => {
    const b = new THREE.Box3();
    for (let i = 0; i < w.pos.length; i += 3) b.expandByPoint(tmpV.set(w.pos[i], w.pos[i + 1], w.pos[i + 2]));
    const c = b.getCenter(new THREE.Vector3());
    return { ...w, box: b, center: c, front: c.z < (box.min.z + box.max.z) / 2 };
  });
  const fronts = wheelInfo.filter((w) => w.front);
  const rears = wheelInfo.filter((w) => !w.front);
  const frontZ = fronts.length ? fronts.reduce((s, w) => s + w.center.z, 0) / fronts.length : box.min.z * 0.6;
  const rearZ = rears.length ? rears.reduce((s, w) => s + w.center.z, 0) / rears.length : box.max.z * 0.6;
  const modelWb = Math.max(0.5, rearZ - frontZ);
  const modelLen = box.max.z - box.min.z;

  // 3) Scale: match the physics wheelbase, but keep overall length within ±12 % of target.
  let s = 1;
  if (opts.wheelbase) s = opts.wheelbase / modelWb;
  if (opts.length) {
    const sl = opts.length / modelLen;
    s = opts.wheelbase ? THREE.MathUtils.clamp(s, sl * 0.88, sl * 1.12) : sl;
  }
  // Axle midpoint → (b - a)/2 so the physics CG sits at the origin.
  const targetMid = opts.a !== undefined ? (opts.b - opts.a) / 2 : 0;
  const shiftZ = targetMid - ((frontZ + rearZ) / 2) * s;
  const shiftY = -box.min.y * s;
  const place = new THREE.Matrix4().makeTranslation(0, shiftY, shiftZ).multiply(new THREE.Matrix4().makeScale(s, s, s));
  const xf = (arr) => { for (let i = 0; i < arr.length; i += 3) { tmpV.set(arr[i], arr[i + 1], arr[i + 2]).applyMatrix4(place); arr[i] = tmpV.x; arr[i + 1] = tmpV.y; arr[i + 2] = tmpV.z; } };
  for (const k of Object.keys(raw.parts)) xf(raw.parts[k].pos);
  promoteDominantPaint(raw.parts, opts.paintHue ?? null);
  if (!raw.parts.paintColor && raw.parts[PART.paint]) raw.parts.paintColor = raw.parts[PART.paint].col.slice(0, 3);

  // 4) Geometries per part (curved panels get creased normals instead of facets).
  const geoms = {};
  for (const name of PART_NAMES) {
    const bk = raw.parts[PART[name]];
    if (bk && bk.pos.length) geoms[name] = geometryFrom(bk, name === 'paint' || name === 'glass' || name === 'fixed' ? Math.PI * 0.2 : 0);
  }

  // 5) Wheels: geometry centred on each wheel's hub.
  const wheels = wheelInfo.map((w) => {
    xf(w.pos);
    const c = w.center.clone().applyMatrix4(place);
    const pos = w.pos.slice();
    for (let i = 0; i < pos.length; i += 3) { pos[i] -= c.x; pos[i + 1] -= c.y; pos[i + 2] -= c.z; }
    const byPart = {};
    for (let v = 0; v < w.part.length; v += 3) {
      const p = w.part[v] === PART.rubber ? 'rubber' : 'trim';
      byPart[p] = byPart[p] || { pos: [], col: [] };
      byPart[p].pos.push(...pos.slice(v * 3, v * 3 + 9));
      byPart[p].col.push(...w.col.slice(v * 3, v * 3 + 9));
    }
    const g = {};
    for (const k of Object.keys(byPart)) g[k] = geometryFrom(byPart[k], Math.PI * 0.25);
    return { geoms: g, center: c, front: w.front, side: c.x < -0.2 ? -1 : c.x > 0.2 ? 1 : 0, radius: (w.box.max.y - w.box.min.y) * s / 2 };
  });

  // 6) Metrics used by the game (lamp positions, exhaust, cockpit cabin).
  const full = box.clone().applyMatrix4(place);
  const partBox = (name) => { const g = geoms[name]; if (!g) return null; g.computeBoundingBox(); return g.boundingBox.clone(); };
  const glass = partBox('glass');
  const headB = partBox('headlight');
  const width = full.max.x - full.min.x;
  const cabin = glass
    ? { beltY: glass.min.y + 0.04, roofY: glass.max.y + 0.04, wsZ: glass.min.z + 0.08, roofFZ: glass.min.z + (glass.max.y - glass.min.y) * 0.95, roofRZ: glass.max.z - 0.25, width: width * 0.94 }
    : { beltY: full.max.y * 0.6, roofY: full.max.y - 0.05, wsZ: full.min.z * 0.35, roofFZ: full.min.z * 0.15, roofRZ: full.max.z * 0.5, width: width * 0.94 };
  return {
    geoms,
    wheels,
    flip,
    scale: s,
    paintColor: raw.parts.paintColor || null,
    metrics: {
      length: full.max.z - full.min.z,
      width,
      height: full.max.y,
      noseZ: full.min.z,
      tailZ: full.max.z,
      lightY: headB ? (headB.min.y + headB.max.y) / 2 : full.max.y * 0.45,
      exhaust: new THREE.Vector3(width * 0.28, 0.32, full.max.z - 0.05),
      cabin,
    },
    root: null,
  };
}

/** Physically based materials for a prepared vehicle. */
export function vehicleMaterials(envMap, color, { clearcoat = false } = {}) {
  const Paint = clearcoat ? THREE.MeshPhysicalMaterial : THREE.MeshStandardMaterial;
  const paint = new Paint({ color, metalness: 0.45, roughness: 0.3, envMap, envMapIntensity: 1.3 });
  if (clearcoat) { paint.clearcoat = 1; paint.clearcoatRoughness = 0.06; }
  return {
    paint,
    glass: new THREE.MeshStandardMaterial({ color: 0x0b1118, metalness: 0.1, roughness: 0.04, envMap, envMapIntensity: 1.8, transparent: true, opacity: 0.86 }),
    rubber: new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0, roughness: 0.88, envMap, envMapIntensity: 0.4 }),
    trim: new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.75, roughness: 0.32, envMap, envMapIntensity: 1.2 }),
    fixed: new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.3, roughness: 0.38, envMap, envMapIntensity: 1.1 }),
    headlight: new THREE.MeshStandardMaterial({ color: 0xf4f4f0, emissive: 0xfff1d6, emissiveIntensity: 0, metalness: 0.2, roughness: 0.15, envMap }),
    taillight: new THREE.MeshStandardMaterial({ color: 0x5a0606, emissive: 0xff2010, emissiveIntensity: 0.15, metalness: 0.2, roughness: 0.2, envMap }),
  };
}

/** Build the animated rig (THREE objects) for a prepared vehicle. */
export function buildVehicleRig(prep, mats) {
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  for (const [name, g] of Object.entries(prep.geoms)) {
    const m = new THREE.Mesh(g, mats[name]);
    m.castShadow = name !== 'glass';
    m.receiveShadow = name === 'paint';
    m.name = name;
    body.add(m);
  }
  const wheels = prep.wheels.map((w) => {
    const pivot = new THREE.Group();
    pivot.position.copy(w.center);
    const spin = new THREE.Group();
    pivot.add(spin);
    for (const [k, g] of Object.entries(w.geoms)) {
      const m = new THREE.Mesh(g, mats[k]);
      m.castShadow = true;
      spin.add(m);
    }
    root.add(pivot);
    return { pivot, spin, front: w.front, baseY: w.center.y, side: w.side };
  });
  prep.root = root;
  return { root, body, wheels };
}

/**
 * One merged, vertex-coloured geometry for instanced traffic. Paint is white
 * (tinted per instance); everything else keeps its colour. Lamps are marked
 * in the `aLamp` attribute (1 head, 2 tail) for the traffic shader.
 */
export function vehicleTrafficGeometry(prep, { keepPaint = false } = {}) {
  const list = [];
  const push = (g, col, lamp) => {
    const c = g.clone();
    const n = c.attributes.position.count;
    if (col) {
      const arr = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) { arr[i * 3] = col[0]; arr[i * 3 + 1] = col[1]; arr[i * 3 + 2] = col[2]; }
      c.setAttribute('color', new THREE.BufferAttribute(arr, 3));
    }
    c.setAttribute('aLamp', new THREE.BufferAttribute(new Float32Array(n).fill(lamp), 1));
    list.push(c.index ? c.toNonIndexed() : c);
  };
  for (const [name, g] of Object.entries(prep.geoms)) {
    if (name === 'paint') push(g, keepPaint ? null : [1, 1, 1], 0);
    else if (name === 'glass') push(g, [0.03, 0.045, 0.06], 0);
    else if (name === 'headlight') push(g, [0.95, 0.94, 0.9], 1);
    else if (name === 'taillight') push(g, [0.45, 0.03, 0.03], 2);
    else push(g, null, 0);
  }
  for (const w of prep.wheels) for (const g of Object.values(w.geoms)) push(g.clone().translate(w.center.x, w.center.y, w.center.z), null, 0);
  const merged = mergeGeometries(list.map((g) => { for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'color', 'aLamp'].includes(k)) g.deleteAttribute(k); return g; }), false);
  merged.computeBoundingSphere();
  return merged;
}
