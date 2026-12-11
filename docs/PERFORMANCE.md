# Performance (Solace Bay 1.3)

## How these numbers were measured: read this first

* Measured with `node scripts/shot.mjs` in **headless Chromium on SwiftShader**
  (software rendering) on a 4 GB ARM Chromebook, via `__game.perfReport()`
  (`renderer.info` after a rendered frame, LOD statistics, texture memory
  estimate) and `__game.memReport()` (geometry footprint, streaming state).
  Three camera positions per tier: a downtown street at noon, Coast Boulevard,
  and an aerial view over downtown (worst case: most of the city in view).
* **Draw calls, triangles, geometry counts, streamed geometry and texture
  memory are real measurements** of what the game submits; they do not depend
  on the GPU. Since 1.2, `renderer.info` counts every pass of a post-processed
  frame (scene + shadow + bloom + output on High).
* **Frame rate is NOT measured.** SwiftShader renders on the CPU and is 10–100×
  slower than a phone GPU; its fps says nothing about a phone. Real-device fps,
  thermals and battery are listed under "What still needs a real phone" in the
  README.
* CPU-side costs (JavaScript per frame, excluding GPU rasterisation) *are*
  representative: the Chromebook's ARM cores are in the same class as a
  mid-range phone's. They were measured with `__game.cpuProfile()` and per-system
  timers.

## Per quality tier (measured)

| Tier | Spot | Draw calls | Triangles | Kit chunks LOD0 / LOD1 / impostor | Building geometry GPU-resident | GPU texture memory* |
|---|---|---|---|---|---|---|
| Low | Downtown street | 133 | 248 k | 9 / 17 / 47 | 26.5 MB | 24 MB |
| Low | Coast Boulevard | 180 | 211 k | 5 / 14 / 47 | 20.8 MB | 24 MB |
| Low | Aerial (worst case) | 163 | 336 k | 4 / 13 / 51 | 16.4 MB | 24 MB |
| Medium | Downtown street | 145 | 330 k | 13 / 19 / 43 | 34.4 MB | 24 MB |
| Medium | Coast Boulevard | 194 | 222 k | 9 / 13 / 49 | 25.8 MB | 24 MB |
| Medium | Aerial (worst case) | 176 | 377 k | 7 / 15 / 51 | 22.5 MB | 24 MB |
| High | Downtown street | 239 | 617 k | 13 / 26 / 41 | 43.9 MB | 64 MB |
| High | Coast Boulevard | 268 | 350 k | 10 / 17 / 45 | 32.9 MB | 64 MB |
| High | Aerial (worst case) | 239 | 447 k | 7 / 16 / 50 | 29.9 MB | 64 MB |

Compared with 1.1 (Low/Medium measured then, High estimated): texture memory
halves (48 → 24 MB on Low/Medium) because buildings carry no textures, and
triangles drop at street level. High includes its shadow, bloom and output
passes. It sits at the upper end of the mid-range envelope below (~240–270
draw calls). Auto quality picks Medium on typical mid-range phones, and on High
dynamic resolution plus the Auto 30 fps cap absorb the rest. The extra High
draw calls over Medium are not from shadows (tightening the shadowed area
from ±80 to ±64 m changed them by one or two). High's prop, traffic and
draw-distance counts already match Medium's, so the remaining cost is a
target for occlusion culling (see the end of this page).

\* Estimate for the formats a typical Android GPU receives from the Basis
transcoder (ETC1S → ETC2 RGB 4 bpp, UASTC → ASTC 4×4 8 bpp, +⅓ for mips),
covering ground surfaces, skies and model textures loaded at that point. Since
1.2 buildings use no textures at all.

**Streamed building geometry:** detailed (LOD0/LOD1) building chunks stay on
the GPU only around the camera; the rest of the city is drawn with impostor
boxes. "Resident" is the GPU share of the 87 MB of building geometry at that
spot.

## What changed in 1.2 and why

The 1.1 High preset stuttered on phones. The causes found, and the fixes:

| Cause | Measured | Fix |
|---|---|---|
| Dynamic resolution see-saw: every step reallocates the canvas plus the MSAA and bloom buffers, and the controller oscillated between two scales every few seconds | — | `core/perf.js`: drop quickly, remember the scale that was too slow (back-off 30 s → 8 min), return to the last known-good scale, quantised 0.05 steps (unit-tested: ≤14 changes in 10 min on a device that is slow above 1.3×) |
| High aimed for 60 fps at up to 2× pixel ratio with 4× MSAA | — | High targets a steady **30 fps**: pixel ratio ≤ 1.6, 2× MSAA under the bloom, PCF (not PCF-soft) shadows |
| Uneven frame pacing between 35 and 50 fps | — | Frame-rate setting **Auto / 30 / 60**: Auto caps at an even 30 fps after 3 s below 48 fps |
| Minimap redrawn by rotating the whole 1200×900 city image; small canvases are rasterised on the CPU | HUD update 19 ms avg / 228 ms peak per frame (High, before) | Blit only the visible map region, at 15 Hz; the RPM arc is repainted only when it moves |
| Environment-map re-bake (PMREM) every ~9 s as the sun moves, continuously while rain fades | ~50 ms per re-bake | At most every 12 s |
| Building chunks uploaded to the GPU the first time they come into view, mid-drive, and never freed | 132 MB of building geometry, all of it eventually GPU-resident | **Chunk streaming** (`world/streamer.js`): prefetch one chunk per frame ahead of visibility, evict behind; compact vertex format (43 → 28 B, 132 → 87 MB) |
| Full-detail buildings far away | High LOD0 out to 300 m | Detailed buildings ≤ 110 / 140 / 170 m (Low/Medium/High), simplified to ~2.1×, impostors beyond |
| Skid marks re-uploaded the whole ring buffer per segment | — | Upload only the new segment |
| Building shader: 3 texture-array samples + normal mapping per pixel | — | Clean stylised buildings sample **no textures** |

High, downtown (headless): draw calls **251 → 226**, triangles **912 k → 782 k**
from streaming and LOD alone, before the shader change.

CPU per frame on High after 1.2 (Chromebook, excluding GPU rasterisation, 26 frames right after a teleport): the JavaScript total averaged 25 ms. That average includes one-time costs: the cold first minimap draw (0.24 s, now moved to the loading screen) and chunk uploads after the teleport. Per system: player physics 1.3 ms, traffic 1.2 ms (+1.6 ms instance upload), HUD **~1.9 ms** without the cold draw (was 19 ms), car effects 0.3 ms average / 4 ms peak (was 42 ms peak), LOD + culling + streaming < 0.3 ms, env-map 0.03 ms average.

## Track modes (1.3)

While a track mode runs, the city is hidden and its systems are paused, so
the modes are far lighter than the city. Measured on High (headless, same
method):

| Mode | Draw calls | Triangles | Notes |
|---|---|---|---|
| Endless Highway (70 % traffic) | 186 | 116 k | ≤ 12 chunks (~1.9 km) of road exist at once; floating origin every 1.8 km |
| Offroad Track | 114 | 91 k | terrain in 150 m tiles (frustum-culled), instanced rocks and pines |
| Drift Cuts | 95 | 92 k | ~730 tyre stacks in one instanced draw call |
| Speed Test | 104 | 13 k | |

CPU, Chromebook, Node: a whole highway chunk costs ~3.9 ms median (7.4 ms
max). It is built in five parts on five frames, so no frame pays for a whole
chunk. The highway traffic step (34 cars) takes ~0.03–0.5 ms. Off-road
ground queries (`heightAt`) take ~18 µs each, using a spatial grid over the path
samples.

## Budgets and targets

| Tier | Target | Resolution | Shadows | Detailed buildings | View distance | Textures | Post |
|---|---|---|---|---|---|---|---|
| Low | **30 fps** (budget 33 ms) | 0.55–1.0× device px | none | ≤ 110 m | 1.0 km | 1k | none |
| Medium | **30 fps** | 0.6–1.35× | 1024² over ±60 m | ≤ 140 m | 1.3 km | 1k | none (bloom optional) |
| High | **steady 30 fps on mid-range** (60 where the device allows) | 0.75–1.6× | 2048² over ±80 m | ≤ 170 m | 1.5 km | 2k ground | bloom + 2× MSAA |

Reference points for mid-range Android GPUs (Mali-G57/G68, Adreno 610/619
class) in WebGL: ~150–250 draw calls and 300–600 k triangles per frame are
typically sustainable at 30 fps at ~1× resolution.

## What keeps it inside budget

| Technique | Where |
|---|---|
| One draw call per 160 m chunk per LOD for all kit buildings (one material, colours in the vertices, no textures) | `world/kitBuildings.js` |
| Chunk streaming of detailed building geometry (prefetch + evict, one upload per frame) | `world/streamer.js` |
| Building LODs with hysteresis: full kit mesh → simplified kit mesh → coloured box impostor to the haze | `world/lod.js` |
| CC0 palms/trees/street lights only in the camera's chunk neighbourhood; low-poly versions further out | `world/vegetation.js` |
| Traffic and parked cars use a simplified LOD1; at most 6 per type within 45 m use the full model | `traffic/traffic.js` |
| GPU-compressed KTX2 textures; meshopt-compressed, quantized GLBs | asset pipeline |
| Instancing for every repeated prop; frustum + distance culling | `world/props.js`, `world/culler.js` |
| Exponential haze hides LOD transitions | `world/environment.js` |
| Single camera-following shadow cascade, texel-snapped | `world/environment.js` |
| Dynamic resolution with failure memory, Auto 30 fps frame cap | `core/perf.js` |

## Not done (would help further)

* **Occlusion culling** (downtown canyons hide most chunks behind the first row of buildings).
* **Impostor billboards for far trees.**
* **Draw-call merging of prop chunks** across types (the coast view is the draw-call peak).
* **On-device profiling** (GPU timer queries via `EXT_disjoint_timer_query_webgl2`) to tune the tiers per GPU family.
