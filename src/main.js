// Solace Bay - entry point, game state machine and main loop.
import * as THREE from 'three';
import { QUALITY, guessQuality, DAY_LENGTH } from './config.js';
import { loadSave, writeSave, resetSave } from './core/save.js';
import { Input } from './core/input.js';
import { Perf } from './core/perf.js';
import { clamp, RNG } from './core/rng.js';
import { World } from './world/world.js';
import { EnvMapper } from './world/envmap.js';
import { DistanceCuller } from './world/culler.js';
import { AmbientLife } from './world/life.js';
import { ridgeRoad } from './world/hillroad.js';
const __ridgeRef = ridgeRoad;
import { Weather } from './world/weather.js';
import { districtAt, nearestEdge, DISTRICTS, SHORE_Z } from './world/layout.js';
import { SURF_NAMES } from './world/ground.js';
import { PlayerCar } from './vehicle/playerCar.js';
import { CAR_BY_ID, CARS } from './vehicle/specs.js';
import { Effects } from './vehicle/effects.js';
import { CameraRig } from './camera/cameraRig.js';
import { TitleShots } from './camera/titleShots.js';
import { Traffic, TRAFFIC_TYPES } from './traffic/traffic.js';
import { Signals } from './traffic/signals.js';
import { signalState } from './traffic/lanes.js';
import { Pedestrians, personGeometry } from './traffic/pedestrians.js';
import { AudioSystem } from './audio/audio.js';
import { Radio } from './audio/radio.js';
import { Jobs, JOB_TYPES } from './gameplay/jobs.js';
import { findRoute } from './gameplay/route.js';
import { Discovery, Style, SpeedTraps, SPEED_TRAPS, POSTCARDS, HillClimb } from './gameplay/discovery.js';
import { Marker, BayMarker } from './gameplay/markers.js';
import { Nitro } from './gameplay/nitro.js';
import { PICKUP, NitroPickups } from './gameplay/pickups.js';
import { RampField } from './gameplay/ramps.js';
import { planExtras } from './gameplay/missionExtras.js';
import { createMode, TRACK_MODES } from './modes/registry.js';
import { setWheelRotation } from './vehicle/steering.js';
import { MapRenderer } from './ui/minimap.js';
import { Hud } from './ui/hud.js';
import { TouchControls } from './ui/touch.js';
import { Menus } from './ui/menus.js';
import { assets } from './assets/assets.js';
import { loadVehicleLibrary } from './vehicle/vehicleLibrary.js';
import { HdriSky } from './world/skyHdri.js';
import { Post } from './core/post.js';

const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));

export const SPAWN = { x: 210, z: 294.4, yaw: Math.PI / 2 };

class Game {
  constructor() {
    this.save = loadSave();
    this.qualityName = this.save.settings.quality || guessQuality();
    this.quality = QUALITY[this.qualityName];
    this.isTouch = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
    const canvas = document.getElementById('game');
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: this.quality.antialias, powerPreference: 'high-performance', stencil: false });
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = this.quality.shadows;
    // PCF (4 taps) rather than PCFSoft: a fraction of the cost on mobile GPUs.
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(62, 1, 0.3, 2400);
    this.perf = new Perf(this.renderer, this.quality);
    this.perf.cap = this.save.settings.fpsCap ?? 'auto';
    const bloom = this.save.settings.bloom ?? this.quality.bloom;
    this.post = new Post(this.renderer, this.scene, this.camera, { bloom, msaa: this.quality.msaa || 0 });
    this.perf.onScale = () => this.post.resize();
    this.input = new Input();
    this.rig = new CameraRig(this.camera);
    this.titleShots = new TitleShots(this.camera);
    this.titleFocus = new THREE.Vector3();
    this.audio = new AudioSystem();
    this.radio = new Radio(this.audio);
    this.state = 'loading';
    this.clock = 0;
    this.hour = this.save.hour ?? 17.4;
    this.timeScale = 24 / DAY_LENGTH;
    this.autosave = 10;
    this.streetTimer = 0;
    this.lastDistrict = 'strip';
    this.waypoint = null;
    this.route = null;
    this.routeTimer = 0;
    this.respawnTimer = 0;
    this.inNode = -1;
    this.__ridge = __ridgeRef; // exposed for automated tests
    this.resize();
    window.addEventListener('resize', () => this.resize());
  }

  resize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    if (this.post) this.post.resize();
    if (this.effects) this.effects.setViewport(h * this.perf.scale);
  }

  async init(onProgress) {
    if (!this.renderer.capabilities.isWebGL2) throw new Error('This device needs WebGL 2 support');
    this.assets = assets;
    this.world = new World(this.scene, this.renderer, this.quality, assets);
    const steps = [
      ['Loading art assets', async () => {
        await assets.init(this.renderer, { textureTier: this.quality.textureTier || '1k' });
        await loadVehicleLibrary(assets, CARS, TRAFFIC_TYPES);
      }],
      ...this.world.steps(),
      ['Waking the city', async () => {
        this.env = this.world.env;
        this.env.setHour(this.hour);
        this.hdriSky = new HdriSky(assets);
        if (this.hdriSky.available) {
          await this.hdriSky.prepare(this.hour);
          this.env.useHdri(this.hdriSky);
        }
        this.env.update(0, 0, new THREE.Vector3(SPAWN.x, 0, SPAWN.z));
        this.envMapper = new EnvMapper(this.renderer);
        if (this.hdriSky.available) {
          this.envMapper.useHdri(this.hdriSky, this.scene);
          this.envMapper.refresh(true);
        }
        this.traffic = new Traffic(this.scene, this.world.layout, this.world.collision, this.quality);
        this.traffic.setEnvMap(this.envMapper.envMap);
        this.envMapper.materials.add(this.traffic.material);
        this.addParkedCars();
        this.signals = new Signals(this.scene, this.world.layout);
        this.peds = new Pedestrians(this.scene, this.world.layout, this.quality);
        this.effects = new Effects(this.scene);
        this.life = new AmbientLife(this.scene, this.world.plan, this.quality);
        this.weather = new Weather(this.scene, this.quality, new RNG(Date.now() & 0xffff));
        this.weather.setEnabled(this.save.settings.weather !== false);
        this.effects.setViewport(window.innerHeight * this.perf.scale);
      }],
      ['Fuelling up', () => {
        const spec = CAR_BY_ID[this.save.car] || CAR_BY_ID.pip;
        const color = spec.colors[this.save.colors[spec.id] || 0];
        this.player = new PlayerCar(this.scene, spec, color, this.envMapper.envMap, this.quality);
        this.envMapper.register(this.player.model.mats);
        const start = this.save.pos || SPAWN;
        this.player.teleport(start.x, start.z, start.yaw);
        // Sit on the actual ground (the save may be up on Ridge Drive).
        const gh = this.world.ground.heightAt(start.x, start.z);
        this.player.groundY = gh > -0.5 ? gh : 0;
        this.player.updateVisuals(0);
        this.player.physics.engineOn = false;
        this.rig.collision = this.world.collision;
        this.traffic.populate(start.x, start.z);
        this.jobs = new Jobs(this.world.layout, this.traffic.graph, this.world.plan);
        this.jobs.on((ev) => this.onJobEvent(ev));
        this.jobs.refreshOffers(start.x, start.z);
        this.discovery = new Discovery(this.save);
        this.style = new Style();
        this.nitro = new Nitro();
        // Mission extras: stunt ramps (part of the city ground) and nitro canisters.
        this.missionRamps = new RampField();
        this.scene.add(this.missionRamps.group);
        this.world.ground.ramps = this.missionRamps;
        this.missionPickups = new NitroPickups(32);
        this.scene.add(this.missionPickups.group);
        this.traffic.rampHeight = (x, z) => (this.missionRamps.count ? this.missionRamps.heightAt(x, z) : 0);
        this.traps = new SpeedTraps(this.save);
        this.climb = new HillClimb(this.save);
        this.addTrapMarkers();
        this.addClimbArch();
        this.offerMarkers = [0, 1, 2, 3].map(() => new Marker(this.scene, 0xffffff, { height: 45, radius: 2.2 }));
        this.targetMarker = new Marker(this.scene, 0xffb454, { height: 90, radius: 3 });
        this.bayMarker = new BayMarker(this.scene);
        // A waiting taxi passenger who waves from the kerb.
        const pg = personGeometry();
        {
          // Paint per body part: skin head, coloured shirt/arms, dark trousers.
          const part = pg.attributes.aPart.array;
          const col = pg.attributes.color.array;
          for (let i = 0; i < part.length; i++) {
            const c = part[i] === 2 ? [0.85, 0.62, 0.45] : part[i] >= 5 ? [0.16, 0.18, 0.24] : [0.95, 0.45, 0.2];
            col[i * 3] = c[0];
            col[i * 3 + 1] = c[1];
            col[i * 3 + 2] = c[2];
          }
        }
        this.passenger = new THREE.Mesh(pg, new THREE.MeshLambertMaterial({ vertexColors: true, color: 0xffffff }));
        this.passenger.visible = false;
        this.scene.add(this.passenger);
        this.mapRenderer = new MapRenderer(this.world.layout, this.world.plan);
      }],
      ['Setting up the dashboard', () => {
        const ui = document.getElementById('ui');
        this.hud = new Hud(ui, this.mapRenderer);
        this.hud.setUnits(this.save.settings.units);
        this.hud.onPause(() => this.pause());
        this.hud.onMinimap(() => {
          this.pause(false);
          this.menus.map('hud');
        });
        this.touch = new TouchControls(ui, this.input, {
          horn: (on) => this.audio.horn(on),
          cam: () => this.cycleCamera(),
          radio: () => this.cycleRadio(),
          lights: () => this.toggleLights(),
          haptic: (ms) => this.haptic(ms),
        });
        this.touch.setMode(this.save.settings.steering);
        this.input.sensitivity = this.save.settings.sensitivity;
        setWheelRotation(this.save.settings.wheelRotation);
        this.startBtn = document.createElement('div');
        this.startBtn.className = 'start-btn hidden';
        this.startBtn.innerHTML = 'ENGINE<br>START<small>TAP</small>';
        this.startBtn.style.position = 'absolute';
        this.startBtn.style.pointerEvents = 'auto';
        ui.appendChild(this.startBtn);
        this.startBtn.addEventListener('pointerdown', (e) => {
          e.preventDefault();
          this.startEngine();
        });
        this.menus = new Menus(ui, this);
        this.fpsEl = document.getElementById('dbg');
      }],
    ];
    this.loadTimings = {};
    for (let i = 0; i < steps.length; i++) {
      onProgress(steps[i][0], i / steps.length);
      await nextFrame();
      const t0 = performance.now();
      await steps[i][1]();
      this.loadTimings[steps[i][0]] = Math.round(performance.now() - t0);
    }
    this.scene.updateMatrixWorld(true);
    this.culler = new DistanceCuller(this.scene, this.quality.drawDistance);
    this.renderer.compile(this.scene, this.camera);
    onProgress('Ready', 1);
    this.hud.show(false);
    this.touch.show(false);
    this.toTitle();
    // Unlock audio on the first gesture anywhere (mobile autoplay rules).
    const unlock = () => {
      this.audio.unlock();
      this.audio.setVolumes(this.save.settings.sfx, this.save.settings.music);
      if (this.audio.ready && !this.audio.engine) this.audio.setEngine(this.player.spec);
    };
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);
    this.installNativeHooks();
  }

  addParkedCars() {
    const list = this.world.plan.props.parkedCars;
    const rng = new RNG(31);
    const paints = [0xeeeeee, 0x1a1a1c, 0x9da2a8, 0x5d6168, 0x8c1c1c, 0x1d3c78, 0x23402e, 0xc9b99a];
    const types = [0, 1, 3, 4, 5, 6, 2];
    const byType = new Map();
    for (const c of list) {
      const t = types[c.type % types.length];
      const key = `${t}:${Math.floor(c.x / 200)},${Math.floor(c.z / 200)}`;
      if (!byType.has(key)) byType.set(key, { t, cars: [] });
      byType.get(key).cars.push(c);
    }
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    const col = new THREE.Color();
    for (const { t, cars } of byType.values()) {
      const mesh = new THREE.InstancedMesh(this.traffic.meshes[t].geometry, this.traffic.material, cars.length);
      cars.forEach((c, i) => {
        q.setFromAxisAngle(up, c.yaw);
        m.compose(new THREE.Vector3(c.x, 0.15, c.z), q, new THREE.Vector3(1, 1, 1));
        mesh.setMatrixAt(i, m);
        mesh.setColorAt(i, col.setHex(TRAFFIC_TYPES[t].taxi ? 0xf2c230 : rng.pick(paints)));
      });
      mesh.computeBoundingSphere();
      mesh.castShadow = this.quality.shadows;
      mesh.userData.cull = 0.5;
      this.scene.add(mesh);
    }
  }

  // Start/finish arch at the foot of Ridge Drive.
  addClimbArch() {
    const mat = new THREE.MeshLambertMaterial({ color: 0x2a2d33 });
    const band = new THREE.MeshBasicMaterial({ color: 0xffb454 });
    const g = new THREE.Group();
    for (const sx of [-1, 1]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.35, 5.5, 0.35), mat);
      post.position.set(sx * 5.6, 2.75, 0);
      g.add(post);
    }
    const beam = new THREE.Mesh(new THREE.BoxGeometry(11.6, 0.9, 0.3), band);
    beam.position.y = 5.3;
    g.add(beam);
    // Checkered banner via canvas.
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 32;
    const ctx = c.getContext('2d');
    for (let i = 0; i < 32; i++) for (let j = 0; j < 4; j++) {
      ctx.fillStyle = (i + j) % 2 ? '#111' : '#eee';
      ctx.fillRect(i * 8, j * 8, 8, 8);
    }
    const t = new THREE.CanvasTexture(c);
    const flag = new THREE.Mesh(new THREE.PlaneGeometry(11, 0.7), new THREE.MeshBasicMaterial({ map: t, side: THREE.DoubleSide }));
    flag.position.set(0, 4.5, 0);
    g.add(flag);
    g.position.set(150, 0, -662);
    this.scene.add(g);
  }

  // Speed-camera gantries over the road at each trap.
  addTrapMarkers() {
    const mat = new THREE.MeshLambertMaterial({ color: 0x2a2d33 });
    const sign = new THREE.MeshBasicMaterial({ color: 0xffb454 });
    for (const t of SPEED_TRAPS) {
      const ne = nearestEdge(this.world.layout, t.x, t.z).edge;
      const g = new THREE.Group();
      const hw = ne.halfWidth + 1.2;
      for (const s of [-1, 1]) {
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.3, 6.5, 0.3), mat);
        post.position.set(s * hw, 3.25, 0);
        g.add(post);
      }
      const beam = new THREE.Mesh(new THREE.BoxGeometry(hw * 2, 0.5, 0.4), mat);
      beam.position.y = 6.4;
      g.add(beam);
      const cam = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.7, 0.7), sign);
      cam.position.set(0, 5.8, 0);
      g.add(cam);
      g.position.set(t.x, 0, t.z);
      if (ne.axis === 'x') g.rotation.y = Math.PI / 2;
      this.scene.add(g);
    }
  }

  installNativeHooks() {
    const canvas = this.renderer.domElement;
    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.persist();
      this.contextLost = true;
    });
    canvas.addEventListener('webglcontextrestored', () => location.reload());
    window.__nativePause = () => {
      if (this.state === 'drive') this.pause();
      this.audio.suspend();
      this.persist();
    };
    window.__nativeResume = () => this.audio.resume();
    window.__nativeBack = () => {
      if (this.state === 'title') {
        // Sub-screens of the dashboard (settings, coming-soon) go back first.
        if (this.menus.current && this.menus.current !== 'title') {
          this.menus.title();
          return 'handled';
        }
        return 'exit';
      }
      if (this.state === 'drive' || this.state === 'intro') {
        this.pause();
        return 'handled';
      }
      if (this.track && this.menus.current === 'mode-result') {
        this.toTitle();
        return 'handled';
      }
      if (this.state === 'loading-track') return 'handled';
      if (this.state === 'garage') {
        this.closeGarage(this.garageFrom);
        return 'handled';
      }
      if (this.state === 'photo') {
        this.exitPhotoMode();
        return 'handled';
      }
      this.resume();
      return 'handled';
    };
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        if (this.state === 'drive') this.pause();
        this.audio.suspend();
        this.persist();
      } else this.audio.resume();
    });
  }

  haptic(ms) {
    if (this.save.settings.vibration === false) return;
    try {
      if (window.AndroidBridge) window.AndroidBridge.vibrate(ms);
      else if (navigator.vibrate) navigator.vibrate(ms);
    } catch (e) {
      /* ignore */
    }
  }

  // ---------------- state transitions ----------------
  toTitle() {
    this.trackToken = (this.trackToken || 0) + 1; // cancels a track still loading
    if (this.track) {
      this.exitTrack(false);
    }
    this.persist();
    this.state = 'title';
    this.hud.show(false);
    this.touch.show(false);
    this.startBtn.classList.add('hidden');
    this.player.physics.engineOn = false;
    this.radio.stop();
    this.radio.station = -1;
    this.rig.orbit.radius = 8.5;
    this.rig.orbit.height = 2.4;
    this.rig.orbit.target.copy(this.player.position);
    this.rig.orbit.angle = this.player.physics.yaw + 2.4;
    this.titleShots.reset();
    this.titleFocus.copy(this.player.position);
    this.menus.title();
  }

  beginDrive() {
    this.audio.unlock();
    this.audio.setVolumes(this.save.settings.sfx, this.save.settings.music);
    this.menus.close();
    this.rig.pos.copy(this.camera.position);
    this.rig.yaw = this.player.physics.yaw;
    this.rig.mode = this.save.settings.camera || 'chase';
    this.player.setCockpit(this.rig.mode === 'cockpit');
    if (this.camera.position.distanceTo(this.player.position) > 25) {
      this.rig.snap(this.player);
      this.culler.timer = 0;
      this.traffic.populate(this.player.physics.x, this.player.physics.z);
      this.peds.peds.length = 0;
    }
    this.audio.ui('door');
    if (this.player.physics.engineOn) {
      this.enterDrive();
      return;
    }
    this.state = 'intro';
    this.startBtn.classList.remove('hidden', 'cranking');
    this.startBtn.querySelector('small').textContent = this.isTouch ? 'TAP' : 'ENTER';
    // Pedals are live straight away: pressing GAS starts the engine and the
    // car pulls away the moment it catches if the pedal is still held.
    this.touch.show(this.isTouch);
  }

  // ---------------- track modes (Phase 2) ----------------
  /** Build a track mode's world, hide the city and start the run. */
  async enterTrack(id, opts = {}) {
    if (!TRACK_MODES[id]) return;
    if (this.track) this.exitTrack(false);
    this.menus.loading(`Building ${opts.title || 'track'}...`);
    this.state = 'loading-track';
    const token = (this.trackToken = (this.trackToken || 0) + 1);
    await nextFrame();
    await nextFrame();
    const t0 = performance.now();
    const mode = createMode(id, this, opts);
    mode.name = opts.title || id;
    await mode.build();
    this.trackBuildMs = Math.round(performance.now() - t0);
    // Left the loading screen meanwhile (or another track was requested): drop it.
    if (token !== this.trackToken || this.state !== 'loading-track') {
      mode.dispose();
      return;
    }
    const p = this.player.physics;
    this.cityReturn = this.cityReturn || { x: p.x, z: p.z, yaw: p.yaw, engineOn: p.engineOn };
    this.setCityVisible(false);
    this.scene.add(mode.group);
    this.track = mode;
    this.trackId = id;
    this.trackOpts = opts;
    this.restartTrack();
  }

  restartTrack() {
    const t = this.track;
    if (!t) return;
    const sp = t.start();
    this.player.teleport(sp.x, sp.z, sp.yaw);
    this.player.physics.engineOn = true;
    this.player.groundY = t.heightAt(sp.x, sp.z);
    this.player.air.y = this.player.groundY;
    this.player.updateVisuals(0);
    this.effects.clearMarks();
    this.nitro.tank = 1;
    this.trackDone = false;
    this.resultTimer = 0;
    this.panelTimer = 0;
    this.menus.close();
    this.state = 'drive';
    this.rig.mode = this.save.settings.camera || 'chase';
    this.player.setCockpit(this.rig.mode === 'cockpit');
    this.rig.collision = t.collision;
    this.rig.snap(this.player);
    this.startBtn.classList.add('hidden');
    this.hud.setTrackMode(true);
    this.hud.show(true);
    this.touch.show(this.isTouch);
    this.audio.unlock();
    if (this.audio.ready && (!this.audio.engine || this.audio.engine.spec !== this.player.spec)) this.audio.setEngine(this.player.spec);
  }

  /** Tear the track down and put the car back where it was in the city. */
  exitTrack(toTitle = true) {
    const t = this.track;
    if (!t) return;
    this.scene.remove(t.group);
    t.dispose();
    this.track = null;
    this.setCityVisible(true);
    this.hud.setTrackMode(false);
    this.rig.collision = this.world.collision;
    this.effects.clearMarks();
    const r = this.cityReturn || SPAWN;
    this.cityReturn = null;
    this.player.teleport(r.x, r.z, r.yaw);
    this.player.physics.engineOn = !!r.engineOn;
    this.player.groundY = this.world.ground.heightAt(r.x, r.z);
    this.player.air.y = this.player.groundY;
    this.player.updateVisuals(0);
    this.culler.timer = 0;
    this.traffic.populate(r.x, r.z);
    this.peds.peds.length = 0;
    this.rig.snap(this.player);
    if (toTitle) this.toTitle();
  }

  /** Run over: bank the cash, keep records, show the results screen. */
  finishTrack() {
    const t = this.track;
    const res = t.result();
    res.cash = Math.max(0, Math.round(res.cash || 0));
    this.save.cash += res.cash;
    const rec = res.record;
    if (rec) {
      const m = (this.save.modes = this.save.modes || {});
      const prev = m[rec.key] || {};
      res.newRecord = false;
      for (const [k, v] of Object.entries(rec)) {
        // Only real results count (an empty run is not a record).
        if (k === 'key' || v === null || v === undefined || !(v > 0)) continue;
        const lowerBetter = k === 't100' || k === 'time';
        const better = prev[k] === undefined || (lowerBetter ? v < prev[k] : v > prev[k]);
        if (better) {
          prev[k] = v;
          res.newRecord = true;
        }
      }
      m[rec.key] = prev;
      res.best = prev;
    }
    this.persist();
    this.audio.ui(res.cash > 0 ? 'success' : 'checkpoint');
    this.modal();
    this.menus.modeResult(res);
  }

  /** Hide/restore everything that belongs to the city (sky, sun and the car stay). */
  setCityVisible(on) {
    if (on) {
      for (const o of this.hiddenCity || []) o.visible = true;
      this.hiddenCity = [];
      return;
    }
    const pl = this.player;
    const keep = new Set([this.env.sky, this.env.hemi, this.env.sun, this.env.sun.target, pl.model.root, pl.headlightPool, pl.headGlow, pl.tailGlow,
      this.effects.skid, this.effects.points, this.weather.mesh]);
    this.hiddenCity = [];
    for (const o of this.scene.children) {
      if (keep.has(o) || !o.visible) continue;
      o.visible = false;
      this.hiddenCity.push(o);
    }
  }

  updateTrack(dt, ev, driving) {
    const t = this.track;
    const p = this.player.physics;
    const events = [];
    t.time += dt;
    t.update(dt, { p, player: this.player, ev, events, dt, driving, boosting: p.boosting, input: this.input.state });
    for (const e of events) {
      if (e.type === 'toast') this.hud.toast(e.text, e.tone || 'info');
      else if (e.type === 'nitro') {
        this.nitro.reward(PICKUP.refill);
        this.audio.ui('pickup');
        this.hud.toast('NITRO +35%', 'info');
        this.haptic(20);
      } else if (e.type === 'go') {
        this.audio.ui('go');
        this.haptic(60);
      } else if (e.type === 'beep') this.audio.ui('beep');
      else if (e.type === 'checkpoint') {
        this.audio.ui('checkpoint');
        this.haptic(25);
        if (e.text) this.hud.toast(e.text, 'good');
      } else if (e.type === 'nearMiss') {
        this.audio.ui('nearmiss');
        this.nitro.reward(0.08);
        this.hud.toast(e.text, 'good');
      } else if (e.type === 'combo') this.audio.ui('combo');
      else if (e.type === 'reset') {
        this.player.teleport(e.x, e.z, e.yaw);
        this.player.physics.engineOn = true;
        this.player.groundY = t.heightAt(e.x, e.z);
        this.player.air.y = this.player.groundY;
        this.rig.snap(this.player);
        this.hud.toast(e.text || 'Back on track', 'info');
      } else if (e.type === 'shift') {
        // Floating origin: everything moved by (dx, dz).
        this.player.physics.x += e.dx;
        this.player.physics.z += e.dz;
        this.rig.pos.x += e.dx;
        this.rig.pos.z += e.dz;
        this.camera.position.x += e.dx;
        this.camera.position.z += e.dz;
        this.effects.clearMarks();
        this.player.updateVisuals(0);
      }
    }
    if (driving) {
      this.save.stats.distance += p.speed * dt;
      this.save.stats.topSpeed = Math.max(this.save.stats.topSpeed, p.speed);
      this.save.stats.playTime += dt;
    }
    this.panelTimer -= dt;
    if (this.panelTimer <= 0) {
      this.panelTimer = 0.25;
      this.hud.modePanel(t.panel());
    }
    if (t.finished && !this.trackDone) {
      this.trackDone = true;
      this.resultTimer = 1.4;
    }
    if (this.trackDone && this.resultTimer > 0) {
      this.resultTimer -= dt;
      if (this.resultTimer <= 0 && this.state === 'drive') this.finishTrack();
    }
  }

  /** Dashboard modes that run on existing gameplay (Parking, Mission). */
  startMode(id) {
    this.pendingMode = id;
    this.beginDrive();
  }

  runPendingMode() {
    const id = this.pendingMode;
    this.pendingMode = null;
    if (id === 'parking') {
      const p = this.player.physics;
      let offer = this.jobs.offers.find((o) => o.kind === 'parking');
      for (let i = 0; i < 6 && !offer; i++) {
        this.jobs.refreshOffers(p.x, p.z);
        offer = this.jobs.offers.find((o) => o.kind === 'parking');
      }
      if (offer) this.setWaypointToOffer(offer);
    } else if (id === 'mission') {
      this.pause(false);
      this.menus.jobs();
    }
  }

  startEngine() {
    if (this.state !== 'intro' || this.cranking) return;
    this.cranking = true;
    this.startBtn.classList.add('cranking');
    this.audio.unlock();
    if (!this.audio.engine) this.audio.setEngine(this.player.spec);
    this.haptic(30);
    this.audio.crank(this.player.spec, () => {
      this.cranking = false;
      this.player.physics.engineOn = true;
      if (this.state !== 'intro') {
        // Paused mid-crank: resume straight into driving later.
        if (this.state === 'paused') this.prevState = 'drive';
        return;
      }
      this.player.physics.rpm = this.player.spec.electric ? 0 : this.player.spec.peakRpm * 0.45;
      this.haptic(60);
      if (!this.player.spec.electric) {
        const p = this.player.physics;
        for (let i = 0; i < 8; i++) {
          this.effects.emit(p.x + Math.sin(p.yaw) * 2.4, 0.4, p.z + Math.cos(p.yaw) * 2.4, Math.random() - 0.5, 0.4, Math.random() - 0.5, 0.3, 1.4, [0.6, 0.6, 0.62], 0.25, 1);
        }
      }
      this.enterDrive();
    });
  }

  enterDrive() {
    this.state = 'drive';
    this.cranking = false;
    this.startBtn.classList.add('hidden');
    this.hud.show(true);
    this.hud.setCash(this.save.cash);
    this.touch.show(this.isTouch);
    if (this.radio.station < 0 && this.save.settings.music > 0 && !this.radioStarted) {
      this.radioStarted = true;
      this.radio.set(0);
      this.hud.radio(this.radio.name);
    }
    if (!this.save.tutorialDone) {
      this.save.tutorialDone = true;
      this.showCoach();
      setTimeout(() => this.hud.toast('Glowing pillars are jobs. Drive into one!', 'gold'), 9000);
      setTimeout(() => this.hud.toast('Find all 12 postcard spots around the bay', 'info'), 13000);
    }
    const d = districtAt(this.player.physics.x, this.player.physics.z);
    this.hud.banner('Welcome to', DISTRICTS[d].name);
    this.modeTimer = 0.4; // a pending dashboard mode starts shortly after (frame-driven)
    this.lastDistrict = d;
    this.streetTimer = 0;
  }

  // First-drive coach marks pointing at the controls.
  showCoach() {
    const el = document.createElement('div');
    el.className = 'coach';
    el.innerHTML = this.isTouch
      ? `<div class="tip t-wheel">Drag the wheel to steer</div>
         <div class="tip t-gas">Hold GAS to go</div>
         <div class="tip t-brake">BRAKE • hold when stopped to reverse</div>`
      : `<div class="tip keys">W / ↑ accelerate • S / ↓ brake &amp; reverse<br>A D / ← → steer • Space handbrake<br>C camera • M map • J jobs • Esc pause</div>`;
    document.getElementById('ui').appendChild(el);
    const done = () => {
      el.style.transition = 'opacity 0.6s';
      el.style.opacity = '0';
      setTimeout(() => el.remove(), 700);
    };
    setTimeout(done, 9000);
  }

  pause(showMenu = true) {
    if (this.state !== 'drive' && this.state !== 'modal' && this.state !== 'intro') {
      if (showMenu && this.state === 'paused') this.menus.pause();
      return;
    }
    this.prevState = this.state === 'intro' ? 'intro' : 'drive';
    this.state = 'paused';
    document.querySelectorAll('.coach').forEach((c) => c.remove());
    this.audio.horn(false);
    this.audio.quiet();
    this.touch.show(false);
    this.startBtn.classList.add('hidden');
    this.input.touch.throttle = this.input.touch.brake = 0;
    this.input.touch.boost = false;
    this.rig.boost = false;
    this.hud.nitro(this.nitro.tank, false);
    this.persist();
    if (showMenu) this.menus.pause();
  }

  resume() {
    this.menus.close();
    if (this.prevState === 'intro') {
      this.state = 'intro';
      this.startBtn.classList.remove('hidden');
      this.touch.show(this.isTouch);
      return;
    }
    this.state = 'drive';
    this.hud.show(true);
    this.touch.show(this.isTouch);
  }

  modal() {
    this.audio.quiet();
    this.state = 'modal';
    this.prevState = 'drive';
    this.touch.show(false);
    this.input.touch.throttle = this.input.touch.brake = 0;
  }

  // ---------------- photo mode ----------------
  photoMode() {
    this.state = 'photo';
    this.hud.show(false);
    this.touch.show(false);
    const p = this.player.physics;
    const o = this.rig.orbit;
    o.target.copy(this.player.position);
    o.angle = p.yaw + Math.PI * 0.8;
    o.radius = 8;
    o.height = 2.2;
    const vg = document.getElementById('vignette');
    vg.style.background = '';
    this.vigLevel = 0;
    vg.classList.add('strong');
    this.menus.photo();
  }

  exitPhotoMode() {
    document.getElementById('vignette').classList.remove('strong');
    this.state = 'paused';
    this.menus.pause();
  }

  // ---------------- garage ----------------
  openGarage(from) {
    this.garageFrom = from;
    // Showroom: Meridian Plaza, an open square with the fountain behind.
    const p = this.player.physics;
    this.garageReturn = { x: p.x, z: p.z, yaw: p.yaw, engineOn: p.engineOn };
    this.player.teleport(-30, -60, Math.PI * 0.75);
    this.culler.timer = 0;
    this.player.groundY = 0.15;
    this.player.updateVisuals(0);
    this.rig.orbit.target.copy(this.player.position);
    this.state = 'garage';
    this.hud.show(false);
    this.touch.show(false);
    this.startBtn.classList.add('hidden');
    this.rig.orbit.radius = 7.6;
    this.rig.orbit.height = 1.8;
    const idx = Math.max(0, CARS.findIndex((c) => c.id === this.save.car));
    this.menus.garage(idx, from);
  }

  previewCar(spec, color) {
    if (this.player.spec !== spec) {
      this.envMapper.unregister(this.player.model.mats);
      const engineOn = this.player.physics.engineOn;
      this.player.setCar(spec, color);
      this.player.physics.engineOn = engineOn;
      this.envMapper.register(this.player.model.mats);
      this.player.updateVisuals(0);
    } else this.player.setColor(color);
  }

  buyCar(spec) {
    if (this.save.cash < spec.price || this.save.owned.includes(spec.id)) return false;
    this.save.cash -= spec.price;
    this.save.owned.push(spec.id);
    this.persist();
    return true;
  }

  selectCar(spec, colorIdx) {
    this.save.car = spec.id;
    this.save.colors[spec.id] = colorIdx;
    if (this.audio.ready) this.audio.setEngine(spec);
    this.persist();
  }

  closeGarage(from) {
    const spec = CAR_BY_ID[this.save.car];
    this.previewCar(spec, spec.colors[this.save.colors[spec.id] || 0]);
    const r = this.garageReturn;
    if (r) {
      this.player.teleport(r.x, r.z, r.yaw);
      this.culler.timer = 0;
      this.player.physics.engineOn = r.engineOn;
      this.player.groundY = this.world.ground.heightAt(r.x, r.z);
      this.player.updateVisuals(0);
      this.rig.snap(this.player);
      this.garageReturn = null;
    }
    if (this.audio.ready && (!this.audio.engine || this.audio.engine.spec !== spec)) this.audio.setEngine(spec);
    if (from === 'title') {
      this.state = 'title';
      this.menus.title();
    } else {
      this.state = 'paused';
      this.menus.pause();
    }
  }

  // ---------------- settings ----------------
  applySetting(k, v) {
    const s = this.save.settings;
    s[k] = v;
    if (k === 'quality') {
      this.persist();
      location.reload();
      return;
    }
    if (k === 'steering') this.touch.setMode(v);
    if (k === 'sensitivity') this.input.sensitivity = v;
    if (k === 'wheelRotation') setWheelRotation(v);
    if (k === 'music' || k === 'sfx') this.audio.setVolumes(s.sfx, s.music);
    if (k === 'units') this.hud.setUnits(v);
    if (k === 'weather') this.weather.setEnabled(v);
    if (k === 'bloom') this.post.setBloom(v ?? this.quality.bloom);
    if (k === 'fpsCap') {
      this.perf.cap = v;
      this.perf.autoCap = 0;
      this.perf.lowSeconds = 0;
    }
    this.persist();
  }

  wipeProgress() {
    resetSave();
    this.save = loadSave();
    this.wiped = true;
    location.reload();
  }

  // ---------------- controls ----------------
  cycleCamera() {
    const m = this.rig.cycle();
    this.player.setCockpit(m === 'cockpit');
    this.save.settings.camera = m;
    this.hud.toast(`${m.toUpperCase()} CAM`, 'info');
  }

  cycleRadio() {
    this.audio.unlock();
    const name = this.radio.cycle();
    this.hud.radio(name);
  }

  toggleLights() {
    this.player.lightsOn = !this.player.lightsOn;
    this.hud.toast(this.player.lightsOn ? 'Headlights on' : 'Headlights auto', 'info');
  }

  // Put the car back on the nearest kerb-side lane, facing traffic flow.
  recoverCar() {
    const p = this.player.physics;
    let best = null;
    let bd = Infinity;
    for (const l of this.traffic.graph.lanes) {
      if (l.k !== l.lanes - 1) continue;
      const a = l.path.pts[0];
      const b = l.path.pts[1];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const t = clamp(((p.x - a.x) * dx + (p.z - a.z) * dz) / (dx * dx + dz * dz), 0.1, 0.9);
      const x = a.x + dx * t;
      const z = a.z + dz * t;
      const d = Math.hypot(x - p.x, z - p.z);
      if (d < bd) {
        bd = d;
        best = { x, z, yaw: Math.atan2(-l.dx, -l.dz) };
      }
    }
    if (best) {
      this.player.teleport(best.x, best.z, best.yaw);
      this.player.physics.engineOn = true;
      this.player.groundY = 0;
      this.rig.snap(this.player);
      this.culler.timer = 0; // refresh distance culling at the new spot
    }
  }

  // ---------------- waypoints & jobs ----------------
  setWaypoint(x, z) {
    this.waypoint = { x, z };
    this.routeTimer = 0;
  }

  setWaypointToOffer(offer) {
    this.setWaypoint(offer.start.x, offer.start.z);
    this.hud.toast(`GPS set: ${JOB_TYPES[offer.kind].label}`, 'info');
  }

  mapState() {
    const job = this.jobs.active;
    return {
      route: this.route,
      offers: job ? [] : this.jobs.offers,
      target: job ? job.target : this.waypoint,
      found: this.discovery.found,
      routeColor: job ? JOB_TYPES[job.kind].color : '#ffb454',
    };
  }

  /** Ramps + nitro canisters along a mission route. */
  applyExtras(pts, opts) {
    this.clearExtras();
    const plan = planExtras(pts, opts);
    for (const r of plan.ramps) this.missionRamps.add({ ...r, baseY: this.world.ground.baseHeightAt(r.x, r.z) });
    for (const pk of plan.pickups) this.missionPickups.add(pk.x, pk.z, this.world.ground.baseHeightAt(pk.x, pk.z), { respawn: false });
    this.world.ground.jumps = this.missionRamps.count > 0;
    if (plan.ramps.length) this.hud.toast(`${plan.ramps.length} stunt ramp${plan.ramps.length > 1 ? 's' : ''} + nitro on your route`, 'info');
    return plan;
  }

  clearExtras() {
    if (!this.missionRamps) return;
    this.missionRamps.clear();
    this.missionPickups.clear();
    this.world.ground.jumps = false;
  }

  /** Route polyline for a job (sprint gates, or GPS legs through the stops). */
  jobRoute(job, from) {
    const o = job.offer;
    if (job.kind === 'sprint') return o.gates;
    const legs = [];
    const stops = job.kind === 'delivery' ? o.stops : o.dest ? [o.dest] : [];
    let a = from;
    for (const b of stops) {
      const r = findRoute(this.world.layout, a.x, a.z, b.x, b.z);
      if (legs.length) r.shift();
      legs.push(...r);
      a = b;
    }
    return legs;
  }

  onJobEvent(ev) {
    const hud = this.hud;
    switch (ev.type) {
      case 'start':
        if (ev.job.kind === 'sprint' || ev.job.kind === 'delivery') this.applyExtras(this.jobRoute(ev.job, ev.job.offer.start), { ramps: true });
        this.waypoint = null;
        this.routeTimer = 0;
        hud.toast(JOB_TYPES[ev.job.kind].label.toUpperCase(), 'gold');
        this.audio.ui('checkpoint');
        if (ev.job.kind === 'parking') this.bayMarker.show(ev.job.offer.bay, 0.15);
        if (ev.job.kind === 'sprint') hud.toast('GO!', 'good');
        break;
      case 'pickup':
        // Taxi: nitro canisters along the fare (no ramps - think of the passenger).
        this.applyExtras(this.jobRoute(ev.job, ev.job.offer.start), { ramps: false });
        this.audio.ui('door');
        hud.say(ev.job.offer.name, `Hi! Take me to ${ev.job.offer.place}, please.`);
        this.routeTimer = 0;
        break;
      case 'say':
        hud.say(ev.who, ev.text);
        break;
      case 'checkpoint':
        this.audio.ui('checkpoint');
        this.haptic(25);
        this.routeTimer = 0;
        break;
      case 'toast':
        hud.toast(ev.text, ev.tone);
        break;
      case 'cancel':
        this.clearExtras();
        this.bayMarker.hide();
        this.routeTimer = 0;
        break;
      case 'finish': {
        const r = ev.result;
        this.clearExtras();
        this.bayMarker.hide();
        this.routeTimer = 0;
        if (r.success) {
          this.save.cash += r.pay;
          this.save.stats.jobs++;
          this.audio.ui('success');
          this.haptic(80);
        } else this.audio.ui('fail');
        this.persist();
        this.jobs.refreshOffers(this.player.physics.x, this.player.physics.z);
        setTimeout(() => {
          if (this.state !== 'drive') return;
          this.modal();
          this.menus.result(r);
        }, 600);
        break;
      }
      default:
        break;
    }
  }

  // ---------------- main loop ----------------
  start() {
    let last = performance.now();
    const loop = (now) => {
      requestAnimationFrame(loop);
      // Frame pacing: with a 30 fps cap, skip vsyncs so frames land evenly.
      const cap = this.perf.frameCap();
      if (cap && now - last < 1000 / cap - 4) return;
      // Up to 75 ms per frame stays real-time (no slow motion below 20 fps).
      const dt = Math.min((now - last) / 1000, 0.075);
      last = now;
      try {
        this.frame(dt);
      } catch (e) {
        console.error(e);
      }
    };
    requestAnimationFrame(loop);
  }

  frame(dt) {
    this.clock += dt;
    this.perf.tick(dt);
    // One-time hint if the device is struggling even at reduced resolution.
    if (this.state === 'drive' && !this.lowTipShown && this.qualityName !== 'low') {
      this.slowTime = this.perf.fps < 24 ? (this.slowTime || 0) + dt : 0;
      if (this.slowTime > 10) {
        this.lowTipShown = true;
        this.hud.toast('Tip: Settings → Graphics → Low for smoother driving', 'info');
      }
    }
    this.input.update(dt);
    this.touch.update(dt);
    this.handleKeys();
    const live = this.state === 'drive' || this.state === 'intro' || this.state === 'title' || this.state === 'garage' || this.state === 'photo';
    if (this.save.settings.timeFlow && live) this.hour = (this.hour + dt * this.timeScale) % 24;
    this.env.setHour(this.hour);
    const p = this.player.physics;

    if (this.state === 'drive' || this.state === 'intro') {
      this.updateDrive(dt);
    } else if (this.state === 'photo') {
      // Frozen car, living world, free orbit camera.
      this.audio.quiet();
      this.traffic.update(dt, p, null);
      this.peds.update(dt, p);
      this.rig.updateOrbit(dt, this.player.position, 0);
      this.player.updateVisuals(dt);
    } else if (this.state === 'title' && !this.freezeCam) {
      // Cinematic title sequence; traffic lives around whatever is on screen.
      this.audio.quiet();
      const shot = this.titleShots.update(dt);
      const focus = shot.car || !shot.focus ? p : { x: shot.focus.x, z: shot.focus.z, yaw: 0, vx: 0, vz: 0, halfW: 0.5, halfL: 0.5, speed: 0 };
      if (shot.cut) {
        this.culler.timer = 0;
        this.traffic.populate(focus.x, focus.z);
        this.peds.peds.length = 0;
        if (shot.car) {
          this.rig.orbit.target.copy(this.player.position);
          this.rig.orbit.angle = p.yaw + 2.4;
        }
      }
      this.traffic.update(dt, focus, null);
      this.peds.update(dt, focus);
      if (shot.car) this.rig.updateOrbit(dt, this.player.position, 0.08);
      this.titleFocus.set(focus.x, 0, focus.z);
      this.player.updateVisuals(dt);
    } else if (this.state === 'title' || this.state === 'garage') {
      // Idle world: traffic keeps flowing while the camera orbits the car.
      this.audio.quiet();
      this.traffic.update(dt, p, null);
      this.peds.update(dt, p);
      if (!this.freezeCam) this.rig.updateOrbit(dt, this.player.position, this.state === 'garage' ? 0.22 : 0.08, this.state === 'garage' && window.innerWidth > window.innerHeight ? 1.5 : 0);
      this.player.updateVisuals(dt);
    }
    if (live) {
      const rain = this.weather.update(dt, this.camera, { x: p.vx, z: p.vz });
      this.env.rain = rain;
      p.wet = rain;
      this.traffic.rain = rain;
      // Fewer cars between 1am and 5am.
      const h = this.hour;
      this.traffic.density = h >= 1 && h < 5 ? 0.45 : h >= 0 && h < 1 ? 0.7 : h >= 5 && h < 6 ? 0.7 : 1;
      this.audio.setRain(rain);
      for (const e of this.weather.events) {
        if (e.type === 'thunder') this.audio.thunder(e.delay);
        if (e.type === 'rainStart' && this.state === 'drive') this.hud.toast('Rain rolling in. Roads are slippery', 'info');
      }
      if (!this.track) this.life.update(dt, this.env.night, this.player.position);
      // The ferry sounds its horn now and then.
      this.hornTimer = (this.hornTimer ?? 40) - dt;
      if (this.hornTimer <= 0 && this.state === 'drive' && !this.track) {
        this.hornTimer = 70 + Math.random() * 60;
        const fp = this.life.ferry.position;
        this.audio.shipHorn(Math.hypot(fp.x - p.x, fp.z - p.z));
      }
      if (!this.track) {
        this.signals.update(this.traffic.time);
        this.traffic.render(this.env.night, this.camera.position);
        this.peds.render();
      }
      this.effects.update(dt);
    }
    this.env.update(dt, this.clock, this.state === 'title' && !this.freezeCam ? this.titleFocus : this.player.position);
    if (this.weather.flash > 0) this.renderer.toneMappingExposure += this.weather.flash * 1.4;
    // City LOD/culling/streaming is paused while a track replaces the city.
    if (!this.track) {
      const lodForce = this.culler.timer <= 0; // teleports reset the culler timer
      this.culler.update(dt, this.camera.position);
      if (this.world.lod) this.world.lod.update(dt, this.camera.position, lodForce);
      if (this.world.streamer) this.world.streamer.update(this.camera.position, lodForce);
    }
    if (this.track && this.track.frame) this.track.frame(dt, this.camera.position);
    this.envMapper.refresh();
    for (const m of this.offerMarkers) {
      const mp = m.group.position;
      m.update(this.clock, Math.hypot(this.camera.position.x - mp.x, this.camera.position.z - mp.z));
    }
    const tm = this.targetMarker.group.position;
    this.targetMarker.update(this.clock, Math.hypot(this.camera.position.x - tm.x, this.camera.position.z - tm.z));
    this.post.render(dt);
    if (this.fpsEl) this.fpsEl.textContent = this.save.settings.showFps ? `${this.perf.fps} fps${this.perf.frameCap() ? ' (cap 30)' : ''} • ${this.perf.scale.toFixed(2)}x • ${this.renderer.info.render.calls} calls` : '';
    this.input.endFrame();
  }

  handleKeys() {
    const i = this.input;
    if (i.hit('Escape') || i.hit('KeyP')) {
      if (this.state === 'drive' || this.state === 'intro') this.pause();
      else if (this.state === 'paused' || this.state === 'modal') this.resume();
    }
    if (this.state === 'intro' && (i.hit('Enter') || i.hit('KeyW') || i.hit('ArrowUp'))) this.startEngine();
    if (this.state === 'title' && i.hit('Enter')) this.beginDrive();
    if (this.state !== 'drive') return;
    if (i.hit('KeyC')) this.cycleCamera();
    if (i.hit('KeyR')) this.cycleRadio();
    if (i.hit('KeyL')) this.toggleLights();
    if (i.hit('KeyT')) this.recoverCar();
    if (i.hit('KeyM')) {
      this.pause(false);
      this.menus.map('hud');
    }
    if (i.hit('KeyJ')) {
      this.pause(false);
      this.menus.jobs();
    }
    if (i.hit('KeyH')) this.audio.horn(true);
    else if (!i.down('KeyH') && this.audio.hornNodes && this.hornKey) this.audio.horn(false);
    this.hornKey = i.down('KeyH');
  }

  updateDrive(dt) {
    const player = this.player;
    const p = player.physics;
    const driving = this.state === 'drive';
    const track = this.track;
    if (this.state === 'intro' && this.input.state.throttle > 0.1) this.startEngine();
    // Track countdowns hold the car on the line.
    const hold = !!(track && track.holdInput && track.holdInput());
    const input = driving && !hold ? this.input.state : { throttle: 0, brake: 0, steer: 0, handbrake: true, boost: false };
    // Nitro: the tank decides whether the held button actually fires.
    input.boost = this.nitro.update(dt, driving && !hold && this.input.state.boost, p.speed);
    // ---- physics ----
    const camFwd = { x: -Math.sin(this.rig.yaw), z: -Math.cos(this.rig.yaw) };
    if (!this.cityWorld) {
      this.cityWorld = { collision: this.world.collision, ground: this.world.ground, dynamic: (ph) => this.traffic.collidePlayer(ph) };
    }
    player.update(dt, input, track ? track.world : this.cityWorld);
    const ev = player.events;
    if (!track) {
      this.traffic.update(dt, p, camFwd);
      this.peds.update(dt, p);
    }
    // ---- feedback ----
    if (ev.impact > 1.5) {
      this.audio.impact(ev.impact);
      this.rig.addShake(Math.min(1, ev.impact / 10));
      this.haptic(Math.min(120, 20 + ev.impact * 8));
    }
    if (ev.curb > 1.2) {
      this.audio.curb(ev.curb);
      this.rig.addShake(0.12);
    }
    // ---- jumps ----
    if (ev.takeoff) this.audio.ui('whoosh');
    if (ev.landing > 2) {
      this.audio.impact(Math.min(8, ev.landing * 0.7));
      this.rig.addShake(Math.min(0.8, ev.landing / 12));
      this.haptic(Math.min(90, 15 + ev.landing * 6));
    }
    if (ev.airtime > 0.45 && driving) {
      // Air time pays out and tops up the nitro, everywhere.
      const cash = Math.round(ev.airtime * 70);
      if (track) track.cash += cash;
      else this.save.cash += cash;
      this.nitro.reward(0.1);
      this.hud.toast(`AIR ${ev.airtime.toFixed(1)} s  +$${cash}`, 'gold');
    }
    if (ev.rough > 0.3) this.rig.addShake(ev.rough * 0.02);
    if (track) {
      this.updateTrack(dt, ev, driving);
    } else {
    for (const e of this.traffic.events) {
      if (e.type === 'honk') this.audio.honk(e.x - p.x, e.z - p.z, p.yaw, e.angry);
    }
    // ---- water ----
    if (ev.splash && this.respawnTimer <= 0) {
      this.respawnTimer = 1.6;
      this.audio.splash();
      this.effects.splash(p.x, p.z);
      this.hud.toast('SPLASH! Towing you back...', 'bad');
    }
    if (this.respawnTimer > 0) {
      this.respawnTimer -= dt;
      p.vx *= Math.exp(-3 * dt);
      p.vz *= Math.exp(-3 * dt);
      if (this.respawnTimer <= 0) this.recoverCar();
    }
    // ---- red lights ----
    let ranRed = false;
    const ne = this.nodeAt(p.x, p.z);
    if (ne !== this.inNode) {
      if (ne >= 0 && p.speed > 4 && driving) {
        const node = this.world.layout.nodes[ne];
        const axis = Math.abs(p.vx) > Math.abs(p.vz) ? 'x' : 'z';
        if (node.signal && signalState(node, axis, this.traffic.time) === 'red') {
          ranRed = true;
          this.hud.toast('RED LIGHT', 'bad');
        }
      }
      this.inNode = ne;
    }
    // ---- gameplay ----
    if (driving && this.pendingMode) {
      this.modeTimer -= dt;
      if (this.modeTimer <= 0) this.runPendingMode();
    }
    if (this.missionPickups.items.length && this.missionPickups.update(dt, p.x, player.groundY, p.z)) {
      this.nitro.reward(PICKUP.refill);
      this.audio.ui('pickup');
      this.hud.toast('NITRO +35%', 'info');
      this.haptic(20);
    }
    if (driving) {
      this.updateJobs(dt, { impact: ev.impact, curb: ev.curb, ranRed });
      const rewards = this.style.update(dt, p, this.traffic, ev.impact);
      this.hud.drift(this.style.driftActive ? this.style.drift : 0);
      for (const r of rewards) {
        if (r.type === 'drift') {
          this.save.cash += r.cash;
          this.nitro.reward(0.12);
          this.save.stats.bestDrift = Math.max(this.save.stats.bestDrift, r.points);
          this.hud.toast(`DRIFT ${r.points}  +$${r.cash}`, 'gold');
          this.audio.ui('cash');
        } else if (r.type === 'nearMiss') {
          this.save.cash += r.cash;
          this.nitro.reward(0.06);
          this.hud.toast(`NEAR MISS +$${r.cash}`, 'good');
        } else if (r.type === 'driftFail') this.hud.toast('DRIFT LOST', 'bad');
      }
      const climb = this.climb.update(dt, p);
      if (climb) {
        if (climb.type === 'start') {
          this.hud.toast('HILL CLIMB  GO!', 'gold');
          this.audio.ui('checkpoint');
        } else if (climb.type === 'abort') {
          this.hud.toast('Hill climb abandoned', 'bad');
        } else {
          this.save.cash += climb.cash;
          const medal = climb.medal ? `${climb.medal.toUpperCase()} ` : '';
          this.hud.toast(`HILL CLIMB ${climb.time.toFixed(1)}s  ${medal}${climb.record ? 'NEW BEST' : `(best ${climb.best}s)`}`, climb.medal ? 'gold' : 'info');
          if (climb.cash) this.hud.toast(`+$${climb.cash}`, 'good');
          this.audio.ui(climb.medal ? 'success' : 'checkpoint');
          this.persist();
        }
      }
      if (this.climb.active) this.hud.timer(`HILL CLIMB  ${this.climb.t.toFixed(1)}s`);
      else this.hud.timer('');
      const trap = this.traps.check(p, dt);
      if (trap) {
        if (trap.record) {
          this.save.cash += trap.cash;
          this.hud.toast(`SPEED TRAP ${trap.kmh} km/h  NEW RECORD +$${trap.cash}`, 'gold');
          this.audio.ui('cash');
        } else this.hud.toast(`SPEED TRAP ${trap.kmh} km/h  (best ${trap.best})`, 'info');
        this.haptic(30);
      }
      const pc = this.discovery.check(p.x, p.z);
      if (pc) {
        // Non-blocking: a card slides in; the album lives in the pause menu.
        const reward = 300;
        this.save.cash += reward;
        this.audio.ui('postcard');
        this.haptic(40);
        this.persist();
        this.hud.postcard(pc.name, reward, this.discovery.count, POSTCARDS.length);
      }
      this.save.stats.distance += p.speed * dt;
      this.save.stats.topSpeed = Math.max(this.save.stats.topSpeed, p.speed);
      this.save.stats.playTime += dt;
    }
    } // end city branch
    // ---- effects, audio, camera ----
    const surface = SURF_NAMES[player.surfaceType];
    this.effects.carEffects(player, dt, surface);
    this.audio.updateEngine(p, dt);
    // ---- nitro feedback: flames, FOV punch, speed lines, roar ----
    const boosting = p.boosting;
    if (boosting) this.effects.nitroFlames(player, dt);
    this.rig.boost = boosting;
    this.audio.nitro(boosting);
    this.hud.nitro(this.nitro.tank, boosting);
    this.touch.setNitro(this.nitro.tank, boosting);
    // Gear-change punch: tiny camera kick + haptic tick.
    if (p.shiftEvent > 0 && p.throttleOut > 0.5) {
      this.rig.addShake(0.07);
      this.haptic(12);
    }
    // Speed vignette: edges close in a little at high speed.
    const vig = Math.min(1, Math.max(0, (p.speed - 25) / 35));
    if (Math.abs(vig - (this.vigLevel || 0)) > 0.02) {
      this.vigLevel = vig;
      this.vignetteEl = this.vignetteEl || document.getElementById('vignette');
      this.vignetteEl.style.background = `radial-gradient(ellipse at 50% 55%, rgba(0,0,0,0) ${55 - vig * 15}%, rgba(0,0,0,${0.38 + vig * 0.22}) 100%)`;
    }
    // Backfire flash from the exhaust on hard upshifts (sporty engines only).
    if (p.shiftEvent > 0 && player.spec.sound.pop > 0.3 && p.throttleOut > 0.7) {
      const ex = player.model.parts.exhaust;
      const fx = -Math.sin(p.yaw);
      const fz = -Math.cos(p.yaw);
      const rx = Math.cos(p.yaw);
      const rz = -Math.sin(p.yaw);
      const wx = p.x + rx * ex.x + fx * -ex.z;
      const wz = p.z + rz * ex.x + fz * -ex.z;
      for (let i = 0; i < 4; i++) {
        this.effects.emit(wx - fx * 0.2, player.groundY + ex.y, wz - fz * 0.2, -fx * 3 + (Math.random() - 0.5), 0.2, -fz * 3 + (Math.random() - 0.5), 0.22, 0.18, [1.0, 0.55, 0.15], 0.9, 1.5);
      }
    }
    this.audio.updateWorld(dt, {
      speed: p.speed, skid: p.skid, surface, night: this.env.night,
      beachDist: track ? 9999 : Math.max(0, SHORE_Z - 40 - p.z), district: track ? 'track' : this.lastDistrict,
    });
    this.rig.lookBack = this.input.down('KeyB');
    const pj = this.jobs.active;
    this.rig.parkingAssist = !track && !!(pj && pj.kind === 'parking' && pj.dist !== undefined && pj.dist < 30 && p.speed < 6);
    if (!this.freezeCam) this.rig.update(dt, player);
    // ---- HUD ----
    if (track) {
      this.hud.setCash(this.save.cash + Math.round(track.cash));
      this.hud.update({ p, dt, hour: this.hour, street: track.name || '', district: '', job: null, target: null, mapState: null });
      return;
    }
    this.streetTimer -= dt;
    if (this.streetTimer <= 0) {
      this.streetTimer = 0.3;
      const ne2 = nearestEdge(this.world.layout, p.x, p.z);
      this.street = ne2.dist < 30 ? ne2.edge.name : '';
      if (p.z < -660 && ridgeRoad.surfaceAt(p.x, p.z) !== null) this.street = 'Ridge Drive';
      const d = districtAt(p.x, p.z);
      if (d !== this.lastDistrict && driving) {
        this.lastDistrict = d;
        this.hud.banner(this.street || 'Entering', DISTRICTS[d].name);
      }
    }
    this.hud.setCash(this.save.cash);
    const job = this.jobs.active;
    this.hud.update({
      p, dt, hour: this.hour, street: this.street, district: DISTRICTS[this.lastDistrict || 'downtown'].name,
      job, target: job ? job.target : this.waypoint, mapState: this.mapState(),
    });
    this.autosave -= dt;
    if (this.autosave <= 0) {
      this.autosave = 10;
      this.persist();
    }
  }

  // Test hook: advance the simulation quickly without rendering.
  /** Rendering stats for docs/PERFORMANCE.md (call after a rendered frame). */
  perfReport() {
    const info = this.renderer.info;
    const lod = this.world.lod ? this.world.lod.stats : null;
    return {
      quality: this.qualityName,
      calls: info.render.calls,
      triangles: info.render.triangles,
      geometries: info.memory.geometries,
      textures: info.memory.textures,
      textureMB: +this.assets.textureMemoryMB().toFixed(1),
      lod: lod ? { lod0: lod.levels[0], lod1: lod.levels[1], impostor: lod.levels[2], hidden: lod.hidden } : null,
      kitBuildings: this.world.kit ? this.world.kit.placed.length : 0,
      vegetation: this.world.vegetation || [],
      assetBytes: this.assets.stats.bytes,
      failures: this.assets.failures.slice(),
      loadMs: this.loadTimings,
    };
  }

  /** GPU geometry footprint by top-level group (test hook for docs/PERFORMANCE.md). */
  memReport() {
    const out = {};
    const seen = new Set();
    let objects = 0;
    for (const top of this.scene.children) {
      const key = top.name || top.type;
      const r = out[key] || (out[key] = { meshes: 0, visible: 0, mb: 0, tris: 0 });
      top.traverse((o) => {
        objects++;
        if (!o.isMesh || !o.geometry) return;
        r.meshes++;
        if (o.visible) r.visible++;
        const g = o.geometry;
        if (seen.has(g)) return;
        seen.add(g);
        let b = g.index ? g.index.array.byteLength : 0;
        for (const a of Object.values(g.attributes)) b += a.array.byteLength;
        r.mb += b / 1048576;
        r.tris += (g.index ? g.index.count : g.attributes.position ? g.attributes.position.count : 0) / 3;
      });
    }
    for (const r of Object.values(out)) { r.mb = +r.mb.toFixed(2); r.tris = Math.round(r.tris); }
    return { objects, groups: out, gpu: { geometries: this.renderer.info.memory.geometries, textures: this.renderer.info.memory.textures }, stream: this.world.streamer ? this.world.streamer.stats : null };
  }

  /** CPU cost per frame, excluding GPU rasterisation (test hook). */
  cpuProfile(frames = 30, dt = 1 / 30) {
    const t = { total: [], render: [] };
    const post = this.post;
    const orig = post.render.bind(post);
    let r0 = 0;
    post.render = (d) => { const a = performance.now(); orig(d); r0 = performance.now() - a; };
    for (let i = 0; i < frames; i++) {
      const a = performance.now();
      this.frame(dt);
      t.total.push(performance.now() - a);
      t.render.push(r0);
    }
    post.render = orig;
    const stat = (v) => ({ avg: +(v.reduce((x, y) => x + y, 0) / v.length).toFixed(2), max: +Math.max(...v).toFixed(2) });
    const upd = t.total.map((v, i) => v - t.render[i]);
    return { update: stat(upd), render: stat(t.render), total: stat(t.total) };
  }

  simulate(seconds, input) {
    const steps = Math.round(seconds * 30);
    for (let i = 0; i < steps; i++) {
      if (input) Object.assign(this.input.touch, input);
      this.input.update(1 / 30);
      if (this.state === 'drive' || this.state === 'intro') this.updateDrive(1 / 30);
    }
    const p = this.player.physics;
    return { x: +p.x.toFixed(1), z: +p.z.toFixed(1), kmh: Math.round(p.speed * 3.6), gear: p.gear, state: this.state, job: this.jobs.active ? this.jobs.active.label : null, cash: this.save.cash };
  }

  nodeAt(x, z) {
    for (const n of this.world.layout.nodes) {
      if (Math.abs(x - n.x) < n.hx && Math.abs(z - n.z) < n.hz) return n.id;
    }
    return -1;
  }

  updateJobs(dt, ev) {
    const p = this.player.physics;
    const jobs = this.jobs;
    if (!jobs.active) {
      // Offer beacons: drive into one to accept the job.
      jobs.offers.forEach((o, i) => {
        const m = this.offerMarkers[i];
        if (!m) return;
        m.mat.uniforms.uColor.value.set(JOB_TYPES[o.kind].color);
        if (m.ringMat) m.ringMat.color.set(JOB_TYPES[o.kind].color);
        m.show(o.start.x, o.start.z, 0.02);
        if (Math.hypot(p.x - o.start.x, p.z - o.start.z) < 7 && p.speed < 8) jobs.start(o, p);
      });
      for (let i = jobs.offers.length; i < this.offerMarkers.length; i++) this.offerMarkers[i].hide();
      if (this.waypoint) {
        this.targetMarker.mat.uniforms.uColor.value.set(0xffb454);
        this.targetMarker.show(this.waypoint.x, this.waypoint.z, 0.02);
        if (Math.hypot(p.x - this.waypoint.x, p.z - this.waypoint.z) < 12) {
          this.waypoint = null;
          this.route = null;
          this.hud.toast('You have arrived', 'good');
        }
      } else this.targetMarker.hide();
    } else {
      for (const m of this.offerMarkers) m.hide();
      jobs.update(dt, p, ev);
      const job = jobs.active;
      if (job) {
        this.targetMarker.mat.uniforms.uColor.value.set(JOB_TYPES[job.kind].color);
        if (job.kind === 'parking') {
          this.targetMarker.hide();
          this.bayMarker.setState(job.aligned, job.precision || 0, this.clock);
        } else this.targetMarker.show(job.target.x, job.target.z, 0.02);
      } else this.targetMarker.hide();
    }
    // Taxi passenger: visible at the pickup (offer or active phase 0).
    const taxiOffer = !jobs.active ? jobs.offers.find((o) => o.kind === 'taxi') : jobs.active.kind === 'taxi' && jobs.active.phase === 0 ? jobs.active.offer : null;
    if (taxiOffer) {
      const st = taxiOffer.start;
      // Stand on the kerb to the right of the lane, facing the road.
      const fx = -Math.sin(st.yaw);
      const fz = -Math.cos(st.yaw);
      const side = 4.6;
      this.passenger.position.set(st.x - fz * side, 0.15 + Math.abs(Math.sin(this.clock * 6)) * 0.05, st.z + fx * side);
      this.passenger.rotation.y = st.yaw - Math.PI / 2;
      this.passenger.rotation.z = Math.sin(this.clock * 5) * 0.08;
      this.passenger.visible = true;
    } else this.passenger.visible = false;

    // GPS route refresh.
    this.routeTimer -= dt;
    const target = jobs.active ? jobs.active.target : this.waypoint;
    if (this.routeTimer <= 0) {
      this.routeTimer = 1.5;
      this.route = target ? findRoute(this.world.layout, p.x, p.z, target.x, target.z) : null;
    }
  }

  persist() {
    if (!this.player || this.wiped) return;
    const p = this.player.physics;
    this.save.hour = this.hour;
    if (this.track) {
      if (this.cityReturn) this.save.pos = { x: this.cityReturn.x, z: this.cityReturn.z, yaw: this.cityReturn.yaw };
    } else if (this.respawnTimer <= 0) this.save.pos = { x: p.x, z: p.z, yaw: p.yaw };
    writeSave(this.save);
  }
}

async function boot() {
  const loader = document.getElementById('loader');
  const bar = document.getElementById('loader-bar');
  const label = document.getElementById('loader-label');
  let game;
  try {
    game = new Game();
  } catch (e) {
    if (label) label.textContent = 'Solace Bay needs a device with WebGL 2 graphics support.';
    window.__bootError = e.message;
    return;
  }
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
