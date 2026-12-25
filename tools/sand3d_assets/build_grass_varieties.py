"""Sand3D Realistic Grass & Ground-Cover Varieties Builder.

Generates 6 additional base-free, root-anchored (-0.03m), Draco-compressed GLB species
into frontend/public/models/trees/ without regenerating existing stadium, tree, or starter assets:
  - grass_dense_cluster.glb  (lush dense multi-ring meadow tuft)
  - grass_mondo.glb          (dark emerald arching fountain rosette)
  - grass_timothy.glb        (slender meadow grass with cylindrical seed spikes)
  - grass_rushes.glb         (upright stiff wetland/swale rushes & reeds)
  - grass_lemongrass.glb     (tufted citron-to-sage fanning grass clump)
  - ground_cover.glb         (low creeping clover/thyme leaf rosettes, zero soil disc)
"""

from __future__ import annotations

import json
import math
import os
import sys
import bpy
import bmesh
import numpy as np
import sand3d as s3d

sys.path.insert(0, os.path.dirname(__file__))
from common import apply_draco_postpass, init_sand3d_meters, inspect_glb

REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
TREES_DIR = os.path.join(REPO_ROOT, "frontend", "public", "models", "trees")
STADIUM_MANIFEST = os.path.join(REPO_ROOT, "frontend", "public", "models", "stadium", "manifest.json")


def _bake_height_color(obj, z_min: float, z_max: float, base_rgb, tip_rgb, seed: int, spike_z: float | None = None, spike_rgb=None):
    rng = np.random.default_rng(seed)
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    col_layer = bm.loops.layers.color.verify()
    span = max(0.05, z_max - z_min)
    for f in bm.faces:
        f_jit = 0.92 + rng.random() * 0.16
        f_cz = sum(v.co.z for v in f.verts) / max(1, len(f.verts))
        is_spike = spike_z is not None and spike_rgb is not None and f_cz >= spike_z
        for lp in f.loops:
            if is_spike:
                r = spike_rgb[0] * f_jit
                g = spike_rgb[1] * f_jit
                b = spike_rgb[2] * f_jit
            else:
                t = max(0.0, min(1.0, (lp.vert.co.z - z_min) / span))
                r = (base_rgb[0] + (tip_rgb[0] - base_rgb[0]) * t) * f_jit
                g = (base_rgb[1] + (tip_rgb[1] - base_rgb[1]) * t) * f_jit
                b = (base_rgb[2] + (tip_rgb[2] - base_rgb[2]) * t) * f_jit
            lp[col_layer] = (max(0.02, min(0.95, r)), max(0.02, min(0.95, g)), max(0.02, min(0.95, b)), 1.0)
    bm.to_mesh(obj.data)
    bm.free()


def _export_grass_glb(ob_name: str, parts, z_min: float, z_max: float, base_rgb, tip_rgb, seed: int, spike_z=None, spike_rgb=None):
    ob = parts[0] if len(parts) == 1 else s3d.merge(*parts)
    ob.name = ob_name
    s3d.material(ob, "grass", color="#4e7d2e", roughness=0.84)
    _bake_height_color(bpy.data.objects[ob_name], z_min, z_max, base_rgb, tip_rgb, seed=seed, spike_z=spike_z, spike_rgb=spike_rgb)
    out_path = os.path.join(TREES_DIR, f"{ob_name}.glb")
    s3d.export(ob, out_path)
    apply_draco_postpass(out_path, level=6)
    return inspect_glb(out_path), out_path


def _radial_sites(count: int, radius: float, seed: int, z_root: float = -0.03):
    rng = np.random.default_rng(seed)
    sites = []
    for _ in range(count):
        ang = rng.uniform(0.0, math.pi * 2.0)
        rad = math.sqrt(rng.uniform(0.0, 1.0)) * radius
        x = math.cos(ang) * rad
        y = math.sin(ang) * rad
        yaw = ang + rng.uniform(-0.85, 0.85)
        sites.append(s3d.Frame((x, y, z_root), normal=(0.0, 0.0, 1.0), up=(math.sin(yaw), math.cos(yaw), 0.0)))
    return sites


def build_grass_dense_cluster():
    init_sand3d_meters()
    sites_a = _radial_sites(18, 0.38, 801)
    sites_b = _radial_sites(14, 0.24, 802)
    parts = [
        s3d.tufts("dc_outer", sites_a, height=0.40, width=0.068, blades=1, lean=46, shape="blade", seed=803),
        s3d.tufts("dc_inner", sites_b, height=0.54, width=0.060, blades=1, lean=22, shape="blade", seed=804),
    ]
    return _export_grass_glb("grass_dense_cluster", parts, -0.03, 0.52, (0.18, 0.36, 0.10), (0.50, 0.78, 0.28), seed=805)


def build_grass_mondo():
    init_sand3d_meters()
    sites_outer = _radial_sites(16, 0.30, 811)
    sites_inner = _radial_sites(10, 0.16, 812)
    parts = [
        s3d.tufts("mg_outer", sites_outer, height=0.30, width=0.046, blades=1, lean=54, shape="blade", seed=813),
        s3d.tufts("mg_inner", sites_inner, height=0.40, width=0.042, blades=1, lean=26, shape="blade", seed=814),
    ]
    return _export_grass_glb("grass_mondo", parts, -0.03, 0.38, (0.09, 0.24, 0.09), (0.26, 0.52, 0.20), seed=815)


def build_grass_timothy():
    init_sand3d_meters()
    leaf_sites = _radial_sites(16, 0.34, 822)
    culm_sites = _radial_sites(6, 0.20, 823)
    # Upright culms (lean=0) so cylindrical seed spikes connect continuously along the stalk tip
    culm_upright = [
        s3d.Frame(fr.origin, normal=(0.0, 0.0, 1.0), up=fr.y)
        for fr in culm_sites
    ]
    spike_sites = [
        s3d.Frame((fr.origin[0], fr.origin[1], 0.62), normal=(0.0, 0.0, 1.0), up=fr.y)
        for fr in culm_sites
    ]
    parts = [
        s3d.tufts("tm_leaf", leaf_sites, height=0.46, width=0.056, blades=1, lean=40, shape="blade", seed=824),
        s3d.tufts("tm_culm", culm_upright, height=0.76, width=0.030, blades=1, lean=0, shape="blade", seed=825),
        s3d.tufts("tm_spike", spike_sites, height=0.22, width=0.044, blades=1, lean=0, shape="cone", seed=826),
    ]
    return _export_grass_glb(
        "grass_timothy",
        parts,
        -0.03,
        0.78,
        (0.22, 0.36, 0.13),
        (0.56, 0.72, 0.34),
        seed=827,
        spike_z=0.61,
        spike_rgb=(0.68, 0.65, 0.38),
    )


def build_grass_rushes():
    init_sand3d_meters()
    sites_a = _radial_sites(9, 0.28, 831)
    sites_b = _radial_sites(8, 0.20, 832)
    parts = [
        s3d.tufts("ru_tall", sites_a, height=1.08, width=0.042, blades=1, lean=11, shape="cone", seed=833),
        s3d.tufts("ru_mid", sites_b, height=0.76, width=0.046, blades=1, lean=18, shape="blade", seed=834),
    ]
    return _export_grass_glb("grass_rushes", parts, -0.03, 1.05, (0.16, 0.29, 0.10), (0.58, 0.56, 0.26), seed=835)


def build_grass_lemongrass():
    init_sand3d_meters()
    sites_outer = _radial_sites(12, 0.32, 841)
    sites_core = _radial_sites(10, 0.18, 842)
    parts = [
        s3d.tufts("lg_outer", sites_outer, height=0.58, width=0.056, blades=1, lean=36, shape="blade", seed=843),
        s3d.tufts("lg_core", sites_core, height=0.72, width=0.052, blades=1, lean=18, shape="blade", seed=844),
    ]
    return _export_grass_glb("grass_lemongrass", parts, -0.03, 0.70, (0.34, 0.48, 0.16), (0.52, 0.78, 0.30), seed=845)


def build_ground_cover():
    init_sand3d_meters()
    sites_wide = _radial_sites(10, 0.38, 851, z_root=-0.025)
    sites_center = _radial_sites(6, 0.18, 852, z_root=-0.025)
    parts = [
        s3d.tufts("gc_outer", sites_wide, height=0.19, width=0.125, blades=1, lean=68, shape="blade", seed=853),
        s3d.tufts("gc_center", sites_center, height=0.14, width=0.110, blades=1, lean=52, shape="blade", seed=854),
    ]
    return _export_grass_glb("ground_cover", parts, -0.025, 0.18, (0.16, 0.33, 0.11), (0.42, 0.68, 0.25), seed=855)


def render_grass_lineup(glb_paths, out_png):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.engine = "BLENDER_EEVEE"
    scene.render.resolution_x = 1280
    scene.render.resolution_y = 640
    scene.eevee.taa_render_samples = 16

    world = bpy.data.worlds.new("World")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs[0].default_value = (0.56, 0.68, 0.80, 1.0)
        bg.inputs[1].default_value = 0.75

    sun_d = bpy.data.lights.new("Sun", "SUN")
    sun_d.energy = 3.2
    sun = bpy.data.objects.new("Sun", sun_d)
    sun.rotation_euler = (math.radians(48), 0, math.radians(32))
    scene.collection.objects.link(sun)

    # Subtle matte reference plane at Z=0 so we inspect root anchoring cleanly
    bpy.ops.mesh.primitive_plane_add(size=24.0, location=(0.0, 0.0, 0.0))
    ground = bpy.context.active_object
    gmat = bpy.data.materials.new("Ground")
    gmat.use_nodes = True
    bsdf = gmat.node_tree.nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs["Base Color"].default_value = (0.19, 0.24, 0.13, 1.0)
        bsdf.inputs["Roughness"].default_value = 0.95
    ground.data.materials.append(gmat)

    n = len(glb_paths)
    spacing = 1.35
    start_x = -0.5 * (n - 1) * spacing
    for idx, gp in enumerate(glb_paths):
        before = set(bpy.data.objects)
        bpy.ops.import_scene.gltf(filepath=gp)
        for o in set(bpy.data.objects) - before:
            if o.parent is None:
                o.location = (start_x + idx * spacing, 0.0, 0.0)

    cam_d = bpy.data.cameras.new("Cam")
    cam_d.lens = 28
    cam = bpy.data.objects.new("Cam", cam_d)
    cam.location = (0.0, -10.8, 2.15)
    cam.rotation_euler = (math.radians(79.5), 0.0, 0.0)
    scene.collection.objects.link(cam)
    scene.camera = cam

    scene.render.filepath = out_png
    bpy.ops.render.render(write_still=True)


def main():
    os.makedirs(TREES_DIR, exist_ok=True)
    builders = [
        build_grass_dense_cluster,
        build_grass_mondo,
        build_grass_timothy,
        build_grass_rushes,
        build_grass_lemongrass,
        build_ground_cover,
    ]
    results = {}
    paths = []
    for fn in builders:
        info, p = fn()
        key = info["file"].replace(".glb", "")
        results[key] = info
        paths.append(p)
        print(f"BUILT {key:22s} {info['kb']:5.2f} KB  tris={info['totalTris']:3d}  minY={info['minY']:+.3f}  H={info['height']:.2f}  W={info['width']:.2f}")

    # Update stadium manifest grassVariants non-destructively (preserving stadium & starter grass)
    if os.path.exists(STADIUM_MANIFEST):
        with open(STADIUM_MANIFEST, "r", encoding="utf-8") as f:
            manifest = json.load(f)
        manifest.setdefault("grassVariants", {}).update(results)
        with open(STADIUM_MANIFEST, "w", encoding="utf-8") as f:
            json.dump(manifest, f, indent=2)

    all_paths = [
        os.path.join(TREES_DIR, "grass_short.glb"),
        os.path.join(TREES_DIR, "grass_medium.glb"),
        os.path.join(TREES_DIR, "grass_tall_wild.glb"),
    ] + paths
    lineup_png = os.path.join(os.path.dirname(__file__), "grass_varieties_lineup.png")
    render_grass_lineup(all_paths, lineup_png)
    print("LINEUP_PNG:", lineup_png)


if __name__ == "__main__":
    main()
