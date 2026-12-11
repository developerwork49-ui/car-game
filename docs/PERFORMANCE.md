# Performance (Solace Bay 1.1)

## How these numbers were measured — read this first

* Measured with `node scripts/shot.mjs` in **headless Chromium on SwiftShader**
  (software rendering) on a 4 GB ARM Chromebook, via `__game.perfReport()`
  (`renderer.info` after a rendered frame, LOD statistics, texture memory
  estimate). Scenario file: three camera positions per tier — a downtown
  intersection at street level, Coast Boulevard at 35 km/h, and an aerial view
  over downtown (worst case: most of the city in view).
* **Low and Medium draw calls, triangles, geometry counts and texture memory are real
  measurements** of what the game submits; they do not depend on the GPU.
* **Frame rate is NOT measured.** SwiftShader renders on the CPU and is 10–100×
  slower than a phone GPU; its fps says nothing about a phone. Real-device fps,
  thermals and battery are listed under "still needs a real phone" in the README.
* Triangle counts include the shadow pass on Medium/High, and the bloom/output
  passes on High (they add a few draw calls and almost no triangles).

## Per quality tier (Low / Medium measured, High estimated — TBD)

| Tier | Spot | Draw calls | Triangles | Kit chunks LOD0 / LOD1 / impostor | GPU texture memory* |
|---|---|---|---|---|---|
| Low | Downtown street | 103 | 262 k | 13 / 24 / 37 | 48 MB |
| Low | Coast Boulevard | 192 | 290 k | 9 / 11 / 36 | 48 MB |
| Low | Aerial (worst case) | 164 | 437 k | 11 / 17 / 43 | 48 MB |
| Medium | Downtown street | 115 | 336 k | 18 / 39 / 24 | 48 MB |
| Medium | Coast Boulevard | 216 | 388 k | 11 / 15 / 43 | 48 MB |
| Medium | Aerial (worst case) | 195 | 571 k | 18 / 25 / 36 | 48 MB |
| High | Downtown street | ~135 (est., TBD) | ~400 k (est., TBD) | TBD | ~60 MB (est., TBD) |
| High | Coast Boulevard | ~250 (est., TBD) | ~460 k (est., TBD) | TBD | ~60 MB (est., TBD) |
| High | Aerial (worst case) | ~235 (est., TBD) | ~690 k (est., TBD) | TBD | ~60 MB (est., TBD) |

**High-tier rows are estimates, not measurements (TBD).** They were
extrapolated from the Low → Medium step (+12–20 % draw calls, +20–30 %
triangles from the longer view distance and the shadow pass), plus ~10 draw
calls for the bloom and output passes, plus 2k ground textures (≈4× the 1k
ground set). Since this version `core/post.js` makes `renderer.info` count
every pass of a post-processed frame, so a later `__game.perfReport()` run on
High will give the real figures; replace these rows then.

\* Estimate for the formats a typical Android GPU receives from the Basis
transcoder (ETC1S → ETC2 RGB 4 bpp, UASTC → ASTC 4×4 8 bpp, +⅓ for mips),
covering surfaces, wall arrays, skies and model textures loaded at that point.
Uncompressed RGBA would be ~4–8× larger — that is why KTX2 is used.

Load time on the Chromebook (all steps, Low): ≈ 18–25 s, of which "Raising the
skyline" (placing and merging 851 kit buildings) was 12–15 s before the
typed-array baking change and ≈ 7 s after it.

## Budgets and targets

| Tier | Target | Resolution | Shadows | View distance | Textures | Post |
|---|---|---|---|---|---|---|
| Low | **30 fps floor** (budget 33 ms, dyn-res drops below 41 ms) | 0.55–1.0× device px | none | 1.0 km | 1k | none |
| Medium | **30 fps floor** | 0.6–1.35× | 1024² over ±60 m | 1.3 km | 1k | none (bloom optional) |
| High | **60 fps** on flagships (budget 16.7 ms) | 0.7–2.0× | 2048² over ±80 m | 1.7 km | 2k ground | bloom + 4× MSAA RT |

Dynamic resolution (`core/perf.js`) lowers render scale when the 1-second
average frame time exceeds 1.25× the tier budget and raises it below 0.9×.

Reference points for mid-range Android GPUs (Mali-G57/G68, Adreno 610/619
class) in WebGL: ~150–250 draw calls and 300–600 k triangles per frame are
typically sustainable at 30 fps at ~1× resolution. Low and Medium are inside
that envelope at street level; the aerial view is the worst case and only
occurs in photo mode / title shots.

## What keeps it inside budget

| Technique | Where |
|---|---|
| One draw call per 160 m chunk per LOD for all kit buildings (single material, wall/roof textures as a KTX2 texture array) | `world/kitBuildings.js` |
| Building LODs: full kit mesh (≤160/220/300 m) → simplified kit mesh (≤2.1×) → window-shaded box impostor to the haze, with hysteresis | `world/lod.js` |
| CC0 palms/trees/street lights only in the camera's chunk neighbourhood; 1.0 low-poly versions further out | `world/vegetation.js` |
| Traffic and parked cars use a simplified LOD1 (~1.1 k tris vs ~3 k) | `scripts/build-assets.mjs`, `vehicle/vehicleLibrary.js` |
| GPU-compressed KTX2 textures; meshopt-compressed, quantized GLBs | asset pipeline |
| Instancing for every repeated prop; frustum + distance culling | `world/props.js`, `world/culler.js` |
| Exponential haze hides the LOD transitions and lets impostors stand in to 1–1.7 km | `world/environment.js` |
| Single camera-following shadow cascade, texel-snapped | `world/environment.js` |
| Dynamic resolution with a per-tier fps target | `core/perf.js` |

## Not done (would help further)

* **Occlusion culling** (downtown canyons hide most chunks behind the first row of buildings).
* **True multi-cascade shadows** beyond ±60–90 m.
* **Impostor billboards for far trees** (the far tier still draws low-poly instanced trees).
* **Draw-call merging of prop chunks** across types (coast view is the draw-call peak: palms, lamps, umbrellas, traffic, beach props).
