import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Nitro, NITRO } from '../src/gameplay/nitro.js';
import { VehiclePhysics } from '../src/vehicle/physics.js';
import { CAR_BY_ID } from '../src/vehicle/specs.js';
import { setWheelRotation, wheelRotation, steeringWheelAngle, STEERING_WHEEL_MAX_DEG } from '../src/vehicle/steering.js';

const dt = 1 / 60;

test('nitro tank burns in ~4 s, then needs a recharge before firing again', () => {
  const n = new Nitro();
  let t = 0;
  while (n.update(dt, true, 20)) t += dt;
  assert.ok(Math.abs(t - NITRO.burnSeconds) < 0.1, `burned for ${t.toFixed(2)} s`);
  assert.equal(n.update(dt, true, 20), false, 'empty tank does not fire');
  for (let i = 0; i < 60; i++) n.update(dt, true, 20); // still holding: stays off while empty
  assert.equal(n.active, false);
  let r = 0;
  while (!n.update(dt, true, 20)) r += dt;
  assert.ok(r > 2 && r < 4.5, `re-fires after ~${r.toFixed(1)} s of recharge`);
});

test('nitro does not fire at a standstill and refills from rewards', () => {
  const n = new Nitro();
  assert.equal(n.update(dt, true, 0), false);
  n.tank = 0.2;
  n.reward(0.12);
  assert.ok(Math.abs(n.tank - 0.32) < 1e-9);
  n.reward(5);
  assert.equal(n.tank, 1);
});

test('nitro thrust: clearly quicker 60-160 km/h, Apex still capped at 400 km/h', () => {
  const time = (spec, boost) => {
    const p = new VehiclePhysics(spec);
    p.engineOn = true;
    while (p.speed < 60 / 3.6) p.step(1 / 120, { throttle: 1, brake: 0, steer: 0, handbrake: false });
    let t = 0;
    while (p.speed < 160 / 3.6 && t < 60) {
      p.step(1 / 120, { throttle: 1, brake: 0, steer: 0, handbrake: false, boost });
      t += 1 / 120;
    }
    return t;
  };
  for (const id of ['pip', 'marlin', 'apex']) {
    const plain = time(CAR_BY_ID[id], false);
    const nos = time(CAR_BY_ID[id], true);
    assert.ok(nos < plain * 0.85, `${id}: ${plain.toFixed(1)} s -> ${nos.toFixed(1)} s with nitro`);
  }
  const p = new VehiclePhysics(CAR_BY_ID.apex);
  p.engineOn = true;
  for (let i = 0; i < 40 * 120; i++) p.step(1 / 120, { throttle: 1, brake: 0, steer: 0, handbrake: false, boost: true });
  assert.ok(p.speed * 3.6 < 401, `limiter holds with nitro (got ${(p.speed * 3.6).toFixed(1)})`);
});

test('wheel rotation setting changes how far the wheel turns to full lock', () => {
  assert.equal(wheelRotation(), STEERING_WHEEL_MAX_DEG, 'default 450 deg');
  setWheelRotation(180);
  assert.equal(wheelRotation(), 180);
  assert.ok(Math.abs(steeringWheelAngle(1) * 180 / Math.PI - 180) < 1e-9);
  assert.equal(setWheelRotation(5000), 900, 'clamped');
  assert.equal(setWheelRotation(10), 90, 'clamped');
  setWheelRotation(STEERING_WHEEL_MAX_DEG);
});
