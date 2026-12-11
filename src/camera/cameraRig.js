// Camera modes: chase (far/near), bumper, cinematic roadside, and a free
// orbit used on the title screen and garage.
import * as THREE from 'three';
import { clamp, damp, lerp, wrapAngle } from '../core/rng.js';

export const CAM_MODES = ['chase', 'near', 'cockpit', 'bumper', 'cinematic'];

export class CameraRig {
  constructor(camera) {
    this.camera = camera;
    this.mode = 'chase';
    this.yaw = 0;
    this.pos = new THREE.Vector3(0, 5, 10);
    this.look = new THREE.Vector3();
    this.shake = 0;
    this.lookBack = false;
    this.cine = { pos: new THREE.Vector3(), timer: 0 };
    this.orbit = { angle: 0, radius: 9, height: 2.6, target: new THREE.Vector3() };
    this.fovBase = 62;
    this.tmp = new THREE.Vector3();
    this.collision = null;
  }

  cycle() {
    const i = CAM_MODES.indexOf(this.mode);
    this.mode = CAM_MODES[(i + 1) % CAM_MODES.length];
    this.cine.timer = 0;
    return this.mode;
  }

  addShake(amount) {
    this.shake = Math.min(1.2, this.shake + amount);
  }

  snap(car) {
    this.yaw = car.physics.yaw;
    this.update(1, car, true);
  }

  update(dt, car, snap = false) {
    const p = car.physics;
    const cam = this.camera;
    const speed = p.speed;
    const carPos = car.position;
    // Chase direction follows the velocity when moving, the nose when slow.
    let targetYaw = p.yaw;
    if (speed > 3 && p.forwardSpeed > 0) {
      const velYaw = Math.atan2(-p.vx, -p.vz);
      targetYaw = p.yaw + clamp(wrapAngle(velYaw - p.yaw), -0.6, 0.6) * 0.6;
    }
    if (p.gear < 0 && speed > 1) targetYaw = p.yaw;
    const dy = wrapAngle(targetYaw - this.yaw);
    this.yaw = snap ? targetYaw : this.yaw + dy * (1 - Math.exp(-dt * (3.2 + speed * 0.05)));
    const yaw = this.lookBack ? this.yaw + Math.PI : this.yaw;
    const fx = -Math.sin(yaw);
    const fz = -Math.cos(yaw);

    let fov = this.fovBase;
    if (this.mode === 'chase' || this.mode === 'near') {
      const near = this.mode === 'near';
      // Parking assist eases the camera up into a near-overhead view.
      this.assist = damp(this.assist || 0, this.parkingAssist ? 1 : 0, 2.5, dt);
      const dist = (near ? 5.2 : 7.4) + clamp(speed * 0.045, 0, 2.2) + car.spec.dims.length * 0.35 - this.assist * 2.0;
      const height = (near ? 1.9 : 2.7) + car.spec.dims.height * 0.35 + this.assist * 4.2;
      const want = this.tmp.set(carPos.x - fx * dist, carPos.y + height, carPos.z - fz * dist);
      this.pullIn(carPos, want);
      if (snap) this.pos.copy(want);
      else {
        // Stiffer follow at very high speed so a 400 km/h car doesn't shrink
        // into the distance (lag ≈ v / stiffness).
        const k = 1 - Math.exp(-dt * (9 + Math.max(0, speed - 30) * 0.35));
        this.pos.lerp(want, k);
        // Never let the camera lag too far behind at high speed.
        this.pos.y = lerp(this.pos.y, want.y, 1 - Math.exp(-dt * 6));
      }
      this.look.set(carPos.x + fx * 3.5 * (1 - this.assist * 0.3), carPos.y + 1.15 - this.assist * 0.6, carPos.z + fz * 3.5 * (1 - this.assist * 0.3));
      fov = this.fovBase + clamp((speed - 10) * 0.35, 0, 18);
    } else if (this.mode === 'cockpit') {
      // Driver's eye, riding the suspension; looks back with the mirror key.
      const it = car.model.interior;
      car.model.body.updateMatrixWorld();
      this.pos.copy(it.head);
      car.model.body.localToWorld(this.pos);
      this.tmp.set(it.head.x, it.head.y - 0.9, it.head.z + (this.lookBack ? 12 : -12));
      car.model.body.localToWorld(this.tmp);
      this.look.copy(this.tmp);
      fov = 64 + clamp((speed - 10) * 0.22, 0, 10);
    } else if (this.mode === 'bumper') {
      const fy = -Math.sin(p.yaw + (this.lookBack ? Math.PI : 0));
      const fzz = -Math.cos(p.yaw + (this.lookBack ? Math.PI : 0));
      const h = car.spec.dims.height * 0.78;
      this.pos.set(carPos.x + fy * 0.3, carPos.y + h, carPos.z + fzz * 0.3);
      this.look.set(carPos.x + fy * 20, carPos.y + h - 0.6, carPos.z + fzz * 20);
      fov = 70 + clamp((speed - 10) * 0.3, 0, 15);
    } else if (this.mode === 'cinematic') {
      // Roadside shots that re-place themselves ahead of the car.
      this.cine.timer -= dt;
      const d = this.cine.pos.distanceTo(carPos);
      if (this.cine.timer <= 0 || d > 70) {
        const ahead = 20 + speed * 2.2;
        const side = (Math.random() > 0.5 ? 1 : -1) * (5 + Math.random() * 6);
        const rx = Math.cos(p.yaw);
        const rz = -Math.sin(p.yaw);
        const pfx = -Math.sin(p.yaw);
        const pfz = -Math.cos(p.yaw);
        this.cine.pos.set(carPos.x + pfx * ahead + rx * side, carPos.y + 1 + Math.random() * 3, carPos.z + pfz * ahead + rz * side);
        this.cine.timer = 5 + Math.random() * 3;
      }
      this.pos.copy(this.cine.pos);
      this.look.set(carPos.x, carPos.y + 0.8, carPos.z);
      fov = clamp(70 - d * 0.6, 22, 60);
    }

    // Nitro: wider FOV punch (eased in/out) for the sense of speed.
    this.boostFx = damp(this.boostFx || 0, this.boost ? 1 : 0, this.boost ? 5 : 2.5, dt);
    if (this.mode !== 'cinematic') fov += this.boostFx * 12;

    // Shake: impacts plus a little high-speed buzz.
    this.shake = damp(this.shake, 0, 4, dt);
    const buzz = clamp((speed - 30) / 40, 0, 1) * 0.04 + this.boostFx * 0.05;
    const s = this.shake * 0.35 + buzz;
    cam.position.copy(this.pos);
    if (s > 0.001) {
      cam.position.x += (Math.random() - 0.5) * s;
      cam.position.y += (Math.random() - 0.5) * s;
      cam.position.z += (Math.random() - 0.5) * s;
    }
    cam.lookAt(this.look);
    // Cockpit needs a close near plane for the wheel and dashboard.
    const near = this.mode === 'cockpit' ? 0.06 : 0.3;
    if (Math.abs(cam.fov - fov) > 0.05 || cam.near !== near) {
      cam.fov = snap ? fov : damp(cam.fov, fov, 3, dt);
      cam.near = near;
      cam.updateProjectionMatrix();
    }
  }

  // Pull the camera toward the car if a building sits in between.
  pullIn(from, to) {
    if (!this.collision) return;
    const steps = 6;
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const x = from.x + (to.x - from.x) * t;
      const z = from.z + (to.z - from.z) * t;
      if (this.collision.pointInside(x, z)) {
        const k = Math.max(0.25, (i - 1) / steps);
        to.x = from.x + (to.x - from.x) * k;
        to.z = from.z + (to.z - from.z) * k;
        to.y = from.y + (to.y - from.y) * Math.max(k, 0.6) + 0.5;
        return;
      }
    }
  }

  // Slow orbit around a point (title/garage).
  updateOrbit(dt, target, speed = 0.12, shift = 0) {
    const o = this.orbit;
    o.angle += dt * speed;
    o.target.lerp(target, 1 - Math.exp(-dt * 4));
    this.camera.position.set(o.target.x + Math.sin(o.angle) * o.radius, o.target.y + o.height, o.target.z + Math.cos(o.angle) * o.radius);
    // Optional sideways shift keeps the subject clear of a left-hand UI panel.
    const rx = Math.cos(o.angle);
    const rz = -Math.sin(o.angle);
    this.camera.lookAt(o.target.x - rx * shift, o.target.y + 0.7, o.target.z - rz * shift);
    const fov = Math.max(30, Math.min(55, 38 + o.radius * 0.6));
    if (Math.abs(this.camera.fov - fov) > 0.1) {
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
    }
  }
}
