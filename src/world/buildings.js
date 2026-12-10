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
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
attribute vec4 aFacade;
varying vec4 vFacade;
varying vec2 vFUv;
varying vec3 vWNormal;`)
      .replace('#include <uv_vertex>', `#include <uv_vertex>
vFacade = aFacade;
vFUv = uv;
vWNormal = normalize(mat3(modelMatrix) * normal);`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
uniform float uNight;
uniform vec3 uSkyColor;
uniform vec3 uHorizon;
varying vec4 vFacade;
varying vec2 vFUv;
varying vec3 vWNormal;
float fhash(vec2 p) { return fract(sin(dot(p, vec2(41.37, 289.13))) * 15731.743); }
float boxMask(vec2 f, vec2 lo, vec2 hi) { return step(lo.x, f.x) * step(f.x, hi.x) * step(lo.y, f.y) * step(f.y, hi.y); }
`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
{
  float style = floor(vFacade.x + 0.5);
  float seed = vFacade.y;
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
    float aa = clamp(1.6 - max(fwidth(cell.x), fwidth(cell.y)) * 3.0, 0.0, 1.0);
    float avgWin = style < 0.5 ? 0.8 : style < 1.5 ? 0.5 : 0.2;
    win = mix(avgWin * 0.85, win, aa);
  }
  if (style > 6.5) {
    // Shipping container corrugation.
    diffuseColor.rgb *= 0.82 + 0.18 * step(0.5, fract(vFUv.x / 0.3));
  }
  float rnd = fhash(id + seed * 97.0);
  vec3 glass = mix(vec3(0.05, 0.07, 0.10), mix(uHorizon, uSkyColor, 0.5), 0.28 + 0.25 * rnd);
  if (style < 0.5) glass = mix(glass, diffuseColor.rgb * 0.6 + glass * 0.6, 0.5);
  float isWin = max(win, shop);
  diffuseColor.rgb = mix(diffuseColor.rgb, glass, isWin);
  // Daylight sky reflection on glass (cheap fake specular).
  totalEmissiveRadiance += isWin * mix(uHorizon, uSkyColor, 0.6) * 0.12 * (1.0 - uNight);
  // Night: a random subset of windows lit in warm/cool tones; shops mostly lit.
  float litChance = 0.18 + 0.4 * uNight;
  float lit = step(1.0 - litChance, fract(rnd * 7.31 + seed));
  vec3 warm = mix(vec3(1.0, 0.72, 0.4), vec3(0.85, 0.9, 1.0), step(0.75, fract(rnd * 3.7)));
  totalEmissiveRadiance += win * lit * warm * 0.9 * uNight;
  totalEmissiveRadiance += shop * step(0.25, rnd) * vec3(1.0, 0.82, 0.55) * 1.3 * uNight;
  // Fake ambient occlusion where walls meet the ground.
  if (wall) diffuseColor.rgb *= 0.72 + 0.28 * smoothstep(0.0, 5.0, vFUv.y);
}`);
  };
  mat.customProgramCacheKey = () => 'facade-v1';
  return mat;
}

export function buildBuildings(plan, quality) {
  const chunks = new Map();
  const getChunk = (x, z) => {
    const key = `${Math.floor(x / CHUNK)},${Math.floor(z / CHUNK)}`;
    let c = chunks.get(key);
    if (!c) {
      c = new GeoBuilder({ extra: { name: 'aFacade', size: 4 } });
      chunks.set(key, c);
    }
    return c;
  };
  const roofExtra = [STYLE.solid, 0, 100, 100];
  for (const b of plan.boxes) {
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
  for (const r of plan.roofs) {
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
  for (const g of chunks.values()) {
    const mesh = new THREE.Mesh(g.build(), mat);
    mesh.castShadow = quality.shadows;
    mesh.receiveShadow = quality.shadows;
    mesh.matrixAutoUpdate = false;
    group.add(mesh);
  }
  return group;
}

function tri(g, p0, p1, p2, n, c, e) {
  const a = g.vertex(p0[0], p0[1], p0[2], n[0], n[1], n[2], c, 0, 0, e);
  const b = g.vertex(p1[0], p1[1], p1[2], n[0], n[1], n[2], c, 1, 0, e);
  const d = g.vertex(p2[0], p2[1], p2[2], n[0], n[1], n[2], c, 0.5, 1, e);
  g.idx.push(a, b, d);
}
