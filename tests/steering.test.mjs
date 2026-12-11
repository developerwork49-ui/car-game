import { test } from 'node:test';
import assert from 'node:assert/strict';
import { VehiclePhysics } from '../src/vehicle/physics.js';
import { CARS, CAR_BY_ID } from '../src/vehicle/specs.js';
import { lockScale, maxWheelAngle, steeringWheelAngle, STEERING_WHEEL_MAX_DEG } from '../src/vehicle/steering.js';

const dt = 1 / 120;
const DEG = 180 / Math.PI;

/** Drive in a circle at a held speed with a fixed steering input; return steady-state values. */
function circle(spec, kmh, steer) {
  const p = new VehiclePhysics(spec);
  p.engineOn = true;
  const v0 = kmh / 3.6;
  for (let i = 0; i < 8 * 120; i++) {
    const e = v0 - p.speed;
    p.step(dt, { throttle: Math.max(0, Math.min(1, e * 0.8 + 0.15)), brake: e < -0.5 ? 0.3 : 0, steer: i > 240 ? steer : 0, handbrake: false });
  }
  return { radius: p.speed / Math.max(1e-6, Math.abs(p.r)), wheelDeg: Math.abs(p.steer) * DEG, kmh: p.speed * 3.6 };
}

test('front wheels reach 35-40 degrees of lock at parking speeds', () => {
  for (const c of CARS) {
    const deg = c.steerLock * DEG;
    assert.ok(deg >= 35 && deg <= 40, `${c.id} lock ${deg.toFixed(1)}°`);
    assert.equal(lockScale(0), 1);
    assert.equal(lockScale(19 / 3.6), 1, 'full lock up to 20 km/h');
  }
});

test('full lock at 10 km/h gives a turning radius under 6 m for every car', () => {
  for (const c of CARS) {
    const { radius, wheelDeg } = circle(c, 10, 1);
    assert.ok(radius < 6, `${c.id}: radius ${radius.toFixed(2)} m`);
    assert.ok(wheelDeg > 34, `${c.id}: wheel angle ${wheelDeg.toFixed(1)}°`);
  }
});

test('lock tapers with speed: ~10-20 degrees at 100 km/h, 10-15 at 150+', () => {
  const c = CAR_BY_ID.marlin;
  const at = (kmh) => maxWheelAngle(c, kmh / 3.6) * DEG;
  assert.ok(at(50) < at(20) && at(100) < at(50) && at(150) < at(100), 'monotonic taper');
  assert.ok(at(100) > 10 && at(100) < 20, `100 km/h: ${at(100).toFixed(1)}°`);
  assert.ok(at(150) >= 10 && at(150) <= 15, `150 km/h: ${at(150).toFixed(1)}°`);
  assert.ok(at(220) >= 10 && at(220) <= 15, 'holds at the top end');
});

test('releasing the wheel re-centres the front wheels within 0.5 s', () => {
  for (const c of CARS) {
    const p = new VehiclePhysics(c);
    p.engineOn = true;
    for (let i = 0; i < 240; i++) p.step(dt, { throttle: 0.3, brake: 0, steer: 1, handbrake: false });
    assert.ok(Math.abs(p.steer) > 0.4, 'at lock');
    for (let i = 0; i < 60; i++) p.step(dt, { throttle: 0.3, brake: 0, steer: 0, handbrake: false });
    assert.ok(Math.abs(p.steer) < 0.02, `${c.id}: ${(p.steer * DEG).toFixed(1)}° left after 0.5 s`);
  }
});

test('steering wheel visual turns ±450° and follows the driver input, not road speed', () => {
  assert.equal(STEERING_WHEEL_MAX_DEG, 450);
  assert.ok(Math.abs(steeringWheelAngle(1) * DEG - 450) < 1e-9);
  assert.ok(Math.abs(steeringWheelAngle(-0.5) * DEG + 225) < 1e-9);
  const p = new VehiclePhysics(CAR_BY_ID.pip);
  p.engineOn = true;
  for (let i = 0; i < 8 * 120; i++) p.step(dt, { throttle: 1, brake: 0, steer: i > 900 ? 1 : 0, handbrake: false });
  assert.equal(p.steerInput, 1, 'full input recorded at speed so the cockpit wheel shows full rotation');
});

test('mid-speed city turns are tighter than the old model (30 km/h radius < 10 m)', () => {
  for (const c of CARS) {
    const { radius } = circle(c, 30, 1);
    assert.ok(radius < 10, `${c.id}: ${radius.toFixed(1)} m`);
  }
});

test('Apex stays stable at 400 km/h: full steering input is a controlled arc, no spin', () => {
  const p = new VehiclePhysics(CAR_BY_ID.apex);
  p.engineOn = true;
  for (let i = 0; i < 40 * 120; i++) p.step(dt, { throttle: 1, brake: 0, steer: 0, handbrake: false });
  assert.ok(p.speed * 3.6 > 395 && p.speed * 3.6 < 401, `limited to 400 km/h (got ${(p.speed * 3.6).toFixed(1)})`);
  assert.ok(maxWheelAngle(CAR_BY_ID.apex, p.speed) * DEG < 8, 'little lock at top speed');
  for (let i = 0; i < 2 * 120; i++) p.step(dt, { throttle: 1, brake: 0, steer: 1, handbrake: false });
  const slip = Math.abs(Math.atan2(p.lateralSpeed, Math.max(1, p.forwardSpeed))) * DEG;
  assert.ok(slip < 8, `body slip ${slip.toFixed(1)}° (no spin)`);
  assert.ok(p.speed * 3.6 > 300, 'keeps its speed through the arc');
});
