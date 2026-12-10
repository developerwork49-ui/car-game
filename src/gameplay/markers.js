// World-space markers: light pillars for destinations/job offers, pulsing
// ground rings and the parking-bay outline.
import * as THREE from 'three';

const pillarMat = (color) => new THREE.ShaderMaterial({
  uniforms: { uColor: { value: new THREE.Color(color) }, uTime: { value: 0 }, uAlpha: { value: 1 } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
  fragmentShader: /* glsl */ `
    uniform vec3 uColor; uniform float uTime; uniform float uAlpha; varying vec2 vUv;
    void main(){
      float fade = pow(1.0 - vUv.y, 1.6);
      float band = 0.75 + 0.25 * sin(vUv.y * 40.0 - uTime * 4.0);
      gl_FragColor = vec4(uColor * fade * band * uAlpha * 1.4, 1.0);
    }`,
  transparent: true,
  depthWrite: false,
  blending: THREE.AdditiveBlending,
  side: THREE.DoubleSide,
});

export class Marker {
  constructor(scene, color, { height = 70, radius = 2.6, ring = true } = {}) {
    this.group = new THREE.Group();
    this.mat = pillarMat(color);
    const pillar = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, height, 20, 1, true), this.mat);
    pillar.position.y = height / 2;
    this.group.add(pillar);
    if (ring) {
      this.ringMat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.8, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
      this.ring = new THREE.Mesh(new THREE.RingGeometry(radius * 1.4, radius * 1.7, 40), this.ringMat);
      this.ring.rotation.x = -Math.PI / 2;
      this.ring.position.y = 0.2;
      this.group.add(this.ring);
    }
    this.group.visible = false;
    scene.add(this.group);
  }

  show(x, z, y = 0) {
    this.group.position.set(x, y, z);
    this.group.visible = true;
  }

  hide() {
    this.group.visible = false;
  }

  update(t, camDist = 50) {
    this.mat.uniforms.uTime.value = t;
    // Fade the pillar when the camera is right next to it.
    this.mat.uniforms.uAlpha.value = Math.min(1, Math.max(0.15, (camDist - 4) / 30));
    if (this.ring) {
      const s = 1 + 0.15 * Math.sin(t * 4);
      this.ring.scale.set(s, s, s);
    }
  }
}

export class BayMarker {
  constructor(scene) {
    this.mat = new THREE.MeshBasicMaterial({ color: 0xffd04a, transparent: true, opacity: 0.85, depthWrite: false, blending: THREE.AdditiveBlending });
    const g = new THREE.Group();
    const bar = (w, d, x, z) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), this.mat);
      m.rotation.x = -Math.PI / 2;
      m.position.set(x, 0, z);
      g.add(m);
    };
    this.g = g;
    this.bar = bar;
    this.fillMat = new THREE.MeshBasicMaterial({ color: 0xffd04a, transparent: true, opacity: 0.12, depthWrite: false, blending: THREE.AdditiveBlending });
    this.fill = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.fillMat);
    this.fill.rotation.x = -Math.PI / 2;
    g.add(this.fill);
    g.visible = false;
    scene.add(g);
  }

  show(bay, y) {
    // Rebuild outline for this bay size.
    for (let i = this.g.children.length - 1; i >= 0; i--) if (this.g.children[i] !== this.fill) this.g.remove(this.g.children[i]);
    const w = bay.w - 0.3;
    const d = bay.d - 0.3;
    const t = 0.18;
    this.bar(w, t, 0, -d / 2);
    this.bar(w, t, 0, d / 2);
    this.bar(t, d, -w / 2, 0);
    this.bar(t, d, w / 2, 0);
    this.fill.scale.set(w, d, 1);
    this.g.position.set(bay.x, y + 0.04, bay.z);
    this.g.visible = true;
  }

  setState(aligned, precision, t) {
    const c = aligned ? 0x7be08f : 0xffd04a;
    this.mat.color.setHex(c);
    this.fillMat.color.setHex(c);
    this.fillMat.opacity = 0.08 + precision * 0.25 + (aligned ? 0.1 * Math.sin(t * 10) : 0);
  }

  hide() {
    this.g.visible = false;
  }
}
