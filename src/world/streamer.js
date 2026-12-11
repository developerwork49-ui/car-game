// Chunk streaming: only the city tiles near the camera keep their detailed
// building meshes on the GPU.
//
// The LOD manager decides what is *visible*; the streamer decides what is
// *resident*. A detailed level becomes resident a prefetch band before it can
// be shown (uploaded in the background, a small budget per frame, so driving
// into a new district never stalls on a big buffer upload) and is evicted from
// GPU memory once the camera is well past its range again. Evicted geometry
// keeps its CPU arrays and is simply re-uploaded when needed.
import * as THREE from 'three';

/**
 * Pure residency decision for one level.
 * @param {number} d distance from the camera to the chunk bounds (m)
 * @param {number} range max distance the level is shown at (m)
 * @param {boolean} resident currently on the GPU
 * @param {number} pad prefetch band (m); eviction waits for 1.5 × pad
 * @returns {boolean} should be resident
 */
export function wantResident(d, range, resident, pad) {
  if (d < range + pad) return true;
  if (resident && d < range + pad * 1.5) return true;
  return false;
}

export class ChunkStreamer {
  /**
   * @param {THREE.WebGLRenderer|null} renderer null in tests (no GPU work)
   * @param {{pad?:number, uploadsPerFrame?:number}} opts
   */
  constructor(renderer, { pad = 120, uploadsPerFrame = 1 } = {}) {
    this.renderer = renderer;
    this.pad = pad;
    this.uploadsPerFrame = uploadsPerFrame;
    this.items = [];
    this.queue = [];
    this.stats = { resident: 0, evicted: 0, uploads: 0, residentMB: 0, totalMB: 0 };
    if (renderer) {
      // Drawing a geometry once with any material uploads all its attributes;
      // a colour-masked 1×1 target makes that upload essentially free.
      this.rt = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false });
      this.warmScene = new THREE.Scene();
      this.warmCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
      this.proxy = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, depthTest: false }));
      this.proxy.frustumCulled = false;
      this.warmScene.add(this.proxy);
    }
  }

  /**
   * @param {{x:number,z:number,r:number}} bounds
   * @param {THREE.Mesh[]} meshes streamed levels (index = LOD level)
   * @param {number[]} ranges max visible distance per level
   */
  add(bounds, meshes, ranges) {
    const it = { ...bounds, meshes, ranges, resident: meshes.map(() => false), bytes: meshes.map(geometryBytes) };
    for (const b of it.bytes) this.stats.totalMB += b / 1048576;
    this.items.push(it);
    return it;
  }

  /** Mark levels that are already on the GPU (e.g. drawn during loading). */
  markResident(item, level) {
    item.resident[level] = true;
  }

  update(cam, force = false) {
    const q = this.queue;
    q.length = 0;
    let residentMB = 0;
    let resident = 0;
    for (const it of this.items) {
      const d = Math.max(0, Math.hypot(cam.x - it.x, cam.z - it.z) - it.r);
      for (let i = 0; i < it.meshes.length; i++) {
        const mesh = it.meshes[i];
        // Anything currently drawn is resident by definition (three uploads it).
        const want = mesh.visible || wantResident(d, it.ranges[i], it.resident[i], this.pad);
        if (want && !it.resident[i]) q.push({ it, i, d });
        else if (!want && it.resident[i]) this.evict(it, i);
        if (it.resident[i]) {
          resident++;
          residentMB += it.bytes[i] / 1048576;
        }
      }
    }
    this.stats.resident = resident;
    this.stats.residentMB = +residentMB.toFixed(1);
    if (!q.length) return;
    q.sort((a, b) => a.d - b.d);
    const budget = force ? q.length : this.uploadsPerFrame;
    for (let k = 0; k < Math.min(budget, q.length); k++) this.upload(q[k].it, q[k].i);
  }

  upload(it, i) {
    const mesh = it.meshes[i];
    if (this.renderer && !mesh.visible) {
      const r = this.renderer;
      const prev = r.getRenderTarget();
      const autoReset = r.info.autoReset;
      r.info.autoReset = false; // don't count the warm-up in frame stats
      // Uploading happens for whole attributes; drawing one triangle is
      // enough to trigger it (restored straight after - same frame).
      const g = mesh.geometry;
      const dr = { start: g.drawRange.start, count: g.drawRange.count };
      g.setDrawRange(0, 3);
      this.proxy.geometry = g;
      r.setRenderTarget(this.rt);
      r.render(this.warmScene, this.warmCam);
      r.setRenderTarget(prev);
      g.setDrawRange(dr.start, dr.count);
      r.info.autoReset = autoReset;
    }
    it.resident[i] = true;
    this.stats.uploads++;
  }

  evict(it, i) {
    // dispose() frees the GPU buffers only; the CPU arrays stay for re-upload.
    if (this.renderer) it.meshes[i].geometry.dispose();
    it.resident[i] = false;
    this.stats.evicted++;
  }
}

function geometryBytes(mesh) {
  const g = mesh.geometry;
  let b = g.index ? g.index.array.byteLength : 0;
  for (const a of Object.values(g.attributes)) b += a.array.byteLength;
  return b;
}
