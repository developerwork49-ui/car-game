import { test } from 'node:test';
import assert from 'node:assert/strict';
import { VehiclePhysics } from '../src/vehicle/physics.js';
import { CARS, ratings } from '../src/vehicle/specs.js';

const dt = 1 / 120;
const run = (p, secs, input) => { for (let i = 0; i < secs * 120; i++) p.step(dt, { throttle: 0, brake: 0, steer: 0, handbrake: false, ...input }); };

for (const spec of CARS) {
  test(`${spec.id}: accelerates, brakes and stays numerically stable`, () => {
    const p = new VehiclePhysics(spec);
    run(p, 12, { throttle: 1 });
    assert.ok(p.speed * 3.6 > 100, `reaches 100 km/h in 12 s (got ${(p.speed * 3.6).toFixed(0)})`);
    let stopped = false;
    for (let i = 0; i < 6 * 120 && !stopped; i++) {
      p.step(dt, { throttle: 0, brake: 1, steer: 0, handbrake: false });
      stopped = p.speed < 0.3;
    }
    assert.ok(stopped, 'brakes to a stop');
    run(p, 4, { throttle: 0.7, steer: 1 });
    run(p, 4, { throttle: 1, steer: -1, handbrake: true });
    for (const k of ['x', 'z', 'yaw', 'vx', 'vz', 'r', 'rpm']) assert.ok(Number.isFinite(p[k]), `${k} finite`);
  });
}

test('brake at standstill engages reverse, throttle returns to drive', () => {
  const p = new VehiclePhysics(CARS[0]);
  run(p, 2, { brake: 1 });
  assert.equal(p.gear, -1);
  assert.ok(p.forwardSpeed < -1, 'moving backwards');
  assert.ok(p.forwardSpeed > -7.6, 'reverse speed limited');
  run(p, 3, { throttle: 1 });
  assert.ok(p.gear >= 1 && p.forwardSpeed > 1);
});

test('turning direction matches steering input', () => {
  const p = new VehiclePhysics(CARS[1]);
  run(p, 3, { throttle: 0.5 });
  const yaw0 = p.yaw;
  run(p, 1, { throttle: 0.3, steer: 1 });
  assert.ok(p.yaw < yaw0, 'steer right decreases yaw (turns clockwise from above)');
});

test('cars have distinct personalities', () => {
  const r = Object.fromEntries(CARS.map((c) => [c.id, ratings(c)]));
  assert.ok(r.vesper.accel > r.pip.accel);
  assert.ok(r.vesper.speed > r.ridgeback.speed);
});

test('handbrake induces a slide at speed', () => {
  const p = new VehiclePhysics(CARS[3]);
  run(p, 4, { throttle: 1 });
  let maxLat = 0;
  for (let i = 0; i < 120; i++) { p.step(dt, { throttle: 0.4, brake: 0, steer: 0.8, handbrake: true }); maxLat = Math.max(maxLat, Math.abs(p.lateralSpeed)); }
  assert.ok(maxLat > 2, `rear steps out (${maxLat.toFixed(1)} m/s)`);
});
