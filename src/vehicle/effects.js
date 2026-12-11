// Skid marks (ring-buffered decal strips) and particles (tyre smoke, dust,
// exhaust puffs, splashes) rendered as soft point sprites.
import * as THREE from 'three';
import { shared } from '../world/environment.js';

const MAX_SEGS = 700;
const MAX_PARTS = 220;

export class Effects {
  constructor(scene) {
    // ---- skid marks ----
    const pos = new Float32Array(MAX_SEGS * 4 * 3);
    const alpha = new Float32Array(MAX_SEGS * 4);
    const idx = new Uint16Array(MAX_SEGS * 6);
    for (let i = 0; i < MAX_SEGS; i++) {
      idx.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3], i * 6);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aAlpha', new THREE.BufferAttribute(alpha, 1).setUsage(THREE.DynamicDrawUsage));
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    const mat = new THREE.ShaderMaterial({
      vertexShader: 'attribute float aAlpha; varying float vA; void main(){ vA = aAlpha; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: 'varying float vA; void main(){ gl_FragColor = vec4(0.04, 0.04, 0.045, vA); }',
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    });
    this.skid = new THREE.Mesh(g, mat);
    this.skid.frustumCulled = false;
    this.skid.renderOrder = 1;
    scene.add(this.skid);
    this.segHead = 0;
    this.lastMarks = new Map(); // wheel key -> {x,z}

    // ---- particles ----
    this.parts = [];
    for (let i = 0; i < MAX_PARTS; i++) this.parts.push({ life: 0 });
    const pp = new Float32Array(MAX_PARTS * 3);
    const pa = new Float32Array(MAX_PARTS * 4); // size, alpha, r/g packed
    const pc = new Float32Array(MAX_PARTS * 3);
    const pg = new THREE.BufferGeometry();
    pg.setAttribute('position', new THREE.BufferAttribute(pp, 3).setUsage(THREE.DynamicDrawUsage));
    pg.setAttribute('aData', new THREE.BufferAttribute(pa, 4).setUsage(THREE.DynamicDrawUsage));
    pg.setAttribute('aColor', new THREE.BufferAttribute(pc, 3).setUsage(THREE.DynamicDrawUsage));
    const pmat = new THREE.ShaderMaterial({
      uniforms: { uScale: { value: 400 }, uLight: { value: new THREE.Color(1, 1, 1) } },
      vertexShader: /* glsl */ `
        attribute vec4 aData; attribute vec3 aColor;
        uniform float uScale;
        varying float vA; varying vec3 vC;
        void main(){
          vA = aData.y; vC = aColor;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = aData.x * uScale / max(-mv.z, 0.5);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uLight;
        varying float vA; varying vec3 vC;
        void main(){
          vec2 d = gl_PointCoord - 0.5;
          float r = length(d) * 2.0;
          float a = smoothstep(1.0, 0.2, r) * vA;
          if (a < 0.01) discard;
          gl_FragColor = vec4(vC * uLight, a);
        }`,
      transparent: true,
      depthWrite: false,
    });
    this.points = new THREE.Points(pg, pmat);
    this.points.frustumCulled = false;
    scene.add(this.points);
    this.nextPart = 0;
  }

  setViewport(height) {
    this.points.material.uniforms.uScale.value = height * 0.9;
  }

  addMark(key, x, z, nx, nz, strength, y = 0.025) {
    const last = this.lastMarks.get(key);
    if (!last || strength <= 0) {
      this.lastMarks.set(key, strength > 0 ? { x, z } : null);
      return;
    }
    const dx = x - last.x;
    const dz = z - last.z;
    const d = Math.hypot(dx, dz);
    if (d < 0.35) return;
    if (d > 3) {
      this.lastMarks.set(key, { x, z });
      return;
    }
    const w = 0.12;
    const px = -dz / d * w;
    const pz = dx / d * w;
    const i = this.segHead;
    this.segHead = (this.segHead + 1) % MAX_SEGS;
    const pos = this.skid.geometry.attributes.position.array;
    const al = this.skid.geometry.attributes.aAlpha.array;
    pos.set([last.x - px, y, last.z - pz, last.x + px, y, last.z + pz, x + px, y, z + pz, x - px, y, z - pz], i * 12);
    const a = Math.min(0.55, 0.2 + strength * 0.4);
    al.set([a, a, a, a], i * 4);
    // Upload only the new segment, not the whole skid-mark ring buffer.
    const ga = this.skid.geometry.attributes;
    ga.position.addUpdateRange(i * 12, 12);
    ga.aAlpha.addUpdateRange(i * 4, 4);
    ga.position.needsUpdate = true;
    ga.aAlpha.needsUpdate = true;
    this.lastMarks.set(key, { x, z });
    void nx;
    void nz;
  }

  /** Nitro: blue-core flames from the exhaust(s) plus heat shimmer. */
  nitroFlames(car, dt) {
    const p = car.physics;
    const ex = car.model.parts.exhaust;
    if (!ex) return;
    const fx = -Math.sin(p.yaw);
    const fz = -Math.cos(p.yaw);
    const rx = Math.cos(p.yaw);
    const rz = -Math.sin(p.yaw);
    const n = Math.max(1, Math.round(dt * 45));
    for (const side of [-1, 1]) {
      const lx = side * Math.max(0.25, Math.abs(ex.x));
      const wx = p.x + rx * lx + fx * -ex.z;
      const wz = p.z + rz * lx + fz * -ex.z;
      const y = car.groundY + ex.y;
      for (let i = 0; i < n; i++) {
        const j = () => (Math.random() - 0.5) * 0.6;
        // Inner blue cone, outer orange tongue; both inherit the car's speed.
        this.emit(wx - fx * 0.15, y, wz - fz * 0.15, p.vx - fx * 9 + j(), 0.2 + j() * 0.2, p.vz - fz * 9 + j(), 0.11, 0.07, [0.25, 0.5, 1.0], 0.75, 1.6);
        this.emit(wx - fx * 0.3, y + 0.02, wz - fz * 0.3, p.vx - fx * 6 + j(), 0.3 + j() * 0.3, p.vz - fz * 6 + j(), 0.17, 0.11, [1.0, 0.45, 0.1], 0.6, 1.8);
      }
    }
  }

  emit(x, y, z, vx, vy, vz, size, life, color, alpha = 0.5, grow = 2) {
    const p = this.parts[this.nextPart];
    this.nextPart = (this.nextPart + 1) % MAX_PARTS;
    p.x = x; p.y = y; p.z = z;
    p.vx = vx; p.vy = vy; p.vz = vz;
    p.size = size; p.grow = grow;
    p.life = life; p.max = life;
    p.r = color[0]; p.g = color[1]; p.b = color[2];
    p.alpha = alpha;
  }

  update(dt) {
    const pos = this.points.geometry.attributes.position.array;
    const data = this.points.geometry.attributes.aData.array;
    const col = this.points.geometry.attributes.aColor.array;
    for (let i = 0; i < MAX_PARTS; i++) {
      const p = this.parts[i];
      if (p.life <= 0) {
        data[i * 4 + 1] = 0;
        continue;
      }
      p.life -= dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      p.vx *= Math.exp(-1.5 * dt);
      p.vz *= Math.exp(-1.5 * dt);
      p.vy = p.vy * Math.exp(-1 * dt) + 0.3 * dt;
      p.size += p.grow * dt;
      const t = p.life / p.max;
      pos[i * 3] = p.x;
      pos[i * 3 + 1] = p.y;
      pos[i * 3 + 2] = p.z;
      data[i * 4] = p.size;
      data[i * 4 + 1] = p.alpha * Math.min(1, t * 1.6) * Math.min(1, (1 - t) * 8);
      col[i * 3] = p.r;
      col[i * 3 + 1] = p.g;
      col[i * 3 + 2] = p.b;
    }
    const g = this.points.geometry;
    g.attributes.position.needsUpdate = true;
    g.attributes.aData.needsUpdate = true;
    g.attributes.aColor.needsUpdate = true;
    // Particles take on the ambient light level.
    const night = shared.uNight.value;
    const l = 1 - night * 0.75;
    this.points.material.uniforms.uLight.value.setRGB(l, l, l * (1 + night * 0.1));
  }

  /** Per-frame car effects from physics telemetry. */
  carEffects(car, dt, surface) {
    const p = car.physics;
    const spec = car.spec;
    const fx = -Math.sin(p.yaw);
    const fz = -Math.cos(p.yaw);
    const rx = Math.cos(p.yaw);
    const rz = -Math.sin(p.yaw);
    const loose = surface === 'grass' || surface === 'sand' || surface === 'dirt';
    const paved = surface === 'asphalt' || surface === 'curb';
    const y = car.groundY + 0.025;
    for (const w of car.model.wheels) {
      const wx = p.x + rx * w.pivot.position.x + fx * -w.pivot.position.z;
      const wz = p.z + rz * w.pivot.position.x + fz * -w.pivot.position.z;
      const rear = !w.front;
      const driven = spec.drive === 'AWD' || (spec.drive === 'FWD' ? w.front : rear);
      let k = rear ? p.skid : p.skid * 0.6;
      if (p.brakeOut > 0.8 && p.speed > 8 && Math.abs(p.ax) > 6) k = Math.max(k, 0.5);
      if (driven && p.wheelspin > 0.15) k = Math.max(k, p.wheelspin);
      const mark = paved && k > 0.25 ? k : 0;
      this.addMark(w, wx, wz, rx, rz, mark, y);
      if (paved && k > 0.4 && p.speed > 2 && Math.random() < dt * 30 * k) {
        this.emit(wx - fx * 0.3, y + 0.25, wz - fz * 0.3, (Math.random() - 0.5) * 1.2 - p.vx * 0.1, 0.6 + Math.random() * 0.6, (Math.random() - 0.5) * 1.2 - p.vz * 0.1, 0.9, 1.6 + Math.random(), [0.86, 0.86, 0.88], 0.32 * k, 2.6);
      }
      if (loose && p.speed > 4 && rear && Math.random() < dt * 12 * Math.min(1, p.speed / 20)) {
        const c = surface === 'sand' ? [0.86, 0.78, 0.6] : surface === 'dirt' ? [0.62, 0.5, 0.36] : [0.48, 0.42, 0.3];
        this.emit(wx - fx * 0.4, y + 0.2, wz - fz * 0.4, -p.vx * 0.15 + (Math.random() - 0.5), 0.8 + Math.random(), -p.vz * 0.15 + (Math.random() - 0.5), 0.6, 1.2, c, 0.5, 2.2);
      }
      // Dirt tracks: thick dust plumes from every wheel, bigger when sliding.
      if (surface === 'dirt' && p.speed > 3 && Math.random() < dt * (10 + p.speed * 0.9 + p.skid * 25)) {
        const s = 0.9 + Math.min(1.6, p.speed / 18) + p.skid;
        this.emit(wx - fx * 0.5, y + 0.15, wz - fz * 0.5, -p.vx * 0.12 + (Math.random() - 0.5) * 1.5, 0.6 + Math.random() * 1.2, -p.vz * 0.12 + (Math.random() - 0.5) * 1.5, s, 1.6 + Math.random() * 1.2, [0.66, 0.54, 0.38], 0.42, 3.2);
      }
    }
    // Exhaust: puffs under load, visible at low speed.
    if (!spec.electric && p.engineOn && p.speed < 12) {
      const ex = car.model.parts.exhaust;
      const wx = p.x + rx * ex.x + fx * -ex.z;
      const wz = p.z + rz * ex.x + fz * -ex.z;
      if (Math.random() < dt * (3 + p.load * 14)) {
        this.emit(wx, car.groundY + ex.y, wz, -fx * 1.2 + (Math.random() - 0.5) * 0.3, 0.3, -fz * 1.2 + (Math.random() - 0.5) * 0.3, 0.18, 0.9, [0.7, 0.7, 0.72], 0.12 + p.load * 0.15, 0.8);
      }
    }
  }

  splash(x, z) {
    for (let i = 0; i < 40; i++) {
      const a = Math.random() * Math.PI * 2;
      const s = 2 + Math.random() * 5;
      this.emit(x, -0.5, z, Math.cos(a) * s, 3 + Math.random() * 6, Math.sin(a) * s, 0.5, 1.2 + Math.random() * 0.6, [0.85, 0.93, 1.0], 0.7, 1.5);
    }
  }

  burst(x, y, z, color, n = 12) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      this.emit(x, y, z, Math.cos(a) * 2, 1 + Math.random() * 2, Math.sin(a) * 2, 0.4, 0.9, color, 0.6, 1.2);
    }
  }

  clearMarks() {
    this.skid.geometry.attributes.aAlpha.array.fill(0);
    this.skid.geometry.attributes.aAlpha.needsUpdate = true;
    this.lastMarks.clear();
  }
}
