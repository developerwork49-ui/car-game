// Turns the road layout into concrete buildings, props and collision shapes.
// Pure data: renderer, physics and tests all consume the same plan.
import { RNG, clamp } from '../core/rng.js';
import { ridgeColliders } from './hillroad.js';
import { XS, ZS, SIDEWALK, COAST_Z, SHORE_Z, WEST_SHORE_X, ROAD_TYPES } from './layout.js';

// Facade styles understood by the building shader (src/world/buildings.js).
export const STYLE = { glass: 0, office: 1, brick: 2, warehouse: 3, house: 4, hotel: 5, solid: 6, container: 7 };

const PALETTES = {
  glass: [[0.36, 0.48, 0.58], [0.30, 0.42, 0.46], [0.52, 0.47, 0.40], [0.42, 0.45, 0.52], [0.25, 0.32, 0.40]],
  office: [[0.74, 0.71, 0.66], [0.62, 0.62, 0.62], [0.80, 0.76, 0.68], [0.55, 0.58, 0.62], [0.70, 0.66, 0.60]],
  brick: [[0.60, 0.33, 0.25], [0.68, 0.45, 0.34], [0.52, 0.30, 0.26], [0.75, 0.62, 0.48], [0.55, 0.40, 0.33]],
  warehouse: [[0.55, 0.57, 0.55], [0.62, 0.52, 0.40], [0.44, 0.52, 0.56], [0.70, 0.68, 0.60], [0.50, 0.30, 0.25]],
  house: [[0.93, 0.89, 0.80], [0.80, 0.86, 0.88], [0.95, 0.82, 0.70], [0.82, 0.88, 0.78], [0.90, 0.90, 0.92], [0.72, 0.62, 0.55]],
  hotel: [[0.98, 0.86, 0.76], [0.82, 0.93, 0.92], [0.97, 0.80, 0.78], [0.96, 0.94, 0.84], [0.80, 0.86, 0.96]],
  container: [[0.75, 0.22, 0.16], [0.16, 0.36, 0.62], [0.88, 0.62, 0.16], [0.22, 0.52, 0.34], [0.55, 0.55, 0.58], [0.85, 0.42, 0.20]],
  roofHouse: [[0.45, 0.25, 0.20], [0.30, 0.32, 0.36], [0.55, 0.35, 0.25], [0.35, 0.28, 0.25]],
};

const DOWNTOWN_CENTER = { x: 30, z: -110 };

function splitLots(rng, rect, minLot, maxLot, out, depth = 0) {
  const w = rect.x1 - rect.x0;
  const d = rect.z1 - rect.z0;
  if ((w <= maxLot && d <= maxLot) || depth > 8) {
    out.push(rect);
    return;
  }
  const splitX = w > d ? true : w < d ? false : rng.chance(0.5);
  const size = splitX ? w : d;
  if (size < minLot * 2) {
    out.push(rect);
    return;
  }
  const t = rng.float(0.35, 0.65);
  const cut = (splitX ? rect.x0 : rect.z0) + clamp(size * t, minLot, size - minLot);
  if (splitX) {
    splitLots(rng, { ...rect, x1: cut }, minLot, maxLot, out, depth + 1);
    splitLots(rng, { ...rect, x0: cut }, minLot, maxLot, out, depth + 1);
  } else {
    splitLots(rng, { ...rect, z1: cut }, minLot, maxLot, out, depth + 1);
    splitLots(rng, { ...rect, z0: cut }, minLot, maxLot, out, depth + 1);
  }
}

export function buildCityPlan(layout, seed) {
  const rng = new RNG(seed);
  planLot.towerDone = false; // one Meridian Tower per city
  const boxes = []; // rendered building volumes
  const roofs = []; // gable roofs {x,z,w,d,y,h,axis,color}
  const colliders = []; // AABBs {x0,z0,x1,z1}
  const circles = []; // round colliders {x,z,r}
  const props = { lamps: [], trees: [], palms: [], benches: [], fountains: [], ponds: [], cranes: [], hydrants: [], parkedCars: [], umbrellas: [], lifeguards: [] };
  const lights = []; // decorative point emitters (neon signs etc) {x,y,z,color}
  const bays = []; // parking bays {x,z,yaw,w,d,lot,occupied}

  const addBox = (b) => {
    boxes.push(b);
    if (b.y === 0 || b.collide) {
      colliders.push({ x0: b.x - b.w / 2, x1: b.x + b.w / 2, z0: b.z - b.d / 2, z1: b.z + b.d / 2 });
    }
  };

  for (const block of layout.blocks) {
    const brng = new RNG(seed ^ (block.i * 7919 + block.j * 104729));
    const rect = { x0: block.x0, x1: block.x1, z0: block.z0, z1: block.z1 };
    switch (block.kind) {
      case 'park':
        planPark(brng, rect, props, circles);
        continue;
      case 'plaza':
        planPlaza(brng, rect, props, circles, colliders);
        continue;
      case 'parking':
        planParking(brng, block, rect, props, colliders, bays);
        continue;
      default:
        break;
    }
    const d = block.district;
    const params = {
      downtown: [26, 50], midtown: [22, 40], hillcrest: [20, 30], eastside: [20, 30],
      industrial: [34, 60], harbor: [30, 55], strip: [26, 44],
    }[d] || [24, 40];
    const lots = [];
    splitLots(brng, rect, params[0], params[1], lots);
    for (const lot of lots) planLot(brng, d, lot, addBox, roofs, props, circles, lights);
  }

  planStreetFurniture(layout, rng, props, circles);
  // Sunset Beach: umbrella clusters and lifeguard towers on the sand.
  {
    const brng = new RNG(seed ^ 0xbeac);
    for (let x = XS[3] + 40; x < XS[11] + 40; x += brng.float(28, 46)) {
      if (Math.abs(x - 430) < 30) continue; // leave the Ferris wheel clear
      const n = brng.int(2, 5);
      const cz = COAST_Z + 30 + brng.float(0, 18);
      for (let k = 0; k < n; k++) {
        props.umbrellas.push({ x: x + brng.float(-6, 6), z: cz + brng.float(-4, 4), c: brng.int(0, 5), tilt: brng.float(-0.15, 0.15) });
      }
    }
    for (const x of [90, 330, 590]) {
      props.lifeguards.push({ x, z: COAST_Z + 52 });
      circles.push({ x, z: COAST_Z + 52, r: 1.6 });
    }
  }

  // Landmark: the Sunset Beach Ferris wheel (legs are solid).
  props.ferris = { x: 430, z: 352, r: 19, rot: 1.05 };
  {
    // Leg feet of the A-frames (rotated with the wheel) + the low gondola.
    const f = props.ferris;
    const c = Math.cos(f.rot);
    const s = Math.sin(f.rot);
    for (const [lx, lz] of [[-6.2, -2.4], [6.2, -2.4], [-6.2, 2.4], [6.2, 2.4]]) {
      circles.push({ x: f.x + lx * c + lz * s, z: f.z - lx * s + lz * c, r: 0.8 });
    }
    circles.push({ x: f.x, z: f.z, r: 1.8 });
  }
  planHarbor(rng, addBox, props, colliders);
  planBoundary(colliders);
  for (const c of ridgeColliders()) circles.push(c);

  return { boxes, roofs, colliders, circles, props, lights, bays };
}

// Rows of nose-in bays facing north/south aisles, ~55% occupied.
export const BAY = { w: 2.8, d: 5.6, aisle: 7.5 };
function planParking(rng, block, rect, props, colliders, bays) {
  const margin = 3;
  const cxm = (rect.x0 + rect.x1) / 2;
  const span = Math.min(rect.x1 - rect.x0 - margin * 2, 50);
  const x0 = cxm - span / 2;
  const x1 = cxm + span / 2;
  const depth = BAY.d * 4 + BAY.aisle;
  let z = Math.max(rect.z0 + margin, (rect.z0 + rect.z1) / 2 - depth / 2);
  const zEnd = z + depth + 0.01;
  let row = 0;
  // Trees around the lot edge.
  for (let x = rect.x0 + 3; x < rect.x1 - 2; x += 9) {
    for (const tz of [rect.z0 + 2, rect.z1 - 2]) {
      props.trees.push({ x, z: tz, s: rng.float(0.8, 1.1), kind: 0 });
      colliders.push({ x0: x - 0.4, x1: x + 0.4, z0: tz - 0.4, z1: tz + 0.4 });
    }
  }
  // Pattern: [bays facing north][aisle][bays facing south][bays facing north]...
  while (z + BAY.d <= Math.min(rect.z1 - margin, zEnd)) {
    const facing = row % 2 === 0 ? 0 : Math.PI; // yaw 0 faces -z (north)
    const n = Math.floor((x1 - x0) / BAY.w);
    const startX = x0 + ((x1 - x0) - n * BAY.w) / 2;
    for (let k = 0; k < n; k++) {
      const cx = startX + BAY.w * (k + 0.5);
      const cz = z + BAY.d / 2;
      const occupied = rng.chance(0.55);
      const bay = { x: cx, z: cz, yaw: facing, w: BAY.w, d: BAY.d, lot: block.id, occupied };
      bays.push(bay);
      if (occupied) {
        props.parkedCars.push({ x: cx, z: cz + (rng.float(-0.25, 0.25)), yaw: facing + (rng.chance(0.5) ? Math.PI : 0) + rng.float(-0.03, 0.03), type: rng.int(0, 6), seed: rng.next() });
        colliders.push({ x0: cx - 0.95, x1: cx + 0.95, z0: cz - 2.35, z1: cz + 2.35 });
      }
    }
    z += BAY.d;
    row++;
    // Double rows share a back line; aisles between pairs.
    if (row % 2 === 0) z += BAY.aisle;
  }
}

function planLot(rng, district, lot, addBox, roofs, props, circles, lights) {
  const lw = lot.x1 - lot.x0;
  const ld = lot.z1 - lot.z0;
  const cx = (lot.x0 + lot.x1) / 2;
  const cz = (lot.z0 + lot.z1) / 2;

  if (district === 'hillcrest' || district === 'eastside') {
    // Detached house with a pitched roof, set back in a yard.
    const w = clamp(lw - 8, 8, 15);
    const d = clamp(ld - 8, 8, 13);
    const h = rng.pick([5.5, 6, 6.5, 8.5, 9]);
    const color = rng.pick(PALETTES.house);
    addBox({ x: cx, z: cz, w, d, y: 0, h, style: STYLE.house, color, seed: rng.next(), floorH: 3.2, bay: 3.6 });
    roofs.push({ x: cx, z: cz, w: w + 0.8, d: d + 0.8, y: h, h: rng.float(2.2, 3.4), axis: w > d ? 'x' : 'z', color: rng.pick(PALETTES.roofHouse) });
    if (lw > 18 && rng.chance(0.8)) {
      const tx = lot.x0 + 2.5;
      const tz = rng.chance(0.5) ? lot.z0 + 2.5 : lot.z1 - 2.5;
      props.trees.push({ x: tx, z: tz, s: rng.float(0.8, 1.3), kind: 0 });
      circles.push({ x: tx, z: tz, r: 0.5 });
    }
    return;
  }

  if (district === 'industrial' || district === 'harbor') {
    const w = Math.max(10, lw - rng.float(2, 6));
    const d = Math.max(10, ld - rng.float(2, 6));
    const h = rng.float(8, 15);
    addBox({ x: cx, z: cz, w, d, y: 0, h, style: STYLE.warehouse, color: rng.pick(PALETTES.warehouse), seed: rng.next(), floorH: 4.5, bay: 6 });
    if (rng.chance(0.3)) {
      // Chimney stack.
      const sx = cx + rng.float(-w / 4, w / 4);
      const sz = cz + rng.float(-d / 4, d / 4);
      addBox({ x: sx, z: sz, w: 2.2, d: 2.2, y: h, h: rng.float(10, 22), style: STYLE.brick, color: [0.5, 0.3, 0.26], seed: rng.next(), floorH: 100, bay: 100 });
    }
    return;
  }

  const margin = district === 'downtown' ? 1.2 : district === 'strip' ? 2.5 : 1.0;
  const w = lw - margin * 2;
  const d = ld - margin * 2;
  if (w < 6 || d < 6) return;

  if (district === 'downtown' && !planLot.towerDone && Math.abs(cx - 75) < 22 && Math.abs(cz + 190) < 25 && lw > 20 && ld > 20) {
    // Meridian Tower: the city's signature skyscraper.
    planLot.towerDone = true;
    const w = lw - 2.4;
    const d = ld - 2.4;
    const glass = { style: STYLE.glass, color: [0.3, 0.42, 0.5], floorH: 3.6, bay: 2.4 };
    addBox({ x: cx, z: cz, w, d, y: 0, h: 14, style: STYLE.office, color: [0.78, 0.74, 0.68], seed: rng.next(), floorH: 4.6, bay: 4 });
    let y = 14;
    const tiers = [[0.86, 70], [0.74, 60], [0.6, 46], [0.46, 26]];
    for (const [k, th] of tiers) {
      addBox({ ...glass, x: cx, z: cz, w: w * k, d: d * k, y, h: th, seed: rng.next(), collide: false });
      y += th;
      // Setback ledge in a lighter trim colour.
      addBox({ x: cx, z: cz, w: w * k + 0.6, d: d * k + 0.6, y: y - 0.8, h: 0.8, style: STYLE.solid, color: [0.85, 0.83, 0.78], seed: 0, floorH: 100, bay: 100, collide: false });
    }
    addBox({ x: cx, z: cz, w: w * 0.3, d: d * 0.3, y, h: 10, style: STYLE.solid, color: [0.82, 0.8, 0.76], seed: 0, floorH: 100, bay: 100, collide: false });
    addBox({ x: cx, z: cz, w: 0.9, d: 0.9, y: y + 10, h: 34, style: STYLE.solid, color: [0.75, 0.75, 0.78], seed: 0, floorH: 100, bay: 100, collide: false });
    lights.push({ x: cx, y: y + 44, z: cz, color: 0xff2020, blink: true });
    return;
  }

  if (district === 'downtown') {
    const dist = Math.hypot(cx - DOWNTOWN_CENTER.x, cz - DOWNTOWN_CENTER.z);
    const centrality = clamp(1 - dist / 260, 0, 1);
    const h = rng.float(35, 70) + centrality * rng.float(40, 120);
    const glass = rng.chance(0.65);
    const style = glass ? STYLE.glass : STYLE.office;
    const color = rng.pick(glass ? PALETTES.glass : PALETTES.office);
    const base = { style, color, seed: rng.next(), floorH: glass ? 3.6 : 3.8, bay: glass ? 2.6 : 3.4 };
    // Podium + tower with optional setbacks for a richer skyline.
    if (h > 70 && rng.chance(0.7)) {
      const podH = rng.float(10, 16);
      addBox({ ...base, x: cx, z: cz, w, d, y: 0, h: podH, style: STYLE.office, color: rng.pick(PALETTES.office), floorH: 4.5, bay: 4 });
      let tw = w * rng.float(0.6, 0.85);
      let td = d * rng.float(0.6, 0.85);
      let y = podH;
      let remaining = h - podH;
      const tiers = rng.int(1, 3);
      for (let t = 0; t < tiers; t++) {
        const th = t === tiers - 1 ? remaining : remaining * rng.float(0.45, 0.7);
        addBox({ ...base, x: cx, z: cz, w: tw, d: td, y, h: th, collide: false });
        y += th;
        remaining -= th;
        tw *= rng.float(0.7, 0.88);
        td *= rng.float(0.7, 0.88);
      }
      // Rooftop crown: antenna or mechanical block with aviation light.
      if (rng.chance(0.6)) {
        addBox({ x: cx, z: cz, w: 0.6, d: 0.6, y, h: rng.float(8, 20), style: STYLE.solid, color: [0.3, 0.3, 0.32], seed: 0, floorH: 100, bay: 100 });
      } else {
        addBox({ x: cx, z: cz, w: tw * 0.6, d: td * 0.6, y, h: 4, style: STYLE.solid, color: [0.45, 0.45, 0.47], seed: 0, floorH: 100, bay: 100 });
      }
      lights.push({ x: cx, y: y + 2, z: cz, color: 0xff2020, blink: true });
    } else {
      addBox({ ...base, x: cx, z: cz, w, d, y: 0, h });
      addBox({ x: cx, z: cz, w: w * 0.5, d: d * 0.5, y: h, h: 3, style: STYLE.solid, color: [0.42, 0.42, 0.44], seed: 0, floorH: 100, bay: 100 });
    }
    return;
  }

  if (district === 'strip') {
    const h = rng.float(12, 42);
    addBox({ x: cx, z: cz, w, d, y: 0, h, style: STYLE.hotel, color: rng.pick(PALETTES.hotel), seed: rng.next(), floorH: 3.2, bay: 3.8 });
    if (rng.chance(0.5)) lights.push({ x: cx, y: h + 1.5, z: cz, color: rng.pick([0xff4fa0, 0x4fd8ff, 0xffd04f]), sign: true });
    return;
  }

  // Midtown: mixed brick and office mid-rises.
  const brick = rng.chance(0.5);
  const h = brick ? rng.float(10, 28) : rng.float(18, 48);
  addBox({
    x: cx, z: cz, w, d, y: 0, h,
    style: brick ? STYLE.brick : STYLE.office,
    color: rng.pick(brick ? PALETTES.brick : PALETTES.office),
    seed: rng.next(), floorH: brick ? 3.3 : 3.7, bay: brick ? 3.0 : 3.4,
  });
  if (rng.chance(0.35)) {
    addBox({ x: cx + rng.float(-w / 5, w / 5), z: cz + rng.float(-d / 5, d / 5), w: 4, d: 4, y: h, h: 4, style: STYLE.solid, color: [0.4, 0.38, 0.36], seed: 0, floorH: 100, bay: 100 });
  }
}

function planPark(rng, rect, props, circles) {
  const cx = (rect.x0 + rect.x1) / 2;
  const cz = (rect.z0 + rect.z1) / 2;
  const pond = { x: cx + 20, z: cz + 10, rx: 48, rz: 30 };
  props.ponds.push(pond);
  for (let k = 0; k < 140; k++) {
    const x = rng.float(rect.x0 + 4, rect.x1 - 4);
    const z = rng.float(rect.z0 + 4, rect.z1 - 4);
    const px = (x - pond.x) / (pond.rx + 6);
    const pz = (z - pond.z) / (pond.rz + 6);
    if (px * px + pz * pz < 1) continue;
    // Keep a loose cross of open lawns so the park is drivable and readable.
    if (Math.abs(x - cx) < 7 || Math.abs(z - cz) < 7) continue;
    props.trees.push({ x, z, s: rng.float(0.9, 1.6), kind: rng.chance(0.3) ? 1 : 0 });
    circles.push({ x, z, r: 0.6 });
  }
  for (let k = 0; k < 10; k++) {
    props.benches.push({ x: cx + rng.float(-60, 60), z: cz + (rng.chance(0.5) ? 9 : -9), rot: 0 });
  }
}

function planPlaza(rng, rect, props, circles, colliders) {
  const cx = (rect.x0 + rect.x1) / 2;
  const cz = (rect.z0 + rect.z1) / 2;
  props.fountains.push({ x: cx, z: cz, r: 9 });
  circles.push({ x: cx, z: cz, r: 9.5 });
  const corners = [[-1, -1], [1, -1], [-1, 1], [1, 1]];
  for (const [sx, sz] of corners) {
    for (let k = 0; k < 3; k++) {
      const x = cx + sx * (22 + k * 9);
      const z = cz + sz * 22;
      props.trees.push({ x, z, s: 1.1, kind: 0 });
      circles.push({ x, z, r: 0.5 });
    }
    props.benches.push({ x: cx + sx * 14, z: cz + sz * 14, rot: sx * sz > 0 ? Math.PI / 4 : -Math.PI / 4 });
  }
  void colliders;
  void rng;
}

function planStreetFurniture(layout, rng, props, circles) {
  for (const e of layout.edges) {
    const a = layout.nodes[e.a];
    const b = layout.nodes[e.b];
    const alongX = e.axis === 'x';
    const start = (alongX ? a.x + a.hx : a.z + a.hz) + 6;
    const end = (alongX ? b.x - b.hx : b.z - b.hz) - 6;
    const centre = alongX ? a.z : a.x;
    const off = e.halfWidth + 0.9; // lamp sits just inside the curb
    const coast = alongX && a.z === COAST_Z;
    const midX = (a.x + b.x) / 2;
    const midZ = (a.z + b.z) / 2;
    const residential = ['hillcrest', 'eastside'].includes(layoutDistrict(midX, midZ));
    const spacing = coast ? 22 : 34;
    let side = 0;
    for (let s = start; s <= end; s += spacing) {
      side ^= 1;
      for (const sgn of [-1, 1]) {
        // Stagger lamps between the two sides for a natural rhythm.
        const t = s + (sgn > 0 ? spacing / 2 : 0);
        if (t > end) continue;
        const x = alongX ? t : centre + sgn * off;
        const z = alongX ? centre + sgn * off : t;
        if (coast && sgn > 0) {
          props.palms.push({ x, z, s: rng.float(0.9, 1.25) });
          circles.push({ x, z, r: 0.35 });
          continue;
        }
        props.lamps.push({ x, z, dir: alongX ? { x: 0, z: -sgn } : { x: -sgn, z: 0 } });
        circles.push({ x, z, r: 0.22 });
      }
    }
    // Street trees between lamps in residential areas and on the strip.
    if (residential || layoutDistrict(midX, midZ) === 'strip') {
      for (let s = start + 9; s <= end - 4; s += 17) {
        for (const sgn of [-1, 1]) {
          const x = alongX ? s : centre + sgn * (e.halfWidth + 2.2);
          const z = alongX ? centre + sgn * (e.halfWidth + 2.2) : s;
          if (coast && sgn > 0) continue;
          if (layoutDistrict(midX, midZ) === 'strip') props.palms.push({ x, z, s: rng.float(0.8, 1.1) });
          else props.trees.push({ x, z, s: rng.float(0.7, 1.05), kind: 0 });
          circles.push({ x, z, r: 0.4 });
        }
      }
    }
    // Hydrants: occasional, purely decorative.
    if (rng.chance(0.4)) {
      const t = (start + end) / 2 + 3;
      const sgn = rng.chance(0.5) ? 1 : -1;
      props.hydrants.push({ x: alongX ? t : centre + sgn * (e.halfWidth + 0.5), z: alongX ? centre + sgn * (e.halfWidth + 0.5) : t });
    }
  }
  // Palms on the beach side of Coast Boulevard already placed; add beach palms.
  for (let x = XS[3] + 20; x < XS[11] + 60; x += rng.float(24, 40)) {
    const z = COAST_Z + ROAD_TYPES.avenue.halfWidth + SIDEWALK + rng.float(10, 40);
    props.palms.push({ x, z, s: rng.float(1.0, 1.4) });
    circles.push({ x, z, r: 0.35 });
  }
}

import { districtAt as layoutDistrict } from './layout.js';

function planHarbor(rng, addBox, props, colliders) {
  // Container yard south of Coast Boulevard in the harbour.
  const yardZ0 = COAST_Z + ROAD_TYPES.avenue.halfWidth + SIDEWALK + 8;
  const yardZ1 = SHORE_Z - 18;
  for (let x = XS[0] + 10; x < XS[3] - 30; x += 16) {
    for (let z = yardZ0; z < yardZ1; z += 6.5) {
      if (rng.chance(0.25)) continue;
      const stack = rng.int(1, 3);
      for (let k = 0; k < stack; k++) {
        addBox({ x: x + 6, z: z + 1.3, w: 12.2, d: 2.45, y: k * 2.6, h: 2.6, style: STYLE.container, color: rng.pick(PALETTES.container), seed: rng.next(), floorH: 100, bay: 0.3, collide: k === 0 });
      }
    }
  }
  // Gantry cranes on the quay.
  for (let x = XS[0] + 40; x < XS[3] - 20; x += 110) {
    props.cranes.push({ x, z: SHORE_Z - 8, rot: 0 });
  }
  // Western quay cranes.
  for (let z = ZS[5] + 30; z < COAST_Z - 20; z += 120) {
    props.cranes.push({ x: WEST_SHORE_X + 8, z, rot: Math.PI / 2 });
  }
  void colliders;
}

export const RIDGE_GAP = { x0: 150 - 4.6, x1: 150 + 4.6 };

function planBoundary(colliders) {
  const t = 20;
  const north = ZS[0] - ROAD_TYPES.avenue.halfWidth - SIDEWALK - 26;
  const east = XS[11] + ROAD_TYPES.avenue.halfWidth + SIDEWALK + 26;
  // North and east guard rails (beyond them the hills rise).
  colliders.push({ x0: WEST_SHORE_X - 50, x1: RIDGE_GAP.x0 - 1.2, z0: north - t, z1: north, wall: true });
  colliders.push({ x0: RIDGE_GAP.x1 + 1.2, x1: east + 50, z0: north - t, z1: north, wall: true });
  colliders.push({ x0: east, x1: east + t, z0: north - 50, z1: SHORE_Z + 120, wall: true });
}

export const BOUNDS = {
  north: ZS[0] - ROAD_TYPES.avenue.halfWidth - SIDEWALK - 26,
  east: XS[11] + ROAD_TYPES.avenue.halfWidth + SIDEWALK + 26,
  west: WEST_SHORE_X,
  south: SHORE_Z,
};
