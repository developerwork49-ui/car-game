import { test } from 'node:test';
import assert from 'node:assert/strict';
import { VehiclePhysics } from '../src/vehicle/physics.js';
import { CARS, CAR_BY_ID, ratings } from '../src/vehicle/specs.js';

const dt = 1 / 120;
const run = (p, secs, input) => { for (let i = 0; i < secs * 120; i++) p.step(dt, { throttle: 0, brake: 0, steer: 0, handbrake: false, ...input }); };

for (const spec of CARS) {
  test(`${spec.id}: accelerates, brakes and stays numerically stable`, () => {
    const p = new VehiclePhysics(spec);
    run(p, 12, { throttle: 1 });
    assert.ok(p.speed * 3.6 > 100, `reaches 100 km/h in 12 s (got ${(p.speed * 3.6).toFixed(0)})`);
    let stopped = false;
    // At least ~1 g average deceleration from whatever speed it reached.
    const window = Math.max(6, p.speed / 9.81 * 1.0 + 1);
    for (let i = 0; i < window * 120 && !stopped; i++) {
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
  const p = new VehiclePhysics(CAR_BY_ID.pip);
  run(p, 2, { brake: 1 });
  assert.equal(p.gear, -1);
  assert.ok(p.forwardSpeed < -1, 'moving backwards');
  assert.ok(p.forwardSpeed > -7.6, 'reverse speed limited');
  run(p, 3, { throttle: 1 });
  assert.ok(p.gear >= 1 && p.forwardSpeed > 1);
});

test('turning direction matches steering input', () => {
  const p = new VehiclePhysics(CAR_BY_ID.marlin);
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
  const p = new VehiclePhysics(CAR_BY_ID.bruiser);
  run(p, 4, { throttle: 1 });
  let maxLat = 0;
  for (let i = 0; i < 120; i++) { p.step(dt, { throttle: 0.4, brake: 0, steer: 0.8, handbrake: true }); maxLat = Math.max(maxLat, Math.abs(p.lateralSpeed)); }
  assert.ok(maxLat > 2, `rear steps out (${maxLat.toFixed(1)} m/s)`);
});

// Throttle response: the car must visibly move within a fraction of a second
// of the pedal going down - from rest in first gear and after a crash stop
// that leaves the gearbox in a high gear.
for (const spec of CARS) {
  test(`${spec.id}: pulls away within 0.3 s of the throttle`, () => {
    const p = new VehiclePhysics(spec);
    run(p, 0.3, { throttle: 1 });
    assert.ok(p.speed * 3.6 > 4, `>4 km/h after 0.3 s (got ${(p.speed * 3.6).toFixed(1)})`);
    // Crash stop: kill the velocity while in a high gear, then floor it.
    run(p, 6, { throttle: 1 });
    p.vx = p.vz = 0;
    p.r = 0;
    p.gear = Math.max(1, spec.gears.length - 1);
    p.shiftTimer = 0.2;
    run(p, 0.3, { throttle: 1 });
    assert.equal(p.gear, 1, 'drops straight into first');
    assert.ok(p.speed * 3.6 > 4, `>4 km/h 0.3 s after a crash stop (got ${(p.speed * 3.6).toFixed(1)})`);
  });
}
