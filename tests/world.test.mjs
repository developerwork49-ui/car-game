import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildLayout, districtAt, nearestEdge, isOnRoad } from '../src/world/layout.js';
import { buildCityPlan } from '../src/world/cityPlan.js';
import { Ground, SURF } from '../src/world/ground.js';
import { CollisionWorld } from '../src/world/collision.js';
import { WORLD_SEED } from '../src/config.js';

const layout = buildLayout();
const plan = buildCityPlan(layout, WORLD_SEED);

test('road graph is connected', () => {
  const seen = new Set([0]);
  const stack = [0];
  while (stack.length) {
    const n = stack.pop();
    for (const eid of layout.nodes[n].edges) {
      const e = layout.edges[eid];
      const o = e.a === n ? e.b : e.a;
      if (!seen.has(o)) { seen.add(o); stack.push(o); }
    }
  }
  assert.equal(seen.size, layout.nodes.length);
});

test('city generation is deterministic', () => {
  const again = buildCityPlan(buildLayout(), WORLD_SEED);
  assert.equal(again.boxes.length, plan.boxes.length);
  assert.deepEqual(again.boxes[100], plan.boxes[100]);
});

test('no building intrudes on a road', () => {
  for (const b of plan.boxes) {
    if (b.y !== 0) continue;
    for (const [dx, dz] of [[0, 0], [-0.45, -0.45], [0.45, 0.45], [-0.45, 0.45], [0.45, -0.45]]) {
      const x = b.x + dx * b.w;
      const z = b.z + dz * b.d;
      assert.ok(!isOnRoad(layout, x, z), `building at ${b.x},${b.z} overlaps road`);
    }
  }
});

test('every district name resolves', () => {
  for (const blk of layout.blocks) assert.ok(districtAt((blk.x0 + blk.x1) / 2, (blk.z0 + blk.z1) / 2));
});

test('ground raster: roads are asphalt, sea is water', () => {
  const g = new Ground(layout);
  for (const e of layout.edges.slice(0, 40)) {
    const a = layout.nodes[e.a];
    const b = layout.nodes[e.b];
    assert.equal(g.typeAt((a.x + b.x) / 2, (a.z + b.z) / 2), SURF.asphalt);
  }
  assert.equal(g.typeAt(0, 600), SURF.water);
  assert.equal(g.typeAt(200, 340), SURF.sand);
});

test('nearestEdge finds the street under a point', () => {
  const { edge, dist } = nearestEdge(layout, 210, 294);
  assert.equal(edge.name, 'Coast Boulevard');
  assert.ok(dist < 7);
});

test('collision grid finds buildings', () => {
  const w = new CollisionWorld(plan.colliders, plan.circles);
  const b = plan.boxes.find((x) => x.y === 0 && x.w > 10);
  assert.ok(w.pointInside(b.x, b.z));
  assert.ok(!w.pointInside(210, 294.4));
});
