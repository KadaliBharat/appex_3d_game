"""Stage 1 Sand3D Asset Generator: Realistic Low-Poly Botanical Foliage + Branches + Rocks."""

from __future__ import annotations

import json
import math
import os
import sys
import numpy as np
import sand3d as s3d

sys.path.insert(0, os.path.dirname(__file__))
from common import (
    apply_draco_postpass,
    build_bark_color_fn,
    build_birch_bark_color_fn,
    build_canopy_color_fn,
    init_sand3d_meters,
    inspect_glb,
)

STAGE1_DIR = os.path.join(os.path.dirname(__file__), "stage1_out")


def _place_displaced_lobe(name: str, w: float, d: float, h: float, x: float, y: float, z: float, disp: float, seed: int, n_facets: int):
    with s3d.facets(max(5, n_facets), smooth=False):
        b = s3d.sphere(name, w)
        if abs(d - w) > 0.04 or abs(h - w) > 0.04:
            s3d.scale(b, (1.0, d / max(0.1, w), h / max(0.1, w)))
        if disp > 0.02:
            s3d.displace(b, disp, max(0.65, w * 0.40), seed=seed, step=max(0.65, w / max(2.0, n_facets * 0.45)))
        s3d.smooth(b, 80)
        return s3d.at(b, x=x, y=y, z=z)


def _outward_leaf_tufts(
    name: str,
    carrier_lobes,
    n_sites: int,
    leaf_len: float,
    leaf_wid: float,
    blades: int,
    lean: float,
    seed: int,
    droop_z: float = 0.0,
):
    """Scatter botanical leaf-blade sprays across inner canopy lobes pointing radially outward."""
    sites = s3d.scatter(n_sites, carrier_lobes, seed=seed)
    # Include lower-rim outward faces so tufts wrap undersides and conceal polyhedral bases
    sites = s3d.Frames([f for f in sites if f.normal.z > -0.62])

    def radial_dir(x, y, z, n):
        # n has shape (3, N)
        nv = np.asarray(n).T.copy()
        nv[:, 2] += droop_z
        norms = np.linalg.norm(nv, axis=1, keepdims=True)
        norms = np.maximum(norms, 1e-4)
        return nv / norms

    return s3d.tufts(
        name,
        sites,
        height=lambda x, y, z, n: np.full(len(x), leaf_len) * (0.78 + 0.44 * np.abs(s3d.noise(x, y, z, seed=seed + 1))),
        width=lambda x, y, z, n: np.full(len(x), leaf_wid) * (0.80 + 0.40 * np.abs(s3d.noise(x + 3, y, z, seed=seed + 2))),
        blades=blades,
        lean=lean,
        direction=radial_dir,
        shape="blade",
        seed=seed + 3,
    )


def build_oak_tree(seed: int = 101):
    """Broad gnarled Oak tree (LOD0, LOD1, LOD2) with shaded core + jagged outer leaf tufts."""
    init_sand3d_meters()
    rng = np.random.default_rng(seed)

    def _build_trunk(lod_name: str, radial_facets: int, step_len: float, levels: int, children: int):
        with s3d.facets(radial_facets, smooth=True):
            axes = s3d.branches(
                length=4.4,
                d=0.82,
                levels=levels,
                children=children,
                attach=(0.45, 0.90),
                angle=50,
                azimuth=137.508,
                length_ratio=0.64,
                diameter_ratio=0.52,
                tip_ratio=0.22,
                wander=12,
                droop=-6,
                seed=seed,
                step=step_len,
            )
            wires = [s3d.wire(f"{lod_name}_ax{i}", ax.path, ax.d, tip=("flat", "sharp")) for i, ax in enumerate(axes)]
            trunk = wires[0] if len(wires) == 1 else s3d.merge(*wires)
            trunk.name = lod_name
            s3d.material(trunk, "bark", color=build_bark_color_fn("#3d2b1f", "#5e4635", 0.06, seed=seed))
            return trunk, axes

    def _build_crown(lod_name: str, axes, lod: int):
        blobs = []
        z0 = 4.4
        core_facets = 7 if lod == 0 else 6 if lod == 1 else 5
        # Inner core bough masses sized inside outer leaf tufts so sprays break every rim
        blobs.append(_place_displaced_lobe(f"{lod_name}_core0", 4.3, 4.1, 3.1, 0.0, 0.0, z0, 0.34 if lod < 2 else 0.16, seed + 1, core_facets))
        tips = list(axes.tips)[: (6 if lod == 0 else 4 if lod == 1 else 2)]
        for k, tp in enumerate(tips):
            w = float(rng.uniform(2.6, 3.5))
            h = w * 0.72
            blobs.append(
                _place_displaced_lobe(
                    f"{lod_name}_core{k+1}",
                    w,
                    w * 0.94,
                    h,
                    float(tp.origin.x),
                    float(tp.origin.y),
                    max(3.3, float(tp.origin.z) - h * 0.48),
                    0.26 if lod == 0 else 0.10,
                    seed + 20 + k,
                    6 if lod == 0 else 5,
                )
            )
        core = s3d.merge(*blobs)
        if lod <= 1:
            sprays = _outward_leaf_tufts(
                f"{lod_name}_sprays",
                core,
                n_sites=92 if lod == 0 else 42,
                leaf_len=1.55 if lod == 0 else 1.85,
                leaf_wid=1.18 if lod == 0 else 1.45,
                blades=3 if lod == 0 else 2,
                lean=58,
                seed=seed + 50 + lod,
                droop_z=0.04,
            )
            crown = s3d.merge(sprays, core)
            z_off = 0.0
        else:
            crown = core
            z_off = z0

        crown.name = lod_name
        s3d.material(
            crown,
            "leaf",
            roughness=0.92,
            color=build_canopy_color_fn("#1b4313", "#326c1d", "#549a2b", 3.2, 9.8, seed=seed + 5, z_world_offset=z_off),
        )
        return crown

    t0, ax0 = _build_trunk("LOD0_trunk", 5, 2.3, 2, 2)
    c0 = _build_crown("LOD0_crown", ax0, 0)
    t1, ax1 = _build_trunk("LOD1_trunk", 4, 2.8, 1, 3)
    c1 = _build_crown("LOD1_crown", ax1, 1)
    t2, ax2 = _build_trunk("LOD2_trunk", 4, 3.6, 1, 2)
    c2 = _build_crown("LOD2_crown", ax2, 2)
    return s3d.group("OakTree", t0, c0, t1, c1, t2, c2)


def build_pine_tree(seed: int = 301):
    """Tall natural Conifer / Pine with tiered branch frames & drooping needle frond sprays."""
    init_sand3d_meters()

    def _build_trunk(lod_name: str, radial_facets: int, with_boughs: bool):
        with s3d.facets(radial_facets, smooth=True):
            pts = [(0.0, 0.0, 0.0), (0.06, -0.04, 3.8), (-0.05, 0.06, 7.6), (0.0, 0.0, 11.4)]
            wires = [s3d.wire(lod_name, pts, [(0.0, 0.48), (0.35, 0.30), (0.75, 0.16), (1.0, 0.05)], tip=("flat", "sharp"))]
            if with_boughs:
                for k, (bz, r_len) in enumerate([(3.6, 2.1), (5.2, 1.8), (6.8, 1.4), (8.4, 1.0)]):
                    for arm in range(3):
                        ang = arm * 2.094 + k * 0.72
                        ax_pts = [
                            (0.0, 0.0, bz),
                            (math.cos(ang) * r_len * 0.55, math.sin(ang) * r_len * 0.55, bz - 0.15),
                            (math.cos(ang) * r_len, math.sin(ang) * r_len, bz - 0.35),
                        ]
                        wires.append(s3d.wire(f"{lod_name}_b{k}_{arm}", ax_pts, [(0.0, 0.13), (1.0, 0.04)], tip="sharp"))
            trunk = wires[0] if len(wires) == 1 else s3d.merge(*wires)
            trunk.name = lod_name
            s3d.material(trunk, "bark", color=build_bark_color_fn("#3d271a", "#6c4529", 0.05, seed=seed))
            return trunk

    def _build_crown(lod_name: str, lod: int):
        tiers = (
            [(3.0, 2.9, 2.1), (4.6, 2.6, 2.0), (6.2, 2.2, 1.9), (7.8, 1.75, 1.8), (9.3, 1.25, 1.7), (10.7, 0.80, 1.4)]
            if lod == 0
            else [(3.2, 3.1, 2.5), (5.5, 2.5, 2.4), (7.8, 1.75, 2.2), (10.0, 1.0, 1.9)]
            if lod == 1
            else [(3.2, 3.8, 4.0), (6.8, 2.7, 3.6), (9.8, 1.5, 2.7)]
        )
        cores = []
        z0 = tiers[0][0]
        for k, (tz, width, h) in enumerate(tiers):
            with s3d.facets(6 if lod == 0 else 5, smooth=False):
                c = s3d.cone(f"{lod_name}_t{k}", width, h, d2=width * 0.14)
                s3d.displace(c, 0.28 if lod < 2 else 0.16, max(0.75, width * 0.35), seed=seed + k, step=1.6 if lod == 0 else 2.4)
                s3d.smooth(c, 50)
                cores.append(s3d.at(c, z=tz))
        core_merged = s3d.merge(*cores)
        if lod <= 1:
            needles = _outward_leaf_tufts(
                f"{lod_name}_needles",
                core_merged,
                n_sites=105 if lod == 0 else 44,
                leaf_len=1.55 if lod == 0 else 1.75,
                leaf_wid=0.82 if lod == 0 else 1.05,
                blades=3 if lod == 0 else 2,
                lean=56,
                seed=seed + 70 + lod,
                droop_z=-0.30,
            )
            crown = s3d.merge(needles, core_merged)
            z_off = 0.0
        else:
            crown = core_merged
            z_off = z0

        crown.name = lod_name
        s3d.material(
            crown,
            "leaf",
            roughness=0.92,
            color=build_canopy_color_fn("#123315", "#204e20", "#366e2b", 2.8, 12.6, seed=seed + 9, z_world_offset=z_off),
        )
        return crown

    t0 = _build_trunk("LOD0_trunk", 5, True)
    c0 = _build_crown("LOD0_crown", 0)
    t1 = _build_trunk("LOD1_trunk", 4, False)
    c1 = _build_crown("LOD1_crown", 1)
    t2 = _build_trunk("LOD2_trunk", 4, False)
    c2 = _build_crown("LOD2_crown", 2)
    return s3d.group("PineTree", t0, c0, t1, c1, t2, c2)


def build_birch_tree(seed: int = 401):
    """Multi-stem slender Silver Birch with white lenticel bark and airy leaf spray clusters."""
    init_sand3d_meters()

    def _build_trunk(lod_name: str, radial_facets: int, step_len: float, levels: int, double_stem: bool):
        with s3d.facets(radial_facets, smooth=True):
            axes = s3d.branches(
                length=4.8,
                d=0.28,
                levels=levels,
                children=2 if levels >= 2 else 3,
                attach=(0.52, 0.92),
                angle=34,
                azimuth=137.508,
                length_ratio=0.64,
                diameter_ratio=0.54,
                tip_ratio=0.22,
                wander=10,
                droop=-4,
                seed=seed,
                step=step_len,
            )
            wires = [s3d.wire(f"{lod_name}_ax{i}", ax.path, ax.d, tip=("flat", "sharp")) for i, ax in enumerate(axes)]
            if double_stem:
                stem2 = s3d.wire(
                    f"{lod_name}_s2",
                    [(0.12, -0.08, 0.0), (0.35, -0.22, 2.4), (0.72, -0.35, 5.2), (1.05, -0.45, 7.6)],
                    [(0.0, 0.22), (0.6, 0.13), (1.0, 0.05)],
                    tip=("flat", "sharp"),
                )
                wires.append(stem2)
            trunk = wires[0] if len(wires) == 1 else s3d.merge(*wires)
            trunk.name = lod_name
            s3d.material(trunk, "bark", color=build_birch_bark_color_fn(seed=seed))
            return trunk, axes

    def _build_crown(lod_name: str, axes, lod: int):
        blobs = []
        z0 = 5.0
        cf = 7 if lod == 0 else 6 if lod == 1 else 5
        blobs.append(_place_displaced_lobe(f"{lod_name}_b0", 2.8, 2.6, 2.5, -0.1, 0.0, z0, 0.24 if lod < 2 else 0.12, seed + 1, cf))
        offsets = [(1.05, -0.45, 6.2, 2.5), (-0.95, 0.55, 5.4, 2.4), (0.25, 0.85, 6.9, 2.2), (-0.55, -0.75, 6.1, 2.1)]
        for k, (ox, oy, oz, w) in enumerate(offsets[: (4 if lod == 0 else 3 if lod == 1 else 2)]):
            blobs.append(_place_displaced_lobe(f"{lod_name}_b{k+1}", w, w * 0.92, w * 0.88, ox, oy, oz, 0.18 if lod == 0 else 0.08, seed + 10 + k, 6 if lod == 0 else 5))
        core = s3d.merge(*blobs)
        if lod <= 1:
            sprays = _outward_leaf_tufts(
                f"{lod_name}_sprays",
                core,
                n_sites=72 if lod == 0 else 32,
                leaf_len=1.28 if lod == 0 else 1.50,
                leaf_wid=0.98 if lod == 0 else 1.15,
                blades=3 if lod == 0 else 2,
                lean=56,
                seed=seed + 60 + lod,
                droop_z=0.02,
            )
            crown = s3d.merge(sprays, core)
            z_off = 0.0
        else:
            crown = core
            z_off = z0
        crown.name = lod_name
        s3d.material(
            crown,
            "leaf",
            roughness=0.92,
            color=build_canopy_color_fn("#265218", "#458825", "#6eb839", 4.0, 9.6, seed=seed + 4, z_world_offset=z_off),
        )
        return crown

    t0, ax0 = _build_trunk("LOD0_trunk", 5, 2.3, 2, True)
    c0 = _build_crown("LOD0_crown", ax0, 0)
    t1, ax1 = _build_trunk("LOD1_trunk", 4, 2.7, 1, True)
    c1 = _build_crown("LOD1_crown", ax1, 1)
    t2, ax2 = _build_trunk("LOD2_trunk", 4, 3.6, 1, False)
    c2 = _build_crown("LOD2_crown", ax2, 2)
    return s3d.group("BirchTree", t0, c0, t1, c1, t2, c2)


def build_shrub(seed: int = 701):
    """Grounded natural multi-stem woody shrub with splayed leafy tuft sprays (minZ=0)."""
    init_sand3d_meters()
    with s3d.facets(5, smooth=False):
        core = s3d.at(s3d.dome("sh_core", 1.15, 0.72), z=0.0)
        s3d.displace(core, 0.10, 0.45, seed=seed, step=0.65)
        sites = s3d.Frames([f for f in s3d.scatter(36, core, seed=seed + 1) if f.origin.z > 0.18 and f.normal.z > 0.0])

    leaf_sprays = s3d.tufts(
        "shrub_01",
        sites,
        height=lambda x, y, z, n: np.full(len(x), 0.56) * (0.75 + 0.5 * np.abs(s3d.noise(x * 2, y * 2, z * 2, seed=seed))),
        width=0.34,
        blades=3,
        lean=54,
        seed=seed + 2,
    )
    shrub = s3d.merge(leaf_sprays, core)
    shrub.name = "shrub_01"
    s3d.material(
        shrub,
        "leaf",
        roughness=0.92,
        color=build_canopy_color_fn("#1b3f12", "#326a1d", "#52922c", 0.0, 1.15, seed=seed + 3),
    )
    return s3d.group("Shrub01", shrub)


def build_rock(seed: int = 801):
    """Stratified angular granite boulder following Sand3D organic-forms guide (hull + ridged displace)."""
    init_sand3d_meters()
    rng = np.random.default_rng(seed)
    with s3d.facets(5, smooth=False):
        pts = [(0.0, 0.0, 0.0)]
        for layer_z, rad_xy in [(0.0, 1.18), (0.34, 1.04), (0.68, 0.72), (0.94, 0.36)]:
            n_pts = 7 if layer_z < 0.7 else 4
            for i in range(n_pts):
                ang = (i / n_pts) * math.pi * 2 + rng.uniform(-0.22, 0.22)
                r = rad_xy * rng.uniform(0.76, 1.16)
                z = max(0.0, layer_z + (0.0 if layer_z == 0.0 else rng.uniform(-0.08, 0.10)))
                pts.append((math.cos(ang) * r, math.sin(ang) * r, z))
        rock = s3d.hull("rock_01", pts)
        s3d.displace(rock, 0.11, 0.58, noise="ridged", seed=seed, step=0.70)
        s3d.smooth(rock, 35)

    stone_dark = np.array([0.30, 0.29, 0.27], dtype=np.float64)
    stone_light = np.array([0.48, 0.46, 0.42], dtype=np.float64)
    moss = np.array([0.24, 0.33, 0.15], dtype=np.float64)

    def rock_col(x, y, z, n):
        strata = 0.5 + 0.5 * s3d.noise(x * 2.2, y * 2.2, z * 4.5, seed=seed)
        base = stone_dark * (1.0 - strata[:, None]) + stone_light * strata[:, None]
        moss_w = np.clip((n[2] - 0.55) * 1.4, 0.0, 0.45)[:, None]
        return np.clip(base * (1.0 - moss_w) + moss * moss_w, 0.08, 0.85)

    s3d.material(rock, "rock", color=rock_col)
    return s3d.group("Rock01", rock)


def render_stage1_preview(stage_dir: str):
    """Fast preview render of all 5 Stage 1 GLBs via bpy."""
    import bpy

    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    for eng in ("BLENDER_EEVEE", "BLENDER_EEVEE_NEXT", "CYCLES"):
        try:
            scene.render.engine = eng
            break
        except Exception:
            continue
    if hasattr(scene, "eevee") and hasattr(scene.eevee, "taa_render_samples"):
        scene.eevee.taa_render_samples = 8
    scene.render.resolution_x = 1440
    scene.render.resolution_y = 640
    scene.render.film_transparent = False
    world = bpy.data.worlds.new("W")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    bg.inputs[0].default_value = (0.48, 0.62, 0.78, 1.0)
    bg.inputs[1].default_value = 1.25

    sun = bpy.data.lights.new("Sun", type="SUN")
    sun.energy = 3.0
    so = bpy.data.objects.new("Sun", sun)
    so.rotation_euler = (0.62, 0.25, 0.45)
    scene.collection.objects.link(so)

    bpy.ops.mesh.primitive_plane_add(size=80, location=(0, 0, 0))
    ground = bpy.context.active_object
    gm = bpy.data.materials.new("Ground")
    gm.use_nodes = True
    gm.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.14, 0.26, 0.08, 1.0)
    gm.node_tree.nodes["Principled BSDF"].inputs["Roughness"].default_value = 0.92
    ground.data.materials.append(gm)

    placements = [("oak.glb", -11.0), ("pine.glb", -2.5), ("birch.glb", 5.5), ("shrub_01.glb", 10.5), ("rock_01.glb", 14.0)]
    for fname, x_off in placements:
        before = set(bpy.data.objects)
        bpy.ops.import_scene.gltf(filepath=os.path.join(stage_dir, fname))
        for obj in bpy.data.objects:
            if obj in before:
                continue
            if obj.parent is None:
                obj.location.x += x_off
            if obj.type == "MESH" and (obj.name.startswith("LOD1") or obj.name.startswith("LOD2")):
                obj.hide_render = True

    cam_d = bpy.data.cameras.new("Cam")
    cam_d.lens = 35.0
    cam = bpy.data.objects.new("Cam", cam_d)
    cam.location = (1.5, -28.0, 5.5)
    cam.rotation_euler = (1.46, 0.0, 0.0)
    scene.collection.objects.link(cam)
    scene.camera = cam

    out_png = os.path.join(stage_dir, "stage1_preview.png")
    scene.render.filepath = out_png
    bpy.ops.render.render(write_still=True)
    print(f"Saved preview render: {out_png}")


def main():
    os.makedirs(STAGE1_DIR, exist_ok=True)
    builders = [
        ("oak.glb", build_oak_tree, 101),
        ("pine.glb", build_pine_tree, 301),
        ("birch.glb", build_birch_tree, 401),
        ("shrub_01.glb", build_shrub, 701),
        ("rock_01.glb", build_rock, 801),
    ]
    report = []
    for fname, fn, seed in builders:
        out_path = os.path.join(STAGE1_DIR, fname)
        root = fn(seed)
        s3d.export(root, out_path, colors="vertex")
        apply_draco_postpass(out_path)
        info = inspect_glb(out_path)
        report.append(info)
        print(f"Exported {fname}: {info['kb']} KB, totalTris={info['totalTris']}, size={info['width']}x{info['height']}m, minY={info['minY']}")
        for m in info["meshes"]:
            print(f"   - {m['name']}: {m['tris']} tris, minY={m['min'][1]}, maxY={m['max'][1]}, attrs={m['attrs']}")

    with open(os.path.join(STAGE1_DIR, "stage1_manifest.json"), "w", encoding="utf-8") as f:
        json.dump(report, f, indent=2)

    render_stage1_preview(STAGE1_DIR)


if __name__ == "__main__":
    main()
