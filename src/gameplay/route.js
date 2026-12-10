// GPS routing: A* over the road graph, from a world position to a target.
import { nearestEdge } from '../world/layout.js';

export function findRoute(layout, sx, sz, tx, tz) {
  const { nodes, edges } = layout;
  const se = nearestEdge(layout, sx, sz).edge;
  const te = nearestEdge(layout, tx, tz).edge;
  if (!se || !te) return [{ x: sx, z: sz }, { x: tx, z: tz }];
  const starts = [se.a, se.b];
  const goals = new Set([te.a, te.b]);
  const g = new Map();
  const came = new Map();
  const open = [];
  const h = (id) => Math.abs(nodes[id].x - tx) + Math.abs(nodes[id].z - tz);
  for (const s of starts) {
    const d = Math.hypot(nodes[s].x - sx, nodes[s].z - sz);
    g.set(s, d);
    open.push({ id: s, f: d + h(s) });
  }
  let goal = -1;
  const closed = new Set();
  while (open.length) {
    let bi = 0;
    for (let i = 1; i < open.length; i++) if (open[i].f < open[bi].f) bi = i;
    const cur = open.splice(bi, 1)[0];
    if (closed.has(cur.id)) continue;
    closed.add(cur.id);
    if (goals.has(cur.id)) {
      goal = cur.id;
      break;
    }
    for (const eid of nodes[cur.id].edges) {
      const e = edges[eid];
      const nb = e.a === cur.id ? e.b : e.a;
      if (closed.has(nb)) continue;
      // Avenues are slightly preferred (faster roads).
      const cost = g.get(cur.id) + e.len * (e.type === 'avenue' ? 0.85 : 1);
      if (cost < (g.get(nb) ?? Infinity)) {
        g.set(nb, cost);
        came.set(nb, cur.id);
        open.push({ id: nb, f: cost + h(nb) });
      }
    }
  }
  const pts = [{ x: tx, z: tz }];
  let c = goal;
  while (c !== undefined && c >= 0) {
    pts.push({ x: nodes[c].x, z: nodes[c].z });
    c = came.get(c);
  }
  pts.push({ x: sx, z: sz });
  pts.reverse();
  return pts;
}

export function routeLength(pts) {
  let d = 0;
  for (let i = 1; i < pts.length; i++) d += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
  return d;
}
