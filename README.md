# Solace Bay

An original open-world driving game for Android phones. You drive freely through a living coastal city at golden hour. It aims for the freedom and atmosphere of big open-world games, and keeps the precise, satisfying car handling of mobile driving games.

**The whole game is an APK of about 265 KB.** Every building, road, car, tree, sound effect and music track is generated in code when the game starts. No art or audio files are shipped.

| | |
|---|---|
| ![Coast Boulevard at sunset](docs/screenshots/01-coast-sunset.jpg) | ![Downtown at night](docs/screenshots/03-downtown-night.jpg) |
| ![Glass towers at dusk](docs/screenshots/02-downtown-towers.jpg) | ![Ferris wheel at night](docs/screenshots/04-ferris-night.jpg) |
| ![Solace Overlook](docs/screenshots/05-overlook.jpg) | ![Rain on Meridian Avenue](docs/screenshots/06-rain.jpg) |
| ![Garage](docs/screenshots/07-garage.jpg) | ![City map](docs/screenshots/08-map.jpg) |

*Captured from the real game in headless Chromium with software rendering. Real GPUs render it smoother and sharper.*

## What's in the game

| | |
|---|---|
| **City** | About 1.6 × 1.1 km of procedurally generated city in nine districts: Downtown towers, Midtown, the Hillcrest and Eastside neighbourhoods, Greenway Park, the Foundry District, Old Harbor with container yards and gantry cranes, the Sunset Strip and Sunset Beach. A full day–night cycle covers sunrise, noon, golden hour and a night of lit windows, streetlights and headlights. Rain showers bring wet roads and thunder. Landmarks include a Ferris wheel on the beach, a "SOLACE BAY" sign on the hills and a lighthouse across the bay. **Ridge Drive** is a hairpin mountain road climbing 92 m to the Solace Overlook, with a view over the whole city. |
| **Living world** | AI traffic that keeps its lane, obeys the 103 signalised intersections, follows the car ahead and honks when you block it. Pedestrians walk the sidewalks and leap clear of reckless drivers, so nobody ever gets hurt. Gulls, sailboats, a harbour ferry and passing planes. Birdsong by day, crickets at night, waves at the beach. |
| **Driving** | A real vehicle-dynamics model: non-linear tyre curves, weight transfer, traction-limited drive, automatic gearbox with clutch slip, ABS, handbrake slides and precise low-speed parking. Curbs, grass and sand each change grip and give a bump. |
| **Six cars** | Pip (hatch, FWD), Marlin (sedan), Ridgeback (pickup, AWD), Bruiser (muscle V8), Vesper GT (flat-six sports car) and Volt S (electric). Each has its own engine sound synthesised from a cylinder-firing model, plus its own torque, gearing and grip. |
| **Jobs** | Taxi fares with a passenger comfort meter and comments, Parcel Rush deliveries against the clock, Precision Parking in packed lots, and Street Sprints with medals. |
| **Free roam** | 12 postcard spots to discover, 6 speed traps with personal records, a timed Hill Climb up Ridge Drive with medals, plus drift and near-miss rewards. A garage lets you buy cars and pick paint colours. Photo mode adds an orbit camera with time-of-day and weather controls. |
| **Presentation** | Rotating minimap with GPS routing, a full city map with tap-to-set waypoints, push-button engine start, a draggable steering wheel or buttons or tilt, five camera modes (chase, near, cockpit with live gauges, bumper, cinematic), a three-station generative in-car radio and a cinematic title sequence. |

## Controls

**Touch:** drag the steering wheel. Use the GAS and BRAKE pedals; holding BRAKE at a standstill reverses. The HAND BRAKE button handles slides. Side buttons cover horn, camera, radio and lights. Tap the minimap to open the map.

**Keyboard:**

| Key | Action |
|---|---|
| W A S D / arrows | Drive and steer |
| Space | Handbrake |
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
  core/               seeded RNG, input, save, perf (dynamic resolution), geometry builder
  world/              layout (road graph, districts), cityPlan (buildings/props), ground raster,
                      collision grid, environment (sky, day-night, ocean, hills), roads, buildings
                      (facade shader), props (instanced), hillroad + ridgeMesh (Ridge Drive),
                      life (gulls, boats, Ferris wheel, sign), weather, env map, distance culler
  camera/             chase / cockpit / cinematic rig, title sequence
  vehicle/            specs, physics (pure JS), procedural car models, player car, effects
  traffic/            lane graph + signals, AI traffic (IDM), pedestrians, signal hardware
  audio/              procedural engine/SFX/ambience, generative radio
  gameplay/           jobs, GPS routing (A*), postcards, speed traps, hill climb, style scoring, markers
  ui/                 HUD, touch controls, menus, minimap
android/              ~150-line Java WebView shell (fullscreen, haptics, lifecycle, back button)
scripts/              build-web.mjs (esbuild), build-apk.sh (Gradle-free APK), shot.mjs (headless screenshots)
tests/                node:test unit + soak tests (physics, world, lanes, routing, jobs, traffic flow)
```

### Why this stack

- **Three.js + procedural generation** gives a tiny download and runs on mid-range phones. It also lets the whole project build on a 4 GB Chromebook. Unity or Unreal would need gigabytes of editor and SDK.
- **A custom vehicle model** instead of a general physics engine gives full control over handling feel, and it's unit-testable.
- **Mobile performance techniques:**
  - geometry merged per chunk, with GPU instancing for every repeated object
  - distance and frustum culling
  - a single shadow-casting light that follows the player
  - shader-generated windows (no textures)
  - dynamic resolution scaling
  - three quality presets, picked automatically

## Building

Requirements: Node 18+. The APK also needs a JDK 17 plus `aapt`, `zipalign` and `apksigner`. On Debian or Ubuntu, `sudo apt install openjdk-17-jdk-headless aapt zipalign apksigner`. Alternatively, use an Android SDK via `$ANDROID_HOME`.

```bash
npm install
npm test             # unit + soak tests
npm run dev          # dev server on http://127.0.0.1:8080
npm run build        # production web bundle -> dist/
npm run apk          # signed debug APK -> build/SolaceBay-<version>.apk
```

`scripts/build-apk.sh` deliberately avoids Gradle. It runs aapt, javac, d8, aapt, zipalign and apksigner directly and peaks at a few hundred MB of RAM. It runs on ARM Chromebooks, where the Android Gradle Plugin's x86-only `aapt2` can't. On first run it downloads `android.jar` and `r8.jar` to `~/.cache/carbuild`. The debug keystore is also created there and is never committed.

GitHub Actions (`.github/workflows/android.yml`) runs the tests and builds the APK on every push to `main`. The APK is attached as a workflow artifact.
