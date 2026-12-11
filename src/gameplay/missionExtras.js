// Arcade extras on mission routes (Phase 2): stunt ramps on long straights
// and nitro canisters along the way. Planned from the route polyline (road
// centre lines through junction nodes), placed in the right-hand lane.

export const EXTRAS = {
  pickupEvery: 150, // metres between nitro canisters
  laneOffset: 2.1, // right of the centre line (right-hand traffic)
  rampMinSegment: 95, // only straights at least this long get a ramp
  rampFromJunction: 34, // metres past the junction at the segment start
  maxRamps: 3,
  clearStart: 40, // nothing this close to the start of the route
  clearEnd: 45, // ... or to the target
};

/**
 * @param {{x:number,z:number}[]} pts route polyline
 * @param {{ramps?:boolean, pickups?:boolean}} opts
 * @returns {{pickups:{x:number,z:number}[], ramps:{x:number,z:number,yaw:number}[]}}
 */
export function planExtras(pts, { ramps = true, pickups = true } = {}) {
  const out = { pickups: [], ramps: [] };
  if (!pts || pts.length < 2) return out;
  let total = 0;
  const segs = [];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    if (len < 1) continue;
    segs.push({ a, b, len, s0: total, dx: (b.x - a.x) / len, dz: (b.z - a.z) / len });
    total += len;
  }
  const point = (sg, d) => {
    // Right of travel: (-dz, dx) in the game's frame (x east, z south, yaw 0 = -z).
    const rx = -sg.dz;
    const rz = sg.dx;
    return { x: sg.a.x + sg.dx * d + rx * EXTRAS.laneOffset, z: sg.a.z + sg.dz * d + rz * EXTRAS.laneOffset };
  };
  if (pickups) {
    for (let s = EXTRAS.pickupEvery * 0.6; s < total - EXTRAS.clearEnd; s += EXTRAS.pickupEvery) {
      if (s < EXTRAS.clearStart) continue;
      const sg = segs.find((q) => s >= q.s0 && s < q.s0 + q.len);
      if (!sg) continue;
      const d = s - sg.s0;
      // Keep canisters out of junction boxes.
      if (d < 14 || sg.len - d < 14) continue;
      out.pickups.push(point(sg, d));
    }
  }
  if (ramps) {
    for (const sg of segs) {
      if (out.ramps.length >= EXTRAS.maxRamps) break;
      if (sg.len < EXTRAS.rampMinSegment) continue;
      const s = sg.s0 + EXTRAS.rampFromJunction;
      if (s < EXTRAS.clearStart || s > total - EXTRAS.clearEnd) continue;
      const p = point(sg, EXTRAS.rampFromJunction);
      out.ramps.push({ x: p.x, z: p.z, yaw: Math.atan2(-sg.dx, -sg.dz) });
    }
  }
  return out;
}
