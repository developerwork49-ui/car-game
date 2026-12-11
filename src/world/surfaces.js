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
  return mat;
}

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
    // Cool grey tint neutralises the scan's brown cast under warm evening light.
    upgrade(r.asphalt, assets, 'asphalt', 7, { normalScale: new THREE.Vector2(0.8, 0.8), color: new THREE.Color(0.8, 0.84, 0.9) }),
    upgrade(r.pave, assets, 'sidewalk', 2),
    upgrade(r.lawn, assets, 'grass', 6),
  ];
  if (env) {
    if (env.groundMesh) jobs.push(upgrade(env.groundMesh, assets, 'grass', env.groundMesh.userData.uvMetres));
    if (env.sandMesh) jobs.push(upgrade(env.sandMesh, assets, 'sand', env.sandMesh.userData.uvMetres));
    for (const q of env.quayMeshes || []) jobs.push(upgrade(q, assets, 'concrete', q.userData.uvMetres));
  }
  const ok = (await Promise.all(jobs)).filter(Boolean).length;
  return ok;
}
