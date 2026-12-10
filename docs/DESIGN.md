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
- **Originality:** every name, place, car, brand and asset is original and generated in code. The references (GTA V's sense of place and Dr. Driving's precise, approachable handling) shaped the *feel*, not the content.

## 2. Pillars → features

| Pillar | How it shows up |
|---|---|
| **Driving feels excellent** | Custom tyre-model physics; distinct handling per car; speed-sensitive steering for touch; low-speed kinematic blending for precise parking; suspension pitch and roll; curb bumps; procedural engine sound tied to RPM and load |
| **The city is alive** | Lane-following AI traffic with signals; pedestrians; gulls, boats, a ferry, a plane; day–night cycle; rain showers with thunder; lit windows and streetlights at night; honking when blocked |
| **Exploring is its own reward** | 9 districts with distinct architecture; 12 postcard spots; 6 speed traps; drift and near-miss rewards; landmarks to steer by; photo mode |
| **Light, satisfying structure** | 4 job types (Taxi, Parcel Rush, Precision Park, Street Sprint) with medals and tips; cash → 6 cars + paint |
| **Runs on ordinary phones** | ~1 MB download, procedural everything, instancing, culling, dynamic resolution, quality presets |

## 3. The key technical decision: procedural web tech instead of a big engine

The brief combined GTA-like ambition with mobile limits and a 4 GB development machine. Options considered:

| Option | Verdict |
|---|---|
| Unity / Unreal | Best tooling for art-heavy games. The editor needs 8–16 GB of RAM and large x86 SDKs, so it can't run on this Chromebook. GTA-style fidelity also needs a large art team and multi-GB downloads. **Rejected for this context.** |
| Godot 4 | Lighter and runs on ARM. Still needs a GPU-capable editor session and an art pipeline, and Android export templates plus a Gradle build add up to ~1–2 GB. **Viable later.** |
| **Three.js + procedural generation + native WebView shell** | Everything is code, so it builds and tests headlessly on 2.8 GB of RAM. The whole city is generated from a seed. The APK is ~1 MB. The WebView's GPU path is Chrome's, so performance is good on mid-range phones. **Chosen.** |

The trade-off is honest. A procedural, stylised city can't match GTA V's hand-authored detail, and no mobile game at a ~1 MB download can. The target instead is a **cohesive art direction**: stylised low-poly geometry with strong lighting, atmosphere and colour (golden hour, fog, reflections, emissive night lights). That gives "premium and atmospheric" without photorealism, and it holds up on cheap hardware.

### Gradle-free Android build

The Android Gradle Plugin needs 1.5–2 GB of RAM, and its `aapt2` binary is x86_64-only, so it can't run on an ARM Chromebook. `scripts/build-apk.sh` calls the SDK tools directly: aapt → javac → d8 → aapt → zipalign → apksigner. It runs locally on ARM (Debian packages) and in GitHub Actions (stock SDK). GitHub Actions also serves as the cloud build: every push to `main` produces the APK as an artifact.

## 4. Systems overview

- **World generation** (`world/layout.js`, `cityPlan.js`): a road graph with avenues and streets is subdivided into blocks. Blocks are split into lots by recursive BSP. Each district has its own building grammar: downtown podium-and-tower setbacks, midtown brick and office mid-rises, pitched-roof houses, warehouses and container yards, pastel hotels. The output is pure data, shared by the renderer, physics, AI, map and tests.
- **Rendering** (`world/*.js`):
  - Buildings are merged per 320 m chunk and drawn with one material. Window patterns are generated in the fragment shader (with Fresnel sky reflection, a sun glint, night-lit windows and storefronts), so no textures are needed.
  - Props are GPU-instanced per chunk and distance-culled.
  - The sky, ocean, rain and glows are small custom shaders.
  - One shadow-casting light follows the player.
  - Car paint and glass use a PMREM environment map painted from the current sky palette.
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

## 5. Performance budget (mobile)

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
- **Photoreal assets:** these conflict directly with the download-size and mid-range hardware goals.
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

1. **Playtest on real devices.** Tune steering sensitivity, camera lag and audio mix by feel. Add a frame-time overlay.
2. **More hand-placed roads:** Ridge Drive (a spline road with elevation, terrain carved to fit, guard rails and slope physics) is the template. Next could be a coastal cliff road east, a tunnel and a freeway loop with traffic on spline lanes.
3. **Car damage visuals** (dents and scuffs via vertex displacement) and a repair shop.
4. **More job variety:** VIP limo (comfort plus timing), tow-truck missions, valet parking (Dr. Driving homage).
5. **Release signing** with a private keystore kept in GitHub Secrets, plus an AAB for the Play Store (requires Gradle, so build in CI).
6. **Optional Capacitor/TWA wrapper** if store requirements outgrow the minimal shell.
