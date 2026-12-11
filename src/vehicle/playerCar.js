// The player's car: physics + detailed model + visual suspension, wheels,
// lights and per-step collision handling.
import { steeringWheelAngle } from './steering.js';
import * as THREE from 'three';
import { VehiclePhysics, SURFACES } from './physics.js';
import { buildPlayerCar } from './model.js';
import { resolveStatic } from '../world/collision.js';
import { SURF, SURF_NAMES } from '../world/ground.js';
import { PHYSICS_HZ } from '../config.js';
import { clamp, lerp } from '../core/rng.js';
import { shared } from '../world/environment.js';
import { glowMaterial } from '../world/props.js';

const STEP = 1 / PHYSICS_HZ;
// Enough sub-steps to stay real-time down to ~13 fps (main loop clamps dt to 75 ms).
const MAX_STEPS = 10;

export class PlayerCar {
  constructor(scene, spec, color, envMap, quality) {
    this.scene = scene;
    this.quality = quality;
    this.envMap = envMap;
    this.physics = new VehiclePhysics(spec);
    this.accum = 0;
    this.suspension = { y: 0, vy: 0, pitch: 0, roll: 0, pitchV: 0, rollV: 0 };
    this.groundY = 0;
    this.surfaceType = SURF.asphalt;
    this.events = { impact: 0, curb: 0, splash: false };
    this.lightsOn = false;
    this.headlightPool = makeHeadlightPool();
    scene.add(this.headlightPool);
    // Lamp glow sprites: two head (warm white), two tail (red).
    this.headGlow = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), glowMaterial(0xfff1d6, { billboard: true, strength: 1.5 }), 2);
    this.tailGlow = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), glowMaterial(0xff2a1a, { billboard: true, strength: 1.8 }), 2);
    for (const g of [this.headGlow, this.tailGlow]) {
      g.frustumCulled = false;
      g.renderOrder = 3;
      scene.add(g);
    }
    this.glowM = new THREE.Matrix4();
    this.glowV = new THREE.Vector3();
    this.setCar(spec, color);
  }

  setCar(spec, color) {
    const p = this.physics;
    const keep = { x: p.x, z: p.z, yaw: p.yaw };
    if (this.model) {
      this.scene.remove(this.model.root);
      this.model.root.traverse((o) => o.geometry && o.geometry.dispose());
    }
    this.spec = spec;
    this.color = color;
    p.setSpec(spec);
    p.reset(keep.x, keep.z, keep.yaw);
    this.model = buildPlayerCar(spec, color, this.envMap, { clearcoat: this.quality.name === 'high' || this.quality.clearcoat });
    this.scene.add(this.model.root);
    if (this.quality.shadows) this.model.root.traverse((o) => { if (o.isMesh && o !== this.model.root) o.castShadow = o.castShadow || false; });
  }

  setColor(color) {
    this.color = color;
    this.model.mats.paint.color.setHex(color);
  }

  teleport(x, z, yaw) {
    this.physics.reset(x, z, yaw);
    this.accum = 0;
    this.suspension.y = 0;
    this.suspension.vy = 0;
  }

  /**
   * @param {number} dt frame time
   * @param {object} input {throttle, brake, steer, handbrake}
   * @param {object} world {collision, ground, dynamic: fn(physics)->impact}
   */
  update(dt, input, world) {
    const p = this.physics;
    this.events.impact = 0;
    this.events.curb = 0;
    this.accum += dt;
    let steps = 0;
    while (this.accum >= STEP && steps < MAX_STEPS) {
      const type = world.ground.typeAt(p.x, p.z);
      this.surfaceType = type;
      p.surface = SURFACES[SURF_NAMES[type]];
      if (steps === 0) {
        // Road grade along the heading (for hill climbs).
        const fx = -Math.sin(p.yaw);
        const fz = -Math.cos(p.yaw);
        const ahead = world.ground.heightAt(p.x + fx * 1.5, p.z + fz * 1.5);
        const behind = world.ground.heightAt(p.x - fx * 1.5, p.z - fz * 1.5);
        const g = (ahead - behind) / 3;
        p.grade = Math.abs(g) < 0.6 ? g : 0; // ignore steps like curbs
      }
      p.step(STEP, input);
      const hit = resolveStatic(world.collision, p);
      if (world.dynamic) this.events.impact = Math.max(this.events.impact, world.dynamic(p));
      this.events.impact = Math.max(this.events.impact, hit);
      this.accum -= STEP;
      steps++;
    }
    if (steps === MAX_STEPS) this.accum = 0;

    // Ground height under the car (curb bumps feed the suspension).
    const gh = world.ground.heightAt(p.x, p.z);
    if (Math.abs(gh - this.groundY) > 0.08 && p.speed > 1 && gh > -0.5) {
      this.events.curb = Math.abs(gh - this.groundY) * p.speed;
      this.suspension.vy += (this.groundY - gh) * 6 + Math.sign(gh - this.groundY) * 0.6;
    }
    // Smooth slopes are followed exactly; steps (curbs) ease in for a bump.
    if (Math.abs(gh - this.groundY) < 0.12 || Math.abs(this.physics.grade) > 0.02) this.groundY = gh;
    else this.groundY = lerp(this.groundY, gh, clamp(dt * 14, 0, 1));
    this.events.splash = world.ground.typeAt(p.x, p.z) === SURF.water && gh < -0.5;
    this.updateVisuals(dt);
  }

  updateVisuals(dt) {
    const p = this.physics;
    const m = this.model;
    const s = this.suspension;
    // Spring-damper suspension driven by acceleration (pitch/roll) and bumps.
    const k = 70;
    const c = 9;
    const tgtPitch = clamp(p.ax * 0.011, -0.07, 0.07); // nose up on accel (rotation.x +)
    const tgtRoll = clamp(-p.ay * 0.012, -0.08, 0.08);
    s.pitchV += ((tgtPitch - s.pitch) * k - s.pitchV * c) * dt;
    s.rollV += ((tgtRoll - s.roll) * k - s.rollV * c) * dt;
    s.vy += (-s.y * 90 - s.vy * 10) * dt;
    s.pitch += s.pitchV * dt;
    s.roll += s.rollV * dt;
    s.y += s.vy * dt;

    m.root.position.set(p.x, this.groundY, p.z);
    m.root.rotation.order = 'YXZ';
    m.root.rotation.y = p.yaw;
    this.pitch = lerp(this.pitch || 0, Math.atan(p.grade || 0), clamp(dt * 10, 0, 1));
    m.root.rotation.x = this.pitch;
    m.body.rotation.x = s.pitch;
    m.body.rotation.z = s.roll;
    m.body.position.y = s.y * 0.5;

    if (m.interior.group.visible) {
      const it = m.interior;
      it.wheel.rotation.z = -steeringWheelAngle(p.steerInput);
      const rpmMax = this.spec.electric ? 15000 : this.spec.redline;
      it.needles[0].rotation.z = Math.PI * 0.75 - Math.min(1, p.rpm / rpmMax) * Math.PI * 1.5;
      it.needles[1].rotation.z = Math.PI * 0.75 - Math.min(1, (p.speed * 3.6) / 260) * Math.PI * 1.5;
    }
    for (const w of m.wheels) {
      w.spin.rotation.x = -p.wheelRot;
      if (w.front) w.pivot.rotation.y = p.steer;
      w.pivot.position.y = w.baseY + Math.max(-0.05, s.y * 0.3);
    }

    // Lights: tail lights glow when braking, white reverse lights.
    const night = shared.uNight.value;
    const on = this.lightsOn || night > 0.35;
    const braking = p.brakeOut > 0.1 && p.speed > 0.3;
    if (m.asset) {
      // PBR lamps: emissive strength drives brightness (bloom picks it up).
      const tl = m.mats.taillight;
      const hl = m.mats.headlight;
      if (p.gear < 0) { tl.emissive.setRGB(1, 0.92, 0.9); tl.emissiveIntensity = 2.2; }
      else { tl.emissive.setRGB(1, 0.08, 0.04); tl.emissiveIntensity = braking ? 3.2 : on ? 1.2 : 0.12; }
      hl.emissiveIntensity = on ? 3.0 : 0;
    } else {
      const tail = m.mats.taillight.color;
      if (braking) tail.setRGB(2.4, 0.15, 0.1);
      else if (on) tail.setRGB(1.0, 0.05, 0.04);
      else tail.setRGB(0.35, 0.03, 0.03);
      const head = m.mats.headlight.color;
      if (on) head.setRGB(2.2, 2.1, 1.8);
      else head.setRGB(0.75, 0.75, 0.72);
      if (p.gear < 0) tail.setRGB(1.6, 1.4, 1.4);
    }

    // Glow sprites follow the lamp positions (only visible at night via uNight).
    {
      const parts = m.parts;
      const fx = -Math.sin(p.yaw);
      const fz = -Math.cos(p.yaw);
      const rx = Math.cos(p.yaw);
      const rz = -Math.sin(p.yaw);
      const w = this.spec.dims.width;
      const tailH = this.spec.dims.height * 0.5;
      for (let i = 0; i < 2; i++) {
        const sd = i ? 1 : -1;
        const hx = p.x + fx * -parts.noseZ + rx * sd * w * 0.33;
        const hz = p.z + fz * -parts.noseZ + rz * sd * w * 0.33;
        this.glowM.makeTranslation(hx, this.groundY + parts.lightY, hz);
        this.glowM.scale(this.glowV.setScalar(on ? 1.6 : 0.001));
        this.headGlow.setMatrixAt(i, this.glowM);
        const tx = p.x + fx * -parts.tailZ + rx * sd * w * 0.34;
        const tz = p.z + fz * -parts.tailZ + rz * sd * w * 0.34;
        this.glowM.makeTranslation(tx, this.groundY + tailH, tz);
        this.glowM.scale(this.glowV.setScalar(braking ? 1.5 : on ? 0.9 : 0.001));
        this.tailGlow.setMatrixAt(i, this.glowM);
      }
      this.headGlow.instanceMatrix.needsUpdate = true;
      this.tailGlow.instanceMatrix.needsUpdate = true;
    }

    // Headlight pool on the road ahead (additive decal).
    const pool = this.headlightPool;
    pool.visible = on && night > 0.05;
    if (pool.visible) {
      const fx = -Math.sin(p.yaw);
      const fz = -Math.cos(p.yaw);
      pool.position.set(p.x + fx * 11, this.groundY + 0.06, p.z + fz * 11);
      pool.rotation.set(-Math.PI / 2, p.yaw, 0, 'YXZ');
      pool.material.uniforms.uStrength.value = Math.max(night, this.lightsOn ? 0.5 : 0);
    }
  }

  setCockpit(on) {
    this.model.interior.group.visible = on;
    if (this.model.asset) {
      // From inside: see out through the glass, and see pillars/roof from behind.
      const mats = this.model.mats;
      mats.glass.opacity = on ? 0.12 : 0.86;
      mats.paint.side = on ? THREE.DoubleSide : THREE.FrontSide;
      mats.paint.needsUpdate = true;
    }
  }

  get position() {
    return this.model.root.position;
  }
}

function makeHeadlightPool() {
  const mat = new THREE.ShaderMaterial({
    uniforms: { uStrength: { value: 1 } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: /* glsl */ `
      uniform float uStrength; varying vec2 vUv;
      void main(){
        // Two overlapping lobes (left/right lamps), brighter near the car.
        vec2 p = vUv - vec2(0.5, 0.0);
        float lobe = 0.0;
        for (int i = 0; i < 2; i++) {
          vec2 q = p - vec2(i == 0 ? -0.12 : 0.12, 0.0);
          float w = 0.16 + vUv.y * 0.32;
          lobe += exp(-pow(q.x / w, 2.0) * 2.5);
        }
        float fade = smoothstep(0.0, 0.12, vUv.y) * (1.0 - smoothstep(0.55, 1.0, vUv.y));
        gl_FragColor = vec4(vec3(1.0, 0.93, 0.8) * lobe * fade * 0.5 * uStrength, 1.0);
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  // Plane of 11 x 20 m; v runs from the car (0) to far ahead (1).
  const geo = new THREE.PlaneGeometry(11, 20);
  // Rotate uv so v=0 is nearest the car: plane's local +y points forward after rotation.
  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = 2;
  return mesh;
}
