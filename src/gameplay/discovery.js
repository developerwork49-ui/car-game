// Exploration and style: scenic "postcard" spots to discover, plus drift and
// near-miss combos that reward expressive driving during free roam.
import { clamp } from '../core/rng.js';

export const POSTCARDS = [
  { id: 'plaza', name: 'Meridian Plaza', x: -30, z: -85, r: 30, text: 'The fountain at the heart of Downtown Solace, ringed by glass towers.' },
  { id: 'pond', name: 'Greenway Pond', x: 290, z: -370, r: 40, text: 'Joggers, ducks and the best shade in the city.' },
  { id: 'lifeguard', name: 'Lifeguard Point', x: 330, z: 330, r: 30, text: 'Where Sunset Beach meets the Pacific swell.' },
  { id: 'cranes', name: 'The Iron Giants', x: -640, z: 345, r: 35, text: 'Old Harbor\'s gantry cranes, still working through the night.' },
  { id: 'foundry', name: 'Foundry Row', x: -560, z: -310, r: 35, text: 'Brick chimneys from the city\'s industrial past.' },
  { id: 'overlook', name: 'Solace Overlook', x: 40, z: -1062, r: 22, text: 'Top of Ridge Drive. The whole bay at your feet - worth every hairpin.' },
  { id: 'eastgate', name: 'Eastgate Sunrise', x: 690, z: -250, r: 35, text: 'First light in Solace Bay lands right here.' },
  { id: 'lighthouse', name: 'Lighthouse View', x: -780, z: 250, r: 35, text: 'Across the bay, the old lighthouse keeps watch.' },
  { id: 'canyon', name: 'Downtown Canyon', x: 30, z: -195, r: 25, text: 'Meridian Avenue between the tallest towers in town.' },
  { id: 'hillcrest', name: 'Hillcrest Lane', x: -150, z: -500, r: 30, text: 'Quiet streets and porch lights.' },
  { id: 'sandpiper', name: 'Sandpiper Corner', x: 540, z: 190, r: 25, text: 'Neon, palm trees and the smell of the sea.' },
  { id: 'straight', name: 'The Long Straight', x: -150, z: 300, r: 30, text: 'Coast Boulevard: two kilometres of sea breeze.' },
];

// Speed traps on the long straights: personal records pay out.
export const SPEED_TRAPS = [
  { id: 'coast', name: 'Coast Boulevard', x: -150, z: 300 },
  { id: 'meridian', name: 'Meridian Avenue', x: 30, z: -440 },
  { id: 'ridge', name: 'Ridge Parkway', x: 330, z: -640 },
  { id: 'eastgate', name: 'Eastgate Avenue', x: 690, z: 20 },
  { id: 'harbor', name: 'Harbor Road', x: -750, z: -200 },
  { id: 'central', name: 'Central Boulevard', x: -420, z: -140 },
];

export class SpeedTraps {
  constructor(save) {
    this.save = save;
    if (!save.traps) save.traps = {};
    this.cool = {};
  }

  // Returns {trap, kmh, record, best, cash} when the player passes one.
  check(p, dt) {
    for (const t of SPEED_TRAPS) {
      this.cool[t.id] = Math.max(0, (this.cool[t.id] || 0) - dt);
      if (this.cool[t.id] > 0) continue;
      if (Math.hypot(p.x - t.x, p.z - t.z) > 9) continue;
      const kmh = Math.round(p.speed * 3.6);
      this.cool[t.id] = 6;
      if (kmh < 60) return null;
      const best = this.save.traps[t.id] || 0;
      const record = kmh > best;
      if (record) this.save.traps[t.id] = kmh;
      const cash = record ? Math.round((kmh - Math.max(best, 60)) * 4 + 50) : 0;
      return { trap: t, kmh, record, best, cash };
    }
    return null;
  }
}

export class Discovery {
  constructor(save) {
    this.save = save;
    this.found = new Set(save.postcards || []);
  }

  check(x, z) {
    for (const p of POSTCARDS) {
      if (this.found.has(p.id)) continue;
      if (Math.hypot(x - p.x, z - p.z) < p.r) {
        this.found.add(p.id);
        this.save.postcards = [...this.found];
        return p;
      }
    }
    return null;
  }

  get count() {
    return this.found.size;
  }
}

export class Style {
  constructor() {
    this.drift = 0;
    this.driftTimer = 0;
    this.driftActive = false;
    this.combo = 0;
    this.passed = new WeakMap();
    this.events = [];
  }

  // Returns a list of reward events for this frame.
  update(dt, p, traffic, impact) {
    this.events.length = 0;
    // ---- drift ----
    const lat = Math.abs(p.lateralSpeed);
    const drifting = p.speed > 9 && lat > 2.6 && p.forwardSpeed > 0;
    if (impact > 2 && this.driftActive) {
      this.events.push({ type: 'driftFail' });
      this.drift = 0;
      this.driftActive = false;
    }
    if (drifting) {
      this.driftActive = true;
      this.driftTimer = 0.7;
      this.drift += dt * lat * p.speed * 0.9;
    } else if (this.driftActive) {
      this.driftTimer -= dt;
      if (this.driftTimer <= 0) {
        this.driftActive = false;
        if (this.drift > 40) {
          const cash = Math.round(clamp(this.drift * 0.25, 10, 600));
          this.events.push({ type: 'drift', points: Math.round(this.drift), cash });
        }
        this.drift = 0;
      }
    }
    // ---- near misses with traffic ----
    if (traffic && p.speed > 13 && impact < 0.5) {
      for (const a of traffic.agents) {
        if (a.knocked) continue;
        const dx = a.body.x - p.x;
        const dz = a.body.z - p.z;
        const d = Math.hypot(dx, dz);
        if (d > 7) continue;
        // Lateral clearance between the two bodies, measured across our heading.
        const fx = -Math.sin(p.yaw);
        const fz = -Math.cos(p.yaw);
        const along = dx * fx + dz * fz;
        const across = Math.abs(dx * -fz + dz * fx) - p.halfW - a.halfW;
        const last = this.passed.get(a) || 0;
        if (Math.abs(along) < 1.5 && across > 0 && across < 0.9 && performance.now() - last > 4000) {
          this.passed.set(a, performance.now());
          this.events.push({ type: 'nearMiss', cash: 30 });
        }
      }
    }
    return this.events;
  }
}
