// Phase 2: track modes, jumps, pickups and mission extras.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HighwayRoad, HighwayMode, HW, LANES, curvature, elevation, nearMissCash, distanceRate } from '../src/modes/highway.js';
import { DriftScorer, DRIFT, DriftMode } from '../src/modes/drift.js';
import { LapCounter, OffroadMode, OFFROAD, medalTimes } from '../src/modes/offroad.js';
import { SpeedRun, RUNWAY } from '../src/modes/speedtest.js';
import { TrackPath } from '../src/modes/track.js';
import { RampField, rampProfile } from '../src/gameplay/ramps.js';
import { NitroPickups, PICKUP } from '../src/gameplay/pickups.js';
import { planExtras, EXTRAS } from '../src/gameplay/missionExtras.js';
import { PlayerCar } from '../src/vehicle/playerCar.js';
import { VehiclePhysics } from '../src/vehicle/physics.js';
import { CAR_BY_ID } from '../src/vehicle/specs.js';
import { buildLayout } from '../src/world/layout.js';
import { findRoute } from '../src/gameplay/route.js';

// ---------------- endless highway ----------------
test('highway: centre line is continuous, gently curved and gently graded for 60 km', () => {
  const r = new HighwayRoad(1.3);
  let maxK = 0;
  let maxGrade = 0;
  for (let s = 0; s < 60000; s += 20) {
    maxK = Math.max(maxK, Math.abs(curvature(s, 1.3)));
    maxGrade = Math.max(maxGrade, Math.abs(elevation(s + 1) - elevation(s)));
  }
  assert.ok(1 / maxK > 850, `min radius ${(1 / maxK).toFixed(0)} m`);
  assert.ok(maxGrade < 0.07, `max grade ${(maxGrade * 100).toFixed(1)} %`);
  r.ensure(4000);
  for (let i = 1; i < r.x.length; i++) {
    const d = Math.hypot(r.x[i] - r.x[i - 1], r.z[i] - r.z[i - 1]);
    assert.ok(Math.abs(d - HW.step) < 1e-3, `sample spacing ${d}`);
  }
});

test('highway: nearest() recovers distance and lateral offset', () => {
  const r = new HighwayRoad(1.3);
  for (const s of [100, 777, 2500]) {
    for (const lat of [-6, 0, 3.5, 9]) {
      const p = r.at(s);
      const x = p.x - p.tz * lat;
      const z = p.z + p.tx * lat;
      r.hint = Math.floor(s / HW.step) - 10;
      const n = r.nearest(x, z, {});
      assert.ok(Math.abs(n.s - s) < 0.6, `s ${n.s} vs ${s}`);
      assert.ok(Math.abs(n.lat - lat) < 0.05, `lat ${n.lat} vs ${lat}`);
    }
  }
});

test('highway: streaming keeps a bounded window of chunks and samples over 25 km', async () => {
  const m = new HighwayMode(null, { density: 0.5 });
  await m.build();
  m.start();
  let maxChunks = 0;
  let maxSamples = 0;
  for (let s = 30; s < 25000; s += 40) {
    m.lastS = s;
    m.frame();
    m.frame();
    maxChunks = Math.max(maxChunks, m.chunks.size);
    maxSamples = Math.max(maxSamples, m.road.x.length);
  }
  const window = Math.ceil((HW.ahead + HW.behind) / HW.chunk) + 2;
  assert.ok(maxChunks <= window, `chunks ${maxChunks} <= ${window}`);
  assert.ok(maxSamples < (HW.ahead + HW.behind + 2 * HW.chunk) / HW.step * 1.5, `samples ${maxSamples}`);
  // Everything ahead of the car is built.
  const sP = 24990;
  for (let s = sP; s < sP + HW.ahead - HW.chunk; s += HW.chunk) assert.ok(m.chunks.has(Math.floor(s / HW.chunk)), `chunk at ${s}`);
  m.dispose();
});

test('highway: lobby traffic density 0-100 % sets how many cars are on the road', async () => {
  const counts = {};
  for (const d of [0, 0.5, 1]) {
    const m = new HighwayMode(null, { density: d });
    await m.build();
    m.start();
    counts[d] = m.cars.length;
    m.dispose();
  }
  assert.equal(counts[0], 0);
  assert.ok(counts[0.5] >= 12 && counts[0.5] <= 18, `50 %: ${counts[0.5]}`);
  assert.ok(counts[1] >= 28, `100 %: ${counts[1]}`);
});

test('highway: guardrails keep the car on the road', async () => {
  const m = new HighwayMode(null, { density: 0 });
  await m.build();
  m.start();
  const ph = new VehiclePhysics(CAR_BY_ID.apex);
  const p = m.road.at(400);
  ph.reset(p.x - p.tz * 12, p.z + p.tx * 12, p.yaw); // beyond the right rail
  ph.vx = -p.tz * 5;
  ph.vz = p.tx * 5; // drifting outwards
  m.road.hint = 90;
  m.collide(ph);
  const n = m.road.nearest(ph.x, ph.z, {});
  assert.ok(Math.abs(n.lat) <= HW.rail - ph.halfW, `pushed back inside (lat ${n.lat.toFixed(2)})`);
  m.dispose();
});

test('highway: pay rewards speed and near-miss combos, within the economy', () => {
  assert.ok(distanceRate(55) > distanceRate(25));
  assert.ok(nearMissCash(200, 3) > nearMissCash(200, 1) && nearMissCash(200, 1) > nearMissCash(100, 1));
  assert.ok(nearMissCash(400, 9) <= nearMissCash(400, 4), 'combo capped at x4');
  // A strong run: 3 minutes at ~200 km/h with a near miss every 8 s at x2.
  const perMin = (55.6 * 60 * distanceRate(55.6)) + (60 / 8) * nearMissCash(200, 2);
  assert.ok(perMin > 250 && perMin < 900, `~$${perMin.toFixed(0)}/min`);
  assert.equal(LANES.length, 4);
});

// ---------------- drift ----------------
test('drift scorer: combo multiplier grows with continuous drifting, links within the grace time', () => {
  const sc = new DriftScorer();
  const dt = 1 / 30;
  for (let i = 0; i < 60; i++) sc.update(dt, { speed: 15, slip: 0.1 }); // grip driving: no points
  assert.equal(sc.current, 0);
  for (let i = 0; i < 30 * 5.2; i++) sc.update(dt, { speed: 15, slip: 0.45 });
  assert.equal(sc.mult, 3, 'x3 after ~5 s of sliding');
  for (let i = 0; i < 30; i++) sc.update(dt, { speed: 15, slip: 0.05 }); // 1 s gap < grace
  assert.equal(sc.mult, 3, 'linked drift keeps the combo');
  for (let i = 0; i < 30 * 2; i++) sc.update(dt, { speed: 15, slip: 0.05 });
  assert.ok(sc.total > 0 && sc.current === 0 && sc.mult === 1, 'banked after the grace time');
  const banked = sc.total;
  for (let i = 0; i < 30 * 2; i++) sc.update(dt, { speed: 15, slip: 0.5 });
  sc.update(dt, { speed: 15, slip: 0.5, impact: 5 });
  assert.equal(sc.current, 0, 'a wall hit loses the drift in progress');
  assert.equal(sc.total, banked);
  for (let i = 0; i < 30 * 30; i++) sc.update(dt, { speed: 15, slip: 0.5 });
  assert.equal(sc.mult, DRIFT.maxMult, 'capped');
});

test('drift circuit: closed, wide, no stretch of road overlaps another', () => {
  const m = new DriftMode(null, {});
  const P = m.path;
  assert.ok(P.length > 900 && P.length < 1600, `length ${P.length.toFixed(0)} m`);
  for (let i = 0; i < P.n; i += 3) {
    for (let j = 0; j < P.n; j += 3) {
      const ds = Math.min(Math.abs(i - j), P.n - Math.abs(i - j)) * P.step;
      if (ds < 80) continue;
      const d = Math.hypot(P.x[i] - P.x[j], P.z[i] - P.z[j]);
      assert.ok(d > DRIFT.wall * 2 + 2, `overlap at s=${(i * P.step).toFixed(0)}/${(j * P.step).toFixed(0)}: ${d.toFixed(1)} m`);
    }
  }
});

// ---------------- off-road ----------------
test('lap counter: checkpoints in order, laps on the finish line, no cheating', () => {
  const L = 1000;
  const lc = new LapCounter(L, 7, 2);
  const events = [];
  let t = 0;
  const drive = (from, to) => {
    for (let s = from; s <= to; s += 5) {
      t += 0.2;
      const e = lc.update(((s % L) + L) % L, true, t);
      if (e) events.push(e.type === 'checkpoint' ? `cp${e.index}` : e.type);
    }
  };
  drive(990, 990 + 1000 + 1000 + 10);
  assert.deepEqual(events, ['cp1', 'cp2', 'cp3', 'cp4', 'cp5', 'cp6', 'cp7', 'lap', 'cp1', 'cp2', 'cp3', 'cp4', 'cp5', 'cp6', 'cp7', 'finish']);
  // Skipping checkpoints (teleport) or reversing over the line doesn't count.
  const lc2 = new LapCounter(L, 7, 2);
  lc2.update(990, true, 0);
  assert.equal(lc2.update(5, true, 1), null);
  assert.equal(lc2.update(600, true, 2), null, 'teleport');
  assert.equal(lc2.update(590, true, 3), null, 'reverse');
  assert.equal(lc2.next, 0);
});

test('off-road track: closed loop, smooth road height, flat jump sites, sane medals', () => {
  const m = new OffroadMode(null, {});
  const P = m.path;
  assert.ok(P.length > 1500 && P.length < 2600, `length ${P.length.toFixed(0)}`);
  let maxStep = 0;
  for (let i = 0; i < P.n; i++) {
    const j = P.idx(i + 1);
    maxStep = Math.max(maxStep, Math.abs(m.roadY[j] - m.roadY[i]));
  }
  assert.ok(maxStep < 0.6, `road height step ${maxStep.toFixed(2)} m per 2 m`);
  assert.equal(m.jumpS.length, 3);
  for (const js of m.jumpS) {
    for (const g of [0, P.length, ...m.laps.cps]) assert.ok(!(js > g - 40 && js < g + 140), `jump at ${js.toFixed(0)} clear of gate ${g.toFixed(0)}`);
  }
  for (const js of m.jumpS) {
    // Kickers sit on straights: little heading change over run-up and landing.
    const a = P.at(js - 40);
    const b = P.at(js + 50);
    const turn = Math.abs(Math.atan2(a.tx * b.tz - a.tz * b.tx, a.tx * b.tx + a.tz * b.tz));
    assert.ok(turn < 0.35, `jump at ${js.toFixed(0)} m turns ${(turn * 57.3).toFixed(0)} deg`);
    const i = Math.round(js / P.step);
    assert.ok(Math.abs(m.roadY[P.idx(i + 5)] - m.roadY[P.idx(i - 4)]) < 0.05, 'flat run-up and landing');
  }
  // Ground matches the road on it, and the road is dirt.
  const p = P.at(300);
  const n = P.nearest(p.x, p.z, 20);
  assert.ok(Math.abs(m.heightAt(p.x, p.z) - m.roadHeight(n)) < 0.05);
  assert.equal(m.typeAt(p.x, p.z), 5, 'dirt');
  const med = medalTimes(P.length);
  assert.ok(med.gold < med.silver && med.silver < med.bronze && med.gold > 60);
  assert.ok(OFFROAD.laps === 2);
});

// ---------------- jumps ----------------
function airCar(speed) {
  const car = Object.create(PlayerCar.prototype);
  car.physics = new VehiclePhysics(CAR_BY_ID.apex);
  car.physics.reset(0, 0, 0);
  car.physics.vz = -speed;
  car.physics.forwardSpeed = speed;
  car.air = { airborne: false, y: 0, vy: 0, time: 0 };
  car.events = { impact: 0, landing: 0, airtime: 0, takeoff: false };
  car.suspension = { y: 0, vy: 0, pitch: 0, roll: 0, pitchV: 0, rollV: 0 };
  return car;
}
function fly(car, ground, secs) {
  const dt = 1 / 60;
  let air = 0;
  let landed = 0;
  for (let i = 0; i < secs * 60; i++) {
    const p = car.physics;
    p.z += p.vz * dt;
    car.events.landing = 0;
    car.updateAir(dt, ground, ground.heightAt(p.x, p.z));
    if (car.air.airborne) air += dt;
    if (car.events.airtime) landed = car.events.airtime;
  }
  return { air, landed };
}

test('jumps: a ramp at speed launches the car; flat roads and curbs never do', () => {
  const ramps = new RampField();
  ramps.add({ x: 0, z: -20, yaw: 0 });
  const rampGround = { heightAt: (x, z) => ramps.heightAt(x, z) };
  const fast = fly(airCar(25), rampGround, 3);
  assert.ok(fast.landed > 0.5 && fast.landed < 1.6, `airtime ${fast.landed.toFixed(2)} s at 90 km/h`);
  const slow = fly(airCar(4), rampGround, 8);
  assert.equal(slow.air, 0, 'rolls over at walking pace');
  const flat = fly(airCar(40), { heightAt: () => 0 }, 2);
  assert.equal(flat.air, 0);
  const curb = fly(airCar(20), { heightAt: (x, z) => (z < -10 && z > -14 ? 0.15 : 0) }, 2);
  assert.equal(curb.air, 0, 'curb steps are not ramps');
  assert.equal(rampProfile({ w: 4, h: 1, up: 5, top: 1, down: 2 }, 5.5, 0), 1);
  assert.equal(rampProfile({ w: 4, h: 1, up: 5, top: 1, down: 2 }, 2.5, 3), 0, 'outside the width');
});

// ---------------- pickups, speed test ----------------
test('nitro pickups: collected when driven through, respawn on tracks only', () => {
  const pk = new NitroPickups();
  pk.add(0, 0, 0);
  pk.add(50, 0, 0, { respawn: false });
  assert.equal(pk.update(0.1, 1, 0, 1), 1);
  assert.equal(pk.update(0.1, 1, 0, 1), 0, 'once');
  assert.equal(pk.update(0.1, 0, 6, 0), 0);
  for (let i = 0; i < PICKUP.respawn * 10 + 5; i++) pk.update(0.1, 500, 0, 500);
  assert.equal(pk.update(0.1, 0, 0, 0), 1, 'respawned');
  assert.equal(pk.update(0.1, 50, 0, 0), 1);
  for (let i = 0; i < PICKUP.respawn * 10 + 5; i++) pk.update(0.1, 500, 0, 500);
  assert.equal(pk.update(0.1, 50, 0, 0), 0, 'mission canisters are single-use');
});

test('speed test: splits and top speed from a real launch; runway long enough for 400 km/h', () => {
  const run = new SpeedRun();
  run.started = true;
  const p = new VehiclePhysics(CAR_BY_ID.apex);
  p.engineOn = true;
  let d = 0;
  while (d < RUNWAY.length) {
    p.step(1 / 120, { throttle: 1, brake: 0, steer: 0, handbrake: false });
    d += p.speed / 120;
    run.update(1 / 120, p.speed * 3.6, d);
  }
  assert.ok(run.splits[100] > 2 && run.splits[100] < 3, `0-100 ${run.splits[100].toFixed(2)} s`);
  assert.ok(run.splits[200] > run.splits[100] && run.splits[300] > run.splits[200]);
  assert.ok(Math.round(run.top) >= 399, `top ${run.top.toFixed(0)} km/h before the runway ends`);
});

// ---------------- mission extras ----------------
test('mission routes get ramps on long straights and nitro canisters along the way', () => {
  const layout = buildLayout();
  const route = findRoute(layout, -600, -500, 600, 250);
  const plan = planExtras(route, { ramps: true });
  assert.ok(plan.ramps.length >= 1 && plan.ramps.length <= EXTRAS.maxRamps, `${plan.ramps.length} ramps`);
  assert.ok(plan.pickups.length >= 4, `${plan.pickups.length} pickups`);
  const start = route[0];
  const end = route[route.length - 1];
  for (const it of [...plan.ramps, ...plan.pickups]) {
    assert.ok(Math.hypot(it.x - start.x, it.z - start.z) > 30, 'clear of the start');
    assert.ok(Math.hypot(it.x - end.x, it.z - end.z) > 30, 'clear of the target');
  }
  for (const r of plan.ramps) {
    // In the right-hand lane: offset from the centre line to the right of travel.
    const fx = -Math.sin(r.yaw);
    const fz = -Math.cos(r.yaw);
    assert.ok(Math.abs(Math.hypot(fx, fz) - 1) < 1e-9);
  }
  assert.equal(planExtras(route, { ramps: false }).ramps.length, 0, 'taxi fares: no ramps');
  assert.equal(planExtras([{ x: 0, z: 0 }], {}).pickups.length, 0);
});

test('drift scorer: a real handbrake turn and power slide in the physics score points', () => {
  for (const id of ['bruiser', 'havoc', 'apex']) {
    const p = new VehiclePhysics(CAR_BY_ID[id]);
    p.engineOn = true;
    const sc = new DriftScorer();
    const step = (secs, input) => {
      for (let i = 0; i < secs * 120; i++) {
        p.step(1 / 120, { throttle: 0, brake: 0, steer: 0, handbrake: false, ...input });
        if (i % 4 === 0) sc.update(4 / 120, { speed: p.speed, slip: Math.atan2(p.lateralSpeed, Math.max(0.5, p.forwardSpeed)) });
      }
    };
    step(3, { throttle: 1 });
    step(0.6, { throttle: 0.5, steer: 1, handbrake: true });
    step(1.6, { throttle: 1, steer: 0.6 });
    step(3, { throttle: 0.2 });
    assert.ok(sc.total > 400, `${id}: drift scored ${sc.total}`);
    // A solid 90 s session (~60 s sliding, combo building) pays like ~1.5 min of missions.
    assert.ok(60 * 440 * 4 * DRIFT.cashPerPoint > 500 && 60 * 440 * 4 * DRIFT.cashPerPoint < 1000);
  }
});
