// Driving jobs: taxi fares, parcel rush deliveries, precision parking and
// street sprints. Each job is a small state machine fed with player telemetry.
import { PAY_SCALE } from './economy.js';
import { RNG, clamp } from '../core/rng.js';
import { routeLength } from './route.js';
import { districtAt, DISTRICTS } from '../world/layout.js';

export const JOB_TYPES = {
  taxi: { label: 'Taxi Fare', icon: 'T', color: '#ffcf4a' },
  delivery: { label: 'Parcel Rush', icon: 'P', color: '#6fd3ff' },
  parking: { label: 'Precision Park', icon: 'P', color: '#7be08f' },
  sprint: { label: 'Street Sprint', icon: 'S', color: '#ff6a5c' },
};

const NAMES = ['Maya', 'Theo', 'Priya', 'Jonah', 'Lena', 'Omar', 'Rosa', 'Kenji', 'Ines', 'Malik', 'Clara', 'Dev', 'Noor', 'Felix', 'Ada', 'Hugo'];
const PLACES = {
  downtown: ['the Meridian Tower', 'City Hall', 'the stock exchange', 'a rooftop bar'],
  midtown: ['the old cinema', 'a ramen shop', 'the record store', 'the gym'],
  hillcrest: ['my sister\'s place', 'home, finally', 'a garden party'],
  eastside: ['the farmers market', 'my apartment', 'the vet'],
  park: ['the bandstand', 'the pond'],
  industrial: ['the night shift', 'the foundry gallery'],
  harbor: ['the fish market', 'the ferry office', 'the dry dock'],
  strip: ['the Pastel Hotel', 'a beach club', 'the arcade'],
  beach: ['the surf shack'],
  outskirts: ['the hills'],
};

const COMMENTS = {
  hardBrake: ['Whoa, easy on the brakes!', 'My coffee!', 'Are we stopping or crashing?'],
  hardTurn: ['I\'m not a fan of roller coasters.', 'Gentle on the corners, please!', 'Hold on to your hats...'],
  crash: ['Hey! Watch the road!', 'That\'s coming out of your tip.', 'Was that... a car?'],
  curb: ['That was a curb, right?', 'Bumpy ride.'],
  smooth: ['Smooth driving. Nice.', 'You\'re good at this.', 'Lovely evening for a drive.'],
  speeding: ['I\'m not in THAT much of a hurry!', 'This isn\'t a race!'],
  red: ['Pretty sure that was red.', 'Lights mean something, you know.'],
};

export class Jobs {
  constructor(layout, lanes, plan, rng = new RNG(2026)) {
    this.layout = layout;
    this.lanes = lanes; // lane graph
    this.plan = plan;
    this.rng = rng;
    this.offers = [];
    this.active = null;
    this.listeners = [];
  }

  on(fn) {
    this.listeners.push(fn);
  }

  emit(ev) {
    for (const fn of this.listeners) fn(ev);
  }

  // A random curbside point on an outer lane.
  curbPoint(minFromX, minFromZ, minD, maxD) {
    for (let tries = 0; tries < 200; tries++) {
      const lane = this.rng.pick(this.lanes.lanes);
      if (lane.k !== lane.lanes - 1 || lane.path.len < 40) continue;
      const s = this.rng.float(14, lane.path.len - 16);
      const p = lane.path.sample(s, {});
      const d = Math.hypot(p.x - minFromX, p.z - minFromZ);
      if (d < minD || d > maxD) continue;
      return { x: p.x, z: p.z, yaw: Math.atan2(-p.dx, -p.dz), lane: lane.id, district: districtAt(p.x, p.z) };
    }
    return null;
  }

  // Generate a fresh set of offers around the player.
  refreshOffers(px, pz) {
    this.offers = [];
    const kinds = ['taxi', 'delivery', 'parking', 'sprint'];
    for (const kind of kinds) {
      const start = kind === 'parking' ? this.parkingStart(px, pz) : this.curbPoint(px, pz, 60, 420);
      if (!start) continue;
      const offer = this.makeOffer(kind, start);
      if (this.valid(offer)) this.offers.push(offer);
    }
    this.emit({ type: 'offers' });
  }

  parkingStart(px, pz) {
    // Entrance marker at the lot centre-ish.
    const lots = new Map();
    for (const b of this.plan.bays) {
      if (!lots.has(b.lot)) lots.set(b.lot, []);
      lots.get(b.lot).push(b);
    }
    const ids = [...lots.keys()];
    const lot = this.rng.pick(ids);
    const blk = this.layout.blocks[lot];
    const free = lots.get(lot).filter((b) => !b.occupied);
    if (!free.length) return null;
    const x = (blk.x0 + blk.x1) / 2;
    const z = blk.z1 + 1;
    void px;
    void pz;
    return { x, z, yaw: 0, lot, bays: free, district: districtAt(x, z) };
  }

  // Random placement can occasionally fail; never offer an incomplete job.
  valid(o) {
    if (o.kind === 'taxi') return !!o.dest;
    if (o.kind === 'delivery') return o.stops.length > 0;
    if (o.kind === 'parking') return !!o.bay;
    if (o.kind === 'sprint') return o.gates.length >= 3;
    return false;
  }

  makeOffer(kind, start) {
    const r = this.rng;
    const offer = { kind, start, id: Math.floor(r.next() * 1e9) };
    if (kind === 'taxi') {
      const dest = this.curbPoint(start.x, start.z, 350, 1100);
      offer.dest = dest;
      offer.name = r.pick(NAMES);
      offer.place = r.pick(PLACES[dest ? dest.district : 'downtown'] || PLACES.downtown);
      offer.pay = dest ? Math.round(150 + Math.hypot(dest.x - start.x, dest.z - start.z) * 0.75) : 300;
      offer.title = `${offer.name} needs a ride`;
      offer.desc = `Pick up ${offer.name} in ${DISTRICTS[start.district].name}. Smooth driving earns a bigger tip.`;
      if (r.chance(0.3)) {
        // VIP fare: double pay, but they cancel if the ride gets rough.
        offer.vip = true;
        offer.pay *= 2;
        offer.title = `VIP: ${offer.name}`;
        offer.desc = `A very important client. Double fare, but keep comfort above 55% or they walk.`;
      }
    } else if (kind === 'delivery') {
      const stops = [];
      let from = start;
      const n = r.int(2, 3);
      for (let i = 0; i < n; i++) {
        const s = this.curbPoint(from.x, from.z, 220, 600);
        if (s) {
          stops.push(s);
          from = s;
        }
      }
      offer.stops = stops;
      offer.pay = 250 + stops.length * 220;
      offer.title = `${stops.length} parcels, fragile`;
      offer.desc = 'Deliver every parcel before time runs out. Crashes damage the cargo.';
    } else if (kind === 'parking') {
      const bay = r.pick(start.bays);
      offer.bay = bay;
      offer.pay = 300;
      offer.title = 'Precision park';
      offer.desc = 'Reverse or drive into the marked bay without touching other cars. Be quick for a medal.';
    } else if (kind === 'sprint') {
      offer.gates = this.sprintGates(start);
      const len = routeLength(offer.gates);
      offer.gold = Math.round(len / 21 + offer.gates.length * 0.8);
      offer.silver = Math.round(offer.gold * 1.2);
      offer.bronze = Math.round(offer.gold * 1.45);
      offer.pay = Math.round(300 + len * 0.45);
      offer.title = `${(len / 1000).toFixed(1)} km street sprint`;
      offer.desc = `Hit every checkpoint. Gold under ${offer.gold}s.`;
    }
    // Economy balance (see economy.js): offers show what they really pay.
    offer.pay = Math.round(offer.pay * PAY_SCALE);
    return offer;
  }

  // Random walk along the road graph without revisiting nodes.
  sprintGates(start) {
    const { nodes, edges } = this.layout;
    let best = null;
    let bestD = Infinity;
    for (const n of nodes) {
      const d = Math.hypot(n.x - start.x, n.z - start.z);
      if (d < bestD) {
        bestD = d;
        best = n;
      }
    }
    const gates = [{ x: start.x, z: start.z }];
    const seen = new Set([best.id]);
    let cur = best;
    gates.push({ x: cur.x, z: cur.z });
    let prevDir = null;
    for (let i = 0; i < 9; i++) {
      const opts = cur.edges.map((eid) => edges[eid]).map((e) => nodes[e.a === cur.id ? e.b : e.a]).filter((n) => !seen.has(n.id));
      if (!opts.length) break;
      // Prefer continuing straight for flowing routes.
      let next = this.rng.pick(opts);
      if (prevDir && this.rng.chance(0.55)) {
        const straight = opts.find((n) => Math.abs((n.x - cur.x) * prevDir.z - (n.z - cur.z) * prevDir.x) < 1);
        if (straight) next = straight;
      }
      prevDir = { x: Math.sign(next.x - cur.x), z: Math.sign(next.z - cur.z) };
      seen.add(next.id);
      cur = next;
      gates.push({ x: cur.x, z: cur.z });
    }
    return gates.slice(1);
  }

  start(offer, player) {
    const job = { offer, kind: offer.kind, t: 0, phase: 0, done: false, comfort: 100, cargo: 100, log: [], msgCooldown: 0 };
    if (offer.kind === 'taxi') {
      job.target = offer.start;
      job.label = `Pick up ${offer.name}`;
      job.timeLimit = null;
    } else if (offer.kind === 'delivery') {
      job.stopIndex = 0;
      job.target = offer.stops[0];
      job.timeLimit = Math.round(routeLength([offer.start, ...offer.stops]) / 9 + 25);
      job.timeLeft = job.timeLimit;
      job.label = `Deliver parcel 1 of ${offer.stops.length}`;
    } else if (offer.kind === 'parking') {
      job.target = offer.bay;
      job.timeLeft = 75;
      job.label = 'Park in the marked bay';
      job.hold = 0;
    } else if (offer.kind === 'sprint') {
      job.gate = 0;
      job.target = offer.gates[0];
      job.label = `Checkpoint 1 of ${offer.gates.length}`;
      job.timeLeft = offer.bronze + 10;
    }
    this.active = job;
    this.offers = this.offers.filter((o) => o !== offer);
    this.emit({ type: 'start', job });
    void player;
    return job;
  }

  cancel() {
    if (!this.active) return;
    const job = this.active;
    this.active = null;
    this.emit({ type: 'cancel', job });
  }

  say(job, kind) {
    if (job.msgCooldown > 0) return;
    job.msgCooldown = 4;
    this.emit({ type: 'say', text: this.rng.pick(COMMENTS[kind]), who: job.offer.name });
  }

  /**
   * @param {number} dt
   * @param {object} p VehiclePhysics
   * @param {object} ev {impact, curb, ranRed}
   */
  update(dt, p, ev) {
    const job = this.active;
    if (!job) return;
    job.t += dt;
    job.msgCooldown -= dt;
    const tgt = job.target;
    const dist = Math.hypot(p.x - tgt.x, p.z - tgt.z);
    job.dist = dist;
    if (job.timeLeft !== undefined) {
      job.timeLeft -= dt;
      if (job.timeLeft <= 0) return this.finish(false, 'Out of time');
    }
    const slow = p.speed < 1.6;
    switch (job.kind) {
      case 'taxi': {
        if (job.phase === 0) {
          if (dist < 7 && slow) {
            job.phase = 1;
            job.target = job.offer.dest;
            job.label = `Drive ${job.offer.name} to ${job.offer.place}`;
            job.pickupT = job.t;
            this.emit({ type: 'pickup', job });
          }
        } else {
          // Passenger comfort.
          const ax = Math.abs(p.ax);
          const ay = Math.abs(p.ay);
          if (p.ax < -7.5) {
            job.comfort -= dt * 18;
            this.say(job, 'hardBrake');
          }
          if (ay > 6.5) {
            job.comfort -= dt * 14;
            this.say(job, 'hardTurn');
          }
          if (p.speed > 24) {
            job.comfort -= dt * 4;
            this.say(job, 'speeding');
          }
          if (ev.impact > 2) {
            job.comfort -= 12 + ev.impact;
            this.say(job, 'crash');
          }
          if (ev.curb > 1.5) {
            job.comfort -= 3;
            this.say(job, 'curb');
          }
          if (ev.ranRed) {
            job.comfort -= 8;
            this.say(job, 'red');
          }
          if (ax < 2 && ay < 2 && p.speed > 8 && Math.random() < dt * 0.02) this.say(job, 'smooth');
          job.comfort = clamp(job.comfort, 0, 100);
          if (job.offer.vip && job.comfort < 55) return this.finish(false, `${job.offer.name} got out in disgust`);
          if (dist < 7 && slow) {
            const tip = Math.round(job.offer.pay * 0.6 * (job.comfort / 100) ** 1.5);
            return this.finish(true, `${job.offer.name} paid the fare`, job.offer.pay + tip, { tip, comfort: Math.round(job.comfort) });
          }
        }
        break;
      }
      case 'delivery': {
        if (ev.impact > 2) {
          job.cargo -= 8 + ev.impact * 1.5;
          if (job.cargo <= 0) return this.finish(false, 'The cargo is ruined');
          this.emit({ type: 'toast', text: `Cargo damaged ${Math.max(0, Math.round(job.cargo))}%`, tone: 'bad' });
        }
        if (dist < 8 && slow) {
          job.stopIndex++;
          this.emit({ type: 'checkpoint', job });
          if (job.stopIndex >= job.offer.stops.length) {
            const bonus = Math.round(job.timeLeft * 4 * (job.cargo / 100) * PAY_SCALE);
            return this.finish(true, 'All parcels delivered', job.offer.pay + bonus, { bonus, cargo: Math.round(job.cargo) });
          }
          job.target = job.offer.stops[job.stopIndex];
          job.label = `Deliver parcel ${job.stopIndex + 1} of ${job.offer.stops.length}`;
          job.timeLeft += 15;
        }
        break;
      }
      case 'parking': {
        if (ev.impact > 1.2) return this.finish(false, 'You touched another car');
        const bay = job.offer.bay;
        // Car centre relative to the bay, heading either way into it.
        const dx = p.x - bay.x;
        const dz = p.z - bay.z;
        const yawErr = Math.abs(Math.sin(p.yaw - bay.yaw));
        const aligned = Math.abs(dx) < 0.55 && Math.abs(dz) < 0.9 && yawErr < 0.16;
        job.aligned = aligned;
        job.precision = clamp(1 - (Math.abs(dx) / 0.55 + Math.abs(dz) / 0.9 + yawErr / 0.16) / 3, 0, 1);
        if (aligned && p.speed < 0.3) {
          job.hold += dt;
          if (job.hold > 1.2) {
            const used = 75 - job.timeLeft;
            const medal = used < 20 ? 'gold' : used < 35 ? 'silver' : 'bronze';
            const pay = job.offer.pay + Math.round(({ gold: 300, silver: 150, bronze: 50 }[medal] + job.precision * 100) * PAY_SCALE);
            return this.finish(true, `Parked in ${used.toFixed(1)}s`, pay, { medal });
          }
        } else job.hold = 0;
        break;
      }
      case 'sprint': {
        if (dist < 11) {
          job.gate++;
          this.emit({ type: 'checkpoint', job });
          if (job.gate >= job.offer.gates.length) {
            const tm = job.t;
            const o = job.offer;
            const medal = tm <= o.gold ? 'gold' : tm <= o.silver ? 'silver' : tm <= o.bronze ? 'bronze' : null;
            if (!medal) return this.finish(false, `Too slow: ${tm.toFixed(1)}s`);
            const pay = Math.round(o.pay * { gold: 1.6, silver: 1.2, bronze: 1 }[medal]);
            return this.finish(true, `Finished in ${tm.toFixed(1)}s`, pay, { medal });
          }
          job.target = job.offer.gates[job.gate];
          job.label = `Checkpoint ${job.gate + 1} of ${job.offer.gates.length}`;
        }
        break;
      }
      default:
        break;
    }
    return null;
  }

  finish(success, text, pay = 0, extra = {}) {
    const job = this.active;
    this.active = null;
    const result = { success, text, pay, job, ...extra };
    this.emit({ type: 'finish', result });
    return result;
  }
}
