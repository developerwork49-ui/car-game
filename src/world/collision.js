// Static collision world: a uniform grid of axis-aligned boxes (buildings,
// walls) and circles (lamps, trees). Cars are oriented rectangles resolved
// with SAT and impulse response.

const CELL = 16;

export class CollisionWorld {
  constructor(boxes, circles) {
    this.cells = new Map();
    this.boxes = boxes;
    this.circles = circles;
    this.stamp = 0;
    this.boxStamp = new Uint32Array(boxes.length);
    this.circleStamp = new Uint32Array(circles.length);
    boxes.forEach((b, i) => this.insert(b.x0, b.z0, b.x1, b.z1, i));
    circles.forEach((c, i) => this.insert(c.x - c.r, c.z - c.r, c.x + c.r, c.z + c.r, ~i));
  }

  key(ix, iz) {
    return ix * 73856093 ^ iz * 19349663;
  }

  insert(x0, z0, x1, z1, id) {
    const ix0 = Math.floor(x0 / CELL);
    const ix1 = Math.floor(x1 / CELL);
    const iz0 = Math.floor(z0 / CELL);
    const iz1 = Math.floor(z1 / CELL);
    for (let ix = ix0; ix <= ix1; ix++) {
      for (let iz = iz0; iz <= iz1; iz++) {
        const k = this.key(ix, iz);
        let c = this.cells.get(k);
        if (!c) {
          c = [];
          this.cells.set(k, c);
        }
        c.push(id);
      }
    }
  }

  // Collect candidate box indices and circle indices overlapping an AABB.
  query(x0, z0, x1, z1, outBoxes, outCircles) {
    this.stamp++;
    outBoxes.length = 0;
    outCircles.length = 0;
    const ix0 = Math.floor(x0 / CELL);
    const ix1 = Math.floor(x1 / CELL);
    const iz0 = Math.floor(z0 / CELL);
    const iz1 = Math.floor(z1 / CELL);
    for (let ix = ix0; ix <= ix1; ix++) {
      for (let iz = iz0; iz <= iz1; iz++) {
        const c = this.cells.get(this.key(ix, iz));
        if (!c) continue;
        for (const id of c) {
          if (id >= 0) {
            if (this.boxStamp[id] !== this.stamp) {
              this.boxStamp[id] = this.stamp;
              outBoxes.push(id);
            }
          } else {
            const ci = ~id;
            if (this.circleStamp[ci] !== this.stamp) {
              this.circleStamp[ci] = this.stamp;
              outCircles.push(ci);
            }
          }
        }
      }
    }
  }

  pointInside(x, z) {
    const c = this.cells.get(this.key(Math.floor(x / CELL), Math.floor(z / CELL)));
    if (!c) return false;
    for (const id of c) {
      if (id < 0) continue;
      const b = this.boxes[id];
      if (x > b.x0 && x < b.x1 && z > b.z0 && z < b.z1) return true;
    }
    return false;
  }
}

const candB = [];
const candC = [];
const corners = [];

// OBB (car) vs AABB separating-axis test. Returns {nx, nz, depth} pushing the car out.
function obbVsAabb(car, b) {
  const fx = -Math.sin(car.yaw);
  const fz = -Math.cos(car.yaw);
  const rx = Math.cos(car.yaw);
  const rz = -Math.sin(car.yaw);
  const hl = car.halfL;
  const hw = car.halfW;
  const bcx = (b.x0 + b.x1) / 2;
  const bcz = (b.z0 + b.z1) / 2;
  const bhx = (b.x1 - b.x0) / 2;
  const bhz = (b.z1 - b.z0) / 2;
  const dx = car.x - bcx;
  const dz = car.z - bcz;
  let best = Infinity;
  let nx = 0;
  let nz = 0;
  const axes = [[1, 0], [0, 1], [fx, fz], [rx, rz]];
  for (const [ax, az] of axes) {
    const carR = hl * Math.abs(fx * ax + fz * az) + hw * Math.abs(rx * ax + rz * az);
    const boxR = bhx * Math.abs(ax) + bhz * Math.abs(az);
    const dist = dx * ax + dz * az;
    const overlap = carR + boxR - Math.abs(dist);
    if (overlap <= 0) return null;
    if (overlap < best) {
      best = overlap;
      const s = dist >= 0 ? 1 : -1;
      nx = ax * s;
      nz = az * s;
    }
  }
  return { nx, nz, depth: best };
}

function obbVsCircle(car, c) {
  const fx = -Math.sin(car.yaw);
  const fz = -Math.cos(car.yaw);
  const rx = Math.cos(car.yaw);
  const rz = -Math.sin(car.yaw);
  const dx = c.x - car.x;
  const dz = c.z - car.z;
  const lf = dx * fx + dz * fz;
  const lr = dx * rx + dz * rz;
  const cf = Math.max(-car.halfL, Math.min(car.halfL, lf));
  const cr = Math.max(-car.halfW, Math.min(car.halfW, lr));
  const px = car.x + fx * cf + rx * cr;
  const pz = car.z + fz * cf + rz * cr;
  let ddx = px - c.x;
  let ddz = pz - c.z;
  const d = Math.hypot(ddx, ddz);
  if (d >= c.r) return null;
  if (d < 1e-4) {
    ddx = car.x - c.x;
    ddz = car.z - c.z;
    const n = Math.hypot(ddx, ddz) || 1;
    return { nx: ddx / n, nz: ddz / n, depth: c.r, px, pz };
  }
  return { nx: ddx / d, nz: ddz / d, depth: c.r - d, px, pz };
}

// Impulse response at contact point (px,pz) with normal n (pointing into the car's free side).
export function respond(car, nx, nz, px, pz, restitution = 0.18, friction = 0.35) {
  const m = car.spec.mass;
  const I = car.inertia;
  const rx = px - car.x;
  const rz = pz - car.z;
  const w = car.r;
  const vpx = car.vx + w * rz;
  const vpz = car.vz - w * rx;
  const vn = vpx * nx + vpz * nz;
  if (vn >= 0) return 0;
  const rn = rz * nx - rx * nz;
  const j = -(1 + restitution) * vn / (1 / m + (rn * rn) / I);
  car.applyImpulse(j * nx, j * nz, px, pz);
  // Friction along the tangent.
  const tx = -nz;
  const tz = nx;
  const vt = vpx * tx + vpz * tz;
  const rt = rz * tx - rx * tz;
  let jt = -vt / (1 / m + (rt * rt) / I);
  const maxT = friction * j;
  jt = Math.max(-maxT, Math.min(maxT, jt));
  car.applyImpulse(jt * tx, jt * tz, px, pz);
  return -vn;
}

/**
 * Resolve a car (VehiclePhysics) against the static world.
 * Returns the strongest impact speed (m/s) this step, or 0.
 */
export function resolveStatic(world, car) {
  const reach = car.halfL + 0.5;
  world.query(car.x - reach, car.z - reach, car.x + reach, car.z + reach, candB, candC);
  let impact = 0;
  for (const i of candB) {
    const b = world.boxes[i];
    const hit = obbVsAabb(car, b);
    if (!hit) continue;
    car.x += hit.nx * hit.depth;
    car.z += hit.nz * hit.depth;
    // Contact point: deepest car corner against the face, else nearest box point.
    car.corners(corners);
    let px = car.x - hit.nx * car.halfW;
    let pz = car.z - hit.nz * car.halfW;
    let minD = Infinity;
    for (const c of corners) {
      const d = c.x * hit.nx + c.z * hit.nz;
      if (d < minD) {
        minD = d;
        px = c.x;
        pz = c.z;
      }
    }
    const worldAxis = Math.abs(hit.nx) > 0.999 || Math.abs(hit.nz) > 0.999;
    if (!worldAxis) {
      // Separating axis is one of the car's faces: a box corner pokes into the car.
      px = Math.max(b.x0, Math.min(b.x1, car.x));
      pz = Math.max(b.z0, Math.min(b.z1, car.z));
    }
    impact = Math.max(impact, respond(car, hit.nx, hit.nz, px, pz));
  }
  for (const i of candC) {
    const c = world.circles[i];
    const hit = obbVsCircle(car, c);
    if (!hit) continue;
    car.x += hit.nx * hit.depth;
    car.z += hit.nz * hit.depth;
    impact = Math.max(impact, respond(car, hit.nx, hit.nz, hit.px, hit.pz, 0.25, 0.3));
  }
  return impact;
}

// Car vs car (both VehiclePhysics-like: x,z,yaw,halfL,halfW,vx,vz,r,spec,inertia).
export function obbVsObb(a, b) {
  const axes = [];
  for (const c of [a, b]) {
    axes.push([-Math.sin(c.yaw), -Math.cos(c.yaw)], [Math.cos(c.yaw), -Math.sin(c.yaw)]);
  }
  const dx = a.x - b.x;
  const dz = a.z - b.z;
  let best = Infinity;
  let nx = 0;
  let nz = 0;
  for (const [ax, az] of axes) {
    const proj = (c) => {
      const fx = -Math.sin(c.yaw);
      const fz = -Math.cos(c.yaw);
      const rx = Math.cos(c.yaw);
      const rz = -Math.sin(c.yaw);
      return c.halfL * Math.abs(fx * ax + fz * az) + c.halfW * Math.abs(rx * ax + rz * az);
    };
    const dist = dx * ax + dz * az;
    const overlap = proj(a) + proj(b) - Math.abs(dist);
    if (overlap <= 0) return null;
    if (overlap < best) {
      best = overlap;
      const s = dist >= 0 ? 1 : -1;
      nx = ax * s;
      nz = az * s;
    }
  }
  return { nx, nz, depth: best };
}
