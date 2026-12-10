// Unified driving input from keyboard, touch controls and device tilt.
// Touch UI writes into `touch`; the game reads the merged `state`.
import { clamp, damp } from './rng.js';

export class Input {
  constructor() {
    this.keys = new Set();
    this.pressed = new Set(); // edge-triggered this frame
    this.touch = { throttle: 0, brake: 0, steer: 0, handbrake: false, active: false };
    this.tilt = { enabled: false, steer: 0 };
    this.state = { throttle: 0, brake: 0, steer: 0, handbrake: false };
    this.kbSteer = 0;
    this.sensitivity = 1;
    window.addEventListener('keydown', (e) => {
      if (e.repeat) return;
      this.keys.add(e.code);
      this.pressed.add(e.code);
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());
  }

  enableTilt() {
    if (this.tiltBound) return;
    this.tiltBound = true;
    window.addEventListener('deviceorientation', (e) => {
      if (!this.tilt.enabled || e.beta == null) return;
      // Landscape: beta is the left/right tilt.
      const angle = window.orientation === -90 ? -e.beta : e.beta;
      this.tilt.steer = clamp(angle / 28, -1, 1);
    });
  }

  down(...codes) {
    return codes.some((c) => this.keys.has(c));
  }

  // Edge-triggered: true once per key press.
  hit(code) {
    return this.pressed.has(code);
  }

  update(dt) {
    const left = this.down('KeyA', 'ArrowLeft');
    const right = this.down('KeyD', 'ArrowRight');
    const target = (right ? 1 : 0) - (left ? 1 : 0);
    // Keyboard steering ramps in/out like a real wheel, faster to centre.
    const rate = target === 0 ? 7 : Math.sign(target) !== Math.sign(this.kbSteer) ? 9 : 3.2;
    this.kbSteer = damp(this.kbSteer, target, rate, dt);
    if (Math.abs(this.kbSteer) < 0.002) this.kbSteer = 0;

    const kbThrottle = this.down('KeyW', 'ArrowUp') ? 1 : 0;
    const kbBrake = this.down('KeyS', 'ArrowDown') ? 1 : 0;
    const t = this.touch;
    let steer = this.kbSteer + t.steer;
    if (this.tilt.enabled) steer += this.tilt.steer;
    this.state.steer = clamp(steer * this.sensitivity, -1, 1);
    this.state.throttle = Math.max(kbThrottle, t.throttle);
    this.state.brake = Math.max(kbBrake, t.brake);
    this.state.handbrake = this.down('Space') || t.handbrake;
  }

  endFrame() {
    this.pressed.clear();
  }
}
