// Track modes behind the dashboard cards (Phase 2).
import { SpeedTestMode } from './speedtest.js';
import { DriftMode } from './drift.js';
import { OffroadMode } from './offroad.js';
import { HighwayMode } from './highway.js';

export const TRACK_MODES = {
  highway: HighwayMode,
  offroad: OffroadMode,
  drift: DriftMode,
  speed: SpeedTestMode,
};

export function createMode(id, game, opts) {
  const M = TRACK_MODES[id];
  if (!M) throw new Error(`unknown mode ${id}`);
  return new M(game, opts);
}
