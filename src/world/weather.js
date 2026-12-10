// Weather: occasional rain showers. Rain streaks are animated entirely on the
// GPU (no per-frame CPU work); roads get a wet sheen; grip drops; thunder.
import * as THREE from 'three';
import { shared } from './environment.js';

export class Weather {
  static overlays = [];

  constructor(scene, quality, rng) {
    this.rng = rng;
    this.rain = 0;
    this.target = 0;
    this.timer = 90 + rng.float(0, 120); // first shower after a while
    this.enabled = true;
    this.flash = 0;
    this.thunderTimer = 0;
    this.events = [];
    const count = quality.label === 'Low' ? 700 : quality.label === 'Medium' ? 1400 : 2200;
    // Plain (non-instanced) geometry: one quad per drop, each vertex carrying
    // the drop's random offsets. Avoids instanced-attribute state entirely.
    const pos = new Float32Array(count * 4 * 3);
    const offs = new Float32Array(count * 4 * 4);
    const idx = new Uint32Array(count * 6);
    const corners = [[-0.025, -0.55], [0.025, -0.55], [0.025, 0.55], [-0.025, 0.55]];
    for (let i = 0; i < count; i++) {
      const o = [rng.float(0, 1), rng.float(0, 1), rng.float(0, 1), rng.float(0.7, 1.3)];
      for (let k = 0; k < 4; k++) {
        pos.set([corners[k][0], corners[k][1], i / count], (i * 4 + k) * 3);
        offs.set(o, (i * 4 + k) * 4);
      }
      idx.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3], i * 6);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aOff', new THREE.BufferAttribute(offs, 4));
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    this.uniforms = {
      uTime: shared.uTime,
      uRain: shared.uRain,
      uCam: { value: new THREE.Vector3() },
      uVel: { value: new THREE.Vector2() },
      uLight: { value: new THREE.Color(1, 1, 1) },
    };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: /* glsl */ `
        attribute vec4 aOff;
        uniform float uTime; uniform vec3 uCam; uniform vec2 uVel; uniform float uRain;
        varying float vA;
        void main() {
          const vec3 box = vec3(36.0, 22.0, 36.0);
          float fall = 18.0 * aOff.w;
          vec3 p = aOff.xyz * box;
          p.y -= uTime * fall;
          // Wrap the drop inside a box that follows the camera.
          vec3 rel = mod(p - uCam + box * 0.5, box) - box * 0.5;
          vec3 w = uCam + rel;
          // Billboard around the vertical axis; streak tilts with car speed.
          vec3 toCam = normalize(vec3(uCam.x - w.x, 0.0, uCam.z - w.z) + 1e-4);
          vec3 side = vec3(-toCam.z, 0.0, toCam.x);
          vec3 v = w + side * position.x + vec3(uVel.x * 0.04, 1.0, uVel.y * 0.04) * position.y * 1.4;
          // position.z holds the drop's index fraction: fewer drops in light rain.
          vA = uRain * smoothstep(36.0, 4.0, length(rel)) * step(position.z, uRain + 0.05);
          gl_Position = projectionMatrix * viewMatrix * vec4(v, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uLight; varying float vA;
        void main() { gl_FragColor = vec4(uLight * 0.8, vA * 0.5); }`,
      transparent: true,
      depthWrite: false,
    });
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    scene.add(this.mesh);
  }

  // Wet roads: a transparent overlay that re-draws the road geometry with a
  // darkening tint plus a Fresnel sky reflection. Kept separate from the
  // asphalt's own material (stock Lambert) for robustness across GPUs.
  static wetOverlay(geometry) {
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uRain: shared.uRain, uSkyColor: shared.uSkyColor, uHorizon: shared.uHorizon, uNight: shared.uNight,
        uFogColor: shared.uFogColor, uFogNear: shared.uFogNear, uFogFar: shared.uFogFar,
      },
      vertexShader: /* glsl */ `
        varying vec3 vW;
        void main() {
          vec4 w = modelMatrix * vec4(position, 1.0);
          vW = w.xyz;
          gl_Position = projectionMatrix * viewMatrix * w;
        }`,
      fragmentShader: /* glsl */ `
        uniform float uRain; uniform vec3 uSkyColor; uniform vec3 uHorizon; uniform float uNight;
        uniform vec3 uFogColor; uniform float uFogNear; uniform float uFogFar;
        varying vec3 vW;
        void main() {
          vec3 V = normalize(cameraPosition - vW);
          float fres = pow(1.0 - clamp(V.y, 0.0, 1.0), 4.0);
          vec3 refl = mix(uHorizon, uSkyColor, 0.3) * (1.0 - uNight * 0.6);
          vec3 col = mix(vec3(0.02, 0.025, 0.03), refl, fres);
          float a = uRain * (0.32 + 0.45 * fres);
          float f = smoothstep(uFogNear, uFogFar, length(cameraPosition - vW));
          col = mix(col, uFogColor, f);
          a *= 1.0 - 0.8 * f;
          gl_FragColor = vec4(col, a);
          #include <colorspace_fragment>
        }`,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    const mesh = new THREE.Mesh(geometry, mat);
    mesh.visible = false;
    mesh.renderOrder = 1;
    mesh.matrixAutoUpdate = false;
    Weather.overlays.push(mesh);
    return mesh;
  }

  setEnabled(on) {
    this.enabled = on;
    if (!on) this.target = 0;
  }

  update(dt, camera, carVel) {
    this.events.length = 0;
    this.timer -= dt;
    if (this.timer <= 0 && this.enabled) {
      if (this.target > 0) {
        this.target = 0;
        this.timer = 240 + this.rng.float(0, 300);
      } else {
        this.target = this.rng.float(0.45, 1);
        this.timer = 80 + this.rng.float(0, 120);
        this.events.push({ type: 'rainStart' });
      }
    }
    const rate = this.target > this.rain ? 0.05 : 0.08;
    this.rain += Math.sign(this.target - this.rain) * Math.min(Math.abs(this.target - this.rain), rate * dt);
    this.mesh.visible = this.rain > 0.02;
    for (const o of Weather.overlays) o.visible = this.rain > 0.01;
    this.uniforms.uCam.value.copy(camera.position);
    this.uniforms.uVel.value.set(-(carVel?.x || 0), -(carVel?.z || 0));
    const night = shared.uNight.value;
    const l = 1 - night * 0.6;
    this.uniforms.uLight.value.setRGB(l, l, l * 1.05);
    // Thunder in heavy rain.
    if (this.rain > 0.7) {
      this.thunderTimer -= dt;
      if (this.thunderTimer <= 0) {
        this.thunderTimer = 14 + this.rng.float(0, 25);
        this.flash = 1;
        this.events.push({ type: 'thunder', delay: this.rng.float(0.3, 2.5) });
      }
    }
    this.flash = Math.max(0, this.flash - dt * 3);
    return this.rain;
  }
}
