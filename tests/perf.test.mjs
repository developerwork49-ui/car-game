import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nextScale } from '../src/core/perf.js';
import { wantResident, ChunkStreamer } from '../src/world/streamer.js';
import { QUALITY } from '../src/config.js';
import { lodDistances } from '../src/world/lod.js';

const limits = { min: 0.7, max: 1.6 };
const fresh = (scale = 1.6) => ({ scale, slow: 0, fast: 0, cooldown: 0, bad: 0, badTimer: 0, badWait: 0 });

test('dynamic resolution drops after 2 slow seconds, then holds (no see-saw)', () => {
  const st = fresh();
  const changes = [];
  // A device that is slow at >1.3 and comfortable at <=1.3.
  for (let sec = 0; sec < 600; sec++) {
    const ms = st.scale > 1.3 ? 45 : 22;
    if (nextScale(st, ms, 33.3, limits)) changes.push(+st.scale.toFixed(2));
  }
  assert.ok(st.scale <= 1.35 && st.scale >= 1.25, `settles near the sustainable scale (got ${st.scale})`);
  // Each climb past the ceiling costs a slow drop; it must not oscillate every few seconds.
  assert.ok(changes.length <= 14, `few changes in 10 minutes (got ${changes.length}: ${changes.join(',')})`);
});

test('dynamic resolution climbs back when there is sustained headroom', () => {
  const st = fresh(0.8);
  for (let sec = 0; sec < 60; sec++) nextScale(st, 14, 33.3, limits);
  assert.ok(st.scale > 1.3, `climbs (got ${st.scale})`);
});

test('scale changes are quantised to 0.05 steps', () => {
  const st = fresh(1.37);
  nextScale(st, 60, 33.3, limits);
  nextScale(st, 60, 33.3, limits);
  assert.equal(Math.round(st.scale * 20), st.scale * 20);
});

test('High preset targets a steady 30 fps with mobile-sane limits', () => {
  const h = QUALITY.high;
  assert.equal(h.targetFps, 30);
  assert.ok(h.maxPixelRatio <= 1.6 && (h.msaa || 0) <= 2);
  for (const q of Object.values(QUALITY)) {
    const [l0, l1] = lodDistances(q);
    assert.ok(l0 <= 180 && l1 <= 380, `${q.label}: aggressive detail ranges (${l0}/${l1} m)`);
  }
});

test('streaming: residency follows range + prefetch band with eviction hysteresis', () => {
  assert.equal(wantResident(50, 140, false, 90), true);
  assert.equal(wantResident(229, 140, false, 90), true); // prefetch band
  assert.equal(wantResident(231, 140, false, 90), false);
  assert.equal(wantResident(260, 140, true, 90), true); // keep until 1.5 x pad
  assert.equal(wantResident(280, 140, true, 90), false);
});

test('streaming: only chunks near the camera stay resident while driving across the city', () => {
  const mesh = (n) => ({ visible: false, geometry: { index: null, attributes: { position: { array: new Float32Array(n) } } } });
  const s = new ChunkStreamer(null, { pad: 90, uploadsPerFrame: 1 });
  const items = [];
  for (let x = -800; x <= 800; x += 160) for (let z = -640; z <= 480; z += 160) items.push(s.add({ x, z, r: 90 }, [mesh(3000), mesh(1000)], [140, 294]));
  let maxResident = 0;
  for (let x = -800; x <= 800; x += 4) {
    s.update({ x, z: 0 });
    maxResident = Math.max(maxResident, s.stats.resident);
  }
  const total = items.length * 2;
  assert.ok(maxResident < total * 0.45, `at most a fraction resident (${maxResident}/${total})`);
  assert.ok(s.stats.evicted > 0 && s.stats.uploads > 0);
  // Everything within the LOD0 range is resident by the time it is reached.
  for (const it of items) {
    const d = Math.max(0, Math.hypot(800 - it.x, 0 - it.z) - it.r);
    if (d < 140) assert.ok(it.resident[0], 'near chunk resident');
  }
});
