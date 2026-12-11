// Economy balance: what missions pay and how long the garage takes to fill.
//
// Target (1.2): a player doing missions can buy every car in roughly an hour
// of play, and the first upgrade within a few minutes. The estimator below is
// what the unit test checks the prices and pay against.

/** Multiplier applied to every job's pay (offers show the scaled amount). */
export const PAY_SCALE = 1.6;

/** Typical in-city pace and per-job overhead used by the estimator. */
export const PLAY_MODEL = {
  cityKmh: 38, // average speed incl. junctions and traffic
  approachM: 260, // drive from wherever you are to the job's start beacon
  overheadS: 25, // menus, pickup/drop-off stops, the occasional mistake
  successRate: 0.85, // share of jobs completed
  comfort: 75, // typical taxi comfort %
};

/**
 * Expected cash and time for one offer (pure; used by tests).
 * @param {object} o job offer from Jobs.makeOffer
 * @returns {{cash:number, seconds:number}}
 */
export function expectedJob(o, model = PLAY_MODEL) {
  const v = model.cityKmh / 3.6;
  let dist = model.approachM;
  let cash = o.pay;
  if (o.kind === 'taxi') {
    dist += o.dest ? Math.hypot(o.dest.x - o.start.x, o.dest.z - o.start.z) * 1.3 : 600;
    cash += Math.round(o.pay * 0.6 * (model.comfort / 100) ** 1.5);
  } else if (o.kind === 'delivery') {
    let from = o.start;
    for (const s of o.stops) {
      dist += Math.hypot(s.x - from.x, s.z - from.z) * 1.3;
      from = s;
    }
    cash += Math.round(30 * 4 * 0.85 * PAY_SCALE); // ~30 s left, 85% cargo
  } else if (o.kind === 'parking') {
    dist += 60;
    cash += Math.round((150 + 70) * PAY_SCALE); // silver medal + 70% precision
  } else if (o.kind === 'sprint') {
    let len = 0;
    for (let i = 1; i < o.gates.length; i++) len += Math.hypot(o.gates[i].x - o.gates[i - 1].x, o.gates[i].z - o.gates[i - 1].z);
    dist += len;
    cash = Math.round(o.pay * 1.2); // silver
  }
  return { cash: cash * model.successRate, seconds: dist / v + model.overheadS };
}

/** Minutes of missions needed to afford all priced cars. */
export function minutesToUnlockAll(cars, cashPerMinute, startCash = 0) {
  const total = cars.reduce((s, c) => s + (c.price || 0), 0);
  return Math.max(0, total - startCash) / cashPerMinute;
}
