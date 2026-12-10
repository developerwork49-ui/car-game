// Weather: occasional rain showers. Rain streaks are animated entirely on the
// GPU (no per-frame CPU work); roads get a wet sheen; grip drops; thunder.
import * as THREE from 'three';
import { shared } from './environment.js';

export class Weather {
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
    const base = new THREE.PlaneGeometry(0.05, 1.1);
    const geo = new THREE.InstancedBufferGeometry();
    geo.index = base.index;
    geo.setAttribute('position', base.attributes.position);
    geo.setAttribute('uv', base.attributes.uv);
    const offs = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) {
      offs[i * 4] = rng.float(0, 1);
      offs[i * 4 + 1] = rng.float(0, 1);
      offs[i * 4 + 2] = rng.float(0, 1);
      offs[i * 4 + 3] = rng.float(0.7, 1.3);
    }
    geo.setAttribute('aOff', new THREE.InstancedBufferAttribute(offs, 4));
    geo.instanceCount = count;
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
          vA = uRain * smoothstep(36.0, 4.0, length(rel)) * step(float(gl_InstanceID) / 2200.0, uRain + 0.05);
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

  // Make the asphalt look wet: darker diffuse + Fresnel sky reflection.
  static wetMaterial(mat) {
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.uRain = shared.uRain;
      sh.uniforms.uSkyColor = shared.uSkyColor;
      sh.uniforms.uHorizon = shared.uHorizon;
      sh.uniforms.uNight = shared.uNight;
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vWPosW;')
        .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvWPosW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform float uRain; uniform vec3 uSkyColor; uniform vec3 uHorizon; uniform float uNight; varying vec3 vWPosW;')
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
          if (uRain > 0.01) {
            vec3 V = normalize(cameraPosition - vWPosW);
            float fres = pow(1.0 - clamp(V.y, 0.0, 1.0), 4.0);
            diffuseColor.rgb *= 1.0 - 0.45 * uRain;
            totalEmissiveRadiance += mix(uHorizon, uSkyColor, 0.3) * fres * 0.55 * uRain * (1.0 - uNight * 0.6);
          }`);
    };
    mat.customProgramCacheKey = () => 'wet-v1';
    return mat;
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
