// Meshes for Ridge Drive and the Solace Overlook.
import * as THREE from 'three';
import { GeoBuilder } from '../core/geo.js';
import { ridgeRoad, RIDGE, ridgeColliders } from './hillroad.js';
import { asphaltTexture } from './roads.js';
import { Weather } from './weather.js';
import { colored } from './props.js';

export function buildRidge(quality) {
  const r = ridgeRoad;
  const group = new THREE.Group();
  const road = new GeoBuilder({ color: true });
  const marks = new GeoBuilder({ uv: false });
  const skirt = new GeoBuilder({ color: true, uv: false });
  const rail = new GeoBuilder({ color: true, uv: false });
  const hw = RIDGE.halfWidth;
  const white = [0.92, 0.92, 0.9];
  const yellow = [0.95, 0.72, 0.18];
  const earth = [0.36, 0.3, 0.24];
  const steel = [0.72, 0.74, 0.76];
  const strip = (b, offA, offB, yOff, color, i) => {
    // Quad between sample i and i+1, laterally from offA to offB.
    const j = i + 1;
    const p = (k, off) => [r.x[k] - r.dz[k] * off, r.y[k] + yOff, r.z[k] + r.dx[k] * off];
    b.quad(p(i, offA), p(i, offB), p(j, offB), p(j, offA), [0, 1, 0], color);
  };
  for (let i = 0; i < r.count - 1; i++) {
    const j = i + 1;
    // Road surface with world-scaled uvs for the asphalt texture.
    const L = (k, off) => [r.x[k] - r.dz[k] * off, r.y[k] + 0.03, r.z[k] + r.dx[k] * off];
    const u = (off) => (off + hw) / 7;
    const v = (k) => r.s[k] / 7;
    road.quad(L(i, -hw), L(i, hw), L(j, hw), L(j, -hw), [0, 1, 0], [1, 1, 1], [[u(-hw), v(i)], [u(hw), v(i)], [u(hw), v(j)], [u(-hw), v(j)]]);
    // Markings: double yellow centre, white edges.
    strip(marks, -0.22, -0.1, 0.05, yellow, i);
    strip(marks, 0.1, 0.22, 0.05, yellow, i);
    strip(marks, hw - 0.45, hw - 0.3, 0.05, white, i);
    strip(marks, -hw + 0.3, -hw + 0.45, 0.05, white, i);
    // Embankment skirts down both edges.
    for (const sgn of [-1, 1]) {
      const off = hw * sgn;
      const a = [r.x[i] - r.dz[i] * off, r.y[i] + 0.03, r.z[i] + r.dx[i] * off];
      const b = [r.x[j] - r.dz[j] * off, r.y[j] + 0.03, r.z[j] + r.dx[j] * off];
      const a2 = [r.x[i] - r.dz[i] * (off + sgn * 2.5), r.y[i] - 4, r.z[i] + r.dx[i] * (off + sgn * 2.5)];
      const b2 = [r.x[j] - r.dz[j] * (off + sgn * 2.5), r.y[j] - 4, r.z[j] + r.dx[j] * (off + sgn * 2.5)];
      const n = [-r.dz[i] * sgn, 0.3, r.dx[i] * sgn];
      if (sgn > 0) skirt.quad(a, b, b2, a2, n, earth);
      else skirt.quad(b, a, a2, b2, n, earth);
      // Steel rail band (both faces) once past the open start.
      if (r.s[i] > 34 && Math.hypot(r.x[i] - r.overlook.x, r.z[i] - r.overlook.z) > RIDGE.overlookR + 2) {
        const ro = (hw + 0.7) * sgn;
        const p = (k, y) => [r.x[k] - r.dz[k] * ro, r.y[k] + y, r.z[k] + r.dx[k] * ro];
        rail.quad(p(i, 0.5), p(j, 0.5), p(j, 0.8), p(i, 0.8), [-r.dz[i] * sgn, 0, r.dx[i] * sgn], steel);
        rail.quad(p(j, 0.5), p(i, 0.5), p(i, 0.8), p(j, 0.8), [r.dz[i] * sgn, 0, -r.dx[i] * sgn], steel);
      }
    }
  }
  // Overlook pad.
  const o = r.overlook;
  const segs = 40;
  for (let k = 0; k < segs; k++) {
    const a0 = (k / segs) * Math.PI * 2;
    const a1 = ((k + 1) / segs) * Math.PI * 2;
    const R = RIDGE.overlookR;
    road.vertex(o.x, o.y + 0.04, o.z, 0, 1, 0, [0.95, 0.95, 0.95], o.x / 7, o.z / 7);
    road.vertex(o.x + Math.cos(a1) * R, o.y + 0.04, o.z + Math.sin(a1) * R, 0, 1, 0, [0.95, 0.95, 0.95], (o.x + Math.cos(a1) * R) / 7, (o.z + Math.sin(a1) * R) / 7);
    road.vertex(o.x + Math.cos(a0) * R, o.y + 0.04, o.z + Math.sin(a0) * R, 0, 1, 0, [0.95, 0.95, 0.95], (o.x + Math.cos(a0) * R) / 7, (o.z + Math.sin(a0) * R) / 7);
    const base = road.count - 3;
    road.idx.push(base, base + 1, base + 2);
    // Skirt around the pad.
    const e0 = [o.x + Math.cos(a0) * R, o.y + 0.04, o.z + Math.sin(a0) * R];
    const e1 = [o.x + Math.cos(a1) * R, o.y + 0.04, o.z + Math.sin(a1) * R];
    const f0 = [o.x + Math.cos(a0) * (R + 3), o.y - 4, o.z + Math.sin(a0) * (R + 3)];
    const f1 = [o.x + Math.cos(a1) * (R + 3), o.y - 4, o.z + Math.sin(a1) * (R + 3)];
    skirt.quad(e1, e0, f0, f1, [Math.cos(a0), 0.3, Math.sin(a0)], earth);
  }
  const aMat = new THREE.MeshLambertMaterial({ map: asphaltTexture(), vertexColors: true });
  const mMat = new THREE.MeshLambertMaterial({ vertexColors: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const sMat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  const rMat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  for (const [b, m] of [[road, aMat], [marks, mMat], [skirt, sMat], [rail, rMat]]) {
    const mesh = new THREE.Mesh(b.build(), m);
    if (m === aMat) group.add(Weather.wetOverlay(mesh.geometry));
    mesh.receiveShadow = quality.shadows;
    mesh.matrixAutoUpdate = false;
    mesh.userData.cull = 1.4;
    group.add(mesh);
  }
  // Rail posts (instanced) from the collider list.
  const posts = ridgeColliders();
  const postGeo = new THREE.BoxGeometry(0.16, 0.9, 0.16).translate(0, 0.45, 0);
  const postMesh = new THREE.InstancedMesh(postGeo, new THREE.MeshLambertMaterial({ color: 0x8a8d92 }), Math.ceil(posts.length / 2));
  const m = new THREE.Matrix4();
  let n = 0;
  posts.forEach((p, i) => {
    if (i % 2) return; // every other collider gets a visible post
    const h = ridgeRoad.surfaceAt(p.x, p.z) ?? ridgeRoad.nearest(p.x, p.z, 2)?.y ?? o.y;
    m.makeTranslation(p.x, h, p.z);
    postMesh.setMatrixAt(n++, m);
  });
  postMesh.count = n;
  postMesh.computeBoundingSphere();
  postMesh.userData.cull = 0.9;
  group.add(postMesh);
  // Overlook furniture: benches and a coin telescope looking at the city.
  const furniture = colored([
    [new THREE.BoxGeometry(1.8, 0.08, 0.5).translate(-6, 0.48, 6), 0x7a5a3a],
    [new THREE.BoxGeometry(1.8, 0.45, 0.06).translate(-6, 0.75, 6.25), 0x7a5a3a],
    [new THREE.BoxGeometry(1.8, 0.08, 0.5).translate(6, 0.48, 6), 0x7a5a3a],
    [new THREE.BoxGeometry(1.8, 0.45, 0.06).translate(6, 0.75, 6.25), 0x7a5a3a],
    [new THREE.CylinderGeometry(0.08, 0.12, 1.1, 6).translate(0, 0.55, 10), 0x3a6a8a],
    [new THREE.BoxGeometry(0.25, 0.25, 0.7).rotateX(-0.3).translate(0, 1.25, 10.1), 0x3a6a8a],
  ]);
  const fm = new THREE.Mesh(furniture, new THREE.MeshLambertMaterial({ vertexColors: true }));
  fm.position.set(o.x, o.y + 0.04, o.z);
  // Face the city (south-east from the overlook).
  fm.rotation.y = Math.atan2(150 - o.x, 300 - o.z) + Math.PI;
  group.add(fm);
  return group;
}
