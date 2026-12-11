// Global tuning constants and graphics presets.

export const WORLD_SEED = 20261211;

export const QUALITY = {
  low: {
    label: 'Low',
    shadows: false,
    shadowMapSize: 0,
    maxPixelRatio: 1.0,
    minPixelRatio: 0.55,
    drawDistance: 480,
    viewDistance: 1000,
    textureTier: '1k',
    bloom: false,
    targetFps: 30,
    lodNear: 110,
    streamPad: 70,
    propNear: 170,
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
    drawDistance: 560,
    viewDistance: 1300,
    textureTier: '1k',
    bloom: false,
    targetFps: 30,
    lodNear: 140,
    streamPad: 90,
    propNear: 210,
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
    // High is tuned to hold a steady 30 fps on mid-range phones: sharper
    // than Medium, but no 2x supersampling and only 2x MSAA under the bloom.
    maxPixelRatio: 1.6,
    minPixelRatio: 0.75,
    // Object counts (props, traffic, draw distance) match Medium: on phones
    // draw calls cost CPU time in the browser's GPU process; High spends its
    // budget on resolution, shadows, textures and post instead.
    drawDistance: 600,
    viewDistance: 1500,
    textureTier: '2k',
    bloom: true,
    msaa: 2,
    targetFps: 30,
    lodNear: 160,
    streamPad: 110,
    propNear: 210,
    clearcoat: true,
    traffic: 22,
    pedestrians: 34,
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
