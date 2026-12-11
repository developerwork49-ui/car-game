// AI traffic: lane following with the Intelligent Driver Model, signal
// obedience, obstacle detection, spawning around the player, and physical
// reactions when the player hits them.
import * as THREE from 'three';
import { buildLaneGraph, signalState } from './lanes.js';
import { buildTrafficGeometry } from '../vehicle/model.js';
import { obbVsObb, resolveStatic } from '../world/collision.js';
import { RNG, clamp } from '../core/rng.js';
import { shared } from '../world/environment.js';

// Cars within NEAR_DIST of the camera use the full-detail model (max NEAR_MAX per type).
const NEAR_DIST = 45;
const NEAR_MAX = 6;

export const TRAFFIC_TYPES = [
  { body: 'sedan', weight: 30, mass: 1450, dims: { length: 4.6, width: 1.82, height: 1.44, wheelbase: 2.75, track: 1.56, wheelR: 0.32 } },
  { body: 'hatch', weight: 22, mass: 1100, dims: { length: 3.9, width: 1.74, height: 1.48, wheelbase: 2.45, track: 1.48, wheelR: 0.31 } },
  { body: 'taxi', weight: 9, mass: 1500, taxi: true, dims: { length: 4.7, width: 1.84, height: 1.46, wheelbase: 2.8, track: 1.56, wheelR: 0.32 } },
  { body: 'van', weight: 9, mass: 2200, dims: { length: 5.0, width: 1.98, height: 2.15, wheelbase: 3.1, track: 1.7, wheelR: 0.34 } },
  { body: 'pickup', weight: 10, mass: 2100, dims: { length: 5.3, width: 2.0, height: 1.85, wheelbase: 3.25, track: 1.72, wheelR: 0.4 } },
  { body: 'ev', weight: 10, mass: 1900, dims: { length: 4.7, width: 1.9, height: 1.42, wheelbase: 2.9, track: 1.64, wheelR: 0.34 } },
  { body: 'coupe', weight: 5, mass: 1400, dims: { length: 4.5, width: 1.9, height: 1.22, wheelbase: 2.62, track: 1.62, wheelR: 0.33 } },
  { body: 'police', weight: 3, mass: 1650, fixedPaint: true, dims: { length: 4.8, width: 1.86, height: 1.48, wheelbase: 2.85, track: 1.58, wheelR: 0.33 } },
  { body: 'bus', weight: 3, mass: 11000, bus: true, dims: { length: 11.5, width: 2.55, height: 3.1, wheelbase: 6.2, track: 2.1, wheelR: 0.5 } },
];

const PAINT = [
  [0xeeeeee, 18], [0x1a1a1c, 14], [0x9da2a8, 14], [0x5d6168, 10], [0x8c1c1c, 7], [0x1d3c78, 7],
  [0x23402e, 4], [0xc9b99a, 4], [0x6a8fb0, 4], [0xd06a2a, 2], [0xe0c040, 2], [0x4a2a5a, 2],
];

// A lightweight rigid body compatible with the collision helpers.
class TrafficBody {
  constructor() {
    this.x = 0;
    this.z = 0;
    this.yaw = 0;
    this.vx = 0;
    this.vz = 0;
    this.r = 0;
    this.spec = { mass: 1400 };
    this.inertia = 2500;
    this.halfL = 2.3;
    this.halfW = 0.9;
  }

  applyImpulse(jx, jz, px, pz) {
    this.vx += jx / this.spec.mass;
    this.vz += jz / this.spec.mass;
    const rx = px - this.x;
    const rz = pz - this.z;
    this.r += (rz * jx - rx * jz) / this.inertia;
  }

  corners(out = []) {
    const fx = -Math.sin(this.yaw);
    const fz = -Math.cos(this.yaw);
    const rx = Math.cos(this.yaw);
    const rz = -Math.sin(this.yaw);
    const s = [[1, 1], [1, -1], [-1, -1], [-1, 1]];
    for (let i = 0; i < 4; i++) {
      out[i] = { x: this.x + fx * this.halfL * s[i][0] + rx * this.halfW * s[i][1], z: this.z + fz * this.halfL * s[i][0] + rz * this.halfW * s[i][1] };
    }
    return out;
  }
}

const tmp = { x: 0, z: 0, dx: 0, dz: 0 };

export class Traffic {
  constructor(scene, layout, collision, quality) {
    this.scene = scene;
    this.layout = layout;
    this.collision = collision;
    this.graph = buildLaneGraph(layout);
    this.max = quality.traffic;
    this.agents = [];
    this.pool = [];
    this.rng = new RNG(777);
    this.time = 0;
    this.events = []; // {type:'honk', x, z}
    this.typeWeights = TRAFFIC_TYPES.map((t, i) => [i, t.weight]);

    // One instanced mesh per vehicle type.
    this.material = new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.35, roughness: 0.42 });
    this.meshes = TRAFFIC_TYPES.map((t) => {
      const { geometry, asset } = buildTrafficGeometry(t.body, t.dims);
      if (t.taxi && !asset) addTaxiSign(geometry, t.dims);
      const mesh = new THREE.InstancedMesh(geometry, this.material, this.max);
      mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(this.max * 3), 3);
      mesh.count = 0;
      mesh.frustumCulled = false;
      mesh.castShadow = quality.shadows;
      scene.add(mesh);
      return mesh;
    });
    // Full-detail versions for the few cars right next to the camera.
    this.nearMeshes = TRAFFIC_TYPES.map((t) => {
      const { geometry } = buildTrafficGeometry(t.body, t.dims, true);
      if (!geometry) return null;
      const mesh = new THREE.InstancedMesh(geometry, this.material, NEAR_MAX);
      mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(NEAR_MAX * 3), 3);
      mesh.count = 0;
      mesh.frustumCulled = false;
      mesh.castShadow = quality.shadows;
      scene.add(mesh);
      return mesh;
    });
    // Light sprites: 4 per car (2 head, 2 tail).
    this.lights = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), lightMaterial(), this.max * 4);
    this.lights.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(this.max * 12), 3);
    this.lights.count = 0;
    this.lights.frustumCulled = false;
    scene.add(this.lights);
    this.m = new THREE.Matrix4();
    this.q = new THREE.Quaternion();
    this.v = new THREE.Vector3();
    this.s = new THREE.Vector3(1, 1, 1);
    this.up = new THREE.Vector3(0, 1, 0);
    this.col = new THREE.Color();
  }

  setEnvMap(env) {
    this.material.envMap = env;
    this.material.needsUpdate = true;
  }

  pathOf(a) {
    return a.onConnector ? this.graph.connectors[a.pathId] : this.graph.lanes[a.pathId];
  }

  spawn(laneId, s) {
    const lane = this.graph.lanes[laneId];
    const typeIdx = this.rng.weighted(this.typeWeights);
    const type = TRAFFIC_TYPES[typeIdx];
    const a = this.pool.pop() || { body: new TrafficBody() };
    a.type = typeIdx;
    a.pathId = laneId;
    a.onConnector = false;
    a.s = s;
    a.speed = lane.speed * 0.7;
    a.desire = this.rng.float(0.82, 1.06) * (type.bus ? 0.8 : 1);
    a.nextCon = this.pickNext(lane);
    a.knocked = 0;
    a.waitBlocked = 0;
    a.honkCooldown = 0;
    a.braking = false;
    a.ignore = null;
    a.ignoreTimer = 0;
    a.halfL = type.dims.length / 2;
    a.halfW = type.dims.width / 2;
    a.color = type.fixedPaint ? 0xffffff : type.taxi ? 0xf2c230 : type.bus ? this.rng.pick([0xe8e8e8, 0x2a6ab0, 0xd04030]) : this.rng.weighted(PAINT);
    const b = a.body;
    b.halfL = a.halfL;
    b.halfW = a.halfW;
    b.spec = { mass: type.mass };
    b.inertia = type.mass * (type.dims.length ** 2 + type.dims.width ** 2) / 12;
    b.vx = b.vz = b.r = 0;
    this.placeOnPath(a);
    this.agents.push(a);
    return a;
  }

  pickNext(lane) {
    if (!lane.next.length) return -1;
    // Prefer going straight a little more often.
    const opts = lane.next.map((id) => [id, this.graph.connectors[id].turn === 'straight' ? 2.2 : 1]);
    return this.rng.weighted(opts);
  }

  placeOnPath(a) {
    const path = this.pathOf(a).path;
    path.sample(a.s, tmp);
    a.body.x = tmp.x;
    a.body.z = tmp.z;
    a.body.yaw = Math.atan2(-tmp.dx, -tmp.dz);
    a.fx = tmp.dx;
    a.fz = tmp.dz;
  }

  // Fill the city around the player at start / after teleport.
  populate(px, pz) {
    for (const a of this.agents) this.pool.push(a);
    this.agents.length = 0;
    let tries = 0;
    while (this.agents.length < this.max && tries < this.max * 30) {
      tries++;
      this.trySpawn(px, pz, 25, 230, null);
    }
  }

  trySpawn(px, pz, minD, maxD, camFwd) {
    const lanes = this.graph.lanes;
    const lane = lanes[Math.floor(this.rng.next() * lanes.length)];
    const len = lane.path.len;
    if (len < 20) return false;
    const s = this.rng.float(6, len - 10);
    lane.path.sample(s, tmp);
    const d = Math.hypot(tmp.x - px, tmp.z - pz);
    if (d < minD || d > maxD) return false;
    if (camFwd && d < 160) {
      // Don't pop cars into existence in plain view.
      const dot = ((tmp.x - px) * camFwd.x + (tmp.z - pz) * camFwd.z) / d;
      if (dot > 0.35) return false;
    }
    for (const o of this.agents) {
      if (Math.hypot(o.body.x - tmp.x, o.body.z - tmp.z) < 14) return false;
    }
    this.spawn(lane.id, s);
    return true;
  }

  /**
   * @param {number} dt
   * @param {object} player VehiclePhysics of the player
   * @param {{x,z}} camFwd camera forward on the ground plane
   */
  update(dt, player, camFwd) {
    this.time += dt;
    this.events.length = 0;
    const px = player.x;
    const pz = player.z;
    // Despawn far agents.
    for (let i = this.agents.length - 1; i >= 0; i--) {
      const a = this.agents[i];
      const d = Math.hypot(a.body.x - px, a.body.z - pz);
      if (d > 290 || (a.knocked && d > 140)) {
        this.pool.push(a);
        this.agents.splice(i, 1);
      }
    }
    // Spawn to keep the population up (thinner in the small hours).
    const target = Math.round(this.max * (this.density ?? 1));
    for (let k = 0; k < 4 && this.agents.length < target; k++) this.trySpawn(px, pz, 90, 250, camFwd);

    const pfx = -Math.sin(player.yaw);
    const pfz = -Math.cos(player.yaw);
    const playerSpeedAlong = player.vx * pfx + player.vz * pfz;
    for (const a of this.agents) {
      if (a.knocked > 0) {
        this.updateKnocked(a, dt);
        continue;
      }
      const pathObj = this.pathOf(a);
      const lane = a.onConnector ? null : pathObj;
      // Drivers ease off in the rain.
      const vmax = (a.onConnector ? pathObj.speed : lane.speed) * a.desire * (1 - 0.15 * (this.rain || 0));
      // ---- find the nearest obstacle ahead ----
      let gap = 1e9;
      let leadV = 0;
      let leadIsPlayer = false;
      const fx = a.fx;
      const fz = a.fz;
      const bx = a.body.x;
      const bz = a.body.z;
      const look = 12 + a.speed * 2.6;
      for (const o of this.agents) {
        if (o === a || o === a.ignore) continue;
        const dx = o.body.x - bx;
        const dz = o.body.z - bz;
        const ahead = dx * fx + dz * fz;
        if (ahead <= 0 || ahead > look) continue;
        const lat = Math.abs(dx * -fz + dz * fx);
        if (lat > a.halfW + o.halfW + 0.35) continue;
        const g = ahead - a.halfL - o.halfL;
        if (g < gap) {
          gap = g;
          leadV = o.knocked ? 0 : o.speed * (o.fx * fx + o.fz * fz);
          leadIsPlayer = false;
        }
      }
      {
        const dx = px - bx;
        const dz = pz - bz;
        const ahead = dx * fx + dz * fz;
        if (ahead > 0 && ahead < look + 5) {
          const lat = Math.abs(dx * -fz + dz * fx);
          if (lat < a.halfW + player.halfW + 0.6) {
            const g = ahead - a.halfL - player.halfL;
            if (g < gap) {
              gap = g;
              leadV = Math.max(0, playerSpeedAlong * (pfx * fx + pfz * fz));
              leadIsPlayer = true;
            }
          }
        }
      }
      // ---- traffic signal at the end of the lane ----
      if (lane && lane.stopOffset > 0) {
        const node = this.layout.nodes[lane.to];
        const st = signalState(node, lane.axis, this.time);
        const toStop = lane.path.len - lane.stopOffset - a.s - a.halfL;
        if (toStop > -0.5 && st !== 'green') {
          const canStop = toStop > (a.speed * a.speed) / (2 * 4.5) - 1;
          if (st === 'red' || canStop) {
            if (toStop < gap) {
              gap = Math.max(toStop, 0.01);
              leadV = 0;
              leadIsPlayer = false;
            }
          }
        }
      }
      // ---- IDM ----
      const aMax = 2.2;
      const bComf = 3.2;
      const s0 = 2.2;
      const T = 1.2;
      const v = a.speed;
      let acc = aMax * (1 - Math.pow(v / Math.max(vmax, 0.1), 4));
      if (gap < 1e8) {
        const dv = v - leadV;
        const sStar = s0 + Math.max(0, v * T + (v * dv) / (2 * Math.sqrt(aMax * bComf)));
        acc -= aMax * Math.pow(sStar / Math.max(gap, 0.1), 2);
      }
      acc = clamp(acc, -9, aMax);
      a.braking = acc < -0.6 || (v < 0.3 && gap < 6);
      a.speed = Math.max(0, v + acc * dt);
      if (gap < 0.2) a.speed = 0;

      // ---- stuck detection: honk at the player, break AI deadlocks ----
      if (a.speed < 0.2 && gap < 4) {
        a.waitBlocked += dt;
        if (leadIsPlayer && a.waitBlocked > 2.5 && a.honkCooldown <= 0) {
          this.events.push({ type: 'honk', x: bx, z: bz });
          a.honkCooldown = 4 + this.rng.float(0, 3);
        }
        if (!leadIsPlayer && a.waitBlocked > 7 && !(lane && lane.stopOffset > 0 && lane.path.len - a.s < 12)) {
          // Ghost through whoever is blocking us (rare intersection deadlock).
          a.ignoreTimer = 3;
          a.ignore = this.nearestAhead(a);
          a.waitBlocked = 0;
        }
      } else a.waitBlocked = 0;
      a.honkCooldown -= dt;
      if (a.ignoreTimer > 0) {
        a.ignoreTimer -= dt;
        if (a.ignoreTimer <= 0) a.ignore = null;
      }

      // ---- advance along the path ----
      a.s += a.speed * dt;
      let guard = 0;
      while (a.s > this.pathOf(a).path.len && guard++ < 3) {
        const cur = this.pathOf(a);
        a.s -= cur.path.len;
        if (a.onConnector) {
          a.onConnector = false;
          a.pathId = cur.to;
          a.nextCon = this.pickNext(this.graph.lanes[a.pathId]);
        } else if (a.nextCon >= 0) {
          a.onConnector = true;
          a.pathId = a.nextCon;
        } else {
          a.s = cur.path.len;
          a.speed = 0;
          break;
        }
      }
      this.placeOnPath(a);
    }
  }

  nearestAhead(a) {
    let best = null;
    let bd = 1e9;
    for (const o of this.agents) {
      if (o === a) continue;
      const dx = o.body.x - a.body.x;
      const dz = o.body.z - a.body.z;
      const ahead = dx * a.fx + dz * a.fz;
      const d = Math.hypot(dx, dz);
      if (ahead > 0 && d < bd) {
        bd = d;
        best = o;
      }
    }
    return best;
  }

  updateKnocked(a, dt) {
    const b = a.body;
    const k = Math.exp(-2.2 * dt);
    b.vx *= k;
    b.vz *= k;
    b.r *= Math.exp(-3 * dt);
    b.x += b.vx * dt;
    b.z += b.vz * dt;
    b.yaw += b.r * dt;
    resolveStatic(this.collision, b);
    a.speed = Math.hypot(b.vx, b.vz);
    a.fx = -Math.sin(b.yaw);
    a.fz = -Math.cos(b.yaw);
    a.braking = true;
    a.knocked += dt;
    if (a.knocked > 2.5 && a.honkCooldown <= 0) {
      this.events.push({ type: 'honk', x: b.x, z: b.z, angry: true });
      a.honkCooldown = 6;
    }
    a.honkCooldown -= dt;
  }

  /**
   * Collide the player with nearby traffic (called every physics sub-step).
   * Returns impact speed.
   */
  collidePlayer(p) {
    let impact = 0;
    for (const a of this.agents) {
      const b = a.body;
      const dx = b.x - p.x;
      const dz = b.z - p.z;
      if (dx * dx + dz * dz > 100) continue;
      if (!a.knocked) {
        // Lane-driven car: give it a velocity for the impulse exchange.
        b.vx = a.fx * a.speed;
        b.vz = a.fz * a.speed;
        b.r = 0;
      }
      const hit = obbVsObb(p, b);
      if (!hit) continue;
      const mP = p.spec.mass;
      const mA = b.spec.mass;
      const wP = mA / (mP + mA);
      p.x += hit.nx * hit.depth * wP;
      p.z += hit.nz * hit.depth * wP;
      b.x -= hit.nx * hit.depth * (1 - wP);
      b.z -= hit.nz * hit.depth * (1 - wP);
      // Contact point: midway between centres, pushed to the player's surface.
      const cx = (p.x + b.x) / 2;
      const cz = (p.z + b.z) / 2;
      const rxP = cx - p.x;
      const rzP = cz - p.z;
      const rxA = cx - b.x;
      const rzA = cz - b.z;
      const vPx = p.vx + p.r * rzP;
      const vPz = p.vz - p.r * rxP;
      const vAx = b.vx + b.r * rzA;
      const vAz = b.vz - b.r * rxA;
      const vn = (vPx - vAx) * hit.nx + (vPz - vAz) * hit.nz;
      if (vn >= 0) continue;
      const rnP = rzP * hit.nx - rxP * hit.nz;
      const rnA = rzA * hit.nx - rxA * hit.nz;
      const j = -(1.25 * vn) / (1 / mP + 1 / mA + (rnP * rnP) / p.inertia + (rnA * rnA) / b.inertia);
      p.applyImpulse(j * hit.nx, j * hit.nz, cx, cz);
      b.applyImpulse(-j * hit.nx, -j * hit.nz, cx, cz);
      impact = Math.max(impact, -vn);
      if (-vn > 1.2 || a.knocked) {
        if (!a.knocked) a.knocked = 0.001;
      } else {
        a.speed = 0;
      }
    }
    return impact;
  }

  render(night, cam = null) {
    const counts = new Array(this.meshes.length).fill(0);
    const nearCounts = new Array(this.meshes.length).fill(0);
    const m = this.m;
    let li = 0;
    const lights = this.lights;
    const headOn = night > 0.25;
    for (const a of this.agents) {
      const nm = this.nearMeshes[a.type];
      const near = nm && cam && nearCounts[a.type] < NEAR_MAX && (a.body.x - cam.x) ** 2 + (a.body.z - cam.z) ** 2 < NEAR_DIST * NEAR_DIST;
      const mesh = near ? nm : this.meshes[a.type];
      const i = near ? nearCounts[a.type]++ : counts[a.type]++;
      const b = a.body;
      this.q.setFromAxisAngle(this.up, b.yaw);
      // Cars roll over mission stunt ramps instead of clipping through them.
      this.v.set(b.x, this.rampHeight ? this.rampHeight(b.x, b.z) : 0, b.z);
      m.compose(this.v, this.q, this.s);
      mesh.setMatrixAt(i, m);
      this.col.setHex(a.color);
      mesh.setColorAt(i, this.col);
      // Lights.
      const dims = TRAFFIC_TYPES[a.type].dims;
      const fx = -Math.sin(b.yaw);
      const fz = -Math.cos(b.yaw);
      const rx = Math.cos(b.yaw);
      const rz = -Math.sin(b.yaw);
      const hy = dims.height * (a.type === 7 ? 0.2 : 0.36);
      for (const side of [-1, 1]) {
        // Tail.
        const tx = b.x - fx * (dims.length / 2 + 0.05) + rx * side * dims.width * 0.34;
        const tz = b.z - fz * (dims.length / 2 + 0.05) + rz * side * dims.width * 0.34;
        m.makeTranslation(tx, hy + 0.12, tz);
        m.scale(this.v.set(0.9, 0.9, 0.9));
        lights.setMatrixAt(li, m);
        const tb = a.braking ? 2.2 : headOn ? 0.7 : 0.0;
        lights.setColorAt(li++, this.col.setRGB(tb, tb * 0.06, tb * 0.04));
        // Head.
        const hx = b.x + fx * (dims.length / 2 + 0.1) + rx * side * dims.width * 0.33;
        const hz = b.z + fz * (dims.length / 2 + 0.1) + rz * side * dims.width * 0.33;
        m.makeTranslation(hx, hy, hz);
        m.scale(this.v.set(1.4, 1.4, 1.4));
        lights.setMatrixAt(li, m);
        const hb = headOn ? 1.6 : 0;
        lights.setColorAt(li++, this.col.setRGB(hb, hb * 0.95, hb * 0.8));
      }
    }
    this.meshes.forEach((mesh, t) => {
      mesh.count = counts[t];
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    });
    this.nearMeshes.forEach((mesh, t) => {
      if (!mesh) return;
      mesh.count = nearCounts[t];
      mesh.instanceMatrix.needsUpdate = true;
      mesh.instanceColor.needsUpdate = true;
    });
    lights.count = li;
    lights.instanceMatrix.needsUpdate = true;
    lights.instanceColor.needsUpdate = true;
  }
}

function addTaxiSign(geometry, dims) {
  // Bake a roof sign into the merged geometry (vertex colour bright).
  const sign = new THREE.BoxGeometry(0.7, 0.22, 0.3).toNonIndexed();
  sign.translate(0, dims.height + 0.12, 0.1);
  for (const k of Object.keys(sign.attributes)) if (!['position', 'normal'].includes(k)) sign.deleteAttribute(k);
  const n = sign.attributes.position.count;
  sign.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3).fill(1.2), 3));
  const merged = mergeInto(geometry, sign);
  geometry.copy(merged);
}

function mergeInto(a, b) {
  const g = new THREE.BufferGeometry();
  for (const name of ['position', 'normal', 'color']) {
    const A = a.attributes[name].array;
    const B = b.attributes[name].array;
    const arr = new Float32Array(A.length + B.length);
    arr.set(A, 0);
    arr.set(B, A.length);
    g.setAttribute(name, new THREE.BufferAttribute(arr, 3));
  }
  g.computeBoundingSphere();
  return g;
}

function lightMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { uFar: shared.uFogFar },
    vertexShader: /* glsl */ `
      varying vec2 vUv; varying vec3 vCol; varying float vDist;
      void main() {
        vUv = uv; vCol = instanceColor;
        vec4 w = modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        float sc = length(instanceMatrix[0].xyz);
        vec3 camR = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
        vec3 camU = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
        w.xyz += (camR * position.x + camU * position.y) * sc;
        vDist = length(w.xyz - cameraPosition);
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */ `
      uniform float uFar; varying vec2 vUv; varying vec3 vCol; varying float vDist;
      void main() {
        float r = length(vUv - 0.5) * 2.0;
        float a = pow(max(1.0 - r, 0.0), 2.2) * (1.0 - smoothstep(uFar * 0.4, uFar * 0.7, vDist));
        gl_FragColor = vec4(vCol * a, 1.0);
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
}
