// Nitro pickups: glowing canisters that refill the booster when driven
// through. One instanced mesh for all of them (single draw call), plus a
// glow halo instance each. Used by the track modes and by mission routes.
import * as THREE from 'three';

export const PICKUP = { radius: 3.4, refill: 0.35, respawn: 18 };

/** Pure collection test (2D distance + height window for jumps). */
export function touches(item, x, y, z) {
  const dx = x - item.x;
  const dz = z - item.z;
  return dx * dx + dz * dz < PICKUP.radius * PICKUP.radius && Math.abs(y - item.y) < 3;
}

export class NitroPickups {
  constructor(max = 48) {
    this.max = max;
    this.items = [];
    this.time = 0;
    this.group = new THREE.Group();
    this.group.name = 'nitro-pickups';
    if (typeof document === 'undefined') return; // unit tests: logic only
    const body = new THREE.CylinderGeometry(0.38, 0.38, 1.25, 14);
    const mat = new THREE.MeshStandardMaterial({ color: 0x1d5cff, emissive: 0x2f7dff, emissiveIntensity: 1.6, metalness: 0.6, roughness: 0.25 });
    this.mesh = new THREE.InstancedMesh(body, mat, max);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    const ring = new THREE.TorusGeometry(1.05, 0.07, 6, 28);
    ring.rotateX(Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({ color: 0x7fd0ff, transparent: true, opacity: 0.85, depthWrite: false, blending: THREE.AdditiveBlending });
    this.rings = new THREE.InstancedMesh(ring, ringMat, max);
    this.rings.count = 0;
    this.rings.frustumCulled = false;
    this.group.add(this.mesh, this.rings);
    this.m = new THREE.Matrix4();
    this.q = new THREE.Quaternion();
    this.e = new THREE.Euler();
    this.v = new THREE.Vector3();
    this.s = new THREE.Vector3(1, 1, 1);
  }

  add(x, z, y = 0, { respawn = true } = {}) {
    if (this.items.length >= this.max) return null;
    const it = { x, y, z, active: true, timer: 0, respawn, phase: this.items.length * 0.7 };
    this.items.push(it);
    return it;
  }

  clear() {
    this.items.length = 0;
    if (this.mesh) this.mesh.count = this.rings.count = 0;
  }

  /** Shift everything (floating origin on the endless highway). */
  shift(dx, dz) {
    for (const it of this.items) {
      it.x += dx;
      it.z += dz;
    }
  }

  /**
   * @returns {number} pickups collected this frame
   */
  update(dt, carX, carY, carZ) {
    this.time += dt;
    let got = 0;
    for (const it of this.items) {
      if (!it.active) {
        if (it.respawn) {
          it.timer -= dt;
          if (it.timer <= 0) it.active = true;
        }
        continue;
      }
      if (touches(it, carX, carY, carZ)) {
        it.active = false;
        it.timer = PICKUP.respawn;
        got++;
      }
    }
    if (this.mesh) this.render();
    return got;
  }

  render() {
    let n = 0;
    for (const it of this.items) {
      if (!it.active) continue;
      const bob = Math.sin(this.time * 2.4 + it.phase) * 0.18;
      this.e.set(0.25, this.time * 2 + it.phase, 0);
      this.q.setFromEuler(this.e);
      this.v.set(it.x, it.y + 1.25 + bob, it.z);
      this.m.compose(this.v, this.q, this.s);
      this.mesh.setMatrixAt(n, this.m);
      this.m.makeTranslation(it.x, it.y + 0.12, it.z);
      const pulse = 1 + Math.sin(this.time * 4 + it.phase) * 0.12;
      this.m.scale(this.v.set(pulse, 1, pulse));
      this.rings.setMatrixAt(n, this.m);
      n++;
    }
    this.mesh.count = this.rings.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.rings.instanceMatrix.needsUpdate = true;
  }
}
