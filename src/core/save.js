// Persistent progress and settings (localStorage, guarded for private modes).
const KEY = 'solacebay.save.v1';

export const DEFAULT_SAVE = {
  cash: 1500,
  owned: ['pip'],
  car: 'pip',
  colors: { pip: 0 },
  stats: { distance: 0, jobs: 0, bestDrift: 0, topSpeed: 0, playTime: 0 },
  postcards: [],
  medals: {},
  reputation: 0,
  settings: {
    quality: null, // null = auto
    steering: 'wheel', // wheel | buttons | tilt
    sensitivity: 1,
    music: 0.5,
    sfx: 0.9,
    units: 'kmh',
    timeFlow: true,
    camera: 'chase',
    showFps: false,
    bloom: null, // null = graphics preset default
    fpsCap: 'auto', // auto | 30 | 60
    weather: true,
    vibration: true,
  },
  hour: 17.4,
  pos: null,
  tutorialDone: false,
};

function merge(base, extra) {
  const out = Array.isArray(base) ? [...base] : { ...base };
  if (!extra || typeof extra !== 'object') return out;
  for (const k of Object.keys(extra)) {
    if (base[k] && typeof base[k] === 'object' && !Array.isArray(base[k])) out[k] = merge(base[k], extra[k]);
    else out[k] = extra[k];
  }
  return out;
}

export function loadSave() {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return merge(DEFAULT_SAVE, JSON.parse(raw));
  } catch (e) {
    /* storage unavailable */
  }
  return merge(DEFAULT_SAVE, {});
}

export function writeSave(data) {
  try {
    localStorage.setItem(KEY, JSON.stringify(data));
    return true;
  } catch (e) {
    return false;
  }
}

export function resetSave() {
  try {
    localStorage.removeItem(KEY);
  } catch (e) {
    /* ignore */
  }
}
