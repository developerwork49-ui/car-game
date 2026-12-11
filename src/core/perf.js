// Frame timing, dynamic resolution and frame pacing.
//
// Dynamic resolution is the single most effective mobile optimisation, but
// every change reallocates the canvas and post-processing buffers, so it is
// rate-limited: it drops quickly when frames are slow, then waits a while
// before trying to climb back (no see-saw between two scales, which reads as
// stutter on a phone).
//
// Frame pacing: a phone that can only manage 35-50 fps judders (frames
// alternate between one and two vsyncs). Capping to an even 30 fps is
// smoother, so "auto" switches to a 30 fps cap when the device can't hold 60.

/** Pure policy for the resolution controller (unit-tested). */
export function nextScale(st, avgMs, budgetMs, limits) {
  st.cooldown = Math.max(0, st.cooldown - 1);
  st.badTimer = Math.max(0, (st.badTimer || 0) - 1);
  if (avgMs > budgetMs * 1.2) {
    st.slow++;
    st.fast = 0;
  } else if (avgMs < budgetMs * 0.8) {
    st.fast++;
    st.slow = 0;
  } else {
    st.slow = 0;
    st.fast = 0;
  }
  // A scale held for 10 s without slowness is known-good.
  st.okSecs = st.slow ? 0 : (st.okSecs || 0) + 1;
  if (st.okSecs >= 10) st.good = st.scale;
  const q = (v) => Math.round(v * 20) / 20;
  if (st.slow >= 2 && st.scale > limits.min) {
    // Remember the scale that was too slow; failing at the same scale again
    // doubles how long it stays off-limits (30 s, 60 s, ... 8 min).
    const again = st.bad && Math.abs(st.bad - st.scale) < 0.01;
    st.badWait = again ? Math.min(480, (st.badWait || 30) * 2) : 30;
    st.bad = st.scale;
    st.badTimer = st.badWait;
    // A failed probe above a known-good scale returns straight to it.
    const back = st.good && st.good < st.scale ? st.good : st.scale - 0.1;
    st.scale = q(Math.max(limits.min, back));
    st.slow = 0;
    st.okSecs = 0;
    st.cooldown = 8; // seconds before it may climb at all
    return true;
  }
  if (st.fast >= 5 && st.cooldown === 0 && st.scale < limits.max) {
    st.fast = 0;
    const cap = st.badTimer > 0 ? Math.min(limits.max, st.bad - 0.05) : limits.max;
    if (st.scale >= cap - 1e-6) return false;
    st.scale = q(Math.min(cap, st.scale + 0.05));
    return true;
  }
  return false;
}

export class Perf {
  constructor(renderer, quality) {
    this.renderer = renderer;
    this.quality = quality;
    this.device = Math.min(window.devicePixelRatio || 1, 3);
    this.frames = 0;
    this.acc = 0;
    this.fps = 60;
    this.avgMs = 16;
    this.enabled = true;
    this.cap = 'auto'; // 'auto' | 30 | 60
    this.autoCap = 0; // 0 = uncapped, 30 = auto-capped
    this.lowSeconds = 0;
    this.st = { scale: Math.min(this.device, quality.maxPixelRatio), slow: 0, fast: 0, cooldown: 0, bad: 0, badTimer: 0, badWait: 0 };
    this.apply();
  }

  get scale() {
    return this.st.scale;
  }

  setQuality(q) {
    this.quality = q;
    this.st.scale = Math.min(this.device, q.maxPixelRatio);
    this.apply();
  }

  apply() {
    this.renderer.setPixelRatio(this.st.scale);
    if (this.onScale) this.onScale(this.st.scale);
  }

  /** Frame cap in fps (0 = none) for the main loop. */
  frameCap() {
    if (this.cap === 30 || this.cap === '30') return 30;
    if (this.cap === 60 || this.cap === '60') return 0;
    return this.autoCap;
  }

  tick(dt) {
    this.frames++;
    this.acc += dt;
    this.avgMs = this.avgMs * 0.95 + dt * 1000 * 0.05;
    if (this.acc < 1) return;
    this.fps = Math.round(this.frames / this.acc);
    this.frames = 0;
    this.acc = 0;
    // Auto frame cap: 3 s below 48 fps (uncapped) means the phone can't hold
    // 60; an even 30 is smoother than a fluctuating 40.
    if (this.cap === 'auto' && !this.autoCap) {
      this.lowSeconds = this.fps < 48 ? this.lowSeconds + 1 : 0;
      if (this.lowSeconds >= 3) this.autoCap = 30;
    }
    if (!this.enabled) return;
    const budget = 1000 / (this.quality.targetFps || 30);
    const limits = { min: this.quality.minPixelRatio, max: Math.min(this.device, this.quality.maxPixelRatio) };
    if (nextScale(this.st, this.avgMs, budget, limits)) this.apply();
  }
}
