// DRIFT CUTS: a wide circuit full of tight corners ("cuts") lined with tyre
// walls. 90-second session; drift score with a combo multiplier that grows
// the longer you keep sliding, kept alive if you link drifts quickly.
import * as THREE from 'three';
import { TrackMode } from './mode.js';
import { CollisionWorld } from '../world/collision.js';
import { SURF } from '../world/ground.js';
import { TrackPath, ribbonGeometry, trackMaterials, tyreBarriers, gateMesh } from './track.js';

export const DRIFT = {
  session: 90, // seconds
  half: 8, // road half-width (m)
  wall: 10.6, // tyre wall offset from the centre line
  minSpeed: 8, // m/s
  minAngle: 0.21, // rad (~12°) of body slip
  maxAngle: 1.6, // beyond this it's a spin, not a drift
  grace: 1.5, // seconds to link the next drift and keep the combo
  multEvery: 2.5, // seconds of drifting per multiplier step
  maxMult: 8,
  cashPerPoint: 1 / 150,
};

/** Pure drift scoring with a combo multiplier (unit-tested). */
export class DriftScorer {
  constructor() {
    this.reset();
  }

  reset() {
    this.total = 0;
    this.current = 0;
    this.mult = 1;
    this.chain = 0;
    this.grace = 0;
    this.best = 0; // best single banked combo
    this.maxMult = 1;
    this.drifting = false;
  }

  /** Live value of the drift in progress. */
  get live() {
    return Math.round(this.current * this.mult);
  }

  /**
   * @param {number} dt
   * @param {{speed:number, slip:number, impact?:number}} s slip = body slip angle (rad)
   * @returns {object[]} events: {type:'mult', mult} | {type:'bank', points} | {type:'lost', points}
   */
  update(dt, s) {
    const ev = [];
    const a = Math.abs(s.slip);
    this.drifting = s.speed > DRIFT.minSpeed && a > DRIFT.minAngle && a < DRIFT.maxAngle;
    if ((s.impact || 0) > 2.5 && this.current > 0) {
      ev.push({ type: 'lost', points: this.live });
      this.current = 0;
      this.mult = 1;
      this.chain = 0;
      this.grace = 0;
      return ev;
    }
    if (this.drifting) {
      this.grace = DRIFT.grace;
      this.chain += dt;
      this.current += dt * s.speed * (0.6 + a * 2.2) * 20;
      const m = Math.min(DRIFT.maxMult, 1 + Math.floor(this.chain / DRIFT.multEvery));
      if (m > this.mult) {
        this.mult = m;
        this.maxMult = Math.max(this.maxMult, m);
        ev.push({ type: 'mult', mult: m });
      }
    } else if (this.current > 0) {
      this.grace -= dt;
      if (this.grace <= 0) ev.push(this.bank());
    }
    return ev;
  }

  bank() {
    const pts = this.live;
    this.total += pts;
    this.best = Math.max(this.best, pts);
    this.current = 0;
    this.mult = 1;
    this.chain = 0;
    this.grace = 0;
    return { type: 'bank', points: pts };
  }
}

// Closed circuit control points (metres): straights joined by hairpins,
// a sweeper and a chicane.
export const DRIFT_POINTS = [
  [0, 140], [0, 0], [14, -84], [84, -140], [168, -126], [210, -56], [168, 0], [126, 42],
  [182, 98], [238, 154], [210, 238], [126, 252], [56, 210],
].map(([x, z]) => ({ x, z }));

export class DriftMode extends TrackMode {
  constructor(game, opts) {
    super(game, opts);
    this.id = 'drift';
    this.path = new TrackPath(DRIFT_POINTS, { closed: true, step: 2 });
    this.score = new DriftScorer();
    this.phase = 'countdown';
    this.count = 3.5;
    this.left = DRIFT.session;
  }

  heightAt() {
    return 0;
  }

  typeAt(x, z) {
    const n = this.path.nearest(x, z, 40);
    if (n.d < DRIFT.half) return SURF.asphalt;
    if (n.d < DRIFT.wall + 2) return SURF.curb;
    return SURF.grass;
  }

  async build() {
    const g = this.group;
    const path = this.path;
    const mats = await trackMaterials(this.game && this.game.assets);
    // Ground: grass everywhere, concrete apron, the asphalt circuit on top.
    const ground = new THREE.PlaneGeometry(900, 900);
    ground.rotateX(-Math.PI / 2);
    const uv = ground.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 900, uv.getY(i) * 900);
    const gm = new THREE.Mesh(ground, mats.grass);
    gm.position.set(110, -0.03, 60);
    gm.receiveShadow = true;
    g.add(gm);
    const apron = new THREE.Mesh(ribbonGeometry(path, { lat0: -DRIFT.wall - 2.5, lat1: DRIFT.wall + 2.5, cols: 2, yOff: 0 }), mats.concrete);
    apron.receiveShadow = true;
    g.add(apron);
    const road = new THREE.Mesh(ribbonGeometry(path, { lat0: -DRIFT.half, lat1: DRIFT.half, cols: 2, yOff: 0.015 }), mats.asphalt);
    road.receiveShadow = true;
    g.add(road);
    // Red/white kerbs and white edge lines.
    const kerb = (side) => ribbonGeometry(path, {
      lat0: side * DRIFT.half, lat1: side * (DRIFT.half + 1.1), cols: 1, yOff: 0.03,
      color: (i) => (Math.floor(i / 2) % 2 ? [0.92, 0.92, 0.92] : [0.78, 0.1, 0.08]),
    });
    for (const sd of [-1, 1]) g.add(new THREE.Mesh(kerb(sd), mats.lines));
    const edge = (side) => ribbonGeometry(path, { lat0: side * (DRIFT.half - 0.6), lat1: side * (DRIFT.half - 0.35), cols: 1, yOff: 0.03, color: [0.95, 0.95, 0.93] });
    for (const sd of [-1, 1]) g.add(new THREE.Mesh(edge(sd), mats.lines));
    // Tyre walls on both sides, skipped where another part of the track passes close.
    const walls = [];
    const step = 3;
    for (let s = 0; s < path.length; s += step) {
      const p = path.at(s);
      const rx = -p.tz;
      const rz = p.tx;
      for (const sd of [-1, 1]) {
        const x = p.x + rx * sd * DRIFT.wall;
        const z = p.z + rz * sd * DRIFT.wall;
        const n = path.nearest(x, z, 40);
        if (n.d < DRIFT.wall - 0.5) continue; // inside another stretch of road
        walls.push({ x, z });
      }
    }
    const tyres = tyreBarriers(walls);
    g.add(tyres.mesh);
    this.collision = new CollisionWorld([], tyres.circles);
    // Start/finish gate, grandstands, light towers, apex cones.
    g.add(gateMesh(path, 10, DRIFT.half * 2, { label: 'DRIFT CUTS', checker: true }));
    const stand = new THREE.MeshStandardMaterial({ color: 0x9aa4ad, roughness: 0.8 });
    const seats = new THREE.MeshStandardMaterial({ color: 0xd8432a, roughness: 0.7 });
    for (const [x, z, ry] of [[-34, 70, 0], [96, -48, 0.4], [250, 60, -0.3]]) {
      const b = new THREE.Group();
      for (let i = 0; i < 4; i++) {
        const tier = new THREE.Mesh(new THREE.BoxGeometry(40, 1.2, 3), i % 2 ? stand : seats);
        tier.position.set(0, 0.6 + i * 1.2, i * 3);
        b.add(tier);
      }
      b.position.set(x, 0, z);
      b.rotation.y = ry;
      g.add(b);
    }
    const coneGeo = new THREE.ConeGeometry(0.32, 0.8, 10);
    const coneMat = new THREE.MeshStandardMaterial({ color: 0xff6a1a, roughness: 0.6 });
    const cones = [];
    // Cones on the inside of every sharp corner.
    for (let s = 0; s < path.length; s += 6) {
      const a = path.at(s - 6);
      const b = path.at(s + 6);
      const turn = Math.atan2(a.tx * b.tz - a.tz * b.tx, a.tx * b.tx + a.tz * b.tz);
      if (Math.abs(turn) < 0.35) continue;
      const p = path.at(s);
      const side = turn > 0 ? 1 : -1; // inside of the corner
      cones.push({ x: p.x - p.tz * side * (DRIFT.half - 1.2), z: p.z + p.tx * side * (DRIFT.half - 1.2) });
    }
    const cm = new THREE.InstancedMesh(coneGeo, coneMat, Math.max(1, cones.length));
    const m4 = new THREE.Matrix4();
    cones.forEach((c, i) => {
      m4.makeTranslation(c.x, 0.4, c.z);
      cm.setMatrixAt(i, m4);
    });
    cm.count = cones.length;
    g.add(cm);
    // Nitro canisters on the straights.
    for (const s of [60, 420, 760]) {
      const p = path.at(s);
      this.pickups.add(p.x, p.z, 0);
    }
    const sp = path.at(22);
    this.spawn = { x: sp.x, z: sp.z, yaw: sp.yaw };
  }

  start() {
    this.score.reset();
    this.phase = 'countdown';
    this.count = 3.5;
    this.left = DRIFT.session;
    this.finished = false;
    this.cash = 0;
    this.lastBeep = 4;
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
    this.left -= dt;
    const slip = Math.atan2(p.lateralSpeed, Math.max(0.5, p.forwardSpeed)) * (p.forwardSpeed < 0 ? 0 : 1);
    for (const e of this.score.update(dt, { speed: p.speed, slip, impact: ctx.ev.impact })) {
      if (e.type === 'mult') ctx.events.push({ type: 'combo' }, { type: 'toast', text: `COMBO x${e.mult}`, tone: 'gold' });
      else if (e.type === 'bank' && e.points > 0) ctx.events.push({ type: 'toast', text: `+${e.points.toLocaleString('en-US')}`, tone: 'good' });
      else if (e.type === 'lost') ctx.events.push({ type: 'toast', text: 'DRIFT LOST', tone: 'bad' });
    }
    if (this.pickups.update(dt, p.x, 0, p.z)) ctx.events.push({ type: 'nitro' });
    if (this.left <= 0) {
      this.left = 0;
      if (this.score.current > 0) this.score.bank();
      this.phase = 'over';
      this.finished = true;
      this.cash = Math.round(this.score.total * DRIFT.cashPerPoint);
      ctx.events.push({ type: 'toast', text: 'TIME!', tone: 'gold' });
    }
  }

  panel() {
    const sc = this.score;
    if (this.phase === 'countdown') return `<b class="mp-big">${Math.max(1, Math.ceil(this.count))}</b><span>Get ready to slide</span>`;
    const live = sc.current > 0 ? `<div class="mp-row"><span>Drift</span><b>${sc.live.toLocaleString('en-US')} <span class="mp-mult">x${sc.mult}</span></b></div>` : '<div class="mp-row"><span>Drift</span><b>—</b></div>';
    return `<div class="mp-row"><span>Time</span><b>${Math.ceil(this.left)} s</b></div>
      <div class="mp-score">${sc.total.toLocaleString('en-US')}</div>
      ${live}
      <div class="mp-bar"><i style="width:${sc.current > 0 ? Math.round(Math.max(0, sc.grace) / DRIFT.grace * 100) : 0}%"></i></div>`;
  }

  result() {
    const sc = this.score;
    return {
      title: 'Drift Cuts',
      rows: [['Score', sc.total.toLocaleString('en-US')], ['Best combo', sc.best.toLocaleString('en-US')], ['Highest multiplier', `x${sc.maxMult}`]],
      cash: this.cash,
      record: { key: 'drift', score: sc.total, combo: sc.best },
    };
  }
}
