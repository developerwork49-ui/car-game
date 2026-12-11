import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildLayout } from '../src/world/layout.js';
import { buildCityPlan } from '../src/world/cityPlan.js';
import { buildLaneGraph } from '../src/traffic/lanes.js';
import { Jobs } from '../src/gameplay/jobs.js';
import { expectedJob, minutesToUnlockAll, PAY_SCALE } from '../src/gameplay/economy.js';
import { CARS, CAR_BY_ID } from '../src/vehicle/specs.js';
import { DEFAULT_SAVE, migrate } from '../src/core/save.js';
import { RNG } from '../src/core/rng.js';
import { WORLD_SEED } from '../src/config.js';

const layout = buildLayout();
const plan = buildCityPlan(layout, WORLD_SEED);
const graph = buildLaneGraph(layout);

// Sample a few hundred offers all over the city and estimate earnings.
function cashPerMinute() {
  const jobs = new Jobs(layout, graph, plan, new RNG(2026));
  let cash = 0;
  let secs = 0;
  const pts = [[210, 294], [0, 0], [-300, -200], [400, 100], [-500, 200], [250, -400]];
  for (let k = 0; k < 40; k++) {
    for (const [x, z] of pts) {
      jobs.refreshOffers(x, z);
      for (const o of jobs.offers) {
        const e = expectedJob(o);
        cash += e.cash;
        secs += e.seconds;
      }
    }
  }
  return cash / (secs / 60);
}

const perMin = cashPerMinute();
const money = (v) => 'USD ' + Math.round(v);

test('garage has 10 cars; car 1 is the 400 km/h flagship and the fastest', () => {
  assert.equal(CARS.length, 10);
  assert.equal(CARS[0].id, 'apex');
  assert.equal(Math.round(CARS[0].vmax * 3.6), 400);
  assert.ok(CARS[0].sound.hyper, 'flagship has its own engine voice');
  assert.equal(new Set(CARS.map((c) => c.id)).size, 10);
  assert.equal(new Set(CARS.map((c) => c.class)).size, 10, 'every car is a different class');
});

test('economy: every car can be bought in about an hour of missions', () => {
  const start = DEFAULT_SAVE.cash;
  const mins = minutesToUnlockAll(CARS, perMin, start);
  assert.ok(perMin > 350 && perMin < 1200, `missions pay ${money(perMin)} per minute`);
  assert.ok(mins >= 35 && mins <= 80, `unlock-all takes ~${mins.toFixed(0)} min of missions`);
  // The first upgrade is a few minutes away.
  const cheapest = Math.min(...CARS.filter((c) => c.price > 0).map((c) => c.price));
  assert.ok((cheapest - start) / perMin < 5, `first car after ${((cheapest - start) / perMin).toFixed(1)} min`);
  // No single car is a wall: at most ~12 minutes of missions for any one car.
  for (const c of CARS.filter((x) => x.price > 0)) assert.ok(c.price / perMin < 12, `${c.id}: ${(c.price / perMin).toFixed(1)} min`);
  assert.ok(PAY_SCALE >= 1);
});

test('prices rise with performance among purchasable cars', () => {
  assert.ok(CAR_BY_ID.vesper.price > CAR_BY_ID.marlin.price);
  assert.ok(CAR_BY_ID.havoc.price > CAR_BY_ID.ridgeback.price);
});

test('save migration hands existing players the flagship once', () => {
  const old = { cash: 9000, owned: ['pip', 'marlin'], car: 'marlin', colors: { pip: 0, marlin: 2 } };
  const m = migrate(JSON.parse(JSON.stringify(old)));
  assert.ok(m.owned.includes('apex') && m.owned.includes('marlin'));
  assert.equal(m.car, 'apex');
  assert.equal(m.cash, 9000, 'cash untouched');
  m.car = 'marlin';
  assert.equal(migrate(m).car, 'marlin', 'only once');
});

test('economy report', () => {
  const mins = minutesToUnlockAll(CARS, perMin, DEFAULT_SAVE.cash);
  console.log(`# economy: ${money(perMin)}/min of missions, all cars in ~${mins.toFixed(0)} min`);
});

test('dashboard lists the 6 game modes, all playable; the 4 track modes have lobbies', async () => {
  const { GAME_MODES } = await import('../src/ui/menus.js');
  const { TRACK_MODES } = await import('../src/modes/registry.js');
  assert.deepEqual(GAME_MODES.map((m) => m.name), ['Highway', 'Offroad Track', 'Drift Cuts', 'Speed Test', 'Parking', 'Mission']);
  assert.ok(GAME_MODES.every((m) => m.ready), 'nothing says Coming soon any more');
  assert.deepEqual(GAME_MODES.filter((m) => m.track).map((m) => m.id), ['highway', 'offroad', 'drift', 'speed']);
  for (const m of GAME_MODES.filter((x) => x.track)) {
    assert.ok(TRACK_MODES[m.id], `${m.id} has a mode`);
    assert.ok(m.rules.length >= 3, `${m.id} lobby rules`);
  }
  for (const m of GAME_MODES) assert.ok(m.icon.startsWith('<svg') && m.desc && m.long, `${m.id} has icon and copy`);
});
