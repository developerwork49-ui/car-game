// Building meshes: merged per spatial chunk (so whole chunks get frustum
// culled) and shaded by a procedural facade shader.
import * as THREE from 'three';
import { GeoBuilder } from '../core/geo.js';
import { shared } from './environment.js';
import { STYLE } from './cityPlan.js';

const CHUNK = 320;

export function createFacadeMaterial() {
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uNight = shared.uNight;
    shader.uniforms.uSkyColor = shared.uSkyColor;
    shader.uniforms.uHorizon = shared.uHorizon;
    shader.uniforms.uSunDir = shared.uSunDir;
    shader.uniforms.uSunColor = shared.uSunColor;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
attribute vec4 aFacade;
varying vec4 vFacade;
varying vec2 vFUv;
varying vec3 vWNormal;
varying vec3 vWPos;`)
      .replace('#include <uv_vertex>', `#include <uv_vertex>
vFacade = aFacade;
vFUv = uv;
vWNormal = normalize(mat3(modelMatrix) * normal);
vWPos = (modelMatrix * vec4(position, 1.0)).xyz;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
uniform float uNight;
uniform vec3 uSkyColor;
uniform vec3 uHorizon;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
varying vec4 vFacade;
varying vec2 vFUv;
varying vec3 vWNormal;
varying vec3 vWPos;
// Sine-free hash (stable for integer inputs on every GPU).
float fhash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float boxMask(vec2 f, vec2 lo, vec2 hi) { return step(lo.x, f.x) * step(f.x, hi.x) * step(lo.y, f.y) * step(f.y, hi.y); }
`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
{
  float style = floor(vFacade.x + 0.5);
  // Quantise: interpolated varyings jitter in the last bits, and a hash
  // amplifies that into per-pixel noise.
  float seedI = floor(vFacade.y * 997.0 + 0.5);
  float seed = seedI / 997.0;
  float floorH = vFacade.z;
  float bay = vFacade.w;
  bool wall = abs(vWNormal.y) < 0.5;
  float win = 0.0;
  float shop = 0.0;
  vec2 cell = vec2(vFUv.x / bay, vFUv.y / floorH);
  vec2 id = floor(cell);
  vec2 f = fract(cell);
  if (wall && style < 6.5) {
    if (style < 0.5) win = boxMask(f, vec2(0.05, 0.08), vec2(0.95, 0.94));
    else if (style < 1.5) win = boxMask(f, vec2(0.03, 0.3), vec2(0.97, 0.82));
    else if (style < 2.5) win = boxMask(f, vec2(0.28, 0.3), vec2(0.72, 0.82));
    else if (style < 3.5) win = boxMask(f, vec2(0.15, 0.62), vec2(0.85, 0.84)) * step(1.0, id.y);
    else if (style < 4.5) win = boxMask(f, vec2(0.3, 0.32), vec2(0.7, 0.8));
    else if (style < 5.5) {
      win = boxMask(f, vec2(0.12, 0.28), vec2(0.88, 0.9));
      // Balcony slab shadow line.
      diffuseColor.rgb *= 1.0 - 0.35 * boxMask(f, vec2(0.05, 0.0), vec2(0.95, 0.1));
    }
    // Ground-floor storefronts for city buildings.
    if ((style < 2.5 || (style > 4.5 && style < 5.5)) && vFUv.y < 4.2) {
      vec2 sf = fract(vec2(vFUv.x / 5.0, 0.0));
      shop = step(0.08, sf.x) * step(sf.x, 0.92) * step(0.4, vFUv.y) * step(vFUv.y, 3.4);
      win = 0.0;
    }
    // Fade window detail when cells get smaller than a couple of pixels.
    // (distance-based rather than fwidth-based: derivatives flicker per 2x2 quad)
    float camDist = length(cameraPosition - vWPos);
    float aa = 1.0 - smoothstep(bay * 55.0, bay * 120.0, camDist);
    float avgWin = style < 0.5 ? 0.8 : style < 1.5 ? 0.5 : 0.2;
    win = mix(avgWin * 0.85, win, aa);
  }
  if (style > 6.5) {
    // Shipping container corrugation.
    diffuseColor.rgb *= 0.82 + 0.18 * step(0.5, fract(vFUv.x / 0.3));
  }
  float rnd = fhash(id + vec2(mod(seedI, 61.0) * 17.0, floor(seedI / 61.0) * 23.0));
  float isWin = max(win, shop);
  // Glass: dark base, per-window blinds variation, plus a view-dependent sky
  // reflection (Fresnel) and sun glint - this is what sells the towers.
  vec3 V = normalize(cameraPosition - vWPos);
  vec3 N = normalize(vWNormal);
  vec3 R = reflect(-V, N);
  float fres = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 2.0);
  vec3 skyRefl = mix(uHorizon, uSkyColor, clamp(R.y * 1.6, 0.0, 1.0));
  float glint = pow(max(dot(R, normalize(uSunDir)), 0.0), 48.0);
  vec3 glass = vec3(0.045, 0.06, 0.08) + diffuseColor.rgb * (style < 0.5 ? 0.25 : 0.05);
  glass *= 0.75 + 0.5 * rnd;
  float blinds = step(0.82, fract(rnd * 13.7));
  glass = mix(glass, vec3(0.55, 0.52, 0.46), blinds * 0.6);
  // Spandrel band / floor slab: slightly darker strip at the bottom of each floor.
  if (wall && style < 2.5) diffuseColor.rgb *= 1.0 - 0.18 * (1.0 - step(0.1, f.y));
  diffuseColor.rgb = mix(diffuseColor.rgb, glass, isWin);
  float day = 1.0 - uNight;
  float reflAmt = (style < 0.5 ? 0.55 : 0.35) * (0.25 + 0.75 * fres);
  totalEmissiveRadiance += isWin * (1.0 - blinds * 0.7) * (skyRefl * reflAmt * (0.35 + 0.65 * day) + uSunColor * glint * 1.4 * day);
  // Night: a random subset of windows lit in warm/cool tones; shops mostly lit.
  float litChance = 0.12 + 0.33 * uNight;
  float lit = step(1.0 - litChance, fhash(id.yx + vec2(seedI, 7.0)));
  vec3 warm = mix(vec3(1.0, 0.72, 0.4), vec3(0.85, 0.9, 1.0), step(0.75, fract(rnd * 3.7)));
  float dim = 0.22 + 0.38 * fract(rnd * 5.3);
  totalEmissiveRadiance += win * lit * warm * dim * uNight;
  // Shop interiors: warm, brighter near the ceiling, a few with coloured signage tones.
  vec3 shopCol = mix(vec3(1.0, 0.74, 0.42), vec3(0.55, 0.85, 1.0), step(0.85, fract(rnd * 9.1)));
  float shopGrad = 0.35 + 0.5 * smoothstep(0.4, 3.4, vFUv.y);
  totalEmissiveRadiance += shop * step(0.25, rnd) * shopCol * shopGrad * 0.6 * uNight;
  // Fake ambient occlusion where walls meet the ground.
  if (wall) diffuseColor.rgb *= 0.72 + 0.28 * smoothstep(0.0, 5.0, vFUv.y);
}`);
  };
  mat.customProgramCacheKey = () => 'facade-v4';
  return mat;
}

/**
 * Facade-shaded box buildings merged per chunk.
 * opts.boxes / opts.roofs: subsets of the plan (default: everything)
 * opts.chunk: chunk size; opts.lod: meshes are LOD-managed (no distance cull tag)
 * Returns a Group; group.userData.chunks maps chunk key → mesh.
 */
export function buildBuildings(plan, quality, opts = {}) {
  const CH = opts.chunk || CHUNK;
  const chunks = new Map();
  const getChunk = (x, z) => {
    const key = `${Math.floor(x / CH)},${Math.floor(z / CH)}`;
    let c = chunks.get(key);
    if (!c) {
      c = new GeoBuilder({ extra: { name: 'aFacade', size: 4 } });
      chunks.set(key, c);
    }
    return c;
  };
  const roofExtra = [STYLE.solid, 0, 100, 100];
  for (const b of opts.boxes || plan.boxes) {
    const g = getChunk(b.x, b.z);
    const extra = [b.style, b.seed, b.floorH, b.bay];
    const roofCol = [b.color[0] * 0.55, b.color[1] * 0.55, b.color[2] * 0.56];
    g.box(b.x, b.z, b.w, b.d, b.y, b.h, b.color, {
      extra,
      topColor: b.style === STYLE.container ? b.color : roofCol,
      topExtra: b.style === STYLE.container ? extra : roofExtra,
    });
  }
  // Pitched roofs.
  for (const r of opts.roofs || plan.roofs) {
    const g = getChunk(r.x, r.z);
    const c = r.color;
    const e = roofExtra;
    const hw = r.w / 2;
    const hd = r.d / 2;
    const y0 = r.y;
    const y1 = r.y + r.h;
    if (r.axis === 'x') {
      // Ridge along x.
      const s = Math.hypot(hd, r.h);
      const ny = hd / s;
      const nz = r.h / s;
      g.quad([r.x - hw, y0, r.z + hd], [r.x + hw, y0, r.z + hd], [r.x + hw, y1, r.z], [r.x - hw, y1, r.z], [0, ny, nz], c, null, e);
      g.quad([r.x + hw, y0, r.z - hd], [r.x - hw, y0, r.z - hd], [r.x - hw, y1, r.z], [r.x + hw, y1, r.z], [0, ny, -nz], c, null, e);
      const wc = [c[0] * 1.3, c[1] * 1.3, c[2] * 1.3];
      tri(g, [r.x + hw, y0, r.z + hd], [r.x + hw, y0, r.z - hd], [r.x + hw, y1, r.z], [1, 0, 0], wc, e);
      tri(g, [r.x - hw, y0, r.z - hd], [r.x - hw, y0, r.z + hd], [r.x - hw, y1, r.z], [-1, 0, 0], wc, e);
    } else {
      const s = Math.hypot(hw, r.h);
      const ny = hw / s;
      const nx = r.h / s;
      g.quad([r.x + hw, y0, r.z + hd], [r.x + hw, y0, r.z - hd], [r.x, y1, r.z - hd], [r.x, y1, r.z + hd], [nx, ny, 0], c, null, e);
      g.quad([r.x - hw, y0, r.z - hd], [r.x - hw, y0, r.z + hd], [r.x, y1, r.z + hd], [r.x, y1, r.z - hd], [-nx, ny, 0], c, null, e);
      const wc = [c[0] * 1.3, c[1] * 1.3, c[2] * 1.3];
      tri(g, [r.x - hw, y0, r.z + hd], [r.x + hw, y0, r.z + hd], [r.x, y1, r.z + hd], [0, 0, 1], wc, e);
      tri(g, [r.x + hw, y0, r.z - hd], [r.x - hw, y0, r.z - hd], [r.x, y1, r.z - hd], [0, 0, -1], wc, e);
    }
  }
  const mat = createFacadeMaterial();
  const group = new THREE.Group();
  group.userData.chunks = new Map();
  for (const [key, g] of chunks) {
    const mesh = new THREE.Mesh(g.build(), mat);
    mesh.castShadow = quality.shadows && !opts.lod;
    mesh.receiveShadow = quality.shadows;
    mesh.matrixAutoUpdate = false;
    if (!opts.lod) {
      mesh.userData.cull = 1.35;
      mesh.userData.cullDist = (quality && quality.viewDistance) ? quality.viewDistance * 1.05 : 0;
    }
    group.add(mesh);
    group.userData.chunks.set(key, mesh);
  }
  return group;
}

function tri(g, p0, p1, p2, n, c, e) {
  const a = g.vertex(p0[0], p0[1], p0[2], n[0], n[1], n[2], c, 0, 0, e);
  const b = g.vertex(p1[0], p1[1], p1[2], n[0], n[1], n[2], c, 1, 0, e);
  const d = g.vertex(p2[0], p2[1], p2[2], n[0], n[1], n[2], c, 0.5, 1, e);
  g.idx.push(a, b, d);
}
