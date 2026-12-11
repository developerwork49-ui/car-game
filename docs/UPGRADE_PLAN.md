# Solace Bay 1.1 – Asset & Feel Upgrade Plan

Goal: replace code-generated placeholder art with real CC0 assets and PBR
materials, extend draw distance, and fix steering — without throwing away
the working game systems (traffic, jobs, save, audio, UI…).

## 1. Audit of 1.0 (what the feedback maps to)

| Feedback | Root cause found in code |
|---|---|
| Cars look like boxes | `vehicle/model.js` builds bodies from ~20 boxes/extrusions. No real mesh. |
| Buildings look like cardboard | `world/buildings.js` = extruded boxes + a procedural window shader (`facade-v4`). No relief, no real materials. |
| No draw distance | Fog reaches 100 % at 540/650/900 m (low/med/high) and **starts at 30 % of that**, so at 200 m the city is already hazing out. `DistanceCuller` also hides chunks early. Camera far = 2400 m is fine. |
| Wheel barely rotates, can't reach full lock | (a) touch wheel reached full lock at 150° of the on-screen wheel; (b) cockpit wheel showed `frontAngle × 4.2` ≈ 154° max; (c) lock fell off from 0 km/h as `1/(1+v/19)` → only 63 % lock at 40 km/h; (d) heavy yaw damping widened every turn. |
| Sound is fine | Keep `audio/*` unchanged. |
| Want ~1 GB of real assets | See §4 — size is reported honestly, not padded. |

## 2. Decisions

* **Engine stays Three.js 0.160** (no blocker). Add addons: `GLTFLoader`,
  `KTX2Loader` + Basis transcoder, `MeshoptDecoder`, `EffectComposer`,
  `UnrealBloomPass`, `OutputPass`, `CSM`.
* **Asset sources (CC0 only):**
  * Cars, trees, palms, bushes, street props → **Quaternius** (via Poly Pizza's static CDN, each model page records CC0 1.0).
  * Buildings → **Kenney City Kit (Commercial)** + **Kenney Suburban** (CC0, via Poly Pizza) + Quaternius "Big Building".
  * HDRI skies → **Poly Haven** "qwantani" time-of-day series (dawn → night, same location, consistent look) + `kloofendal_overcast_puresky` for rain.
  * PBR surfaces → **Poly Haven** textures (asphalt, pavers, concrete, sand, grass, plaster, brick, facade tiles, roofing, metal).
  * kenney.nl itself rejects scripted downloads (HTTP 403) – we use the identical CC0 models mirrored on Poly Pizza instead. Quaternius' Google-Drive packs hit "quota exceeded" – same fallback.
* **Look direction:** "stylised-real": clean low/mid-poly silhouettes from the kits, made credible by **photo-scanned PBR materials**, HDRI lighting, reflections, real shadows and long atmospheric perspective. Kenney/Quaternius meshes have semantic material names (`_defaultMat` wall, `border`, `window`, `door`, `roof`; car `Body`, `Windows`, `Headlights`…) which the loader maps to PBR material classes.
* **Buildings keep the city plan** (lots, collisions, districts). Each lot picks a kit building by district/footprint, scaled to fit, then all buildings of a chunk are merged into one mesh per LOD with box-projected world UVs (one draw call per chunk per LOD).
* **LOD:** LOD0 full kit mesh, LOD1 meshoptimizer-simplified (~35 %), LOD2 simplified (~12 %), LOD3 impostor (flat-shaded box carrying the building's average facade colour + baked window lights at night). Chunks never vanish – they step down to impostors up to the horizon.
* **Draw distance:** fog becomes an exponential-squared haze tinted from the HDRI horizon; far plane 2400 m; full-detail ring ~250 m, impostors to ~1800 m.
* **Steering** (done first): shared `vehicle/steering.js`; ±450° wheel (2.5 turns lock-to-lock), 35–40° wheel lock to 20 km/h, eased taper to ~12° at 150 km/h.
* **Fallback:** if an asset is missing or fails to load, the 1.0 procedural mesh is used and the failure is logged (and listed in `docs/ASSET_REPORT.md`). Node tests never need the binary assets.

## 3. Pipeline (no Blender, no Gradle)

```
scripts/assets/manifest.mjs   – every asset: id, source page, URL, licence, role
scripts/fetch-assets.mjs      – download → assets/raw/ (sha-256 recorded in assets/lock.json)
scripts/build-assets.mjs      – glTF-Transform (dedup/weld/simplify LODs/meshopt) → GLB
                                toktx (KTX-Software) → KTX2 (ETC1S colour, UASTC normals)
                                HDR → sky KTX2 (LDR, upper hemisphere) + small env .bin (half-float)
                                → assets/build/ + catalog.json (sizes, tris, sun angles)
scripts/build-web.mjs         – copies assets/build → dist/assets
scripts/build-apk.sh          – packs dist/ (assets stored uncompressed: -0 glb/ktx2/bin)
```

All steps are streaming/small: largest single job is one 4k HDR (~100 MB RAM).

## 4. Size — honest position

The brief asks for a 700 MB–1.2 GB APK. Size is an outcome, not a quality
metric: on a mid-range phone every texture must also fit in GPU memory, and
the WebView must read the APK on start. We ship **every asset that improves
the picture** at the resolution the screen can show (2k surface sets for
High, 1k for Low/Medium, 4k sky panoramas for all eight times of day) and
report the real size. We do not pad the APK with unused data. If the result
is well below 700 MB, `docs/PERFORMANCE.md` explains where more data would
(and would not) help.

## 5. Distribution of binary assets

Raw downloads and processed assets are **not committed** to git
(`assets/raw/`, `assets/build/` are ignored). Instead:

1. `assets/lock.json` (committed) pins every source URL + SHA-256, so any
   machine (and CI) can rebuild bit-identical inputs: `npm run assets`.
2. Each GitHub Release also carries `solacebay-assets-<ver>.zip` (processed
   assets) as a mirror; `fetch-assets` falls back to it if a source is down.

No Git LFS (1 GB bandwidth/month free tier would break CI and clones).

## 6. Execution order (commit after each)

1. Steering overhaul + tests ✔
2. Asset manifest, fetch, build pipeline, KTX tooling, catalog test
3. Runtime asset loader (GLTF + KTX2 + meshopt) with fallback + loader test
4. HDRI sky, env lighting, matched haze, long draw distance
5. Cars from GLB (player + traffic): PBR paint, glass, emissive lights, separate wheels, cockpit interior
6. PBR roads / sidewalks / sand / grass
7. Buildings from kits: material classes, chunk merge, LOD0-2 + impostors
8. Vegetation + street props from kits
9. Post-processing (bloom, ACES, optional SSAO), CSM shadows, graphics settings
10. Perf pass (draw calls / tris / texture memory per tier), docs, APK, release
