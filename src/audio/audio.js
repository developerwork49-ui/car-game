// Procedural audio. Everything is synthesised at runtime from oscillators,
// noise and small generated buffers: zero audio files in the build.
import { clamp, RNG } from '../core/rng.js';

const REF_RPM = 1000;

function makeNoiseBuffer(ctx, seconds = 2, kind = 'white') {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  let last = 0;
  for (let i = 0; i < len; i++) {
    const w = Math.random() * 2 - 1;
    if (kind === 'white') d[i] = w;
    else if (kind === 'pink') {
      b0 = 0.99765 * b0 + w * 0.099046;
      b1 = 0.963 * b1 + w * 0.2965164;
      b2 = 0.57 * b2 + w * 1.0526913;
      d[i] = (b0 + b1 + b2 + w * 0.1848) * 0.2;
    } else {
      last = (last + 0.02 * w) / 1.02;
      d[i] = last * 3.5;
    }
  }
  return buf;
}

// One full 4-stroke engine cycle (two crank revolutions) at REF_RPM.
// Each cylinder firing is a damped resonant pulse; cross-plane V8s get
// uneven spacing, which produces the characteristic burble.
function makeEngineBuffer(ctx, snd, bright) {
  const cyl = snd.cyl;
  const cycle = (2 * 60) / REF_RPM; // seconds per cycle at reference rpm
  const repeats = 4; // several cycles so per-cycle variation doesn't sound looped
  const len = Math.floor(ctx.sampleRate * cycle * repeats);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  const sr = ctx.sampleRate;
  const rng = new RNG(cyl * 31 + (bright ? 7 : 3));
  const crossPlane = cyl === 8 && snd.rough > 0.4;
  const offsets = [];
  for (let i = 0; i < cyl; i++) {
    let o = i / cyl;
    if (crossPlane) o += [0, 0.03, -0.02, 0.045, 0, -0.035, 0.02, -0.04][i] || 0;
    offsets.push(o);
  }
  const res1 = 70 * (bright ? 1.6 : 1) / snd.pitch;
  const res2 = 190 * (bright ? 1.8 : 1) / snd.pitch;
  for (let r = 0; r < repeats; r++) {
    for (let c = 0; c < cyl; c++) {
      const amp = 1 - snd.rough * 0.35 * rng.next();
      const start = Math.floor((r + offsets[c]) * cycle * sr);
      const tau = (bright ? 0.0035 : 0.006) * (1 + snd.bass * 0.6);
      const n = Math.floor(tau * 7 * sr);
      for (let k = 0; k < n; k++) {
        const t = k / sr;
        const env = Math.exp(-t / tau);
        const v = env * amp * (Math.sin(2 * Math.PI * res1 * t) * (0.7 + snd.bass * 0.5)
          + Math.sin(2 * Math.PI * res2 * t) * 0.35 * (bright ? 1.4 : 0.7)
          + (Math.random() * 2 - 1) * (bright ? 0.35 : 0.12) * (0.4 + snd.rough));
        d[(start + k) % len] += v;
      }
    }
  }
  // Normalise.
  let peak = 0;
  for (let i = 0; i < len; i++) peak = Math.max(peak, Math.abs(d[i]));
  for (let i = 0; i < len; i++) d[i] /= peak || 1;
  return buf;
}

function distortionCurve(amount) {
  const n = 1024;
  const curve = new Float32Array(n);
  const k = amount * 60;
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / n - 1;
    curve[i] = ((1 + k) * x) / (1 + k * Math.abs(x));
  }
  return curve;
}

export class AudioSystem {
  constructor() {
    this.ctx = null;
    this.ready = false;
    this.volume = { sfx: 0.9, music: 0.5 };
    this.engine = null;
    this.rng = new RNG(5);
    this.ambienceTimer = 0;
  }

  // Must be called from a user gesture on mobile.
  unlock() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = new AC({ latencyHint: 'interactive' });
    this.ctx = ctx;
    this.master = ctx.createGain();
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 4;
    // Make-up gain after the compressor: phone speakers need a hot mix.
    const makeup = ctx.createGain();
    makeup.gain.value = 2.2;
    this.master.connect(comp).connect(makeup).connect(ctx.destination);
    this.sfxBus = ctx.createGain();
    this.sfxBus.gain.value = this.volume.sfx;
    this.sfxBus.connect(this.master);
    this.musicBus = ctx.createGain();
    this.musicBus.gain.value = this.volume.music;
    this.musicBus.connect(this.master);
    this.white = makeNoiseBuffer(ctx, 2, 'white');
    this.pink = makeNoiseBuffer(ctx, 3, 'pink');
    this.brown = makeNoiseBuffer(ctx, 3, 'brown');
    this.buildContinuous();
    this.ready = true;
  }

  setVolumes(sfx, music) {
    this.volume.sfx = sfx;
    this.volume.music = music;
    if (!this.ready) return;
    this.sfxBus.gain.setTargetAtTime(sfx, this.ctx.currentTime, 0.05);
    this.musicBus.gain.setTargetAtTime(music, this.ctx.currentTime, 0.05);
  }

  suspend() {
    if (this.ctx && this.ctx.state === 'running') this.ctx.suspend();
  }

  resume() {
    if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume();
  }

  noiseSource(buf, loop = true) {
    const s = this.ctx.createBufferSource();
    s.buffer = buf;
    s.loop = loop;
    if (loop) s.loopStart = 0;
    return s;
  }

  // Tyre squeal, wind, surface rumble, city ambience, waves.
  buildContinuous() {
    const ctx = this.ctx;
    const mk = (buf, type, freq, q, gainV) => {
      const src = this.noiseSource(buf);
      const f = ctx.createBiquadFilter();
      f.type = type;
      f.frequency.value = freq;
      f.Q.value = q;
      const g = ctx.createGain();
      g.gain.value = gainV;
      src.connect(f).connect(g).connect(this.sfxBus);
      src.start(ctx.currentTime + Math.random() * 0.5);
      return { src, f, g };
    };
    this.wind = mk(this.pink, 'lowpass', 400, 0.5, 0);
    this.rumble = mk(this.brown, 'lowpass', 180, 0.7, 0);
    this.city = mk(this.brown, 'lowpass', 260, 0.4, 0.05);
    this.waves = mk(this.pink, 'lowpass', 700, 0.3, 0);
    this.rainNoise = mk(this.white, 'highpass', 900, 0.4, 0);
    // Squeal: band-passed noise plus a wobbling tone.
    this.squeal = mk(this.white, 'bandpass', 1150, 9, 0);
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.value = 980;
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 9;
    const lfoG = ctx.createGain();
    lfoG.gain.value = 40;
    lfo.connect(lfoG).connect(osc.frequency);
    const og = ctx.createGain();
    og.gain.value = 0;
    osc.connect(og).connect(this.sfxBus);
    osc.start();
    lfo.start();
    this.squealTone = { osc, g: og };
  }

  // ---------------- engine ----------------
  setEngine(spec) {
    if (!this.ready) {
      this.pendingSpec = spec;
      return;
    }
    this.stopEngine();
    const ctx = this.ctx;
    const snd = spec.sound;
    const out = ctx.createGain();
    out.gain.value = 0;
    out.connect(this.sfxBus);
    const e = { spec, out, on: false, layers: [] };
    if (spec.electric) {
      // Motor whine: two sines + a little inverter buzz.
      const mk = (type, gainV) => {
        const o = ctx.createOscillator();
        o.type = type;
        const g = ctx.createGain();
        g.gain.value = gainV;
        o.connect(g).connect(out);
        o.start();
        return { o, g };
      };
      e.whine1 = mk('sine', 0.25);
      e.whine2 = mk('sine', 0.1);
      e.buzz = mk('sawtooth', 0.015);
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = 3000;
      e.buzz.g.disconnect();
      e.buzz.g.connect(f).connect(out);
    } else {
      const shaper = ctx.createWaveShaper();
      shaper.curve = distortionCurve(snd.rough * 0.6 + 0.05);
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.Q.value = 1.2;
      shaper.connect(filter).connect(out);
      e.filter = filter;
      for (const bright of [false, true]) {
        const src = ctx.createBufferSource();
        src.buffer = makeEngineBuffer(ctx, snd, bright);
        src.loop = true;
        const g = ctx.createGain();
        g.gain.value = 0;
        src.connect(g).connect(shaper);
        src.start();
        e.layers.push({ src, g });
      }
      // Sub-bass at firing frequency for weight.
      const sub = ctx.createOscillator();
      sub.type = 'sine';
      const sg = ctx.createGain();
      sg.gain.value = 0;
      sub.connect(sg).connect(out);
      sub.start();
      e.sub = { o: sub, g: sg };
      // Flagship hybrid V12 (Apex): two extra voices no other car has - a
      // resonant intake howl two octaves above the firing note, and the
      // e-motor's rising whine under load.
      if (snd.hyper) {
        const howl = ctx.createOscillator();
        howl.type = 'sawtooth';
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.Q.value = 6;
        bp.frequency.value = 1400;
        const hg = ctx.createGain();
        hg.gain.value = 0;
        howl.connect(bp).connect(hg).connect(out);
        howl.start();
        const motor = ctx.createOscillator();
        motor.type = 'sine';
        const mg = ctx.createGain();
        mg.gain.value = 0;
        motor.connect(mg).connect(out);
        motor.start();
        e.hyper = { howl, bp, hg, motor, mg };
      }
      // Turbo / supercharger whine for sporty engines.
      if (snd.whine > 0) {
        const w = ctx.createOscillator();
        w.type = 'sine';
        const wg = ctx.createGain();
        wg.gain.value = 0;
        w.connect(wg).connect(out);
        w.start();
        e.turbo = { o: w, g: wg };
      }
    }
    this.engine = e;
  }

  stopEngine() {
    const e = this.engine;
    if (!e) return;
    const t = this.ctx.currentTime;
    e.out.gain.setTargetAtTime(0, t, 0.05);
    const nodes = [...e.layers.map((l) => l.src), e.sub?.o, e.turbo?.o, e.whine1?.o, e.whine2?.o, e.buzz?.o, e.hyper?.howl, e.hyper?.motor].filter(Boolean);
    setTimeout(() => nodes.forEach((n) => { try { n.stop(); } catch (err) { /* already stopped */ } }), 400);
    this.engine = null;
  }

  // Starter motor crank, then the engine catches.
  crank(spec, onCatch) {
    if (!this.ready) {
      onCatch && onCatch();
      return;
    }
    const ctx = this.ctx;
    const t = ctx.currentTime;
    if (spec.electric) {
      // Electric "ready" chime.
      this.tone(660, 0.12, 'sine', 0.25, 0);
      this.tone(990, 0.2, 'sine', 0.2, 0.12);
      setTimeout(() => onCatch && onCatch(), 200);
      return;
    }
    // Short, punchy crank: the car is drivable within half a second.
    const dur = 0.38 + Math.random() * 0.12;
    const o = ctx.createOscillator();
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(140, t);
    o.frequency.linearRampToValueAtTime(190, t + dur);
    const am = ctx.createGain();
    am.gain.value = 0;
    const lfo = ctx.createOscillator();
    lfo.type = 'square';
    lfo.frequency.value = 11;
    const lfoG = ctx.createGain();
    lfoG.gain.value = 0.5;
    lfo.connect(lfoG).connect(am.gain);
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 900;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.35, t + 0.05);
    g.gain.setValueAtTime(0.35, t + dur - 0.05);
    g.gain.linearRampToValueAtTime(0.0001, t + dur + 0.1);
    o.connect(am).connect(f).connect(g).connect(this.sfxBus);
    o.start(t);
    lfo.start(t);
    o.stop(t + dur + 0.15);
    lfo.stop(t + dur + 0.15);
    setTimeout(() => onCatch && onCatch(), dur * 1000);
  }

  /**
   * Update the engine voice from physics telemetry.
   * @param {object} p VehiclePhysics
   */
  updateEngine(p, dt) {
    const e = this.engine;
    if (!e || !this.ready) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const spec = e.spec;
    const on = p.engineOn;
    e.out.gain.setTargetAtTime(on ? 0.8 : 0, t, on ? 0.08 : 0.25);
    if (spec.electric) {
      const motor = Math.abs(p.rpm);
      const f1 = 60 + motor * 0.11;
      e.whine1.o.frequency.setTargetAtTime(f1, t, 0.03);
      e.whine2.o.frequency.setTargetAtTime(f1 * 2.76, t, 0.03);
      e.buzz.o.frequency.setTargetAtTime(f1 * 0.5 + 30, t, 0.03);
      const load = 0.3 + p.load * 0.7;
      e.whine1.g.gain.setTargetAtTime(0.12 * load + 0.02, t, 0.05);
      e.whine2.g.gain.setTargetAtTime(0.05 * load * clamp(motor / 4000, 0, 1), t, 0.05);
      e.buzz.g.gain.setTargetAtTime(0.012 * load, t, 0.05);
      return;
    }
    let rpm = Math.max(p.rpm, spec.idle * 0.9);
    // Idle wobble and limiter stutter.
    if (rpm < spec.idle * 1.2) rpm *= 1 + Math.sin(this.ctx.currentTime * 7.3) * 0.012;
    let limiterCut = 1;
    if (p.limiter) limiterCut = Math.sin(t * 70) > 0 ? 1 : 0.35;
    const rate = (rpm / REF_RPM) * spec.sound.pitch;
    const load = clamp(p.load, 0, 1);
    for (let i = 0; i < 2; i++) {
      e.layers[i].src.playbackRate.setTargetAtTime(rate, t, 0.02);
    }
    const loudness = 0.35 + 0.65 * clamp(rpm / spec.redline, 0, 1);
    e.layers[0].g.gain.setTargetAtTime((0.75 - load * 0.35) * loudness * limiterCut, t, 0.04);
    e.layers[1].g.gain.setTargetAtTime(load * 0.75 * loudness * limiterCut, t, 0.04);
    e.filter.frequency.setTargetAtTime(500 + rpm * 0.45 + load * 2600, t, 0.05);
    const firing = (rpm / 60) * (spec.sound.cyl / 2);
    e.sub.o.frequency.setTargetAtTime(firing / 2, t, 0.03);
    e.sub.g.gain.setTargetAtTime(spec.sound.bass * 0.22 * (0.5 + load * 0.5), t, 0.05);
    if (e.hyper) {
      const h = e.hyper;
      const x = clamp(rpm / spec.redline, 0, 1);
      h.howl.frequency.setTargetAtTime(firing * 2, t, 0.02);
      h.bp.frequency.setTargetAtTime(900 + x * 2600, t, 0.05);
      h.hg.gain.setTargetAtTime((0.04 + load * 0.16) * x * x * limiterCut, t, 0.04);
      h.motor.frequency.setTargetAtTime(220 + Math.abs(p.speed) * 22, t, 0.05);
      h.mg.gain.setTargetAtTime(0.035 * load * clamp(p.speed / 30, 0.2, 1), t, 0.08);
    }
    if (e.turbo) {
      e.turbo.o.frequency.setTargetAtTime(900 + rpm * 0.5, t, 0.1);
      e.turbo.g.gain.setTargetAtTime(spec.sound.whine * 0.03 * load * clamp(rpm / spec.redline, 0, 1), t, 0.1);
    }
    // Shift: brief dip + optional pop.
    if (p.shiftEvent > 0) {
      e.out.gain.cancelScheduledValues(t);
      e.out.gain.setValueAtTime(0.4, t);
      e.out.gain.setTargetAtTime(0.8, t + 0.12, 0.06);
      if (spec.sound.pop > 0.3 && Math.random() < spec.sound.pop) this.pop(0.5);
    }
    // Lift-off crackle at high rpm.
    if (load < 0.05 && rpm > spec.peakRpm && Math.random() < spec.sound.pop * dt * 6) this.pop(0.25);
  }

  // ---------------- nitro ----------------
  /** Call every frame: ignition whoosh on the rising edge, roar while lit. */
  nitro(on) {
    if (!this.ready) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    if (!this.nitroVoice) {
      // Sustained burner roar: band-passed noise with a flutter.
      const src = this.noiseSource(this.pink);
      const f = ctx.createBiquadFilter();
      f.type = 'bandpass';
      f.frequency.value = 420;
      f.Q.value = 0.9;
      const g = ctx.createGain();
      g.gain.value = 0;
      src.connect(f).connect(g).connect(this.sfxBus);
      src.start();
      this.nitroVoice = { src, f, g, on: false };
    }
    const v = this.nitroVoice;
    if (on && !v.on) {
      // Ignition: a fast rising whoosh plus a low thump.
      const w = this.noiseSource(this.white, false);
      const wf = ctx.createBiquadFilter();
      wf.type = 'bandpass';
      wf.Q.value = 2.5;
      wf.frequency.setValueAtTime(300, t);
      wf.frequency.exponentialRampToValueAtTime(3800, t + 0.45);
      const wg = ctx.createGain();
      wg.gain.setValueAtTime(0.0001, t);
      wg.gain.exponentialRampToValueAtTime(0.55, t + 0.06);
      wg.gain.exponentialRampToValueAtTime(0.0001, t + 0.7);
      w.connect(wf).connect(wg).connect(this.sfxBus);
      w.start(t);
      w.stop(t + 0.75);
      this.tone(70, 0.25, 'sine', 0.45, 0, 300);
    }
    v.on = on;
    v.g.gain.setTargetAtTime(on ? 0.32 + Math.random() * 0.06 : 0, t, on ? 0.05 : 0.18);
    v.f.frequency.setTargetAtTime(on ? 520 + Math.random() * 160 : 300, t, 0.04);
  }

  // ---------------- one-shots ----------------
  pop(level = 0.4) {
    if (!this.ready) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const s = this.noiseSource(this.white, false);
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 900 + Math.random() * 600;
    const g = ctx.createGain();
    g.gain.setValueAtTime(level, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.08);
    s.connect(f).connect(g).connect(this.sfxBus);
    s.start(t, Math.random());
    s.stop(t + 0.1);
  }

  impact(strength) {
    if (!this.ready) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const k = clamp(strength / 12, 0.1, 1);
    const s = this.noiseSource(this.white, false);
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 400 + k * 1800;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.9 * k, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.25 + k * 0.3);
    s.connect(f).connect(g).connect(this.sfxBus);
    s.start(t, Math.random());
    s.stop(t + 0.7);
    // Body thump.
    const o = ctx.createOscillator();
    o.frequency.setValueAtTime(90, t);
    o.frequency.exponentialRampToValueAtTime(40, t + 0.2);
    const og = ctx.createGain();
    og.gain.setValueAtTime(0.8 * k, t);
    og.gain.exponentialRampToValueAtTime(0.001, t + 0.3);
    o.connect(og).connect(this.sfxBus);
    o.start(t);
    o.stop(t + 0.32);
    // Metallic clank for hard hits.
    if (k > 0.45) {
      for (const fr of [523, 811, 1307]) this.tone(fr * (0.9 + Math.random() * 0.2), 0.18, 'square', 0.04 * k, 0, 2500);
    }
  }

  curb(strength) {
    if (!this.ready) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    o.frequency.setValueAtTime(70, t);
    o.frequency.exponentialRampToValueAtTime(35, t + 0.12);
    const g = ctx.createGain();
    g.gain.setValueAtTime(clamp(strength / 6, 0.1, 0.7), t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.15);
    o.connect(g).connect(this.sfxBus);
    o.start(t);
    o.stop(t + 0.16);
  }

  tone(freq, dur, type = 'sine', vol = 0.2, delay = 0, lp = 0) {
    if (!this.ready) return;
    const ctx = this.ctx;
    const t = ctx.currentTime + delay;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.value = freq;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    let node = o.connect(g);
    if (lp) {
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = lp;
      node = g.connect(f);
      f.connect(this.sfxBus);
    } else node.connect(this.sfxBus);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  // Player horn (held).
  horn(on) {
    if (!this.ready) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    if (on && !this.hornNodes) {
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.18, t + 0.02);
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = 1800;
      const os = [415, 523].map((fr) => {
        const o = ctx.createOscillator();
        o.type = 'square';
        o.frequency.value = fr;
        o.connect(f);
        o.start(t);
        return o;
      });
      f.connect(g).connect(this.sfxBus);
      this.hornNodes = { g, os };
    } else if (!on && this.hornNodes) {
      const { g, os } = this.hornNodes;
      g.gain.setTargetAtTime(0.0001, t, 0.03);
      os.forEach((o) => o.stop(t + 0.2));
      this.hornNodes = null;
    }
  }

  // Distant spatialised honk from AI traffic.
  honk(dx, dz, listenerYaw, angry = false) {
    if (!this.ready) return;
    const ctx = this.ctx;
    const d = Math.hypot(dx, dz);
    const vol = clamp(1 - d / 90, 0, 1) * 0.16;
    if (vol < 0.01) return;
    const t = ctx.currentTime;
    const ang = Math.atan2(dx, -dz) - (-listenerYaw);
    const pan = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
    if (pan) pan.pan.value = clamp(Math.sin(Math.atan2(dx, dz) + listenerYaw) * -1, -1, 1);
    const g = ctx.createGain();
    const beeps = angry ? 3 : 1 + (Math.random() < 0.4 ? 1 : 0);
    const base = 330 + Math.random() * 160;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 1400 - d * 6;
    for (let b = 0; b < beeps; b++) {
      const st = t + b * 0.28;
      const len = angry && b === beeps - 1 ? 0.6 : 0.2;
      for (const mul of [1, 1.26]) {
        const o = ctx.createOscillator();
        o.type = 'square';
        o.frequency.value = base * mul;
        o.connect(f);
        o.start(st);
        o.stop(st + len);
      }
      g.gain.setValueAtTime(0.0001, st);
      g.gain.linearRampToValueAtTime(vol, st + 0.015);
      g.gain.setValueAtTime(vol, st + len - 0.03);
      g.gain.linearRampToValueAtTime(0.0001, st + len);
    }
    if (pan) f.connect(g).connect(pan).connect(this.sfxBus);
    else f.connect(g).connect(this.sfxBus);
    void ang;
  }

  ui(kind) {
    switch (kind) {
      case 'click': this.tone(880, 0.06, 'sine', 0.12); break;
      case 'back': this.tone(520, 0.07, 'sine', 0.1); break;
      case 'cash': this.tone(1318, 0.1, 'triangle', 0.16); this.tone(1760, 0.25, 'triangle', 0.16, 0.08); break;
      case 'checkpoint': [784, 988, 1175].forEach((f, i) => this.tone(f, 0.18, 'triangle', 0.14, i * 0.06)); break;
      case 'success': [523, 659, 784, 1046, 1318].forEach((f, i) => this.tone(f, 0.35, 'triangle', 0.13, i * 0.09)); break;
      case 'fail': [440, 370, 311].forEach((f, i) => this.tone(f, 0.3, 'sawtooth', 0.06, i * 0.14, 1500)); break;
      case 'postcard': [659, 880, 1108, 1318].forEach((f, i) => this.tone(f, 0.6, 'sine', 0.12, i * 0.12)); break;
      case 'door': this.impact(1.5); break;
      case 'pickup': [880, 1320, 1760].forEach((f, i) => this.tone(f, 0.14, 'sine', 0.14, i * 0.05)); break;
      case 'beep': this.tone(660, 0.18, 'square', 0.08, 0, 2500); break;
      case 'go': this.tone(1320, 0.45, 'square', 0.09, 0, 3000); break;
      case 'nearmiss': this.tone(1500, 0.08, 'triangle', 0.1); this.tone(2200, 0.12, 'triangle', 0.08, 0.05); break;
      case 'combo': this.tone(990 + Math.random() * 200, 0.12, 'triangle', 0.1); break;
      case 'whoosh': {
        if (!this.ready) break;
        const ctx = this.ctx;
        const t = ctx.currentTime;
        const w = this.noiseSource(this.white, false);
        const f = ctx.createBiquadFilter();
        f.type = 'bandpass';
        f.Q.value = 1.4;
        f.frequency.setValueAtTime(600, t);
        f.frequency.exponentialRampToValueAtTime(2200, t + 0.35);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(0.25, t + 0.05);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.45);
        w.connect(f).connect(g).connect(this.sfxBus);
        w.start(t);
        w.stop(t + 0.5);
        break;
      }
      default: break;
    }
  }

  splash() {
    if (!this.ready) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const s = this.noiseSource(this.pink, false);
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.setValueAtTime(3000, t);
    f.frequency.exponentialRampToValueAtTime(300, t + 1.2);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.8, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 1.4);
    s.connect(f).connect(g).connect(this.sfxBus);
    s.start(t);
    s.stop(t + 1.5);
  }

  // Silence the driving layers (used whenever the player isn't driving).
  quiet() {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    for (const n of [this.wind, this.rumble, this.squeal]) n.g.gain.setTargetAtTime(0, t, 0.08);
    this.squealTone.g.gain.setTargetAtTime(0, t, 0.08);
    if (this.engine) this.engine.out.gain.setTargetAtTime(0, t, 0.15);
    if (this.nitroVoice) {
      this.nitroVoice.on = false;
      this.nitroVoice.g.gain.setTargetAtTime(0, t, 0.1);
    }
  }

  // Deep two-note ship horn, attenuated by distance.
  shipHorn(dist) {
    if (!this.ready) return;
    const vol = Math.max(0, 1 - dist / 900) * 0.22;
    if (vol < 0.01) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 500;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.25);
    g.gain.setValueAtTime(vol, t + 2.2);
    g.gain.linearRampToValueAtTime(0.0001, t + 3.0);
    for (const fr of [73, 110]) {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = fr;
      o.connect(f);
      o.start(t);
      o.stop(t + 3.1);
    }
    f.connect(g).connect(this.sfxBus);
  }

  setRain(v) {
    if (!this.ready) return;
    this.rainNoise.g.gain.setTargetAtTime(v * 0.09, this.ctx.currentTime, 0.5);
  }

  thunder(delay = 0.5) {
    if (!this.ready) return;
    const ctx = this.ctx;
    const t = ctx.currentTime + delay;
    const s = this.noiseSource(this.brown, false);
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.setValueAtTime(900, t);
    f.frequency.exponentialRampToValueAtTime(120, t + 2.5);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.9, t + 0.08);
    g.gain.exponentialRampToValueAtTime(0.4, t + 0.6);
    g.gain.exponentialRampToValueAtTime(0.001, t + 3.2);
    s.connect(f).connect(g).connect(this.sfxBus);
    s.start(t);
    s.stop(t + 3.3);
  }

  // Birds, gulls and crickets scheduled sparsely by context.
  chirp() {
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const n = 2 + Math.floor(Math.random() * 4);
    const base = 2800 + Math.random() * 1600;
    for (let i = 0; i < n; i++) {
      const st = t + i * (0.09 + Math.random() * 0.05);
      const o = ctx.createOscillator();
      o.type = 'sine';
      o.frequency.setValueAtTime(base, st);
      o.frequency.exponentialRampToValueAtTime(base * (1.3 + Math.random() * 0.4), st + 0.05);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, st);
      g.gain.linearRampToValueAtTime(0.025, st + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, st + 0.07);
      o.connect(g).connect(this.sfxBus);
      o.start(st);
      o.stop(st + 0.08);
    }
  }

  gull() {
    const ctx = this.ctx;
    const t = ctx.currentTime;
    for (let i = 0; i < 2 + Math.floor(Math.random() * 2); i++) {
      const st = t + i * 0.32;
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.setValueAtTime(1500, st);
      o.frequency.exponentialRampToValueAtTime(820, st + 0.26);
      const f = ctx.createBiquadFilter();
      f.type = 'bandpass';
      f.frequency.value = 1400;
      f.Q.value = 3;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, st);
      g.gain.linearRampToValueAtTime(0.035, st + 0.03);
      g.gain.exponentialRampToValueAtTime(0.0001, st + 0.28);
      o.connect(f).connect(g).connect(this.sfxBus);
      o.start(st);
      o.stop(st + 0.3);
    }
  }

  cricket() {
    const ctx = this.ctx;
    const t = ctx.currentTime;
    for (let i = 0; i < 3; i++) {
      const st = t + i * 0.06;
      const o = ctx.createOscillator();
      o.frequency.value = 4400 + Math.random() * 300;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, st);
      g.gain.linearRampToValueAtTime(0.012, st + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0001, st + 0.04);
      o.connect(g).connect(this.sfxBus);
      o.start(st);
      o.stop(st + 0.05);
    }
  }

  /**
   * Per-frame continuous layers.
   * @param {object} s {speed, skid, surface:'asphalt'|..., inside:bool, night, beachDist, district}
   */
  updateWorld(dt, s) {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    const sp = s.speed;
    this.wind.g.gain.setTargetAtTime(clamp((sp / 55) ** 2, 0, 0.5), t, 0.2);
    this.wind.f.frequency.setTargetAtTime(250 + sp * 18, t, 0.2);
    const rough = s.surface === 'grass' || s.surface === 'sand' ? 1 : s.surface === 'curb' ? 0.4 : 0.06;
    this.rumble.g.gain.setTargetAtTime(clamp(sp / 25, 0, 1) * 0.35 * rough + clamp(sp / 40, 0, 1) * 0.05, t, 0.1);
    const sq = clamp(s.skid, 0, 1) * clamp(sp / 8, 0, 1) * (s.surface === 'asphalt' || s.surface === 'curb' ? 1 : 0.15);
    this.squeal.g.gain.setTargetAtTime(sq * 0.22, t, 0.04);
    this.squealTone.g.gain.setTargetAtTime(sq * 0.045, t, 0.04);
    this.squealTone.osc.frequency.setTargetAtTime(900 + sq * 300, t, 0.05);
    const wavesV = clamp(1 - s.beachDist / 160, 0, 1);
    const swell = 0.5 + 0.5 * Math.sin(t * 0.45) * Math.sin(t * 0.17 + 1);
    this.waves.g.gain.setTargetAtTime(wavesV * (0.06 + swell * 0.12), t, 0.3);
    this.city.g.gain.setTargetAtTime(s.district === 'downtown' || s.district === 'midtown' ? 0.07 : 0.035, t, 1);

    // Sparse natural one-shots.
    this.ambienceTimer -= dt;
    if (this.ambienceTimer <= 0) {
      this.ambienceTimer = 1.5 + Math.random() * 4;
      if (s.night < 0.4) {
        if (wavesV > 0.3 && Math.random() < 0.6) this.gull();
        else if (['park', 'hillcrest', 'eastside'].includes(s.district) || Math.random() < 0.25) this.chirp();
      } else if (['park', 'hillcrest', 'eastside', 'outskirts'].includes(s.district)) {
        this.cricket();
        this.ambienceTimer = 0.6 + Math.random() * 1.5;
      }
    }
  }
}
