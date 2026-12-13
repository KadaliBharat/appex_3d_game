"""Stage 2 Sand3D Representative Asset Builder (5 assets: oak, pine, birch, shrub_01, rock_01).

Builds organic s3d.branches() trunks with cylindrical UVs mapped into bark_atlas.png (2x2),
and irregular intersecting curved botanical bough-fan cards (ZERO spheres, cones, or blocks)
mapped into foliage_atlas.png (3x2) with ambient-occluded linear vertex colors.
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
from mathutils import Euler, Matrix, Vector

sys.path.insert(0, os.path.dirname(__file__))
from common import apply_draco_postpass, init_sand3d_meters, inspect_glb
from foliage_baker import bake_bark_atlas, bake_foliage_atlas

STAGE2_DIR = os.path.join(os.path.dirname(__file__), "stage2_out")

# 3x2 foliage_atlas UV tile mapping (PNG top row = v 0.5..1.0 in glTF/Blender UV, bottom row = 0.0..0.5)
FOLIAGE_TILES = {
    "oak": (0, 0),
    "maple": (1, 0),
    "pine": (2, 0),
    "birch": (0, 1),
    "acacia": (1, 1),
    "cypress": (2, 1),
}

# 2x2 bark_atlas UV tile mapping
BARK_TILES = {
    "oak": (0, 0),
    "maple": (0, 0),
    "pine": (1, 0),
    "birch": (0, 1),
    "acacia": (1, 1),
    "cypress": (1, 1),
}


def _foliage_uv_rect(species: str, pad: float = 0.012):
    col, row = FOLIAGE_TILES[species]
    u0 = col / 3.0 + pad
    u1 = (col + 1) / 3.0 - pad
    # Blender V=1 is top of image: row 0 sits in [0.5 .. 1.0], row 1 sits in [0.0 .. 0.5]
    v0 = (1 - row) * 0.5 + pad
    v1 = (2 - row) * 0.5 - pad
    return u0, v0, u1, v1


def _bark_uv_rect(species: str, pad: float = 0.01):
    col, row = BARK_TILES[species]
    u0 = col * 0.5 + pad
    u1 = (col + 1) * 0.5 - pad
    v0 = (1 - row) * 0.5 + pad
    v1 = (2 - row) * 0.5 - pad
    return u0, v0, u1, v1


def _assign_cylindrical_bark_uvs_and_ao(obj_name: str, species: str, max_h: float, seed: int):
    """Apply clean cylindrical tile-bounded UVs + root-to-fork AO vertex colors onto a Sand3D trunk mesh."""
    ob = bpy.data.objects[obj_name]
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    uv_layer = bm.loops.layers.uv.verify()
    col_layer = bm.loops.layers.color[0] if len(bm.loops.layers.color) > 0 else bm.loops.layers.color.new("Color")
    while len(bm.loops.layers.color) > 1:
        bm.loops.layers.color.remove(bm.loops.layers.color[-1])
    u0, v0, u1, v1 = _bark_uv_rect(species)
    rng = np.random.default_rng(seed)

    for face in bm.faces:
        # Unwrap each quad/tri around cylindrical angle smoothly without wrapping seam stretching
        angs = [math.atan2(l.vert.co.y, l.vert.co.x) / (2.0 * math.pi) + 0.5 for l in face.loops]
        if max(angs) - min(angs) > 0.5:
            angs = [a + 1.0 if a < 0.5 else a for a in angs]
        for loop, ang_u in zip(face.loops, angs):
            co = loop.vert.co
            u = u0 + (ang_u % 1.0) * (u1 - u0)
            v_frac = (co.z / 2.6) % 1.0
            v = v0 + v_frac * (v1 - v0)
            loop[uv_layer].uv = (u, v)

            h_t = max(0.0, min(1.0, co.z / max(1.0, max_h)))
            # Subtle mossy/shaded base AO and crisp upper bark clarity
            ao = 0.62 + 0.36 * min(1.0, h_t * 2.2) - 0.14 * max(0.0, h_t - 0.65)
            jitter = 0.96 + 0.08 * rng.random()
            loop[col_layer] = (ao * jitter, ao * jitter, ao * 0.96 * jitter, 1.0)

    bm.to_mesh(ob.data)
    bm.free()


def _create_bough_cluster_mesh(
    name: str,
    clusters: list[dict],
    species: str,
    crown_center: Vector,
    crown_radius: float,
    seed: int,
    cards_per_cluster: int = 2,
    double_curved: bool = True,
) -> bpy.types.Object:
    """Create irregular overlapping curved botanical bough spray cards (no spheres/cones)."""
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.verify()
    col_layer = bm.loops.layers.color.verify()
    u0, v0, u1, v1 = _foliage_uv_rect(species)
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
            pitch = base_pitch + rng.uniform(-0.24, 0.24)
            roll = rng.uniform(-0.32, 0.32)
            rot = Euler((pitch, roll, yaw), "XYZ").to_matrix()

            # Build a 3x3 grid curved bough fan (8 tris if double_curved else 2 tris quad)
            rows = 3 if double_curved else 2
            cols = 3 if double_curved else 2
            verts = []
            for iy in range(rows):
                fy = iy / (rows - 1)  # 0 (stem base) .. 1 (bough tip)
                for ix in range(cols):
                    fx = ix / (cols - 1) - 0.5  # -0.5 .. +0.5
                    # Arch upward slightly in middle and droop cleanly toward tips/edges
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
                                # Volumetric AO: darker near crown center/underside, sunlit warm outer top
                                d_rad = (wco - crown_center).length / max(0.8, crown_radius)
                                h_bias = max(0.0, min(1.0, (wco.z - crown_center.z + crown_radius * 0.5) / max(1.0, crown_radius * 1.4)))
                                ao = max(0.56, min(1.12, 0.62 + 0.32 * min(1.1, d_rad) + 0.22 * h_bias))
                                warm = 0.96 + 0.08 * h_bias
                                lp[col_layer] = (ao * warm, ao * (1.0 + 0.04 * h_bias), ao * 0.92, 1.0)
                        except ValueError:
                            pass

    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    bmesh.ops.recalc_face_normals(mesh_to_bm := bmesh.new()) if False else None
    ob = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(ob)
    return ob


def _clusters_around_points(pts: list[Vector], radius_scale: float, n_per_pt: int, seed: int, pitch_range=(-0.5, 0.5), w_scale=3.2, h_scale=3.0, cup=0.22):
    rng = np.random.default_rng(seed)
    out = []
    for p in pts:
        for _ in range(n_per_pt):
            ang = rng.uniform(0, math.pi * 2)
            r = rng.uniform(0.15, 0.95) * radius_scale
            off = Vector((math.cos(ang) * r, math.sin(ang) * r, rng.uniform(-0.45, 0.65) * radius_scale))
            out.append({
                "pos": p + off,
                "w": w_scale * rng.uniform(0.82, 1.24),
                "h": h_scale * rng.uniform(0.84, 1.22),
                "yaw": ang + rng.uniform(-0.4, 0.4),
                "pitch": rng.uniform(*pitch_range),
                "cup": cup,
            })
    return out


def _attach_shared_materials(trunk_objs, crown_objs, name_prefix="Tree"):
    m_bark = bpy.data.materials.new("Sand3D_BarkAtlas")
    m_crown = bpy.data.materials.new("Sand3D_FoliageAtlas")
    for ob in trunk_objs:
        ob.data.materials.clear()
        ob.data.materials.append(m_bark)
    for ob in crown_objs:
        ob.data.materials.clear()
        ob.data.materials.append(m_crown)


def _finalize_and_export_glb(objs: list[bpy.types.Object], out_path: str):
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format="GLB",
        use_selection=True,
        export_apply=True,
        export_draco_mesh_compression_enable=True,
        export_draco_mesh_compression_level=6,
        export_draco_position_quantization=14,
        export_draco_normal_quantization=10,
        export_draco_color_quantization=10,
        export_draco_texcoord_quantization=12,
        export_vertex_color="MATERIAL",
    )
    return inspect_glb(out_path)


def build_stage2_oak(seed: int = 101) -> dict:
    """Realistic spreading gnarled Oak with furrowed bark & lacy branch-fan canopy (~420 tris LOD0)."""
    init_sand3d_meters()
    lods_spec = [
        (0, 6, 3.0, 2, 2, 2, True, 3.8, 1.15, 3),
        (1, 5, 3.6, 1, 3, 2, False, 4.2, 1.10, 2),
        (2, 4, 4.4, 1, 2, 1, False, 4.8, 0.90, 2),
    ]
    trunks, crowns = [], []
    for lod, facets, step, lv, ch, per_pt, curved, wscale, rscale, cards_c in lods_spec:
        with s3d.facets(facets, smooth=True):
            axes = s3d.branches(
                length=3.9, d=0.84, levels=lv, children=ch, attach=(0.48, 0.94),
                angle=44, azimuth=137.508, length_ratio=0.60, diameter_ratio=0.54,
                tip_ratio=0.22, wander=11, droop=-3, seed=seed, step=step,
            )
            wires = [s3d.wire(f"LOD{lod}_t{i}", ax.path, ax.d, tip=("flat", "sharp")) for i, ax in enumerate(axes)]
            trunk = wires[0] if len(wires) == 1 else s3d.merge(*wires)
            trunk.name = f"LOD{lod}_trunk"
            anchors = [Vector((tp.origin.x, tp.origin.y, max(4.2, tp.origin.z))) for tp in axes.tips]
            anchors.extend([Vector((0.0, 0.0, 6.2)), Vector((0.35, -0.25, 5.4)), Vector((-0.35, 0.35, 6.9))])
            if lod == 1:
                anchors = anchors[:5]
            elif lod == 2:
                anchors = anchors[:3]
        _assign_cylindrical_bark_uvs_and_ao(trunk.name, "oak", 7.8, seed + lod)
        clusters = _clusters_around_points(
            anchors, rscale, per_pt, seed + 50 + lod,
            pitch_range=(-0.55, 0.65), w_scale=wscale, h_scale=wscale * 0.95, cup=0.24,
        )
        crown = _create_bough_cluster_mesh(
            f"LOD{lod}_crown", clusters, "oak", Vector((0, 0, 5.8)), 4.6, seed + 80 + lod,
            cards_per_cluster=cards_c, double_curved=curved,
        )
        trunks.append(trunk)
        crowns.append(crown)

    _attach_shared_materials(trunks, crowns)
    return _finalize_and_export_glb(trunks + crowns, os.path.join(STAGE2_DIR, "oak.glb"))


def build_stage2_pine(seed: int = 301) -> dict:
    """Realistic tall Alpine/Scots Pine with whorled needle spray bough fans (~460 tris LOD0)."""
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
        crown = _create_bough_cluster_mesh(
            f"LOD{lod}_crown", clusters, "pine", Vector((0, 0, 7.2)), 5.2, seed + 90 + lod,
            cards_per_cluster=2 if lod < 2 else 2, double_curved=(lod == 0),
        )
        trunks.append(trunk)
        crowns.append(crown)

    _attach_shared_materials(trunks, crowns)
    return _finalize_and_export_glb(trunks + crowns, os.path.join(STAGE2_DIR, "pine.glb"))


def build_stage2_birch(seed: int = 401) -> dict:
    """Multi-stem Silver Birch with lenticel white bark & graceful airy leaf canopy (~340 tris LOD0)."""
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
        clusters = _clusters_around_points(
            anchors, 0.85, per_pt, seed + 55 + lod,
            pitch_range=(-0.45, 0.55), w_scale=wscale, h_scale=wscale * 0.95, cup=0.20,
        )
        crown = _create_bough_cluster_mesh(
            f"LOD{lod}_crown", clusters, "birch", Vector((0.2, 0, 6.2)), 3.4, seed + 85 + lod,
            cards_per_cluster=cards_c, double_curved=curved,
        )
        trunks.append(trunk)
        crowns.append(crown)

    _attach_shared_materials(trunks, crowns)
    return _finalize_and_export_glb(trunks + crowns, os.path.join(STAGE2_DIR, "birch.glb"))


def build_stage2_shrub_01(seed: int = 701) -> dict:
    """Grounded splayed botanical woody shrub (~96 tris, ZERO domes or blobs)."""
    init_sand3d_meters()
    rng = np.random.default_rng(seed)
    clusters = []
    for k in range(8):
        ang = (k / 8.0) * math.pi * 2 + rng.uniform(-0.2, 0.2)
        dist = rng.uniform(0.18, 0.42)
        clusters.append({
            "pos": Vector((math.cos(ang) * dist, math.sin(ang) * dist, rng.uniform(0.32, 0.62))),
            "w": rng.uniform(0.82, 1.12),
            "h": rng.uniform(0.85, 1.15),
            "yaw": ang,
            "pitch": rng.uniform(-0.45, -0.10),
            "cup": 0.22,
        })
    clusters.append({"pos": Vector((0, 0, 0.72)), "w": 0.95, "h": 0.95, "yaw": 0.5, "pitch": 0.25, "cup": 0.18})
    sh = _create_bough_cluster_mesh("shrub_01", clusters, "oak", Vector((0, 0, 0.5)), 1.0, seed, cards_per_cluster=1, double_curved=True)
    # Clamp minimum vertex z >= 0.0 so shrub never hangs below ground
    bm = bmesh.new()
    bm.from_mesh(sh.data)
    for v in bm.verts:
        if v.co.z < 0.0:
            v.co.z = 0.02
    bm.to_mesh(sh.data)
    bm.free()

    m_crown = bpy.data.materials.new("Sand3D_FoliageAtlas")
    sh.data.materials.append(m_crown)
    return _finalize_and_export_glb([sh], os.path.join(STAGE2_DIR, "shrub_01.glb"))


def build_stage2_rock_01(seed: int = 801) -> dict:
    """Stratified granite boulder outcrop (~126 tris)."""
    init_sand3d_meters()
    rng = np.random.default_rng(seed)
    with s3d.facets(5, smooth=False):
        pts = [(0.0, 0.0, 0.0)]
        for layer_z, rad_xy, n_pts in [(0.0, 1.18, 7), (0.34, 1.04, 7), (0.68, 0.72, 5), (0.94, 0.36, 4)]:
            for i in range(n_pts):
                ang = (i / n_pts) * math.pi * 2 + rng.uniform(-0.22, 0.22)
                r = rad_xy * rng.uniform(0.76, 1.16)
                z = max(0.0, layer_z + (0.0 if layer_z == 0.0 else rng.uniform(-0.07, 0.09)))
                pts.append((math.cos(ang) * r, math.sin(ang) * r, z))
        rock = s3d.hull("rock_01", pts)
        s3d.displace(rock, 0.11, 0.58, noise="ridged", seed=seed, step=0.68)
        s3d.smooth(rock, 35)
    dark, light, moss = np.array([0.28, 0.27, 0.25]), np.array([0.48, 0.46, 0.42]), np.array([0.23, 0.34, 0.15])

    def rcol(x, y, z, n):
        st = 0.5 + 0.5 * s3d.noise(x * 2.2, y * 2.2, z * 4.5, seed=seed)
        base = dark * (1 - st[:, None]) + light * st[:, None]
        mw = np.clip((n[2] - 0.58) * 1.35, 0.0, 0.42)[:, None]
        return np.clip(base * (1 - mw) + moss * mw, 0.08, 0.85)

    s3d.material(rock, "rock", roughness=0.92, color=rcol)
    path = os.path.join(STAGE2_DIR, "rock_01.glb")
    s3d.export(s3d.group("rock_01", rock), path, colors="vertex")
    apply_draco_postpass(path, level=6)
    return inspect_glb(path)


def render_stage2_preview(atlas_path: str, bark_path: str, bark_norm_path: str):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    for eng in ("BLENDER_EEVEE", "BLENDER_EEVEE_NEXT", "CYCLES"):
        try:
            scene.render.engine = eng
            break
        except Exception:
            pass
    scene.render.resolution_x = 1440
    scene.render.resolution_y = 680
    scene.view_settings.view_transform = "Standard"

    bpy.ops.mesh.primitive_plane_add(size=120, location=(0, 0, 0))
    ground = bpy.context.active_object
    gm = bpy.data.materials.new("Ground")
    gm.use_nodes = True
    gm.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.19, 0.28, 0.13, 1.0)
    gm.node_tree.nodes["Principled BSDF"].inputs["Roughness"].default_value = 0.95
    ground.data.materials.append(gm)

    w = bpy.data.worlds.new("Sky")
    w.use_nodes = True
    w.node_tree.nodes["Background"].inputs[0].default_value = (0.50, 0.66, 0.82, 1.0)
    w.node_tree.nodes["Background"].inputs[1].default_value = 1.0
    scene.world = w

    sun_d = bpy.data.lights.new("Sun", type="SUN")
    sun_d.energy = 3.5
    sun = bpy.data.objects.new("Sun", sun_d)
    sun.rotation_euler = (math.radians(46), math.radians(15), math.radians(-35))
    scene.collection.objects.link(sun)

    foliage_img = bpy.data.images.load(os.path.abspath(atlas_path))
    bark_img = bpy.data.images.load(os.path.abspath(bark_path))
    bark_n_img = bpy.data.images.load(os.path.abspath(bark_norm_path))
    bark_n_img.colorspace_settings.name = "Non-Color"

    def _build_leaf_mat():
        m = bpy.data.materials.new("LeafMat")
        m.use_nodes = True
        nt = m.node_tree
        bsdf = nt.nodes["Principled BSDF"]
        bsdf.inputs["Roughness"].default_value = 0.86
        if "Specular IOR Level" in bsdf.inputs:
            bsdf.inputs["Specular IOR Level"].default_value = 0.10
        tex = nt.nodes.new("ShaderNodeTexImage")
        tex.image = foliage_img
        vcol = nt.nodes.new("ShaderNodeVertexColor")
        mix = nt.nodes.new("ShaderNodeMix")
        mix.data_type = "RGBA"
        mix.blend_type = "MULTIPLY"
        mix.inputs["Factor"].default_value = 1.0
        nt.links.new(tex.outputs["Color"], mix.inputs["A"])
        nt.links.new(vcol.outputs["Color"], mix.inputs["B"])
        nt.links.new(mix.outputs["Result"], bsdf.inputs["Base Color"])
        math_gt = nt.nodes.new("ShaderNodeMath")
        math_gt.operation = "GREATER_THAN"
        math_gt.inputs[1].default_value = 0.42
        nt.links.new(tex.outputs["Alpha"], math_gt.inputs[0])
        nt.links.new(math_gt.outputs["Value"], bsdf.inputs["Alpha"])
        return m

    def _build_bark_mat():
        m = bpy.data.materials.new("BarkMat")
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

    leaf_mat = _build_leaf_mat()
    bark_mat = _build_bark_mat()

    items = [
        ("oak.glb", -11.5),
        ("pine.glb", -3.5),
        ("birch.glb", 4.5),
        ("shrub_01.glb", 10.5),
        ("rock_01.glb", 14.5),
    ]
    for fname, px in items:
        before = set(bpy.data.objects)
        bpy.ops.import_scene.gltf(filepath=os.path.join(STAGE2_DIR, fname))
        for o in set(bpy.data.objects) - before:
            if o.type == "MESH":
                if "LOD1_" in o.name or "LOD2_" in o.name:
                    o.hide_render = True
                    continue
                if "crown" in o.name.lower() or "shrub" in o.name.lower():
                    o.data.materials.clear()
                    o.data.materials.append(leaf_mat)
                elif "trunk" in o.name.lower():
                    o.data.materials.clear()
                    o.data.materials.append(bark_mat)
            if o.parent is None:
                o.location = (px, 0.0, 0.0)

    cam_d = bpy.data.cameras.new("Cam")
    cam_d.lens = 40
    cam = bpy.data.objects.new("Cam", cam_d)
    cam.location = (1.5, -43.0, 6.6)
    cam.rotation_euler = (math.radians(84.5), 0.0, 0.0)
    scene.collection.objects.link(cam)
    scene.camera = cam

    out = os.path.join(STAGE2_DIR, "stage2_preview.png")
    scene.render.filepath = out
    bpy.ops.render.render(write_still=True)
    return out


def main():
    os.makedirs(STAGE2_DIR, exist_ok=True)
    atlas_p = os.path.join(STAGE2_DIR, "foliage_atlas.png")
    bark_p = os.path.join(STAGE2_DIR, "bark_atlas.png")
    bark_n_p = os.path.join(STAGE2_DIR, "bark_normal_atlas.png")
    if not os.path.exists(atlas_p):
        bake_foliage_atlas(atlas_p, 512, ["oak", "pine", "birch"])
    if not os.path.exists(bark_p):
        bake_bark_atlas(bark_p, bark_n_p, 256)

    infos = [
        build_stage2_oak(),
        build_stage2_pine(),
        build_stage2_birch(),
        build_stage2_shrub_01(),
        build_stage2_rock_01(),
    ]
    preview = render_stage2_preview(atlas_p, bark_p, bark_n_p)
    print("\n=== STAGE 2 REPRESENTATIVE ASSETS ===")
    for inf in infos:
        print(f"  {inf['file']:14s}  {inf['kb']:5.2f} KB   totalTris={inf['totalTris']:4d}   minY={inf['minY']:+.3f}   size={inf['width']}x{inf['height']}m")
        for m in inf["meshes"]:
            print(f"     - {m['name']}: {m['tris']} tris, attrs={m['attrs']}")
    print(f"Preview: {preview}")


if __name__ == "__main__":
    main()
