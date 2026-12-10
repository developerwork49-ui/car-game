// Cinematic title sequence: slow dolly shots around the city that cut every
// few seconds, ending on the player's car. Traffic is repopulated around each
// shot so the city always looks alive.
import * as THREE from 'three';
import { ridgeRoad } from '../world/hillroad.js';

const SHOTS = [
  // Low tracking shot down Coast Boulevard into the sunset, palms streaming by.
  { dur: 9, from: [560, 4.5, 286], to: [380, 4.5, 286], look: [100, 9, 300], focus: [470, 280] },
  // Aerial drift over the downtown towers.
  { dur: 9, from: [-180, 85, 60], to: [-60, 95, -10], look: [40, 40, -160], focus: [52, -95] },
  // Above Meridian Plaza, looking up the avenue toward the hills.
  { dur: 8, from: [10, 14, 40], to: [22, 18, -20], look: [30, 30, -500], focus: [-30, -85] },
  // The overlook: the whole bay.
  { dur: 9, overlook: true, focus: [165, -657] },
  // Finally, the player's car.
  { dur: 10, car: true },
];

export class TitleShots {
  constructor(camera) {
    this.camera = camera;
    this.i = -1;
    this.t = 0;
    this.a = new THREE.Vector3();
    this.b = new THREE.Vector3();
    this.l = new THREE.Vector3();
  }

  reset() {
    this.i = -1;
    this.t = 0;
  }

  /**
   * @returns {{cut:boolean, focus:{x:number,z:number}|null, car:boolean}}
   */
  update(dt) {
    this.t -= dt;
    let cut = false;
    if (this.t <= 0) {
      this.i = (this.i + 1) % SHOTS.length;
      const s = SHOTS[this.i];
      this.t = s.dur;
      this.dur = s.dur;
      cut = true;
      if (s.overlook) {
        const o = ridgeRoad.overlook;
        this.a.set(o.x + 4, o.y + 3, o.z + 10);
        this.b.set(o.x + 14, o.y + 4, o.z + 16);
        this.l.set(170, 10, -280);
      } else if (!s.car) {
        this.a.set(...s.from);
        this.b.set(...s.to);
        this.l.set(...s.look);
      }
    }
    const s = SHOTS[this.i];
    if (!s.car) {
      const k = 1 - this.t / this.dur;
      const e = k * k * (3 - 2 * k) * 0.6 + k * 0.4; // gentle ease
      this.camera.position.lerpVectors(this.a, this.b, e);
      this.camera.lookAt(this.l);
      if (this.camera.fov !== 50) {
        this.camera.fov = 50;
        this.camera.updateProjectionMatrix();
      }
    }
    return { cut, focus: s.focus ? { x: s.focus[0], z: s.focus[1] } : null, car: !!s.car };
  }
}
