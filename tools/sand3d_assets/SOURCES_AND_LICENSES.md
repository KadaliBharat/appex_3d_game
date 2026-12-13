# Sand3D Procedural Environment Assets — Sources & Licenses

All environment models in `frontend/public/models/trees/` and trackside scenery props
are procedurally generated offline via reproducible Python scripts in `tools/sand3d_assets/`
using the **Sand3D** parametric modeling library over headless Blender (`bpy`).

## Libraries & Documentation

- **Sand3D (`sand3d==1.7.0`)**
  - Repository: https://github.com/Sandflow-ai/sand3d
  - Documentation: https://sand3d.sandflow.ai/
  - Explorer: https://huggingface.co/spaces/Sandflow/sand3d-explorer
  - License: **Apache License 2.0** (https://www.apache.org/licenses/LICENSE-2.0)
- **Blender Python Module (`bpy==5.2.5`)**
  - Website: https://www.blender.org/
  - License: **GNU General Public License v2+ / v3** (used purely as an offline build-time
    exporter; exported static `.glb` assets are original procedural data owned by Apex Racing 3D).

## Deterministic Generation Seeds

| Asset | Script | Seed | Size (KB) | Polycount (LOD0 / LOD1 / LOD2 Tris) |
|---|---|---:|---:|---|
| `oak.glb` | `tools/sand3d_assets/build_all.py` | `101` | `56.01` | `1398 / 674 / 414` (`2486` total) |
| `maple.glb` | `tools/sand3d_assets/build_all.py` | `201` | `57.05` | `1564 / 586 / 394` (`2544` total) |
| `pine.glb` | `tools/sand3d_assets/build_all.py` | `301` | `36.24` | `1046 / 320 / 164` (`1530` total) |
| `birch.glb` | `tools/sand3d_assets/build_all.py` | `401` | `57.99` | `1448 / 706 / 492` (`2646` total) |
| `acacia.glb` | `tools/sand3d_assets/build_all.py` | `501` | `55.39` | `1836 / 500 / 362` (`2738` total) |
| `cypress.glb` | `tools/sand3d_assets/build_all.py` | `601` | `38.54` | `878 / 568 / 390` (`1432` total) |
| `shrub_01.glb` | `tools/sand3d_assets/build_all.py` | `701` | `4.79` | `154` |
| `shrub_02.glb` | `tools/sand3d_assets/build_all.py` | `711` | `5.88` | `206` |
| `fern_02.glb` | `tools/sand3d_assets/build_all.py` | `721` | `2.48` | `48` |
| `grass_medium_01.glb` | `tools/sand3d_assets/build_all.py` | `731` | `2.26` | `36` |
| `rock_01.glb` | `tools/sand3d_assets/build_all.py` | `801` | `4.73` | `126` |
| `rock_02.glb` | `tools/sand3d_assets/build_all.py` | `817` | `4.86` | `134` |
| `track_barrier.glb` | `tools/sand3d_assets/build_all.py` | — | `1.90` | `60` |
| `marshal_booth.glb` | `tools/sand3d_assets/build_all.py` | — | `1.94` | `60` |
| `grandstand_prop.glb` | `tools/sand3d_assets/build_all.py` | — | `2.23` | `132` |
| `tree_impostor_atlas.png` | `tools/sand3d_assets/build_all.py` | — | `227.29` | `768x512` 3x2 RGBA atlas |
