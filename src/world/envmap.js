// Cheap dynamic environment map for car paint and glass reflections:
// a tiny equirectangular gradient painted from the current sky palette and
// prefiltered with PMREM. Refreshed only when the sky colour drifts.
import * as THREE from 'three';
import { shared } from './environment.js';

export class EnvMapper {
  constructor(renderer) {
    this.renderer = renderer;
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.canvas = document.createElement('canvas');
    this.canvas.width = 128;
    this.canvas.height = 64;
    this.ctx = this.canvas.getContext('2d');
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.mapping = THREE.EquirectangularReflectionMapping;
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.target = null;
    this.last = new THREE.Color(-1, -1, -1);
    this.envMap = null;
    this.materials = new Set();
    this.refresh(true);
  }

  paint() {
    const ctx = this.ctx;
    const hex = (c, k = 1) => {
      const t = c.clone().multiplyScalar(k).convertLinearToSRGB();
      return `rgb(${Math.min(255, t.r * 255) | 0},${Math.min(255, t.g * 255) | 0},${Math.min(255, t.b * 255) | 0})`;
    };
    const sky = shared.uSkyColor.value;
    const hor = shared.uHorizon.value;
    const night = shared.uNight.value;
    const g = ctx.createLinearGradient(0, 0, 0, 64);
    g.addColorStop(0, hex(sky, 1.1));
    g.addColorStop(0.45, hex(hor, 1.05));
    g.addColorStop(0.5, hex(hor, 0.55));
    // Lower hemisphere: sunlit street and sidewalks, not a black void.
    g.addColorStop(0.53, hex(hor.clone().lerp(new THREE.Color(0x8a8680), 0.6), 0.95 - night * 0.75));
    g.addColorStop(1, hex(new THREE.Color(0x5a5856), 1 - night * 0.8));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 64);
    // Building silhouettes along the horizon give paint a city reflection.
    ctx.fillStyle = hex(hor, 0.35 + 0.1 * (1 - night));
    for (let x = 0; x < 128; x += 4) {
      const h = 3 + ((x * 37) % 11);
      ctx.fillRect(x, 32 - h, 3, h);
    }
    // Sun hotspot.
    const sd = shared.uSunDir.value;
    if (sd.y > -0.05) {
      const u = (Math.atan2(sd.x, -sd.z) / (Math.PI * 2) + 0.5) * 128;
      const v = (0.5 - Math.asin(Math.min(1, Math.max(-1, sd.y))) / Math.PI) * 64;
      const sg = ctx.createRadialGradient(u, v, 0, u, v, 10);
      sg.addColorStop(0, 'rgba(255,245,220,1)');
      sg.addColorStop(1, 'rgba(255,220,180,0)');
      ctx.fillStyle = sg;
      ctx.fillRect(u - 10, v - 10, 20, 20);
    }
    this.texture.needsUpdate = true;
  }

  /** Switch to image-based lighting from the HDRI sky blend. */
  useHdri(sky, scene) {
    this.hdri = sky;
    this.scene = scene;
    this.hdriFloat = new Float32Array(256 * 128 * 4);
    this.hdriHalf = new Uint16Array(256 * 128 * 4);
    this.hdriTex = new THREE.DataTexture(this.hdriHalf, 256, 128, THREE.RGBAFormat, THREE.HalfFloatType);
    this.hdriTex.mapping = THREE.EquirectangularReflectionMapping;
    this.hdriTex.colorSpace = THREE.LinearSRGBColorSpace;
    this.hdriTex.magFilter = this.hdriTex.minFilter = THREE.LinearFilter;
    this.hdriVersion = -1;
    this.ground = new THREE.Color();
  }

  refreshHdri(force) {
    const sky = this.hdri;
    if (!force && sky.version === this.hdriVersion) return false;
    // Re-baking costs a PMREM pass: lighting drifts slowly, so at most every
    // 12 s (a 1/256 turn of the sky takes ~9 s anyway).
    const now = performance.now();
    if (!force && now - (this.lastBake || 0) < 12000) return false;
    this.lastBake = now;
    // Ground bounce: warm grey street lit by the sky horizon, darker at night.
    this.ground.copy(sky.horizon).multiplyScalar(0.45).lerp(tmpGround.setRGB(0.16, 0.15, 0.14), 0.4);
    if (!sky.fillRadiance(this.hdriFloat, this.ground)) return false;
    this.hdriVersion = sky.version;
    const f = this.hdriFloat;
    const h = this.hdriHalf;
    for (let i = 0; i < f.length; i++) h[i] = THREE.DataUtils.toHalfFloat(Math.min(f[i], 60000));
    this.hdriTex.needsUpdate = true;
    const rt = this.pmrem.fromEquirectangular(this.hdriTex);
    const old = this.target;
    this.target = rt;
    this.envMap = rt.texture;
    for (const m of this.materials) m.envMap = this.envMap;
    if (this.scene) this.scene.environment = this.envMap;
    if (old) old.dispose();
    return true;
  }

  refresh(force = false) {
    if (this.hdri && this.hdri.state.a) return this.refreshHdri(force);
    const c = shared.uHorizon.value;
    const d = Math.abs(c.r - this.last.r) + Math.abs(c.g - this.last.g) + Math.abs(c.b - this.last.b);
    if (!force && d < 0.03) return false;
    this.last.copy(c);
    this.paint();
    const rt = this.pmrem.fromEquirectangular(this.texture);
    const old = this.target;
    this.target = rt;
    this.envMap = rt.texture;
    // Same-size PMREM textures don't change the shader, so swapping is cheap.
    for (const m of this.materials) m.envMap = this.envMap;
    if (old) old.dispose();
    return true;
  }

  register(materials) {
    for (const m of Object.values(materials)) if (m && m.envMap !== undefined && 'envMapIntensity' in m) this.materials.add(m);
  }

  unregister(materials) {
    for (const m of Object.values(materials)) this.materials.delete(m);
  }
}
const tmpGround = new THREE.Color();
