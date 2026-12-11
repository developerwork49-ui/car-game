// Optional post-processing: HDR render → subtle bloom → ACES tone mapping.
// When disabled the renderer draws straight to the screen (tone mapping is
// then applied by the materials as before), which is the cheapest path.
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

export class Post {
  constructor(renderer, scene, camera, { bloom = false, msaa = 0 } = {}) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    this.msaa = msaa;
    this.enabled = false;
    this.composer = null;
    this.setBloom(bloom);
  }

  build() {
    const r = this.renderer;
    const size = r.getSize(new THREE.Vector2());
    const pr = r.getPixelRatio();
    const rt = new THREE.WebGLRenderTarget(size.x * pr, size.y * pr, { type: THREE.HalfFloatType, samples: this.msaa });
    this.composer = new EffectComposer(r, rt);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    // Half-resolution bloom; only emissives/sun above ~1.0 radiance glow.
    this.bloomPass = new UnrealBloomPass(new THREE.Vector2(size.x / 2, size.y / 2), 0.32, 0.45, 1.0);
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(new OutputPass());
  }

  setBloom(on) {
    this.enabled = !!on;
    if (this.enabled && !this.composer) this.build();
    if (this.composer) this.resize();
  }

  /** Call after renderer size or pixel ratio changes. */
  resize() {
    if (!this.composer) return;
    const size = this.renderer.getSize(new THREE.Vector2());
    this.composer.setPixelRatio(this.renderer.getPixelRatio());
    this.composer.setSize(size.x, size.y);
  }

  render(dt) {
    const info = this.renderer.info;
    if (this.enabled) {
      // Count every pass of the frame (scene + bloom + output) in renderer.info.
      info.autoReset = false;
      info.reset();
      this.composer.render(dt);
    } else {
      info.autoReset = true;
      this.renderer.render(this.scene, this.camera);
    }
  }
}
