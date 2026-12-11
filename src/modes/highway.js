// ENDLESS HIGHWAY: a procedural four-lane motorway that never ends.
//
// The centre line is defined by smooth curvature and elevation functions of
// the distance s (radius >= ~900 m, grades <= 6.5 %), integrated forward as
// the player drives. Scenery is built in 160 m chunks a little ahead (one
// chunk per frame) and disposed behind, so only ~1.6 km exists at any time.
// A floating origin keeps coordinates small however far you drive.
// Cash: distance (worth more the faster you go) + near misses above 90 km/h.
import * as THREE from 'three';
import { TrackMode, fmtTime } from './mode.js';
import { SURF } from '../world/ground.js';
import { trackMaterials } from './track.js';
import { respond, obbVsObb } from '../world/collision.js';
import { TRAFFIC_TYPES } from '../traffic/traffic.js';
import { buildTrafficGeometry } from '../vehicle/model.js';

export const HW = {
  lanes: 4,
  laneW: 3.7,
  shoulder: 2.4,
  rail: 10.3, // guardrail offset from the centre line
  step: 4, // metres between centre-line samples
  chunk: 160, // metres per scenery chunk
  ahead: 1500, // build scenery this far ahead
  behind: 300, // keep this much behind
  rebase: 1800, // shift the origin when the car gets this far from it
  maxCars: 34, // at 100 % density
  crashImpact: 7, // m/s: a crash that counts against the run
  crashes: 3,
};
HW.half = (HW.lanes * HW.laneW) / 2 + HW.shoulder;
export const LANES = Array.from({ length: HW.lanes }, (_, k) => (k - (HW.lanes - 1) / 2) * HW.laneW);

/** Road curvature (1/m, + = left) as a function of distance. */
export function curvature(s, seed = 0) {
  return Math.sin((s / 2600) * Math.PI * 2 + seed) / 1400 + Math.sin((s / 900) * Math.PI * 2 + seed * 2.1) / 2600;
}

/** Road elevation (m) as a function of distance. */
export function elevation(s) {
  return 7 * Math.sin((s / 1800) * Math.PI * 2) + 3 * Math.sin((s / 650) * Math.PI * 2 + 1);
}

/** The endless centre line: samples generated on demand, pruned behind. */
export class HighwayRoad {
  constructor(seed = 0) {
    this.seed = seed;
    this.i0 = 0; // global index of the first stored sample
    this.x = [0];
    this.z = [0];
    this.yaw = [0];
    this.hint = 0;
  }

  get count() {
    return this.i0 + this.x.length;
  }

  /** Generate samples up to distance s. */
  ensure(s) {
    const need = Math.ceil(s / HW.step) + 2;
    while (this.count < need) {
      const n = this.x.length - 1;
      const gi = this.i0 + n;
      const sm = (gi + 0.5) * HW.step;
      const yaw = this.yaw[n] + curvature(sm, this.seed) * HW.step;
      const mid = (this.yaw[n] + yaw) / 2;
      this.x.push(this.x[n] - Math.sin(mid) * HW.step);
      this.z.push(this.z[n] - Math.cos(mid) * HW.step);
      this.yaw.push(yaw);
    }
  }

  /** Drop samples before distance s. */
  prune(s) {
    const gi = Math.floor(s / HW.step) - 2;
    const k = gi - this.i0;
    if (k <= 0) return;
    this.x.splice(0, k);
    this.z.splice(0, k);
    this.yaw.splice(0, k);
    this.i0 += k;
    this.hint = Math.max(this.hint, this.i0);
  }

  shift(dx, dz) {
    for (let i = 0; i < this.x.length; i++) {
      this.x[i] += dx;
      this.z[i] += dz;
    }
  }

  /** Point at distance s: {x, z, y, yaw, tx, tz}. */
  at(s, out = {}) {
    this.ensure(s + HW.step * 2);
    const u = Math.max(this.i0, Math.min(this.count - 2, s / HW.step));
    const gi = Math.floor(u);
    const f = u - gi;
    const i = gi - this.i0;
    out.x = this.x[i] + (this.x[i + 1] - this.x[i]) * f;
    out.z = this.z[i] + (this.z[i + 1] - this.z[i]) * f;
    out.yaw = this.yaw[i] + (this.yaw[i + 1] - this.yaw[i]) * f;
    out.tx = -Math.sin(out.yaw);
    out.tz = -Math.cos(out.yaw);
    out.y = elevation(s);
    return out;
  }

  /** Nearest centre-line point around the last hint: {s, lat (+right), d}. */
  nearest(x, z, out = {}) {
    let best = Math.max(this.i0, Math.min(this.count - 2, this.hint));
    let bd = Infinity;
    const scan = (a, b) => {
      for (let gi = Math.max(this.i0, a); gi <= Math.min(this.count - 1, b); gi++) {
        const i = gi - this.i0;
        const dx = x - this.x[i];
        const dz = z - this.z[i];
        const d = dx * dx + dz * dz;
        if (d < bd) {
          bd = d;
          best = gi;
        }
      }
    };
    // Scan a window around the hint; walk on while the best keeps moving.
    for (let k = 0; k < 20; k++) {
      const prev = best;
      scan(best - 40, best + 40);
      if (best === prev && k > 0) break;
    }
    const i = best - this.i0;
    const yaw = this.yaw[i];
    const tx = -Math.sin(yaw);
    const tz = -Math.cos(yaw);
    const dx = x - this.x[i];
    const dz = z - this.z[i];
    const along = dx * tx + dz * tz;
    out.s = best * HW.step + along;
    out.lat = dx * -tz + dz * tx;
    out.d = Math.abs(out.lat);
    out.gi = best;
    return out;
  }
}

/** Near-miss pay (pure): base + speed bonus, times the combo (x1..x4). */
export function nearMissCash(kmh, combo) {
  return Math.round((15 + Math.max(0, kmh - 90) * 0.25) * Math.min(4, combo));
}

/** Distance pay per metre (pure): faster is worth more. */
export function distanceRate(speed) {
  return 0.018 * Math.max(0.4, Math.min(3.5, speed / 27.8));
}

export class HighwayMode extends TrackMode {
  constructor(game, opts) {
    super(game, opts);
    this.id = 'highway';
    this.density = Math.max(0, Math.min(1, opts.density ?? 0.5));
    this.road = new HighwayRoad(1.3);
    this.chunks = new Map();
    this.cars = [];
    this.world.ground.jumps = false;
    this.tmpP = {};
    this.near = {};
  }

  heightAt(x, z) {
    const n = this.road.nearest(x, z, this.near);
    return elevation(n.s);
  }

  typeAt() {
    return SURF.asphalt;
  }

  async build() {
    this.mats = await trackMaterials(this.game && this.game.assets);
    this.mats.rail = new THREE.MeshStandardMaterial({ color: 0xb8bec4, metalness: 0.75, roughness: 0.35, side: THREE.DoubleSide });
    this.mats.tree = new THREE.MeshStandardMaterial({ color: 0x2f5a35, roughness: 0.9, flatShading: true });
    this.mats.trunk = new THREE.MeshStandardMaterial({ color: 0x5a4030, roughness: 0.9 });
    this.mats.pole = new THREE.MeshStandardMaterial({ color: 0x7d858c, metalness: 0.5, roughness: 0.5 });
    const pine = new THREE.ConeGeometry(2.6, 8, 7);
    pine.translate(0, 6.5, 0);
    const trunk = new THREE.CylinderGeometry(0.3, 0.38, 2.6, 6);
    trunk.translate(0, 1.3, 0);
    const pole = new THREE.CylinderGeometry(0.12, 0.16, 9, 6);
    pole.translate(0, 4.5, 0);
    this.geos = { pine, trunk, pole };
    // Endless far ground under everything (follows the car).
    const far = new THREE.PlaneGeometry(6000, 6000);
    far.rotateX(-Math.PI / 2);
    const uv = far.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 6000, uv.getY(i) * 6000);
    this.farGround = new THREE.Mesh(far, this.mats.grass);
    this.farGround.receiveShadow = false;
    this.group.add(this.farGround);
    // Traffic meshes: simplified far models + full-detail near ones.
    this.types = [0, 1, 2, 3, 4, 5].filter((i) => TRAFFIC_TYPES[i]);
    this.trafficMat = new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.35, roughness: 0.42 });
    if (this.game && this.game.envMapper) {
      this.trafficMat.envMap = this.game.envMapper.envMap;
      this.game.envMapper.materials.add(this.trafficMat);
    }
    this.meshes = this.types.map((t) => {
      const far2 = buildTrafficGeometry(TRAFFIC_TYPES[t].body, TRAFFIC_TYPES[t].dims);
      const nearG = buildTrafficGeometry(TRAFFIC_TYPES[t].body, TRAFFIC_TYPES[t].dims, true);
      const mk = (geo, max) => {
        const m = new THREE.InstancedMesh(geo, this.trafficMat, max);
        m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(max * 3), 3);
        m.count = 0;
        m.frustumCulled = false;
        m.castShadow = true;
        this.group.add(m);
        return m;
      };
      return { far: mk(far2.geometry, HW.maxCars), near: nearG.geometry ? mk(nearG.geometry, 6) : null };
    });
    // The road itself is (re)built by start() for every run.
  }

  spawnPoint() {
    const p = this.road.at(30);
    const lat = LANES[2];
    return { x: p.x - p.tz * lat, z: p.z + p.tx * lat, yaw: p.yaw };
  }

  start() {
    // Fresh road from the origin every run.
    for (const c of this.chunks.values()) this.disposeChunk(c);
    this.chunks.clear();
    this.road = new HighwayRoad(1.3);
    this.pending = null;
    for (let s = 0; s < HW.ahead; s += HW.chunk) this.buildChunk(Math.floor(s / HW.chunk));
    this.cars.length = 0;
    this.pickups.clear();
    this.nextPickup = 400;
    this.dist = 0;
    this.lastS = 30;
    this.top = 0;
    this.nearMisses = 0;
    this.combo = 0;
    this.comboTimer = 0;
    this.bestCombo = 0;
    this.crashes = 0;
    this.crashCool = 0;
    this.cash = 0;
    this.distCash = 0;
    this.nearCash = 0;
    this.finished = false;
    this.populate(30, true);
    this.spawn = this.spawnPoint();
    return this.spawn;
  }

  // ---------------- scenery chunks ----------------
  /** Build a chunk completely now (first stretch of road, tests). */
  buildChunk(c) {
    if (this.chunks.has(c)) return;
    const it = this.chunkParts(c);
    while (!it.next().done);
  }

  /**
   * Build a chunk part by part (a generator: deck + markings, verges,
   * rails, trees and poles). While driving, frame() advances it one part
   * per frame so no single frame pays for a whole chunk.
   */
  *chunkParts(c) {
    const s0 = c * HW.chunk;
    const s1 = s0 + HW.chunk;
    const road = this.road;
    road.ensure(s1 + HW.step * 3);
    const g = new THREE.Group();
    const rows = [];
    for (let s = s0; s <= s1 + 1e-6; s += HW.step) rows.push(road.at(s, {}));
    const strip = (lats, mat, { yFn = null, color = null, uvLat = true } = {}) => {
      const pos = [];
      const uv = [];
      const col = [];
      const idx = [];
      rows.forEach((p, r) => {
        const rx = -p.tz;
        const rz = p.tx;
        lats.forEach((lat, k) => {
          const x = p.x + rx * lat;
          const z = p.z + rz * lat;
          pos.push(x, yFn ? yFn(p, lat, r) : p.y, z);
          uv.push(uvLat ? lat : k, s0 + r * HW.step);
          if (color) col.push(...(typeof color === 'function' ? color(r, k) : color));
        });
        if (r > 0) {
          const w = lats.length;
          const a = (r - 1) * w;
          const b = r * w;
          // Counter-clockwise from above (lat increases to the right).
          for (let k = 0; k < w - 1; k++) idx.push(a + k, a + k + 1, b + k, a + k + 1, b + k + 1, b + k);
        }
      });
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      if (color) geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
      geo.setIndex(idx);
      geo.computeVertexNormals();
      const m = new THREE.Mesh(geo, mat);
      m.receiveShadow = true;
      g.add(m);
      return m;
    };
    // Asphalt deck.
    strip([-HW.half, 0, HW.half], this.mats.asphalt, { yFn: (p) => p.y + 0.02 });
    this.group.add(g);
    this.chunks.set(c, { c, group: g });
    yield;
    // Verges: embankments rolling away to both sides.
    const verge = (sd) => {
      const lats = [10.6, 14, 20, 30, 45, 70].map((l) => l * sd);
      strip(sd > 0 ? lats : lats.slice().reverse(), this.mats.grass, {
        yFn: (p, lat) => {
          const a = Math.abs(lat);
          const bank = Math.sin(p.x * 0.013 + p.z * 0.011) * 0.5 + Math.sin(p.x * 0.031 - p.z * 0.027) * 0.3;
          return p.y - 0.4 - Math.min(1, (a - 10.6) / 12) * (2 + bank * 3) + Math.max(0, a - 30) * bank * 0.12;
        },
      });
    };
    verge(1);
    verge(-1);
    yield;
    // Lane markings: solid edge lines, dashed lane dividers (3 m dash / 12 m).
    const lineQuads = [];
    const W = [0.95, 0.95, 0.93];
    const edge = LANES[0] - HW.laneW / 2;
    for (let r = 0; r < rows.length - 1; r++) {
      const s = s0 + r * HW.step;
      for (const lat of [edge, -edge]) lineQuads.push([r, lat - 0.11, lat + 0.11]);
      if (Math.floor(s / 4) % 3 === 0) {
        for (let k = 1; k < HW.lanes; k++) {
          const lat = LANES[k] - HW.laneW / 2;
          lineQuads.push([r, lat - 0.08, lat + 0.08]);
        }
      }
    }
    {
      const pos = [];
      const col = [];
      for (const [r, a, b] of lineQuads) {
        const p = rows[r];
        const q = rows[r + 1];
        const P = (pt, lat) => [pt.x - pt.tz * lat, pt.y + 0.04, pt.z + pt.tx * lat];
        pos.push(...P(p, a), ...P(q, b), ...P(q, a), ...P(p, a), ...P(p, b), ...P(q, b));
        for (let i = 0; i < 6; i++) col.push(...W);
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
      geo.computeVertexNormals();
      g.add(new THREE.Mesh(geo, this.mats.lines));
    }
    yield;
    // Guardrails: a metal band along both sides.
    for (const sd of [-1, 1]) {
      const pos = [];
      const idx = [];
      rows.forEach((p, r) => {
        const x = p.x - p.tz * sd * HW.rail;
        const z = p.z + p.tx * sd * HW.rail;
        pos.push(x, p.y + 0.42, z, x, p.y + 0.82, z);
        if (r > 0) {
          const a = (r - 1) * 2;
          const b = r * 2;
          idx.push(a, b, a + 1, a + 1, b, b + 1);
        }
      });
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.setIndex(idx);
      geo.computeVertexNormals();
      g.add(new THREE.Mesh(geo, this.mats.rail));
    }
    yield;
    // Trees on the verges and light poles on the right.
    const rng = mulberry(c * 7919 + 13);
    const trees = [];
    for (let k = 0; k < 18; k++) {
      const r = Math.floor(rng() * (rows.length - 1));
      const p = rows[r];
      const sd = rng() < 0.5 ? -1 : 1;
      const lat = sd * (20 + rng() * 48);
      const a = Math.abs(lat);
      const bank = Math.sin(p.x * 0.013 + p.z * 0.011) * 0.5 + Math.sin(p.x * 0.031 - p.z * 0.027) * 0.3;
      const y = p.y - 0.4 - Math.min(1, (a - 10.6) / 12) * (2 + bank * 3) + Math.max(0, a - 30) * bank * 0.12;
      trees.push({ x: p.x - p.tz * lat, y, z: p.z + p.tx * lat, s: 0.8 + rng() * 0.6 });
    }
    const m4 = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const v = new THREE.Vector3();
    const sc = new THREE.Vector3();
    for (const [geo, mat] of [[this.geos.pine, this.mats.tree], [this.geos.trunk, this.mats.trunk]]) {
      const im = new THREE.InstancedMesh(geo, mat, trees.length);
      trees.forEach((t, i) => im.setMatrixAt(i, m4.compose(v.set(t.x, t.y, t.z), q, sc.set(t.s, t.s, t.s))));
      im.castShadow = true;
      im.computeBoundingSphere();
      g.add(im);
    }
    const poles = new THREE.InstancedMesh(this.geos.pole, this.mats.pole, 4);
    for (let k = 0; k < 4; k++) {
      const p = rows[k * 10];
      poles.setMatrixAt(k, m4.makeTranslation(p.x - p.tz * (HW.rail + 0.8), p.y, p.z + p.tx * (HW.rail + 0.8)));
    }
    poles.computeBoundingSphere();
    g.add(poles);
    // Overhead sign every 1.6 km.
    if (c % 10 === 5 && typeof document !== 'undefined') g.add(this.signGantry(rows[20], Math.round((s0 + 80) / 1000)));
  }

  signGantry(p, km) {
    const g = new THREE.Group();
    const post = new THREE.MeshStandardMaterial({ color: 0x5d646b, metalness: 0.6, roughness: 0.4 });
    for (const sd of [-1, 1]) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(0.4, 7.5, 0.4), post);
      m.position.set(sd * (HW.rail + 0.6), 3.75, 0);
      g.add(m);
    }
    const beam = new THREE.Mesh(new THREE.BoxGeometry(HW.rail * 2 + 1.6, 0.5, 0.5), post);
    beam.position.y = 7.3;
    g.add(beam);
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 160;
    const x = c.getContext('2d');
    x.fillStyle = '#0f6b3a';
    x.fillRect(0, 0, 512, 160);
    x.strokeStyle = '#fff';
    x.lineWidth = 6;
    x.strokeRect(8, 8, 496, 144);
    x.fillStyle = '#fff';
    x.font = 'bold 54px sans-serif';
    x.textAlign = 'center';
    x.fillText('SOLACE BAY', 256, 72);
    x.font = 'bold 40px sans-serif';
    x.fillText(`${km} km behind you`, 256, 128);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(9, 2.8), new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide }));
    sign.position.set(0, 7.3, 0.3);
    g.add(sign);
    g.position.set(p.x, p.y, p.z);
    g.rotation.y = p.yaw;
    return g;
  }

  disposeChunk(ch) {
    this.group.remove(ch.group);
    ch.group.traverse((o) => {
      if (o.geometry && !Object.values(this.geos).includes(o.geometry)) o.geometry.dispose();
      if (o.material && o.material.map) {
        o.material.map.dispose();
        o.material.dispose();
      }
    });
  }

  /** Streaming: called every frame with the camera position. */
  frame() {
    const sP = this.lastS || 0;
    const want = Math.floor((sP + HW.ahead) / HW.chunk);
    const first = Math.floor(Math.max(0, sP - HW.behind) / HW.chunk);
    // One chunk part per frame (no hitch), nearest chunk first.
    if (this.pending) {
      if (this.pending.next().done) this.pending = null;
    } else {
      for (let c = first; c <= want; c++) {
        if (!this.chunks.has(c)) {
          this.pending = this.chunkParts(c);
          if (this.pending.next().done) this.pending = null;
          break;
        }
      }
    }
    for (const [c, ch] of this.chunks) {
      if (c < first) {
        this.disposeChunk(ch);
        this.chunks.delete(c);
      }
    }
    this.road.prune(Math.max(0, first * HW.chunk - HW.step * 4));
  }

  // ---------------- traffic ----------------
  populate(sP, initial = false) {
    const target = Math.round(this.density * HW.maxCars);
    let guard = 0;
    while (this.cars.length < target && guard++ < 60) {
      const s = initial ? sP + 70 + Math.random() * 850 : sP + 550 + Math.random() * 350;
      const lane = Math.floor(Math.random() * HW.lanes);
      if (this.cars.some((c) => c.lane === lane && Math.abs(c.s - s) < 30)) continue;
      const t = this.types[Math.floor(Math.random() * this.types.length)];
      // Left lanes are faster (lane 0 is the leftmost): ~130 down to ~90 km/h.
      const v = (36 - lane * 3.6) * (0.85 + Math.random() * 0.25);
      this.cars.push({
        s, lane, lat: LANES[lane], tgt: LANES[lane], v, vWant: v, t, ti: this.types.indexOf(t),
        color: PAINTS[Math.floor(Math.random() * PAINTS.length)], dims: TRAFFIC_TYPES[t].dims, rel: null, hit: false, x: 0, z: 0, yaw: 0,
      });
    }
  }

  stepTraffic(dt, sP) {
    const cars = this.cars;
    // Despawn far behind / far ahead.
    for (let i = cars.length - 1; i >= 0; i--) {
      const c = cars[i];
      if (c.s < sP - 220 || c.s > sP + 1100) cars.splice(i, 1);
    }
    if (Math.random() < dt * 3) this.populate(sP);
    for (const c of cars) {
      // Car following within the lane (and the lane being merged into).
      let lead = null;
      for (const o of cars) {
        if (o === c || o.s <= c.s) continue;
        if (Math.abs(o.lat - c.lat) > 2.6 && Math.abs(o.lat - c.tgt) > 2.6) continue;
        if (!lead || o.s < lead.s) lead = o;
      }
      let want = c.vWant;
      if (lead) {
        const gap = lead.s - c.s - (lead.dims.length + c.dims.length) / 2;
        const safe = 8 + c.v * 1.1;
        if (gap < safe) {
          want = Math.min(want, lead.v * (gap / safe));
          // Try to change lanes around the slower car.
          if (c.lat === c.tgt && gap < safe * 0.8 && Math.random() < dt * 1.5) {
            const opts = [c.lane - 1, c.lane + 1].filter((l) => l >= 0 && l < HW.lanes);
            for (const l of opts) {
              const lat = LANES[l];
              if (!cars.some((o) => o !== c && Math.abs(o.lat - lat) < 2 && Math.abs(o.s - c.s) < 25)) {
                c.lane = l;
                c.tgt = lat;
                break;
              }
            }
          }
        }
      }
      c.v += Math.max(-8 * dt, Math.min(3 * dt, want - c.v));
      c.v = Math.max(0, c.v);
      c.s += c.v * dt;
      const dl = c.tgt - c.lat;
      c.lat += Math.sign(dl) * Math.min(Math.abs(dl), dt * 1.6);
      const p = this.road.at(c.s, this.tmpP);
      c.x = p.x - p.tz * c.lat;
      c.z = p.z + p.tx * c.lat;
      c.y = p.y;
      c.yaw = p.yaw - (dl !== 0 ? Math.sign(dl) * 0.06 : 0);
    }
  }

  renderTraffic(cam) {
    const counts = this.meshes.map(() => 0);
    const nearCounts = this.meshes.map(() => 0);
    const m4 = this.m4 || (this.m4 = new THREE.Matrix4());
    const q = this.q || (this.q = new THREE.Quaternion());
    const v = this.v3 || (this.v3 = new THREE.Vector3());
    const one = new THREE.Vector3(1, 1, 1);
    const col = this.col || (this.col = new THREE.Color());
    const up = new THREE.Vector3(0, 1, 0);
    for (const c of this.cars) {
      const M = this.meshes[c.ti];
      const near = M.near && cam && nearCounts[c.ti] < 6 && (c.x - cam.x) ** 2 + (c.z - cam.z) ** 2 < 45 * 45;
      const mesh = near ? M.near : M.far;
      const i = near ? nearCounts[c.ti]++ : counts[c.ti]++;
      q.setFromAxisAngle(up, c.yaw);
      m4.compose(v.set(c.x, (c.y || 0) + 0.12, c.z), q, one);
      mesh.setMatrixAt(i, m4);
      mesh.setColorAt(i, col.setHex(TRAFFIC_TYPES[c.t].taxi ? 0xf2c230 : c.color));
    }
    this.meshes.forEach((M, k) => {
      for (const [mesh, n] of [[M.far, counts[k]], [M.near, nearCounts[k]]]) {
        if (!mesh) continue;
        mesh.count = n;
        mesh.instanceMatrix.needsUpdate = true;
        mesh.instanceColor.needsUpdate = true;
      }
    });
  }

  // ---------------- physics hooks ----------------
  collide(ph) {
    let impact = 0;
    // Guardrails: keep the car between the rails.
    const n = this.road.nearest(ph.x, ph.z, this.near);
    const limit = HW.rail - ph.halfW - 0.15;
    if (Math.abs(n.lat) > limit) {
      const p = this.road.at(n.s, this.tmpP);
      const sd = Math.sign(n.lat);
      const rx = -p.tz * sd;
      const rz = p.tx * sd;
      const over = Math.abs(n.lat) - limit;
      ph.x -= rx * over;
      ph.z -= rz * over;
      impact = Math.max(impact, respond(ph, -rx, -rz, ph.x + rx * ph.halfW, ph.z + rz * ph.halfW, 0.1, 0.25));
    }
    // Traffic.
    for (const c of this.cars) {
      const dx = c.x - ph.x;
      const dz = c.z - ph.z;
      if (dx * dx + dz * dz > 64) continue;
      const body = { x: c.x, z: c.z, yaw: c.yaw, halfL: c.dims.length / 2, halfW: c.dims.width / 2 };
      const hit = obbVsObb(ph, body);
      if (!hit) continue;
      // Normal points from the traffic car towards the player.
      let nx = hit.nx;
      let nz = hit.nz;
      if (nx * (ph.x - c.x) + nz * (ph.z - c.z) < 0) {
        nx = -nx;
        nz = -nz;
      }
      ph.x += nx * hit.depth;
      ph.z += nz * hit.depth;
      // The traffic car moves along the road at c.v: respond in its frame.
      const p = this.road.at(c.s, this.tmpP);
      const cvx = p.tx * c.v;
      const cvz = p.tz * c.v;
      ph.vx -= cvx;
      ph.vz -= cvz;
      const imp = respond(ph, nx, nz, (ph.x + c.x) / 2, (ph.z + c.z) / 2, 0.2, 0.3);
      ph.vx += cvx;
      ph.vz += cvz;
      // A bump slows the traffic car once (not every physics step while
      // touching, which would stop it dead); it speeds back up afterwards.
      if (!(c.bumpUntil > this.time)) c.v = Math.max(c.v * 0.8, c.vWant * 0.5);
      c.bumpUntil = this.time + 0.6;
      c.hit = true;
      impact = Math.max(impact, imp);
    }
    return impact;
  }

  // ---------------- per frame ----------------
  update(dt, ctx) {
    const p = ctx.p;
    const n = this.road.nearest(p.x, p.z, this.near);
    this.road.hint = n.gi;
    const sP = n.s;
    const ds = sP - (this.lastS ?? sP);
    this.lastS = sP;
    const kmh = p.speed * 3.6;
    this.top = Math.max(this.top, kmh);
    if (ds > 0 && ds < 40) {
      this.dist += ds;
      const c = ds * distanceRate(p.speed);
      this.distCash += c;
      this.cash += c;
    }
    this.road.ensure(sP + HW.ahead + HW.chunk * 2);
    this.stepTraffic(dt, sP);
    this.renderTraffic(this.game ? this.game.camera.position : null);
    // Near misses: a car changes from ahead to behind (or back) with a small gap.
    this.comboTimer -= dt;
    if (this.comboTimer <= 0) this.combo = 0;
    for (const c of this.cars) {
      const rel = c.s - sP;
      if (c.rel !== null && Math.sign(rel) !== Math.sign(c.rel) && Math.abs(rel) < 6) {
        const gap = Math.abs(c.lat - n.lat) - (c.dims.width / 2 + p.halfW);
        if (!c.hit && gap > -0.1 && gap < 1.1 && kmh > 90) {
          this.combo = Math.min(4, this.combo + 1);
          this.comboTimer = 4;
          this.bestCombo = Math.max(this.bestCombo, this.combo);
          const cash = nearMissCash(kmh, this.combo);
          this.cash += cash;
          this.nearCash += cash;
          this.nearMisses++;
          ctx.events.push({ type: 'nearMiss', text: `NEAR MISS${this.combo > 1 ? ' x' + this.combo : ''}  +$${cash}` });
        }
      }
      c.rel = rel;
    }
    // Heavy crashes count against the run.
    this.crashCool -= dt;
    if (ctx.ev.impact > HW.crashImpact && this.crashCool <= 0) {
      this.crashCool = 1.5;
      this.crashes++;
      this.combo = 0;
      ctx.events.push({ type: 'toast', text: this.crashes >= HW.crashes ? 'WRECKED' : `CRASH ${this.crashes}/${HW.crashes}`, tone: 'bad' });
      if (this.crashes >= HW.crashes) this.finished = true;
    }
    // Nitro canisters every ~600 m.
    if (sP + 700 > this.nextPickup) {
      const pp = this.road.at(this.nextPickup, this.tmpP);
      const lat = LANES[Math.floor(Math.random() * HW.lanes)];
      this.pickups.add(pp.x - pp.tz * lat, pp.z + pp.tx * lat, pp.y, { respawn: false });
      this.nextPickup += 550 + Math.random() * 200;
    }
    this.pickups.items = this.pickups.items.filter((it) => {
      const k = this.road.nearest(it.x, it.z, {});
      return k.s > sP - 100;
    });
    if (this.pickups.update(dt, p.x, elevation(sP), p.z)) ctx.events.push({ type: 'nitro' });
    // Far ground follows the car; floating origin far from (0,0).
    this.farGround.position.set(p.x, elevation(sP) - 6, p.z);
    if (Math.abs(p.x) > HW.rebase || Math.abs(p.z) > HW.rebase) this.rebase(-Math.round(p.x), -Math.round(p.z), ctx);
  }

  rebase(dx, dz, ctx) {
    this.road.shift(dx, dz);
    for (const ch of this.chunks.values()) {
      ch.group.position.x += dx;
      ch.group.position.z += dz;
    }
    this.pickups.shift(dx, dz);
    for (const c of this.cars) {
      c.x += dx;
      c.z += dz;
    }
    ctx.events.push({ type: 'shift', dx, dz });
  }

  panel() {
    const crash = '●'.repeat(HW.crashes - this.crashes) + '○'.repeat(this.crashes);
    return `<div class="mp-row"><span>Distance</span><b>${(this.dist / 1000).toFixed(2)} km</b></div>
      <div class="mp-row"><span>Earned</span><b>$${Math.round(this.cash).toLocaleString('en-US')}</b></div>
      <div class="mp-row"><span>Near misses</span><b>${this.nearMisses}${this.combo > 1 ? ` <span class="mp-mult">x${this.combo}</span>` : ''}</b></div>
      <div class="mp-row"><span>Car</span><b>${crash}</b></div>`;
  }

  result() {
    return {
      title: 'Endless Highway',
      rows: [['Distance', `${(this.dist / 1000).toFixed(2)} km`], ['Top speed', `${Math.round(this.top)} km/h`], ['Near misses', String(this.nearMisses)],
        ['Best combo', `x${this.bestCombo}`], ['Distance pay', `$${Math.round(this.distCash)}`], ['Near-miss pay', `$${Math.round(this.nearCash)}`], ['Time', fmtTime(this.time)]],
      cash: Math.round(this.cash),
      record: { key: 'highway', dist: Math.round(this.dist), cash: Math.round(this.cash) },
    };
  }

  dispose() {
    for (const ch of this.chunks.values()) this.disposeChunk(ch);
    this.chunks.clear();
    if (this.game && this.game.envMapper) this.game.envMapper.materials.delete(this.trafficMat);
    super.dispose();
  }
}

const PAINTS = [0xeeeeee, 0x1a1a1c, 0x9da2a8, 0x5d6168, 0x8c1c1c, 0x1d3c78, 0x23402e, 0xc9b99a, 0xd9d4c7, 0x3a5f8a];

function mulberry(a) {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
