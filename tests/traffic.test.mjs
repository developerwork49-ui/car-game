import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildLayout } from '../src/world/layout.js';
import { buildLaneGraph, signalState, CYCLE } from '../src/traffic/lanes.js';
import { findRoute, routeLength } from '../src/gameplay/route.js';
import { buildCityPlan } from '../src/world/cityPlan.js';
import { Jobs } from '../src/gameplay/jobs.js';
import { RNG } from '../src/core/rng.js';

const layout = buildLayout();
const graph = buildLaneGraph(layout);

test('every lane has an exit', () => {
  for (const l of graph.lanes) assert.ok(l.next.length > 0, `lane ${l.id} dead-ends`);
});

test('connectors join lane end to next lane start', () => {
  for (const c of graph.connectors) {
    const a = graph.lanes[c.from].path.pts[1];
    const b = graph.lanes[c.to].path.pts[0];
    const p0 = c.path.pts[0];
    const p1 = c.path.pts[c.path.pts.length - 1];
    assert.ok(Math.hypot(a.x - p0.x, a.z - p0.z) < 1e-6);
    assert.ok(Math.hypot(b.x - p1.x, b.z - p1.z) < 1e-6);
  }
});

test('lanes drive on the right', () => {
  for (const l of graph.lanes) {
    const e = layout.edges[l.edge];
    const a = layout.nodes[e.a];
    const p = l.path.pts[0];
    const off = (p.x - a.x) * -l.dz + (p.z - a.z) * l.dx; // signed offset to the right of travel
    assert.ok(off > 0, `lane ${l.id} is left of centre`);
  }
});

test('signals never show green on both axes', () => {
  const n = layout.nodes.find((x) => x.signal);
  for (let t = 0; t < CYCLE * 2; t += 0.25) {
    assert.ok(!(signalState(n, 'x', t) === 'green' && signalState(n, 'z', t) === 'green'));
  }
});

test('GPS route connects start and goal along roads', () => {
  const r = findRoute(layout, 210, 294, -600, -500);
  assert.ok(r.length > 3);
  const straight = Math.hypot(210 + 600, 294 + 500);
  const len = routeLength(r);
  assert.ok(len >= straight * 0.99 && len < straight * 1.8);
});

test('job offers generate with valid targets', () => {
  const plan = buildCityPlan(layout, 20261211);
  const jobs = new Jobs(layout, graph, plan, new RNG(5));
  jobs.refreshOffers(210, 294);
  const kinds = jobs.offers.map((o) => o.kind).sort();
  assert.deepEqual(kinds, ['delivery', 'parking', 'sprint', 'taxi']);
  for (const o of jobs.offers) assert.ok(o.pay > 0 && Number.isFinite(o.start.x));
  const sprint = jobs.offers.find((o) => o.kind === 'sprint');
  assert.ok(sprint.gates.length >= 4 && sprint.gold < sprint.silver);
});

test('taxi job completes when the car stops at pickup then destination', () => {
  const plan = buildCityPlan(layout, 20261211);
  const jobs = new Jobs(layout, graph, plan, new RNG(9));
  jobs.refreshOffers(0, 0);
  const offer = jobs.offers.find((o) => o.kind === 'taxi');
  let result = null;
  jobs.on((e) => { if (e.type === 'finish') result = e.result; });
  const car = { x: offer.start.x, z: offer.start.z, speed: 0, ax: 0, ay: 0 };
  jobs.start(offer, car);
  jobs.update(0.1, car, { impact: 0, curb: 0 });
  assert.equal(jobs.active.phase, 1);
  Object.assign(car, { x: offer.dest.x, z: offer.dest.z });
  jobs.update(0.1, car, { impact: 0, curb: 0 });
  assert.ok(result && result.success && result.pay >= offer.pay);
});

test('job offers stay valid across many refreshes', () => {
  const plan = buildCityPlan(layout, 20261211);
  const jobs = new Jobs(layout, graph, plan, new RNG(77));
  for (let k = 0; k < 40; k++) {
    const x = -700 + (k * 37) % 1350;
    const z = -600 + (k * 53) % 880;
    jobs.refreshOffers(x, z);
    for (const o of jobs.offers) assert.ok(jobs.valid(o), `invalid ${o.kind} offer`);
    assert.ok(jobs.offers.length >= 3, `only ${jobs.offers.length} offers at ${x},${z}`);
  }
});

test('hill climb times a run from the start line to the overlook', async () => {
  const { HillClimb, HILL_CLIMB } = await import('../src/gameplay/discovery.js');
  const save = {};
  const hc = new HillClimb(save);
  const p = { x: 150, z: -650, speed: 10 };
  assert.equal(hc.update(0.1, p), null);
  p.z = -665;
  assert.equal(hc.update(0.1, p).type, 'start');
  for (let i = 0; i < 340; i++) hc.update(0.1, { x: 150, z: -700, speed: 20 });
  const ev = hc.update(0.1, { x: HILL_CLIMB.finish.x, z: HILL_CLIMB.finish.z, speed: 10 });
  assert.equal(ev.type, 'finish');
  assert.equal(ev.medal, 'gold');
  assert.ok(ev.cash === HILL_CLIMB.rewards.gold && save.climb.best > 30);
});

test('VIP fare is cancelled when comfort collapses', () => {
  const plan = buildCityPlan(layout, 20261211);
  const jobs = new Jobs(layout, graph, plan, new RNG(3));
  let vip = null;
  for (let k = 0; k < 30 && !vip; k++) {
    jobs.refreshOffers(0, 0);
    vip = jobs.offers.find((o) => o.kind === 'taxi' && o.vip);
  }
  assert.ok(vip, 'a VIP offer appears');
  let result = null;
  jobs.on((e) => { if (e.type === 'finish') result = e.result; });
  const car = { x: vip.start.x, z: vip.start.z, speed: 0, ax: 0, ay: 0 };
  jobs.start(vip, car);
  jobs.update(0.1, car, { impact: 0, curb: 0 });
  for (let i = 0; i < 5 && !result; i++) jobs.update(0.1, { ...car, x: car.x + 50 }, { impact: 12, curb: 0 });
  assert.ok(result && !result.success);
});
