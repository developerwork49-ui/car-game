// Traffic soak: run the AI for several simulated minutes around a stationary
// "player" and check that cars keep flowing (no permanent deadlocks / NaNs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { buildLayout } from '../src/world/layout.js';
import { buildCityPlan } from '../src/world/cityPlan.js';
import { CollisionWorld } from '../src/world/collision.js';
import { Traffic } from '../src/traffic/traffic.js';
import { QUALITY } from '../src/config.js';

test('traffic keeps flowing for 3 simulated minutes', () => {
  const layout = buildLayout();
  const plan = buildCityPlan(layout, 20261211);
  const col = new CollisionWorld(plan.colliders, plan.circles);
  const scene = new THREE.Scene();
  const traffic = new Traffic(scene, layout, col, QUALITY.high);
  const player = { x: 48, z: -122, yaw: 0, vx: 0, vz: 0, halfW: 0.9, halfL: 2.2, speed: 0 };
  traffic.populate(player.x, player.z);
  const dt = 1 / 30;
  let maxWait = 0;
  let moved = 0;
  const lastPos = new Map();
  for (let i = 0; i < 180 * 30; i++) {
    traffic.update(dt, player, null);
    for (const a of traffic.agents) {
      maxWait = Math.max(maxWait, a.waitBlocked);
      assert.ok(Number.isFinite(a.body.x) && Number.isFinite(a.body.z));
    }
    if (i % 300 === 0) {
      for (const a of traffic.agents) {
        const lp = lastPos.get(a);
        if (lp && Math.hypot(lp.x - a.body.x, lp.z - a.body.z) > 5) moved++;
        lastPos.set(a, { x: a.body.x, z: a.body.z });
      }
    }
  }
  assert.ok(traffic.agents.length >= QUALITY.high.traffic * 0.6, `population ${traffic.agents.length}`);
  assert.ok(maxWait < 24, `longest blocked wait ${maxWait.toFixed(1)}s`);
  assert.ok(moved > 100, `cars moved between samples: ${moved}`);
});
