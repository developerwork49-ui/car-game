# Solace Bay

An original open-world driving game for Android phones. You drive freely through a living coastal city at golden hour. It aims for the freedom and atmosphere of big open-world games, and keeps the precise, satisfying car handling of mobile driving games.

**Version 1.3** adds the four track modes behind the dashboard:

- **Endless Highway:** a procedural four-lane motorway that never ends. It streams in chunks around you, and a lobby slider sets traffic density (0–100%). You earn cash for distance (more the faster you go) and for near misses above 90 km/h, with a combo of up to ×4. Three heavy crashes end the run.
- **Offroad Track:** two laps of a 1.9 km dirt loop through the hills, with 7 checkpoints, a timer and medals. It has kicker jumps and whoops. Dirt has less grip and more drag, the suspension bounces, and the tyres throw dust.
- **Drift Cuts:** a wide circuit of hairpins and a chicane lined with tyre walls. Sessions last 90 seconds. A combo multiplier (up to ×8) grows the longer you keep sliding, and your score pays out as cash.
- **Speed Test:** a 3 km airstrip with start lights. Reach your highest top speed before the runway ends. 0–100, 0–200 and 0–300 km/h are timed, and the results screen shows a speedometer.
- **Arcade missions:** street sprints and deliveries get stunt ramps on long straights and nitro canisters along the route. Every jump pays for air time and tops up the nitro.

**Version 1.2** (Phase 1 of the 1.2 upgrade) was about feel and speed:

- **Instant throttle.** The pedals work as soon as you tap Start: GAS starts the engine. A car stopped in a high gear drops straight into first, and the game no longer goes into slow motion when the frame rate dips.
- **Smooth on High.** The city streams in chunks (detailed buildings are kept in GPU memory only near you) and uses more aggressive levels of detail. The High preset targets a steady 30 fps, and resolution steps no longer see-saw.
- **A clean, stylised city.** Buildings have smooth colours with crisp framed windows instead of photo textures. Roads are dark, clean PBR asphalt with sharp lane markings. Traffic near you uses the full-detail car models.
- **10 cars**, led by the **Apex V12** flagship (400 km/h, its own hybrid-V12 sound). Missions now pay enough to buy every car in about an hour.
- **Nitro** with flames, speed lines and sound. **Wheel rotation** setting (90–900°). A **dashboard** with six game modes.

Since 1.1 every model, sky and ground texture is a **CC0 asset** (Quaternius, Kenney, Poly Haven); sound and music are generated in code. Sources and licences: [docs/ASSET_REPORT.md](docs/ASSET_REPORT.md).

> **Status:** tested headlessly (software rendering) and with unit tests. **Not yet play-tested on a real phone** — see [What still needs a real phone](#what-still-needs-a-real-phone).

| | |
|---|---|
| ![Dashboard with six game modes](docs/screenshots/01-dashboard.jpg) | ![Apex V12 in the garage](docs/screenshots/02-apex-garage.jpg) |
| ![Downtown at noon](docs/screenshots/03-downtown-noon.jpg) | ![Coast Boulevard at golden hour](docs/screenshots/04-coast-golden.jpg) |
| ![Nitro: flames and speed lines](docs/screenshots/05-nitro.jpg) | ![Downtown at night](docs/screenshots/06-downtown-night.jpg) |
| ![The city from above](docs/screenshots/07-aerial.jpg) | ![Meridian Avenue](docs/screenshots/08-meridian.jpg) |
| ![Endless Highway](docs/screenshots/10-highway.jpg) | ![Offroad Track: jump](docs/screenshots/11-offroad-jump.jpg) |
| ![Drift Cuts](docs/screenshots/12-drift.jpg) | ![Speed Test result](docs/screenshots/13-speed-result.jpg) |
| ![Highway lobby: traffic density](docs/screenshots/09-lobby.jpg) | |

*Captured from the real game (1.2/1.3) in headless Chromium with software rendering (SwiftShader) on High and Medium. Real GPUs render it smoother and sharper.*

## What's in the game

| | |
|---|---|
| **City** | About 1.6 × 1.1 km of procedurally generated city in nine districts: Downtown towers, Midtown, the Hillcrest and Eastside neighbourhoods, Greenway Park, the Foundry District, Old Harbor with container yards and gantry cranes, the Sunset Strip and Sunset Beach. A full day–night cycle covers sunrise, noon, golden hour and a night of lit windows, streetlights and headlights. Rain showers bring wet roads and thunder. Landmarks include a Ferris wheel on the beach, a "SOLACE BAY" sign on the hills and a lighthouse across the bay. **Ridge Drive** is a hairpin mountain road climbing 92 m to the Solace Overlook, with a view over the whole city. |
| **Living world** | AI traffic that keeps its lane, obeys the 103 signalised intersections, follows the car ahead and honks when you block it. Pedestrians walk the sidewalks and leap clear of reckless drivers, so nobody ever gets hurt. Gulls, sailboats, a harbour ferry and passing planes. Birdsong by day, crickets at night, waves at the beach. |
| **Driving** | A real vehicle-dynamics model: non-linear tyre curves, weight transfer, traction-limited drive, automatic gearbox with clutch slip, ABS, handbrake slides and precise low-speed parking. Curbs, grass and sand each change grip and give a bump. |
| **Ten cars** | **Apex V12**, the flagship hypercar and your main car: AWD, 0–100 km/h in 2.5 s, limited to 400 km/h, with a carbon aero kit and its own hybrid-V12 voice. Then Pip (hatch), Marlin (sedan), Ridgeback (pickup), Volt S (electric SUV), Interceptor (pursuit special), Bruiser (muscle V8), Raider (armoured off-road truck), Havoc (rally/drift build) and Vesper GT (sports). Each car has its own model, class, physics and synthesised engine sound. |
| **Nitro** | NITRO button (Shift on keyboard): a 4-second tank that refills over time and from drifts and near misses. It fires exhaust flames, speed lines, a wider field of view and a burner roar. |
| **Game modes** | The dashboard has six modes. **Highway, Offroad Track, Drift Cuts and Speed Test** each have a lobby (with records and the car you'll drive), their own track and scoring, and a results screen. **Parking** sends the GPS to a precision-parking lot. **Mission** opens the job board, where sprints and deliveries now come with stunt ramps and nitro canisters. |
| **Jobs** | Taxi fares with a passenger comfort meter and comments, Parcel Rush deliveries against the clock, Precision Parking in packed lots, and Street Sprints with medals. |
| **Free roam** | 12 postcard spots to discover, 6 speed traps with personal records, a timed Hill Climb up Ridge Drive with medals, plus drift and near-miss rewards. A garage lets you buy cars and pick paint colours. Missions pay enough to buy all 10 cars in about an hour of play. Photo mode adds an orbit camera with time-of-day and weather controls. |
| **Presentation** | Rotating minimap with GPS routing, a full city map with tap-to-set waypoints, engine start (button or just press GAS), a draggable steering wheel with adjustable rotation, or buttons, or tilt, five camera modes (chase, near, cockpit with live gauges, bumper, cinematic), a three-station generative in-car radio and a cinematic title sequence. |

## Controls

**Touch:** drag the steering wheel (Settings → Wheel rotation sets how far it turns). Use the GAS and BRAKE pedals; holding BRAKE at a standstill reverses. Hold NITRO (above GAS) to boost. The HAND BRAKE button handles slides. Side buttons cover horn, camera, radio and lights. Tap the minimap to open the map.

**Keyboard:**

| Key | Action |
|---|---|
| W A S D / arrows | Drive and steer |
| Space | Handbrake |
| Shift / N | Nitro |
| C | Camera |
| H | Horn |
| R | Radio |
| L | Lights |
| B | Look back |
| M | Map |
| J | Jobs |
| T | Recover the car |
| Esc | Pause |
| Enter | Start the engine |

See [docs/DESIGN.md](docs/DESIGN.md) for the design rationale, the performance budget and the roadmap.

## Architecture

```
src/
  main.js             game state machine + main loop
  config.js           quality presets (low / medium / high) and constants
  core/               seeded RNG, input, save, perf (dynamic resolution + frame pacing), geometry builder
  world/              layout (road graph, districts), cityPlan (buildings/props), ground raster,
                      collision grid, environment (sky, day-night, ocean, hills), roads, buildings
                      (facade shader), props (instanced), hillroad + ridgeMesh (Ridge Drive),
                      life (gulls, boats, Ferris wheel, sign), weather, env map, distance culler,
                      kitBuildings (CC0 buildings, clean palettes), lod (LOD manager),
                      streamer (GPU chunk streaming), skyHdri (HDRI day cycle),
                      surfaces (clean PBR ground), vegetation (CC0 trees/lights)
  camera/             chase / cockpit / cinematic rig, title sequence
  assets/             runtime asset loader (GLTF + KTX2 + meshopt, logged fallbacks)
  vehicle/            specs, physics, steering (lock/taper/±450° wheel), CC0 car rigs (carAsset,
                      vehicleLibrary), cockpit interior, player car, effects
  traffic/            lane graph + signals, AI traffic (IDM), pedestrians, signal hardware
  audio/              procedural engine/SFX/ambience, generative radio
  modes/              track modes: highway (endless, streamed), offroad, drift, speedtest; track.js
                      (paths, ribbons, terrain, barriers, gates); mode base class and registry
  gameplay/           jobs, economy (pay/prices model), nitro, nitro pickups, stunt ramps, mission
                      extras, GPS routing (A*), postcards, speed traps,
                      hill climb, style scoring, markers
  ui/                 HUD, touch controls (wheel, pedals, nitro), menus (dashboard, garage, settings), minimap
android/              ~150-line Java WebView shell (fullscreen, haptics, lifecycle, back button)
scripts/              build-web.mjs (esbuild), build-apk.sh (Gradle-free APK), shot.mjs (headless screenshots),
                      fetch-assets / build-assets / assets-mirror / asset-report (art pipeline)
assets/               lock.json (pinned sources) + mirror.json; raw/ and build/ are generated, not in git
tests/                node:test unit + soak tests (physics, world, lanes, routing, jobs, traffic flow)
```

### Art pipeline (no Blender, no Gradle)

```bash
npm run assets       # = fetch-assets (CC0 sources, SHA-256 pinned in assets/lock.json)
                     #   + build-assets (glTF-Transform/meshopt LODs, toktx KTX2 textures,
                     #     HDR -> sky panoramas + env maps, catalog.json)
node scripts/asset-report.mjs              # regenerate docs/ASSET_REPORT.md
node scripts/assets-mirror.mjs restore     # or: fetch the processed assets from the release mirror
```

`build-assets` needs `toktx` from [KTX-Software](https://github.com/KhronosGroup/KTX-Software/releases) (arm64 and x86-64 builds exist). Binary art is **not committed to git**: the sources are pinned by URL and SHA-256, and the processed set is mirrored as a GitHub Release file (`assets-v1`) whose SHA-256 is pinned in `assets/mirror.json`. CI uses the mirror because one source CDN rejects datacenter IPs. No Git LFS (its 1 GB/month free bandwidth would break clones and CI).

### Why this stack

- **Three.js + procedural generation** gives a tiny download and runs on mid-range phones. It also lets the whole project build on a 4 GB Chromebook. Unity or Unreal would need gigabytes of editor and SDK.
- **A custom vehicle model** instead of a general physics engine gives full control over handling feel, and it's unit-testable.
- **Mobile performance techniques:**
  - geometry merged per chunk, with GPU instancing for every repeated object
  - distance and frustum culling
  - a single shadow-casting light that follows the player
  - KTX2/Basis textures that stay compressed on the GPU; meshopt-compressed GLBs
  - LOD chunks with box impostors to the horizon; CC0 vegetation only near the camera
  - dynamic resolution scaling
  - three quality presets, picked automatically

## Performance

Draw calls and triangles per frame, read from `renderer.info` in headless Chromium (details, method and what changed: [docs/PERFORMANCE.md](docs/PERFORMANCE.md)). These are what the game submits to the GPU, not frame rates.

| Tier | Downtown street | Coast Boulevard | Aerial (worst case) | GPU textures* | Target |
|---|---|---|---|---|---|
| Low | 133 calls / 248 k tris | 180 / 211 k | 163 / 336 k | 24 MB | 30 fps |
| Medium | 145 / 330 k | 194 / 222 k | 176 / 377 k | 24 MB | 30 fps |
| High | 239 / 617 k | 268 / 350 k | 239 / 447 k | 64 MB | steady 30 fps (60 where possible) |

\* Estimate for ETC2/ASTC as transcoded on Android. Detailed building geometry streams in and out: 16–44 MB of the 87 MB is GPU-resident at any spot. Low and Medium sit well inside the ~150–250 draw calls and 300–600 k triangles that mid-range Android GPUs typically sustain at 30 fps; High is at the upper end, and Auto picks Medium on most mid-range phones. The runtime asset set is 74 MB.

Track modes are lighter than the city, because the city is hidden while they run. On High: Endless Highway 186 draw calls / 116 k triangles, Offroad Track 114 / 91 k, Drift Cuts 95 / 92 k, Speed Test 104 / 13 k. The highway never holds more than ~12 chunks (1.9 km) of road; each new 160 m chunk is built over five frames (~4 ms in total on the Chromebook).

Car models (all Quaternius, CC0): Apex V12 = wedge supercar body plus the game's own carbon aero kit, Pip = compact car, Marlin = sedan, Ridgeback = pickup truck, Volt S = SUV, Interceptor = police car (light bar kept), Bruiser = striped muscle car, Raider = armoured pickup, Havoc = armoured sports car, Vesper GT = sports coupe.

## What still needs a real phone

Everything below was **not** verified, because no Android device was available — only headless Chromium with software rendering:

- **Throttle feel.** In code, the pedal-to-physics path is now a single frame, and every car moves more than 4 km/h within 0.3 s (unit-tested). The remaining latency of a real touchscreen plus WebView audio has not been felt.
- **Frame rate and thermals on High.** Draw calls, triangles, streamed geometry and texture memory are measured for all three tiers ([docs/PERFORMANCE.md](docs/PERFORMANCE.md)). Actual fps, the 30 fps target on High, heat and battery have not been measured on a mid-range phone.
- **Steering feel.** The touch wheel's rotation (now adjustable, 90–900°) and the speed taper are unit-tested, including stability at 400 km/h, but not felt on a touchscreen.
- **Nitro feel and the Apex at 400 km/h** in the city's streets and on the highway.
- **Track mode balance.** Highway traffic and near-miss timing, off-road jump distances and medal times, and drift multiplier pacing are tuned in simulation and unit tests, not by hand on a phone.
- **Camera and audio mix.** Chase lag, cockpit view, the new V12 and nitro sounds against the rest of the mix.
- **Loading time** of the 74 MB of assets from the APK on phone storage.

## Building

Requirements: Node 18+. The APK also needs a JDK 17 plus `aapt`, `zipalign` and `apksigner`. On Debian or Ubuntu, `sudo apt install openjdk-17-jdk-headless aapt zipalign apksigner`. Alternatively, use an Android SDK via `$ANDROID_HOME`.

```bash
npm install
npm test             # unit + soak tests
npm run dev          # dev server on http://127.0.0.1:8080
npm run build        # production web bundle -> dist/
npm run assets       # art assets (or: node scripts/assets-mirror.mjs restore)
npm run apk          # signed debug APK -> build/SolaceBay-<version>.apk
```

`scripts/build-apk.sh` deliberately avoids Gradle. It runs aapt, javac, d8, aapt, zipalign and apksigner directly and peaks at a few hundred MB of RAM. It runs on ARM Chromebooks, where the Android Gradle Plugin's x86-only `aapt2` can't. On first run it downloads `android.jar` and `r8.jar` to `~/.cache/carbuild`. The debug keystore is also created there and is never committed.

GitHub Actions (`.github/workflows/android.yml`) runs the tests and builds the APK on every push to `main`. The APK is attached as a workflow artifact.
