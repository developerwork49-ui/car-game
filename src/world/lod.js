// Distance-based level-of-detail switching for chunked meshes.
//
// Each item has up to N levels (index 0 = most detailed) and N thresholds:
// level i is used while distance < thresholds[i]; beyond the last threshold
// the item is hidden. A hysteresis band stops chunks flickering when the
// camera hovers around a boundary.

/**
 * Pure level choice.
 * @param {number} d distance from the camera to the item's bounds (m)
 * @param {number[]} thresholds ascending max distance per level
 * @param {number} current currently shown level (-1 = hidden)
 * @param {number} hysteresis metres a boundary must be crossed by to switch
 * @returns {number} level index, or -1 when beyond the last threshold
 */
export function selectLod(d, thresholds, current = -1, hysteresis = 15) {
  let level = thresholds.length;
  for (let i = 0; i < thresholds.length; i++) {
    if (d < thresholds[i]) { level = i; break; }
  }
  if (current >= 0 && current !== level) {
    // Moving to a coarser level: only once clearly past the current boundary.
    if (level > current && d < (thresholds[current] ?? Infinity) + hysteresis) level = current;
    // Moving to a finer level: only once clearly inside the finer boundary.
    else if (level < current && d > (thresholds[level] ?? Infinity) - hysteresis) level = current;
  }
  return level >= thresholds.length ? -1 : level;
}

/** LOD distances (m) per quality tier: [kit LOD0, kit LOD1, impostor]. */
export function lodDistances(quality) {
  const view = quality.viewDistance || 1200;
  const near = quality.lodNear || 220;
  return [near, near * 2.1, view * 1.1];
}

export class LodManager {
  constructor() {
    this.items = [];
    this.timer = 0;
    this.stats = { levels: [0, 0, 0, 0], hidden: 0 };
  }

  /**
   * @param {{x:number,z:number,r:number}} bounds
   * @param {(THREE.Object3D|null)[]} levels objects per level (null = nothing at that level)
   * @param {number[]} thresholds
   */
  add(bounds, levels, thresholds) {
    const it = { ...bounds, levels, thresholds, current: -2 };
    for (const o of levels) if (o) o.visible = false;
    this.items.push(it);
    return it;
  }

  /** Re-evaluate levels (throttled); `force` re-evaluates immediately (teleports). */
  update(dt, cam, force = false) {
    this.timer -= dt;
    if (!force && this.timer > 0) return;
    this.timer = 0.2;
    const st = this.stats;
    st.levels.fill(0);
    st.hidden = 0;
    for (const it of this.items) {
      const d = Math.max(0, Math.hypot(cam.x - it.x, cam.z - it.z) - it.r);
      const lv = selectLod(d, it.thresholds, force ? -1 : it.current, 15);
      if (lv !== it.current) {
        it.levels.forEach((o, i) => { if (o) o.visible = i === lv; });
        it.current = lv;
      }
      if (lv < 0) st.hidden++;
      else st.levels[lv]++;
    }
  }
}
