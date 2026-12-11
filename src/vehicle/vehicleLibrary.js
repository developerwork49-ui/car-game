// Prepared CC0 vehicle models, loaded once during the loading screen.
// Builders in model.js consult this library and fall back to the procedural
// 1.0 cars when an asset is unavailable.
import { prepareVehicle } from './carAsset.js';

// Traffic body type → catalog model id.
export const TRAFFIC_ASSET = {
  sedan: 'sedan_a',
  hatch: 'sedan_b',
  taxi: 'taxi',
  van: 'truck',
  pickup: 'pickup',
  ev: 'sports_b',
  coupe: 'sports_c',
  police: 'police',
};

export const vehicleLibrary = {
  player: new Map(), // car spec id → prepared vehicle
  traffic: new Map(), // traffic body → prepared vehicle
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
  const byCar = {};
  for (const m of Object.values(models)) if (m.car) byCar[m.car] = m.id;
  const jobs = [];
  for (const spec of cars) {
    const id = byCar[spec.id];
    if (!id) continue;
    jobs.push(assets.model(id).then((scene) => {
      if (!scene) return;
      try {
        vehicleLibrary.player.set(spec.id, prepareVehicle(scene, { wheelbase: spec.dims.wheelbase, length: spec.dims.length, a: spec.a, b: spec.b }));
      } catch (e) {
        assets.fail(`prepare ${id}`, e);
      }
    }));
  }
  for (const t of trafficTypes) {
    const id = TRAFFIC_ASSET[t.body];
    if (!id || !models[id]) continue;
    // Traffic and parked cars use the simplified LOD1 mesh.
    jobs.push(assets.model(id, 1).then((scene) => {
      if (!scene) return;
      try {
        vehicleLibrary.traffic.set(t.body, prepareVehicle(scene, { wheelbase: t.dims.wheelbase, length: t.dims.length }));
      } catch (e) {
        assets.fail(`prepare ${id}`, e);
      }
    }));
  }
  await Promise.all(jobs);
  vehicleLibrary.loaded = true;
  return vehicleLibrary;
}
