// Ambient life and landmarks: gulls, boats, a passing plane, the Sunset
// Beach Ferris wheel, the hillside sign, tower aviation lights and neon.
import * as THREE from 'three';
import { colored, glowMaterial } from './props.js';
import { shared } from './environment.js';
import { beachHeight } from './ground.js';
import { terrainHeight } from './environment.js';

const up = new THREE.Vector3(0, 1, 0);

function gullGeometry() {
  // Two wing triangles + body; wings flap in the vertex shader via aWing.
  const pos = [
    0, 0, -0.35, 0, 0, 0.35, -1.1, 0, 0.05, // left wing
    0, 0, 0.35, 0, 0, -0.35, 1.1, 0, 0.05, // right wing
  ];
  const wing = [0, 0, 1, 0, 0, 1];
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aWing', new THREE.Float32BufferAttribute(wing, 1));
  g.computeVertexNormals();
  return g;
}

function boatGeometry(kind) {
  if (kind === 'ferry') {
    return colored([
      [new THREE.BoxGeometry(9, 2.4, 34).translate(0, 0.6, 0), 0xf2f0ea],
      [new THREE.BoxGeometry(8.6, 0.6, 33.6).translate(0, -0.6, 0), 0x2a4a7a],
      [new THREE.BoxGeometry(7, 2.6, 18).translate(0, 3.1, -2), 0xf8f6f0],
      [new THREE.BoxGeometry(6.6, 1.0, 16).translate(0, 4.9, -2), 0x23416a],
      [new THREE.CylinderGeometry(0.9, 1.1, 3.5, 8).translate(0, 6.2, 4), 0xd8432a],
    ]);
  }
  const sail = new THREE.BufferGeometry();
  sail.setAttribute('position', new THREE.Float32BufferAttribute([0, 1.2, -1.2, 0, 9.5, -0.2, 0, 1.2, 2.2, 0, 1.2, 2.2, 0, 9.5, -0.2, 0, 1.2, -1.2], 3));
  sail.computeVertexNormals();
  return colored([
    [new THREE.BoxGeometry(2.2, 1.0, 7).translate(0, 0.3, 0), 0xf4f2ec],
    [new THREE.CylinderGeometry(0.07, 0.07, 9, 4).translate(0, 5.5, -0.6), 0x8a8a8a],
    [sail, 0xfaf8f2],
  ]);
}

function ferrisGeometry(r) {
  const parts = [];
  const spokes = 16;
  // Rim (two rings) as short boxes.
  for (const zOff of [-1.6, 1.6]) {
    for (let i = 0; i < 48; i++) {
      const a0 = (i / 48) * Math.PI * 2;
      const a1 = ((i + 1) / 48) * Math.PI * 2;
      const x0 = Math.cos(a0) * r;
      const y0 = Math.sin(a0) * r;
      const x1 = Math.cos(a1) * r;
      const y1 = Math.sin(a1) * r;
      const len = Math.hypot(x1 - x0, y1 - y0);
      const seg = new THREE.BoxGeometry(len, 0.35, 0.35);
      seg.rotateZ(Math.atan2(y1 - y0, x1 - x0));
      seg.translate((x0 + x1) / 2, (y0 + y1) / 2, zOff);
      parts.push([seg, 0xf2f0ea]);
    }
    for (let i = 0; i < spokes; i++) {
      const a = (i / spokes) * Math.PI * 2;
      const sp = new THREE.BoxGeometry(r, 0.18, 0.18);
      sp.translate(r / 2, 0, 0);
      sp.rotateZ(a);
      sp.translate(0, 0, zOff);
      parts.push([sp, 0xdedbd2]);
    }
  }
  parts.push([new THREE.CylinderGeometry(1.0, 1.0, 4.2, 10).rotateX(Math.PI / 2), 0x8a8a90]);
  return colored(parts);
}

export class AmbientLife {
  constructor(scene, plan, quality) {
    this.scene = scene;
    this.t = 0;
    // ---- gulls ----
    const gullMat = new THREE.MeshLambertMaterial({ color: 0xf4f4f0, side: THREE.DoubleSide });
    gullMat.onBeforeCompile = (sh) => {
      sh.uniforms.uTime = shared.uTime;
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float aWing;\nuniform float uTime;')
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          float ph = uTime * 7.0 + float(gl_InstanceID) * 1.7;
          transformed.y += aWing * sin(ph) * 0.55;`);
    };
    this.gulls = new THREE.InstancedMesh(gullGeometry(), gullMat, 14);
    this.gulls.frustumCulled = false;
    this.gullData = [];
    for (let i = 0; i < 14; i++) {
      const centre = i < 9 ? { x: 200 + (i % 3) * 140, z: 390 } : { x: -620, z: 380 };
      this.gullData.push({ c: centre, r: 25 + (i * 13) % 40, h: 14 + (i * 7) % 18, w: 0.18 + (i % 5) * 0.03, a: i * 1.3 });
    }
    scene.add(this.gulls);

    // ---- boats ----
    this.boats = [];
    const sailGeo = boatGeometry('sail');
    const boatMat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
    for (let i = 0; i < 6; i++) {
      const m = new THREE.Mesh(sailGeo, boatMat);
      const b = { mesh: m, x: -300 + i * 260, z: 470 + (i % 3) * 90, speed: 1.5 + (i % 3) * 0.7, dir: i % 2 ? 1 : -1, phase: i };
      m.rotation.y = b.dir > 0 ? -Math.PI / 2 : Math.PI / 2;
      this.boats.push(b);
      scene.add(m);
    }
    this.ferry = new THREE.Mesh(boatGeometry('ferry'), boatMat);
    scene.add(this.ferry);
    this.ferryT = 0;
    this.boatLights = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), glowMaterial(0xfff2c0, { billboard: true, strength: 1.4 }), 10);
    this.boatLights.frustumCulled = false;
    scene.add(this.boatLights);

    // ---- plane ----
    this.plane = new THREE.Group();
    const body = new THREE.Mesh(colored([
      [new THREE.CylinderGeometry(1.6, 1.4, 30, 8).rotateX(Math.PI / 2), 0xe8e8ec],
      [new THREE.BoxGeometry(34, 0.5, 5).translate(0, -0.4, 2), 0xd8d8dc],
      [new THREE.BoxGeometry(11, 0.4, 3).translate(0, 0.5, 13), 0xd8d8dc],
      [new THREE.BoxGeometry(0.4, 5, 3.5).translate(0, 2.8, 13.5), 0x2a5aa8],
    ]), new THREE.MeshLambertMaterial({ vertexColors: true }));
    this.plane.add(body);
    this.planeLights = [0xff2020, 0x20ff40, 0xffffff].map((c, i) => {
      const s = new THREE.Mesh(new THREE.SphereGeometry(i === 2 ? 1.2 : 0.9, 6, 4), new THREE.MeshBasicMaterial({ color: c }));
      s.position.set(i === 0 ? -17 : i === 1 ? 17 : 0, 0, i === 2 ? 15 : 2);
      this.plane.add(s);
      return s;
    });
    this.plane.visible = false;
    this.planeT = 20;
    scene.add(this.plane);

    // ---- Ferris wheel ----
    const f = plan.props.ferris;
    if (f) {
      const baseY = beachHeight(f.z);
      this.ferrisHub = new THREE.Group();
      this.ferrisHub.position.set(f.x, baseY + f.r + 3, f.z);
      this.ferrisHub.rotation.y = f.rot;
      const wheel = new THREE.Mesh(ferrisGeometry(f.r), new THREE.MeshLambertMaterial({ vertexColors: true }));
      this.ferrisWheel = new THREE.Group();
      this.ferrisWheel.add(wheel);
      this.ferrisHub.add(this.ferrisWheel);
      // Gondolas hang from the rim and stay level.
      this.gondolas = [];
      const gGeo = colored([
        [new THREE.BoxGeometry(1.8, 1.6, 2.6).translate(0, -1.4, 0), 0xffffff],
        [new THREE.BoxGeometry(2.0, 0.2, 2.8).translate(0, -0.5, 0), 0x404048],
      ]);
      const gColors = [0xe85a4a, 0xf2b630, 0x4ab0e8, 0x6ad07a];
      for (let i = 0; i < 16; i++) {
        const gm = new THREE.Mesh(gGeo, new THREE.MeshLambertMaterial({ vertexColors: true, color: gColors[i % 4] }));
        this.ferrisHub.add(gm);
        this.gondolas.push(gm);
      }
      // Legs (A-frame).
      const legs = colored([
        [new THREE.BoxGeometry(0.8, f.r + 4, 0.8).translate(0, (f.r + 4) / 2, 0).rotateZ(0.32).translate(-6.2, 0, -2.4), 0xdedbd2],
        [new THREE.BoxGeometry(0.8, f.r + 4, 0.8).translate(0, (f.r + 4) / 2, 0).rotateZ(-0.32).translate(6.2, 0, -2.4), 0xdedbd2],
        [new THREE.BoxGeometry(0.8, f.r + 4, 0.8).translate(0, (f.r + 4) / 2, 0).rotateZ(0.32).translate(-6.2, 0, 2.4), 0xdedbd2],
        [new THREE.BoxGeometry(0.8, f.r + 4, 0.8).translate(0, (f.r + 4) / 2, 0).rotateZ(-0.32).translate(6.2, 0, 2.4), 0xdedbd2],
      ]);
      const legMesh = new THREE.Mesh(legs, new THREE.MeshLambertMaterial({ vertexColors: true }));
      legMesh.position.set(f.x, baseY, f.z);
      legMesh.rotation.y = f.rot;
      scene.add(legMesh);
      // Night bulbs around the rim.
      this.ferrisBulbs = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), bulbMaterial(), 48);
      this.ferrisBulbs.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(48 * 3), 3);
      this.ferrisBulbs.frustumCulled = false;
      this.ferrisWheel.add(this.ferrisBulbs);
      const palette = [new THREE.Color(1, 0.3, 0.5), new THREE.Color(0.3, 0.8, 1), new THREE.Color(1, 0.8, 0.3)];
      const m = new THREE.Matrix4();
      for (let i = 0; i < 48; i++) {
        const a = (i / 48) * Math.PI * 2;
        m.makeTranslation(Math.cos(a) * f.r, Math.sin(a) * f.r, 1.9);
        m.scale(new THREE.Vector3(1.6, 1.6, 1.6));
        this.ferrisBulbs.setMatrixAt(i, m);
        this.ferrisBulbs.setColorAt(i, palette[i % 3]);
      }
      scene.add(this.ferrisHub);
      this.ferrisR = f.r;
    }

    // ---- hillside sign ----
    this.sign = makeHillSign();
    scene.add(this.sign);

    // ---- aviation + neon lights ----
    const blink = plan.lights.filter((l) => l.blink);
    const neon = plan.lights.filter((l) => l.sign);
    this.aviation = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), glowMaterial(0xff2a1a, { billboard: true, strength: 2.2 }), Math.max(1, blink.length));
    const m = new THREE.Matrix4();
    blink.forEach((l, i) => {
      m.makeTranslation(l.x, l.y, l.z);
      m.scale(new THREE.Vector3(4, 4, 4));
      this.aviation.setMatrixAt(i, m);
    });
    this.aviation.count = blink.length;
    this.aviation.computeBoundingSphere();
    scene.add(this.aviation);
    // Neon: glowing rooftop panels in each sign's colour.
    this.neon = new THREE.Group();
    for (const l of neon) {
      const c = new THREE.Color(l.color);
      const panel = new THREE.Mesh(new THREE.BoxGeometry(9, 2.2, 0.4), new THREE.MeshBasicMaterial({ color: c.clone().multiplyScalar(0.35) }));
      panel.position.set(l.x, l.y + 1.2, l.z);
      panel.rotation.y = (Math.round(l.x) % 4) * (Math.PI / 2);
      panel.userData.base = c;
      this.neon.add(panel);
    }
    scene.add(this.neon);
    this.quality = quality;
  }

  update(dt, night, focus) {
    this.t += dt;
    const t = this.t;
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const p = new THREE.Vector3();
    const s = new THREE.Vector3(1, 1, 1);
    // Gulls by day only.
    this.gulls.visible = night < 0.6;
    if (this.gulls.visible) {
      this.gullData.forEach((g, i) => {
        const a = g.a + t * g.w;
        p.set(g.c.x + Math.cos(a) * g.r, g.h + Math.sin(t * 0.7 + i) * 1.5, g.c.z + Math.sin(a) * g.r);
        q.setFromAxisAngle(up, -a);
        m.compose(p, q, s);
        this.gulls.setMatrixAt(i, m);
      });
      this.gulls.instanceMatrix.needsUpdate = true;
    }
    // Boats drift along the coast and bob.
    let li = 0;
    for (const b of this.boats) {
      b.x += b.dir * b.speed * dt;
      if (b.x > 1400) b.x = -1100;
      if (b.x < -1100) b.x = 1400;
      b.mesh.position.set(b.x, -0.9 + Math.sin(t * 1.3 + b.phase) * 0.15, b.z);
      b.mesh.rotation.z = Math.sin(t * 0.9 + b.phase) * 0.05;
      m.makeTranslation(b.x, 1.5, b.z);
      this.boatLights.setMatrixAt(li++, m);
    }
    // Ferry shuttles between the harbour and the headland.
    this.ferryT += dt / 140;
    const ft = (Math.sin(this.ferryT * Math.PI * 2) + 1) / 2;
    const fx = -760 + (-1250 + 760) * ft;
    const fz = 460 + (720 - 460) * ft;
    this.ferry.position.set(fx, -0.6 + Math.sin(t) * 0.1, fz);
    this.ferry.rotation.y = Math.atan2(-490, 260) + (Math.cos(this.ferryT * Math.PI * 2) < 0 ? Math.PI : 0);
    for (let k = -1; k <= 1; k += 2) {
      m.makeTranslation(fx + k * 4, 5, fz);
      this.boatLights.setMatrixAt(li++, m);
    }
    this.boatLights.count = li;
    this.boatLights.instanceMatrix.needsUpdate = true;
    // Plane flyover every couple of minutes.
    this.planeT -= dt;
    if (this.planeT <= 0) {
      this.plane.visible = true;
      this.planeStart = { x: 2600, z: -900 + Math.random() * 900 };
      this.planeProgress = 0;
      this.planeT = 110 + Math.random() * 80;
    }
    if (this.plane.visible) {
      this.planeProgress += dt * 55;
      const x = this.planeStart.x - this.planeProgress;
      this.plane.position.set(x, 380 + Math.sin(this.planeProgress * 0.002) * 20, this.planeStart.z + this.planeProgress * 0.12);
      this.plane.rotation.y = Math.PI / 2 - 0.12;
      if (x < -2600) this.plane.visible = false;
      const on = Math.sin(t * 6) > 0.6;
      this.planeLights[0].visible = this.planeLights[1].visible = night > 0.2 || on;
      this.planeLights[2].visible = on;
    }
    // Ferris wheel turns slowly; gondolas stay level.
    if (this.ferrisWheel) {
      const ang = t * 0.05;
      this.ferrisWheel.rotation.z = ang;
      this.gondolas.forEach((g, i) => {
        const a = ang + (i / 16) * Math.PI * 2;
        g.position.set(Math.cos(a) * this.ferrisR, Math.sin(a) * this.ferrisR, 0);
      });
      this.ferrisBulbs.visible = night > 0.15;
      if (this.ferrisBulbs.visible) this.ferrisBulbs.material.uniforms.uChase.value = t;
    }
    // Aviation lights blink; neon pulses.
    this.aviation.visible = Math.sin(t * 2.6) > 0 && night > 0.1;
    this.neon.visible = true;
    for (const n of this.neon.children) {
      const k = night > 0.2 ? 1.3 + 0.25 * Math.sin(t * 3 + n.position.x) : 0.35;
      n.material.color.copy(n.userData.base).multiplyScalar(k);
    }
    this.signLight.value = night;
    void focus;
  }
}

function bulbMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { uChase: { value: 0 } },
    vertexShader: /* glsl */ `
      varying vec2 vUv; varying vec3 vCol; varying float vI;
      void main() {
        vUv = uv; vCol = instanceColor; vI = float(gl_InstanceID);
        vec4 w = modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        float sc = length(instanceMatrix[0].xyz);
        vec3 camR = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
        vec3 camU = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
        w.xyz += (camR * position.x + camU * position.y) * sc;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */ `
      uniform float uChase; varying vec2 vUv; varying vec3 vCol; varying float vI;
      void main() {
        float r = length(vUv - 0.5) * 2.0;
        float chase = 0.55 + 0.45 * step(0.5, fract(vI / 6.0 - uChase * 0.8));
        gl_FragColor = vec4(vCol * pow(max(1.0 - r, 0.0), 2.0) * 2.2 * chase, 1.0);
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
}

// "SOLACE BAY" letters on the northern hills; they glow softly at night.
function makeHillSign() {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 160;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, 1024, 160);
  ctx.fillStyle = '#ffffff';
  const text = 'SOLACE  BAY';
  let size = 130;
  ctx.font = `bold ${size}px sans-serif`;
  // Letter-spaced, shrunk to fit the canvas.
  const spacing = 0.28;
  const measure = () => [...text].reduce((w, ch) => w + ctx.measureText(ch).width + size * spacing, -size * spacing);
  while (measure() > 980 && size > 40) {
    size -= 4;
    ctx.font = `bold ${size}px sans-serif`;
  }
  let x = 512 - measure() / 2;
  ctx.textBaseline = 'middle';
  for (const ch of text) {
    ctx.fillText(ch, x, 84);
    x += ctx.measureText(ch).width + size * spacing;
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const uniforms = { uMap: { value: tex }, uNight: { value: 0 } };
  const mat = new THREE.ShaderMaterial({
    uniforms: { ...uniforms, uSun: shared.uSunColor },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap; uniform float uNight; uniform vec3 uSun; varying vec2 vUv;
      void main(){
        float a = texture2D(uMap, vUv).a;
        if (a < 0.4) discard;
        vec3 day = vec3(0.92) * (0.55 + 0.45 * clamp(uSun, 0.0, 1.0));
        vec3 nightC = vec3(1.0, 0.85, 0.6) * 0.9;
        gl_FragColor = vec4(mix(day, nightC, uNight), 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(220, 34), mat);
  const sx = -230;
  const sz = -960;
  mesh.position.set(sx, terrainHeight(sx, sz) + 14, sz);
  mesh.rotation.order = 'YXZ';
  mesh.rotation.y = 0.35; // turned toward downtown
  mesh.rotation.x = -0.35;
  mesh.userData.night = uniforms.uNight;
  return mesh;
}

Object.defineProperty(AmbientLife.prototype, 'signLight', {
  get() {
    return this.sign.userData.night;
  },
});
