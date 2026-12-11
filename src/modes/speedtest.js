// SPEED TEST: a 3 km airstrip. Launch on green, hit the highest top speed
// you can before the runway ends; 0-100 / 0-200 / 0-300 km/h are timed.
// Past the end there is a sand arrester bed and a tyre wall.
import * as THREE from 'three';
import { TrackMode, fmtTime } from './mode.js';
import { CollisionWorld } from '../world/collision.js';
import { SURF } from '../world/ground.js';
import { trackMaterials, tyreBarriers } from './track.js';

export const RUNWAY = { length: 3000, half: 30, start: 40, arrester: 320 };

/** Pure timing logic for a speed run (unit-tested). */
export class SpeedRun {
  constructor() {
    this.reset();
  }

  reset() {
    this.t = 0;
    this.started = false;
    this.top = 0;
    this.splits = { 100: null, 200: null, 300: null };
    this.distAtTop = 0;
  }

  /** @param {number} dt @param {number} kmh @param {number} dist metres from the start line */
  update(dt, kmh, dist) {
    if (!this.started) return;
    this.t += dt;
    if (kmh > this.top) {
      this.top = kmh;
      this.distAtTop = dist;
    }
    for (const k of [100, 200, 300]) if (this.splits[k] === null && kmh >= k) this.splits[k] = this.t;
  }
}

export class SpeedTestMode extends TrackMode {
  constructor(game, opts) {
    super(game, opts);
    this.id = 'speed';
    this.run = new SpeedRun();
    this.phase = 'countdown';
    this.count = 3.5;
    this.stopTimer = 0;
  }

  heightAt() {
    return 0;
  }

  typeAt(x, z) {
    const L = RUNWAY.length;
    if (Math.abs(x) < RUNWAY.half && z < RUNWAY.start + 30 && z > -L) return SURF.asphalt;
    if (Math.abs(x) < RUNWAY.half && z <= -L && z > -L - RUNWAY.arrester) return SURF.sand;
    return SURF.grass;
  }

  async build() {
    const g = this.group;
    const mats = await trackMaterials(this.game && this.game.assets);
    this.mats = mats;
    const L = RUNWAY.length;
    const H = RUNWAY.half;
    const plane = (w, d, x, z, mat, y = 0) => {
      const geo = new THREE.PlaneGeometry(w, d);
      geo.rotateX(-Math.PI / 2);
      // UVs in metres (pbr materials tile at real size).
      const uv = geo.attributes.uv;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * w, uv.getY(i) * d);
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      m.receiveShadow = true;
      g.add(m);
      return m;
    };
    // Ground: grass all around, runway, arrester bed.
    plane(1400, L + 1400, 0, -L / 2, mats.grass, -0.02);
    plane(H * 2, L + RUNWAY.start + 30, 0, -(L - RUNWAY.start - 30) / 2, mats.asphalt, 0.01);
    plane(H * 2, RUNWAY.arrester, 0, -L - RUNWAY.arrester / 2, mats.dirt, 0.015);
    // Markings: centre dashes, edge lines, threshold bars, start line, 500 m boards.
    const lines = [];
    const add = (x0, z0, x1, z1, c) => lines.push({ x0, z0, x1, z1, c });
    const W = [0.95, 0.95, 0.93];
    for (let z = 0; z > -L; z -= 60) add(-0.45, z - 30, 0.45, z, W);
    add(-H + 1, -L, -H + 1.8, RUNWAY.start, W);
    add(H - 1.8, -L, H - 1, RUNWAY.start, W);
    for (let i = -5; i <= 5; i++) if (i) add(i * 4.8 - 1.2, -L + 2, i * 4.8 + 1.2, -L + 50, W);
    add(-H + 2, -1.2, H - 2, 0, [0.95, 0.95, 0.95]); // start line
    for (let i = 0; i < 12; i++) add(-H + 2 + i * 4.67, -3.6, -H + 2 + i * 4.67 + 2.3, -1.2, i % 2 ? [0.1, 0.1, 0.1] : [0.95, 0.95, 0.95]);
    add(-H + 1, -L - 1.5, H - 1, -L, [0.85, 0.12, 0.1]); // end of runway
    g.add(linesMesh(lines, mats.lines));
    // Distance boards every 500 m on both sides.
    for (let d = 500; d < L; d += 500) {
      for (const sx of [-1, 1]) g.add(board(`${((L - d) / 1000).toFixed(1)} km`, sx * (H + 6), -d, sx));
    }
    // Runway edge lights (instanced) and a few hangars + control tower.
    const n = Math.floor(L / 60) * 2;
    const lightGeo = new THREE.CylinderGeometry(0.18, 0.22, 0.5, 6);
    const lightMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xffd9a0, emissiveIntensity: 1.2 });
    const lights = new THREE.InstancedMesh(lightGeo, lightMat, n);
    const m4 = new THREE.Matrix4();
    let k = 0;
    for (let z = 0; z > -L && k < n - 1; z -= 60) {
      for (const sx of [-1, 1]) {
        m4.makeTranslation(sx * (H + 1.5), 0.25, z);
        lights.setMatrixAt(k++, m4);
      }
    }
    lights.count = k;
    g.add(lights);
    const shed = new THREE.MeshStandardMaterial({ color: 0xd9dde2, roughness: 0.8 });
    const roof = new THREE.MeshStandardMaterial({ color: 0x8c949c, roughness: 0.6, metalness: 0.3 });
    for (let i = 0; i < 4; i++) {
      const b = new THREE.Mesh(new THREE.BoxGeometry(46, 14, 34), shed);
      b.position.set(-H - 80, 7, 60 - i * 70);
      b.castShadow = true;
      g.add(b);
      const r = new THREE.Mesh(new THREE.CylinderGeometry(17, 17, 46, 16, 1, false, 0, Math.PI), roof);
      r.rotation.z = Math.PI / 2;
      r.rotation.y = Math.PI / 2;
      r.position.set(-H - 80, 14, 60 - i * 70);
      g.add(r);
    }
    const tower = new THREE.Mesh(new THREE.CylinderGeometry(3, 4, 26, 10), shed);
    tower.position.set(H + 70, 13, -40);
    g.add(tower);
    const cab = new THREE.Mesh(new THREE.CylinderGeometry(6, 5, 5, 10), new THREE.MeshStandardMaterial({ color: 0x1c2833, metalness: 0.8, roughness: 0.1 }));
    cab.position.set(H + 70, 28, -40);
    g.add(cab);
    // Start lights gantry (red → green).
    this.lamps = [];
    const gantry = new THREE.Group();
    const post = new THREE.MeshStandardMaterial({ color: 0x24262b });
    for (const sx of [-1, 1]) {
      const p = new THREE.Mesh(new THREE.BoxGeometry(0.5, 7, 0.5), post);
      p.position.set(sx * (H - 2), 3.5, 0);
      gantry.add(p);
    }
    const beam = new THREE.Mesh(new THREE.BoxGeometry(H * 2 - 3, 0.8, 0.6), post);
    beam.position.y = 6.8;
    gantry.add(beam);
    for (let i = 0; i < 4; i++) {
      const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.42, 12, 8), new THREE.MeshStandardMaterial({ color: 0x220000, emissive: 0xff2000, emissiveIntensity: 0 }));
      lamp.position.set((i - 1.5) * 1.3, 6.8, 0.45);
      gantry.add(lamp);
      this.lamps.push(lamp);
    }
    gantry.position.z = -6;
    g.add(gantry);
    // Tyre wall past the arrester bed.
    const wall = [];
    for (let x = -H - 4; x <= H + 4; x += 1.25) wall.push({ x, z: -L - RUNWAY.arrester - 4 });
    const tyres = tyreBarriers(wall);
    g.add(tyres.mesh);
    this.collision = new CollisionWorld([], tyres.circles);
    // A couple of nitro canisters on the first kilometre.
    for (const z of [-400, -900]) this.pickups.add(0, z, 0, { respawn: false });
    this.spawn = { x: 0, z: 8, yaw: 0 };
  }

  start() {
    this.run.reset();
    this.phase = 'countdown';
    this.count = 3.5;
    this.stopTimer = 0;
    this.finished = false;
    this.cash = 0;
    this.pickups.items.forEach((it) => { it.active = true; });
    return this.spawn;
  }

  /** Before GO the car is held on the brakes. */
  holdInput() {
    return this.phase === 'countdown';
  }

  update(dt, ctx) {
    const p = ctx.p;
    const kmh = p.speed * 3.6;
    const dist = Math.max(0, -p.z);
    if (this.phase === 'countdown') {
      this.count -= dt;
      const lit = Math.max(0, Math.min(4, Math.floor((3.5 - this.count) / 0.75)));
      this.lamps.forEach((l, i) => {
        const on = this.count <= 0 ? 0 : i < lit ? 1 : 0;
        l.material.emissive.setHex(0xff2000);
        l.material.emissiveIntensity = on * 3;
      });
      if (this.count <= 0) {
        this.phase = 'run';
        this.run.started = true;
        this.lamps.forEach((l) => {
          l.material.emissive.setHex(0x30ff40);
          l.material.emissiveIntensity = 3;
        });
        ctx.events.push({ type: 'go' });
      }
      return;
    }
    this.run.update(dt, kmh, dist);
    if (this.phase === 'run') {
      // Over the end of the runway: the measured run is over.
      if (dist > RUNWAY.length) {
        this.phase = 'over';
        ctx.events.push({ type: 'toast', text: `END OF RUNWAY  ${Math.round(this.run.top)} km/h`, tone: 'gold' });
      }
      // Stopped (or rolling back) after a real run: done.
      if (this.run.top > 40 && p.forwardSpeed < 1) this.stopTimer += dt;
      else this.stopTimer = 0;
      if (this.stopTimer > 1) this.phase = 'over';
    }
    if (this.phase === 'over' && (p.forwardSpeed < 4 || dist > RUNWAY.length + RUNWAY.arrester - 6) && !this.finished) {
      this.finished = true;
      // ~$540 for a 400 km/h run (~45 s): in line with missions per minute.
      this.cash = Math.round(this.run.top * 1.1 + (this.run.splits[100] ? 100 : 0));
    }
    if (this.pickups.update(dt, p.x, 0, p.z)) ctx.events.push({ type: 'nitro' });
  }

  panel() {
    const r = this.run;
    const left = Math.max(0, RUNWAY.length - Math.max(0, -this.game.player.physics.z));
    if (this.phase === 'countdown') return `<b class="mp-big">${Math.max(1, Math.ceil(this.count))}</b><span>Hold on... launch on green</span>`;
    return `<div class="mp-row"><span>Time</span><b>${r.t.toFixed(2)} s</b></div>
      <div class="mp-row"><span>Top</span><b>${Math.round(r.top)} km/h</b></div>
      <div class="mp-row"><span>0-100</span><b>${r.splits[100] ? r.splits[100].toFixed(2) + ' s' : '—'}</b></div>
      <div class="mp-row"><span>Runway left</span><b>${left > 0 ? Math.round(left) + ' m' : 'END'}</b></div>`;
  }

  result() {
    const r = this.run;
    const s = (k) => (r.splits[k] ? `${r.splits[k].toFixed(2)} s` : '—');
    return {
      title: 'Speed test',
      big: { top: Math.round(r.top), t100: r.splits[100] },
      rows: [['Top speed', `${Math.round(r.top)} km/h`], ['0-100 km/h', s(100)], ['0-200 km/h', s(200)], ['0-300 km/h', s(300)], ['Top reached at', `${Math.round(r.distAtTop)} m`], ['Run time', fmtTime(r.t)]],
      cash: this.cash,
      record: { key: 'speed', top: Math.round(r.top), t100: r.splits[100] },
    };
  }
}

function linesMesh(lines, mat) {
  const pos = [];
  const col = [];
  for (const l of lines) {
    const y = 0.03;
    pos.push(l.x0, y, l.z0, l.x0, y, l.z1, l.x1, y, l.z1, l.x0, y, l.z0, l.x1, y, l.z1, l.x1, y, l.z0);
    for (let i = 0; i < 6; i++) col.push(...l.c);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, mat);
  m.receiveShadow = true;
  return m;
}

function board(text, x, z, side) {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 128;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#16181c';
  ctx.fillRect(0, 0, 256, 128);
  ctx.strokeStyle = '#ffb454';
  ctx.lineWidth = 8;
  ctx.strokeRect(6, 6, 244, 116);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 64px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(text, 128, 88);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const g = new THREE.Group();
  const panel = new THREE.Mesh(new THREE.PlaneGeometry(4, 2), new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide }));
  panel.position.y = 2.2;
  g.add(panel);
  const leg = new THREE.Mesh(new THREE.BoxGeometry(0.15, 1.6, 0.15), new THREE.MeshStandardMaterial({ color: 0x555a60 }));
  leg.position.y = 0.8;
  g.add(leg);
  g.position.set(x, 0, z);
  g.rotation.y = side > 0 ? -0.35 : 0.35;
  return g;
}
