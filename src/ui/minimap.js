// Map rendering: the city is pre-drawn once into an offscreen canvas, then
// the rotating minimap and the full-screen map sample from it.
import { SIDEWALK, SHORE_Z, WEST_SHORE_X, COAST_Z, XS, ROAD_TYPES } from '../world/layout.js';
import { BOUNDS } from '../world/cityPlan.js';
import { POSTCARDS, SPEED_TRAPS, HILL_CLIMB } from '../gameplay/discovery.js';
import { JOB_TYPES } from '../gameplay/jobs.js';
import { ridgeRoad, RIDGE } from '../world/hillroad.js';

const PPM = 0.6; // pixels per metre in the base map

const DISTRICT_FILL = {
  downtown: '#3a3550', midtown: '#3b3a44', hillcrest: '#34463a', eastside: '#36463c', park: '#3f6a3e',
  industrial: '#44403a', harbor: '#3c4048', strip: '#4a3c48', plaza: '#5a5060', parking: '#3a3c42',
};

export class MapRenderer {
  constructor(layout, plan) {
    this.layout = layout;
    this.x0 = WEST_SHORE_X - 120;
    this.z0 = Math.min(BOUNDS.north - 120, ridgeRoad.bounds.z0 - 30);
    this.x1 = BOUNDS.east + 160;
    this.z1 = SHORE_Z + 160;
    const w = Math.ceil((this.x1 - this.x0) * PPM);
    const h = Math.ceil((this.z1 - this.z0) * PPM);
    this.canvas = document.createElement('canvas');
    this.canvas.width = w;
    this.canvas.height = h;
    const ctx = this.canvas.getContext('2d');
    const X = (x) => (x - this.x0) * PPM;
    const Z = (z) => (z - this.z0) * PPM;
    // Water + land.
    ctx.fillStyle = '#16405a';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#3f5a36';
    ctx.fillRect(X(WEST_SHORE_X), 0, w, Z(SHORE_Z));
    ctx.fillStyle = '#d9c48e';
    ctx.fillRect(X(XS[3] - 20), Z(COAST_Z + ROAD_TYPES.avenue.halfWidth + SIDEWALK), w, Z(SHORE_Z) - Z(COAST_Z + 12));
    ctx.fillStyle = '#5a5c60';
    ctx.fillRect(X(WEST_SHORE_X), Z(COAST_Z), X(XS[3] - 20) - X(WEST_SHORE_X), Z(SHORE_Z) - Z(COAST_Z));
    // Hills tint beyond the boundary.
    ctx.fillStyle = '#4d5a32';
    ctx.fillRect(0, 0, w, Z(BOUNDS.north));
    ctx.fillRect(X(BOUNDS.east), 0, w, Z(SHORE_Z));
    // Blocks.
    for (const b of layout.blocks) {
      ctx.fillStyle = '#8a8a8e';
      ctx.fillRect(X(b.x0 - SIDEWALK), Z(b.z0 - SIDEWALK), (b.x1 - b.x0 + SIDEWALK * 2) * PPM, (b.z1 - b.z0 + SIDEWALK * 2) * PPM);
      ctx.fillStyle = DISTRICT_FILL[b.kind] || DISTRICT_FILL[b.district] || '#3b3a44';
      ctx.fillRect(X(b.x0), Z(b.z0), (b.x1 - b.x0) * PPM, (b.z1 - b.z0) * PPM);
    }
    // Buildings (footprints of ground-level boxes).
    ctx.fillStyle = 'rgba(255,255,255,0.13)';
    for (const bx of plan.boxes) {
      if (bx.y !== 0) continue;
      ctx.fillRect(X(bx.x - bx.w / 2), Z(bx.z - bx.d / 2), bx.w * PPM, bx.d * PPM);
    }
    for (const p of plan.props.ponds) {
      ctx.fillStyle = '#2a6a80';
      ctx.beginPath();
      ctx.ellipse(X(p.x), Z(p.z), p.rx * PPM, p.rz * PPM, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    // Roads.
    for (const e of layout.edges) {
      const a = layout.nodes[e.a];
      const bb = layout.nodes[e.b];
      ctx.fillStyle = e.type === 'avenue' ? '#e6dccb' : '#c8c4bc';
      if (e.axis === 'x') ctx.fillRect(X(a.x), Z(a.z - e.halfWidth), (bb.x - a.x) * PPM, e.halfWidth * 2 * PPM);
      else ctx.fillRect(X(a.x - e.halfWidth), Z(a.z), e.halfWidth * 2 * PPM, (bb.z - a.z) * PPM);
    }
    for (const n of layout.nodes) {
      ctx.fillStyle = '#d8d2c6';
      ctx.fillRect(X(n.x - n.hx), Z(n.z - n.hz), n.hx * 2 * PPM, n.hz * 2 * PPM);
    }
    // Ridge Drive.
    ctx.strokeStyle = '#d8cfbd';
    ctx.lineWidth = RIDGE.halfWidth * 2 * PPM;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    for (let i = 0; i < ridgeRoad.count; i++) {
      if (i) ctx.lineTo(X(ridgeRoad.x[i]), Z(ridgeRoad.z[i]));
      else ctx.moveTo(X(ridgeRoad.x[i]), Z(ridgeRoad.z[i]));
    }
    ctx.stroke();
    ctx.fillStyle = '#d8cfbd';
    ctx.beginPath();
    ctx.arc(X(ridgeRoad.overlook.x), Z(ridgeRoad.overlook.z), RIDGE.overlookR * PPM, 0, Math.PI * 2);
    ctx.fill();
    this.X = X;
    this.Z = Z;
  }

  // ---- minimap (rotates with the player) ----
  drawMini(ctx, size, px, pz, yaw, state) {
    const zoom = state.zoom || 1.6; // screen px per base px
    ctx.save();
    ctx.clearRect(0, 0, size, size);
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2);
    ctx.clip();
    ctx.fillStyle = '#16405a';
    ctx.fillRect(0, 0, size, size);
    ctx.translate(size / 2, size / 2 + size * 0.12);
    ctx.rotate(yaw);
    ctx.scale(zoom, zoom);
    const cx = this.X(px);
    const cz = this.Z(pz);
    ctx.translate(-cx, -cz);
    // Only blit the part of the city image that can be on screen: the
    // minimap canvas is small enough that browsers rasterise it on the CPU,
    // where transforming the whole map image every update is expensive.
    const r = Math.ceil((size * 0.75) / zoom) + 2;
    const sx = Math.max(0, Math.floor(cx - r));
    const sy = Math.max(0, Math.floor(cz - r));
    const sw = Math.min(this.canvas.width - sx, r * 2);
    const sh = Math.min(this.canvas.height - sy, r * 2);
    if (sw > 0 && sh > 0) ctx.drawImage(this.canvas, sx, sy, sw, sh, sx, sy, sw, sh);
    this.drawOverlays(ctx, state, 1 / zoom);
    ctx.restore();
    // Player arrow (always pointing up).
    ctx.save();
    ctx.translate(size / 2, size / 2 + size * 0.12);
    drawArrow(ctx, 7, '#ffb454');
    ctx.restore();
    // North indicator.
    ctx.save();
    ctx.translate(size / 2, size / 2);
    ctx.rotate(yaw);
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 11px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('N', 0, -size / 2 + 13);
    ctx.restore();
  }

  drawOverlays(ctx, state, k) {
    const X = this.X;
    const Z = this.Z;
    if (state.route && state.route.length > 1) {
      ctx.strokeStyle = state.routeColor || '#ffb454';
      ctx.lineWidth = 5 * k * 1.2 + 2;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.globalAlpha = 0.9;
      ctx.beginPath();
      state.route.forEach((p, i) => (i ? ctx.lineTo(X(p.x), Z(p.z)) : ctx.moveTo(X(p.x), Z(p.z))));
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
    for (const o of state.offers || []) {
      dot(ctx, X(o.start.x), Z(o.start.z), 7 * k + 3, JOB_TYPES[o.kind].color, JOB_TYPES[o.kind].icon, k);
    }
    if (state.target) dot(ctx, X(state.target.x), Z(state.target.z), 8 * k + 4, '#ffffff', '', k, true);
    if (state.showPostcards) {
      for (const p of POSTCARDS) {
        const found = state.found && state.found.has(p.id);
        dot(ctx, X(p.x), Z(p.z), 5 * k + 2, found ? '#ff9ad0' : 'rgba(255,255,255,0.35)', found ? '' : '?', k);
      }
      // Speed traps (camera squares) and the Hill Climb start flag.
      for (const t of SPEED_TRAPS) {
        const s = 6 * k + 2;
        ctx.fillStyle = '#ffb454';
        ctx.strokeStyle = 'rgba(0,0,0,0.7)';
        ctx.lineWidth = 2 * k + 0.5;
        ctx.fillRect(X(t.x) - s, Z(t.z) - s, s * 2, s * 2);
        ctx.strokeRect(X(t.x) - s, Z(t.z) - s, s * 2, s * 2);
      }
      dot(ctx, X(150), Z(HILL_CLIMB.startZ), 7 * k + 3, '#f4f4f4', '⚑', k);
    }
  }

  // ---- full map: fit + pan/zoom ----
  drawFull(ctx, w, h, view, px, pz, yaw, state) {
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#16405a';
    ctx.fillRect(0, 0, w, h);
    ctx.save();
    ctx.translate(w / 2, h / 2);
    ctx.scale(view.zoom, view.zoom);
    ctx.translate(-view.cx, -view.cz);
    ctx.drawImage(this.canvas, 0, 0);
    this.drawOverlays(ctx, { ...state, showPostcards: true }, 1 / view.zoom);
    // Player.
    ctx.translate(this.X(px), this.Z(pz));
    ctx.rotate(-yaw);
    ctx.scale(1 / view.zoom, 1 / view.zoom);
    drawArrow(ctx, 9, '#ffb454');
    ctx.restore();
  }

  screenToWorld(sx, sy, w, h, view) {
    const bx = (sx - w / 2) / view.zoom + view.cx;
    const bz = (sy - h / 2) / view.zoom + view.cz;
    return { x: bx / PPM + this.x0, z: bz / PPM + this.z0 };
  }

  fitView(w, h) {
    const zoom = Math.min(w / this.canvas.width, h / this.canvas.height) * 1.0;
    return { zoom, cx: this.canvas.width / 2, cz: this.canvas.height / 2, min: zoom, max: zoom * 6 };
  }
}

function drawArrow(ctx, s, color) {
  ctx.fillStyle = color;
  ctx.strokeStyle = '#1a1208';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(0, -s * 1.3);
  ctx.lineTo(s, s);
  ctx.lineTo(0, s * 0.45);
  ctx.lineTo(-s, s);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
}

function dot(ctx, x, y, r, color, label, k, ring = false) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.lineWidth = 2 * k + 0.5;
  ctx.strokeStyle = ring ? '#ffb454' : 'rgba(0,0,0,0.6)';
  ctx.stroke();
  if (label) {
    ctx.fillStyle = '#111';
    ctx.font = `bold ${Math.max(6, r * 1.2)}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, x, y + 0.5);
  }
}
