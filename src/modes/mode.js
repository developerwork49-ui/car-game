// Base class for the dashboard's track modes (Phase 2): each mode owns a
// separate little world - its own ground, collision, scenery and scoring -
// that replaces the city while it runs (see Game.enterTrack in main.js).
import * as THREE from 'three';
import { CollisionWorld } from '../world/collision.js';
import { NitroPickups } from '../gameplay/pickups.js';
import { RampField } from '../gameplay/ramps.js';
import { disposeGroup } from './track.js';

export class TrackMode {
  /**
   * @param {object} game the Game (null in unit tests)
   * @param {object} opts lobby options (e.g. { density })
   */
  constructor(game, opts = {}) {
    this.game = game;
    this.opts = opts;
    this.group = new THREE.Group();
    this.group.name = 'track';
    this.pickups = new NitroPickups(48);
    this.group.add(this.pickups.group);
    this.ramps = new RampField();
    this.group.add(this.ramps.group);
    this.collision = new CollisionWorld([], []);
    this.time = 0;
    this.cash = 0;
    this.finished = false;
    this.spawn = { x: 0, z: 0, yaw: 0 };
    // Physics hooks used by PlayerCar.update (see world param).
    const mode = this;
    this.world = {
      get collision() { return mode.collision; },
      ground: this.groundApi(),
      dynamic: (ph) => mode.collide(ph),
    };
  }

  /** Ground interface for the player car: heightAt, typeAt, jumps, roughness. */
  groundApi() {
    const mode = this;
    return {
      jumps: true,
      heightAt: (x, z) => mode.heightAt(x, z),
      typeAt: (x, z) => mode.typeAt(x, z),
      roughness: (x, z) => mode.roughness(x, z),
    };
  }

  heightAt() { return 0; }
  typeAt() { return 0; }
  roughness() { return 0; }
  /** Per physics step dynamic collisions (traffic, rails); returns impact m/s. */
  collide() { return 0; }
  async build() {}
  /** Called when the run (re)starts: reset state, return the spawn. */
  start() { return this.spawn; }
  /** @param {{p, player, ev, boosting, dt}} ctx */
  update() {}
  /** HTML for the HUD mode panel (refreshed at 4 Hz). */
  panel() { return ''; }
  /** Result screen data: {title, rows:[[label, value]], cash, record, big?} */
  result() { return { title: 'Run complete', rows: [], cash: Math.round(this.cash) }; }

  dispose() {
    disposeGroup(this.group);
  }
}

/** Format seconds as m:ss.t */
export function fmtTime(t) {
  if (!Number.isFinite(t)) return '—';
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return `${m}:${s < 10 ? '0' : ''}${s.toFixed(1)}`;
}
