// Pedestrians strolling around city blocks. They never get hurt: when a car
// comes at them they leap clear (and the game counts it as a near miss).
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { SIDEWALK, CURB_H } from '../world/layout.js';
import { RNG } from '../core/rng.js';

const SHIRTS = [0xd8434a, 0x3a6fd8, 0xf2f2f2, 0x2a2a2e, 0xe0a83a, 0x4caf7a, 0x9a5ad0, 0xf07a3a, 0x6ab0d8, 0xc8b090];
const SKIN = [0xf1c8a8, 0xd9a47a, 0xa8714a, 0x6e4a32];

export function personGeometry() {
  const parts = [];
  const add = (g, hex, part) => {
    const geo = g.index ? g.toNonIndexed() : g;
    for (const k of Object.keys(geo.attributes)) if (!['position', 'normal'].includes(k)) geo.deleteAttribute(k);
    const n = geo.attributes.position.count;
    const c = new THREE.Color(hex);
    const col = new Float32Array(n * 3);
    const pr = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      col.set([c.r, c.g, c.b], i * 3);
      pr[i] = part;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.setAttribute('aPart', new THREE.BufferAttribute(pr, 1));
    parts.push(geo);
  };
  // part ids: 0 torso(tinted), 1 legs, 2 head(skin), 3 left arm, 4 right arm, 5 left leg, 6 right leg
  add(new THREE.CylinderGeometry(0.2, 0.17, 0.62, 6).translate(0, 1.22, 0), 0xffffff, 0);
  add(new THREE.BoxGeometry(0.14, 0.82, 0.16).translate(-0.1, 0.45, 0), 0x2a3140, 5);
  add(new THREE.BoxGeometry(0.14, 0.82, 0.16).translate(0.1, 0.45, 0), 0x2a3140, 6);
  add(new THREE.SphereGeometry(0.13, 8, 6).translate(0, 1.68, 0), 0xffffff, 2);
  add(new THREE.BoxGeometry(0.09, 0.6, 0.1).translate(-0.26, 1.2, 0), 0xffffff, 3);
  add(new THREE.BoxGeometry(0.09, 0.6, 0.1).translate(0.26, 1.2, 0), 0xffffff, 4);
  const g = mergeGeometries(parts, false);
  g.computeBoundingSphere();
  return g;
}

function personMaterial() {
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
attribute float aPart;
attribute vec3 aSkin;
attribute float aPhase;`)
      .replace('#include <color_vertex>', `#include <color_vertex>
// Skin for head and hands; instance colour only tints clothing.
if (aPart > 1.5 && aPart < 2.5) vColor = aSkin;
else if (aPart > 0.5) vColor = vColor;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
float ph = aPhase;
float swing = sin(ph) * 0.5;
if (aPart > 2.5 && aPart < 3.5) { transformed.z += swing * (1.5 - transformed.y) * 0.5; }
if (aPart > 3.5 && aPart < 4.5) { transformed.z -= swing * (1.5 - transformed.y) * 0.5; }
if (aPart > 4.5 && aPart < 5.5) { transformed.z -= swing * (0.9 - transformed.y) * 0.6; }
if (aPart > 5.5) { transformed.z += swing * (0.9 - transformed.y) * 0.6; }
transformed.y += abs(cos(ph)) * 0.04;`);
  };
  mat.customProgramCacheKey = () => 'ped-v1';
  return mat;
}

export class Pedestrians {
  constructor(scene, layout, quality) {
    this.layout = layout;
    this.max = quality.pedestrians;
    this.rng = new RNG(99);
    this.peds = [];
    const geo = personGeometry();
    this.skin = new Float32Array(this.max * 3);
    this.phase = new Float32Array(this.max);
    geo.setAttribute('aSkin', new THREE.InstancedBufferAttribute(this.skin, 3));
    geo.setAttribute('aPhase', new THREE.InstancedBufferAttribute(this.phase, 1));
    this.mesh = new THREE.InstancedMesh(geo, personMaterial(), this.max);
    this.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(this.max * 3), 3);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = quality.shadows;
    scene.add(this.mesh);
    // Walkable blocks: those with sidewalks in busy districts.
    this.blocks = layout.blocks.filter((b) => b.kind !== 'park');
    this.m = new THREE.Matrix4();
    this.q = new THREE.Quaternion();
    this.p = new THREE.Vector3();
    this.s = new THREE.Vector3(1, 1, 1);
    this.up = new THREE.Vector3(0, 1, 0);
    this.c = new THREE.Color();
    this.nearMisses = 0;
  }

  // Position on the sidewalk loop of block b at perimeter distance t.
  loopPos(b, inset, t, out) {
    const x0 = b.x0 - SIDEWALK + inset;
    const x1 = b.x1 + SIDEWALK - inset;
    const z0 = b.z0 - SIDEWALK + inset;
    const z1 = b.z1 + SIDEWALK - inset;
    const w = x1 - x0;
    const d = z1 - z0;
    const per = 2 * (w + d);
    t = ((t % per) + per) % per;
    if (t < w) { out.x = x0 + t; out.z = z0; out.dx = 1; out.dz = 0; } else if (t < w + d) { out.x = x1; out.z = z0 + (t - w); out.dx = 0; out.dz = 1; } else if (t < 2 * w + d) { out.x = x1 - (t - w - d); out.z = z1; out.dx = -1; out.dz = 0; } else { out.x = x0; out.z = z1 - (t - 2 * w - d); out.dx = 0; out.dz = -1; }
    return per;
  }

  spawn(px, pz, minD, maxD) {
    const b = this.rng.pick(this.blocks);
    const inset = this.rng.float(0.9, SIDEWALK - 0.7);
    const t = this.rng.float(0, 1000);
    const o = {};
    this.loopPos(b, inset, t, o);
    const d = Math.hypot(o.x - px, o.z - pz);
    if (d < minD || d > maxD) return false;
    this.peds.push({
      b, inset, t, dir: this.rng.chance(0.5) ? 1 : -1, speed: this.rng.float(1.0, 1.6),
      shirt: this.rng.pick(SHIRTS), skin: this.rng.pick(SKIN), phase: this.rng.float(0, 6),
      x: o.x, z: o.z, yaw: 0, dodge: 0, dodgeX: 0, dodgeZ: 0, pause: 0, scale: this.rng.float(0.92, 1.08),
    });
    return true;
  }

  update(dt, player) {
    const px = player.x;
    const pz = player.z;
    for (let i = this.peds.length - 1; i >= 0; i--) {
      const p = this.peds[i];
      if (Math.hypot(p.x - px, p.z - pz) > 170) this.peds.splice(i, 1);
    }
    for (let k = 0; k < 6 && this.peds.length < this.max; k++) this.spawn(px, pz, this.peds.length < this.max / 2 ? 10 : 70, 150);
    const fx = -Math.sin(player.yaw);
    const fz = -Math.cos(player.yaw);
    const o = {};
    for (const p of this.peds) {
      if (p.pause > 0) p.pause -= dt;
      else {
        p.t += p.dir * p.speed * dt;
        p.phase += p.speed * dt * 5.5;
      }
      if (this.rng.next() < dt * 0.02) p.pause = this.rng.float(1, 4);
      this.loopPos(p.b, p.inset, p.t, o);
      // Dodge: leap away from an approaching car.
      const dx = o.x + p.dodgeX - px;
      const dz = o.z + p.dodgeZ - pz;
      const ahead = dx * fx + dz * fz;
      const lat = dx * -fz + dz * fx;
      if (player.speed > 2.5 && ahead > 0 && ahead < 4 + player.speed * 0.7 && Math.abs(lat) < player.halfW + 1.2 && p.dodge <= 0) {
        p.dodge = 1.2;
        const away = lat >= 0 ? 1 : -1;
        p.dodgeVX = -fz * away * 5.5;
        p.dodgeVZ = fx * away * 5.5;
        this.nearMisses++;
      }
      if (p.dodge > 0) {
        p.dodge -= dt;
        p.dodgeX += p.dodgeVX * dt;
        p.dodgeZ += p.dodgeVZ * dt;
        p.dodgeVX *= Math.exp(-3 * dt);
        p.dodgeVZ *= Math.exp(-3 * dt);
      } else {
        // Drift back onto the walking line.
        p.dodgeX *= Math.exp(-0.8 * dt);
        p.dodgeZ *= Math.exp(-0.8 * dt);
      }
      p.x = o.x + p.dodgeX;
      p.z = o.z + p.dodgeZ;
      p.yaw = Math.atan2(-o.dx * p.dir, -o.dz * p.dir);
    }
  }

  render() {
    const mesh = this.mesh;
    let i = 0;
    for (const p of this.peds) {
      this.q.setFromAxisAngle(this.up, p.yaw);
      this.p.set(p.x, CURB_H + (p.dodge > 0.6 ? Math.sin((1.2 - p.dodge) * 5) * 0.4 : 0), p.z);
      this.s.setScalar(p.scale);
      this.m.compose(this.p, this.q, this.s);
      mesh.setMatrixAt(i, this.m);
      mesh.setColorAt(i, this.c.setHex(p.shirt));
      this.c.setHex(p.skin);
      this.skin[i * 3] = this.c.r;
      this.skin[i * 3 + 1] = this.c.g;
      this.skin[i * 3 + 2] = this.c.b;
      this.phase[i] = p.pause > 0 ? 0 : p.phase;
      i++;
    }
    mesh.count = i;
    mesh.instanceMatrix.needsUpdate = true;
    mesh.instanceColor.needsUpdate = true;
    mesh.geometry.attributes.aSkin.needsUpdate = true;
    mesh.geometry.attributes.aPhase.needsUpdate = true;
  }
}
