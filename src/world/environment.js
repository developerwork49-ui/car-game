// Sky, sun/moon lighting, fog, day-night cycle, ocean, terrain and hills.
import * as THREE from 'three';
import { clamp, lerp, smoothstep } from '../core/rng.js';
import { XS, ZS, SHORE_Z, WEST_SHORE_X, COAST_Z } from './layout.js';
import { BOUNDS } from './cityPlan.js';
import { beachHeight, BEACH } from './ground.js';
import { conformToRoad, ridgeRoad } from './hillroad.js';
import { worldUV } from './surfaces.js';

// Shared uniforms consumed by many materials (buildings, lamps, water...).
export const shared = {
  uTime: { value: 0 },
  uNight: { value: 0 }, // 0 = day, 1 = full night (drives window/lamp lights)
  uSkyColor: { value: new THREE.Color() },
  uHorizon: { value: new THREE.Color() },
  uSunDir: { value: new THREE.Vector3(0, 1, 0) },
  uSunColor: { value: new THREE.Color() },
  uFogColor: { value: new THREE.Color() },
  uFogNear: { value: 100 },
  uFogFar: { value: 800 },
  uRain: { value: 0 },
};

// Palette keyframes indexed by sun elevation (y of the sun direction).
const KEYS = [
  { y: -0.35, zenith: 0x040814, horizon: 0x111c36, fog: 0x0e1628, sun: 0x8ea6d8, sunI: 0.35, hemiSky: 0x34406a, hemiGround: 0x101014, hemiI: 0.8, exposure: 1.25 },
  { y: -0.08, zenith: 0x0c1430, horizon: 0x3c3150, fog: 0x2a2840, sun: 0x8ea6d8, sunI: 0.25, hemiSky: 0x44447a, hemiGround: 0x141418, hemiI: 0.8, exposure: 1.15 },
  { y: 0.02, zenith: 0x24366a, horizon: 0xf0805a, fog: 0xb06a62, sun: 0xff7a3a, sunI: 1.0, hemiSky: 0x6a6a9a, hemiGround: 0x2a1c18, hemiI: 0.8, exposure: 1.0 },
  { y: 0.14, zenith: 0x3a64a8, horizon: 0xffc08a, fog: 0xe0b090, sun: 0xffb26a, sunI: 2.3, hemiSky: 0x8aa0c8, hemiGround: 0x4a3a2c, hemiI: 0.9, exposure: 1.0 },
  { y: 0.4, zenith: 0x2f6fc8, horizon: 0xb4d2ee, fog: 0xb8cde0, sun: 0xfff0dc, sunI: 2.9, hemiSky: 0x9cc0ea, hemiGround: 0x5a5040, hemiI: 1.0, exposure: 1.0 },
  { y: 1.0, zenith: 0x2a66c4, horizon: 0xa8ccee, fog: 0xb0c8e0, sun: 0xffffff, sunI: 3.1, hemiSky: 0xa0c4ee, hemiGround: 0x5a5040, hemiI: 1.05, exposure: 1.0 },
];
const tmpA = new THREE.Color();
const tmpB = new THREE.Color();

function samplePalette(y, out) {
  let i = 0;
  while (i < KEYS.length - 2 && y > KEYS[i + 1].y) i++;
  const k0 = KEYS[i];
  const k1 = KEYS[i + 1];
  const t = clamp((y - k0.y) / (k1.y - k0.y), 0, 1);
  for (const key of ['zenith', 'horizon', 'fog', 'sun', 'hemiSky', 'hemiGround']) {
    tmpA.setHex(k0[key]);
    tmpB.setHex(k1[key]);
    out[key].copy(tmpA).lerp(tmpB, t);
  }
  out.sunI = lerp(k0.sunI, k1.sunI, t);
  out.hemiI = lerp(k0.hemiI, k1.hemiI, t);
  out.exposure = lerp(k0.exposure, k1.exposure, t);
}

const skyVert = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position = p.xyww; // always at far plane
}`;

const skyFrag = /* glsl */ `
uniform vec3 uZenith;
uniform vec3 uHorizonC;
uniform vec3 uSunDir;
uniform vec3 uSunCol;
uniform float uNight;
uniform float uTime;
uniform float uClouds;
uniform float uRain;
varying vec3 vDir;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
}
float fbm(vec2 p) {
  float v = 0.0; float a = 0.5;
  for (int i = 0; i < 4; i++) { v += a * noise(p); p *= 2.03; a *= 0.5; }
  return v;
}

void main() {
  vec3 d = normalize(vDir);
  float h = d.y;
  float up = clamp(h, 0.0, 1.0);
  vec3 col = mix(uHorizonC, uZenith, pow(up, 0.45));
  // Warm haze around the sun near the horizon.
  float sd = max(dot(d, normalize(uSunDir)), 0.0);
  col += uSunCol * pow(sd, 8.0) * 0.35 * (1.0 - uNight);
  col += uSunCol * pow(sd, 64.0) * 0.6 * (1.0 - uNight);
  // Sun disc.
  float sun = smoothstep(0.9993, 0.9997, sd);
  col = mix(col, uSunCol * 3.0 + vec3(1.0, 0.9, 0.7), sun * (1.0 - uNight) * step(-0.02, uSunDir.y));
  // Moon (opposite the sun) and stars.
  float md = max(dot(d, -normalize(uSunDir)), 0.0);
  col += vec3(0.85, 0.9, 1.0) * smoothstep(0.99955, 0.9998, md) * uNight * 1.4;
  col += vec3(0.4, 0.5, 0.7) * pow(md, 200.0) * uNight * 0.4;
  if (uNight > 0.01 && h > 0.0) {
    vec2 sp = d.xz / (h + 0.3) * 220.0;
    float s = hash(floor(sp));
    float tw = 0.6 + 0.4 * sin(uTime * 3.0 + s * 50.0);
    col += vec3(step(0.9965, s) * tw * smoothstep(0.0, 0.25, h) * uNight * 0.9);
  }
  // Clouds: fbm on a virtual plane above the city.
  if (uClouds > 0.5 && h > 0.0) {
    vec2 cp = d.xz / (h + 0.08) * 1.6 + vec2(uTime * 0.012, uTime * 0.004);
    float c = fbm(cp);
    float cover = mix(0.52, 0.3, uRain);
    float dens = smoothstep(cover, cover + 0.3, c) * smoothstep(0.0, 0.12, h);
    vec3 lit = mix(uHorizonC * 1.1, vec3(1.0), 0.5) * (1.0 - uNight * 0.85);
    lit += uSunCol * pow(sd, 4.0) * 0.6 * (1.0 - uNight);
    vec3 shade = mix(uZenith, uHorizonC, 0.5) * 0.7;
    vec3 cc = mix(lit, shade, smoothstep(0.55, 0.95, c));
    col = mix(col, cc, dens * 0.85);
  }
  // Below the horizon fade to a dark ground haze.
  col = mix(col, uHorizonC * 0.6, smoothstep(0.0, -0.15, h));
  col = mix(col, col * 0.55 + vec3(0.08), uRain * 0.6);
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

const waterVert = /* glsl */ `
varying vec3 vWorld;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vWorld = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

const waterFrag = /* glsl */ `
uniform vec3 uSkyColor;
uniform vec3 uHorizon;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uFogColor;
uniform float uFogNear;
uniform float uFogFar;
uniform float uTime;
uniform float uNight;
uniform vec3 uDeep;
uniform vec3 uShallow;
varying vec3 vWorld;

vec2 wave(vec2 p, vec2 dir, float freq, float speed, float amp) {
  float ph = dot(p, dir) * freq + uTime * speed;
  return dir * cos(ph) * amp * freq;
}
void main() {
  vec2 p = vWorld.xz;
  vec2 g = wave(p, normalize(vec2(0.3, 1.0)), 0.08, 1.1, 0.35)
         + wave(p, normalize(vec2(-0.7, 0.6)), 0.21, 1.7, 0.12)
         + wave(p, normalize(vec2(0.9, 0.2)), 0.53, 2.6, 0.05)
         + wave(p, normalize(vec2(-0.2, -1.0)), 1.3, 3.9, 0.018);
  vec3 n = normalize(vec3(-g.x, 1.0, -g.y));
  vec3 v = normalize(cameraPosition - vWorld);
  float fres = pow(1.0 - max(dot(n, v), 0.0), 4.0);
  vec3 refl = mix(uHorizon, uSkyColor, clamp(reflect(-v, n).y * 2.0, 0.0, 1.0));
  vec3 base = mix(uDeep, uShallow, 0.25 + 0.25 * n.x);
  base *= (1.0 - uNight * 0.8);
  vec3 col = mix(base, refl, 0.25 + 0.65 * fres);
  vec3 h = normalize(normalize(uSunDir) + v);
  float spec = pow(max(dot(n, h), 0.0), 320.0) * 6.0;
  col += uSunColor * spec * step(0.0, uSunDir.y) * (1.0 - uNight);
  // Moon glitter at night.
  vec3 hm = normalize(-normalize(uSunDir) + v);
  col += vec3(0.6, 0.7, 0.9) * pow(max(dot(n, hm), 0.0), 200.0) * uNight * 1.5;
  float dist = length(cameraPosition - vWorld);
  float f = smoothstep(uFogNear, uFogFar, dist);
  col = mix(col, uFogColor, f);
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export function createWaterMaterial(deep = 0x0d3a52, shallow = 0x2a8a96) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uSkyColor: shared.uSkyColor,
      uHorizon: shared.uHorizon,
      uSunDir: shared.uSunDir,
      uSunColor: shared.uSunColor,
      uFogColor: shared.uFogColor,
      uFogNear: shared.uFogNear,
      uFogFar: shared.uFogFar,
      uTime: shared.uTime,
      uNight: shared.uNight,
      uDeep: { value: new THREE.Color(deep) },
      uShallow: { value: new THREE.Color(shallow) },
    },
    vertexShader: waterVert,
    fragmentShader: waterFrag,
  });
}

// Smooth value noise for terrain (CPU side).
function vnoise(x, z, seed) {
  const h = (ix, iz) => {
    let n = Math.imul(ix, 374761393) + Math.imul(iz, 668265263) + seed * 97;
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
  };
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const a = h(ix, iz);
  const b = h(ix + 1, iz);
  const c = h(ix, iz + 1);
  const d = h(ix + 1, iz + 1);
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}
function fbm(x, z, seed) {
  let v = 0;
  let a = 0.5;
  for (let i = 0; i < 5; i++) {
    v += a * vnoise(x, z, seed + i);
    x *= 2.03;
    z *= 2.03;
    a *= 0.5;
  }
  return v;
}

// Height of the surrounding hills (0 inside the drivable city).
export function hillHeight(x, z) {
  const dn = BOUNDS.north - z; // distance north of the boundary
  const de = x - BOUNDS.east;
  const d = Math.max(dn, de);
  if (d <= 0) return 0;
  const rise = smoothstep(0, 260, d) * 150 + smoothstep(200, 900, d) * 180;
  let h = rise * (0.55 + 0.75 * fbm(x * 0.004, z * 0.004, 7)) - 2;
  // Ridge Drive corridor: hills are capped to a gentle ramp so the overlook
  // looks out over the city; tall hills either side frame the view.
  const cx = smoothstep(-170, -60, x) * (1 - smoothstep(290, 400, x));
  const cz = 1 - smoothstep(-1110, -1230, z);
  const cap = 0.18 * Math.max(0, BOUNDS.north - z) + 2;
  if (h > cap) h -= (h - cap) * cx * cz;
  return h;
}

// Distant scenery uses its own, much longer fog so ridgelines stay readable
// with atmospheric perspective instead of vanishing into the city fog.
export function farFog(mat, near = 300, far = 2600) {
  mat.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader.replace('#include <fog_fragment>', `
      #ifdef USE_FOG
        float farF = smoothstep(${near.toFixed(1)}, ${far.toFixed(1)}, vFogDepth);
        gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, 0.25 + 0.75 * farF);
      #endif`);
  };
  mat.customProgramCacheKey = () => `farfog-${near}-${far}`;
  return mat;
}

// Terrain height including the valley carved for Ridge Drive.
export function terrainHeight(x, z) {
  const natural = hillHeight(x, z);
  if (natural <= 0 && z > BOUNDS.north) return natural;
  return conformToRoad(x, z, natural);
}

// 1D coordinate list: coarse everywhere, fine inside [f0, f1].
function axisCoords(a0, a1, f0, f1, coarse, fine) {
  const out = [];
  let v = a0;
  while (v < a1) {
    out.push(v);
    v += v >= f0 - coarse && v < f1 ? fine : coarse;
  }
  out.push(a1);
  return out;
}

function buildHills() {
  const b = ridgeRoad.bounds;
  const xs = axisCoords(-1600, 1600, b.x0 - 60, b.x1 + 60, 34, 8);
  const zs = axisCoords(-1900, 1300, b.z0 - 60, b.z1 + 30, 34, 8);
  const nx = xs.length;
  const nz = zs.length;
  const positions = new Float32Array(nx * nz * 3);
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const k = (j * nx + i) * 3;
      positions[k] = xs[i];
      positions[k + 2] = zs[j];
    }
  }
  const index = [];
  for (let j = 0; j < nz - 1; j++) {
    for (let i = 0; i < nx - 1; i++) {
      const a = j * nx + i;
      const b2 = a + 1;
      const c = a + nx;
      const d = c + 1;
      index.push(a, c, b2, b2, c, d);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setIndex(index);
  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const grass = new THREE.Color(0x5d7a3a);
  const dry = new THREE.Color(0x9a8a5a);
  const rock = new THREE.Color(0x7a7066);
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    let y = terrainHeight(x, z);
    // Sink terrain under the ocean and west harbour so the water reads.
    if (z > SHORE_Z + 40 || x < WEST_SHORE_X - 40) y = Math.min(y, -6);
    pos.setY(i, y - 0.05);
    const n = fbm(x * 0.02, z * 0.02, 3);
    c.copy(grass).lerp(dry, smoothstep(0.35, 0.75, n));
    c.lerp(rock, smoothstep(140, 260, y) * 0.8);
    colors[i * 3] = c.r;
    colors[i * 3 + 1] = c.g;
    colors[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  const mat = farFog(new THREE.MeshLambertMaterial({ vertexColors: true }), 250, 2400);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = false;
  return mesh;
}

// Distant headland across the bay, with a lighthouse silhouette for a landmark.
function buildHeadland() {
  const group = new THREE.Group();
  const geo = new THREE.ConeGeometry(420, 120, 24, 4);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const y = pos.getY(i);
    pos.setY(i, y + (fbm(x * 0.01, z * 0.01, 11) - 0.5) * 30 * (y + 60) / 120);
  }
  geo.computeVertexNormals();
  const land = new THREE.Mesh(geo, farFog(new THREE.MeshLambertMaterial({ color: 0x55663e }), 400, 3200));
  land.scale.set(1.6, 1, 0.7);
  land.position.set(-1500, 20, 900);
  group.add(land);
  const tower = new THREE.Mesh(new THREE.CylinderGeometry(3, 4.5, 28, 10), farFog(new THREE.MeshLambertMaterial({ color: 0xf0ece4 }), 400, 3200));
  tower.position.set(-1160, 90, 760);
  group.add(tower);
  const lamp = new THREE.Mesh(new THREE.SphereGeometry(3, 8, 6), new THREE.MeshBasicMaterial({ color: 0xfff0c0 }));
  lamp.position.set(-1160, 106, 760);
  group.add(lamp);
  group.userData.lamp = lamp;
  return group;
}

export class Environment {
  constructor(scene, renderer, quality) {
    this.scene = scene;
    this.renderer = renderer;
    this.quality = quality;
    this.hour = 17.4;
    this.palette = {
      zenith: new THREE.Color(), horizon: new THREE.Color(), fog: new THREE.Color(), sun: new THREE.Color(),
      hemiSky: new THREE.Color(), hemiGround: new THREE.Color(), sunI: 1, hemiI: 1, exposure: 1,
    };
    this.sunDir = new THREE.Vector3();
    this.rain = 0;

    // Sky dome.
    this.skyUniforms = {
      uZenith: { value: new THREE.Color() },
      uHorizonC: { value: new THREE.Color() },
      uSunDir: shared.uSunDir,
      uSunCol: shared.uSunColor,
      uNight: shared.uNight,
      uTime: shared.uTime,
      uClouds: { value: quality.clouds ? 1 : 0 },
      uRain: shared.uRain,
    };
    const sky = new THREE.Mesh(
      new THREE.SphereGeometry(1, 32, 16),
      new THREE.ShaderMaterial({
        uniforms: this.skyUniforms,
        vertexShader: skyVert,
        fragmentShader: skyFrag,
        side: THREE.BackSide,
        depthWrite: false,
      }),
    );
    sky.scale.setScalar(1000);
    sky.frustumCulled = false;
    sky.renderOrder = -10;
    this.sky = sky;
    scene.add(sky);

    // Lights.
    this.hemi = new THREE.HemisphereLight(0xffffff, 0x444444, 1);
    scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight(0xffffff, 2);
    if (quality.shadows) {
      this.sun.castShadow = true;
      this.sun.shadow.mapSize.set(quality.shadowMapSize, quality.shadowMapSize);
      // Shadowed area: High uses its 2048 map for sharper shadows over a
      // slightly larger area, not a much larger one (fewer shadow casters).
      const s = quality.shadowMapSize >= 2048 ? 64 : 60;
      const cam = this.sun.shadow.camera;
      cam.left = -s;
      cam.right = s;
      cam.top = s;
      cam.bottom = -s;
      cam.near = 1;
      cam.far = 600;
      this.sun.shadow.bias = -0.0012;
      this.sun.shadow.normalBias = 0.12;
    }
    scene.add(this.sun);
    scene.add(this.sun.target);

    // Exponential-squared haze: ~13 % at 300 m, 95 % at the view distance.
    scene.fog = new THREE.FogExp2(0xffffff, 1.732 / (quality.viewDistance || 1200));

    // Ocean.
    const water = new THREE.Mesh(new THREE.PlaneGeometry(8000, 8000, 1, 1), createWaterMaterial());
    water.rotation.x = -Math.PI / 2;
    water.position.y = -0.9;
    scene.add(water);
    this.water = water;

    // Ground: grass base beneath the whole city, sand beach, harbour quay.
    const groundMat = new THREE.MeshLambertMaterial({ color: 0x5f7d3c });
    const landW = BOUNDS.east + 600 - WEST_SHORE_X;
    const landD = SHORE_Z - (BOUNDS.north - 600);
    const groundGeo = new THREE.PlaneGeometry(landW, landD).rotateX(-Math.PI / 2);
    const ground = new THREE.Mesh(worldUV(groundGeo), groundMat);
    ground.userData.uvMetres = 1;
    this.groundMesh = ground;
    ground.position.set(WEST_SHORE_X + landW / 2, -0.03, BOUNDS.north - 600 + landD / 2 - 40);
    ground.receiveShadow = true;
    scene.add(ground);

    // Beach: a gently sloping sand strip from the promenade into the sea.
    const beachX0 = XS[3] - 20;
    const beachX1 = BOUNDS.east + 400;
    const sandGeo = new THREE.PlaneGeometry(beachX1 - beachX0, BEACH.depth, 1, 24);
    sandGeo.rotateX(-Math.PI / 2);
    const sp = sandGeo.attributes.position;
    for (let i = 0; i < sp.count; i++) {
      sp.setY(i, beachHeight(sp.getZ(i) + BEACH.z0 + BEACH.depth / 2));
    }
    sandGeo.computeVertexNormals();
    worldUV(sandGeo);
    const sand = new THREE.Mesh(sandGeo, new THREE.MeshLambertMaterial({ color: 0xe2cfa0 }));
    sand.userData.uvMetres = 1;
    this.sandMesh = sand;
    sand.position.set((beachX0 + beachX1) / 2, 0, BEACH.z0 + BEACH.depth / 2);
    sand.receiveShadow = true;
    scene.add(sand);

    // Harbour quay: concrete apron with a vertical sea wall.
    const quayMat = new THREE.MeshLambertMaterial({ color: 0x8c8a84 });
    const quayX0 = WEST_SHORE_X;
    const quayX1 = XS[3] - 20;
    const apron = new THREE.Mesh(worldUV(new THREE.BoxGeometry(quayX1 - quayX0, 3, SHORE_Z - COAST_Z)), quayMat);
    apron.position.set((quayX0 + quayX1) / 2, -1.48, (SHORE_Z + COAST_Z) / 2);
    apron.receiveShadow = true;
    scene.add(apron);
    const westQuay = new THREE.Mesh(worldUV(new THREE.BoxGeometry(40, 3, SHORE_Z - BOUNDS.north + 60)), quayMat);
    apron.userData.uvMetres = westQuay.userData.uvMetres = 1;
    this.quayMeshes = [apron, westQuay];
    westQuay.position.set(WEST_SHORE_X + 20 - 0.01, -1.49, (SHORE_Z + BOUNDS.north) / 2);
    westQuay.receiveShadow = true;
    scene.add(westQuay);

    scene.add(buildHills());
    this.headland = buildHeadland();
    scene.add(this.headland);

    void ZS;
  }

  /** Replace the procedural sky with the HDRI panorama blend. */
  useHdri(hdri) {
    this.hdri = hdri;
    this.sky.material = hdri.material;
  }

  setHour(h) {
    this.hour = ((h % 24) + 24) % 24;
  }

  // Night factor: 0 in daylight, 1 at night (smooth through dusk/dawn).
  get night() {
    return shared.uNight.value;
  }

  update(dt, elapsed, focus) {
    const theta = ((this.hour - 6) / 12) * Math.PI;
    // Sun travels east -> south -> west; tilted so noon sun sits to the south.
    this.sunDir.set(Math.cos(theta), Math.sin(theta) * 0.88, Math.sin(theta) * 0.42 + 0.12).normalize();
    const y = this.sunDir.y;
    samplePalette(y, this.palette);
    const p = this.palette;
    const rain = this.rain;
    if (rain > 0) {
      const grey = new THREE.Color(0x6a7078);
      p.zenith.lerp(grey.clone().multiplyScalar(0.8), rain * 0.7);
      p.horizon.lerp(grey, rain * 0.6);
      p.fog.lerp(grey, rain * 0.7);
      p.sunI *= 1 - rain * 0.75;
    }
    const night = 1 - smoothstep(-0.12, 0.06, y);
    shared.uNight.value = night;
    shared.uTime.value = elapsed;
    shared.uSkyColor.value.copy(p.zenith);
    shared.uHorizon.value.copy(p.horizon);
    shared.uSunDir.value.copy(this.sunDir);
    shared.uSunColor.value.copy(p.sun);
    shared.uFogColor.value.copy(p.fog);
    shared.uRain.value = rain;
    this.skyUniforms.uZenith.value.copy(p.zenith);
    this.skyUniforms.uHorizonC.value.copy(p.horizon);

    // HDRI sky: fog, horizon and sky light come from the actual panorama blend.
    if (this.hdri && this.hdri.update(this.hour, this.sunDir, p.sun, night, rain, elapsed)) {
      const hz = this.hdri.horizon;
      p.horizon.copy(hz);
      p.fog.copy(hz).multiplyScalar(0.92);
      p.zenith.copy(this.hdri.zenith);
      p.hemiSky.copy(this.hdri.zenith).lerp(hz, 0.5).multiplyScalar(1.6);
      shared.uSkyColor.value.copy(p.zenith);
      shared.uHorizon.value.copy(p.horizon);
      shared.uFogColor.value.copy(p.fog);
      this.hdri.uniforms.uFogCol.value.copy(p.fog);
    }
    this.scene.fog.color.copy(p.fog);
    const view = (this.quality.viewDistance || 1200) * (1 - rain * 0.5);
    this.scene.fog.density = 1.732 / view;
    shared.uFogNear.value = view * 0.12;
    shared.uFogFar.value = view * 1.1;

    this.hemi.color.copy(p.hemiSky);
    this.hemi.groundColor.copy(p.hemiGround);
    this.hemi.intensity = p.hemiI;
    this.renderer.toneMappingExposure = p.exposure;

    // Directional light: the sun by day, a cool moon at night.
    const lightDir = y > -0.05 ? this.sunDir : tmpV.copy(this.sunDir).negate();
    const lightY = Math.max(lightDir.y, 0.12);
    tmpV2.set(lightDir.x, lightY, lightDir.z).normalize();
    this.sun.color.copy(p.sun);
    this.sun.intensity = y > -0.05 ? p.sunI * smoothstep(-0.05, 0.03, y) + 0.0001 : p.sunI;
    if (y <= -0.05) this.sun.color.setHex(0x8ea6d8);
    this.sun.position.copy(focus).addScaledVector(tmpV2, 200);
    this.sun.target.position.copy(focus);
    if (this.sun.castShadow) {
      // Snap to shadow texels to avoid shimmering while driving.
      const cam = this.sun.shadow.camera;
      const texel = (cam.right - cam.left) / this.sun.shadow.mapSize.x;
      this.sun.target.position.x = Math.round(focus.x / texel) * texel;
      this.sun.target.position.z = Math.round(focus.z / texel) * texel;
      this.sun.position.copy(this.sun.target.position).addScaledVector(tmpV2, 200);
    }
    this.sky.position.copy(focus);

    // Blink the lighthouse lamp.
    const lamp = this.headland.userData.lamp;
    lamp.visible = night > 0.2 && Math.sin(elapsed * 2.2) > 0.2;
  }
}
const tmpV = new THREE.Vector3();
const tmpV2 = new THREE.Vector3();
