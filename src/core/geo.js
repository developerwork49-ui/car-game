// Minimal geometry accumulator: builds one big BufferGeometry from many
// quads/boxes without allocating intermediate THREE geometries (fast, low GC).
import * as THREE from 'three';

export class GeoBuilder {
  constructor({ uv = true, color = true, extra = null } = {}) {
    this.pos = [];
    this.nrm = [];
    this.col = color ? [] : null;
    this.uv = uv ? [] : null;
    this.extra = extra ? { name: extra.name, size: extra.size, data: [] } : null;
    this.idx = [];
    this.count = 0;
  }

  vertex(x, y, z, nx, ny, nz, c, u, v, e) {
    this.pos.push(x, y, z);
    this.nrm.push(nx, ny, nz);
    if (this.col) this.col.push(c[0], c[1], c[2]);
    if (this.uv) this.uv.push(u, v);
    if (this.extra) for (let i = 0; i < this.extra.size; i++) this.extra.data.push(e ? e[i] : 0);
    return this.count++;
  }

  // Quad from 4 corners (counter-clockwise when viewed from the normal side).
  quad(p0, p1, p2, p3, n, c, uvs, e) {
    const u = uvs || [[0, 0], [1, 0], [1, 1], [0, 1]];
    const a = this.vertex(p0[0], p0[1], p0[2], n[0], n[1], n[2], c, u[0][0], u[0][1], e);
    const b = this.vertex(p1[0], p1[1], p1[2], n[0], n[1], n[2], c, u[1][0], u[1][1], e);
    const cc = this.vertex(p2[0], p2[1], p2[2], n[0], n[1], n[2], c, u[2][0], u[2][1], e);
    const d = this.vertex(p3[0], p3[1], p3[2], n[0], n[1], n[2], c, u[3][0], u[3][1], e);
    this.idx.push(a, b, cc, a, cc, d);
  }

  // Horizontal rectangle facing up. uvScale maps world metres to uv.
  rectXZ(x0, z0, x1, z1, y, c, uvScale = 1, e) {
    const s = uvScale;
    this.quad([x0, y, z1], [x1, y, z1], [x1, y, z0], [x0, y, z0], [0, 1, 0], c,
      [[x0 * s, z1 * s], [x1 * s, z1 * s], [x1 * s, z0 * s], [x0 * s, z0 * s]], e);
  }

  // Axis-aligned box; faces: sides with facade uvs (u = metres along wall, v = height).
  box(cx, cz, w, d, y0, h, c, opts = {}) {
    const x0 = cx - w / 2;
    const x1 = cx + w / 2;
    const z0 = cz - d / 2;
    const z1 = cz + d / 2;
    const y1 = y0 + h;
    const e = opts.extra;
    const top = opts.topColor || c;
    const vb = y0; // facade v measured from ground (for floor rhythm)
    // +z face
    this.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1], c, [[0, vb], [w, vb], [w, vb + h], [0, vb + h]], e);
    // -z face
    this.quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [0, 0, -1], c, [[0, vb], [w, vb], [w, vb + h], [0, vb + h]], e);
    // +x face
    this.quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [1, 0, 0], c, [[0, vb], [d, vb], [d, vb + h], [0, vb + h]], e);
    // -x face
    this.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [-1, 0, 0], c, [[0, vb], [d, vb], [d, vb + h], [0, vb + h]], e);
    if (!opts.noTop) {
      this.quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], [0, 1, 0], top, [[0, 0], [w, 0], [w, d], [0, d]], opts.topExtra || e);
    }
  }

  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nrm, 3));
    if (this.col) g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    if (this.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    if (this.extra) g.setAttribute(this.extra.name, new THREE.Float32BufferAttribute(this.extra.data, this.extra.size));
    g.setIndex(this.count > 65535 ? new THREE.Uint32BufferAttribute(this.idx, 1) : new THREE.Uint16BufferAttribute(this.idx, 1));
    g.computeBoundingSphere();
    g.computeBoundingBox();
    return g;
  }
}

// Procedural canvas textures (no image assets shipped).
export function canvasTexture(size, draw, { repeat = true, srgb = true } = {}) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d');
  draw(ctx, size);
  const t = new THREE.CanvasTexture(c);
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  return t;
}
