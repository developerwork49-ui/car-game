// Stunt ramps: a height function (for physics, through ground.heightAt) and
// the matching meshes. Each ramp is a "kicker": an up-slope to a short flat
// top, then a shorter down-slope, so slow cars roll over it and fast cars fly.
//
//   u (along the ramp, 0 at the foot)  ->  0 .. up .. up+top .. up+top+down
import * as THREE from 'three';

/** Height of one ramp at local coordinates (pure). */
export function rampProfile(r, u, v) {
  if (Math.abs(v) > r.w / 2 || u < 0) return 0;
  if (u <= r.up) return r.h * (u / r.up);
  if (u <= r.up + r.top) return r.h;
  const d = u - r.up - r.top;
  if (d <= r.down) return r.h * (1 - d / r.down);
  return 0;
}

export class RampField {
  constructor() {
    this.ramps = [];
    this.group = new THREE.Group();
    this.group.name = 'ramps';
    this.material = null;
  }

  get count() {
    return this.ramps.length;
  }

  /**
   * @param {{x:number,z:number,yaw:number,w?:number,h?:number,up?:number,top?:number,down?:number}} r
   *   (x,z) = foot of the ramp; yaw = driving direction (0 faces -z)
   */
  add(r) {
    const ramp = { w: 4.2, h: 1.25, up: 7, top: 1.6, down: 3.2, ...r };
    ramp.fx = -Math.sin(ramp.yaw);
    ramp.fz = -Math.cos(ramp.yaw);
    ramp.len = ramp.up + ramp.top + ramp.down;
    ramp.cx = ramp.x + ramp.fx * ramp.len / 2;
    ramp.cz = ramp.z + ramp.fz * ramp.len / 2;
    ramp.rad = Math.hypot(ramp.len / 2, ramp.w / 2) + 0.5;
    this.ramps.push(ramp);
    if (typeof document !== 'undefined') this.group.add(this.meshFor(ramp)); // logic-only in unit tests
    return ramp;
  }

  clear() {
    this.ramps.length = 0;
    for (const m of [...this.group.children]) {
      m.geometry.dispose();
      this.group.remove(m);
    }
  }

  heightAt(x, z) {
    let h = 0;
    for (const r of this.ramps) {
      const dx = x - r.cx;
      const dz = z - r.cz;
      if (dx * dx + dz * dz > r.rad * r.rad) continue;
      const ox = x - r.x;
      const oz = z - r.z;
      const u = ox * r.fx + oz * r.fz;
      const v = ox * -r.fz + oz * r.fx;
      const y = rampProfile(r, u, v);
      if (y > h) h = y;
    }
    return h;
  }

  mat() {
    if (this.material) return this.material;
    // Yellow/black hazard chevrons on the edges, grippy dark deck on top.
    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 64;
    const g = c.getContext('2d');
    g.fillStyle = '#2b2d31';
    g.fillRect(0, 0, 64, 64);
    g.fillStyle = '#f2b705';
    for (let i = -64; i < 128; i += 16) {
      g.beginPath();
      g.moveTo(i, 0);
      g.lineTo(i + 8, 0);
      g.lineTo(i + 8 + 64, 64);
      g.lineTo(i + 64, 64);
      g.fill();
    }
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    this.material = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.7, metalness: 0.1, vertexColors: true });
    return this.material;
  }

  meshFor(r) {
    // Profile along u (x in local space), extruded across v; UVs in metres.
    const prof = [[0, 0], [r.up, r.h], [r.up + r.top, r.h], [r.len, 0]];
    const pos = [];
    const uv = [];
    const col = [];
    const hw = r.w / 2;
    const deck = [0.55, 0.56, 0.58];
    const edge = [1, 1, 1];
    const quad = (a, b, c, d, cc, uvs) => {
      pos.push(...a, ...b, ...c, ...a, ...c, ...d);
      for (const t of [0, 1, 2, 0, 2, 3]) uv.push(...uvs[t]);
      for (let i = 0; i < 6; i++) col.push(...cc);
    };
    // Deck (three faces) plus hazard stripes at the lip.
    for (let i = 0; i < 3; i++) {
      const [u0, y0] = prof[i];
      const [u1, y1] = prof[i + 1];
      const lip = i === 1;
      quad([u0, y0, -hw], [u0, y0, hw], [u1, y1, hw], [u1, y1, -hw], lip ? edge : deck,
        [[0, u0 / 4], [r.w / 4, u0 / 4], [r.w / 4, u1 / 4], [0, u1 / 4]]);
    }
    // Sides: hazard stripes.
    for (const s of [-1, 1]) {
      for (let i = 0; i < 3; i++) {
        const [u0, y0] = prof[i];
        const [u1, y1] = prof[i + 1];
        const a = [u0, 0, s * hw];
        const b = [u1, 0, s * hw];
        const c = [u1, y1, s * hw];
        const d = [u0, y0, s * hw];
        if (s > 0) quad(a, b, c, d, edge, [[u0 / 2, 0], [u1 / 2, 0], [u1 / 2, y1 / 2], [u0 / 2, y0 / 2]]);
        else quad(b, a, d, c, edge, [[u1 / 2, 0], [u0 / 2, 0], [u0 / 2, y0 / 2], [u1 / 2, y1 / 2]]);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, this.mat());
    // Local +x runs along the ramp: rotate so +x maps to the ramp's forward.
    m.rotation.y = r.yaw + Math.PI / 2;
    m.position.set(r.x, (r.baseY || 0) + 0.01, r.z);
    m.castShadow = true;
    m.receiveShadow = true;
    return m;
  }
}
