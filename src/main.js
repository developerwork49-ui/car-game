// Solace Bay - entry point and main loop.
import * as THREE from 'three';
import { QUALITY, guessQuality, DAY_LENGTH } from './config.js';
import { loadSave, writeSave } from './core/save.js';
import { Input } from './core/input.js';
import { Perf } from './core/perf.js';
import { World } from './world/world.js';
import { EnvMapper } from './world/envmap.js';
import { PlayerCar } from './vehicle/playerCar.js';
import { CAR_BY_ID } from './vehicle/specs.js';
import { CameraRig } from './camera/cameraRig.js';
import { KMH } from './config.js';

const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));

export const SPAWN = { x: 210, z: 294.4, yaw: Math.PI / 2 };

class Game {
  constructor() {
    this.save = loadSave();
    this.qualityName = this.save.settings.quality || guessQuality();
    this.quality = QUALITY[this.qualityName];
    const canvas = document.getElementById('game');
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: this.quality.antialias,
      powerPreference: 'high-performance',
      stencil: false,
    });
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = this.quality.shadows;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(62, 1, 0.3, 2400);
    this.perf = new Perf(this.renderer, this.quality);
    this.input = new Input();
    this.rig = new CameraRig(this.camera);
    this.state = 'loading';
    this.clock = 0;
    this.hour = this.save.hour ?? 17.4;
    this.timeScale = 24 / DAY_LENGTH; // hours per real second
    this.resize();
    window.addEventListener('resize', () => this.resize());
  }

  resize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  async init(onProgress) {
    this.world = new World(this.scene, this.renderer, this.quality);
    const steps = this.world.steps();
    for (let i = 0; i < steps.length; i++) {
      onProgress(steps[i][0], i / (steps.length + 1));
      await nextFrame();
      steps[i][1]();
    }
    onProgress('Fuelling up', steps.length / (steps.length + 1));
    await nextFrame();
    this.env = this.world.env;
    this.env.setHour(this.hour);
    this.env.update(0, 0, new THREE.Vector3(SPAWN.x, 0, SPAWN.z));
    this.envMapper = new EnvMapper(this.renderer);
    this.scene.environment = null;
    const spec = CAR_BY_ID[this.save.car] || CAR_BY_ID.pip;
    const color = spec.colors[this.save.colors[spec.id] || 0];
    this.player = new PlayerCar(this.scene, spec, color, this.envMapper.envMap, this.quality);
    this.envMapper.register(this.player.model.mats);
    const start = this.save.pos || SPAWN;
    this.player.teleport(start.x, start.z, start.yaw);
    this.player.updateVisuals(0);
    this.rig.collision = this.world.collision;
    this.rig.snap(this.player);
    // Compile shaders up-front to avoid hitches on first view.
    this.renderer.compile(this.scene, this.camera);
    onProgress('Ready', 1);
    this.state = 'drive';
  }

  start() {
    let last = performance.now();
    const loop = (now) => {
      const dt = Math.min((now - last) / 1000, 0.05);
      last = now;
      this.frame(dt);
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  frame(dt) {
    this.clock += dt;
    this.perf.tick(dt);
    this.input.update(dt);
    if (this.save.settings.timeFlow) this.hour = (this.hour + dt * this.timeScale) % 24;
    this.env.setHour(this.hour);

    if (this.state === 'drive') {
      const world = { collision: this.world.collision, ground: this.world.ground };
      this.player.update(dt, this.input.state, world);
      if (this.player.events.impact > 2) this.rig.addShake(Math.min(1, this.player.events.impact / 12));
      if (this.input.hit('KeyC')) this.rig.cycle();
      this.rig.lookBack = this.input.down('KeyB');
      this.rig.update(dt, this.player);
    }
    this.env.update(dt, this.clock, this.player.position);
    this.envMapper.refresh();
    this.renderer.render(this.scene, this.camera);
    this.updateHud();
    this.input.endFrame();
  }

  updateHud() {
    if (!this.hud) this.hud = document.getElementById('dbg');
    if (!this.hud) return;
    const p = this.player.physics;
    this.hud.textContent = `${Math.round(p.speed * KMH)} km/h  gear ${p.gear}  rpm ${Math.round(p.rpm)}  fps ${this.perf.fps}  scale ${this.perf.scale.toFixed(2)}`;
  }

  persist() {
    const p = this.player.physics;
    this.save.hour = this.hour;
    this.save.pos = { x: p.x, z: p.z, yaw: p.yaw };
    writeSave(this.save);
  }
}

async function boot() {
  const loader = document.getElementById('loader');
  const bar = document.getElementById('loader-bar');
  const label = document.getElementById('loader-label');
  const game = new Game();
  window.__game = game;
  try {
    await game.init((text, t) => {
      if (label) label.textContent = text;
      if (bar) bar.style.width = `${Math.round(t * 100)}%`;
    });
  } catch (e) {
    if (label) label.textContent = `Failed to start: ${e.message}`;
    window.__bootError = e.message;
    throw e;
  }
  if (loader) loader.classList.add('hidden');
  game.start();
}

boot();
