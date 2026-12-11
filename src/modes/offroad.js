// OFFROAD TRACK: a ~1.9 km dirt loop through procedural hills. Two laps,
// seven checkpoints, kicker jumps and whoops. Packed dirt has less grip and
// more rolling drag, the ground chatters the suspension and the tyres throw
// dust. Leave the course and you are put back at the last checkpoint.
import * as THREE from 'three';
import { TrackMode, fmtTime } from './mode.js';
import { CollisionWorld } from '../world/collision.js';
import { SURF } from '../world/ground.js';
import { TrackPath, ribbonGeometry, terrainTiles, trackMaterials, gateMesh, fbm, noise2 } from './track.js';

export const OFFROAD = {
  half: 6, // dirt road half-width
  blend: 12, // metres over which the terrain blends into the road
  laps: 2,
  checkpoints: 7,
  outOfBounds: 42,
};

export const OFFROAD_POINTS = [
  [0, 0], [0, -180], [60, -320], [200, -380], [340, -330], [420, -200], [380, -60],
  [440, 80], [380, 220], [220, 260], [120, 200], [60, 120],
].map(([x, z]) => ({ x, z }));

/** Hills: broad rolling terrain plus smaller undulations (metres). */
export function terrain(x, z) {
  return 36 * fbm(x / 260 + 11, z / 260 + 5, 3) + 6 * fbm(x / 55, z / 55, 9) - 22;
}

/** Medal times for a track length (s): gold at ~83 km/h average. */
export function medalTimes(length, laps = OFFROAD.laps) {
  const gold = Math.round((length * laps) / 23);
  return { gold, silver: Math.round(gold * 1.15), bronze: Math.round(gold * 1.35) };
}

/** Pure lap / checkpoint progress (unit-tested). */
export class LapCounter {
  constructor(length, checkpoints, laps) {
    this.length = length;
    this.cps = Array.from({ length: checkpoints }, (_, i) => ((i + 1) * length) / (checkpoints + 1));
    this.laps = laps;
    this.reset();
  }

  reset() {
    this.lap = 0;
    this.next = 0; // index of the next checkpoint; cps.length = the finish line
    this.lastS = null;
    this.done = false;
    this.lapTimes = [];
    this.lapStart = 0;
  }

  /** @returns {null | {type:'checkpoint', index} | {type:'lap', lap} | {type:'finish'}} */
  update(s, onTrack, t) {
    const prev = this.lastS;
    this.lastS = s;
    if (prev === null || !onTrack || this.done) return null;
    const L = this.length;
    // Crossed a position c going forward between prev and s (with wrap)?
    const crossed = (c) => {
      let a = prev;
      let b = s;
      if (b < a - L / 2) b += L; // wrapped forward through 0
      if (a > b) return false;
      if (b - a > 60) return false; // teleports / reversing
      const cc = c < a - L / 2 ? c + L : c;
      return a < cc && b >= cc;
    };
    if (this.next < this.cps.length) {
      if (crossed(this.cps[this.next])) {
        this.next++;
        return { type: 'checkpoint', index: this.next };
      }
      return null;
    }
    if (crossed(0) || crossed(L)) {
      this.lap++;
      this.lapTimes.push(t - this.lapStart);
      this.lapStart = t;
      this.next = 0;
      if (this.lap >= this.laps) {
        this.done = true;
        return { type: 'finish' };
      }
      return { type: 'lap', lap: this.lap };
    }
    return null;
  }
}

export class OffroadMode extends TrackMode {
  constructor(game, opts) {
    super(game, opts);
    this.id = 'offroad';
    this.path = new TrackPath(OFFROAD_POINTS, { closed: true, step: 2 });
    this.laps = new LapCounter(this.path.length, OFFROAD.checkpoints, OFFROAD.laps);
    this.medals = medalTimes(this.path.length);
    this.prepareRoad();
    this.phase = 'countdown';
    this.world.ground.suspension = { k: 38, c: 4.5, heave: 48, heaveC: 5 };
  }

  /** Road height per path sample: smoothed terrain, flats for jumps, whoops. */
  prepareRoad() {
    const P = this.path;
    const n = P.n;
    let y = new Float32Array(n);
    for (let i = 0; i < n; i++) y[i] = terrain(P.x[i], P.z[i]);
    const smooth = (src, w) => {
      const out = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        let sum = 0;
        for (let k = -w; k <= w; k++) sum += src[P.idx(i + k)];
        out[i] = sum / (2 * w + 1);
      }
      return out;
    };
    y = smooth(smooth(y, 14), 10);
    // Jump sites: the three straightest stretches (heading change over the
    // run-up and landing), well apart, away from the finish and the whoops.
    this.whoops = [[0.26, 0.32], [0.58, 0.63]].map(([a, b]) => [a * P.length, b * P.length]);
    const yAt = (s) => y[P.idx(Math.round(s / P.step))];
    // Kickers on the straightest stretches (clear of the whoops and the
    // finish); checkpoints in a jump's run-up or landing move past it, so
    // nobody flies into a banner.
    const blocked = [...this.whoops.map(([a, b]) => [a - 60, b + 60]), [P.length - 140, P.length]];
    this.jumpS = pickJumpSites(P, blocked, 3, (s) => Math.abs(yAt(s + 50) - yAt(s - 40)) / 90);
    this.laps.cps = this.laps.cps.map((c) => {
      const js = this.jumpS.find((j) => c > j - 140 && c < j + 40);
      return js === undefined ? c : js + 45;
    }).sort((a, b) => a - b);
    for (const js of this.jumpS) {
      const i0 = Math.round(js / P.step);
      const h = y[P.idx(i0)];
      for (let k = -22; k <= 34; k++) {
        const i = P.idx(i0 + k);
        // Flat from 24 m before to 48 m after the ramp foot, blended over 20 m.
        const edge = k < -12 ? (k + 22) / 10 : k > 24 ? (34 - k) / 10 : 1;
        y[i] = y[i] + (h - y[i]) * Math.max(0, Math.min(1, edge));
      }
    }
    this.roadY = y;
  }

  whoop(s) {
    for (const [a, b] of this.whoops) {
      if (s > a && s < b) {
        const fade = Math.min(1, (s - a) / 10, (b - s) / 10);
        return 0.32 * fade * Math.max(0, Math.sin((s - a) * Math.PI * 2 / 9));
      }
    }
    return 0;
  }

  roadHeight(n) {
    const P = this.path;
    const i = n.i;
    const j = P.idx(i + 1);
    const f = Math.max(0, Math.min(1, n.s / P.step - i));
    return this.roadY[i] + (this.roadY[j] - this.roadY[i]) * (Number.isFinite(f) ? f : 0) + this.whoop(n.s);
  }

  baseHeight(x, z) {
    const n = this.path.nearest(x, z, OFFROAD.half + OFFROAD.blend + 8);
    if (n.d === Infinity) return terrain(x, z);
    const road = this.roadHeight(n);
    if (n.d <= OFFROAD.half) return road;
    const t = Math.min(1, (n.d - OFFROAD.half) / OFFROAD.blend);
    const sm = t * t * (3 - 2 * t);
    return road + (terrain(x, z) - road) * sm;
  }

  heightAt(x, z) {
    return this.baseHeight(x, z) + this.ramps.heightAt(x, z);
  }

  typeAt(x, z) {
    const n = this.path.nearest(x, z, 20);
    return n.d <= OFFROAD.half + 0.5 ? SURF.dirt : SURF.grass;
  }

  roughness(x, z) {
    const n = this.path.nearest(x, z, 20);
    return n.d <= OFFROAD.half + 0.5 ? 0.45 : 0.85;
  }

  async build() {
    const g = this.group;
    const P = this.path;
    const mats = await trackMaterials(this.game && this.game.assets);
    let x0 = Infinity; let x1 = -Infinity; let z0 = Infinity; let z1 = -Infinity;
    for (let i = 0; i < P.n; i++) {
      x0 = Math.min(x0, P.x[i]); x1 = Math.max(x1, P.x[i]);
      z0 = Math.min(z0, P.z[i]); z1 = Math.max(z1, P.z[i]);
    }
    const M = 260;
    const B = { x0: Math.floor((x0 - M) / 10) * 10, x1: Math.ceil((x1 + M) / 10) * 10, z0: Math.floor((z0 - M) / 10) * 10, z1: Math.ceil((z1 + M) / 10) * 10 };
    this.bounds = B;
    // Terrain grid points near the road are pushed under the dirt ribbon
    // (a 6 m grid would otherwise poke through the road in cuttings).
    const RIB = OFFROAD.half + 4;
    g.add(terrainTiles({ ...B, cell: 6, tile: 150, material: mats.grass,
      heightFn: (x, z) => this.baseHeight(x, z) - (P.nearest(x, z, RIB + 8).d < RIB + 6 ? 1.2 : 0.05) }));
    const road = new THREE.Mesh(ribbonGeometry(P, { lat0: -RIB, lat1: RIB, cols: 10, yOff: 0.04, heightFn: (x, z) => this.baseHeight(x, z) }), mats.dirt);
    road.receiveShadow = true;
    g.add(road);
    // Jumps: kicker ramps at the flattened sites.
    for (const js of this.jumpS) {
      const p = P.at(js);
      this.ramps.add({ x: p.x, z: p.z, yaw: p.yaw, w: 7, h: 1.6, up: 9, top: 1.8, down: 4, baseY: this.baseHeight(p.x, p.z) });
    }
    // Gates: start/finish (checkered) and checkpoints.
    g.add(lift(gateMesh(P, 0, OFFROAD.half * 2 + 3, { label: 'FINISH', checker: true }), this, P, 0));
    this.laps.cps.forEach((s, i) => g.add(lift(gateMesh(P, s, OFFROAD.half * 2 + 3, { color: 0xffb454, label: `CHECKPOINT ${i + 1}` }), this, P, s)));
    // Rocks and pines off the track (collidable near it).
    const rng = mulberry(77);
    const rocks = [];
    const trees = [];
    for (let k = 0; k < 900; k++) {
      const x = B.x0 + rng() * (B.x1 - B.x0);
      const z = B.z0 + rng() * (B.z1 - B.z0);
      const n = P.nearest(x, z, 40);
      if (n.d < OFFROAD.half + 9) continue;
      const dense = noise2(x / 80, z / 80, 4);
      if (dense > 0.55) trees.push({ x, z, s: 0.8 + rng() * 0.7 });
      else if (dense < 0.25 && rng() < 0.5) rocks.push({ x, z, s: 0.6 + rng() * 1.6 });
    }
    const rockMesh = instanced(new THREE.DodecahedronGeometry(1.1, 0), new THREE.MeshStandardMaterial({ color: 0x8a8378, roughness: 0.95, flatShading: true }), rocks, (r, m4) => {
      m4.compose(new THREE.Vector3(r.x, this.baseHeight(r.x, r.z) + 0.3 * r.s, r.z), new THREE.Quaternion().setFromEuler(new THREE.Euler(r.s, r.x, r.z)), new THREE.Vector3(r.s * 1.2, r.s * 0.8, r.s));
    });
    g.add(rockMesh);
    const pine = new THREE.ConeGeometry(2.4, 7.5, 7);
    pine.translate(0, 6.2, 0);
    const trunk = new THREE.CylinderGeometry(0.28, 0.36, 2.6, 6);
    trunk.translate(0, 1.3, 0);
    const placeTree = (t, m4) => m4.compose(new THREE.Vector3(t.x, this.baseHeight(t.x, t.z) - 0.1, t.z), new THREE.Quaternion(), new THREE.Vector3(t.s, t.s, t.s));
    g.add(instanced(pine, new THREE.MeshStandardMaterial({ color: 0x2f5a35, roughness: 0.9, flatShading: true }), trees, placeTree));
    g.add(instanced(trunk, new THREE.MeshStandardMaterial({ color: 0x5a4030, roughness: 0.9 }), trees, placeTree));
    const circles = [];
    for (const r of rocks) if (P.nearest(r.x, r.z, 30).d < 30) circles.push({ x: r.x, z: r.z, r: 1.0 * r.s });
    for (const t of trees) if (P.nearest(t.x, t.z, 30).d < 30) circles.push({ x: t.x, z: t.z, r: 0.45 * t.s });
    this.collision = new CollisionWorld([], circles);
    // Nitro canisters along the loop.
    for (const f of [0.08, 0.35, 0.55, 0.82]) {
      const p = P.at(f * P.length);
      this.pickups.add(p.x, p.z, this.baseHeight(p.x, p.z));
    }
    const sp = P.at(P.length - 14);
    this.spawn = { x: sp.x, z: sp.z, yaw: sp.yaw };
  }

  start() {
    this.laps.reset();
    this.phase = 'countdown';
    this.count = 3.5;
    this.lastBeep = 4;
    this.raceTime = 0;
    this.finished = false;
    this.cash = 0;
    this.offTime = 0;
    this.lastCp = { ...this.spawn };
    return this.spawn;
  }

  holdInput() {
    return this.phase === 'countdown';
  }

  update(dt, ctx) {
    const p = ctx.p;
    if (this.phase === 'countdown') {
      this.count -= dt;
      const c = Math.ceil(this.count);
      if (c < this.lastBeep && c > 0) {
        this.lastBeep = c;
        ctx.events.push({ type: 'beep' });
      }
      if (this.count <= 0) {
        this.phase = 'run';
        ctx.events.push({ type: 'go' });
      }
      return;
    }
    if (this.phase !== 'run') return;
    this.raceTime += dt;
    const n = this.path.nearest(p.x, p.z, 60);
    const onTrack = n.d < OFFROAD.half + 18;
    const ev = this.laps.update(n.s, onTrack, this.raceTime);
    if (ev) {
      if (ev.type === 'checkpoint') {
        const cp = this.path.at(this.laps.cps[ev.index - 1]);
        this.lastCp = { x: cp.x, z: cp.z, yaw: cp.yaw };
        ctx.events.push({ type: 'checkpoint', text: `CHECKPOINT ${ev.index}/${this.laps.cps.length}  ${fmtTime(this.raceTime)}` });
      } else if (ev.type === 'lap') {
        const st = this.path.at(1);
        this.lastCp = { x: st.x, z: st.z, yaw: st.yaw };
        ctx.events.push({ type: 'checkpoint', text: `LAP ${ev.lap + 1}/${OFFROAD.laps}  ${fmtTime(this.laps.lapTimes[ev.lap - 1])}` });
      } else if (ev.type === 'finish') {
        this.phase = 'over';
        this.finished = true;
        const t = this.raceTime;
        this.medal = t <= this.medals.gold ? 'gold' : t <= this.medals.silver ? 'silver' : t <= this.medals.bronze ? 'bronze' : null;
        this.cash += 600 + ({ gold: 900, silver: 500, bronze: 250 }[this.medal] || 0);
        ctx.events.push({ type: 'toast', text: `FINISH  ${fmtTime(t)}${this.medal ? '  ' + this.medal.toUpperCase() : ''}`, tone: 'gold' });
      }
    }
    // Off the course for a while (or far away): back to the last checkpoint.
    if (n.d > OFFROAD.outOfBounds) this.offTime += dt;
    else this.offTime = 0;
    if (this.offTime > 1.5) {
      this.offTime = 0;
      this.laps.lastS = null;
      ctx.events.push({ type: 'reset', ...this.lastCp, text: 'Back on track' });
    }
    if (this.pickups.update(dt, p.x, ctx.player.groundY, p.z)) ctx.events.push({ type: 'nitro' });
  }

  panel() {
    if (this.phase === 'countdown') return `<b class="mp-big">${Math.max(1, Math.ceil(this.count))}</b><span>Engines... go on green</span>`;
    const L = this.laps;
    return `<div class="mp-row"><span>Time</span><b>${fmtTime(this.raceTime)}</b></div>
      <div class="mp-row"><span>Lap</span><b>${Math.min(L.lap + 1, OFFROAD.laps)}/${OFFROAD.laps}</b></div>
      <div class="mp-row"><span>Checkpoint</span><b>${Math.min(L.next, L.cps.length)}/${L.cps.length}</b></div>
      <div class="mp-row"><span>Gold</span><b>${fmtTime(this.medals.gold)}</b></div>`;
  }

  result() {
    const L = this.laps;
    return {
      title: 'Offroad Track',
      rows: [['Time', fmtTime(this.raceTime)], ['Medal', this.medal ? this.medal[0].toUpperCase() + this.medal.slice(1) : 'None'],
        ...L.lapTimes.map((t, i) => [`Lap ${i + 1}`, fmtTime(t)]), ['Gold / Silver / Bronze', `${fmtTime(this.medals.gold)} / ${fmtTime(this.medals.silver)} / ${fmtTime(this.medals.bronze)}`]],
      cash: this.cash,
      record: { key: 'offroad', time: this.raceTime },
    };
  }
}

/** Straightest stretches for kicker jumps (pure; unit-tested). */
export function pickJumpSites(P, blocked = [], count = 3, slopeFn = () => 0) {
  const turn = (s) => {
    const a = P.at(s - 40);
    const b = P.at(s + 50);
    return Math.abs(Math.atan2(a.tx * b.tz - a.tz * b.tx, a.tx * b.tx + a.tz * b.tz));
  };
  const cands = [];
  for (let s = 160; s < P.length - 160; s += 10) {
    if (blocked.some(([a, b]) => s > a && s < b)) continue; // whoops and gate zones
    cands.push({ s, t: turn(s) + slopeFn(s) * 4 });
  }
  cands.sort((a, b) => a.t - b.t);
  const picked = [];
  for (const c of cands) {
    if (picked.every((p) => Math.abs(p.s - c.s) > 300)) picked.push(c);
    if (picked.length === count) break;
  }
  return picked.map((p) => p.s).sort((a, b) => a - b);
}

function lift(gate, mode, P, s) {
  const p = P.at(s);
  gate.position.y = mode.baseHeight(p.x, p.z);
  return gate;
}

function instanced(geo, mat, items, place) {
  const mesh = new THREE.InstancedMesh(geo, mat, Math.max(1, items.length));
  const m4 = new THREE.Matrix4();
  items.forEach((it, i) => {
    place(it, m4);
    mesh.setMatrixAt(i, m4);
  });
  mesh.count = items.length;
  mesh.castShadow = true;
  mesh.computeBoundingSphere();
  return mesh;
}

function mulberry(a) {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
