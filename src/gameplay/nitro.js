// Nitro booster: a tank that burns while the button is held and refills
// slowly by itself, faster with stylish driving (drifts, near misses).
//
// Pure logic (no rendering) so it is unit-tested; main.js wires it to the
// NITRO button / Shift key, the physics thrust, flames, speed lines and sound.

export const NITRO = {
  burnSeconds: 4, // full tank lasts this long
  rechargeSeconds: 22, // empty to full when not boosting
  restartAt: 0.15, // an empty tank needs this much before it fires again
  minSpeed: 1.5, // m/s; no boosting from a standstill burnout
};

export class Nitro {
  constructor() {
    this.tank = 1;
    this.active = false;
    this.empty = false; // ran dry; waits for restartAt
  }

  /**
   * @param {number} dt
   * @param {boolean} want player holds the boost control
   * @param {number} speed m/s
   * @returns {boolean} boost is firing this frame
   */
  update(dt, want, speed) {
    if (this.tank >= NITRO.restartAt) this.empty = false;
    const can = !this.empty && this.tank > 0 && speed > NITRO.minSpeed;
    this.active = !!want && can;
    if (this.active) {
      this.tank = Math.max(0, this.tank - dt / NITRO.burnSeconds);
      if (this.tank <= 0) {
        this.empty = true;
        this.active = false;
      }
    } else {
      this.tank = Math.min(1, this.tank + dt / NITRO.rechargeSeconds);
    }
    return this.active;
  }

  /** Top up the tank (0..1), e.g. +0.15 for a drift. */
  reward(amount) {
    this.tank = Math.min(1, this.tank + amount);
  }
}
