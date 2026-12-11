// Physically based ground materials from the Poly Haven texture sets.
// Meshes are first built with the lightweight 1.0 materials; once the KTX2
// textures arrive, `upgradeSurfaces` swaps in MeshStandardMaterials. If a set
// fails to load the original material simply stays (logged by Assets).
import * as THREE from 'three';

/**
 * @param assets Assets instance
 * @param {string} id surface id (catalog.surfaces)
 * @param {number} uvMetres how many metres one UV unit spans on this mesh
 * @param {object} extra MeshStandardMaterial parameters
 */
export async function pbrMaterial(assets, id, uvMetres, extra = {}) {
  const set = await assets.surface(id);
  if (!set) return null;
  const clean = extra.clean;
  delete extra.clean;
  const rep = uvMetres / set.size;
  const tex = (t) => {
    const c = t.clone();
    c.repeat.set(rep, rep);
    c.needsUpdate = true;
    return c;
  };
  const arm = tex(set.arm);
  const mat = new THREE.MeshStandardMaterial({
    map: tex(set.map),
    normalMap: tex(set.normalMap),
    roughnessMap: arm,
    metalnessMap: arm,
    aoMap: arm,
    aoMapIntensity: 0.8,
    roughness: 1,
    metalness: 1, // scaled by the ARM blue channel (≈0 for these sets)
    normalScale: new THREE.Vector2(1, 1),
    ...extra,
  });
  mat.name = `pbr:${id}`;
  if (clean) cleanSurface(mat, id, clean);
  return mat;
}

/**
 * Clean stylised finish for a photo-scanned surface: keep its fine grain,
 * normal and roughness detail, but replace the scan's colour and large
 * blotches with a clean base colour. A second, larger-scale sample of the
 * same map breaks up visible tiling.
 * @param {{base:number[], mean:number, detail?:number, macro?:number}} c
 *   base: linear RGB; mean: the map's mean linear luminance
 */
export function cleanSurface(mat, id, c) {
  mat.color.setRGB(1, 1, 1);
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uCleanBase = { value: new THREE.Color().setRGB(...c.base) };
    sh.uniforms.uCleanMean = { value: c.mean };
    sh.uniforms.uCleanDetail = { value: c.detail ?? 0.45 };
    sh.uniforms.uMacro = { value: c.macro ?? 0.29 };
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uCleanBase;\nuniform float uCleanMean;\nuniform float uCleanDetail;\nuniform float uMacro;')
      .replace('#include <map_fragment>', `#ifdef USE_MAP
  vec3 cleanA = texture2D( map, vMapUv ).rgb;
  vec3 cleanB = texture2D( map, vMapUv * uMacro + vec2( 0.37, 0.71 ) ).rgb;
  float cleanL = dot( mix( cleanA, cleanB, 0.4 ), vec3( 0.2126, 0.7152, 0.0722 ) );
  diffuseColor.rgb *= uCleanBase * mix( 1.0, clamp( cleanL / uCleanMean, 0.6, 1.45 ), uCleanDetail );
#endif`);
  };
  mat.customProgramCacheKey = () => `clean:${id}`;
}

// Clean finishes (linear base colour; mean = the scan's mean luminance).
export const CLEAN = {
  asphalt: { base: [0.062, 0.064, 0.07], mean: 0.102, detail: 0.5 },
  sidewalk: { base: [0.34, 0.34, 0.33], mean: 0.218, detail: 0.32 },
  grass: { base: [0.085, 0.2, 0.05], mean: 0.238, detail: 0.55 },
  sand: { base: [0.52, 0.43, 0.3], mean: 0.177, detail: 0.5 },
  concrete: { base: [0.3, 0.3, 0.29], mean: 0.163, detail: 0.4 },
};

/** Box-projected UVs in metres (geometry local space), so uvMetres = 1. */
export function worldUV(geometry) {
  const p = geometry.attributes.position;
  const n = geometry.attributes.normal;
  const uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    const ax = Math.abs(n.getX(i));
    const ay = Math.abs(n.getY(i));
    const az = Math.abs(n.getZ(i));
    if (ay >= ax && ay >= az) { uv[i * 2] = p.getX(i); uv[i * 2 + 1] = -p.getZ(i); }
    else if (ax >= az) { uv[i * 2] = p.getZ(i); uv[i * 2 + 1] = p.getY(i); }
    else { uv[i * 2] = p.getX(i); uv[i * 2 + 1] = p.getY(i); }
  }
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return geometry;
}

/** Swap a mesh's material to a PBR set (keeps vertex colours as a tint). */
export async function upgrade(mesh, assets, id, uvMetres, extra) {
  if (!mesh) return false;
  const mat = await pbrMaterial(assets, id, uvMetres, { vertexColors: !!mesh.geometry.attributes.color, ...extra });
  if (!mat) return false;
  const old = mesh.material;
  mesh.material = mat;
  if (old && old.dispose) old.dispose();
  return true;
}

/** Upgrade every ground surface of the world that has a matching set. */
export async function upgradeSurfaces(world, assets) {
  if (!assets || !assets.available) return 0;
  const r = world.roadMeshes || {};
  const env = world.env;
  const jobs = [
    // Clean, dark asphalt with fine aggregate detail (no scanned cracks/blotches).
    upgrade(r.asphalt, assets, 'asphalt', 7, { normalScale: new THREE.Vector2(0.7, 0.7), clean: CLEAN.asphalt }),
    upgrade(r.pave, assets, 'sidewalk', 2, { clean: CLEAN.sidewalk }),
    upgrade(r.lawn, assets, 'grass', 6, { clean: CLEAN.grass }),
  ];
  if (env) {
    if (env.groundMesh) jobs.push(upgrade(env.groundMesh, assets, 'grass', env.groundMesh.userData.uvMetres, { clean: CLEAN.grass }));
    if (env.sandMesh) jobs.push(upgrade(env.sandMesh, assets, 'sand', env.sandMesh.userData.uvMetres, { clean: CLEAN.sand }));
    for (const q of env.quayMeshes || []) jobs.push(upgrade(q, assets, 'concrete', q.userData.uvMetres, { clean: CLEAN.concrete }));
  }
  const ok = (await Promise.all(jobs)).filter(Boolean).length;
  return ok;
}
