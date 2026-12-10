// Generative in-car radio. Two stations synthesised live: no music files.
//   SOLACE FM  - warm synthwave for night cruising
//   BAYSIDE LO - mellow lo-fi with swing and vinyl crackle
import { RNG } from '../core/rng.js';

const midi = (n) => 440 * Math.pow(2, (n - 69) / 12);

const STATIONS = [
  {
    name: 'SOLACE FM',
    bpm: 96,
    swing: 0,
    // Chord roots (MIDI) and qualities.
    progressions: [
      [[57, 'm'], [53, 'M'], [48, 'M'], [55, 'M']],
      [[50, 'm'], [57, 'm'], [53, 'M'], [55, 'M']],
      [[52, 'm'], [48, 'M'], [55, 'M'], [50, 'M']],
    ],
    pad: 'sawtooth',
    lead: 'square',
    crackle: 0,
  },
  {
    name: 'COAST CLASSICS',
    bpm: 112,
    swing: 0.08,
    progressions: [
      [[48, 'M7'], [57, 'm7'], [50, 'm7'], [55, '7']],
      [[53, 'M7'], [55, '7'], [52, 'm7'], [57, 'm7']],
    ],
    pad: 'square',
    lead: 'triangle',
    crackle: 0,
    funk: true,
  },
  {
    name: 'BAYSIDE LO',
    bpm: 78,
    swing: 0.16,
    progressions: [
      [[50, 'm7'], [55, '7'], [48, 'M7'], [57, 'm7']],
      [[53, 'M7'], [52, 'm7'], [50, 'm7'], [55, '7']],
    ],
    pad: 'triangle',
    lead: 'sine',
    crackle: 1,
  },
];

const CHORDS = { m: [0, 3, 7], M: [0, 4, 7], m7: [0, 3, 7, 10], M7: [0, 4, 7, 11], 7: [0, 4, 7, 10] };

export class Radio {
  constructor(audio) {
    this.audio = audio;
    this.station = -1; // off
    this.rng = new RNG(1234);
    this.timer = null;
    this.step = 0;
    this.nextTime = 0;
  }

  get name() {
    return this.station < 0 ? 'RADIO OFF' : STATIONS[this.station].name;
  }

  cycle() {
    this.set(this.station + 1 >= STATIONS.length ? -1 : this.station + 1);
    return this.name;
  }

  set(i) {
    this.stop();
    this.station = i;
    if (i < 0 || !this.audio.ready) return;
    const ctx = this.audio.ctx;
    this.out = ctx.createGain();
    this.out.gain.value = 0.55;
    // A touch of filtering makes it sound like car speakers.
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 6500;
    this.out.connect(f).connect(this.audio.musicBus);
    this.delay = ctx.createDelay(1);
    this.delay.delayTime.value = 60 / STATIONS[i].bpm * 0.75;
    const fb = ctx.createGain();
    fb.gain.value = 0.28;
    this.delay.connect(fb).connect(this.delay);
    this.delay.connect(this.out);
    this.st = STATIONS[i];
    this.prog = this.rng.pick(this.st.progressions);
    this.step = 0;
    this.nextTime = ctx.currentTime + 0.1;
    if (this.st.crackle) this.startCrackle();
    this.timer = setInterval(() => this.schedule(), 40);
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    if (this.crackle) {
      try { this.crackle.stop(); } catch (e) { /* noop */ }
      this.crackle = null;
    }
    if (this.out) {
      const o = this.out;
      o.gain.setTargetAtTime(0, this.audio.ctx.currentTime, 0.1);
      setTimeout(() => o.disconnect(), 600);
      this.out = null;
    }
  }

  startCrackle() {
    const ctx = this.audio.ctx;
    const len = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() < 0.0008 ? (Math.random() * 2 - 1) * 0.6 : (Math.random() * 2 - 1) * 0.012;
    const s = ctx.createBufferSource();
    s.buffer = buf;
    s.loop = true;
    const g = ctx.createGain();
    g.gain.value = 0.35;
    s.connect(g).connect(this.out);
    s.start();
    this.crackle = s;
  }

  schedule() {
    const ctx = this.audio.ctx;
    if (!this.out || ctx.state !== 'running') return;
    const st = this.st;
    const sixteenth = 60 / st.bpm / 4;
    while (this.nextTime < ctx.currentTime + 0.2) {
      const s = this.step % 16;
      const bar = Math.floor(this.step / 16) % 4;
      let t = this.nextTime;
      if (st.swing && s % 2 === 1) t += sixteenth * st.swing;
      const [root, q] = this.prog[bar];
      const chord = CHORDS[q];
      if (s === 0) this.pad(t, root, chord, sixteenth * 16);
      if (st.funk) {
        // Syncopated octave bass.
        const pat = [1, 0, 0, 1, 0, 0, 1, 0, 1, 0, 0, 1, 0, 1, 0, 0];
        if (pat[s]) this.bass(t, root - 12 + (s % 3 === 0 ? 12 : 0), sixteenth * 1.5);
      } else if (s % 4 === 0 || (st.bpm > 90 && s % 4 === 2 && this.rng.chance(0.3))) this.bass(t, root - 12 + (s === 8 && this.rng.chance(0.4) ? 7 : 0), sixteenth * 3);
      // Drums.
      if (s === 0 || s === 8 || (s === 10 && this.rng.chance(0.4))) this.kick(t);
      if (s === 4 || s === 12) this.snare(t);
      if (s % 2 === 0 || (st.bpm > 90 && this.rng.chance(0.25))) this.hat(t, s % 4 === 2 ? 0.05 : 0.03);
      // Arpeggio / melody.
      if (st.funk) {
        // Chord stabs on the off-beats.
        if (s === 2 || s === 6 || s === 10 || s === 14) for (const iv of chord) this.note(t, root + 12 + iv, sixteenth * 0.9, 'square', 0.018);
      } else if (st.name === 'SOLACE FM') {
        if (s % 2 === 0) {
          const n = root + 12 + chord[(s / 2) % chord.length] + (s >= 8 ? 12 : 0);
          this.note(t, n, sixteenth * 1.5, st.lead, 0.035);
        }
      } else if (this.rng.chance(0.22)) {
        const scale = [0, 3, 5, 7, 10, 12, 15];
        this.note(t, root + 24 + this.rng.pick(scale), sixteenth * 3, st.lead, 0.05);
      }
      this.nextTime += sixteenth;
      this.step++;
      if (this.step % 64 === 0) this.prog = this.rng.pick(st.progressions);
    }
  }

  note(t, n, dur, type, vol) {
    const ctx = this.audio.ctx;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.value = midi(n);
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 2400;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(f).connect(g);
    g.connect(this.out);
    g.connect(this.delay);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  pad(t, root, chord, dur) {
    const ctx = this.audio.ctx;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.05, t + 0.4);
    g.gain.setValueAtTime(0.05, t + dur - 0.3);
    g.gain.linearRampToValueAtTime(0.0001, t + dur);
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.setValueAtTime(700, t);
    f.frequency.linearRampToValueAtTime(1500, t + dur * 0.5);
    f.frequency.linearRampToValueAtTime(800, t + dur);
    f.connect(g).connect(this.out);
    for (const iv of chord) {
      for (const det of [-6, 6]) {
        const o = ctx.createOscillator();
        o.type = this.st.pad;
        o.frequency.value = midi(root + iv);
        o.detune.value = det;
        o.connect(f);
        o.start(t);
        o.stop(t + dur + 0.05);
      }
    }
  }

  bass(t, n, dur) {
    const ctx = this.audio.ctx;
    const o = ctx.createOscillator();
    o.type = 'triangle';
    o.frequency.value = midi(n);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.16, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.out);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  kick(t) {
    const ctx = this.audio.ctx;
    const o = ctx.createOscillator();
    o.frequency.setValueAtTime(130, t);
    o.frequency.exponentialRampToValueAtTime(42, t + 0.12);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.35, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
    o.connect(g).connect(this.out);
    o.start(t);
    o.stop(t + 0.32);
  }

  snare(t) {
    const ctx = this.audio.ctx;
    const s = this.audio.noiseSource(this.audio.white, false);
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = 1800;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.14, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
    s.connect(f).connect(g).connect(this.out);
    s.start(t, Math.random());
    s.stop(t + 0.2);
  }

  hat(t, vol) {
    const ctx = this.audio.ctx;
    const s = this.audio.noiseSource(this.audio.white, false);
    const f = ctx.createBiquadFilter();
    f.type = 'highpass';
    f.frequency.value = 7000;
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
    s.connect(f).connect(g).connect(this.out);
    s.start(t, Math.random());
    s.stop(t + 0.06);
  }
}
