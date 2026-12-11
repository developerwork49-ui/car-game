// Shared building blocks for the track modes (off-road, drift, speed test):
// a sampled Catmull-Rom path with fast nearest-point queries, and builders
// for road ribbons, terrain tiles, tyre barriers and checkpoint gates.
//
// Frame (same as the city): yaw 0 faces -z; forward (tx, tz); right = (-tz, tx).
import * as THREE from 'three';
import { pbrMaterial, CLEAN } from '../world/surfaces.js';

const GRID = 16;

export class TrackPath {
  /**
   * @param {{x:number,z:number,y?:number}[]} pts control points
   * @param {{closed?:boolean, step?:number}} opts
   */
  constructor(pts, { closed = true, step = 2 } = {}) {
    this.closed = closed;
    // 1) Dense Catmull-Rom polyline.
    const n = pts.length;
    const get = (i) => (closed ? pts[((i % n) + n) % n] : pts[Math.max(0, Math.min(n - 1, i))]);
    const dense = [];
    const segs = closed ? n : n - 1;
    const cr = (a, b, c, d, t) => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (-a + 3 * b - 3 * c + d) * t * t * t);
    for (let i = 0; i < segs; i++) {
      const p0 = get(i - 1);
      const p1 = get(i);
      const p2 = get(i + 1);
      const p3 = get(i + 2);
      const k = 24;
      for (let j = 0; j < k; j++) {
        const t = j / k;
        dense.push({ x: cr(p0.x, p1.x, p2.x, p3.x, t), z: cr(p0.z, p1.z, p2.z, p3.z, t), y: cr(p0.y || 0, p1.y || 0, p2.y || 0, p3.y || 0, t) });
      }
    }
    if (!closed) dense.push({ x: pts[n - 1].x, z: pts[n - 1].z, y: pts[n - 1].y || 0 });
    else dense.push({ ...dense[0] });
    // 2) Resample at a uniform arc-length step.
    const acc = [0];
    for (let i = 1; i < dense.length; i++) acc.push(acc[i - 1] + Math.hypot(dense[i].x - dense[i - 1].x, dense[i].z - dense[i - 1].z));
    this.length = acc[acc.length - 1];
    const count = Math.max(2, Math.round(this.length / step));
    this.step = this.length / count;
    const m = closed ? count : count + 1;
    this.n = m;
    this.x = new Float32Array(m);
    this.z = new Float32Array(m);
    this.y = new Float32Array(m);
    this.tx = new Float32Array(m);
    this.tz = new Float32Array(m);
    let j = 0;
    for (let i = 0; i < m; i++) {
      const s = i * this.step;
      while (j < acc.length - 2 && acc[j + 1] < s) j++;
      const f = Math.min(1, (s - acc[j]) / Math.max(1e-6, acc[j + 1] - acc[j]));
      this.x[i] = dense[j].x + (dense[j + 1].x - dense[j].x) * f;
      this.z[i] = dense[j].z + (dense[j + 1].z - dense[j].z) * f;
      this.y[i] = dense[j].y + (dense[j + 1].y - dense[j].y) * f;
    }
    for (let i = 0; i < m; i++) {
      const a = this.idx(i - 1);
      const b = this.idx(i + 1);
      const dx = this.x[b] - this.x[a];
      const dz = this.z[b] - this.z[a];
      const l = Math.hypot(dx, dz) || 1;
      this.tx[i] = dx / l;
      this.tz[i] = dz / l;
    }
    // 3) Spatial grid of samples for nearest-point queries.
    this.cells = new Map();
    for (let i = 0; i < m; i++) {
      const k = this.key(Math.floor(this.x[i] / GRID), Math.floor(this.z[i] / GRID));
      if (!this.cells.has(k)) this.cells.set(k, []);
      this.cells.get(k).push(i);
    }
    this.out = { i: 0, s: 0, lat: 0, d: Infinity, y: 0 };
  }

  key(ix, iz) {
    return ix * 73856093 ^ iz * 19349663;
  }

  idx(i) {
    if (this.closed) return ((i % this.n) + this.n) % this.n;
    return Math.max(0, Math.min(this.n - 1, i));
  }

  /** Point and tangent at arc length s. */
  at(s, out = {}) {
    let u = s / this.step;
    if (this.closed) u = ((u % this.n) + this.n) % this.n;
    else u = Math.max(0, Math.min(this.n - 1, u));
    const i = Math.floor(u);
    const j = this.idx(i + 1);
    const f = u - i;
    out.x = this.x[i] + (this.x[j] - this.x[i]) * f;
    out.z = this.z[i] + (this.z[j] - this.z[i]) * f;
    out.y = this.y[i] + (this.y[j] - this.y[i]) * f;
    out.tx = this.tx[i];
    out.tz = this.tz[i];
    out.yaw = Math.atan2(-out.tx, -out.tz);
    return out;
  }

  /**
   * Nearest point on the path (within `reach` metres; d = Infinity if none).
   * Returns a shared object {i, s, lat (+ right), d, y}.
   */
  nearest(x, z, reach = 48) {
    const o = this.out;
    o.d = Infinity;
    const r = Math.ceil(reach / GRID);
    const cx = Math.floor(x / GRID);
    const cz = Math.floor(z / GRID);
    let best = -1;
    let bd = Infinity;
    for (let ix = cx - r; ix <= cx + r; ix++) {
      for (let iz = cz - r; iz <= cz + r; iz++) {
        const c = this.cells.get(this.key(ix, iz));
        if (!c) continue;
        for (const i of c) {
          const dx = x - this.x[i];
          const dz = z - this.z[i];
          const d = dx * dx + dz * dz;
          if (d < bd) {
            bd = d;
            best = i;
          }
        }
      }
    }
    if (best < 0) return o;
    // Refine on the segment towards the neighbour on the near side.
    const i = best;
    const tx = this.tx[i];
    const tz = this.tz[i];
    const dx = x - this.x[i];
    const dz = z - this.z[i];
    let along = dx * tx + dz * tz;
    along = Math.max(-this.step, Math.min(this.step, along));
    o.i = i;
    o.s = i * this.step + along;
    if (this.closed) o.s = ((o.s % this.length) + this.length) % this.length;
    o.lat = dx * -tz + dz * tx;
    o.d = Math.abs(o.lat);
    const j = along >= 0 ? this.idx(i + 1) : this.idx(i - 1);
    const f = Math.abs(along) / this.step;
    o.y = this.y[i] + (this.y[j] - this.y[i]) * f;
    return o;
  }
}

/** Value noise (deterministic) for terrain. */
export function noise2(x, z, seed = 1) {
  const h = (i, j) => {
    let n = (i * 374761393 + j * 668265263 + seed * 2147483647) | 0;
    n = (n ^ (n >>> 13)) * 1274126177;
    return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
  };
  const xi = Math.floor(x);
  const zi = Math.floor(z);
  const xf = x - xi;
  const zf = z - zi;
  const u = xf * xf * (3 - 2 * xf);
  const v = zf * zf * (3 - 2 * zf);
  const a = h(xi, zi);
  const b = h(xi + 1, zi);
  const c = h(xi, zi + 1);
  const d = h(xi + 1, zi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

export function fbm(x, z, seed = 1) {
  return noise2(x, z, seed) * 0.55 + noise2(x * 2.1, z * 2.1, seed + 7) * 0.3 + noise2(x * 4.3, z * 4.3, seed + 13) * 0.15;
}

/**
 * Road ribbon along a path: rows of vertices from lat0 to lat1 (metres, + right),
 * heights from heightFn(x, z, sample) (defaults to the path height).
 */
export function ribbonGeometry(path, { lat0, lat1, cols = 2, i0 = 0, i1 = null, yOff = 0.02, heightFn = null, color = null }) {
  const last = i1 ?? (path.closed ? path.n : path.n - 1);
  const pos = [];
  const uv = [];
  const col = [];
  const idx = [];
  let row = 0;
  for (let k = i0; k <= last; k++) {
    const i = path.idx(k);
    const rx = -path.tz[i];
    const rz = path.tx[i];
    for (let c = 0; c <= cols; c++) {
      const lat = lat0 + (lat1 - lat0) * (c / cols);
      const x = path.x[i] + rx * lat;
      const z = path.z[i] + rz * lat;
      const y = (heightFn ? heightFn(x, z, i, lat) : path.y[i]) + yOff;
      pos.push(x, y, z);
      uv.push(lat, k * path.step);
      if (color) col.push(...(typeof color === 'function' ? color(i, lat) : color));
    }
    if (row > 0) {
      const a = (row - 1) * (cols + 1);
      const b = row * (cols + 1);
      // Counter-clockwise from above (lat increases to the right of travel).
      for (let c = 0; c < cols; c++) idx.push(a + c, a + c + 1, b + c, a + c + 1, b + c + 1, b + c);
    }
    row++;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  if (color) g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Terrain as frustum-cullable tiles sampled from heightFn; UVs in metres. */
export function terrainTiles({ x0, z0, x1, z1, cell = 5, tile = 160, heightFn, material, colorFn = null }) {
  const group = new THREE.Group();
  group.name = 'terrain';
  for (let tz = z0; tz < z1; tz += tile) {
    for (let tx = x0; tx < x1; tx += tile) {
      const nx = Math.round(Math.min(tile, x1 - tx) / cell);
      const nz = Math.round(Math.min(tile, z1 - tz) / cell);
      const pos = [];
      const uv = [];
      const col = [];
      for (let j = 0; j <= nz; j++) {
        for (let i = 0; i <= nx; i++) {
          const x = tx + i * cell;
          const z = tz + j * cell;
          pos.push(x, heightFn(x, z), z);
          uv.push(x, -z);
          if (colorFn) col.push(...colorFn(x, z));
        }
      }
      const idx = [];
      for (let j = 0; j < nz; j++) {
        for (let i = 0; i < nx; i++) {
          const a = j * (nx + 1) + i;
          idx.push(a, a + nx + 1, a + 1, a + 1, a + nx + 1, a + nx + 2);
        }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      if (colorFn) g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
      g.setIndex(idx);
      g.computeVertexNormals();
      const m = new THREE.Mesh(g, material);
      m.receiveShadow = true;
      m.matrixAutoUpdate = false;
      group.add(m);
    }
  }
  return group;
}

/** Shared materials (clean PBR when the art assets are available). */
export async function trackMaterials(assets) {
  const fallback = (c) => new THREE.MeshLambertMaterial({ color: c, vertexColors: false });
  const ok = assets && assets.available;
  const [asphalt, grass, dirt, concrete] = await Promise.all([
    ok ? pbrMaterial(assets, 'asphalt', 1, { normalScale: new THREE.Vector2(0.7, 0.7), clean: CLEAN.asphalt }) : null,
    ok ? pbrMaterial(assets, 'grass', 1, { clean: CLEAN.grass }) : null,
    ok ? pbrMaterial(assets, 'sand', 1, { clean: { base: [0.32, 0.22, 0.13], mean: 0.177, detail: 0.6 } }) : null,
    ok ? pbrMaterial(assets, 'concrete', 1, { clean: CLEAN.concrete }) : null,
  ]);
  // pbrMaterial(…, 1) tiles each scan at its real size for UVs in metres.
  return {
    asphalt: asphalt || fallback(0x3a3c40),
    grass: grass || fallback(0x4f7a3a),
    dirt: dirt || fallback(0x7a5a3a),
    concrete: concrete || fallback(0x8a8a88),
    lines: new THREE.MeshLambertMaterial({ vertexColors: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
    dispose() {
      for (const m of [asphalt, grass, dirt, concrete, this.lines]) if (m) m.dispose();
    },
  };
}

let tyreGeo = null;
/** Instanced tyre-stack barriers; returns {mesh, circles}. */
export function tyreBarriers(points, { r = 0.62, color = 0x16171a } = {}) {
  if (!tyreGeo) {
    const t = new THREE.CylinderGeometry(r, r, 0.95, 12);
    tyreGeo = t;
  }
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, metalness: 0 });
  const mesh = new THREE.InstancedMesh(tyreGeo, mat, Math.max(1, points.length));
  const m = new THREE.Matrix4();
  const c = new THREE.Color();
  points.forEach((p, i) => {
    m.makeTranslation(p.x, (p.y || 0) + 0.48, p.z);
    mesh.setMatrixAt(i, m);
    // Every third stack painted white/red for readability.
    mesh.setColorAt(i, c.setHex(i % 6 === 0 ? 0xd8d8d8 : i % 6 === 3 ? 0xb3261e : color));
  });
  mesh.count = points.length;
  mesh.castShadow = true;
  mesh.computeBoundingSphere();
  return { mesh, circles: points.map((p) => ({ x: p.x, z: p.z, r })) };
}

/** Checkpoint / finish gate: two posts and a banner across the track. */
export function gateMesh(path, s, width, { color = 0xffb454, label = null, checker = false } = {}) {
  const p = path.at(s);
  const g = new THREE.Group();
  const postMat = new THREE.MeshStandardMaterial({ color: 0x24262b, roughness: 0.6 });
  const bandMat = new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.35, roughness: 0.5 });
  for (const sx of [-1, 1]) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.4, 6, 0.4), postMat);
    post.position.set(sx * (width / 2 + 0.6), 3, 0);
    post.castShadow = true;
    g.add(post);
  }
  const beam = new THREE.Mesh(new THREE.BoxGeometry(width + 1.6, 1.0, 0.3), bandMat);
  beam.position.y = 5.6;
  g.add(beam);
  if (checker || label) {
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 64;
    const x = c.getContext('2d');
    if (checker) {
      for (let i = 0; i < 64; i++) for (let j = 0; j < 8; j++) {
        x.fillStyle = (i + j) % 2 ? '#111' : '#eee';
        x.fillRect(i * 8, j * 8, 8, 8);
      }
    } else {
      x.fillStyle = '#' + new THREE.Color(color).getHexString();
      x.fillRect(0, 0, 512, 64);
    }
    if (label) {
      x.font = 'bold 40px sans-serif';
      x.textAlign = 'center';
      x.fillStyle = checker ? '#ffb454' : '#141414';
      x.fillText(label, 256, 47);
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const banner = new THREE.Mesh(new THREE.PlaneGeometry(width + 1.4, 0.9), new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide }));
    banner.position.set(0, 5.6, 0.17);
    g.add(banner);
  }
  g.position.set(p.x, p.y, p.z);
  g.rotation.y = p.yaw;
  return g;
}

/** Dispose every geometry/material under a group. */
export function disposeGroup(group) {
  group.traverse((o) => {
    if (o.geometry) o.geometry.dispose();
    if (o.material) {
      const ms = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of ms) {
        if (m.map) m.map.dispose();
        m.dispose();
      }
    }
  });
}
