// In-engine contact sheet of catalog models (used by scripts/preview-assets.mjs).
// URL: preview.html?group=vehicle|building|vegetation|prop
import * as THREE from 'three';
import { assets } from '../src/assets/assets.js';
import { prepareVehicle, vehicleMaterials, buildVehicleRig } from '../src/vehicle/carAsset.js';

const params = new URLSearchParams(location.search);
const group = params.get('group') || 'vehicle';
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.outputColorSpace = THREE.SRGBColorSpace;
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x8fa6b8);
scene.add(new THREE.HemisphereLight(0xdfe8ff, 0x55504a, 1.2));
const sun = new THREE.DirectionalLight(0xfff0dd, 2.2);
sun.position.set(5, 8, 6);
scene.add(sun);
const camera = new THREE.PerspectiveCamera(30, innerWidth / innerHeight, 0.1, 500);

await assets.init(renderer);
const env = new THREE.PMREMGenerator(renderer).fromScene(new (await import('three/examples/jsm/environments/RoomEnvironment.js')).RoomEnvironment(), 0.04).texture;
scene.environment = env;
const list = assets.list('models').filter((m) => m.group === group);
const cols = Math.ceil(Math.sqrt(list.length * 1.6));
const cell = group === 'vehicle' ? 6.5 : group === 'building' ? 30 : 8;
let i = 0;
for (const m of list) {
  const src = await assets.model(m.id);
  if (!src) continue;
  let obj;
  if (group === 'vehicle') {
    const prep = prepareVehicle(src, { length: 4.4 });
    const col = prep.paintColor ? new THREE.Color().setRGB(...prep.paintColor) : new THREE.Color(0xb02020);
    obj = buildVehicleRig(prep, vehicleMaterials(env, col, { clearcoat: true })).root;
    window.__prep = window.__prep || {};
    window.__prep[m.id] = { flip: prep.flip, scale: +prep.scale.toFixed(3), wheels: prep.wheels.map((w) => (w.front ? 'F' : 'R') + w.side), parts: Object.keys(prep.geoms), len: +prep.metrics.length.toFixed(2) };
  } else {
    obj = src.clone();
    const b = new THREE.Box3().setFromObject(obj);
    const s = b.getSize(new THREE.Vector3());
    const k = (cell * 0.8) / Math.max(s.x, s.z, s.y * 0.6);
    obj.scale.setScalar(k);
    const c = b.getCenter(new THREE.Vector3());
    obj.position.set(-c.x * k, -b.min.y * k, -c.z * k);
    const g = new THREE.Group();
    g.add(obj);
    obj = g;
  }
  const x = (i % cols) * cell;
  const z = Math.floor(i / cols) * cell;
  obj.position.x += x;
  obj.position.z += z;
  if (group === 'vehicle') obj.rotation.y = -0.6;
  scene.add(obj);
  i++;
}
const w = cols * cell;
const d = Math.ceil(list.length / cols) * cell;
camera.position.set(w / 2, Math.max(w, d) * 0.75, d + Math.max(w, d) * 0.55);
camera.lookAt(w / 2 - cell / 2, 0, d / 2 - cell / 2);
renderer.render(scene, camera);
window.__done = { count: i, failures: assets.failures };
