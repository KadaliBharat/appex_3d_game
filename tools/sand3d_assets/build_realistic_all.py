"""Full Realistic Botanical & Motorsport Asset Generator for Apex Racing 3D.

Produces:
- Shared 3x2 foliage_atlas.png + 2x2 foliage_plants_atlas.png + 2x2 bark_atlas.png / bark_normal_atlas.png
- 6 trees (oak, maple, pine, birch, acacia, cypress) with LOD0 > LOD1 >= LOD2 (no spheres/cones/blocks)
- 4 ground plants (shrub_01, shrub_02, fern_02, grass_medium_01)
- 5 terrain/motorsport props (rock_01, rock_02, track_barrier, marshal_booth, grandstand_prop)
- Orthographic 3x2 tree_impostor_atlas.png + manifest.json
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
from mathutils import Euler, Vector

sys.path.insert(0, os.path.dirname(__file__))
from common import apply_draco_postpass, init_sand3d_meters, inspect_glb
from foliage_baker import bake_bark_atlas, bake_foliage_atlas, bake_plants_atlas
from stage2_5assets import (
    _assign_cylindrical_bark_uvs_and_ao,
    _attach_shared_materials,
    _clusters_around_points,
    _create_bough_cluster_mesh,
    _finalize_and_export_glb,
)

REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
TREES_DIR = os.path.join(REPO_ROOT, "frontend", "public", "models", "trees")
PROPS_DIR = os.path.join(REPO_ROOT, "frontend", "public", "models", "props")

PLANT_TILES = {
    "shrub_01": (0, 0),
    "shrub_02": (1, 0),
    "fern_02": (0, 1),
    "grass_medium_01": (1, 1),
}


def _hex(h: str) -> np.ndarray:
    h = h.lstrip("#")
    return np.array([int(h[0:2], 16) / 255.0, int(h[2:4], 16) / 255.0, int(h[4:6], 16) / 255.0], dtype=np.float64)


def _plant_uv_rect(pid: str, pad: float = 0.015):
    col, row = PLANT_TILES[pid]
    u0 = col * 0.5 + pad
    u1 = (col + 1) * 0.5 - pad
    v0 = (1 - row) * 0.5 + pad
    v1 = (2 - row) * 0.5 - pad
    return u0, v0, u1, v1


def _tree_metrics(info: dict) -> dict:
    lod_tris = {"lod0": 0, "lod1": 0, "lod2": 0}
    for m in info["meshes"]:
        nm = m["name"].lower()
        for idx in (0, 1, 2):
            if f"lod{idx}" in nm:
                lod_tris[f"lod{idx}"] += m["tris"]
    return lod_tris


def _make_card_clusters_mesh(
    name: str,
    clusters: list[dict],
    uv_rect: tuple[float, float, float, float],
    center_ao: Vector,
    radius_ao: float,
    seed: int,
    cards_per_cluster: int = 2,
    double_curved: bool = True,
    mat_name: str = "Sand3D_FoliageAtlas",
) -> bpy.types.Object:
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.verify()
    col_layer = bm.loops.layers.color.new("Color")
    u0, v0, u1, v1 = uv_rect
    rng = np.random.default_rng(seed)

    for cl in clusters:
        cpos = Vector(cl["pos"])
        w = cl["w"]
        h = cl["h"]
        base_yaw = cl.get("yaw", rng.uniform(0, math.pi * 2))
        base_pitch = cl.get("pitch", 0.0)
        cup = cl.get("cup", 0.22)

        for ci in range(cards_per_cluster):
            yaw = base_yaw + ci * (math.pi / max(1, cards_per_cluster)) + rng.uniform(-0.28, 0.28)
            # Tilt second intersecting card steeper in roll/pitch so volumetric foliage stays thick from top & side angles
            pitch = base_pitch + (0.28 * (1 if ci % 2 == 0 else -1) if cards_per_cluster > 1 else 0.0) + rng.uniform(-0.22, 0.22)
            roll = (0.42 if ci % 2 == 1 else -0.18) + rng.uniform(-0.25, 0.25)
            rot = Euler((pitch, roll, yaw), "XYZ").to_matrix()

            rows = 3 if double_curved else 2
            cols = 3 if double_curved else 2
            verts = []
            for iy in range(rows):
                fy = iy / (rows - 1)
                for ix in range(cols):
                    fx = ix / (cols - 1) - 0.5
                    arch_z = math.sin(fy * math.pi) * cup * h - abs(fx) * cup * 0.85 * h
                    local = Vector((fx * w, (fy - 0.36) * h, arch_z))
                    world = cpos + (rot @ local)
                    verts.append((bm.verts.new(world), ix / (cols - 1), fy, world))

            for iy in range(rows - 1):
                for ix in range(cols - 1):
                    v_a = verts[iy * cols + ix]
                    v_b = verts[iy * cols + ix + 1]
                    v_c = verts[(iy + 1) * cols + ix + 1]
                    v_d = verts[(iy + 1) * cols + ix]
                    for tri in ((v_a, v_b, v_c), (v_a, v_c, v_d)):
                        try:
                            f = bm.faces.new((tri[0][0], tri[1][0], tri[2][0]))
                            f.smooth = True
                            for lp, (_, uf, vf, wco) in zip(f.loops, tri):
                                lp[uv_layer].uv = (u0 + uf * (u1 - u0), v0 + vf * (v1 - v0))
                                d_rad = (wco - center_ao).length / max(0.8, radius_ao)
                                h_bias = max(0.0, min(1.0, (wco.z - center_ao.z + radius_ao * 0.5) / max(1.0, radius_ao * 1.4)))
                                ao = max(0.58, min(1.12, 0.64 + 0.30 * min(1.1, d_rad) + 0.22 * h_bias))
                                warm = 0.96 + 0.08 * h_bias
                                lp[col_layer] = (ao * warm, ao * (1.0 + 0.04 * h_bias), ao * 0.93, 1.0)
                        except ValueError:
                            pass

    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    ob = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(ob)
    mat = bpy.data.materials.new(mat_name)
    ob.data.materials.append(mat)
    return ob


# ---------------------------------------------------------------------------
# Six Trees
# ---------------------------------------------------------------------------


def build_oak(seed: int = 101):
    init_sand3d_meters()
    trunks, crowns = [], []
    for lod, facets, step, lv, ch, per_pt, curved, wscale, rscale, cards_c in [
        (0, 6, 3.0, 2, 2, 2, True, 3.8, 1.15, 3),
        (1, 5, 3.6, 1, 3, 2, False, 4.2, 1.10, 2),
        (2, 4, 4.4, 1, 2, 1, False, 4.8, 0.90, 2),
    ]:
        with s3d.facets(facets, smooth=True):
            axes = s3d.branches(
                length=3.9, d=0.84, levels=lv, children=ch, attach=(0.52, 0.94),
                angle=44, azimuth=137.508, length_ratio=0.60, diameter_ratio=0.54,
                tip_ratio=0.22, wander=11, droop=-3, seed=seed, step=step,
            )
            wires = [s3d.wire(f"LOD{lod}_t{i}", ax.path, ax.d, tip=("flat", "sharp")) for i, ax in enumerate(axes)]
            trunk = wires[0] if len(wires) == 1 else s3d.merge(*wires)
            trunk.name = f"LOD{lod}_trunk"
            anchors = [Vector((tp.origin.x, tp.origin.y, max(4.3, tp.origin.z))) for tp in axes.tips]
            anchors.extend([Vector((0.0, 0.0, 6.2)), Vector((0.35, -0.25, 5.4)), Vector((-0.35, 0.35, 6.9))])
            if lod == 1:
                anchors = anchors[:5]
            elif lod == 2:
                anchors = anchors[:3]
        _assign_cylindrical_bark_uvs_and_ao(trunk.name, "oak", 7.8, seed + lod)
        clusters = _clusters_around_points(anchors, rscale, per_pt, seed + 50 + lod, pitch_range=(-0.60, 0.65), w_scale=wscale, h_scale=wscale * 0.95, cup=0.24)
        crown = _create_bough_cluster_mesh(f"LOD{lod}_crown", clusters, "oak", Vector((0, 0, 5.8)), 4.6, seed + 80 + lod, cards_per_cluster=cards_c, double_curved=curved)
        trunks.append(trunk)
        crowns.append(crown)
    _attach_shared_materials(trunks, crowns)
    return _finalize_and_export_glb(trunks + crowns, os.path.join(TREES_DIR, "oak.glb"))


def build_maple(seed: int = 201):
    init_sand3d_meters()
    trunks, crowns = [], []
    for lod, facets, step, lv, ch, per_pt, curved, wscale, cards_c in [
        (0, 6, 3.0, 2, 2, 2, True, 3.6, 3),
        (1, 5, 3.6, 1, 3, 2, False, 4.0, 2),
        (2, 4, 4.4, 1, 2, 1, False, 4.5, 2),
    ]:
        with s3d.facets(facets, smooth=True):
            axes = s3d.branches(
                length=4.3, d=0.72, levels=lv, children=ch, attach=(0.46, 0.92),
                angle=38, azimuth=137.508, length_ratio=0.62, diameter_ratio=0.54,
                tip_ratio=0.22, wander=9, droop=-2, seed=seed, step=step,
            )
            wires = [s3d.wire(f"LOD{lod}_t{i}", ax.path, ax.d, tip=("flat", "sharp")) for i, ax in enumerate(axes)]
            trunk = wires[0] if len(wires) == 1 else s3d.merge(*wires)
            trunk.name = f"LOD{lod}_trunk"
            anchors = [Vector((tp.origin.x, tp.origin.y, max(4.2, tp.origin.z))) for tp in axes.tips]
            anchors.extend([Vector((0.0, 0.0, 7.2)), Vector((0.2, 0.2, 8.6)), Vector((-0.2, -0.2, 5.8))])
            if lod == 1:
                anchors = anchors[:5]
            elif lod == 2:
                anchors = anchors[:3]
        _assign_cylindrical_bark_uvs_and_ao(trunk.name, "maple", 9.6, seed + lod)
        clusters = _clusters_around_points(anchors, 1.05, per_pt, seed + 55 + lod, pitch_range=(-0.62, 0.68), w_scale=wscale, h_scale=wscale * 0.96, cup=0.22)
        crown = _create_bough_cluster_mesh(f"LOD{lod}_crown", clusters, "maple", Vector((0, 0, 6.8)), 4.4, seed + 85 + lod, cards_per_cluster=cards_c, double_curved=curved)
        trunks.append(trunk)
        crowns.append(crown)
    _attach_shared_materials(trunks, crowns)
    return _finalize_and_export_glb(trunks + crowns, os.path.join(TREES_DIR, "maple.glb"))


def build_pine(seed: int = 301):
    init_sand3d_meters()
    trunks, crowns = [], []
    for lod, facets, tiers in [
        (0, 6, [(2.8, 3.2, 5), (4.2, 2.9, 5), (5.7, 2.6, 5), (7.2, 2.2, 4), (8.6, 1.8, 4), (10.0, 1.35, 3), (11.2, 0.9, 3)]),
        (1, 5, [(3.1, 3.3, 4), (5.3, 2.8, 4), (7.6, 2.1, 3), (10.0, 1.3, 3)]),
        (2, 4, [(3.6, 3.5, 3), (7.0, 2.5, 3), (10.2, 1.4, 2)]),
    ]:
        with s3d.facets(facets, smooth=True):
            pts = [(0.0, 0.0, 0.0), (0.06, -0.04, 4.0), (-0.05, 0.06, 8.0), (0.0, 0.0, 12.0)]
            wires = [s3d.wire(f"LOD{lod}_trunk_main", pts, [(0.0, 0.46), (0.35, 0.28), (0.75, 0.14), (1.0, 0.04)], tip=("flat", "sharp"))]
            if lod == 0:
                for k, (tz, span, _) in enumerate(tiers[:4]):
                    for arm in range(3):
                        ang = arm * 2.094 + k * 0.72
                        apts = [(0, 0, tz), (math.cos(ang) * span * 0.48, math.sin(ang) * span * 0.48, tz - 0.14)]
                        wires.append(s3d.wire(f"LOD{lod}_arm{k}_{arm}", apts, [(0.0, 0.10), (1.0, 0.03)], tip="sharp"))
            trunk = wires[0] if len(wires) == 1 else s3d.merge(*wires)
            trunk.name = f"LOD{lod}_trunk"
        _assign_cylindrical_bark_uvs_and_ao(trunk.name, "pine", 12.0, seed + lod)

        rng = np.random.default_rng(seed + 40 + lod)
        clusters = []
        for k, (tz, span, n_arms) in enumerate(tiers):
            for arm in range(n_arms):
                ang = (arm / n_arms) * math.pi * 2 + k * 0.65 + rng.uniform(-0.22, 0.22)
                dist = span * rng.uniform(0.30, 0.52)
                clusters.append({
                    "pos": Vector((math.cos(ang) * dist, math.sin(ang) * dist, tz + rng.uniform(-0.18, 0.20))),
                    "w": span * rng.uniform(1.0, 1.28),
                    "h": span * rng.uniform(1.08, 1.34),
                    "yaw": ang - math.pi * 0.5,
                    "pitch": -0.32 + rng.uniform(-0.18, 0.14),
                    "cup": 0.24,
                })
        clusters.append({"pos": Vector((0, 0, 11.8)), "w": 1.75, "h": 2.2, "yaw": 0.4, "pitch": 1.15, "cup": 0.12})
        crown = _create_bough_cluster_mesh(f"LOD{lod}_crown", clusters, "pine", Vector((0, 0, 7.2)), 5.2, seed + 90 + lod, cards_per_cluster=2, double_curved=(lod == 0))
        trunks.append(trunk)
        crowns.append(crown)
    _attach_shared_materials(trunks, crowns)
    return _finalize_and_export_glb(trunks + crowns, os.path.join(TREES_DIR, "pine.glb"))


def build_birch(seed: int = 401):
    init_sand3d_meters()
    trunks, crowns = [], []
    for lod, facets, step, lv, twin, per_pt, curved, wscale, cards_c in [
        (0, 5, 3.1, 2, True, 2, True, 2.9, 3),
        (1, 4, 3.6, 1, True, 2, False, 3.2, 2),
        (2, 4, 4.4, 1, False, 1, False, 3.8, 2),
    ]:
        with s3d.facets(facets, smooth=True):
            axes = s3d.branches(
                length=4.7, d=0.28, levels=lv, children=2 if lv >= 2 else 3, attach=(0.54, 0.92),
                angle=26, azimuth=137.508, length_ratio=0.60, diameter_ratio=0.54,
                tip_ratio=0.22, wander=7, droop=-2, seed=seed, step=step,
            )
            wires = [s3d.wire(f"LOD{lod}_t{i}", ax.path, ax.d, tip=("flat", "sharp")) for i, ax in enumerate(axes)]
            anchors = [Vector((tp.origin.x, tp.origin.y, max(4.6, tp.origin.z))) for tp in axes.tips]
            if twin:
                s2_pts = [(0.12, -0.08, 0.0), (0.34, -0.18, 2.5), (0.64, -0.30, 5.2), (0.88, -0.38, 7.2)]
                wires.append(s3d.wire(f"LOD{lod}_s2", s2_pts, [(0.0, 0.22), (0.6, 0.13), (1.0, 0.04)], tip=("flat", "sharp")))
                anchors.append(Vector((0.88, -0.38, 7.0)))
            anchors.append(Vector((0.1, 0.1, 6.4)))
            trunk = wires[0] if len(wires) == 1 else s3d.merge(*wires)
            trunk.name = f"LOD{lod}_trunk"
            if lod == 1:
                anchors = anchors[:4]
            elif lod == 2:
                anchors = anchors[:3]
        _assign_cylindrical_bark_uvs_and_ao(trunk.name, "birch", 8.6, seed + lod)
        clusters = _clusters_around_points(anchors, 0.85, per_pt, seed + 55 + lod, pitch_range=(-0.55, 0.62), w_scale=wscale, h_scale=wscale * 0.95, cup=0.20)
        crown = _create_bough_cluster_mesh(f"LOD{lod}_crown", clusters, "birch", Vector((0.2, 0, 6.2)), 3.4, seed + 85 + lod, cards_per_cluster=cards_c, double_curved=curved)
        trunks.append(trunk)
        crowns.append(crown)
    _attach_shared_materials(trunks, crowns)
    return _finalize_and_export_glb(trunks + crowns, os.path.join(TREES_DIR, "birch.glb"))


def build_acacia(seed: int = 501):
    """Wide flat-topped umbrella Acacia with diverging low forked trunks and layered canopy fans."""
    init_sand3d_meters()
    trunks, crowns = [], []
    for lod, facets, step, lv, per_pt, curved, wscale, cards_c in [
        (0, 6, 2.8, 2, 2, True, 4.4, 2),
        (1, 5, 3.4, 1, 2, False, 4.8, 2),
        (2, 4, 4.2, 1, 1, False, 5.4, 1),
    ]:
        with s3d.facets(facets, smooth=True):
            axes = s3d.branches(
                length=3.3, d=0.68, levels=lv, children=3, attach=(0.45, 0.94),
                angle=54, azimuth=137.508, length_ratio=0.70, diameter_ratio=0.52,
                tip_ratio=0.22, wander=11, droop=-8, seed=seed, step=step,
            )
            wires = [s3d.wire(f"LOD{lod}_t{i}", ax.path, ax.d, tip=("flat", "sharp")) for i, ax in enumerate(axes)]
            trunk = wires[0] if len(wires) == 1 else s3d.merge(*wires)
            trunk.name = f"LOD{lod}_trunk"
            anchors = [Vector((tp.origin.x, tp.origin.y, max(4.6, tp.origin.z))) for tp in axes.tips]
            anchors.extend([Vector((0.0, 0.0, 5.6)), Vector((2.2, 1.4, 5.4)), Vector((-2.3, -1.2, 5.3))])
            if lod == 1:
                anchors = anchors[:5]
            elif lod == 2:
                anchors = anchors[:3]
        _assign_cylindrical_bark_uvs_and_ao(trunk.name, "acacia", 6.8, seed + lod)
        clusters = _clusters_around_points(anchors, 1.25, per_pt, seed + 60 + lod, pitch_range=(-0.22, 0.24), w_scale=wscale, h_scale=wscale * 0.90, cup=0.14)
        crown = _create_bough_cluster_mesh(f"LOD{lod}_crown", clusters, "acacia", Vector((0, 0, 5.4)), 5.8, seed + 90 + lod, cards_per_cluster=cards_c, double_curved=curved)
        trunks.append(trunk)
        crowns.append(crown)
    _attach_shared_materials(trunks, crowns)
    return _finalize_and_export_glb(trunks + crowns, os.path.join(TREES_DIR, "acacia.glb"))


def build_cypress(seed: int = 601):
    """Tall slender columnar Mediterranean Cypress with steep ascending foliage sprays."""
    init_sand3d_meters()
    trunks, crowns = [], []
    for lod, facets, stacks in [
        (0, 5, [(2.0, 1.8, 4), (3.8, 2.0, 4), (5.6, 1.9, 4), (7.4, 1.6, 4), (9.2, 1.3, 3), (11.0, 0.95, 3), (12.4, 0.65, 2)]),
        (1, 4, [(2.4, 2.0, 3), (5.2, 2.0, 3), (8.2, 1.6, 3), (11.2, 1.0, 2)]),
        (2, 4, [(3.0, 2.2, 3), (7.2, 1.8, 2), (11.0, 1.1, 2)]),
    ]:
        with s3d.facets(facets, smooth=True):
            pts = [(0.0, 0.0, 0.0), (0.04, -0.02, 4.2), (-0.03, 0.03, 8.6), (0.0, 0.0, 12.8)]
            trunk = s3d.wire(f"LOD{lod}_trunk", pts, [(0.0, 0.34), (0.35, 0.22), (0.75, 0.11), (1.0, 0.04)], tip=("flat", "sharp"))
            trunk.name = f"LOD{lod}_trunk"
        _assign_cylindrical_bark_uvs_and_ao(trunk.name, "cypress", 12.8, seed + lod)

        rng = np.random.default_rng(seed + 45 + lod)
        clusters = []
        for k, (sz, w, n_arms) in enumerate(stacks):
            for arm in range(n_arms):
                ang = (arm / n_arms) * math.pi * 2 + k * 0.85 + rng.uniform(-0.2, 0.2)
                dist = w * 0.24
                clusters.append({
                    "pos": Vector((math.cos(ang) * dist, math.sin(ang) * dist, sz)),
                    "w": w * 1.05,
                    "h": w * 1.45,
                    "yaw": ang - math.pi * 0.5,
                    "pitch": 1.18 + rng.uniform(-0.15, 0.15),  # steeply upright along column!
                    "cup": 0.16,
                })
        crown = _create_bough_cluster_mesh(f"LOD{lod}_crown", clusters, "cypress", Vector((0, 0, 7.2)), 2.2, seed + 95 + lod, cards_per_cluster=2 if lod < 2 else 1, double_curved=(lod == 0))
        trunks.append(trunk)
        crowns.append(crown)
    _attach_shared_materials(trunks, crowns)
    return _finalize_and_export_glb(trunks + crowns, os.path.join(TREES_DIR, "cypress.glb"))


# ---------------------------------------------------------------------------
# Understory Vegetation (shrub_01, shrub_02, fern_02, grass_medium_01)
# ---------------------------------------------------------------------------


def _build_plant_crossed(pid: str, n_arms: int, rad_range: tuple[float, float], size_range: tuple[float, float], pitch_range: tuple[float, float], cup: float, seed: int, double_curved: bool = True):
    init_sand3d_meters()
    rng = np.random.default_rng(seed)
    clusters = []
    for k in range(n_arms):
        ang = (k / n_arms) * math.pi * 2 + rng.uniform(-0.22, 0.22)
        dist = rng.uniform(*rad_range)
        sz = rng.uniform(*size_range)
        clusters.append({
            "pos": Vector((math.cos(ang) * dist, math.sin(ang) * dist, sz * 0.35 + 0.08)),
            "w": sz,
            "h": sz * 1.05,
            "yaw": ang - math.pi * 0.5,
            "pitch": rng.uniform(*pitch_range),
            "cup": cup,
        })
    if pid.startswith("shrub"):
        clusters.append({"pos": Vector((0, 0, 0.56)), "w": size_range[1] * 0.9, "h": size_range[1] * 0.9, "yaw": 0.4, "pitch": 0.22, "cup": 0.16})
    ob = _make_card_clusters_mesh(
        pid, clusters, _plant_uv_rect(pid), Vector((0, 0, 0.45)), 0.9, seed,
        cards_per_cluster=1, double_curved=double_curved, mat_name="Sand3D_PlantsAtlas",
    )
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    for v in bm.verts:
        if v.co.z < 0.0:
            v.co.z = 0.015
    bm.to_mesh(ob.data)
    bm.free()
    return _finalize_and_export_glb([ob], os.path.join(TREES_DIR, f"{pid}.glb"))


# ---------------------------------------------------------------------------
# Terrain & Motorsport Props
# ---------------------------------------------------------------------------


def _build_rock(name: str, rad_layers, seed: int, dark_hex: str, light_hex: str):
    init_sand3d_meters()
    rng = np.random.default_rng(seed)
    with s3d.facets(5, smooth=False):
        pts = [(0.0, 0.0, 0.0)]
        for layer_z, rad_xy, n_pts in rad_layers:
            for i in range(n_pts):
                ang = (i / n_pts) * math.pi * 2 + rng.uniform(-0.22, 0.22)
                r = rad_xy * rng.uniform(0.76, 1.16)
                z = max(0.0, layer_z + (0.0 if layer_z == 0.0 else rng.uniform(-0.07, 0.09)))
                pts.append((math.cos(ang) * r, math.sin(ang) * r, z))
        rock = s3d.hull(name, pts)
        s3d.displace(rock, 0.11, 0.58, noise="ridged", seed=seed, step=0.68)
        s3d.smooth(rock, 35)
    dark, light, moss = _hex(dark_hex), _hex(light_hex), _hex("#3a5422")

    def rcol(x, y, z, n):
        st = 0.5 + 0.5 * s3d.noise(x * 2.2, y * 2.2, z * 4.5, seed=seed)
        base = dark * (1 - st[:, None]) + light * st[:, None]
        mw = np.clip((n[2] - 0.58) * 1.35, 0.0, 0.42)[:, None]
        return np.clip(base * (1 - mw) + moss * mw, 0.08, 0.85)

    rock.name = name
    s3d.material(rock, "rock", roughness=0.92, color=rcol)
    path = os.path.join(PROPS_DIR, f"{name}.glb")
    s3d.export(s3d.group(name, rock), path, colors="vertex")
    apply_draco_postpass(path, level=6)
    return inspect_glb(path)


def _export_s3d_prop(root, path: str):
    s3d.export(root, path, colors="vertex")
    apply_draco_postpass(path, level=6)
    return inspect_glb(path)


def _col_solid(a: np.ndarray):
    return lambda x, y, z, n: np.broadcast_to(a, (len(x), 3)).copy()


def build_track_barrier():
    init_sand3d_meters()
    red, white = _hex("#c02227"), _hex("#e8eaee")
    parts = []
    for seg, sx in enumerate([-1.0, 0.0, 1.0]):
        pts = [
            (sx - 0.49, -0.35, 0.0), (sx + 0.49, -0.35, 0.0), (sx + 0.49, 0.35, 0.0), (sx - 0.49, 0.35, 0.0),
            (sx - 0.49, -0.28, 0.86), (sx + 0.49, -0.28, 0.86), (sx + 0.49, 0.28, 0.86), (sx - 0.49, 0.28, 0.86),
            (sx - 0.47, -0.22, 0.95), (sx + 0.47, -0.22, 0.95), (sx + 0.47, 0.22, 0.95), (sx - 0.47, 0.22, 0.95),
        ]
        with s3d.facets(4, smooth=False):
            parts.append(s3d.hull(f"bar_{seg}", pts))
    b = s3d.merge(*parts)
    b.name = "track_barrier"

    def col(x, y, z, n):
        c = np.where((np.abs(x) < 0.505)[:, None], white, red)
        return np.clip(c * (0.86 + 0.14 * np.clip(n[2] * 0.5 + 0.5, 0.0, 1.0))[:, None], 0.04, 0.95)

    s3d.material(b, "plastic", roughness=0.58, color=col)
    return _export_s3d_prop(s3d.group("TrackBarrier", b), os.path.join(PROPS_DIR, "track_barrier.glb"))


def build_marshal_booth():
    init_sand3d_meters()
    concrete, body, trim, glass = _hex("#6e7278"), _hex("#d8dbe0"), _hex("#cf3b1e"), _hex("#1b2633")
    with s3d.facets(4, smooth=False):
        b = s3d.merge(
            s3d.at(s3d.box("mb_p", 2.2, 1.8, 0.16), z=0.0),
            s3d.at(s3d.box("mb_c", 1.85, 1.45, 2.25), z=0.16),
            s3d.at(s3d.box("mb_v", 2.25, 1.85, 0.16), z=2.40),
            s3d.at(s3d.box("mb_s", 1.92, 1.52, 0.18), z=2.18),
            s3d.at(s3d.box("mb_w", 1.90, 0.95, 0.85), z=1.22),
        )
    b.name = "marshal_booth"

    def col(x, y, z, n):
        c = np.broadcast_to(body, (len(x), 3)).copy()
        c[z < 0.18] = concrete
        c[z > 2.16] = trim
        c[(z >= 1.20) & (z <= 2.08) & ((np.abs(x) > 0.91) | (np.abs(y) < 0.49))] = glass
        return c

    s3d.material(b, "painted_metal", roughness=0.65, color=col)
    return _export_s3d_prop(s3d.group("MarshalBooth", b), os.path.join(PROPS_DIR, "marshal_booth.glb"))


def build_grandstand_prop():
    init_sand3d_meters()
    concrete, steel, awning, bench = _hex("#767b82"), _hex("#2d343e"), _hex("#c62c2b"), _hex("#b8c0c8")
    objs = []
    with s3d.facets(4, smooth=False):
        objs.extend([
            s3d.at(s3d.box("gs_d", 5.4, 2.8, 0.22), z=0.0),
            s3d.at(s3d.box("gs_1", 5.0, 0.72, 0.42), y=-0.45, z=0.22),
            s3d.at(s3d.box("gs_2", 5.0, 0.72, 0.84), y=0.45, z=0.22),
            s3d.at(s3d.box("gs_r", 5.6, 3.1, 0.16), z=3.45),
            s3d.at(s3d.box("gs_f", 5.64, 3.14, 0.24), z=3.36),
        ])
        for px in (-2.5, 0.0, 2.5):
            for py in (-1.25, 1.25):
                objs.append(s3d.at(s3d.box(f"gs_p_{px}_{py}", 0.12, 0.12, 3.25), x=px, y=py, z=0.22))
    gs = s3d.merge(*objs)
    gs.name = "grandstand_prop"

    def col(x, y, z, n):
        c = np.broadcast_to(steel, (len(x), 3)).copy()
        c[z < 0.24] = concrete
        c[(z >= 0.24) & (z <= 1.08) & (np.abs(y) < 0.85) & (np.abs(x) < 2.52)] = bench
        c[(z >= 3.34) & (z <= 3.60)] = awning
        c[z > 3.60] = concrete
        return c

    s3d.material(gs, "painted_metal", roughness=0.62, color=col)
    return _export_s3d_prop(s3d.group("GrandstandProp", gs), os.path.join(PROPS_DIR, "grandstand_prop.glb"))


# ---------------------------------------------------------------------------
# 3x2 Impostor Atlas + Full Lineup Render
# ---------------------------------------------------------------------------


def _make_blender_foliage_mat(img, alpha_cut=0.40):
    m = bpy.data.materials.new(f"Mat_{img.name}")
    m.use_nodes = True
    nt = m.node_tree
    bsdf = nt.nodes["Principled BSDF"]
    bsdf.inputs["Roughness"].default_value = 0.86
    if "Specular IOR Level" in bsdf.inputs:
        bsdf.inputs["Specular IOR Level"].default_value = 0.10
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = img
    vcol = nt.nodes.new("ShaderNodeVertexColor")
    mix = nt.nodes.new("ShaderNodeMix")
    mix.data_type = "RGBA"
    mix.blend_type = "MULTIPLY"
    mix.inputs["Factor"].default_value = 1.0
    nt.links.new(tex.outputs["Color"], mix.inputs["A"])
    nt.links.new(vcol.outputs["Color"], mix.inputs["B"])
    nt.links.new(mix.outputs["Result"], bsdf.inputs["Base Color"])
    gt = nt.nodes.new("ShaderNodeMath")
    gt.operation = "GREATER_THAN"
    gt.inputs[1].default_value = alpha_cut
    nt.links.new(tex.outputs["Alpha"], gt.inputs[0])
    nt.links.new(gt.outputs["Value"], bsdf.inputs["Alpha"])
    return m


def _make_blender_bark_mat(bark_img, bark_n_img):
    m = bpy.data.materials.new("Mat_BarkAtlas")
    m.use_nodes = True
    nt = m.node_tree
    bsdf = nt.nodes["Principled BSDF"]
    bsdf.inputs["Roughness"].default_value = 0.92
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = bark_img
    ntex = nt.nodes.new("ShaderNodeTexImage")
    ntex.image = bark_n_img
    nmap = nt.nodes.new("ShaderNodeNormalMap")
    nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    nt.links.new(ntex.outputs["Color"], nmap.inputs["Color"])
    nt.links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])
    return m


def render_impostor_atlas_and_lineup(tree_specs: list[dict], foliage_p: str, plants_p: str, bark_p: str, bark_n_p: str):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    for eng in ("BLENDER_EEVEE", "BLENDER_EEVEE_NEXT", "CYCLES"):
        try:
            scene.render.engine = eng
            break
        except Exception:
            pass
    scene.render.film_transparent = True
    scene.render.resolution_x = 768
    scene.render.resolution_y = 512
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGBA"
    scene.render.image_settings.color_depth = "8"
    scene.render.image_settings.compression = 95
    scene.view_settings.view_transform = "Standard"

    sun_d = bpy.data.lights.new("Sun", type="SUN")
    sun_d.energy = 3.2
    sun = bpy.data.objects.new("Sun", sun_d)
    sun.rotation_euler = (math.radians(38), 0.0, math.radians(-30))
    scene.collection.objects.link(sun)

    world = bpy.data.worlds.new("W")
    world.use_nodes = True
    world.node_tree.nodes["Background"].inputs[0].default_value = (0.38, 0.45, 0.36, 1.0)
    world.node_tree.nodes["Background"].inputs[1].default_value = 0.95
    scene.world = world

    fol_img = bpy.data.images.load(os.path.abspath(foliage_p))
    bark_img = bpy.data.images.load(os.path.abspath(bark_p))
    bark_n_img = bpy.data.images.load(os.path.abspath(bark_n_p))
    bark_n_img.colorspace_settings.name = "Non-Color"
    m_leaf = _make_blender_foliage_mat(fol_img)
    m_bark = _make_blender_bark_mat(bark_img, bark_n_img)

    for sp_idx, spec in enumerate(tree_specs):
        col, row = sp_idx % 3, sp_idx // 3
        s_norm = 0.96 / max(0.1, spec["impostorSpan"])
        cx = (col - 1.0) * 1.0
        before = set(bpy.data.objects)
        bpy.ops.import_scene.gltf(filepath=spec["path"])
        for o in set(bpy.data.objects) - before:
            if o.type == "MESH":
                if not o.name.startswith("LOD0_"):
                    o.hide_render = True
                    continue
                if "crown" in o.name.lower():
                    o.data.materials.clear()
                    o.data.materials.append(m_leaf)
                else:
                    o.data.materials.clear()
                    o.data.materials.append(m_bark)
            if o.parent is None:
                o.location = (cx, 0.0, 0.01 if row == 0 else -0.99)
                o.scale = (s_norm, s_norm, s_norm)

    cam_d = bpy.data.cameras.new("OrthoCam")
    cam_d.type = "ORTHO"
    cam_d.ortho_scale = 3.0
    cam = bpy.data.objects.new("OrthoCam", cam_d)
    cam.location = (0.0, -25.0, 0.0)
    cam.rotation_euler = (math.radians(90.0), 0.0, 0.0)
    scene.collection.objects.link(cam)
    scene.camera = cam

    atlas_path = os.path.join(TREES_DIR, "tree_impostor_atlas.png")
    scene.render.filepath = atlas_path
    bpy.ops.render.render(write_still=True)

    # Full lineup sheet
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    for eng in ("BLENDER_EEVEE", "BLENDER_EEVEE_NEXT", "CYCLES"):
        try:
            scene.render.engine = eng
            break
        except Exception:
            pass
    scene.render.resolution_x = 1600
    scene.render.resolution_y = 660
    scene.view_settings.view_transform = "Standard"

    bpy.ops.mesh.primitive_plane_add(size=180, location=(0, 0, 0))
    ground = bpy.context.active_object
    gm = bpy.data.materials.new("Ground")
    gm.use_nodes = True
    gm.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.19, 0.28, 0.13, 1.0)
    gm.node_tree.nodes["Principled BSDF"].inputs["Roughness"].default_value = 0.95
    ground.data.materials.append(gm)

    w2 = bpy.data.worlds.new("Sky")
    w2.use_nodes = True
    w2.node_tree.nodes["Background"].inputs[0].default_value = (0.50, 0.65, 0.80, 1.0)
    w2.node_tree.nodes["Background"].inputs[1].default_value = 1.0
    scene.world = w2

    sun2_d = bpy.data.lights.new("Sun2", type="SUN")
    sun2_d.energy = 3.5
    sun2 = bpy.data.objects.new("Sun2", sun2_d)
    sun2.rotation_euler = (math.radians(46), math.radians(15), math.radians(-35))
    scene.collection.objects.link(sun2)

    fol2 = bpy.data.images.load(os.path.abspath(foliage_p))
    pl2 = bpy.data.images.load(os.path.abspath(plants_p))
    bk2 = bpy.data.images.load(os.path.abspath(bark_p))
    bkn2 = bpy.data.images.load(os.path.abspath(bark_n_p))
    bkn2.colorspace_settings.name = "Non-Color"
    ml2 = _make_blender_foliage_mat(fol2)
    mp2 = _make_blender_foliage_mat(pl2, alpha_cut=0.38)
    mb2 = _make_blender_bark_mat(bk2, bkn2)

    paths = [s["path"] for s in tree_specs] + [
        os.path.join(TREES_DIR, "shrub_01.glb"),
        os.path.join(TREES_DIR, "shrub_02.glb"),
        os.path.join(TREES_DIR, "fern_02.glb"),
        os.path.join(TREES_DIR, "grass_medium_01.glb"),
        os.path.join(PROPS_DIR, "rock_01.glb"),
        os.path.join(PROPS_DIR, "rock_02.glb"),
    ]
    xs = [-27, -18.5, -10.5, -3.5, 4.5, 12.5, 17.5, 20.5, 23.0, 25.0, 28.0, 31.5]
    for path, px in zip(paths, xs):
        before = set(bpy.data.objects)
        bpy.ops.import_scene.gltf(filepath=path)
        for o in set(bpy.data.objects) - before:
            if o.type == "MESH":
                if "LOD1_" in o.name or "LOD2_" in o.name:
                    o.hide_render = True
                    continue
                nm = o.name.lower()
                if "crown" in nm:
                    o.data.materials.clear()
                    o.data.materials.append(ml2)
                elif "trunk" in nm:
                    o.data.materials.clear()
                    o.data.materials.append(mb2)
                elif any(p in nm for p in ("shrub", "fern", "grass")):
                    o.data.materials.clear()
                    o.data.materials.append(mp2)
            if o.parent is None:
                o.location = (px, 0.0, 0.0)

    cam2_d = bpy.data.cameras.new("Cam2")
    cam2_d.lens = 40
    cam2 = bpy.data.objects.new("Cam2", cam2_d)
    cam2.location = (2.0, -54.0, 8.2)
    cam2.rotation_euler = (math.radians(84.0), 0.0, 0.0)
    scene.collection.objects.link(cam2)
    scene.camera = cam2

    lineup_path = os.path.join(os.path.dirname(__file__), "stage4_realistic_lineup.png")
    scene.render.filepath = lineup_path
    bpy.ops.render.render(write_still=True)
    return atlas_path, lineup_path


def main():
    os.makedirs(TREES_DIR, exist_ok=True)
    os.makedirs(PROPS_DIR, exist_ok=True)

    foliage_p = os.path.join(TREES_DIR, "foliage_atlas.png")
    plants_p = os.path.join(TREES_DIR, "foliage_plants_atlas.png")
    bark_p = os.path.join(TREES_DIR, "bark_atlas.png")
    bark_n_p = os.path.join(TREES_DIR, "bark_normal_atlas.png")

    bake_foliage_atlas(foliage_p, 512)
    bake_plants_atlas(plants_p, 256)
    bake_bark_atlas(bark_p, bark_n_p, 256)

    manifest = {"sand3d": True, "atlasMode": "shared_3x2", "trees": {}, "plants": {}, "props": {}}
    atlas_specs = []
    rows = []

    for sp, fn in [
        ("oak", build_oak),
        ("maple", build_maple),
        ("pine", build_pine),
        ("birch", build_birch),
        ("acacia", build_acacia),
        ("cypress", build_cypress),
    ]:
        info = fn()
        lod_tris = _tree_metrics(info)
        span = round(max(info["width"], info["height"]) * 1.08, 2)
        manifest["trees"][sp] = {"width": info["width"], "height": info["height"], "kb": info["kb"], "tris": lod_tris, "impostorSpan": span}
        atlas_specs.append({"species": sp, "path": os.path.join(TREES_DIR, f"{sp}.glb"), "impostorSpan": span})
        rows.append((f"trees/{sp}.glb", info, lod_tris))

    plant_cfgs = [
        ("shrub_01", 8, (0.16, 0.38), (0.82, 1.12), (-0.42, -0.08), 0.22, 701, True),
        ("shrub_02", 9, (0.20, 0.44), (0.96, 1.28), (-0.45, -0.10), 0.22, 711, True),
        ("fern_02", 8, (0.04, 0.14), (0.62, 0.85), (-0.65, -0.32), 0.26, 721, False),
        ("grass_medium_01", 6, (0.04, 0.14), (0.58, 0.82), (0.45, 0.95), 0.14, 731, False),
    ]
    for pid, n_arms, rr, sr, pr, cup, seed, dc in plant_cfgs:
        info = _build_plant_crossed(pid, n_arms, rr, sr, pr, cup, seed, dc)
        manifest["plants"][pid] = {"height": info["height"], "kb": info["kb"], "tris": info["totalTris"]}
        rows.append((f"trees/{pid}.glb", info, None))

    prop_fns = [
        ("rock_01", lambda: _build_rock("rock_01", [(0.0, 1.18, 7), (0.34, 1.04, 7), (0.68, 0.72, 5), (0.94, 0.36, 4)], 801, "#4b4945", "#7a766e")),
        ("rock_02", lambda: _build_rock("rock_02", [(0.0, 1.35, 8), (0.28, 1.15, 7), (0.56, 0.85, 5), (0.78, 0.42, 4)], 817, "#454842", "#70746a")),
        ("track_barrier", build_track_barrier),
        ("marshal_booth", build_marshal_booth),
        ("grandstand_prop", build_grandstand_prop),
    ]
    for pname, fn in prop_fns:
        info = fn()
        manifest["props"][pname] = {"width": info["width"], "height": info["height"], "kb": info["kb"], "tris": info["totalTris"]}
        rows.append((f"props/{pname}.glb", info, None))

    atlas_p, lineup_p = render_impostor_atlas_and_lineup(atlas_specs, foliage_p, plants_p, bark_p, bark_n_p)
    manifest["impostorAtlas"] = {"file": "tree_impostor_atlas.png", "kb": round(os.path.getsize(atlas_p) / 1024, 2), "layout": "3x2"}
    for tex_f in ("foliage_atlas.png", "foliage_plants_atlas.png", "bark_atlas.png", "bark_normal_atlas.png"):
        manifest[tex_f] = round(os.path.getsize(os.path.join(TREES_DIR, tex_f)) / 1024, 2)

    with open(os.path.join(TREES_DIR, "manifest.json"), "w", encoding="utf-8") as f:
        json.dump(manifest, f, indent=2)

    print("\n=== FULL REALISTIC BOTANICAL SUITE ===")
    total_kb = manifest["impostorAtlas"]["kb"] + sum(manifest[k] for k in ("foliage_atlas.png", "foliage_plants_atlas.png", "bark_atlas.png", "bark_normal_atlas.png"))
    for label, info, lod in rows:
        total_kb += info["kb"]
        lod_s = f"  LOD={lod['lod0']}/{lod['lod1']}/{lod['lod2']}" if lod else f"  tris={info['totalTris']}"
        print(f"  {label:28s} {info['kb']:6.2f} KB {lod_s:22s} minY={info['minY']:+.3f}")
    print(f"TOTAL ASSETS: {round(total_kb, 2)} KB | Lineup: {lineup_p}")


if __name__ == "__main__":
    main()
