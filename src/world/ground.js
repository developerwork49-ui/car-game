// Surface raster: what is under every square metre of the map (asphalt,
// curb/pavement, grass, sand, water) and its height. Drives tyre grip,
// rolling resistance, curb bumps and "splash" detection.
import { SIDEWALK, CURB_H, SHORE_Z, WEST_SHORE_X, XS, COAST_Z, ROAD_TYPES } from './layout.js';
import { BOUNDS } from './cityPlan.js';
import { ridgeRoad } from './hillroad.js';

export const SURF = { asphalt: 0, curb: 1, grass: 2, sand: 3, water: 4, dirt: 5 };
export const SURF_NAMES = ['asphalt', 'curb', 'grass', 'sand', 'water', 'dirt'];

const BEACH_Z0 = COAST_Z + ROAD_TYPES.avenue.halfWidth + SIDEWALK;
// Beach profile shared by the renderer and the physics so cars sit on the sand.
export function beachHeight(z) {
  const t = Math.min(Math.max((z - BEACH_Z0) / 120, 0), 1);
  const k = Math.min(Math.max((t - 0.2) / 0.6, 0), 1);
  const s = k * k * (3 - 2 * k);
  return 0.02 + (-2.2 - 0.02) * s;
}
export const BEACH = { z0: BEACH_Z0, depth: 120 };

export class Ground {
  constructor(layout) {
    this.x0 = WEST_SHORE_X - 60;
    this.z0 = BOUNDS.north - 40;
    this.w = Math.ceil(BOUNDS.east + 60 - this.x0);
    this.h = Math.ceil(SHORE_Z + 80 - this.z0);
    this.data = new Uint8Array(this.w * this.h).fill(SURF.grass);

    const fill = (x0, z0, x1, z1, v) => {
      const ix0 = Math.max(0, Math.floor(x0 - this.x0));
      const ix1 = Math.min(this.w - 1, Math.ceil(x1 - this.x0) - 1);
      const iz0 = Math.max(0, Math.floor(z0 - this.z0));
      const iz1 = Math.min(this.h - 1, Math.ceil(z1 - this.z0) - 1);
      for (let z = iz0; z <= iz1; z++) this.data.fill(v, z * this.w + ix0, z * this.w + ix1 + 1);
    };

    // Water everywhere beyond the shores.
    fill(this.x0, SHORE_Z, this.x0 + this.w, this.z0 + this.h, SURF.water);
    fill(this.x0, this.z0, WEST_SHORE_X, this.z0 + this.h, SURF.water);
    // Beach sand south of Coast Boulevard (east of the harbour).
    const promenade = COAST_Z + ROAD_TYPES.avenue.halfWidth + SIDEWALK;
    fill(XS[3] - 20, promenade, this.x0 + this.w, SHORE_Z, SURF.sand);
    // Harbour apron is paved.
    fill(WEST_SHORE_X, promenade, XS[3] - 20, SHORE_Z, SURF.curb);
    fill(WEST_SHORE_X, this.z0, XS[0] - ROAD_TYPES.avenue.halfWidth - SIDEWALK, SHORE_Z, SURF.curb);

    // Outer sidewalks around the ring roads.
    const hwA = ROAD_TYPES.avenue.halfWidth;
    const ring = {
      x0: XS[0] - hwA - SIDEWALK, x1: XS[XS.length - 1] + hwA + SIDEWALK,
      z0: BOUNDS.north + 26, z1: COAST_Z + hwA + SIDEWALK,
    };
    this.ring = ring;
    fill(ring.x0, ring.z0, ring.x1, ring.z1, SURF.curb);

    // Blocks: sidewalk ring + inner ground.
    this.blocks = layout.blocks;
    for (const b of layout.blocks) {
      fill(b.x0 - SIDEWALK, b.z0 - SIDEWALK, b.x1 + SIDEWALK, b.z1 + SIDEWALK, SURF.curb);
      const lawn = b.kind !== 'parking' && (b.kind === 'park' || b.district === 'hillcrest' || b.district === 'eastside');
      fill(b.x0, b.z0, b.x1, b.z1, lawn ? SURF.grass : SURF.curb);
    }
    // Roads and intersections on top.
    for (const e of layout.edges) {
      const a = layout.nodes[e.a];
      const bb = layout.nodes[e.b];
      if (e.axis === 'x') fill(a.x, a.z - e.halfWidth, bb.x, a.z + e.halfWidth, SURF.asphalt);
      else fill(a.x - e.halfWidth, a.z, a.x + e.halfWidth, bb.z, SURF.asphalt);
    }
    for (const n of layout.nodes) fill(n.x - n.hx, n.z - n.hz, n.x + n.hx, n.z + n.hz, SURF.asphalt);
  }

  // Ponds are water (drive in and you'll need a tow).
  addPond(p) {
    for (let z = Math.floor(p.z - p.rz); z <= p.z + p.rz; z++) {
      for (let x = Math.floor(p.x - p.rx); x <= p.x + p.rx; x++) {
        const dx = (x + 0.5 - p.x) / p.rx;
        const dz = (z + 0.5 - p.z) / p.rz;
        if (dx * dx + dz * dz > 1) continue;
        const ix = x - Math.floor(this.x0);
        const iz = z - Math.floor(this.z0);
        if (ix >= 0 && iz >= 0 && ix < this.w && iz < this.h) this.data[iz * this.w + ix] = SURF.water;
      }
    }
  }

  typeAt(x, z) {
    if (z < BOUNDS.north + 34 && ridgeRoad.surfaceAt(x, z) !== null) return SURF.asphalt;
    const ix = Math.floor(x - this.x0);
    const iz = Math.floor(z - this.z0);
    if (ix < 0 || iz < 0 || ix >= this.w || iz >= this.h) {
      // Beyond the map: hills to the north and east, sea to the south and west.
      return z < this.z0 || x > this.x0 + this.w ? SURF.grass : SURF.water;
    }
    return this.data[iz * this.w + ix];
  }

  heightOf(type) {
    if (type === SURF.curb || type === SURF.grass) return CURB_H;
    if (type === SURF.water) return -0.9;
    return 0;
  }

  heightAt(x, z) {
    // Mission stunt ramps sit on top of the street (see gameplay/ramps.js).
    if (this.ramps && this.ramps.count) {
      const r = this.ramps.heightAt(x, z);
      if (r > 0) return this.baseHeightAt(x, z) + r;
    }
    return this.baseHeightAt(x, z);
  }

  baseHeightAt(x, z) {
    if (z < BOUNDS.north + 34) {
      const h = ridgeRoad.surfaceAt(x, z);
      if (h !== null) return h;
    }
    const t = this.typeAt(x, z);
    if (t === SURF.sand) return Math.max(beachHeight(z), -0.9);
    return this.heightOf(t);
  }
}
