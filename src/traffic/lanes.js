// Lane graph for AI traffic (right-hand driving) and signal timing.
// Pure data: unit-tested in Node.

export const SIGNAL = { green: 14, yellow: 3, allRed: 1.5 };
export const CYCLE = 2 * (SIGNAL.green + SIGNAL.yellow + SIGNAL.allRed);

/** Signal state for an approach on `axis` ('x' | 'z') at node at time t. */
export function signalState(node, axis, t) {
  if (!node.signal) return 'green';
  const local = (t + node.offset) % CYCLE;
  const half = SIGNAL.green + SIGNAL.yellow + SIGNAL.allRed;
  // Phase A: x-axis traffic moves first, then z-axis.
  const phaseT = axis === 'x' ? local : (local + half) % CYCLE;
  if (phaseT < SIGNAL.green) return 'green';
  if (phaseT < SIGNAL.green + SIGNAL.yellow) return 'yellow';
  return 'red';
}

function bezier(p0, p1, p2, p3, samples) {
  const pts = [];
  for (let i = 0; i <= samples; i++) {
    const t = i / samples;
    const u = 1 - t;
    const a = u * u * u;
    const b = 3 * u * u * t;
    const c = 3 * u * t * t;
    const d = t * t * t;
    pts.push({ x: a * p0.x + b * p1.x + c * p2.x + d * p3.x, z: a * p0.z + b * p1.z + c * p2.z + d * p3.z });
  }
  return pts;
}

// Polyline path with cumulative lengths for O(log n) sampling.
export class Path {
  constructor(points) {
    this.pts = points;
    this.cum = [0];
    for (let i = 1; i < points.length; i++) {
      this.cum.push(this.cum[i - 1] + Math.hypot(points[i].x - points[i - 1].x, points[i].z - points[i - 1].z));
    }
    this.len = this.cum[this.cum.length - 1];
  }

  // Writes {x, z, dx, dz} at distance s into out.
  sample(s, out) {
    const pts = this.pts;
    if (s <= 0) s = 0;
    if (s >= this.len) s = this.len;
    let i = 1;
    while (i < this.cum.length - 1 && this.cum[i] < s) i++;
    const seg = this.cum[i] - this.cum[i - 1] || 1;
    const t = (s - this.cum[i - 1]) / seg;
    const a = pts[i - 1];
    const b = pts[i];
    out.x = a.x + (b.x - a.x) * t;
    out.z = a.z + (b.z - a.z) * t;
    out.dx = (b.x - a.x) / seg;
    out.dz = (b.z - a.z) / seg;
    return out;
  }
}

export function buildLaneGraph(layout) {
  const { nodes, edges } = layout;
  for (const n of nodes) {
    // Deterministic offsets produce loose green waves along avenues.
    n.offset = ((n.i * 4.3 + n.j * 7.1) % CYCLE + CYCLE) % CYCLE;
  }
  const lanes = [];
  const byEndNode = new Map();
  for (const e of edges) {
    const a = nodes[e.a];
    const b = nodes[e.b];
    for (const dir of [1, -1]) {
      const from = dir > 0 ? a : b;
      const to = dir > 0 ? b : a;
      const dx = (to.x - from.x) / e.len;
      const dz = (to.z - from.z) / e.len;
      const rx = -dz;
      const rz = dx;
      const boxFrom = e.axis === 'x' ? from.hx : from.hz;
      const boxTo = e.axis === 'x' ? to.hx : to.hz;
      for (let k = 0; k < e.lanes; k++) {
        const off = e.median / 2 + e.laneW * (k + 0.5);
        const p0 = { x: from.x + dx * boxFrom + rx * off, z: from.z + dz * boxFrom + rz * off };
        const p1 = { x: to.x - dx * boxTo + rx * off, z: to.z - dz * boxTo + rz * off };
        const lane = {
          id: lanes.length,
          kind: 'lane',
          edge: e.id,
          axis: e.axis,
          k,
          lanes: e.lanes,
          from: from.id,
          to: to.id,
          dx,
          dz,
          speed: e.speed,
          path: new Path([p0, p1]),
          next: [],
          stopOffset: to.signal ? 5.2 : 0,
        };
        lanes.push(lane);
        if (!byEndNode.has(to.id)) byEndNode.set(to.id, []);
        byEndNode.get(to.id).push(lane);
      }
    }
  }
  // Index outgoing lanes per node.
  const byStartNode = new Map();
  for (const l of lanes) {
    if (!byStartNode.has(l.from)) byStartNode.set(l.from, []);
    byStartNode.get(l.from).push(l);
  }
  const connectors = [];
  for (const [nodeId, incoming] of byEndNode) {
    const outgoing = byStartNode.get(nodeId) || [];
    for (const inL of incoming) {
      const options = [];
      for (const outL of outgoing) {
        if (outL.edge === inL.edge) continue; // no U-turns
        const dot = inL.dx * outL.dx + inL.dz * outL.dz;
        const cross = inL.dx * outL.dz - inL.dz * outL.dx;
        let turn;
        if (dot > 0.7) turn = 'straight';
        else if (cross > 0) turn = 'right';
        else turn = 'left';
        options.push({ outL, turn });
      }
      // Lane discipline: straight keeps lane, right from outer, left from inner.
      const strict = options.filter(({ outL, turn }) => {
        if (turn === 'straight') return outL.k === Math.min(inL.k, outL.lanes - 1);
        if (turn === 'right') return inL.k === inL.lanes - 1 && outL.k === outL.lanes - 1;
        return inL.k === 0 && outL.k === 0;
      });
      // Corners / T-junctions: never leave a lane without an exit.
      const chosen = strict.length ? strict : options.filter(({ outL }) => outL.k === Math.min(inL.k, outL.lanes - 1));
      for (const { outL, turn } of chosen) {
        const a = inL.path.pts[1];
        const b = outL.path.pts[0];
        const chord = Math.hypot(b.x - a.x, b.z - a.z);
        const c = chord * (turn === 'straight' ? 0.33 : 0.55);
        const pts = bezier(a, { x: a.x + inL.dx * c, z: a.z + inL.dz * c }, { x: b.x - outL.dx * c, z: b.z - outL.dz * c }, b, turn === 'straight' ? 2 : 8);
        const con = {
          id: connectors.length,
          kind: 'connector',
          node: nodeId,
          from: inL.id,
          to: outL.id,
          turn,
          path: new Path(pts),
          speed: turn === 'straight' ? inL.speed : 7,
        };
        connectors.push(con);
        inL.next.push(con.id);
      }
    }
  }
  return { lanes, connectors };
}
