import { test } from 'node:test';
import assert from 'node:assert/strict';
import { selectLod, lodDistances, LodManager } from '../src/world/lod.js';
import { classify, CLS, frontRotation, kindFor, pickModel, paletteFor } from '../src/world/kitBuildings.js';
import { STYLE } from '../src/world/cityPlan.js';
import { QUALITY } from '../src/config.js';
import { RNG } from '../src/core/rng.js';

const T = [200, 420, 1300];

test('selectLod picks the finest level whose distance band contains d', () => {
  assert.equal(selectLod(0, T), 0);
  assert.equal(selectLod(199, T), 0);
  assert.equal(selectLod(250, T), 1);
  assert.equal(selectLod(800, T), 2);
  assert.equal(selectLod(1500, T), -1, 'hidden beyond the last band');
});

test('selectLod hysteresis prevents flicker at a boundary', () => {
  // Currently LOD0 just past the boundary: stays until clearly beyond it.
  assert.equal(selectLod(205, T, 0, 15), 0);
  assert.equal(selectLod(216, T, 0, 15), 1);
  // Currently LOD1 just inside LOD0's band: stays until clearly inside.
  assert.equal(selectLod(195, T, 1, 15), 1);
  assert.equal(selectLod(184, T, 1, 15), 0);
  // Impostor ↔ hidden also uses the band.
  assert.equal(selectLod(1310, T, 2, 15), 2);
  assert.equal(selectLod(1320, T, 2, 15), -1);
});

test('LOD distances keep the far impostor tier out to the view distance on every tier', () => {
  for (const [name, q] of Object.entries(QUALITY)) {
    const d = lodDistances(q);
    assert.ok(d[0] < d[1] && d[1] < d[2], `${name} ascending`);
    assert.ok(d[2] >= q.viewDistance, `${name}: impostors reach the fog horizon (${d[2]} ≥ ${q.viewDistance})`);
    assert.ok(q.viewDistance >= 1000, `${name}: view distance ≥ 1 km`);
  }
});

test('LodManager shows exactly one level per item and hides far items', () => {
  const mk = () => ({ visible: true });
  const lm = new LodManager();
  const a = [mk(), mk(), mk()];
  const b = [mk(), mk(), mk()];
  lm.add({ x: 0, z: 0, r: 10 }, a, T);
  lm.add({ x: 3000, z: 0, r: 10 }, b, T);
  lm.update(0.016, { x: 0, z: 0 }, true);
  assert.deepEqual(a.map((o) => o.visible), [true, false, false]);
  assert.deepEqual(b.map((o) => o.visible), [false, false, false]);
  lm.update(0.016, { x: 0, z: 700 }, true);
  assert.deepEqual(a.map((o) => o.visible), [false, false, true], 'impostor at 700 m');
  assert.equal(lm.stats.levels[2], 1);
  assert.equal(lm.stats.hidden, 1);
});

test('kit material classes come from the kit material names', () => {
  assert.equal(classify('_defaultMat'), CLS.wall);
  assert.equal(classify('border'), CLS.trim);
  assert.equal(classify('window'), CLS.glass);
  assert.equal(classify('trim'), CLS.glass, 'Kenney "trim" is tower glazing');
  assert.equal(classify('door'), CLS.door);
  assert.equal(classify('roof'), CLS.roof);
  assert.equal(classify('BrickRed'), CLS.wall);
});

test('buildings turn their front door towards the street', () => {
  const toStreet = (front, dir) => {
    const r = frontRotation(front, dir);
    const base = { '-z': [0, -1], '+z': [0, 1], '+x': [1, 0], '-x': [-1, 0] }[front];
    // Rotate the model-space front by r about +Y.
    return [Math.round(base[0] * Math.cos(r) + base[1] * Math.sin(r)) + 0, Math.round(-base[0] * Math.sin(r) + base[1] * Math.cos(r)) + 0];
  };
  for (const front of ['-z', '+z', '+x', '-x']) {
    assert.deepEqual(toStreet(front, { x: 1, z: 0 }), [1, 0], `${front} → east street`);
    assert.deepEqual(toStreet(front, { x: 0, z: 1 }), [0, 1], `${front} → south street`);
    assert.deepEqual(toStreet(front, { x: -1, z: 0 }), [-1, 0], `${front} → west street`);
  }
});

test('kit kind and surfaces follow the plan style', () => {
  assert.equal(kindFor(STYLE.house, 7), 'house');
  assert.equal(kindFor(STYLE.glass, 40), 'tower');
  assert.equal(kindFor(STYLE.office, 90), 'tower');
  assert.equal(kindFor(STYLE.brick, 20), 'midrise');
  const rng = new RNG(1);
  // Clean stylised palettes: flat colours, no texture layers.
  const lum = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  const sat = (c) => Math.max(...c) - Math.min(...c);
  for (let i = 0; i < 20; i++) {
    const brick = paletteFor(STYLE.brick, rng).wall;
    assert.ok(brick[0] > brick[1] && brick[1] > brick[2], 'brick reads terracotta');
    const house = paletteFor(STYLE.house, rng);
    assert.ok(lum(house.wall) > 0.4, 'houses are light pastels');
    assert.equal(house.windows, false);
    const ware = paletteFor(STYLE.warehouse, rng);
    assert.ok(sat(ware.wall) < 0.16, 'warehouses are muted');
    const office = paletteFor(STYLE.office, rng);
    assert.equal(office.windows, true);
    for (const c of [brick, house.wall, ware.wall, office.wall]) for (const v of c) assert.ok(v >= 0 && v <= 1);
  }
  assert.deepEqual(paletteFor(STYLE.glass, new RNG(5)), paletteFor(STYLE.glass, new RNG(5)), 'deterministic');
});

test('pickModel prefers matching proportions and is deterministic', () => {
  const models = [{ id: 'tall', size: [1, 5, 1] }, { id: 'wide', size: [3, 1, 2] }, { id: 'cube', size: [1, 1, 1] }];
  assert.equal(pickModel(models, 20, 20, 100, new RNG(3)).id, 'tall');
  assert.equal(pickModel(models, 40, 30, 10, new RNG(3)).id, 'wide');
  assert.equal(pickModel(models, 20, 20, 30, new RNG(9)).id, pickModel(models, 20, 20, 30, new RNG(9)).id);
});
