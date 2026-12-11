# Solace Bay: design & technical direction

This document records the decisions behind the game: what was built, why, what was deliberately left out, and where to go next.

## 1. Identity

**Solace Bay** is a fictional Pacific-coast city in a permanent cycle of golden hours. The fantasy is *the drive itself*: a beautiful, living place where simply cruising feels good, plus light structure for players who want goals.

- **Tone:** calm, warm, cinematic. There is no violence. Pedestrians leap out of the way, crashes are physical but never gory, and driving into the sea gets you a tow instead of a death screen.
- **Signature moments:**
  - push-button engine start, with a starter-motor crank and an exhaust puff
  - the sun setting over the ocean on Coast Boulevard
  - the glass towers catching the sunset
  - the Ferris wheel's chasing lights at night
  - the "SOLACE BAY" letters on the hills
  - rain sheeting over the downtown canyon
- **Originality:** every name, place and brand is original. Since 1.1 the cars, buildings, trees, street lights, skies and ground textures are **CC0 assets** (Quaternius, Kenney, Poly Haven — see `docs/ASSET_REPORT.md`); nothing comes from GTA or any commercial game. The references (GTA V's sense of place and Dr. Driving's precise, approachable handling) shaped the *feel*, not the content.

## 2. Pillars → features

| Pillar | How it shows up |
|---|---|
| **Driving feels excellent** | Custom tyre-model physics; distinct handling per car; speed-sensitive steering for touch; low-speed kinematic blending for precise parking; suspension pitch and roll; curb bumps; procedural engine sound tied to RPM and load |
| **The city is alive** | Lane-following AI traffic with signals; pedestrians; gulls, boats, a ferry, a plane; day–night cycle; rain showers with thunder; lit windows and streetlights at night; honking when blocked |
| **Exploring is its own reward** | 9 districts with distinct architecture; 12 postcard spots; 6 speed traps; drift and near-miss rewards; landmarks to steer by; photo mode |
| **Light, satisfying structure** | 4 job types (Taxi, Parcel Rush, Precision Park, Street Sprint) with medals and tips; cash → 6 cars + paint |
| **Runs on ordinary phones** | KTX2 GPU-compressed textures, meshopt geometry, chunk LODs + impostors, instancing, dynamic resolution with a 30 fps floor, quality presets |

## 3. The key technical decision: procedural web tech instead of a big engine

The brief combined GTA-like ambition with mobile limits and a 4 GB development machine. Options considered:

| Option | Verdict |
|---|---|
| Unity / Unreal | Best tooling for art-heavy games. The editor needs 8–16 GB of RAM and large x86 SDKs, so it can't run on this Chromebook. GTA-style fidelity also needs a large art team and multi-GB downloads. **Rejected for this context.** |
| Godot 4 | Lighter and runs on ARM. Still needs a GPU-capable editor session and an art pipeline, and Android export templates plus a Gradle build add up to ~1–2 GB. **Viable later.** |
| **Three.js + procedural generation + native WebView shell** | Everything is code, so it builds and tests headlessly on 2.8 GB of RAM. The whole city is generated from a seed. The APK is ~265 KB. The WebView's GPU path is Chrome's, so performance is good on mid-range phones. **Chosen.** |

The trade-off is honest. A procedural, stylised city can't match GTA V's hand-authored detail, and no game in a ~265 KB download can. The target instead is a **cohesive art direction**: stylised low-poly geometry with strong lighting, atmosphere and colour (golden hour, fog, reflections, emissive night lights). That gives "premium and atmospheric" without photorealism, and it holds up on cheap hardware.

### Gradle-free Android build

The Android Gradle Plugin needs 1.5–2 GB of RAM, and its `aapt2` binary is x86_64-only, so it can't run on an ARM Chromebook. `scripts/build-apk.sh` calls the SDK tools directly: aapt → javac → d8 → aapt → zipalign → apksigner. It runs locally on ARM (Debian packages) and in GitHub Actions (stock SDK). GitHub Actions also serves as the cloud build: every push to `main` produces the APK as an artifact.

## 3b. Visual direction since 1.1: "stylised-real"

Player feedback on 1.0: cars looked like boxes, buildings like cardboard, the
world faded out a few hundred metres away, and the steering wheel barely
turned. 1.1 answers each point:

| Feedback | 1.1 answer |
|---|---|
| Box cars | Quaternius CC0 car models (sedans, hatch, SUV, pickup, sports, taxi, police, truck) with separate steerable wheels, creased smooth normals, clear-coat paint (High), reflective glass, emissive lamps; a rebuilt cockpit (dashboard, live gauges, wheel + column, seats, door cards, console, mirrors). |
| Cardboard buildings | Kenney City Kit / Suburban + Quaternius kit meshes on every lot (851 placements), turned to face the street, wearing **photo-scanned PBR** walls/roofs from a KTX2 texture array (plaster, brick, facade tiles, concrete, corrugated iron, roof tiles), reflective glazing, lit offices at night. |
| No draw distance | Poly Haven HDRI skies blended through the day; exponential haze tinted from the HDRI horizon; view distance 1.0 / 1.3 / 1.7 km (was 0.54–0.9); building impostors never vanish before the haze. |
| Steering | `vehicle/steering.js`: 35–40° wheel lock, ±450° steering wheel, speed-sensitive taper, gamepad support (see §4). |

**Why "stylised-real" and not photoreal:** the only freely usable (CC0) car and
building models are low/mid-poly. Realism therefore comes from *materials and
light* — scanned PBR surfaces, HDRI image-based lighting, reflections, haze —
on clean, believable silhouettes. That is also what a mid-range phone can draw
at 30 fps.

**Why it runs on a mid-tier phone:**

* All kit buildings in a 160 m chunk are merged into **one mesh and one
  material** per LOD (the wall/roof/trim textures are layers of one KTX2 texture
  array) → one draw call per chunk.
* LOD0 kit mesh ≤ 160–300 m, LOD1 simplified kit mesh to ~2×, then the 1.0
  window-shaded boxes as **impostors** out to the haze. Trees, palms and street
  lights use CC0 meshes only in the camera's neighbourhood (chunk LOD) and the
  1.0 low-poly meshes beyond. Traffic and parked cars use a simplified LOD1.
* Textures are **KTX2/Basis**: transcoded on the device to ASTC/ETC2, they stay
  compressed in GPU memory (≈ 4–8 bpp instead of 32).
* Dynamic resolution targets 30 fps on Low/Medium and 60 fps on High.
* Measured numbers per tier are in `docs/PERFORMANCE.md`.

**APK size:** the brief suggested 0.7–1.2 GB. The 1.1 APK carries every asset
that visibly improves the game (≈ 145 MB of processed art; 74 MB since 1.2 dropped the building wall scans). We did not pad it:
on a mid-range phone every byte of texture must also fit in GPU memory, and a
1 GB WebView asset load would hurt start-up and stability. Where more data
*would* help (8k skies, 4k building scans, more car models with interiors) is
listed in the roadmap.

## 3c. 1.2 (Phase 1): clean stylised, instant controls, steady 30 fps

Feedback on 1.1: a one-second delay on the accelerator, stutter on High,
buildings that still read as "cardboard boxes", messy textures, boxy cars.
1.2 Phase 1 changes direction from "stylised-real" to **clean stylised**:
smooth colour, crisp geometry and good light instead of photo scans.

| Feedback | 1.2 answer |
|---|---|
| Throttle delay | The GAS pedal is live during engine start and pressing it starts the engine (crank cut from ~1 s to ~0.4 s). A car stopped in a high gear drops straight to first (no per-gear shift pauses). The main loop stays real-time down to ~13 fps (no slow motion on slow frames). Tested: every car moves >4 km/h within 0.3 s, also after a crash stop. |
| Stutter on High | Chunk streaming (`world/streamer.js`): detailed building chunks are uploaded a prefetch band before they can be seen, one per frame, and evicted from GPU memory behind the player. Aggressive LOD (detailed buildings ≤110/140/170 m). High targets a steady 30 fps (pixel ratio ≤1.6, 2× MSAA, PCF shadows). Dynamic resolution no longer see-saws, and an Auto frame cap holds an even 30 fps when 60 isn't reachable. The minimap blit (~19 ms/frame in a software canvas) and the env-map re-bake (every ~9 s) were the CPU spikes and are fixed. |
| Cardboard buildings, messy textures | Buildings drop the photo-scanned wall arrays: clean per-building palettes (stone, pastel, terracotta, glass greys), framed window grids with slab lines, soft street-level occlusion. The shader samples no textures at all. Far impostors share the palette. |
| Roads | Clean PBR: the scans keep their fine grain, normal and roughness detail, but colour and blotches are replaced by a clean base (dark neutral asphalt, light paving, green lawns), and a second large-scale sample hides tiling. Lane markings stay crisp. |
| Boxy cars | Traffic near the camera now uses the full-detail models (the simplified LOD1 lost its normals and looked faceted). Ten distinct CC0 car bodies; the flagship gets its own aero kit and clear-coat on every preset. |

**Reference vs. recreation:** "clean and smooth like popular mobile driving
games" describes a general look (flat colour, readable shapes, uncluttered
streets), not any specific game's art. Everything in Solace Bay remains
original or CC0.

## 3d. 1.3 (Phase 2): the track modes

Each dashboard track mode is a separate little world (`src/modes/`). It
replaces the city while it runs: the city's scene objects are hidden, and its
traffic, LOD, culling and streaming are paused. The player car is handed the
mode's ground (`heightAt`, `typeAt`, `jumps`, `roughness`, `suspension`) and
collision, and goes back to its exact city spot afterwards. A mode supplies
`build / start / update / panel / result`. The game adds the lobby, countdown
hold, HUD panel, pause menu, results and records around it.

| Mode | World | Scoring |
|---|---|---|
| Endless Highway | Centre line from smooth curvature/elevation functions of distance, integrated forward forever; 160 m scenery chunks streamed ahead (one part per frame) and disposed behind; floating origin every 1.8 km | Distance × speed factor + near misses > 90 km/h (combo ≤ ×4); 3 heavy crashes end the run |
| Offroad Track | Catmull-Rom loop over value-noise hills; road height = terrain smoothed along the path, flattened for 3 kicker jumps, plus whoops | 2 laps, 7 ordered checkpoints, medals; off-course resets to the last checkpoint |
| Drift Cuts | Wide circuit with tyre-wall barriers (collision circles) and kerbs | `DriftScorer`: points ∝ speed × slip angle, multiplier +1 per 2.5 s of continuous sliding (≤ ×8), 1.5 s to link drifts, wall hits lose the drift |
| Speed Test | 3 km runway, arrester bed, tyre wall | Top speed before the runway ends; 0–100/200/300 splits |

**Jumps** are real: on ground with ramps, the car carries the vertical speed
the slope gives it (measured behind the car, so curb steps never count). When
the ground falls away faster than a ballistic arc, the car flies with no tyre
grip until it lands. **Mission routes** (sprints, deliveries) get stunt ramps
on long straights in the right-hand lane, and nitro canisters along the GPS
route. Traffic rolls over the ramps.

## 4. Systems overview

- **World generation** (`world/layout.js`, `cityPlan.js`): a road graph with avenues and streets is subdivided into blocks. Blocks are split into lots by recursive BSP. Each district has its own building grammar: downtown podium-and-tower setbacks, midtown brick and office mid-rises, pitched-roof houses, warehouses and container yards, pastel hotels. The output is pure data, shared by the renderer, physics, AI, map and tests.
- **Assets** (`assets/assets.js`, `scripts/*assets*.mjs`): manifest → pinned download → glTF-Transform/meshopt + toktx/KTX2 → `catalog.json`. Runtime loading is fault tolerant: any failed asset is logged and the 1.0 procedural version is used instead.
- **Rendering** (`world/*.js`):
  - Kit buildings (`kitBuildings.js`) merged per 160 m chunk, texture-array PBR material, LOD via `lod.js` (hysteresis, unit-tested). The 1.0 facade-shader boxes are the far impostor tier.
  - HDRI sky (`skyHdri.js`): two panoramas blended by game hour (+ overcast in rain), rotated so the HDRI sun matches the game sun; the same blend feeds fog colour, hemisphere light and the PMREM environment map (`envmap.js`).
  - PBR ground (`surfaces.js`): asphalt, pavers, grass, sand, concrete.
  - Vegetation and street lights (`vegetation.js`): instanced CC0 meshes near the camera.
  - One shadow-casting light follows the player (single cascade covering ±60–90 m; none on Low).
  - Optional post (`core/post.js`): half-res bloom + ACES OutputPass (default on High).
- **Vehicle physics** (`vehicle/physics.js`):
  - a dynamic bicycle model with Pacejka-style tyre curves and longitudinal load transfer
  - traction-limited drive with combined slip, so power oversteer works for RWD cars
  - ABS-style braking, a handbrake that drops rear grip, an auto gearbox with clutch slip and shift cuts, and arcade reverse
  - fixed 120 Hz sub-steps, with SAT collisions and impulse response
- **Traffic** (`traffic/*.js`):
  - a lane graph with Bézier turn connectors
  - two-phase signals with green-wave offsets
  - Intelligent Driver Model car-following with corridor obstacle detection
  - deadlock breaking, spawning and despawning around the player
  - physical knock-on when hit
- **Audio** (`audio/*.js`):
  - The engine is a generated firing-pulse waveform per cylinder layout, played back at an RPM-proportional rate with load-dependent filtering. It has a sub-bass layer, a rev limiter, shift cuts and lift-off crackle.
  - Plus tyre squeal, wind, surface rumble, impacts, ambience, weather, and a generative two-station radio.
- **Gameplay** (`gameplay/*.js`): a job state machine, A* GPS, postcards, speed traps and style scoring.

## 5. Performance budget (mobile) — 1.0 numbers; see docs/PERFORMANCE.md for 1.2

| Item | Budget / approach |
|---|---|
| Draw calls | ~60–110 in the city (merged chunks + instancing) |
| Triangles | ~100–130k visible (traffic LOD, simplified palms and lamps, distance culling) |
| Shadows | One 1024/2048 directional map over ±60–80 m (none on Low) |
| Resolution | Dynamic, from 0.55× to 2× of device pixels |
| Textures | 4 tiny canvas textures plus the PMREM env map; facades need none |
| Download | ≈ 250 KB APK; ≈ 700 KB minified JS |

Quality presets (Low / Medium / High) are picked from `deviceMemory` and core count. They can be changed in Settings.

## 6. What was deliberately left out (and why)

- **Walking on foot / entering buildings:** this needs character animation, an interaction system and interiors, which would multiply scope. Instead, getting into the car is staged as a moment: door sound, then push-to-start.
- **Weapons, police and violence:** they don't fit the calm identity, and they bring rating and store-policy issues.
- **Photoreal assets:** these conflict directly with the mid-range hardware goal; 1.1 uses CC0 kit meshes with scanned PBR materials instead (§3b).
- **Occlusion culling:** not implemented (frustum + distance + LOD only). Downtown street canyons would benefit; a baked block-visibility table is the next step.
- **Cascaded shadow maps:** a single camera-following cascade (±60–90 m) is used; three.js' CSM needs per-material patching that conflicts with the custom building/foliage shaders.
- **SSAO / planar wet-road reflections:** too expensive for the 30 fps floor; rain uses the 1.0 wet-sheen overlay.
- **Multiplayer:** it needs servers and a backend. Out of scope for an offline first version.

## 7. Testing

- `npm test` covers:
  - physics per car: acceleration, braking, stability, reverse and handbrake slides
  - world invariants: connectivity, determinism, no buildings on roads, surface raster
  - lane-graph validity, right-hand driving and signal safety
  - GPS routing and the job state machines
  - a 3-minute traffic soak test (no deadlocks or NaNs)
  - a full bundle compile
- `scripts/shot.mjs` drives the real game in headless Chromium (SwiftShader). It runs scripted scenarios and saves screenshots plus draw-call and triangle stats. `MOBILE=1` emulates a touch phone, and `SETTINGS='{"quality":"low"}'` forces presets.

## 8. Roadmap (next steps, in priority order)

0. **Done in 1.3:** the four track modes (§3d). Next for them: online
   leaderboards, more off-road and drift layouts, and highway weather/night
   variants with oncoming carriageways.
1. **Playtest on real devices.** Tune steering sensitivity (±450° wheel), camera lag and audio mix by feel; verify thermal behaviour and the 30 fps floor on a mid-range phone.
2. **Assets that would justify a larger download:** CC-BY or commissioned car models with modelled interiors; higher-poly hero buildings for landmarks; 8k HDRI skies on High; 2k building texture arrays on High.
3. **More hand-placed roads:** Ridge Drive (a spline road with elevation, terrain carved to fit, guard rails and slope physics) is the template. Next could be a coastal cliff road east, a tunnel and a freeway loop with traffic on spline lanes.
4. **Car damage visuals** (dents and scuffs via vertex displacement) and a repair shop.
5. **More job variety:** VIP limo (comfort plus timing), tow-truck missions, valet parking (Dr. Driving homage).
6. **Release signing** with a private keystore kept in GitHub Secrets, plus an AAB for the Play Store (requires Gradle, so build in CI).
7. **Optional Capacitor/TWA wrapper** if store requirements outgrow the minimal shell.
