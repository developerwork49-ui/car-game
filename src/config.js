// Global tuning constants and graphics presets.

export const WORLD_SEED = 20261211;

export const QUALITY = {
  low: {
    label: 'Low',
    shadows: false,
    shadowMapSize: 0,
    maxPixelRatio: 1.0,
    minPixelRatio: 0.55,
    drawDistance: 540,
    viewDistance: 1000,
    textureTier: '1k',
    bloom: false,
    targetFps: 30,
    lodNear: 160,
    propNear: 200,
    traffic: 14,
    pedestrians: 18,
    antialias: false,
    clouds: false,
    reflections: false,
  },
  medium: {
    label: 'Medium',
    shadows: true,
    shadowMapSize: 1024,
    maxPixelRatio: 1.35,
    minPixelRatio: 0.6,
    drawDistance: 650,
    viewDistance: 1300,
    textureTier: '1k',
    bloom: false,
    targetFps: 30,
    lodNear: 220,
    propNear: 240,
    traffic: 22,
    pedestrians: 32,
    antialias: true,
    clouds: true,
    reflections: true,
  },
  high: {
    label: 'High',
    shadows: true,
    shadowMapSize: 2048,
    maxPixelRatio: 2.0,
    minPixelRatio: 0.7,
    drawDistance: 900,
    viewDistance: 1700,
    textureTier: '2k',
    bloom: true,
    msaa: 4,
    targetFps: 60,
    lodNear: 300,
    propNear: 300,
    clearcoat: true,
    traffic: 30,
    pedestrians: 48,
    antialias: true,
    clouds: true,
    reflections: true,
  },
};

// Pick a starting preset from cheap device hints; the dynamic resolution
// system then fine-tunes at runtime.
export function guessQuality() {
  const nav = typeof navigator !== 'undefined' ? navigator : {};
  const mem = nav.deviceMemory || 4;
  const cores = nav.hardwareConcurrency || 4;
  const mobile = /Android|iPhone|iPad|Mobile/i.test(nav.userAgent || '');
  if (mem <= 2 || cores <= 4) return 'low';
  if (mobile && mem <= 4) return 'medium';
  return mobile ? 'medium' : 'high';
}

export const PHYSICS_HZ = 120;
export const GRAVITY = 9.81;

// Day length in real seconds (a full 24h cycle).
export const DAY_LENGTH = 40 * 60;
export const START_HOUR = 17.4; // golden hour

export const KMH = 3.6;
