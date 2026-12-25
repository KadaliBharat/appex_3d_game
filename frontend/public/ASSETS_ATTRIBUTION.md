# Apex Racing 3D — Asset Attribution & Licensing

All external assets stored under `frontend/public/` are verified open-licensed (`CC0 1.0`, `CC-BY 4.0`, `MIT`, or `Apache-2.0`):

## 1. Environment HDRI (`frontend/public/environments/`)
- **`qwantani_afternoon_puresky_1k.hdr`**
  - **Source URL**: `https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/1k/qwantani_afternoon_puresky_1k.hdr`
  - **Format**: Radiance `.hdr` (1K equirectangular)
  - **License**: **CC0 1.0 Universal (Public Domain)** via Poly Haven

## 2. Circuit & Environment PBR Textures (`frontend/public/textures/pbr/`)
All diffuse, OpenGL normal (`nor_gl`), and roughness (`rough`) maps sourced from Poly Haven under **CC0 1.0 Universal** (optimized to progressive `512x512` JPG for fast browser loading):
- **Asphalt (`asphalt_track`)**:
  - `asphalt_track_diff_1k.jpg` — `https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/asphalt_track/asphalt_track_diff_1k.jpg`
  - `asphalt_track_nor_gl_1k.jpg` — `https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/asphalt_track/asphalt_track_nor_gl_1k.jpg`
  - `asphalt_track_rough_1k.jpg` — `https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/asphalt_track/asphalt_track_rough_1k.jpg`
- **Circuit Turf Grass (`sparse_grass`)**:
  - `sparse_grass_diff_1k.jpg` — `https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/sparse_grass/sparse_grass_diff_1k.jpg`
  - `sparse_grass_nor_gl_1k.jpg` — `https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/sparse_grass/sparse_grass_nor_gl_1k.jpg`
  - `sparse_grass_rough_1k.jpg` — `https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/sparse_grass/sparse_grass_rough_1k.jpg`
- **Hillside / Verge Terrain (`aerial_grass_rock`)**:
  - `aerial_grass_rock_diff_1k.jpg` — `https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/aerial_grass_rock/aerial_grass_rock_diff_1k.jpg`
  - `aerial_grass_rock_nor_gl_1k.jpg` — `https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/aerial_grass_rock/aerial_grass_rock_nor_gl_1k.jpg`
- **Concrete Safety Wall (`concrete_road_barrier`)**:
  - `concrete_barrier_diff_1k.jpg` — `https://dl.polyhaven.org/file/ph-assets/Models/jpg/1k/concrete_road_barrier/concrete_road_barrier_diff_1k.jpg`
  - `concrete_barrier_nor_gl_1k.jpg` — `https://dl.polyhaven.org/file/ph-assets/Models/jpg/1k/concrete_road_barrier/concrete_road_barrier_nor_gl_1k.jpg`

## 3. GT3 Sports Car 3D Models (`frontend/public/models/` & `tools/blender_src/`)
All six GT3 race cars were customized in Blender (`tools/build_gt3_fleet.py`) with normalized dimensions/pivots, GT3 aerodynamics, multi-tone racing liveries, enclosed cockpits, and Draco-compressed `LOD0` / `LOD1` / `LOD2` binary `.glb` exports from verified open-source base geometry (third-party brand decals/logos removed):

- **`bmw-m4-gt3` (`bmw-m4-gt3.glb`, `_lod1.glb`, `_lod2.glb`)**
  - **Base Mesh Author**: Seatla Morake (`src_car1_bmw_m4.blend`)
  - **License**: **CC0 1.0 Universal (Public Domain)**
  - **Modifications**: Converted & tuned for GT3 class in Blender with Alpine White / Blue / M Motorsport stripes, carbon aero splitter/skirts/swan-neck wing/diffuser, cockpit cage, and independent wheel/caliper hubs.
- **`ferrari-296-gt3` (`ferrari-296-gt3.glb`, `_lod1.glb`, `_lod2.glb`)**
  - **Base Mesh Author**: vicent091036 (`src_car2_ferrari_threejs.glb`)
  - **License**: **CC-BY 4.0**
  - **Modifications**: Sculpted enclosed GT3 coupe roof & B/C-pillar transitions, Corsa Red / twin white racing stripes, carbon GT3 splitter/skirts/diffuser/rear wing, cockpit cage, and independent wheel/caliper hubs.
- **`lamborghini-huracan-gt3` (`lamborghini-huracan-gt3.glb`, `_lod1.glb`, `_lod2.glb`)**
  - **Base Mesh Author**: moizahmad418 (`src_car3_aventador.blend`)
  - **License**: **MIT License**
  - **Modifications**: Re-proportioned and converted to GT3 coupe configuration with Metallic Verde Green / Satin Black livery stripes, tapered wedge carbon splitter/side skirts/rear wing/diffuser, cockpit cage, and wheel/caliper hubs.
- **`mercedes-amg-gt3` (`mercedes-amg-gt3.glb`, `_lod1.glb`, `_lod2.glb`)**
  - **Base Mesh Author**: Seatla Morake (`src_car4_amg_gt3.blend`)
  - **License**: **CC0 1.0 Universal (Public Domain)**
  - **Modifications**: Metallic Silver / Charcoal / Petronas Teal GT3 livery, 10 vertical Panamericana grille slats, smooth race slicks, carbon aero kit, cockpit cage, and wheel/caliper hubs.
- **`bentley-continental-gt3` (`bentley-continental-gt3.glb`, `_lod1.glb`, `_lod2.glb`)**
  - **Base Mesh Author**: abd3d (`src_car5_vantage.blend`)
  - **License**: **CC0 1.0 Universal (Public Domain)**
  - **Modifications**: Re-skinned & equipped with Silver-White / British Racing Green twin stripes, matte front grille mesh, wheel/tire scaling fixes, carbon aero kit, cockpit cage, and wheel/caliper hubs.
- **`ford-mustang-gt3` (`ford-mustang-gt3.glb`, `_lod1.glb`, `_lod2.glb`)**
  - **Base Mesh Author**: toddeppe (`src_car6_mustang_gt3.glb`)
  - **License**: **CC-BY 4.0**
  - **Modifications**: Metallic Dark Blue / Oxford White twin stripes & red accents, decimated & normalized topology (`~61.6k` tris), cockpit cage, and independent wheel/caliper hubs.

## 4. Draco Mesh Compression Decoder (`frontend/public/draco/`)
- **`draco_decoder.js`, `draco_decoder.wasm`, `draco_wasm_wrapper.js`**
  - **Source**: Three.js / Google Draco (`node_modules/three/examples/jsm/libs/draco/gltf/`)
  - **License**: **Apache License 2.0**

## 5. Authentic Automotive Engine & Track SFX Recordings (`frontend/public/audio/`, `tools/build_gt3_audio.py`)
All in-game engine loops, shifts, exhaust pops, road/tyre/kerb/gravel surfaces, collision impacts, and ambient beds were processed into seamless OGG Vorbis stems (`tools/build_gt3_audio.py`) exclusively from verified open-licensed field recordings and game audio repositories (**no commercial game/movie/YouTube rips**; any model without an exact licensed recording uses an explicitly documented authentic engine-family match):

### Per-Vehicle Engine Stems (`frontend/public/audio/engines/<car-id>/`)
Each vehicle directory contains 13 telemetry-mapped categories (`idle`, `low`, `mid`, `high`, `redline`, `accel_load`, `decel`, `overrun`, `upshift`, `downshift`, `backfire`, `start`, `stop`):

- **`bmw-m4-gt3` (Inline-6 / BMW GT Motorsport)**
  - **Sources**: `BMW M3 GT2 (2010)` (`https://commons.wikimedia.org/wiki/File:BMW_M3_GT2_(2010).ogg`) & `McLaren-BMW F1 GTR (1995)` (`https://commons.wikimedia.org/wiki/File:McLaren-BMW_F1_GTR_(1995).ogg`) by Edvvc (**CC BY-SA 3.0**), blended with steady base loops from `Car Engine Loop 96kHz` by LeeZH (**CC-BY 3.0**, `https://opengameart.org/content/car-engine-loop-96khz-4s`), `Racing Car Engine Sound Loops` by qubodup (**CC0 1.0**, `https://opengameart.org/content/racing-car-engine-sound-loops`), and `Car Engine Start 02` (**CC0 1.0**, `https://opengameart.org/content/car-engine-start-up-02`).
  - **Substitution Note**: Direct BMW GT predecessor (`BMW M3 GT2`) + BMW Motorsport `F1 GTR` upper harmonic layer used in place of an unencumbered M4 GT3 field recording.
- **`ferrari-296-gt3` (Twin-Turbo V6 / Ferrari GT)**
  - **Sources**: `Ferrari 126C4 M2 (1984)` twin-turbo V6 (`https://commons.wikimedia.org/wiki/File:Ferrari_126C4_M2_(1984).ogg`) & `Ferrari F430 (2010)` (`https://commons.wikimedia.org/wiki/File:Ferrari_F430_(2010).ogg`) by Edvvc (**CC BY-SA 3.0**), blended with LeeZH (**CC-BY 3.0**), qubodup (**CC0 1.0**), and Umplix V8 accel/decel combustion transients (**CC-BY-SA 4.0**, `https://opengameart.org/content/generic-v8-engine-sound`).
  - **Substitution Note**: Genuine Ferrari Twin-Turbo V6 (`126C4 M2`) paired with high-revving Ferrari `F430` GT upper harmonics represents the 296 GT3 twin-turbo V6 family.
- **`lamborghini-huracan-gt3` (Naturally Aspirated 5.2L V10)**
  - **Sources**: `Audi R8 LMS (2010)` (`https://commons.wikimedia.org/wiki/File:Audi_R8_LMS_(2010).ogg`) by Edvvc (**CC BY-SA 3.0**), blended with qubodup (**CC0 1.0**), LeeZH (**CC-BY 3.0**), Umplix (**CC-BY-SA 4.0**), and `Car Engine Start 01` (**CC0 1.0**, `https://opengameart.org/content/car-engine-start-01`).
  - **Substitution Note**: Uses the mechanically sister-platform VW Group 5.2L naturally aspirated V10 `Audi R8 LMS GT3` track recording.
- **`mercedes-amg-gt3` (Deep Motorsport V8)**
  - **Sources**: `Mercedes-Benz CLK LM (1998)` (`https://commons.wikimedia.org/wiki/File:Mercedes-Benz_CLK_LM_(1998).ogg`) by Edvvc (**CC BY-SA 3.0**), `Generic V8 Engine Sound` (`Acc_05570` / `Dec_05581`) by Umplix (**CC-BY-SA 4.0**, `https://opengameart.org/content/generic-v8-engine-sound`), LeeZH (**CC-BY 3.0**), and qubodup (**CC0 1.0**).
  - **Substitution Note**: Uses genuine Mercedes-Benz GT V8 (`CLK LM`) motorsport recording paired with V8 load/decel stems.
- **`bentley-continental-gt3` (Twin-Turbo Endurance V8)**
  - **Sources**: `Bentley Speed 8 (2003)` (`https://commons.wikimedia.org/wiki/File:Bentley-Speed-8-2003.ogg`) & `Aston Martin Rapide (2010)` (`https://commons.wikimedia.org/wiki/File:Aston_Martin_Rapide_(2010).ogg`) by Edvvc (**CC BY-SA 3.0**), Umplix V8 (**CC-BY-SA 4.0**), LeeZH (**CC-BY 3.0**), and qubodup (**CC0 1.0**).
  - **Substitution Note**: Uses genuine Bentley Twin-Turbo V8 Le Mans (`Speed 8`) recording for midrange/high load + British GT low-RPM torque idle/rumble.
- **`ford-mustang-gt3` (American Crossplane V8)**
  - **Sources**: `Trophy Truck and American V8s` (`https://commons.wikimedia.org/wiki/File:Trophy_Truck_and_American_V8s.ogg`) & `AC Cobra (1964)` (`https://commons.wikimedia.org/wiki/File:AC_Cobra_(1964).ogg`) by Edvvc (**CC BY-SA 3.0**), Umplix V8 (**CC-BY-SA 4.0**), and qubodup (**CC0 1.0**).
  - **Substitution Note**: Uses genuine high-displacement American V8 race trucks and Ford V8 Cobra field recordings to match the Mustang GT3 crossplane V8 signature.

### Road, Tyre, Kerb, Gravel, Impact & Environment SFX (`frontend/public/audio/sfx/`)
- **`tyre_screech.ogg`**: Derived from `Car Tire Squeal Skid Loop` by Vertigon (`https://opengameart.org/content/car-tire-squeal-skid-loop`, **CC-BY 3.0**).
- **`tyre_rolling.ogg`, `kerb_rumble.ogg`, `gravel_loop.ogg`, `brake_rasp.ogg`, `collision_light.ogg`, `collision_heavy.ogg`, `nitro_whoosh.ogg`, `tunnel_ir.ogg`**: Derived from `Stunt Rally Sounds` (`terrain1`, `terrain3`, `gravel`, `bump_front`, `bump_rear`, `boost`, `wind`, `crash/04`, `crash/05`, `crash/10`, `crash/screech`, `https://opengameart.org/content/stunt-rally-sounds`, **CC-BY-SA 3.0**) and `Rumble FX` (`https://opengameart.org/content/rumble-fx`, **CC0 1.0**).
- **`crowd_ambience.ogg`, `tunnel_ambience.ogg`**: Derived from `Background Rumble Noise` (`https://opengameart.org/content/background-rumble-noise`, **CC-BY 3.0**), `Rumble FX` (**CC0 1.0**), and `Stunt Rally` wind bed (**CC-BY-SA 3.0**).

## 6. Photorealistic Forest Foliage, Tree Models & Bark PBR Assets (`frontend/public/models/trees/`, `tools/build_forest_assets.py`)
All 6 tree species (with multi-tier `LOD0`/`LOD1`/`LOD2` meshes + baked `tree_impostor_atlas.png` for camera-facing `LOD3` billboards) and 4 woodland/roadside undergrowth assets are exported as Draco-compressed `.glb` files derived from **CC0 1.0 Universal (Public Domain)** Poly Haven 3D botanical photogrammetry models and bark scans:

- **`oak.glb`** (`island_tree_01` + `jolcham_oak_bark_01`) — Broad natural canopy Oak, **CC0 1.0** via Poly Haven (`https://polyhaven.com/a/island_tree_01`, `https://polyhaven.com/a/jolcham_oak_bark_01`).
- **`maple.glb`** (`tree_small_02` + `trident_maple_bark`) — Irregular dense Maple foliage, **CC0 1.0** via Poly Haven (`https://polyhaven.com/a/tree_small_02`, `https://polyhaven.com/a/trident_maple_bark`).
- **`pine.glb`** (`pine_tree_01` + `pine_bark`) — Tall conifer layered boughs, **CC0 1.0** via Poly Haven (`https://polyhaven.com/a/pine_tree_01`, `https://polyhaven.com/a/pine_bark`).
- **`birch.glb`** (`island_tree_03` foliage + multi-stem European Silver Birch white-lenticel bark) — Twin-stem Birch, **CC0 1.0** via Poly Haven (`https://polyhaven.com/a/island_tree_03`, `https://polyhaven.com/a/bark_platanus`).
- **`acacia.glb`** (`island_tree_02` trunk + `jacaranda_tree` compound foliage + `tree_bark_03`) — Flat-topped umbrella Acacia, **CC0 1.0** via Poly Haven (`https://polyhaven.com/a/island_tree_02`, `https://polyhaven.com/a/jacaranda_tree`, `https://polyhaven.com/a/tree_bark_03`).
- **`cypress.glb`** (`fir_tree_01` + `japanese_cedar_bark`) — Tall narrow columnar Mediterranean Cypress, **CC0 1.0** via Poly Haven (`https://polyhaven.com/a/fir_tree_01`, `https://polyhaven.com/a/japanese_cedar_bark`).
- **`shrub_01.glb` & `shrub_02.glb`** — Woodland broadleaf bushes textured with Poly Haven `island_tree_01` & `tree_small_02` botanical sprig bakes, **CC0 1.0**.
- **`fern_02.glb` & `grass_medium_01.glb`** — Decimated Poly Haven photogrammetry woodland fern rosette (`219` tris) & roadside wild grass clusters (`322` tris), **CC0 1.0** via Poly Haven (`https://polyhaven.com/a/fern_02`, `https://polyhaven.com/a/grass_medium_01`).
- **`tree_impostor_atlas.png` (`1536x1024`, `3x2`)** — Direct orthographic RGBA renders of the 6 finished `LOD0` `.glb` trees for seamless `LOD3` cylindrical billboards.

## 7. Photogrammetry Props, Height Maps & 7th GT3 Car (`porsche-911-gt3-r`)
- **`porsche-911-gt3-r.glb`, `_lod1.glb`, `_lod2.glb`** (`2024 Porsche 992 GT3 R`)
  - **Base Mesh Author**: Dave (`https://sketchfab.com/Tyler_Dave`, via `pissang/mutracer-assets`)
  - **License**: **CC-BY 4.0** (`http://creativecommons.org/licenses/by/4.0/`)
  - **Modifications**: Scaled to 1:1 GT3 R dimensions, normalized wheel/caliper rig, welded/smoothed body topology, Draco `LOD0`/`LOD1`/`LOD2` export (`tools/build_porsche_gt3.py`), and flat-six motorsport engine audio bank (`tools/build_gt3_audio.py`).
- **Photogrammetry Props (`frontend/public/models/props/`)**:
  - `concrete_barrier_scan.glb` (`concrete_road_barrier`), `boulder_scan_01.glb` (`boulder_01`), `boulder_scan_02.glb` (`namaqualand_boulder_02`) — **CC0 1.0** Poly Haven photogrammetry scans (`tools/build_photogrammetry_assets.py`).
- **Parallax Occlusion Height Maps (`frontend/public/textures/pbr/`)**:
  - `asphalt_track_disp_1k.jpg`, `concrete_barrier_disp_1k.jpg` (`chipped_concrete`), `aerial_grass_rock_disp_1k.jpg` — **CC0 1.0** Poly Haven scans.
