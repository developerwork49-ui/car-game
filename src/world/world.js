// Assembles the whole city. Construction is split into steps so the loading
// screen can update between them (keeps the UI responsive on slow phones).
import { upgradeSurfaces } from './surfaces.js';
import { buildLayout } from './layout.js';
import { buildCityPlan } from './cityPlan.js';
import { Ground } from './ground.js';
import { CollisionWorld } from './collision.js';
import { Environment } from './environment.js';
import { buildRoads } from './roads.js';
import { buildBuildings } from './buildings.js';
import { buildKitBuildings } from './kitBuildings.js';
import { LodManager, lodDistances } from './lod.js';
import { ChunkStreamer } from './streamer.js';
import { upgradeVegetation } from './vegetation.js';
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
        const roads = buildRoads(this.layout, this.quality, this.plan);
        this.roadMeshes = roads.userData.meshes;
        this.scene.add(roads);
      }],
      ['Raising the skyline', async () => {
        this.lod = new LodManager();
        let kit = null;
        try {
          kit = await buildKitBuildings(this.plan, this.layout, this.assets, this.quality);
        } catch (e) {
          if (this.assets) this.assets.fail('kit buildings', e);
        }
        if (!kit) {
          this.scene.add(buildBuildings(this.plan, this.quality));
          return;
        }
        this.kit = kit;
        this.scene.add(kit.group);
        // Untouched volumes (containers etc.) keep the 1.0 renderer.
        this.scene.add(buildBuildings(this.plan, this.quality, { boxes: kit.keptBoxes, roofs: kit.keptRoofs }));
        // Replaced lots: box impostors for the far distance, LOD-managed.
        const far = buildBuildings(this.plan, this.quality, { boxes: kit.replacedBoxes, roofs: kit.replacedRoofs, chunk: 160, lod: true });
        this.scene.add(far);
        const dist = lodDistances(this.quality);
        // Detailed chunks stream in and out of GPU memory around the camera.
        this.streamer = new ChunkStreamer(this.renderer, { pad: this.quality.streamPad || 100, uploadsPerFrame: 1 });
        for (const [key, ch] of kit.chunks) {
          const imp = far.userData.chunks.get(key) || null;
          this.lod.add({ x: ch.x, z: ch.z, r: ch.r }, [ch.meshes[0], ch.meshes[1], imp], dist);
          this.streamer.add({ x: ch.x, z: ch.z, r: ch.r }, [ch.meshes[0], ch.meshes[1]], [dist[0], dist[1]]);
        }
      }],
      ['Planting palms', async () => {
        const props = buildProps(this.plan, this.quality);
        this.propGroups = props.userData.propGroups;
        this.scene.add(props);
        try {
          this.vegetation = await upgradeVegetation(this, this.assets, this.quality);
        } catch (e) {
          if (this.assets) this.assets.fail('vegetation', e);
        }
        this.scene.add(buildRidge(this.quality));
      }],
      ['Texturing streets', async () => {
        this.surfaceCount = await upgradeSurfaces(this, this.assets);
      }],
    ];
  }
}
