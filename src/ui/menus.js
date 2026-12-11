// Full-screen menus: title, pause, jobs, map, garage, settings, results.
import { CARS, ratings } from '../vehicle/specs.js';
import { JOB_TYPES } from '../gameplay/jobs.js';
import { POSTCARDS } from '../gameplay/discovery.js';
import { QUALITY } from '../config.js';

const REWARD_NOTE = { taxi: '+ tips', delivery: '+ time bonus', parking: '+ medal bonus', sprint: '+ medal bonus' };

// Dashboard game modes (1.2). Parking and Mission run on the existing job
// system; the four track modes get their gameplay in the next update.
const svg = (body) => `<svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
export const GAME_MODES = [
  { id: 'highway', name: 'Highway', color: '#59b8ff', ready: true, track: true, rules: ['Endless: the motorway never ends', 'Cash for distance, more the faster you go', 'Near misses above 90 km/h pay out and refill nitro', 'Three heavy crashes and the run is over'], desc: 'Flat out on the coastal motorway',
    long: 'A long, fast motorway out of the bay: weave through traffic, chain near misses and keep the nitro lit.',
    icon: svg('<path d="M18 6 L8 42"/><path d="M30 6 L40 42"/><path d="M24 8 v5 M24 19 v6 M24 31 v8"/>') },
  { id: 'offroad', name: 'Offroad Track', color: '#c9a35a', ready: true, track: true, rules: ['Two laps of a hilly dirt loop with jumps', 'Hit the checkpoints in order', 'Less grip, more bounce: the Raider loves it', 'Leave the course and you are put back on track'], desc: 'Dirt, jumps and hill climbs',
    long: 'A rough trail up through the hills behind the city: loose dirt, jumps and steep climbs. Bring the Raider.',
    icon: svg('<path d="M4 38 L16 20 L24 30 L31 18 L44 38 Z"/><circle cx="31" cy="11" r="3"/>') },
  { id: 'drift', name: 'Drift Cuts', color: '#ff6fae', ready: true, track: true, rules: ['90-second drift session on a wide, tight circuit', 'Keep the slide going to raise the combo multiplier (up to x8)', 'Link drifts within 1.5 s to keep the combo', 'Hitting the tyre walls loses the current drift'], desc: 'Link corners, score combos',
    long: 'Tight harbour-front corners built for sliding: hold angle, link the cuts and build your multiplier.',
    icon: svg('<path d="M8 36 C 8 20, 22 26, 22 14 S 34 8, 40 12"/><path d="M34 6 L40 12 L33 16"/><path d="M6 42 h8 M16 42 h4" stroke-width="2"/>') },
  { id: 'speed', name: 'Speed Test', color: '#ffb454', ready: true, track: true, rules: ['3 km airstrip, launch on green', 'Highest top speed before the runway ends wins', '0-100, 0-200 and 0-300 km/h are timed', 'Two nitro canisters on the first kilometre'], desc: 'Top speed and 0-100 runs',
    long: 'A measured strip for top-speed and acceleration runs with split times. See what 400 km/h feels like.',
    icon: svg('<path d="M8 32 A16 16 0 1 1 40 32"/><path d="M24 30 L33 19"/><circle cx="24" cy="31" r="2.2" fill="currentColor"/>') },
  { id: 'parking', name: 'Parking', color: '#7be08f', ready: true, rules: [], desc: 'Precision parking in tight bays',
    long: 'Squeeze into marked bays between parked cars against the clock.',
    icon: svg('<rect x="9" y="7" width="30" height="34" rx="6"/><path d="M20 33 V15 h6 a5 5 0 0 1 0 10 h-6"/>') },
  { id: 'mission', name: 'Mission', color: '#ff8a5c', ready: true, rules: [], desc: 'Taxi fares, deliveries, sprints',
    long: 'Pick a job from the board: taxi fares, parcel runs, parking and street sprints.',
    icon: svg('<path d="M12 42 V6"/><path d="M12 8 h22 l-5 7 5 7 H12"/>') },
];

const fmtT = (t) => `${Math.floor(t / 60)}:${(t % 60 < 10 ? '0' : '') + (t % 60).toFixed(1)}`;

/** Result-screen speedometer: arc to the top speed, 0-100 time below. */
function speedGauge(top, t100) {
  const max = 420;
  const a0 = Math.PI * 0.8;
  const a1 = Math.PI * 2.2;
  const pt = (a, r) => `${(100 + Math.cos(a) * r).toFixed(1)} ${(100 + Math.sin(a) * r).toFixed(1)}`;
  const at = a0 + (a1 - a0) * Math.min(1, top / max);
  const ticks = [];
  for (let v = 0; v <= max; v += 50) {
    const a = a0 + (a1 - a0) * (v / max);
    ticks.push(`<path d="M ${pt(a, 70)} L ${pt(a, 80)}" stroke="rgba(255,255,255,0.5)" stroke-width="2"/>`);
    if (v % 100 === 0) ticks.push(`<text x="${(100 + Math.cos(a) * 58).toFixed(1)}" y="${(104 + Math.sin(a) * 58).toFixed(1)}" fill="rgba(255,255,255,0.6)" font-size="9" text-anchor="middle">${v}</text>`);
  }
  return `<svg class="gauge" viewBox="0 0 200 170">
    <path d="M ${pt(a0, 86)} A 86 86 0 1 1 ${pt(a1, 86)}" fill="none" stroke="rgba(255,255,255,0.14)" stroke-width="10" stroke-linecap="round"/>
    <path d="M ${pt(a0, 86)} A 86 86 0 ${at - a0 > Math.PI ? 1 : 0} 1 ${pt(at, 86)}" fill="none" stroke="url(#gg)" stroke-width="10" stroke-linecap="round"/>
    <defs><linearGradient id="gg" x1="0" x2="1"><stop offset="0" stop-color="#6fd3ff"/><stop offset="0.6" stop-color="#ffb454"/><stop offset="1" stop-color="#ff4a3a"/></linearGradient></defs>
    ${ticks.join('')}
    <path d="M 100 100 L ${pt(at, 66)}" stroke="#ff6a3a" stroke-width="3.5" stroke-linecap="round"/>
    <circle cx="100" cy="100" r="6" fill="#ff6a3a"/>
    <text x="100" y="134" text-anchor="middle" fill="#fff" font-size="26" font-weight="800">${top}</text>
    <text x="100" y="148" text-anchor="middle" fill="rgba(255,255,255,0.6)" font-size="8" letter-spacing="2">TOP KM/H</text>
    <text x="100" y="165" text-anchor="middle" fill="#ffb454" font-size="11" font-weight="700">0-100 km/h  ${t100 ? t100.toFixed(2) + ' s' : '—'}</text>
  </svg>`;
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export class Menus {
  constructor(root, game) {
    this.game = game;
    this.root = root;
    this.el = document.createElement('div');
    this.el.id = 'screens';
    root.appendChild(this.el);
    this.current = null;
  }

  click() {
    this.game.audio.ui('click');
  }

  close() {
    this.el.innerHTML = '';
    this.current = null;
  }

  mount(name, html, cls = '') {
    this.current = name;
    this.el.innerHTML = `<div class="screen ${cls}">${html}</div>`;
    return this.el.firstElementChild;
  }

  on(scr, sel, fn) {
    for (const el of scr.querySelectorAll(sel)) {
      el.addEventListener('click', (e) => {
        e.preventDefault();
        this.click();
        fn(el, e);
      });
    }
  }

  // ---------------- title / dashboard ----------------
  title() {
    const g = this.game;
    const hasSave = g.save.stats.distance > 50;
    const car = CARS.find((c) => c.id === g.save.car) || CARS[0];
    const r = ratings(car);
    const cards = GAME_MODES.map((m) => `
      <button class="mode-card ${m.ready ? 'ready' : 'soon'}" data-mode="${m.id}" style="--mc:${m.color}">
        <span class="mode-icon">${m.icon}</span>
        <span class="mode-text"><b>${esc(m.name)}</b><small>${esc(m.desc)}</small></span>
        ${m.ready ? '' : '<span class="mode-badge">Coming soon</span>'}
      </button>`).join('');
    const scr = this.mount('title', `
      <div class="dash">
        <div class="dash-head">
          <div class="logo">SOLACE<span>BAY</span></div>
          <div class="dash-car glass" data-a="garage">
            <span class="kicker">Your car</span>
            <b>${esc(car.name)}</b>
            <small>${esc(car.class)} \u2022 ~${r.topSpeedKmh} km/h</small>
            <span class="dash-cash">$${g.save.cash.toLocaleString('en-US')}</span>
          </div>
        </div>
        <div class="mode-grid">${cards}</div>
        <div class="dash-row">
          <button class="btn primary" data-a="drive">${hasSave ? 'Continue free roam' : 'Free roam'}</button>
          <button class="btn" data-a="garage">Garage</button>
          <button class="btn" data-a="settings">Settings</button>
        </div>
        <div class="tap-hint">${g.isTouch ? 'Wheel to steer \u2022 pedals to drive \u2022 NITRO to boost' : 'WASD / arrows to drive \u2022 Shift nitro \u2022 Space handbrake \u2022 C camera \u2022 M map \u2022 Esc pause'}</div>
      </div>`, 'title-screen');
    this.on(scr, '[data-a=drive]', () => g.beginDrive());
    this.on(scr, '[data-a=garage]', () => g.openGarage('title'));
    this.on(scr, '[data-a=settings]', () => this.settings('title'));
    this.on(scr, '[data-mode]', (el) => {
      const m = GAME_MODES.find((x) => x.id === el.dataset.mode);
      if (m.track) this.modeLobby(m);
      else if (m.ready) g.startMode(m.id);
      else this.comingSoon(m);
    });
  }

  // ---------------- track modes: loading, lobby, results ----------------
  loading(text) {
    this.mount('loading', `<div class="panel glass loading-panel"><div class="spinner"></div><div class="kicker">${esc(text)}</div></div>`);
  }

  modeLobby(m) {
    const g = this.game;
    const rec = (g.save.modes || {})[m.id] || {};
    const car = CARS.find((c) => c.id === g.save.car) || CARS[0];
    const density = g.save.settings.trafficDensity ?? 50;
    const recLine = {
      highway: rec.dist ? `Best run: ${(rec.dist / 1000).toFixed(2)} km \u2022 $${(rec.cash || 0).toLocaleString('en-US')}` : 'No runs yet',
      offroad: rec.time ? `Best time: ${fmtT(rec.time)}` : 'No finishes yet',
      drift: rec.score ? `Best score: ${Math.round(rec.score).toLocaleString('en-US')}` : 'No sessions yet',
      speed: rec.top ? `Best: ${rec.top} km/h${rec.t100 ? ` \u2022 0-100 in ${rec.t100.toFixed(2)} s` : ''}` : 'No runs yet',
    }[m.id] || '';
    const extra = m.id === 'highway'
      ? `<div class="set-row"><span>Traffic density <small class="kicker"><b data-show="density">${density}%</b></small></span><input type="range" min="0" max="100" step="5" value="${density}" data-density></div>`
      : '';
    const scr = this.mount('lobby', `
      <div class="panel glass lobby" style="--mc:${m.color}">
        <div class="lobby-head">
          <div class="mode-icon big">${m.icon}</div>
          <div><div class="kicker">Game mode</div><h2>${esc(m.name)}</h2></div>
        </div>
        <p class="blurb">${esc(m.long)}</p>
        <ul class="lobby-rules">${m.rules.map((r) => `<li>${esc(r)}</li>`).join('')}</ul>
        ${extra}
        <div class="set-row"><span>Car</span><span><b>${esc(car.name)}</b> <small class="kicker">${esc(car.class)}</small> <button class="btn small" data-a="garage">Change</button></span></div>
        <div class="kicker">${esc(recLine)}</div>
        <div style="margin-top:14px;display:flex;gap:10px;justify-content:flex-end">
          <button class="btn" data-a="back">Back</button>
          <button class="btn primary" data-a="start">Start</button>
        </div>
      </div>`);
    const slider = scr.querySelector('[data-density]');
    if (slider) {
      slider.addEventListener('input', () => {
        g.save.settings.trafficDensity = Number(slider.value);
        scr.querySelector('[data-show=density]').textContent = `${slider.value}%`;
      });
    }
    this.on(scr, '[data-a=back]', () => this.title());
    this.on(scr, '[data-a=garage]', () => g.openGarage('title'));
    this.on(scr, '[data-a=start]', () => {
      g.persist();
      g.enterTrack(m.id, { title: m.name, density: (g.save.settings.trafficDensity ?? 50) / 100 });
    });
  }

  modeResult(r) {
    const g = this.game;
    const gauge = r.big ? speedGauge(r.big.top, r.big.t100) : '';
    const rows = r.rows.map(([k, v]) => `<div class="res-row"><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join('');
    const scr = this.mount('mode-result', `
      <div class="result glass mode-result">
        <div class="kicker">${esc(r.title)}${r.newRecord ? ' \u2022 <span class="new-rec">New record!</span>' : ''}</div>
        ${gauge}
        <div class="res-rows">${rows}</div>
        <div class="pay">+$${r.cash.toLocaleString('en-US')}</div>
        <div style="margin-top:12px;display:flex;gap:10px;justify-content:center">
          <button class="btn" data-a="dash">Dashboard</button>
          <button class="btn primary" data-a="retry">Retry</button>
        </div>
      </div>`, 'clear');
    this.on(scr, '[data-a=retry]', () => g.restartTrack());
    this.on(scr, '[data-a=dash]', () => g.toTitle());
  }

  trackPause() {
    const g = this.game;
    const endLabel = g.trackId === 'highway' ? 'End run &amp; collect' : 'Restart';
    const scr = this.mount('pause', `
      <div class="panel glass">
        <div class="kicker">Paused</div>
        <h2>${esc(g.track.name || 'Track')}</h2>
        <div class="pause-grid">
          <button class="btn primary" data-a="resume">Resume</button>
          <button class="btn" data-a="end">${endLabel}</button>
          ${g.trackId === 'highway' ? '<button class="btn" data-a="restart">Restart</button>' : ''}
          <button class="btn" data-a="settings">Settings</button>
          <button class="btn" data-a="quit">Quit to dashboard</button>
        </div>
      </div>`);
    this.on(scr, '[data-a=resume]', () => g.resume());
    this.on(scr, '[data-a=restart]', () => g.restartTrack());
    this.on(scr, '[data-a=end]', () => {
      if (g.trackId === 'highway') {
        g.track.finished = true;
        g.state = 'drive';
        g.finishTrack();
      } else g.restartTrack();
    });
    this.on(scr, '[data-a=settings]', () => this.settings('pause'));
    this.on(scr, '[data-a=quit]', () => g.toTitle());
  }

  comingSoon(m) {
    const g = this.game;
    const scr = this.mount('soon', `
      <div class="panel glass soon-panel" style="--mc:${m.color}">
        <div class="mode-icon big">${m.icon}</div>
        <div class="kicker">Game mode \u2022 coming soon</div>
        <h2>${esc(m.name)}</h2>
        <p class="blurb">${esc(m.long)}</p>
        <p class="kicker">This track is still being built and arrives in the next update. Free roam is open in the meantime.</p>
        <div style="margin-top:14px;display:flex;gap:10px;justify-content:flex-end">
          <button class="btn" data-a="back">Back</button>
          <button class="btn primary" data-a="drive">Free roam</button>
        </div>
      </div>`);
    this.on(scr, '[data-a=back]', () => this.title());
    this.on(scr, '[data-a=drive]', () => g.beginDrive());
  }

  // ---------------- pause ----------------
  pause() {
    const g = this.game;
    if (g.track) {
      this.trackPause();
      return;
    }
    const st = g.save.stats;
    const scr = this.mount('pause', `
      <div class="panel glass">
        <div class="kicker">Paused</div>
        <h2>Solace Bay</h2>
        <div class="pause-grid">
          <button class="btn primary" data-a="resume">Resume</button>
          <button class="btn" data-a="jobs">Job board</button>
          <button class="btn" data-a="map">City map</button>
          <button class="btn" data-a="garage">Garage</button>
          <button class="btn" data-a="settings">Settings</button>
          <button class="btn" data-a="reset">Recover car</button>
          <button class="btn" data-a="photo">Photo mode</button>
          <button class="btn" data-a="album">Postcards</button>
        </div>
        <div class="pause-stats">
          <div class="stat"><b>${(st.distance / 1000).toFixed(1)} km</b><span>Driven</span></div>
          <div class="stat"><b>${st.jobs}</b><span>Jobs done</span></div>
          <div class="stat"><b>${g.discovery.count}/${POSTCARDS.length}</b><span>Postcards</span></div>
          <div class="stat"><b>${Math.round(st.topSpeed * 3.6)} km/h</b><span>Top speed</span></div>
          <div class="stat"><b>${g.save.owned.length}/${CARS.length}</b><span>Cars owned</span></div>
          <div class="stat"><b>${Math.round(st.bestDrift)}</b><span>Best drift</span></div>
          <div class="stat"><b>${Object.keys(g.save.traps || {}).length}/6</b><span>Speed traps</span></div>
          <div class="stat"><b>${Math.max(0, ...Object.values(g.save.traps || {}))} km/h</b><span>Best trap</span></div>
          <div class="stat"><b>${Math.floor(st.playTime / 60)} min</b><span>Time driven</span></div>
          <div class="stat"><b>${g.save.climb && g.save.climb.best ? g.save.climb.best + 's' : '\u2014'}</b><span>Hill climb${g.save.climb && g.save.climb.medal ? ' \u2022 ' + g.save.climb.medal : ''}</span></div>
        </div>
        <div style="margin-top:14px;text-align:right"><button class="btn small" data-a="title">Save &amp; exit to title</button></div>
      </div>`);
    this.on(scr, '[data-a=resume]', () => g.resume());
    this.on(scr, '[data-a=jobs]', () => this.jobs());
    this.on(scr, '[data-a=map]', () => this.map());
    this.on(scr, '[data-a=garage]', () => g.openGarage('pause'));
    this.on(scr, '[data-a=settings]', () => this.settings('pause'));
    this.on(scr, '[data-a=reset]', () => {
      g.recoverCar();
      g.resume();
    });
    this.on(scr, '[data-a=title]', () => g.toTitle());
    this.on(scr, '[data-a=photo]', () => g.photoMode());
    this.on(scr, '[data-a=album]', () => this.album());
  }

  // ---------------- postcard album ----------------
  album() {
    const g = this.game;
    const found = g.discovery.found;
    const cards = POSTCARDS.map((p) => (found.has(p.id)
      ? `<div class="pc found"><b>${esc(p.name)}</b>${esc(p.text)}</div>`
      : `<div class="pc"><b>? ? ?</b>Somewhere ${p.z < -660 ? 'up in the hills' : p.z > 250 ? 'by the water' : p.x < -400 ? 'out west' : p.x > 400 ? 'out east' : 'in the city'}. Look for the ? on the map.</div>`)).join('');
    const scr = this.mount('album', `
      <div class="panel glass">
        <div class="kicker">${found.size} of ${POSTCARDS.length} discovered</div>
        <h2>Postcards from Solace Bay</h2>
        <div class="album">${cards}</div>
        <div style="margin-top:14px;text-align:right"><button class="btn small" data-a="back">Back</button></div>
      </div>`);
    this.on(scr, '[data-a=back]', () => this.pause());
  }

  // ---------------- photo mode ----------------
  photo() {
    const g = this.game;
    const scr = this.mount('photo', `
      <div class="photo-ui">
        <div class="seg">
          <button class="btn small" data-h="6.6">Dawn</button>
          <button class="btn small" data-h="12.5">Noon</button>
          <button class="btn small" data-h="17.7">Sunset</button>
          <button class="btn small" data-h="22">Night</button>
          <button class="btn small" data-a="rain">Rain</button>
        </div>
        <div class="kicker photo-hint">Drag to orbit • pinch / scroll to zoom</div>
        <button class="btn small primary" data-a="done">Done</button>
      </div>`, 'clear photo');
    this.on(scr, '[data-h]', (el) => { g.hour = Number(el.dataset.h); });
    this.on(scr, '[data-a=rain]', () => {
      const w = g.weather;
      w.target = w.target > 0 ? 0 : 1;
      w.timer = 300;
    });
    this.on(scr, '[data-a=done]', () => g.exitPhotoMode());
    // Orbit controls on the whole screen.
    const pts = new Map();
    let pinch0 = 0;
    let r0 = 0;
    const o = g.rig.orbit;
    scr.addEventListener('pointerdown', (e) => {
      if (e.target.closest('.btn')) return;
      scr.setPointerCapture(e.pointerId);
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pts.size === 2) {
        const [a, b] = [...pts.values()];
        pinch0 = Math.hypot(a.x - b.x, a.y - b.y);
        r0 = o.radius;
      }
    });
    scr.addEventListener('pointermove', (e) => {
      const prev = pts.get(e.pointerId);
      if (!prev) return;
      const cur = { x: e.clientX, y: e.clientY };
      if (pts.size === 1) {
        o.angle -= (cur.x - prev.x) * 0.008;
        o.height = Math.max(0.4, Math.min(30, o.height + (cur.y - prev.y) * 0.03));
      }
      pts.set(e.pointerId, cur);
      if (pts.size === 2) {
        const [a, b] = [...pts.values()];
        o.radius = Math.max(3.5, Math.min(40, r0 * pinch0 / Math.max(10, Math.hypot(a.x - b.x, a.y - b.y))));
      }
    });
    const up = (e) => pts.delete(e.pointerId);
    scr.addEventListener('pointerup', up);
    scr.addEventListener('pointercancel', up);
    scr.addEventListener('wheel', (e) => {
      o.radius = Math.max(3.5, Math.min(40, o.radius * (e.deltaY > 0 ? 1.1 : 0.9)));
    }, { passive: true });
  }

  // ---------------- jobs ----------------
  jobs() {
    const g = this.game;
    const active = g.jobs.active;
    const offers = g.jobs.offers;
    const cards = offers.map((o, i) => {
      const t = JOB_TYPES[o.kind];
      const d = Math.hypot(o.start.x - g.player.physics.x, o.start.z - g.player.physics.z);
      return `<div class="job-card">
        <div class="type" style="color:${t.color}">${t.label}</div>
        <div class="tt">${esc(o.title)}</div>
        <div class="dd">${esc(o.desc)}<br><span style="opacity:.7">${Math.round(d)} m away</span></div>
        <div class="pp">$${o.pay.toLocaleString('en-US')}<span style="font-size:11px;font-weight:600;opacity:.75"> ${REWARD_NOTE[o.kind]}</span></div>
        <button class="btn small primary" data-i="${i}">Set GPS</button>
      </div>`;
    }).join('');
    const scr = this.mount('jobs', `
      <div class="panel glass">
        <div class="kicker">Work around the bay</div>
        <h2>Job board</h2>
        ${active ? `<div class="job-card" style="margin-bottom:12px"><div class="type">Active</div><div class="tt">${esc(active.label)}</div><button class="btn small" data-a="cancel">Abandon job</button></div>` : ''}
        <div class="jobs">${cards || '<div class="dd">No offers right now. Drive around and check back.</div>'}</div>
        <div style="margin-top:14px;display:flex;gap:10px;justify-content:space-between">
          <button class="btn small" data-a="refresh">New offers</button>
          <button class="btn small" data-a="back">Back</button>
        </div>
      </div>`);
    this.on(scr, '[data-i]', (el) => {
      g.setWaypointToOffer(offers[Number(el.dataset.i)]);
      g.resume();
    });
    this.on(scr, '[data-a=cancel]', () => {
      g.jobs.cancel();
      this.jobs();
    });
    this.on(scr, '[data-a=refresh]', () => {
      g.jobs.refreshOffers(g.player.physics.x, g.player.physics.z);
      this.jobs();
    });
    this.on(scr, '[data-a=back]', () => this.pause());
  }

  // ---------------- map ----------------
  map(from = 'pause') {
    const g = this.game;
    const scr = this.mount('map', `
      <div class="map-wrap">
        <canvas id="bigmap"></canvas>
        <div class="map-hint glass">Tap to set a GPS waypoint • drag to pan • pinch / wheel to zoom</div>
        <div class="map-legend glass">
          ${Object.values(JOB_TYPES).map((t) => `<span><b style="color:${t.color}">●</b> ${t.label}</span>`).join('')}
          <span><b style="color:#ff9ad0">●</b> Postcard</span><span><b style="color:#ffb454">■</b> Speed trap</span><span><b>⚑</b> Hill climb</span><span><b style="color:#ffb454">▲</b> You</span>
        </div>
        <button class="btn small map-close" data-a="back">Back</button>
      </div>`);
    const cv = scr.querySelector('#bigmap');
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const resize = () => {
      const r = cv.getBoundingClientRect();
      cv.width = r.width * dpr;
      cv.height = r.height * dpr;
    };
    resize();
    const W = () => cv.width;
    const H = () => cv.height;
    const view = g.mapRenderer.fitView(W(), H());
    const p = g.player.physics;
    const draw = () => g.mapRenderer.drawFull(cv.getContext('2d'), W(), H(), view, p.x, p.z, p.yaw, g.mapState());
    draw();
    // Pan / pinch / tap.
    const pts = new Map();
    let moved = 0;
    let pinch0 = 0;
    let zoom0 = 1;
    cv.addEventListener('pointerdown', (e) => {
      cv.setPointerCapture(e.pointerId);
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      moved = 0;
      if (pts.size === 2) {
        const [a, b] = [...pts.values()];
        pinch0 = Math.hypot(a.x - b.x, a.y - b.y);
        zoom0 = view.zoom;
      }
    });
    cv.addEventListener('pointermove', (e) => {
      const prev = pts.get(e.pointerId);
      if (!prev) return;
      const cur = { x: e.clientX, y: e.clientY };
      if (pts.size === 1) {
        view.cx -= ((cur.x - prev.x) * dpr) / view.zoom;
        view.cz -= ((cur.y - prev.y) * dpr) / view.zoom;
        moved += Math.abs(cur.x - prev.x) + Math.abs(cur.y - prev.y);
      }
      pts.set(e.pointerId, cur);
      if (pts.size === 2) {
        const [a, b] = [...pts.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        view.zoom = Math.min(view.max, Math.max(view.min, zoom0 * (d / pinch0)));
        moved += 10;
      }
      draw();
    });
    cv.addEventListener('pointerup', (e) => {
      const had = pts.size;
      pts.delete(e.pointerId);
      if (had === 1 && moved < 8) {
        const r = cv.getBoundingClientRect();
        const w = g.mapRenderer.screenToWorld((e.clientX - r.left) * dpr, (e.clientY - r.top) * dpr, W(), H(), view);
        // Tapping near a job offer selects it.
        const offer = g.jobs.offers.find((o) => Math.hypot(o.start.x - w.x, o.start.z - w.z) < 40 / view.zoom * 1.5);
        if (offer) g.setWaypointToOffer(offer);
        else g.setWaypoint(w.x, w.z);
        this.click();
        draw();
      }
    });
    cv.addEventListener('wheel', (e) => {
      e.preventDefault();
      view.zoom = Math.min(view.max, Math.max(view.min, view.zoom * (e.deltaY < 0 ? 1.15 : 0.87)));
      draw();
    }, { passive: false });
    this.on(scr, '[data-a=back]', () => (from === 'hud' ? g.resume() : this.pause()));
  }

  // ---------------- garage ----------------
  garage(index, from) {
    const g = this.game;
    const spec = CARS[index];
    const owned = g.save.owned.includes(spec.id);
    const r = ratings(spec);
    const colorIdx = g.garageColor ?? (g.save.colors[spec.id] || 0);
    const canBuy = g.save.cash >= spec.price;
    const bar = (label, v) => `<div class="bar"><span>${label}</span><div class="t"><i style="width:${Math.round(v * 100)}%"></i></div></div>`;
    const scr = this.mount('garage', `
      <div class="info glass">
        <div class="kicker">${esc(spec.maker)} • ${esc(spec.class)} • ${spec.drive}</div>
        <div class="name">${esc(spec.name)}</div>
        <div class="blurb">${esc(spec.blurb)}</div>
        <div class="bars">${bar('Speed', r.speed)}${bar('Accel', r.accel)}${bar('Handling', r.handling)}${bar('Braking', r.braking)}</div>
        <div class="kicker">Top speed ~${r.topSpeedKmh} km/h • ${spec.electric ? 'Electric' : `${spec.sound.cyl}-cyl, ${spec.torque} Nm`}</div>
        <div class="swatches">${spec.colors.map((c, i) => `<div class="swatch ${i === colorIdx ? 'sel' : ''}" data-c="${i}" style="background:#${c.toString(16).padStart(6, '0')}"></div>`).join('')}</div>
        <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">
          ${owned
            ? `<button class="btn primary" data-a="select">${g.save.car === spec.id && g.garageColor === undefined ? 'Selected' : 'Drive this'}</button>`
            : `<span class="price ${canBuy ? '' : 'locked'}">$${spec.price.toLocaleString('en-US')}</span><button class="btn primary" data-a="buy" ${canBuy ? '' : 'disabled'}>Buy</button>`}
          <span class="kicker">Cash $${g.save.cash.toLocaleString('en-US')}</span>
        </div>
      </div>
      <div class="garage-nav">
        <button class="btn" data-a="prev">&#9664;</button>
        <span class="kicker">${index + 1} / ${CARS.length}</span>
        <button class="btn" data-a="next">&#9654;</button>
        <button class="btn" data-a="back">Done</button>
      </div>`, 'garage clear');
    g.previewCar(spec, spec.colors[colorIdx]);
    this.on(scr, '[data-a=prev]', () => { g.garageColor = undefined; this.garage((index + CARS.length - 1) % CARS.length, from); });
    this.on(scr, '[data-a=next]', () => { g.garageColor = undefined; this.garage((index + 1) % CARS.length, from); });
    this.on(scr, '[data-c]', (el) => {
      g.garageColor = Number(el.dataset.c);
      this.garage(index, from);
    });
    this.on(scr, '[data-a=buy]', () => {
      if (g.buyCar(spec)) {
        g.audio.ui('cash');
        this.garage(index, from);
      }
    });
    this.on(scr, '[data-a=select]', () => {
      g.selectCar(spec, colorIdx);
      g.garageColor = undefined;
      this.garage(index, from);
    });
    this.on(scr, '[data-a=back]', () => {
      g.garageColor = undefined;
      g.closeGarage(from);
    });
  }

  // ---------------- settings ----------------
  settings(from) {
    const g = this.game;
    const s = g.save.settings;
    const seg = (key, opts) => `<div class="seg">${opts.map(([v, l]) => `<button class="btn ${String(s[key]) === String(v) ? 'sel' : ''}" data-k="${key}" data-v="${v}">${l}</button>`).join('')}</div>`;
    const scr = this.mount('settings', `
      <div class="panel glass">
        <div class="kicker">Settings</div>
        <h2>Make it yours</h2>
        <div class="set-row"><span>Graphics <small class="kicker">(now: ${QUALITY[g.qualityName].label})</small></span>${seg('quality', [['null', 'Auto'], ['low', 'Low'], ['medium', 'Medium'], ['high', 'High']])}</div>
        <div class="set-row"><span>Frame rate <small class="kicker">(Auto caps at a steady 30 if 60 isn't reachable)</small></span>${seg('fpsCap', [['auto', 'Auto'], ['30', '30'], ['60', '60']])}</div>
        <div class="set-row"><span>Bloom &amp; glow</span>${seg('bloom', [['null', 'Auto'], ['true', 'On'], ['false', 'Off']])}</div>
        <div class="set-row"><span>Steering</span>${seg('steering', [['wheel', 'Wheel'], ['buttons', 'Buttons'], ['tilt', 'Tilt']])}</div>
        <div class="set-row"><span>Wheel rotation <small class="kicker">how far the wheel turns to full lock: <b data-show="wheelRotation">${s.wheelRotation}°</b></small></span><input type="range" min="90" max="900" step="30" value="${s.wheelRotation}" data-r="wheelRotation" data-unit="°"></div>
        <div class="set-row"><span>Steering sensitivity <small class="kicker"><b data-show="sensitivity">${Number(s.sensitivity).toFixed(2)}x</b></small></span><input type="range" min="0.5" max="1.5" step="0.05" value="${s.sensitivity}" data-r="sensitivity" data-unit="x"></div>
        <div class="set-row"><span>Music</span><input type="range" min="0" max="1" step="0.05" value="${s.music}" data-r="music"></div>
        <div class="set-row"><span>Sound effects</span><input type="range" min="0" max="1" step="0.05" value="${s.sfx}" data-r="sfx"></div>
        <div class="set-row"><span>Speed units</span>${seg('units', [['kmh', 'km/h'], ['mph', 'mph']])}</div>
        <div class="set-row"><span>Time of day</span>${seg('timeFlow', [['true', 'Flowing'], ['false', 'Frozen']])}</div>
        <div class="set-row"><span>Jump to</span><div class="seg"><button class="btn" data-h="7">Dawn</button><button class="btn" data-h="13">Noon</button><button class="btn" data-h="17.6">Golden hour</button><button class="btn" data-h="21.5">Night</button></div></div>
        <div class="set-row"><span>Weather</span>${seg('weather', [['true', 'Dynamic'], ['false', 'Always clear']])}</div>
        <div class="set-row"><span>Vibration</span>${seg('vibration', [['true', 'On'], ['false', 'Off']])}</div>
        <div class="set-row"><span>Show FPS</span>${seg('showFps', [['true', 'On'], ['false', 'Off']])}</div>
        <div class="set-row"><span>Progress</span><button class="btn small" data-a="wipe">Reset all progress</button></div>
        <div style="margin-top:14px;display:flex;justify-content:space-between;align-items:center;gap:10px">
          <span class="kicker">Solace Bay v${__VERSION__} \u2022 CC0 art: Quaternius, Kenney, Poly Haven \u2022 sound made in code</span>
          <button class="btn primary" data-a="back">Done</button>
        </div>
      </div>`);
    this.on(scr, '[data-k]', (el) => {
      const k = el.dataset.k;
      let v = el.dataset.v;
      if (v === 'null') v = null;
      else if (v === 'true') v = true;
      else if (v === 'false') v = false;
      g.applySetting(k, v);
      this.settings(from);
    });
    for (const r of scr.querySelectorAll('[data-r]')) {
      r.addEventListener('input', () => {
        g.applySetting(r.dataset.r, Number(r.value));
        const label = scr.querySelector(`[data-show="${r.dataset.r}"]`);
        if (label) label.textContent = r.dataset.unit === 'x' ? `${Number(r.value).toFixed(2)}x` : `${r.value}${r.dataset.unit || ''}`;
      });
    }
    this.on(scr, '[data-h]', (el) => {
      g.hour = Number(el.dataset.h);
    });
    this.on(scr, '[data-a=wipe]', (el) => {
      if (el.dataset.confirm) {
        g.wipeProgress();
      } else {
        el.dataset.confirm = '1';
        el.textContent = 'Tap again to confirm';
      }
    });
    this.on(scr, '[data-a=back]', () => (from === 'title' ? this.title() : this.pause()));
  }

  // ---------------- results ----------------
  result(r) {
    const g = this.game;
    const medal = r.medal ? `<div class="medal ${r.medal}">${r.medal} medal</div>` : '';
    const extra = [];
    if (r.tip !== undefined) extra.push(`Tip $${r.tip} • Comfort ${r.comfort}%`);
    if (r.bonus !== undefined) extra.push(`Time bonus $${r.bonus} • Cargo ${r.cargo}%`);
    const scr = this.mount('result', `
      <div class="result glass">
        <div class="kicker">${JOB_TYPES[r.job.kind].label}</div>
        <div class="big">${r.success ? 'Job complete' : 'Job failed'}</div>
        ${medal}
        <div class="kicker" style="margin-top:6px">${esc(r.text)}</div>
        ${r.success ? `<div class="pay">+$${r.pay.toLocaleString('en-US')}</div>` : ''}
        <div class="kicker">${extra.join('<br>')}</div>
        <div style="margin-top:16px;display:flex;gap:10px;justify-content:center">
          <button class="btn primary" data-a="ok">Keep driving</button>
          <button class="btn" data-a="jobs">More jobs</button>
        </div>
      </div>`, 'clear');
    this.on(scr, '[data-a=ok]', () => g.resume());
    this.on(scr, '[data-a=jobs]', () => {
      g.pause(false);
      this.jobs();
    });
  }

  postcard(pc, reward) {
    const g = this.game;
    const scr = this.mount('postcard', `
      <div class="postcard glass">
        <div class="pc-top"><h3>${esc(pc.name)}</h3></div>
        <div class="pc-body">
          <div class="kicker">Postcard ${g.discovery.count} of ${POSTCARDS.length} discovered</div>
          <p>${esc(pc.text)}</p>
          <b>+$${reward}</b>
          <div style="text-align:right;margin-top:8px"><button class="btn small primary" data-a="ok">Lovely</button></div>
        </div>
      </div>`, 'clear');
    this.on(scr, '[data-a=ok]', () => g.resume());
  }
}
