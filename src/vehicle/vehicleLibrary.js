// Prepared CC0 vehicle models, loaded once during the loading screen.
// Builders in model.js consult this library and fall back to the procedural
// 1.0 cars when an asset is unavailable.
import { prepareVehicle } from './carAsset.js';

// Player car id → catalog model id (silhouette matches the car's class).
export const PLAYER_ASSET = {
  apex: 'sports_a', // flagship hypercar (wedge supercar body + hyper kit)
  pip: 'sedan_b', // compact hatch
  marlin: 'sedan_a', // touring sedan
  ridgeback: 'pickup', // pickup
  volt: 'suv', // electric SUV
  interceptor: 'police', // pursuit special (repaintable, light bar kept)
  bruiser: 'sports_c', // striped muscle car
  raider: 'pickup_armored', // armoured off-road truck
  havoc: 'sports_armored', // caged rally/drift build
  vesper: 'sports_b', // sports GT
};

// Body colour hue (degrees) for atlas models whose armour covers more area
// than their paint, so the garage colour lands on the bodywork.
export const PAINT_HUE = { raider: 190 };

// Traffic body type → catalog model id.
export const TRAFFIC_ASSET = {
  sedan: 'sedan_a',
  hatch: 'sedan_b',
  taxi: 'taxi',
  van: 'truck',
  pickup: 'pickup',
  ev: 'suv',
  coupe: 'sports_c',
  police: 'police',
};

export const vehicleLibrary = {
  player: new Map(), // car spec id → prepared vehicle
  traffic: new Map(), // traffic body → prepared vehicle (simplified LOD1)
  trafficNear: new Map(), // traffic body → prepared full-detail LOD0 (cars near the camera)
  loaded: false,
};

/**
 * @param {import('../assets/assets.js').Assets} assets
 * @param {Array} cars player car specs
 * @param {Array} trafficTypes TRAFFIC_TYPES
 */
export async function loadVehicleLibrary(assets, cars, trafficTypes) {
  if (!assets.available) return vehicleLibrary;
  const models = assets.catalog.models;
  const byCar = PLAYER_ASSET;
  const jobs = [];
  for (const spec of cars) {
    const id = byCar[spec.id];
    if (!id || !models[id]) continue;
    jobs.push(assets.model(id).then((scene) => {
      if (!scene) return;
      try {
        vehicleLibrary.player.set(spec.id, prepareVehicle(scene, { wheelbase: spec.dims.wheelbase, length: spec.dims.length, a: spec.a, b: spec.b, paintHue: PAINT_HUE[spec.id] ?? null }));
      } catch (e) {
        assets.fail(`prepare ${id}`, e);
      }
    }));
  }
  for (const t of trafficTypes) {
    const id = TRAFFIC_ASSET[t.body];
    if (!id || !models[id]) continue;
    // Traffic and parked cars use the simplified LOD1 mesh; the few cars
    // close to the camera swap to the full LOD0 model (no faceted look).
    jobs.push(assets.model(id, 1).then((scene) => {
      if (!scene) return;
      try {
        vehicleLibrary.traffic.set(t.body, prepareVehicle(scene, { wheelbase: t.dims.wheelbase, length: t.dims.length }));
      } catch (e) {
        assets.fail(`prepare ${id}`, e);
      }
    }));
    jobs.push(assets.model(id, 0).then((scene) => {
      if (!scene) return;
      try {
        vehicleLibrary.trafficNear.set(t.body, prepareVehicle(scene, { wheelbase: t.dims.wheelbase, length: t.dims.length }));
      } catch (e) {
        assets.fail(`prepare ${id} near`, e);
      }
    }));
  }
  await Promise.all(jobs);
  vehicleLibrary.loaded = true;
  return vehicleLibrary;
}
