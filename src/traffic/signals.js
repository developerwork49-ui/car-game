// Traffic-light hardware at every signalised intersection: a mast arm per
// approach with a lit lamp sprite at the active bulb position.
import * as THREE from 'three';
import { colored } from '../world/props.js';
import { signalState } from './lanes.js';
import { CURB_H } from '../world/layout.js';
import { shared } from '../world/environment.js';

const COLORS = { red: new THREE.Color(3.0, 0.25, 0.15), yellow: new THREE.Color(3.0, 1.7, 0.2), green: new THREE.Color(0.3, 3.0, 1.0) };
const BULB_Y = { red: 0.42, yellow: 0, green: -0.42 };

function poleGeometry(arm) {
  const g = colored([
    [new THREE.CylinderGeometry(0.12, 0.15, 6.6, 6).translate(0, 3.3, 0), 0x2b2e33],
    [new THREE.BoxGeometry(0.1, 0.12, arm).translate(0, 6.4, -arm / 2), 0x2b2e33],
    [new THREE.BoxGeometry(0.42, 1.35, 0.32).translate(0, 5.9, -arm + 0.3), 0x1c1e22],
    [new THREE.BoxGeometry(0.62, 1.6, 0.04).translate(0, 5.9, -arm + 0.47), 0xd8c23a],
  ]);
  return g;
}

export class Signals {
  constructor(scene, layout) {
    this.layout = layout;
    this.heads = []; // {node, axis, x, y, z}
    const items = [];
    for (const n of layout.nodes) {
      if (!n.signal) continue;
      for (const eid of n.edges) {
        const e = layout.edges[eid];
        const other = layout.nodes[e.a === n.id ? e.b : e.a];
        // Incoming direction d (from the other node toward n).
        const len = Math.hypot(n.x - other.x, n.z - other.z);
        const dx = (n.x - other.x) / len;
        const dz = (n.z - other.z) / len;
        const rx = -dz;
        const rz = dx;
        const along = e.axis === 'x' ? n.hx : n.hz;
        const px = n.x - dx * (along + 1.2) + rx * (e.halfWidth + 1.0);
        const pz = n.z - dz * (along + 1.2) + rz * (e.halfWidth + 1.0);
        const arm = e.halfWidth * 0.75 + 1.0;
        // Pole local -z points along the arm (toward the road centre = -r).
        const yaw = Math.atan2(rx, rz);
        items.push({ x: px, z: pz, yaw, arm });
        const hx = px - rx * (arm - 0.3);
        const hz = pz - rz * (arm - 0.3);
        // Lamp faces incoming traffic: offset slightly toward them (-d).
        this.heads.push({ node: n, axis: e.axis, x: hx - dx * 0.5, y: CURB_H + 5.9, z: hz - dz * 0.5, state: '' });
      }
    }
    // Two arm lengths cover streets vs avenues.
    const groups = new Map();
    for (const it of items) {
      const key = it.arm.toFixed(1);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(it);
    }
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    this.group = new THREE.Group();
    for (const [key, list] of groups) {
      const mesh = new THREE.InstancedMesh(poleGeometry(parseFloat(key)), mat, list.length);
      list.forEach((it, i) => {
        q.setFromAxisAngle(up, it.yaw);
        m.compose(new THREE.Vector3(it.x, CURB_H, it.z), q, new THREE.Vector3(1, 1, 1));
        mesh.setMatrixAt(i, m);
      });
      mesh.computeBoundingSphere();
      mesh.castShadow = false;
      this.group.add(mesh);
    }
    // Lamp sprites.
    const lampMat = new THREE.ShaderMaterial({
      uniforms: { uNight: shared.uNight },
      vertexShader: /* glsl */ `
        varying vec2 vUv; varying vec3 vCol;
        void main() {
          vUv = uv; vCol = instanceColor;
          vec4 w = modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
          vec3 camR = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
          vec3 camU = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
          w.xyz += (camR * position.x + camU * position.y);
          gl_Position = projectionMatrix * viewMatrix * w;
        }`,
      fragmentShader: /* glsl */ `
        uniform float uNight; varying vec2 vUv; varying vec3 vCol;
        void main() {
          float r = length(vUv - 0.5) * 2.0;
          float core = smoothstep(0.38, 0.2, r);
          float halo = pow(max(1.0 - r, 0.0), 2.0) * (0.35 + 0.65 * uNight);
          gl_FragColor = vec4(vCol * (core * 0.8 + halo), 1.0);
        }`,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.lamps = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.9, 0.9), lampMat, this.heads.length);
    this.lamps.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(this.heads.length * 3), 3);
    this.lamps.frustumCulled = false;
    this.group.add(this.lamps);
    scene.add(this.group);
    this.timer = 0;
    this.update(0, true);
  }

  update(time, force = false) {
    this.timer -= 1;
    const m = new THREE.Matrix4();
    let changed = false;
    for (let i = 0; i < this.heads.length; i++) {
      const h = this.heads[i];
      const st = signalState(h.node, h.axis, time);
      if (st === h.state && !force) continue;
      h.state = st;
      changed = true;
      m.makeTranslation(h.x, h.y + BULB_Y[st], h.z);
      this.lamps.setMatrixAt(i, m);
      this.lamps.setColorAt(i, COLORS[st]);
    }
    if (changed) {
      this.lamps.instanceMatrix.needsUpdate = true;
      this.lamps.instanceColor.needsUpdate = true;
    }
  }
}
