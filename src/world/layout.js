// Solace Bay city layout: road graph, districts, names and city blocks.
// Pure data (no three.js) so it can be unit-tested in Node and shared by the
// renderer, collision, traffic, GPS routing and minimap.
//
// Coordinates: x = east, z = south (three.js convention, y up). Metres.

export const XS = [-750, -600, -460, -330, -210, -90, 30, 150, 270, 400, 540, 690];
export const ZS = [-640, -500, -370, -250, -140, -30, 80, 190, 300];
export const COAST_Z = 300; // Coast Boulevard centreline
export const SHORE_Z = 380; // waterline south of the beach
export const WEST_SHORE_X = -815; // harbour quay edge
export const SIDEWALK = 4;
export const CURB_H = 0.15;

const NS_NAMES = [
  'Harbor Road', 'Dockside Way', 'Foundry Street', 'Cedar Street', 'Mission Street', 'Bridge Street',
  'Meridian Avenue', 'Lantern Street', 'Olive Street', 'Vista Street', 'Sunrise Street', 'Eastgate Avenue',
];
const EW_NAMES = [
  'Ridge Parkway', 'Hillcrest Road', 'Park Lane', 'Union Street', 'Central Boulevard',
  'Market Street', 'Bay Street', 'Sandpiper Street', 'Coast Boulevard',
];
const AVENUE_X = new Set([0, 6, 11]);
const AVENUE_Z = new Set([0, 4, 8]);

// Grid nodes removed to make room for large landmark blocks.
const REMOVED_NODES = new Set(['8,2']); // Greenway Park

export const ROAD_TYPES = {
  street: { lanes: 1, laneW: 3.6, median: 0.3, shoulder: 1.2, speed: 13.9 }, // 50 km/h
  avenue: { lanes: 2, laneW: 3.4, median: 1.2, shoulder: 0.6, speed: 19.4 }, // 70 km/h
};
for (const t of Object.values(ROAD_TYPES)) {
  t.halfWidth = t.lanes * t.laneW + t.median / 2 + t.shoulder;
}

export const DISTRICTS = {
  downtown: { name: 'Downtown Solace' },
  midtown: { name: 'Midtown' },
  hillcrest: { name: 'Hillcrest' },
  eastside: { name: 'Eastside' },
  park: { name: 'Greenway Park' },
  industrial: { name: 'Foundry District' },
  harbor: { name: 'Old Harbor' },
  strip: { name: 'Sunset Strip' },
  beach: { name: 'Sunset Beach' },
  outskirts: { name: 'Solace Hills' },
};

export function districtAt(x, z) {
  if (z > ZS[8] + 6) return x < XS[3] ? 'harbor' : 'beach';
  if (x < XS[0] - 6 || x > XS[11] + 6 || z < ZS[0] - 6) return 'outskirts';
  if (x >= XS[7] && x <= XS[9] && z >= ZS[1] && z <= ZS[3]) return 'park';
  if (x <= XS[2] && z >= ZS[5]) return 'harbor';
  if (x <= XS[2]) return 'industrial';
  if (z >= ZS[7]) return 'strip';
  if (x >= XS[4] && x <= XS[8] && z >= ZS[3] && z <= ZS[6]) return 'downtown';
  if (z <= ZS[2]) return 'hillcrest';
  if (x >= XS[9]) return 'eastside';
  return 'midtown';
}

const lineTypeX = (i) => (AVENUE_X.has(i) ? 'avenue' : 'street');
const lineTypeZ = (j) => (AVENUE_Z.has(j) ? 'avenue' : 'street');

export function buildLayout() {
  const nodes = [];
  const nodeIndex = new Map();
  for (let j = 0; j < ZS.length; j++) {
    for (let i = 0; i < XS.length; i++) {
      const key = `${i},${j}`;
      if (REMOVED_NODES.has(key)) continue;
      const node = {
        id: nodes.length,
        i, j,
        x: XS[i],
        z: ZS[j],
        // Half-size of the intersection box along each axis.
        hx: ROAD_TYPES[lineTypeX(i)].halfWidth,
        hz: ROAD_TYPES[lineTypeZ(j)].halfWidth,
        edges: [],
        signal: false,
      };
      nodeIndex.set(key, node.id);
      nodes.push(node);
    }
  }
  const nodeAt = (i, j) => nodeIndex.get(`${i},${j}`);

  const edges = [];
  const addEdge = (a, b, axis, type, name) => {
    if (a === undefined || b === undefined) return;
    const na = nodes[a];
    const nb = nodes[b];
    const len = Math.hypot(nb.x - na.x, nb.z - na.z);
    const e = { id: edges.length, a, b, axis, type, name, len, ...ROAD_TYPES[type] };
    edges.push(e);
    na.edges.push(e.id);
    nb.edges.push(e.id);
  };
  // East-west edges (axis 'x': they run along x).
  for (let j = 0; j < ZS.length; j++) {
    for (let i = 0; i < XS.length - 1; i++) {
      addEdge(nodeAt(i, j), nodeAt(i + 1, j), 'x', lineTypeZ(j), EW_NAMES[j]);
    }
  }
  // North-south edges.
  for (let i = 0; i < XS.length; i++) {
    for (let j = 0; j < ZS.length - 1; j++) {
      addEdge(nodeAt(i, j), nodeAt(i, j + 1), 'z', lineTypeX(i), NS_NAMES[i]);
    }
  }
  for (const n of nodes) n.signal = n.edges.length >= 3;

  // City blocks between road lines.
  const blocks = [];
  const hwX = (i) => ROAD_TYPES[lineTypeX(i)].halfWidth;
  const hwZ = (j) => ROAD_TYPES[lineTypeZ(j)].halfWidth;
  let parkDone = false;
  for (let j = 0; j < ZS.length - 1; j++) {
    for (let i = 0; i < XS.length - 1; i++) {
      let x0 = XS[i] + hwX(i) + SIDEWALK;
      let x1 = XS[i + 1] - hwX(i + 1) - SIDEWALK;
      let z0 = ZS[j] + hwZ(j) + SIDEWALK;
      let z1 = ZS[j + 1] - hwZ(j + 1) - SIDEWALK;
      const cx = (XS[i] + XS[i + 1]) / 2;
      const cz = (ZS[j] + ZS[j + 1]) / 2;
      let district = districtAt(cx, cz);
      let kind = district;
      if (district === 'park') {
        if (parkDone) continue;
        parkDone = true;
        x0 = XS[7] + hwX(7) + SIDEWALK;
        x1 = XS[9] - hwX(9) - SIDEWALK;
        z0 = ZS[1] + hwZ(1) + SIDEWALK;
        z1 = ZS[3] - hwZ(3) - SIDEWALK;
      }
      // Meridian Plaza: an open civic square in the heart of downtown.
      if (i === 5 && j === 4) kind = 'plaza';
      // Surface car parks (precision-parking jobs happen here).
      if ((i === 3 && j === 5) || (i === 6 && j === 6) || (i === 9 && j === 4)) kind = 'parking';
      blocks.push({ id: blocks.length, i, j, x0, x1, z0, z1, district, kind });
    }
  }

  return { nodes, edges, blocks, nodeAt };
}

// Sidewalk rectangles are implicit: every block is ringed by SIDEWALK metres.
// Returns true if (x,z) lies on drivable asphalt.
export function isOnRoad(layout, x, z) {
  for (const e of layout.edges) {
    const a = layout.nodes[e.a];
    const b = layout.nodes[e.b];
    if (e.axis === 'x') {
      if (Math.abs(z - a.z) <= e.halfWidth && x >= a.x && x <= b.x) return true;
    } else if (Math.abs(x - a.x) <= e.halfWidth && z >= a.z && z <= b.z) return true;
  }
  return false;
}

// Closest edge to a point, with the signed distance along it. Used for the
// street-name HUD, respawning and traffic spawning.
export function nearestEdge(layout, x, z) {
  let best = null;
  let bestD = Infinity;
  for (const e of layout.edges) {
    const a = layout.nodes[e.a];
    const b = layout.nodes[e.b];
    let d;
    let t;
    if (e.axis === 'x') {
      t = Math.min(Math.max(x, a.x), b.x);
      d = Math.hypot(x - t, z - a.z);
    } else {
      t = Math.min(Math.max(z, a.z), b.z);
      d = Math.hypot(x - a.x, z - t);
    }
    if (d < bestD) {
      bestD = d;
      best = e;
    }
  }
  return { edge: best, dist: bestD };
}

export function edgeDir(layout, e) {
  const a = layout.nodes[e.a];
  const b = layout.nodes[e.b];
  return { x: (b.x - a.x) / e.len, z: (b.z - a.z) / e.len };
}
