// Road surfaces, lane markings, crosswalks, sidewalks and block grounds.
import * as THREE from 'three';
import { GeoBuilder, canvasTexture } from '../core/geo.js';
import { RNG } from '../core/rng.js';
import { SIDEWALK, CURB_H, XS, COAST_Z, ROAD_TYPES, SHORE_Z, WEST_SHORE_X } from './layout.js';
import { BOUNDS } from './cityPlan.js';
import { Weather } from './weather.js';
import { RIDGE_GAP } from './cityPlan.js';

const WHITE = [0.92, 0.92, 0.9];
const YELLOW = [0.95, 0.72, 0.18];
const MARK_Y = 0.018;

export function asphaltTexture() {
  return canvasTexture(256, (ctx, s) => {
    ctx.fillStyle = '#5a5a5c';
    ctx.fillRect(0, 0, s, s);
    const img = ctx.getImageData(0, 0, s, s);
    const rng = new RNG(99);
    for (let i = 0; i < img.data.length; i += 4) {
      const n = rng.float(-22, 22) + (rng.chance(0.02) ? 30 : 0);
      img.data[i] += n;
      img.data[i + 1] += n;
      img.data[i + 2] += n + 2;
    }
    ctx.putImageData(img, 0, 0);
    // Soft repair patches / tar streaks.
    for (let k = 0; k < 10; k++) {
      ctx.fillStyle = `rgba(40,40,44,${rng.float(0.04, 0.1)})`;
      ctx.beginPath();
      ctx.ellipse(rng.float(0, s), rng.float(0, s), rng.float(10, 50), rng.float(6, 26), rng.float(0, 3), 0, Math.PI * 2);
      ctx.fill();
    }
  });
}

function paverTexture() {
  return canvasTexture(128, (ctx, s) => {
    ctx.fillStyle = '#c9c4bb';
    ctx.fillRect(0, 0, s, s);
    const rng = new RNG(7);
    const t = s / 4;
    for (let y = 0; y < 4; y++) {
      for (let x = 0; x < 4; x++) {
        const v = 196 + rng.int(-7, 6);
        ctx.fillStyle = `rgb(${v},${v - 3},${v - 9})`;
        ctx.fillRect(x * t + 0.5, y * t + 0.5, t - 1, t - 1);
      }
    }
  });
}

function grassTexture() {
  return canvasTexture(128, (ctx, s) => {
    ctx.fillStyle = '#6f8f45';
    ctx.fillRect(0, 0, s, s);
    const rng = new RNG(3);
    for (let k = 0; k < 900; k++) {
      const g = rng.int(110, 160);
      ctx.fillStyle = `rgba(${g - 50},${g},${g - 80},0.5)`;
      ctx.fillRect(rng.float(0, s), rng.float(0, s), 1.5, rng.float(1, 3));
    }
  });
}

export function buildRoads(layout, quality, plan) {
  const group = new THREE.Group();
  const asphalt = new GeoBuilder({ color: true });
  const marks = new GeoBuilder({ uv: false });
  const pave = new GeoBuilder({ color: true });
  const lawn = new GeoBuilder({ color: true });
  const rng = new RNG(5);

  // ---- asphalt: edges and intersections ----
  const tint = () => {
    const v = rng.float(0.92, 1.06);
    return [v, v, v];
  };
  for (const e of layout.edges) {
    const a = layout.nodes[e.a];
    const b = layout.nodes[e.b];
    const c = tint();
    if (e.axis === 'x') asphalt.rectXZ(a.x + a.hx, a.z - e.halfWidth, b.x - b.hx, a.z + e.halfWidth, 0, c, 1 / 7);
    else asphalt.rectXZ(a.x - e.halfWidth, a.z + a.hz, a.x + e.halfWidth, b.z - b.hz, 0, c, 1 / 7);
  }
  for (const n of layout.nodes) asphalt.rectXZ(n.x - n.hx, n.z - n.hz, n.x + n.hx, n.z + n.hz, 0, [0.95, 0.95, 0.95], 1 / 7);

  // ---- lane markings ----
  // Helper: draw a line segment along an edge's axis at lateral offset `off`.
  const line = (e, off, from, to, width, color, dash = 0, gap = 0) => {
    const a = layout.nodes[e.a];
    const step = dash > 0 ? dash + gap : to - from;
    for (let s = from; s < to - 0.01; s += step) {
      const s1 = Math.min(s + (dash > 0 ? dash : to - from), to);
      if (e.axis === 'x') marks.rectXZ(s, a.z + off - width / 2, s1, a.z + off + width / 2, MARK_Y, color);
      else marks.rectXZ(a.x + off - width / 2, s, a.x + off + width / 2, s1, MARK_Y, color);
    }
  };
  for (const e of layout.edges) {
    const a = layout.nodes[e.a];
    const b = layout.nodes[e.b];
    const alongX = e.axis === 'x';
    const crossA = alongX ? a.hx : a.hz;
    const crossB = alongX ? b.hx : b.hz;
    const s0 = (alongX ? a.x : a.z) + crossA + (a.signal ? 5.5 : 0.5);
    const s1 = (alongX ? b.x : b.z) - crossB - (b.signal ? 5.5 : 0.5);
    const lanesHalf = e.median / 2 + e.lanes * e.laneW;
    // Centre double yellow.
    const yo = Math.max(e.median / 2 - 0.12, 0.14);
    line(e, -yo, s0, s1, 0.12, YELLOW);
    line(e, yo, s0, s1, 0.12, YELLOW);
    // Lane dividers (dashed white) and edge lines (solid white).
    for (let k = 1; k < e.lanes; k++) {
      const o = e.median / 2 + k * e.laneW;
      line(e, o, s0, s1, 0.12, WHITE, 3, 6);
      line(e, -o, s0, s1, 0.12, WHITE, 3, 6);
    }
    line(e, lanesHalf, s0 - 4, s1 + 4, 0.14, WHITE);
    line(e, -lanesHalf, s0 - 4, s1 + 4, 0.14, WHITE);

    // Crosswalks + stop lines at signalised ends.
    for (const [node, atStart] of [[a, true], [b, false]]) {
      if (!node.signal) continue;
      const box = alongX ? node.hx : node.hz;
      const base = (alongX ? node.x : node.z) + (atStart ? box : -box);
      const dir = atStart ? 1 : -1;
      // Zebra stripes across the full width.
      for (let w = -e.halfWidth + 0.6; w < e.halfWidth - 0.3; w += 1.1) {
        const p0 = base + dir * 0.8;
        const p1 = base + dir * 3.6;
        const lo = Math.min(p0, p1);
        const hi = Math.max(p0, p1);
        if (alongX) marks.rectXZ(lo, node.z + w, hi, node.z + w + 0.55, MARK_Y, WHITE);
        else marks.rectXZ(node.x + w, lo, node.x + w + 0.55, hi, MARK_Y, WHITE);
      }
      // Stop line across incoming lanes (right-hand traffic).
      // Incoming at the end node (b) travels +axis whose right side is +z for x-edges and -x for z-edges.
      const p = base + dir * 4.4;
      let lo = e.median / 2;
      let hi = lanesHalf;
      let sign;
      if (alongX) sign = atStart ? -1 : 1;
      else sign = atStart ? 1 : -1;
      if (sign < 0) {
        const t = lo;
        lo = -hi;
        hi = -t;
      }
      if (alongX) marks.rectXZ(p - 0.25, node.z + lo, p + 0.25, node.z + hi, MARK_Y, WHITE);
      else marks.rectXZ(node.x + lo, p - 0.25, node.x + hi, p + 0.25, MARK_Y, WHITE);
    }
  }

  // ---- parking bay lines ----
  if (plan) {
    for (const bay of plan.bays) {
      const hw = bay.w / 2;
      const hd = bay.d / 2;
      const y = CURB_H + MARK_Y;
      marks.rectXZ(bay.x - hw - 0.06, bay.z - hd, bay.x - hw + 0.06, bay.z + hd, y, WHITE);
      marks.rectXZ(bay.x + hw - 0.06, bay.z - hd, bay.x + hw + 0.06, bay.z + hd, y, WHITE);
      // Back line on the side away from the aisle.
      const back = bay.yaw === 0 ? bay.z - hd : bay.z + hd;
      marks.rectXZ(bay.x - hw, back - 0.06, bay.x + hw, back + 0.06, y, WHITE);
    }
  }

  // ---- sidewalks, curbs and block grounds ----
  const curbFaces = (x0, z0, x1, z1, c) => {
    const y = CURB_H;
    pave.quad([x0, 0, z1], [x1, 0, z1], [x1, y, z1], [x0, y, z1], [0, 0, 1], c);
    pave.quad([x1, 0, z0], [x0, 0, z0], [x0, y, z0], [x1, y, z0], [0, 0, -1], c);
    pave.quad([x1, 0, z1], [x1, 0, z0], [x1, y, z0], [x1, y, z1], [1, 0, 0], c);
    pave.quad([x0, 0, z0], [x0, 0, z1], [x0, y, z1], [x0, y, z0], [-1, 0, 0], c);
  };
  const SW = [1, 1, 1];
  const CURB = [1.05, 1.05, 1.02];
  for (const b of layout.blocks) {
    const ox0 = b.x0 - SIDEWALK;
    const ox1 = b.x1 + SIDEWALK;
    const oz0 = b.z0 - SIDEWALK;
    const oz1 = b.z1 + SIDEWALK;
    curbFaces(ox0, oz0, ox1, oz1, CURB);
    const isLawn = b.kind !== 'parking' && (b.kind === 'park' || b.district === 'hillcrest' || b.district === 'eastside');
    if (b.kind === 'parking') {
      pave.rectXZ(ox0, oz0, ox1, oz1, CURB_H, SW, 1 / 2);
      asphalt.rectXZ(b.x0, b.z0, b.x1, b.z1, CURB_H + 0.005, [0.9, 0.9, 0.92], 1 / 7);
      continue;
    }
    if (isLawn) {
      // Sidewalk ring as four strips; lawn inside.
      pave.rectXZ(ox0, oz0, ox1, b.z0, CURB_H, SW, 1 / 2);
      pave.rectXZ(ox0, b.z1, ox1, oz1, CURB_H, SW, 1 / 2);
      pave.rectXZ(ox0, b.z0, b.x0, b.z1, CURB_H, SW, 1 / 2);
      pave.rectXZ(b.x1, b.z0, ox1, b.z1, CURB_H, SW, 1 / 2);
      const g = b.kind === 'park' ? [0.95, 1.05, 0.9] : [1, 1, 1];
      lawn.rectXZ(b.x0, b.z0, b.x1, b.z1, CURB_H, g, 1 / 6);
    } else {
      let c = SW;
      if (b.district === 'industrial' || b.district === 'harbor') c = [0.72, 0.72, 0.74];
      else if (b.kind === 'plaza') c = [1.08, 1.02, 0.95];
      pave.rectXZ(ox0, oz0, ox1, oz1, CURB_H, c, 1 / 2);
    }
  }
  // Outer ring sidewalks and the coastal promenade.
  const hwA = ROAD_TYPES.avenue.halfWidth;
  const rx0 = XS[0] - hwA;
  const rx1 = XS[XS.length - 1] + hwA;
  const rz0 = BOUNDS.north + 26 + SIDEWALK; // = north road edge
  const rz1 = COAST_Z + hwA;
  // Gap in the north sidewalk where Ridge Drive leaves the city.
  const gx0 = RIDGE_GAP.x0;
  const gx1 = RIDGE_GAP.x1;
  const outer = [
    [rx0 - SIDEWALK, rz0 - SIDEWALK, gx0, rz0],
    [gx1, rz0 - SIDEWALK, rx1 + SIDEWALK, rz0],
    [rx0 - SIDEWALK, rz1, rx1 + SIDEWALK, rz1 + SIDEWALK],
    [rx0 - SIDEWALK, rz0, rx0, rz1],
    [rx1, rz0, rx1 + SIDEWALK, rz1],
  ];
  for (const r of outer) {
    curbFaces(r[0], r[1], r[2], r[3], CURB);
    pave.rectXZ(r[0], r[1], r[2], r[3], CURB_H, SW, 1 / 2);
  }
  // Harbour apron surface (road level) west of the beach.
  pave.rectXZ(WEST_SHORE_X, rz1 + SIDEWALK, XS[3] - 20, SHORE_Z, 0.02, [0.62, 0.62, 0.62], 1 / 3);
  pave.rectXZ(WEST_SHORE_X, BOUNDS.north, rx0 - SIDEWALK, rz1 + SIDEWALK, 0.02, [0.62, 0.62, 0.62], 1 / 3);

  const aMat = new THREE.MeshLambertMaterial({ map: asphaltTexture(), vertexColors: true });
  const mMat = new THREE.MeshLambertMaterial({ vertexColors: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const pMat = new THREE.MeshLambertMaterial({ map: paverTexture(), vertexColors: true });
  const lMat = new THREE.MeshLambertMaterial({ map: grassTexture(), vertexColors: true });
  const meshes = [
    new THREE.Mesh(asphalt.build(), aMat),
    new THREE.Mesh(marks.build(), mMat),
    new THREE.Mesh(pave.build(), pMat),
    new THREE.Mesh(lawn.build(), lMat),
  ];
  group.userData.meshes = { asphalt: meshes[0], marks: meshes[1], pave: meshes[2], lawn: meshes[3] };
  for (const m of meshes) {
    m.receiveShadow = quality.shadows;
    m.matrixAutoUpdate = false;
    group.add(m);
  }
  group.add(Weather.wetOverlay(meshes[0].geometry));
  return group;
}
