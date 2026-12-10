// Ridge Drive: a winding hill road with hairpins that climbs from Ridge
// Parkway into the northern hills, ending at the Solace Overlook.
// Pure data (samples, elevation, spatial lookup) + mesh/collider builders.

export const RIDGE = {
  halfWidth: 4.4,
  top: 92, // overlook elevation (m)
  // Centre-line control points (Catmull-Rom).
  ctrl: [
    [150, -646], [150, -700], [185, -745], [175, -800], [110, -820], [70, -860],
    [95, -905], [165, -925], [195, -970], [150, -1010], [80, -1030], [40, -1062],
  ],
  overlookR: 17,
};

function catmull(p0, p1, p2, p3, t) {
  const t2 = t * t;
  const t3 = t2 * t;
  return 0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
}

class RidgeRoad {
  constructor() {
    const c = RIDGE.ctrl;
    const raw = [];
    for (let i = 0; i < c.length - 1; i++) {
      const p0 = c[Math.max(0, i - 1)];
      const p1 = c[i];
      const p2 = c[i + 1];
      const p3 = c[Math.min(c.length - 1, i + 2)];
      const n = Math.ceil(Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) / 2);
      for (let k = 0; k < n; k++) {
        const t = k / n;
        raw.push([catmull(p0[0], p1[0], p2[0], p3[0], t), catmull(p0[1], p1[1], p2[1], p3[1], t)]);
      }
    }
    raw.push(c[c.length - 1]);
    const n = raw.length;
    this.x = new Float32Array(n);
    this.z = new Float32Array(n);
    this.s = new Float32Array(n);
    this.y = new Float32Array(n);
    this.dx = new Float32Array(n);
    this.dz = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      this.x[i] = raw[i][0];
      this.z[i] = raw[i][1];
      if (i) this.s[i] = this.s[i - 1] + Math.hypot(this.x[i] - this.x[i - 1], this.z[i] - this.z[i - 1]);
    }
    this.length = this.s[n - 1];
    const L = this.length;
    for (let i = 0; i < n; i++) {
      const a = this.x[Math.min(n - 1, i + 1)] - this.x[Math.max(0, i - 1)];
      const b = this.z[Math.min(n - 1, i + 1)] - this.z[Math.max(0, i - 1)];
      const d = Math.hypot(a, b) || 1;
      this.dx[i] = a / d;
      this.dz[i] = b / d;
      // Elevation: flat start, steady climb, eased into the overlook.
      const u = Math.min(Math.max((this.s[i] - 30) / (L - 70), 0), 1);
      // Linear climb with C1-continuous quadratic eases at both ends.
      const w = 0.12;
      const k = 1 / (2 * w * (1 - w));
      const eased = u < w ? u * u * k : u > 1 - w ? 1 - (1 - u) * (1 - u) * k : (u - w / 2) / (1 - w);
      this.y[i] = 0.02 + RIDGE.top * eased;
    }
    this.count = n;
    // Spatial hash of samples (10 m cells) for fast nearest queries.
    this.cells = new Map();
    for (let i = 0; i < n; i++) {
      const key = this.key(Math.floor(this.x[i] / 10), Math.floor(this.z[i] / 10));
      if (!this.cells.has(key)) this.cells.set(key, []);
      this.cells.get(key).push(i);
    }
    const end = n - 1;
    this.overlook = { x: this.x[end], z: this.z[end], y: this.y[end] };
    this.bounds = { x0: Math.min(...this.x) - 40, x1: Math.max(...this.x) + 40, z0: Math.min(...this.z) - 40, z1: Math.max(...this.z) + 10 };
  }

  key(ix, iz) {
    return ix * 100003 + iz;
  }

  /** Nearest centre-line sample within ~25 m: {d, y, i} or null. */
  nearest(x, z, range = 2) {
    if (x < this.bounds.x0 || x > this.bounds.x1 || z < this.bounds.z0 || z > this.bounds.z1) return null;
    const cx = Math.floor(x / 10);
    const cz = Math.floor(z / 10);
    let best = -1;
    let bd = Infinity;
    for (let ix = cx - range; ix <= cx + range; ix++) {
      for (let iz = cz - range; iz <= cz + range; iz++) {
        const list = this.cells.get(this.key(ix, iz));
        if (!list) continue;
        for (const i of list) {
          const d = (this.x[i] - x) ** 2 + (this.z[i] - z) ** 2;
          if (d < bd) {
            bd = d;
            best = i;
          }
        }
      }
    }
    if (best < 0) return null;
    // Refine against the neighbouring segment for a smooth height.
    const i = best;
    const j = Math.min(this.count - 1, i + 1);
    const sx = this.x[j] - this.x[i];
    const sz = this.z[j] - this.z[i];
    const len2 = sx * sx + sz * sz || 1;
    const t = Math.min(Math.max(((x - this.x[i]) * sx + (z - this.z[i]) * sz) / len2, -1), 1);
    const k = t < 0 ? Math.max(0, i - 1) : j;
    const tt = Math.abs(t);
    const y = this.y[i] + (this.y[k] - this.y[i]) * tt;
    return { d: Math.sqrt(bd), y, i };
  }

  /** Is (x,z) on the drivable surface (road or overlook pad)? Returns height or null. */
  surfaceAt(x, z) {
    const o = this.overlook;
    const od = Math.hypot(x - o.x, z - o.z);
    if (od < RIDGE.overlookR) return o.y;
    const n = this.nearest(x, z, 1);
    if (n && n.d < RIDGE.halfWidth + 0.4) return n.y;
    return null;
  }
}

export const ridgeRoad = new RidgeRoad();

// Smoothly blend natural terrain into the road's elevation (a valley/shelf).
export function conformToRoad(x, z, natural) {
  const o = ridgeRoad.overlook;
  const od = Math.hypot(x - o.x, z - o.z);
  let target = null;
  let d = Infinity;
  if (od < RIDGE.overlookR + 120) {
    target = o.y;
    d = Math.max(0, od - RIDGE.overlookR);
  }
  const n = ridgeRoad.nearest(x, z, 13);
  if (n && n.d - RIDGE.halfWidth < d) {
    d = Math.max(0, n.d - RIDGE.halfWidth);
    target = n.y;
  }
  if (target === null) return natural;
  // Wide blend: the hills form a shelf that steps down with the road, which
  // keeps the view from the overlook open toward the city.
  const k = Math.min(Math.max((d - 2) / 115, 0), 1);
  const s = k * k * (3 - 2 * k);
  return (target - 0.6) + (natural - (target - 0.6)) * s;
}

// Guard-rail posts as round colliders along both edges (gap at the start
// and where the road meets the overlook).
export function ridgeColliders() {
  const out = [];
  const r = ridgeRoad;
  const off = RIDGE.halfWidth + 0.7;
  for (let i = 0; i < r.count; i += 1) {
    if (r.s[i] < 34) continue; // open section by the boundary gap
    const o = r.overlook;
    if (Math.hypot(r.x[i] - o.x, r.z[i] - o.z) < RIDGE.overlookR + 2) continue;
    for (const sgn of [-1, 1]) {
      out.push({ x: r.x[i] - r.dz[i] * off * sgn, z: r.z[i] + r.dx[i] * off * sgn, r: 0.5 });
    }
  }
  // Ring of posts around the overlook, open toward the road.
  const o = ridgeRoad.overlook;
  const last = r.count - 1;
  const inAng = Math.atan2(-r.dz[last], -r.dx[last]);
  for (let a = 0; a < Math.PI * 2; a += 0.08) {
    let da = Math.abs(((a - inAng + Math.PI * 3) % (Math.PI * 2)) - Math.PI);
    if (da < 0.42) continue;
    out.push({ x: o.x + Math.cos(a) * (RIDGE.overlookR + 0.5), z: o.z + Math.sin(a) * (RIDGE.overlookR + 0.5), r: 0.5 });
  }
  return out;
}
