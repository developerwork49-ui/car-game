// Runtime access to the art assets produced by scripts/build-assets.mjs.
//
// Everything degrades gracefully: if the catalog or any file fails to load,
// the failure is recorded in `assets.failures` (also shown in the dev console
// and exposed as window.__assetFailures) and callers fall back to the 1.0
// procedural meshes/materials.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

const BASE = 'assets/';

export class Assets {
  constructor() {
    this.catalog = null;
    this.available = false;
    this.failures = [];
    this.cache = new Map();
    this.stats = { models: 0, textures: 0, bytes: 0 };
    this.textureTier = '1k';
  }

  /** Load the catalog and prepare loaders. Never throws. */
  async init(renderer, { textureTier = '1k' } = {}) {
    this.textureTier = textureTier;
    try {
      const r = await fetch(BASE + 'catalog.json');
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      this.catalog = await r.json();
      this.ktx2 = new KTX2Loader().setTranscoderPath(BASE + 'basis/').setWorkerLimit(2).detectSupport(renderer);
      this.gltf = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).setKTX2Loader(this.ktx2);
      this.available = true;
    } catch (e) {
      this.fail('catalog.json', e);
    }
    if (typeof window !== 'undefined') window.__assetFailures = this.failures;
    return this.available;
  }

  fail(what, err) {
    const msg = `${what}: ${err && err.message ? err.message : err}`;
    this.failures.push(msg);
    console.warn('[assets] failed, using fallback –', msg);
  }

  has(kind, id) {
    return !!(this.available && this.catalog[kind] && this.catalog[kind][id]);
  }

  once(key, fn) {
    if (!this.cache.has(key)) this.cache.set(key, fn().catch((e) => { this.fail(key, e); return null; }));
    return this.cache.get(key);
  }

  /** GLTF scene for a model id at an LOD level (falls back to LOD0). Resolves null on failure. */
  model(id, lod = 0) {
    const entry = this.available && this.catalog.models[id];
    if (!entry) return Promise.resolve(null);
    const file = entry.files[Math.min(lod, entry.files.length - 1)];
    return this.once(`model:${file.path}`, async () => {
      const gltf = await this.gltf.loadAsync(BASE + file.path);
      this.stats.models++;
      this.stats.bytes += file.bytes;
      return gltf.scene;
    });
  }

  texture(path, { srgb = false, repeat = true } = {}) {
    return this.once(`tex:${path}`, async () => {
      const t = await this.ktx2.loadAsync(BASE + path);
      t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.anisotropy = 4;
      t.needsUpdate = true;
      this.stats.textures++;
      this.loadedTextures = this.loadedTextures || [];
      this.loadedTextures.push({ path, t });
      return t;
    });
  }

  /** PBR texture set {map, normalMap, arm, size} for a surface id, or null. */
  surface(id, tier = this.textureTier) {
    const s = this.available && this.catalog.surfaces[id];
    if (!s) return Promise.resolve(null);
    return this.once(`surface:${id}:${tier}`, async () => {
      const [map, normalMap, arm] = await Promise.all([
        this.texture(s.maps.color[tier].path, { srgb: true }),
        this.texture(s.maps.normal[tier].path),
        this.texture(s.maps.arm[tier].path),
      ]);
      if (!map || !normalMap || !arm) throw new Error(`incomplete texture set ${id}`);
      for (const k of [s.maps.color, s.maps.normal, s.maps.arm]) this.stats.bytes += k[tier].bytes;
      return { id, map, normalMap, arm, size: s.size };
    });
  }

  /** Sky panorama texture + half-float radiance map for a sky id. */
  sky(id) {
    const s = this.available && this.catalog.skies[id];
    if (!s) return Promise.resolve(null);
    return this.once(`sky:${id}`, async () => {
      const [tex, envBuf] = await Promise.all([
        this.texture(s.sky.path, { srgb: true, repeat: false }),
        fetch(BASE + s.env.path).then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.arrayBuffer(); }),
      ]);
      if (!tex) throw new Error('sky texture failed');
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.ClampToEdgeWrapping;
      const env = new THREE.DataTexture(new Uint16Array(envBuf), s.env.width, s.env.height, THREE.RGBAFormat, THREE.HalfFloatType);
      env.mapping = THREE.EquirectangularReflectionMapping;
      env.colorSpace = THREE.LinearSRGBColorSpace;
      env.magFilter = env.minFilter = THREE.LinearFilter;
      env.needsUpdate = true;
      this.stats.bytes += s.sky.bytes + s.env.bytes;
      return { ...s, texture: tex, env };
    });
  }

  /**
   * Estimated GPU memory of loaded KTX2 textures (MB), assuming the formats a
   * typical Android GPU receives from the Basis transcoder: ETC1S → ETC2 RGB
   * (4 bpp), UASTC → ASTC 4x4 (8 bpp); mip chains add a third.
   */
  textureMemoryMB() {
    let bytes = 0;
    for (const { path, t } of this.loadedTextures || []) {
      const img = t.mipmaps && t.mipmaps[0] ? t.mipmaps[0] : t.image;
      const w = img.width || 0;
      const h = img.height || 0;
      const layers = t.image && t.image.depth ? t.image.depth : 1;
      const bpp = /normal/.test(path) ? 8 : 4;
      bytes += (w * h * bpp / 8) * layers * 1.333;
    }
    return bytes / 1048576;
  }

  list(kind) {
    return this.available ? Object.values(this.catalog[kind] || {}) : [];
  }
}

export const assets = new Assets();
