// Street furniture and vegetation, all GPU-instanced and chunked for culling.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { shared, createWaterMaterial } from './environment.js';
import { BOUNDS } from './cityPlan.js';
import { WEST_SHORE_X, SHORE_Z, CURB_H } from './layout.js';
import { beachHeight } from './ground.js';
import { RNG } from '../core/rng.js';

const CHUNK = 260;

// Merge simple parts, painting each with a flat vertex colour.
export function colored(parts) {
  const geos = parts.map(([g, hex]) => {
    const geo = g.index ? g.toNonIndexed() : g;
    const c = new THREE.Color(hex);
    const n = geo.attributes.position.count;
    const arr = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      arr[i * 3] = c.r;
      arr[i * 3 + 1] = c.g;
      arr[i * 3 + 2] = c.b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
    for (const k of Object.keys(geo.attributes)) if (!['position', 'normal', 'color'].includes(k)) geo.deleteAttribute(k);
    return geo;
  });
  const merged = mergeGeometries(geos, false);
  merged.computeBoundingSphere();
  return merged;
}

const at = (g, x, y, z) => g.translate(x, y, z);

function lampGeometry() {
  return colored([
    [at(new THREE.CylinderGeometry(0.09, 0.13, 7.6, 5, 1, true), 0, 3.8, 0), 0x3a3d42],
    [at(new THREE.BoxGeometry(0.08, 0.08, 2.2), 0, 7.55, -1.05), 0x3a3d42],
    [at(new THREE.BoxGeometry(0.34, 0.12, 0.62), 0, 7.5, -2.05), 0x2c2e33],
    [at(new THREE.CylinderGeometry(0.2, 0.24, 0.4, 5, 1, true), 0, 0.2, 0), 0x2c2e33],
  ]);
}

function treeGeometry(kind) {
  if (kind === 1) {
    return colored([
      [at(new THREE.CylinderGeometry(0.18, 0.26, 2.4, 5), 0, 1.2, 0), 0x5a4030],
      [at(new THREE.ConeGeometry(2.0, 4.2, 7), 0, 3.6, 0), 0x2f5a36],
      [at(new THREE.ConeGeometry(1.5, 3.4, 7), 0, 5.6, 0), 0x356640],
    ]);
  }
  const crown = new THREE.IcosahedronGeometry(2.1, 0);
  crown.scale(1, 0.9, 1);
  const crown2 = new THREE.IcosahedronGeometry(1.5, 0);
  return colored([
    [at(new THREE.CylinderGeometry(0.16, 0.26, 3.2, 5), 0, 1.6, 0), 0x5e4532],
    [at(crown, 0, 4.4, 0), 0x4f7a34],
    [at(crown2, 0.8, 5.5, 0.4), 0x5d8a3c],
  ]);
}

function palmGeometry() {
  const parts = [];
  // Gently curved trunk from stacked segments.
  let x = 0;
  let y = 0;
  for (let i = 0; i < 4; i++) {
    const seg = new THREE.CylinderGeometry(0.16 - i * 0.015, 0.21 - i * 0.015, 2.25, 5, 1, true);
    seg.rotateZ(-0.07 * i);
    parts.push([at(seg, x, y + 1.12, 0), i % 2 ? 0x8a6a48 : 0x7a5c3e]);
    x += Math.sin(0.07 * i) * 2.25;
    y += 2.2;
  }
  for (let k = 0; k < 7; k++) {
    // Each frond: a drooping two-panel leaf (4 triangles).
    const frond = new THREE.PlaneGeometry(0.7, 3.4, 1, 2);
    const pos = frond.attributes.position;
    for (let v = 0; v < pos.count; v++) {
      const yy = pos.getY(v) + 1.7; // 0..3.4 along the frond
      pos.setXYZ(v, pos.getX(v) * (1 - yy / 4), -0.12 * yy * yy, yy);
    }
    frond.computeVertexNormals();
    frond.rotateY((k / 7) * Math.PI * 2);
    parts.push([at(frond, x, y, 0), k % 2 ? 0x3f7a3a : 0x4c8a40]);
  }
  parts.push([at(new THREE.SphereGeometry(0.35, 5, 3), x, y - 0.1, 0), 0x6a5030]);
  return colored(parts);
}

function benchGeometry() {
  return colored([
    [at(new THREE.BoxGeometry(1.8, 0.08, 0.5), 0, 0.48, 0), 0x7a5a3a],
    [at(new THREE.BoxGeometry(1.8, 0.45, 0.06), 0, 0.75, -0.24), 0x7a5a3a],
    [at(new THREE.BoxGeometry(0.08, 0.48, 0.45), -0.8, 0.24, 0), 0x2c2e33],
    [at(new THREE.BoxGeometry(0.08, 0.48, 0.45), 0.8, 0.24, 0), 0x2c2e33],
  ]);
}

function hydrantGeometry() {
  return colored([
    [at(new THREE.CylinderGeometry(0.16, 0.18, 0.7, 8), 0, 0.35, 0), 0xc23a2a],
    [at(new THREE.SphereGeometry(0.17, 8, 4, 0, Math.PI * 2, 0, Math.PI / 2), 0, 0.7, 0), 0xc23a2a],
    [at(new THREE.CylinderGeometry(0.06, 0.06, 0.45, 6).rotateZ(Math.PI / 2), 0, 0.45, 0), 0xb8b8b8],
  ]);
}

function craneGeometry() {
  const c = 0xd9572a;
  const w = 0xe8e4dc;
  return colored([
    [at(new THREE.BoxGeometry(1.2, 32, 1.2), -9, 16, -7), c],
    [at(new THREE.BoxGeometry(1.2, 32, 1.2), 9, 16, -7), c],
    [at(new THREE.BoxGeometry(1.2, 32, 1.2), -9, 16, 7), c],
    [at(new THREE.BoxGeometry(1.2, 32, 1.2), 9, 16, 7), c],
    [at(new THREE.BoxGeometry(20, 1.4, 1.4), 0, 31, -7), c],
    [at(new THREE.BoxGeometry(20, 1.4, 1.4), 0, 31, 7), c],
    [at(new THREE.BoxGeometry(1.6, 1.6, 64), 0, 33, 16), w],
    [at(new THREE.BoxGeometry(3, 3, 4), 0, 31, 2), w],
    [at(new THREE.BoxGeometry(1.2, 10, 1.2), 0, 39, -4), c],
  ]);
}

// Vegetation material with wind sway (vertex shader): bend grows with height,
// phase varies per instance so trees don't move in lockstep.
function swayMaterial(opts, strength) {
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true, ...opts });
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = shared.uTime;
    sh.uniforms.uRain = shared.uRain;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime; uniform float uRain;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        #ifdef USE_INSTANCING
          vec3 ip = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
        #else
          vec3 ip = vec3(0.0);
        #endif
        float hgt = max(position.y - 1.0, 0.0);
        float wind = (1.0 + uRain * 1.5) * ${strength.toFixed(3)};
        float ph = uTime * 1.3 + ip.x * 0.07 + ip.z * 0.05;
        transformed.x += sin(ph) * hgt * hgt * wind;
        transformed.z += cos(ph * 0.8 + 1.3) * hgt * hgt * wind * 0.6;`);
  };
  mat.customProgramCacheKey = () => `sway-${strength}-${opts.side || 0}`;
  return mat;
}

// Distribute instances into spatial chunks so off-screen ones are culled.
function instanced(geometry, material, items, place, opts = {}) {
  const group = new THREE.Group();
  const buckets = new Map();
  for (const it of items) {
    const key = `${Math.floor(it.x / CHUNK)},${Math.floor(it.z / CHUNK)}`;
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(it);
  }
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const s = new THREE.Vector3();
  const p = new THREE.Vector3();
  const e = new THREE.Euler();
  const col = new THREE.Color();
  for (const list of buckets.values()) {
    const mesh = new THREE.InstancedMesh(geometry, material, list.length);
    list.forEach((it, i) => {
      const r = place(it, p, e, s, col);
      q.setFromEuler(e);
      m.compose(p, q, s);
      mesh.setMatrixAt(i, m);
      if (r && r.color) mesh.setColorAt(i, col);
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
    mesh.castShadow = !!opts.castShadow;
    mesh.receiveShadow = !!opts.receiveShadow;
    mesh.matrixAutoUpdate = false;
    mesh.userData.cull = opts.cull || 0.6;
    group.add(mesh);
  }
  return group;
}

// Additive glow sprites / light pools with distance fade (fog-safe).
export function glowMaterial(color, { pool = false, billboard = false, strength = 1 } = {}) {
  return new THREE.ShaderMaterial({
    uniforms: { uNight: shared.uNight, uColor: { value: new THREE.Color(color) }, uFar: shared.uFogFar },
    vertexShader: /* glsl */ `
      varying vec2 vUv; varying float vDist;
      void main() {
        vUv = uv;
        ${billboard ? `vec4 w = modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        vec3 camR = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
        vec3 camU = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
        float sc = length(instanceMatrix[0].xyz);
        w.xyz += (camR * position.x + camU * position.y) * sc;` : 'vec4 w = modelMatrix * instanceMatrix * vec4(position, 1.0);'}
        vDist = length(w.xyz - cameraPosition);
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */ `
      uniform float uNight; uniform vec3 uColor; uniform float uFar;
      varying vec2 vUv; varying float vDist;
      void main() {
        float r = length(vUv - 0.5) * 2.0;
        float a = ${pool ? 'pow(max(1.0 - r, 0.0), 1.6) * 0.42' : 'pow(max(1.0 - r, 0.0), 2.5)'};
        a *= uNight * (1.0 - smoothstep(uFar * 0.35, uFar * 0.6, vDist));
        gl_FragColor = vec4(uColor * a * ${strength.toFixed(2)}, 1.0);
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
}

export function buildProps(plan, quality) {
  const group = new THREE.Group();
  const props = plan.props;
  const lit = new THREE.MeshLambertMaterial({ vertexColors: true });
  const shadow = quality.shadows;

  // Street lamps.
  const propGroups = {};
  group.add(propGroups.lamps = instanced(lampGeometry(), lit, props.lamps, (it, p, e, s) => {
    p.set(it.x, CURB_H, it.z);
    e.set(0, Math.atan2(-it.dir.x, -it.dir.z), 0);
    s.set(1, 1, 1);
  }, { castShadow: shadow }));

  // Lamp heads glow + light pools on the road surface (night only).
  const headGeo = new THREE.PlaneGeometry(1.6, 1.6);
  const heads = props.lamps.map((l) => ({ x: l.x + l.dir.x * 2.05, z: l.z + l.dir.z * 2.05 }));
  group.add(instanced(headGeo, glowMaterial(0xffc27a, { billboard: true, strength: 1.6 }), heads, (it, p, e, s) => {
    p.set(it.x, 7.3 + CURB_H, it.z);
    e.set(0, 0, 0);
    s.set(1, 1, 1);
  }));
  const poolGeo = new THREE.PlaneGeometry(1, 1);
  const pools = props.lamps.map((l) => ({ x: l.x + l.dir.x * 3.5, z: l.z + l.dir.z * 3.5 }));
  group.add(instanced(poolGeo, glowMaterial(0xffb060, { pool: true }), pools, (it, p, e, s) => {
    p.set(it.x, 0.05, it.z);
    e.set(-Math.PI / 2, 0, 0);
    s.set(15, 15, 1);
  }));

  // Trees (two species) with per-instance colour variation.
  const rng = new RNG(42);
  const treeMat = swayMaterial({}, 0.0035);
  propGroups.trees = new THREE.Group();
  group.add(propGroups.trees);
  for (const kind of [0, 1]) {
    const list = props.trees.filter((t) => t.kind === kind);
    propGroups.trees.add(instanced(treeGeometry(kind), treeMat, list, (it, p, e, s, col) => {
      p.set(it.x, CURB_H, it.z);
      e.set(0, rng.float(0, Math.PI * 2), 0);
      s.setScalar(it.s);
      const v = rng.float(0.82, 1.12);
      col.setRGB(v * rng.float(0.95, 1.05), v, v * rng.float(0.9, 1.0));
      return { color: true };
    }, { castShadow: shadow }));
  }
  const palmMat = swayMaterial({ side: THREE.DoubleSide }, 0.0026);
  group.add(propGroups.palms = instanced(palmGeometry(), palmMat, props.palms, (it, p, e, s, col) => {
    p.set(it.x, CURB_H, it.z);
    e.set(0, rng.float(0, Math.PI * 2), 0);
    s.setScalar(it.s);
    const v = rng.float(0.88, 1.1);
    col.setRGB(v, v, v);
    return { color: true };
  }, { castShadow: shadow }));

  group.add(instanced(benchGeometry(), lit, props.benches, (it, p, e, s) => {
    p.set(it.x, CURB_H, it.z);
    e.set(0, it.rot, 0);
    s.set(1, 1, 1);
  }));
  group.add(instanced(hydrantGeometry(), lit, props.hydrants, (it, p, e, s) => {
    p.set(it.x, CURB_H, it.z);
    e.set(0, 0, 0);
    s.set(1, 1, 1);
  }));
  group.add(instanced(craneGeometry(), lit, props.cranes, (it, p, e, s) => {
    p.set(it.x, 0, it.z);
    e.set(0, it.rot, 0);
    s.set(1, 1, 1);
  }, { castShadow: shadow }));

  // Beach umbrellas (canopy + pole + towel) with per-instance canopy colour.
  if (props.umbrellas && props.umbrellas.length) {
    const canopyCols = [0xe85a4a, 0xf2b630, 0x4ab0e8, 0x6ad07a, 0xf4f0e8, 0xe87ab0];
    const umb = colored([
      [at(new THREE.ConeGeometry(1.5, 0.6, 8, 1, true), 0, 2.4, 0), 0xffffff],
      [at(new THREE.CylinderGeometry(0.03, 0.03, 2.4, 4), 0, 1.2, 0), 0xdedad0],
      [at(new THREE.BoxGeometry(0.8, 0.02, 1.8), 0.9, 0.05, 0.3), 0xffffff],
    ]);
    const umbMat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
    const sandY = (z) => Math.max(beachHeight(z), -0.8);
    group.add(instanced(umb, umbMat, props.umbrellas, (it, p, e, s, col) => {
      p.set(it.x, sandY(it.z), it.z);
      e.set(it.tilt, it.x * 0.7, 0);
      s.set(1, 1, 1);
      col.setHex(canopyCols[it.c % canopyCols.length]);
      return { color: true };
    }));
    const tower = colored([
      [at(new THREE.BoxGeometry(0.15, 2.4, 0.15), -0.9, 1.2, -0.9), 0xf4f0e8],
      [at(new THREE.BoxGeometry(0.15, 2.4, 0.15), 0.9, 1.2, -0.9), 0xf4f0e8],
      [at(new THREE.BoxGeometry(0.15, 2.4, 0.15), -0.9, 1.2, 0.9), 0xf4f0e8],
      [at(new THREE.BoxGeometry(0.15, 2.4, 0.15), 0.9, 1.2, 0.9), 0xf4f0e8],
      [at(new THREE.BoxGeometry(2.3, 1.5, 2.1), 0, 3.15, 0), 0xe8574e],
      [at(new THREE.ConeGeometry(1.8, 0.8, 4), 0, 4.3, 0).rotateY(Math.PI / 4), 0xf2c14e],
      [at(new THREE.BoxGeometry(0.5, 0.06, 2.4), 0, 1.2, 1.6).rotateX(-0.6), 0xdedad0],
    ]);
    group.add(instanced(tower, lit, props.lifeguards, (it, p, e, s) => {
      p.set(it.x, sandY(it.z), it.z);
      e.set(0, Math.PI, 0);
      s.set(1, 1, 1);
    }));
  }

  // Fountain and pond share the ocean shader with fresher colours.
  const pondMat = createWaterMaterial(0x1d4a3a, 0x3a7a6a);
  for (const f of props.fountains) {
    const basin = new THREE.Mesh(
      colored([
        [new THREE.CylinderGeometry(f.r, f.r + 0.4, 0.7, 28, 1, true), 0xd8d2c4],
        [at(new THREE.CylinderGeometry(1.2, 1.6, 3.2, 12), 0, 1.6, 0), 0xd8d2c4],
        [at(new THREE.CylinderGeometry(2.8, 2.4, 0.3, 16), 0, 3.2, 0), 0xd8d2c4],
      ]),
      lit,
    );
    basin.position.set(f.x, CURB_H + 0.35, f.z);
    group.add(basin);
    const water = new THREE.Mesh(new THREE.CircleGeometry(f.r - 0.1, 28), pondMat);
    water.rotation.x = -Math.PI / 2;
    water.position.set(f.x, CURB_H + 0.55, f.z);
    group.add(water);
    const spray = new THREE.Mesh(
      new THREE.ConeGeometry(1.6, 5, 12, 1, true),
      new THREE.MeshBasicMaterial({ color: 0xdff4ff, transparent: true, opacity: 0.35, depthWrite: false }),
    );
    spray.position.set(f.x, CURB_H + 6, f.z);
    spray.rotation.x = Math.PI;
    group.add(spray);
  }
  for (const pond of props.ponds) {
    const m = new THREE.Mesh(new THREE.CircleGeometry(1, 40), pondMat);
    m.rotation.x = -Math.PI / 2;
    m.scale.set(pond.rx, pond.rz, 1);
    m.position.set(pond.x, CURB_H + 0.03, pond.z);
    group.add(m);
  }

  // Concrete barriers along the north and east city limits.
  const barrier = new THREE.MeshLambertMaterial({ color: 0xb8b4aa });
  const north = BOUNDS.north;
  const east = BOUNDS.east;
  const gapL = 150 - 5.8;
  const gapR = 150 + 5.8;
  const nb = new THREE.Mesh(new THREE.BoxGeometry(gapL - WEST_SHORE_X, 0.9, 0.6), barrier);
  nb.position.set((gapL + WEST_SHORE_X) / 2, 0.45, north);
  const nb2 = new THREE.Mesh(new THREE.BoxGeometry(east - gapR, 0.9, 0.6), barrier);
  nb2.position.set((east + gapR) / 2, 0.45, north);
  group.add(nb2);
  const eb = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.9, SHORE_Z - north), barrier);
  eb.position.set(east, 0.45, (SHORE_Z + north) / 2);
  group.add(nb, eb);

  group.userData.propGroups = propGroups;
  return group;
}
