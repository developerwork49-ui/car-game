// Frame timing and dynamic resolution: the single most effective mobile
// optimisation. Render scale drifts down when frames are slow and back up
// when there is headroom, within the quality preset's limits.
export class Perf {
  constructor(renderer, quality) {
    this.renderer = renderer;
    this.quality = quality;
    this.device = Math.min(window.devicePixelRatio || 1, 3);
    this.scale = Math.min(this.device, quality.maxPixelRatio);
    this.frames = 0;
    this.acc = 0;
    this.fps = 60;
    this.avgMs = 16;
    this.slow = 0;
    this.fast = 0;
    this.enabled = true;
    this.apply();
  }

  setQuality(q) {
    this.quality = q;
    this.scale = Math.min(this.device, q.maxPixelRatio);
    this.apply();
  }

  apply() {
    this.renderer.setPixelRatio(this.scale);
    if (this.onScale) this.onScale(this.scale);
  }

  tick(dt) {
    this.frames++;
    this.acc += dt;
    this.avgMs = this.avgMs * 0.95 + dt * 1000 * 0.05;
    if (this.acc >= 1) {
      this.fps = Math.round(this.frames / this.acc);
      this.frames = 0;
      this.acc = 0;
      if (!this.enabled) return;
      // Hysteresis: need sustained slowness/headroom before changing.
      // Frame budget follows the preset's target (30 fps floor on Low/Medium).
      const budget = 1000 / (this.quality.targetFps || 60);
      if (this.avgMs > budget * 1.25) {
        this.slow++;
        this.fast = 0;
      } else if (this.avgMs < budget * 0.9) {
        this.fast++;
        this.slow = 0;
      } else {
        this.slow = 0;
        this.fast = 0;
      }
      const max = Math.min(this.device, this.quality.maxPixelRatio);
      if (this.slow >= 2 && this.scale > this.quality.minPixelRatio) {
        this.scale = Math.max(this.quality.minPixelRatio, this.scale - 0.1);
        this.slow = 0;
        this.apply();
      } else if (this.fast >= 4 && this.scale < max) {
        this.scale = Math.min(max, this.scale + 0.05);
        this.fast = 0;
        this.apply();
      }
    }
  }
}
