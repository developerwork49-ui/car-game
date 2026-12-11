// Assembles the whole city. Construction is split into steps so the loading
// screen can update between them (keeps the UI responsive on slow phones).
import { buildLayout } from './layout.js';
import { buildCityPlan } from './cityPlan.js';
import { Ground } from './ground.js';
import { CollisionWorld } from './collision.js';
import { Environment } from './environment.js';
import { buildRoads } from './roads.js';
import { buildBuildings } from './buildings.js';
import { buildProps } from './props.js';
import { buildRidge } from './ridgeMesh.js';
import { WORLD_SEED } from '../config.js';

export class World {
  constructor(scene, renderer, quality, assets = null) {
    this.assets = assets;
    this.scene = scene;
    this.renderer = renderer;
    this.quality = quality;
  }

  // Returns a list of [label, fn] build steps.
  steps() {
    return [
      ['Surveying the bay', () => {
        this.layout = buildLayout();
        this.plan = buildCityPlan(this.layout, WORLD_SEED);
      }],
      ['Paving the streets', () => {
        this.ground = new Ground(this.layout);
        for (const p of this.plan.props.ponds) this.ground.addPond(p);
        this.collision = new CollisionWorld(this.plan.colliders, this.plan.circles);
        this.env = new Environment(this.scene, this.renderer, this.quality);
        this.scene.add(buildRoads(this.layout, this.quality, this.plan));
      }],
      ['Raising the skyline', () => {
        this.scene.add(buildBuildings(this.plan, this.quality));
      }],
      ['Planting palms', () => {
        this.scene.add(buildProps(this.plan, this.quality));
        this.scene.add(buildRidge(this.quality));
      }],
    ];
  }
}
