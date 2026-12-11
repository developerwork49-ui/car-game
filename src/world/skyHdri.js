// HDRI sky: blends Poly Haven panoramas through the day (dawn → night) and
// towards an overcast sky in rain. Each panorama is rotated so its sun (or
// moon) lines up with the game's sun direction. The same blend produces
// the fog/horizon colours (so distant buildings fade into the actual sky)
// and a small radiance map for image-based lighting.
import * as THREE from 'three';
import { clamp, smoothstep } from '../core/rng.js';

// Keyframes by game hour. `gain` is display brightness of the panorama.
// Hours chosen so the game's sun elevation matches each HDRI's sun elevation.
export const SKY_KEYS = [
  { id: 'qwantani_night_puresky', h: 4.9, gain: 0.16, moon: true },
  { id: 'qwantani_dawn_puresky', h: 6.05, gain: 0.62 },
  { id: 'qwantani_morning_puresky', h: 7.6, gain: 1.0 },
  { id: 'qwantani_noon_puresky', h: 12.0, gain: 1.05 },
  { id: 'qwantani_late_afternoon_puresky', h: 16.4, gain: 1.0 },
  { id: 'qwantani_sunset_puresky', h: 17.6, gain: 0.95 },
  { id: 'qwantani_dusk_2_puresky', h: 18.35, gain: 0.5 },
  { id: 'qwantani_night_puresky', h: 19.4, gain: 0.16, moon: true },
];
export const OVERCAST = { id: 'kloofendal_overcast_puresky', gain: 0.85 };

/** Which two keyframes bracket an hour and how far between them (0..1). */
export function skyBlend(hour) {
  const h = ((hour % 24) + 24) % 24;
  for (let i = 0; i < SKY_KEYS.length - 1; i++) {
    const a = SKY_KEYS[i];
    const b = SKY_KEYS[i + 1];
    if (h >= a.h && h < b.h) return { a, b, t: smoothstep(0, 1, (h - a.h) / (b.h - a.h)) };
  }
  // Night hold from the last key, across midnight, to the first key.
  const last = SKY_KEYS[SKY_KEYS.length - 1];
  return { a: last, b: SKY_KEYS[0], t: 0 };
}

const vert = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position = p.xyww;
}`;

const frag = /* glsl */ `
uniform sampler2D uSkyA;
uniform sampler2D uSkyB;
uniform sampler2D uSkyC;
uniform vec3 uRot;      // u offsets for A, B, C
uniform vec3 uGain;     // display gains for A, B, C
uniform float uMixAB;
uniform float uMixC;
uniform float uMinElev; // degrees at the bottom row of the panoramas
uniform vec3 uSunDir;
uniform vec3 uSunCol;
uniform float uNight;
uniform float uTime;
uniform vec3 uFogCol;
uniform float uHaze;    // 0..1 extra horizon haze (rain, distance)
varying vec3 vDir;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }

vec3 pano(sampler2D t, vec3 d, float rot) {
  float u = atan(d.z, d.x) * 0.15915494 + 0.5 - rot;
  float e = degrees(asin(clamp(d.y, -1.0, 1.0)));
  float v = clamp((90.0 - e) / (90.0 - uMinElev), 0.0, 0.999);
  return texture2D(t, vec2(u, v)).rgb;
}

void main() {
  vec3 d = normalize(vDir);
  vec3 a = pano(uSkyA, d, uRot.x) * uGain.x;
  vec3 b = pano(uSkyB, d, uRot.y) * uGain.y;
  vec3 col = mix(a, b, uMixAB);
  if (uMixC > 0.001) col = mix(col, pano(uSkyC, d, uRot.z) * uGain.z, uMixC);
  // Crisp sun disc + glow on top of the (clipped LDR) panorama, for bloom.
  float sd = max(dot(d, normalize(uSunDir)), 0.0);
  float sunUp = smoothstep(-0.03, 0.02, uSunDir.y) * (1.0 - uMixC);
  col += uSunCol * (smoothstep(0.99955, 0.99975, sd) * 6.0 + pow(sd, 400.0) * 0.6) * sunUp;
  // Faint extra stars at night.
  if (uNight > 0.05 && d.y > 0.0) {
    vec2 sp = d.xz / (d.y + 0.3) * 260.0;
    float s = hash(floor(sp));
    col += vec3(step(0.9975, s) * (0.6 + 0.4 * sin(uTime * 3.0 + s * 50.0)) * smoothstep(0.05, 0.3, d.y) * uNight * 0.5);
  }
  // Horizon: blend into the fog colour so the city fades into this sky.
  float h = d.y;
  float haze = (1.0 - smoothstep(-0.02, 0.10 + uHaze * 0.12, h)) * (0.55 + 0.45 * uHaze);
  col = mix(col, uFogCol, clamp(haze, 0.0, 1.0));
  col = mix(col, uFogCol, smoothstep(0.0, -0.08, h));
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

const blank = new THREE.DataTexture(new Uint8Array([128, 150, 180, 255]), 1, 1);
blank.needsUpdate = true;

export class HdriSky {
  constructor(assets) {
    this.assets = assets;
    this.loaded = new Map();
    this.pending = new Map();
    this.uniforms = {
      uSkyA: { value: blank },
      uSkyB: { value: blank },
      uSkyC: { value: blank },
      uRot: { value: new THREE.Vector3() },
      uGain: { value: new THREE.Vector3(1, 1, 1) },
      uMixAB: { value: 0 },
      uMixC: { value: 0 },
      uMinElev: { value: -10 },
      uSunDir: { value: new THREE.Vector3(0, 1, 0) },
      uSunCol: { value: new THREE.Color(1, 1, 1) },
      uNight: { value: 0 },
      uTime: { value: 0 },
      uFogCol: { value: new THREE.Color() },
      uHaze: { value: 0 },
    };
    this.material = new THREE.ShaderMaterial({ uniforms: this.uniforms, vertexShader: vert, fragmentShader: frag, side: THREE.BackSide, depthWrite: false, fog: false });
    // Colours derived from the current blend (linear, display-referred).
    this.horizon = new THREE.Color();
    this.zenith = new THREE.Color();
    this.state = { a: null, b: null, t: 0, rain: 0, rotA: 0, rotB: 0, rotC: 0 };
    this.version = 0;
  }

  get available() {
    return this.assets.available && Object.keys(this.assets.catalog.skies || {}).length > 0;
  }

  /** Load the panoramas needed for an hour (call once at start-up). */
  async prepare(hour) {
    const { a, b } = skyBlend(hour);
    await Promise.all([this.ensure(a.id), this.ensure(b.id)]);
  }

  ensure(id) {
    if (this.loaded.has(id)) return Promise.resolve(this.loaded.get(id));
    if (this.pending.has(id)) return this.pending.get(id);
    const p = this.assets.sky(id).then((s) => {
      if (s) this.loaded.set(id, s);
      this.pending.delete(id);
      return s;
    });
    this.pending.set(id, p);
    return p;
  }

  /** u offset that rotates panorama `s` so its sun lands on direction `dir`. */
  static rotationFor(s, dir) {
    const u = Math.atan2(dir.z, dir.x) / (Math.PI * 2) + 0.5;
    return u - s.sun.u;
  }

  update(hour, sunDir, sunColor, night, rain, time) {
    const { a, b, t } = skyBlend(hour);
    const sa = this.loaded.get(a.id);
    const sb = this.loaded.get(b.id);
    if (!sa) this.ensure(a.id);
    if (!sb) this.ensure(b.id);
    if (rain > 0.01) this.ensure(OVERCAST.id);
    // Prefetch the next keyframe so blends never pop.
    const next = SKY_KEYS[(SKY_KEYS.indexOf(b) + 1) % SKY_KEYS.length];
    if (next) this.ensure(next.id);
    const sc = this.loaded.get(OVERCAST.id);
    const A = sa || sb;
    const B = sb || sa;
    if (!A) return false;
    const moonDir = tmp.copy(sunDir).negate();
    const rotA = HdriSky.rotationFor(A, a.moon ? moonDir : sunDir);
    const rotB = HdriSky.rotationFor(B, b.moon ? moonDir : sunDir);
    const rotC = sc ? HdriSky.rotationFor(sc, sunDir) : 0;
    const u = this.uniforms;
    u.uSkyA.value = A.texture;
    u.uSkyB.value = B.texture;
    u.uSkyC.value = sc ? sc.texture : B.texture;
    u.uRot.value.set(rotA, rotB, rotC);
    u.uGain.value.set(sa ? a.gain : b.gain, sb ? b.gain : a.gain, OVERCAST.gain);
    u.uMixAB.value = sa && sb ? t : 0;
    u.uMixC.value = sc ? clamp(rain, 0, 1) : 0;
    u.uMinElev.value = A.sky.minElevation;
    u.uSunDir.value.copy(sunDir);
    u.uSunCol.value.copy(sunColor);
    u.uNight.value = night;
    u.uTime.value = time;
    u.uHaze.value = clamp(rain, 0, 1);
    // Horizon / zenith colours of the blend (used for fog, hemisphere light).
    const mixCol = (out, key) => {
      out.setRGB(...A[key]).multiplyScalar(u.uGain.value.x);
      tmpC.setRGB(...B[key]).multiplyScalar(u.uGain.value.y);
      out.lerp(tmpC, u.uMixAB.value);
      if (sc && u.uMixC.value > 0) out.lerp(tmpC.setRGB(...sc[key]).multiplyScalar(OVERCAST.gain), u.uMixC.value);
    };
    mixCol(this.horizon, 'horizon');
    mixCol(this.zenith, 'zenith');
    const s = this.state;
    const changed = s.a !== A || s.b !== B || Math.abs(s.t - u.uMixAB.value) > 0.01 || Math.abs(s.rain - u.uMixC.value) > 0.01
      || Math.abs(s.rotA - rotA) > 1 / 256 || Math.abs(s.rotB - rotB) > 1 / 256;
    if (changed) {
      Object.assign(s, { a: A, b: B, t: u.uMixAB.value, rain: u.uMixC.value, rotA, rotB, rotC, sc });
      this.version++;
    }
    return true;
  }

  /**
   * Fill a 256x128 RGBA float equirect (rows bottom-up, as WebGL expects) with
   * the current blend, rotated like the visible sky; the lower hemisphere
   * becomes a sunlit street colour.
   */
  fillRadiance(out, ground) {
    const s = this.state;
    if (!s.a) return false;
    const W = 256;
    const H = 128;
    const g = this.uniforms.uGain.value;
    const srcs = [[s.a, s.rotA, g.x * (1 - s.t) * (1 - s.rain)], [s.b, s.rotB, g.y * s.t * (1 - s.rain)]];
    if (s.sc && s.rain > 0) srcs.push([s.sc, s.rotC, OVERCAST.gain * s.rain]);
    out.fill(0);
    for (const [sky, rot, w] of srcs) {
      if (w <= 0.0001) continue;
      const d = sky.envHalf || (sky.envHalf = halfToFloat(sky.env.image.data));
      const shift = Math.round(rot * W);
      for (let y = 0; y < H / 2 + 2; y++) {
        for (let x = 0; x < W; x++) {
          const sx = (((x - shift) % W) + W) % W;
          const i = ((H - 1 - y) * W + x) * 4; // texture rows run bottom-up
          const j = (y * W + sx) * 4;
          out[i] += d[j] * w;
          out[i + 1] += d[j + 1] * w;
          out[i + 2] += d[j + 2] * w;
        }
      }
    }
    // Lower hemisphere (rows below the horizon): street/sidewalk bounce.
    for (let y = H / 2 + 2; y < H; y++) {
      const k = Math.min(1, (y - H / 2) / 10);
      for (let x = 0; x < W; x++) {
        const i = ((H - 1 - y) * W + x) * 4;
        const hi = ((H - 1 - (H / 2 + 1)) * W + x) * 4;
        out[i] = out[hi] * (1 - k) + ground.r * k;
        out[i + 1] = out[hi + 1] * (1 - k) + ground.g * k;
        out[i + 2] = out[hi + 2] * (1 - k) + ground.b * k;
      }
    }
    for (let i = 3; i < out.length; i += 4) out[i] = 1;
    return true;
  }
}

const tmp = new THREE.Vector3();
const tmpC = new THREE.Color();

function halfToFloat(h) {
  const out = new Float32Array(h.length);
  for (let i = 0; i < h.length; i++) out[i] = THREE.DataUtils.fromHalfFloat(h[i]);
  return out;
}
