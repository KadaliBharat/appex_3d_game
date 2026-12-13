# Sand3D Procedural Environment Assets — Sources & Licenses

All botanical foliage, bark atlases, GLB trees, understory vegetation, and trackside props
in `frontend/public/models/` are procedurally generated offline via reproducible Python scripts
in `tools/sand3d_assets/` using **Sand3D** and **Blender Python (`bpy`)**.

## Libraries & Documentation

- **Sand3D (`sand3d==1.7.0`)**
  - Repository: https://github.com/Sandflow-ai/sand3d
  - Documentation: https://sand3d.sandflow.ai/
  - Explorer: https://huggingface.co/spaces/Sandflow/sand3d-explorer
  - License: **Apache License 2.0** (https://www.apache.org/licenses/LICENSE-2.0)
- **Blender Python Module (`bpy==5.2.5`)**
  - Website: https://www.blender.org/
  - License: **GNU General Public License v2+ / v3** (used purely as an offline build-time
    exporter and texture baker; exported `.glb` and `.png` assets are original procedural data owned by Apex Racing 3D).

## Generated Asset Inventory (`tools/sand3d_assets/build_realistic_all.py`)

| Asset | Script | Seed | Size (KB) | Polycount (LOD0 / LOD1 / LOD2 Tris) |
|---|---|---:|---:|---|
| `trees/oak.glb` | `build_realistic_all.py` | `101` | `51.57` | `1064 / 384 / 216` |
| `trees/maple.glb` | `build_realistic_all.py` | `201` | `51.85` | `1064 / 384 / 216` |
| `trees/pine.glb` | `build_realistic_all.py` | `301` | `27.80` | `788 / 116 / 80` |
| `trees/birch.glb` | `build_realistic_all.py` | `401` | `48.29` | `936 / 340 / 284` |
| `trees/acacia.glb` | `build_realistic_all.py` | `501` | `70.64` | `1736 / 384 / 278` |
| `trees/cypress.glb` | `build_realistic_all.py` | `601` | `16.87` | `440 / 88 / 58` |
| `trees/shrub_01.glb` | `build_realistic_all.py` | `701` | `2.74` | `72` |
| `trees/shrub_02.glb` | `build_realistic_all.py` | `711` | `2.86` | `80` |
| `trees/fern_02.glb` | `build_realistic_all.py` | `721` | `1.96` | `16` |
| `trees/grass_medium_01.glb` | `build_realistic_all.py` | `731` | `1.88` | `12` |
| `props/rock_01.glb` | `build_realistic_all.py` | `801` | `4.73` | `126` |
| `props/rock_02.glb` | `build_realistic_all.py` | `817` | `4.86` | `134` |
| `props/track_barrier.glb` | `build_realistic_all.py` | — | `1.89` | `60` |
| `props/marshal_booth.glb` | `build_realistic_all.py` | — | `1.94` | `60` |
| `props/grandstand_prop.glb` | `build_realistic_all.py` | — | `2.23` | `132` |
| `trees/foliage_atlas.png` | `foliage_baker.py` | `1000+` | `1286.72` | `1536x1024` 3x2 RGBA 3D branch sprays |
| `trees/foliage_plants_atlas.png` | `foliage_baker.py` | `1400+` | `277.06` | `512x512` 2x2 RGBA plant/fern/grass atlas |
| `trees/bark_atlas.png` | `foliage_baker.py` | `11–77` | `350.27` | `512x512` 2x2 domain-warped bark diffuse |
| `trees/bark_normal_atlas.png` | `foliage_baker.py` | `11–77` | `601.50` | `512x512` 2x2 tangent normal map |
| `trees/tree_impostor_atlas.png` | `build_realistic_all.py` | — | `232.78` | `768x512` 3x2 orthographic RGBA impostors |


## Stage 4/5 Stadium & Multi-Variant Grass Assets (`build_stadium_and_grass.py`)
- **Generator Script**: [`tools/sand3d_assets/build_stadium_and_grass.py`](file:///C:/Users/kadali%20bharat/.gemini/antigravity/scratch/apex-racing-3d/tools/sand3d_assets/build_stadium_and_grass.py) (Sand3D `1.7.0`, Apache-2.0 + Blender `bpy 5.2.5 LTS`).
- **Modular Stadium GLBs** (`frontend/public/models/stadium/`):
  - `grandstand_bay.glb`, `pit_garage_bay.glb`, `race_control_tower.glb`, `pedestrian_bridge.glb`, `floodlight_tower.glb`, `camera_platform.glb`, `marshal_booth.glb` (synced to `props/marshal_booth.glb`), `ad_board_bay.glb`, and `manifest.json`.
- **Natural Grass Clusters** (`frontend/public/models/trees/`):
  - `grass_short.glb`, `grass_medium.glb`, `grass_tall_wild.glb`.
