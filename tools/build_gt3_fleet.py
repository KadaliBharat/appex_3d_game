"""
APEX VELOCITY — GT3 Fleet Blender Pipeline & Draco GLB Exporter

Builds studio-grade, game-ready GT3 racing car assets from verified open-license
source models (CC0 / CC-BY 4.0 / MIT), normalizing orientation, physics bounds,
wheel/caliper/steering pivots, GT3 aerodynamics, multi-tone racing liveries,
PBR materials, Draco-compressed LOD0/LOD1/LOD2 .glb exports, .blend sources,
and 1920x1080 2x2 studio render sheets.

Usage:
  blender --background --factory-startup --python tools/build_gt3_fleet.py -- --car bmw-m4-gt3
  blender --background --factory-startup --python tools/build_gt3_fleet.py -- --car all

Output coordinate convention (Three.js / Rapier3D / glTF 2.0):
  Blender pre-export: Nose = -Y, Tail = +Y, Driver Left = +X, Up = +Z, Tire Bottom Z = 0
  glTF (export_yup):  Nose = +Z, Tail = -Z, Driver Left = +X, Up = +Y, Tire Bottom Y = 0
"""

from __future__ import annotations

import argparse
import math
import pathlib
import sys
import traceback
from typing import Dict, List, Optional, Tuple

import bmesh
import bpy
import mathutils
import numpy as np


ROOT = pathlib.Path(__file__).resolve().parent.parent
SRC_DIR = pathlib.Path(r"C:\Users\kadali bharat\.gemini\antigravity\scratch\gt3_sources")
OUT_MODELS = ROOT / "frontend" / "public" / "models"
OUT_BLENDS = ROOT / "tools" / "blender_src"
OUT_RENDERS = ROOT / "docs" / "renders"

OUT_MODELS.mkdir(parents=True, exist_ok=True)
OUT_BLENDS.mkdir(parents=True, exist_ok=True)
OUT_RENDERS.mkdir(parents=True, exist_ok=True)


# ---------------------------------------------------------------------------
# Mesh / Transform Helpers
# ---------------------------------------------------------------------------


def clear_scene() -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)


def set_active(obj: bpy.types.Object) -> None:
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj


def select_only(objs: List[bpy.types.Object]) -> None:
    bpy.ops.object.select_all(action="DESELECT")
    valid = [o for o in objs if o and o.name in bpy.data.objects]
    for o in valid:
        o.select_set(True)
    if valid:
        bpy.context.view_layer.objects.active = valid[0]


def bake_world_transforms_and_flatten() -> None:
    """
    Collapse stack modifiers (especially MIRROR/SOLIDIFY/BEVEL and capped SUBSURF),
    bake every MESH's current evaluated matrix_world directly into vertex positions,
    clear parents, reset object transforms to identity, and delete non-mesh helpers.
    """
    bpy.context.view_layer.update()
    meshes = [o for o in list(bpy.data.objects) if o.type == "MESH"]

    # First ensure single-user mesh data so baking modifiers/transform doesn't collide
    for obj in meshes:
        if obj.data and obj.data.users > 1:
            obj.data = obj.data.copy()

    # Apply modifiers cleanly (MIRROR, SOLIDIFY, ARRAY, BEVEL, capped SUBSURF)
    for obj in meshes:
        if not obj.data or len(obj.data.polygons) == 0:
            continue
        if len(obj.modifiers) > 0:
            for mod in list(obj.modifiers):
                if mod.type == "SUBSURF":
                    # Avoid multiplying medium/dense sub-meshes during modifier collapse
                    cap = 1 if len(obj.data.polygons) < 220 else 0
                    if cap == 0:
                        obj.modifiers.remove(mod)
                        continue
                    mod.levels = min(cap, mod.levels)
                    mod.render_levels = min(cap, mod.render_levels)
                elif mod.type == "ARMATURE" or (mod.type == "WIREFRAME" and len(obj.data.polygons) > 250):
                    obj.modifiers.remove(mod)
            if len(obj.modifiers) > 0:
                set_active(obj)
                try:
                    bpy.ops.object.convert(target="MESH")
                except Exception as exc:
                    print(f"Modifier convert fallback for {obj.name}: {exc}")

    bpy.context.view_layer.update()
    meshes = [o for o in list(bpy.data.objects) if o.type == "MESH"]
    for obj in meshes:
        if not obj.data or len(obj.data.polygons) == 0:
            continue
        mw = obj.matrix_world.copy()
        obj.parent = None
        obj.matrix_world = mathutils.Matrix.Identity(4)
        obj.data.transform(mw)
        # Re-orient normals if negative determinant (mirrored object)
        if mw.determinant() < 0:
            bm = bmesh.new()
            bm.from_mesh(obj.data)
            bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
            bm.to_mesh(obj.data)
            bm.free()
        obj.data.update()

    # Delete empty / zero-poly / camera / light / armature helpers
    for obj in list(bpy.data.objects):
        if obj.type != "MESH" or len(obj.data.polygons) == 0:
            bpy.data.objects.remove(obj, do_unlink=True)


def clear_stale_custom_normals(obj: bpy.types.Object) -> None:
    if not obj or obj.type != "MESH" or not obj.data:
        return
    if obj.data.has_custom_normals:
        set_active(obj)
        try:
            bpy.ops.mesh.customdata_custom_splitnormals_clear()
        except Exception:
            pass


def ensure_valid_uvs(obj: bpy.types.Object, tex_scale: float = 0.65) -> None:
    """Guarantee a valid non-degenerate UVMap via triplanar box projection if missing or collapsed."""
    if not obj or obj.type != "MESH" or not obj.data or len(obj.data.polygons) == 0:
        return
    mesh = obj.data
    needs_uv = len(mesh.uv_layers) == 0
    if not needs_uv:
        bm = bmesh.new()
        bm.from_mesh(mesh)
        uvl = bm.loops.layers.uv.active
        zero_uv = 0
        total = max(1, len(bm.faces))
        for f in bm.faces:
            if len(f.loops) >= 3:
                u0, u1, u2 = f.loops[0][uvl].uv, f.loops[1][uvl].uv, f.loops[2][uvl].uv
                area = abs((u1.x - u0.x) * (u2.y - u0.y) - (u2.x - u0.x) * (u1.y - u0.y))
                if area < 1e-8:
                    zero_uv += 1
        bm.free()
        if zero_uv > total * 0.08:
            needs_uv = True

    if not needs_uv:
        return

    bm = bmesh.new()
    bm.from_mesh(mesh)
    bm.normal_update()
    uvl = bm.loops.layers.uv.active or bm.loops.layers.uv.new("UVMap")
    for f in bm.faces:
        n = f.normal
        ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
        for lp in f.loops:
            co = lp.vert.co
            if az >= ax and az >= ay:
                u, v = co.x * tex_scale, co.y * tex_scale
            elif ax >= ay and ax >= az:
                u, v = co.y * tex_scale, co.z * tex_scale
            else:
                u, v = co.x * tex_scale, co.z * tex_scale
            lp[uvl].uv = (u, v)
    bm.to_mesh(mesh)
    bm.free()
    mesh.update()


def remove_flipped_duplicate_shells(obj: bpy.types.Object) -> None:
    """
    On dual-sided exports (e.g. Ferrari source) where exterior and interior copies occupy identical
    coordinates with opposite winding as separate topological islands, prune only the inward twin shells.
    """
    if not obj or obj.type != "MESH" or not obj.data or len(obj.data.polygons) < 4:
        return
    clear_stale_custom_normals(obj)
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bm.normal_update()
    bm.faces.ensure_lookup_table()

    visited = set()
    comps = []
    for f in bm.faces:
        if f.index in visited:
            continue
        stack = [f]
        comp = []
        visited.add(f.index)
        while stack:
            cf = stack.pop()
            comp.append(cf)
            for e in cf.edges:
                for nf in e.link_faces:
                    if nf.index not in visited:
                        visited.add(nf.index)
                        stack.append(nf)
        center = sum((cf.calc_center_median() for cf in comp), mathutils.Vector()) / float(len(comp))
        car_mid = mathutils.Vector((0.0, 0.0, 0.45))
        area_score = sum(
            (cf.calc_center_median() - car_mid).normalized().dot(cf.normal) * cf.calc_area()
            for cf in comp
        )
        comps.append({"faces": comp, "count": len(comp), "center": center, "score": area_score})

    used = set()
    drop_faces = []
    for i in range(len(comps)):
        if i in used:
            continue
        ci = comps[i]
        best_j = -1
        for j in range(i + 1, len(comps)):
            if j in used:
                continue
            cj = comps[j]
            if ci["count"] == cj["count"] and (ci["center"] - cj["center"]).length < 0.02:
                if (ci["score"] > 0) != (cj["score"] > 0) or abs(ci["score"] + cj["score"]) < abs(ci["score"]) * 0.5:
                    best_j = j
                    break
        if best_j >= 0:
            cj = comps[best_j]
            used.add(i)
            used.add(best_j)
            drop = cj if ci["score"] >= cj["score"] else ci
            drop_faces.extend(drop["faces"])

    if drop_faces:
        bmesh.ops.delete(bm, geom=drop_faces, context="FACES")
        loose_v = [v for v in bm.verts if len(v.link_faces) == 0]
        if loose_v:
            bmesh.ops.delete(bm, geom=loose_v, context="VERTS")
        bm.normal_update()
        bm.to_mesh(obj.data)
        obj.data.update()
        print(f"  Pruned {len(drop_faces)} flipped duplicate shell faces from {obj.name}")
    bm.free()


def clean_mesh_geometry(
    obj: bpy.types.Object,
    weld_dist: float = 0.00020,
    dedup_faces: bool = True,
) -> None:
    """Weld split seams, remove zero-area triangles, and delete same-winding duplicate faces safely."""
    if not obj or obj.type != "MESH" or not obj.data:
        return
    clear_stale_custom_normals(obj)
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bm.verts.ensure_lookup_table()
    bm.edges.ensure_lookup_table()
    bm.faces.ensure_lookup_table()

    if weld_dist > 0.0 and len(bm.verts) > 0:
        bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=weld_dist)

    bm.faces.ensure_lookup_table()
    deg = [f for f in bm.faces if f.calc_area() < 1e-8]
    if deg:
        bmesh.ops.delete(bm, geom=deg, context="FACES")

    if dedup_faces and len(bm.faces) > 1:
        bm.normal_update()
        groups: Dict[tuple, List[bmesh.types.BMFace]] = {}
        for f in bm.faces:
            key = tuple(sorted(v.index for v in f.verts))
            groups.setdefault(key, []).append(f)

        to_delete = []
        for f_list in groups.values():
            if len(f_list) <= 1:
                continue
            kept = [f_list[0]]
            for f in f_list[1:]:
                # Only drop same-direction coplanar duplicate triangles; never poke holes in opposite walls
                if any(f.normal.dot(k.normal) > 0.72 for k in kept):
                    to_delete.append(f)
                else:
                    kept.append(f)

        if to_delete:
            bmesh.ops.delete(bm, geom=to_delete, context="FACES")

    loose_v = [v for v in bm.verts if len(v.link_faces) == 0]
    if loose_v:
        bmesh.ops.delete(bm, geom=loose_v, context="VERTS")
    bm.normal_update()
    bm.to_mesh(obj.data)
    bm.free()
    obj.data.update()


def split_mirrored_pair(obj: bpy.types.Object, col: bpy.types.Collection) -> Tuple[bpy.types.Object, bpy.types.Object]:
    """
    Split a symmetrical +X / -X mirrored wheel or brake mesh into independent Left (+X)
    and Right (-X) objects so all 4 hubs steer and spin independently.
    """
    left = obj
    left.name = f"{obj.name}_L"
    right = obj.copy()
    right.data = obj.data.copy()
    right.name = f"{obj.name}_R"
    col.objects.link(right)

    for target, keep_positive in ((left, True), (right, False)):
        bm = bmesh.new()
        bm.from_mesh(target.data)
        bm.faces.ensure_lookup_table()
        del_faces = [
            f for f in bm.faces
            if ((f.calc_center_median().x < 0.0) if keep_positive else (f.calc_center_median().x >= 0.0))
        ]
        if del_faces:
            bmesh.ops.delete(bm, geom=del_faces, context="FACES")
        loose_v = [v for v in bm.verts if len(v.link_faces) == 0]
        if loose_v:
            bmesh.ops.delete(bm, geom=loose_v, context="VERTS")
        bm.to_mesh(target.data)
        bm.free()
        target.data.update()
    return left, right


def transform_all_meshes(matrix: mathutils.Matrix) -> None:
    for obj in bpy.data.objects:
        if obj.type == "MESH":
            obj.data.transform(matrix)
            obj.data.update()


def world_bbox(objs: List[bpy.types.Object]) -> Tuple[mathutils.Vector, mathutils.Vector]:
    xs, ys, zs = [], [], []
    for obj in objs:
        if obj.type != "MESH" or not obj.data.vertices:
            continue
        mw = obj.matrix_world
        for v in obj.data.vertices:
            p = mw @ v.co
            xs.append(p.x)
            ys.append(p.y)
            zs.append(p.z)
    return (
        mathutils.Vector((min(xs), min(ys), min(zs))),
        mathutils.Vector((max(xs), max(ys), max(zs))),
    )


def join_objects(objs: List[bpy.types.Object], name: str, collection: bpy.types.Collection) -> Optional[bpy.types.Object]:
    valid = [o for o in objs if o and o.name in bpy.data.objects and o.type == "MESH" and len(o.data.polygons) > 0]
    if not valid:
        return None
    if len(valid) == 1:
        obj = valid[0]
        obj.name = name
        if obj.data:
            obj.data.name = f"{name}_Mesh"
        ensure_in_collection(obj, collection)
        return obj
    select_only(valid)
    bpy.ops.object.join()
    joined = bpy.context.view_layer.objects.active
    joined.name = name
    if joined.data:
        joined.data.name = f"{name}_Mesh"
    ensure_in_collection(joined, collection)
    return joined


def ensure_in_collection(obj: bpy.types.Object, col: bpy.types.Collection) -> None:
    for c in list(obj.users_collection):
        c.objects.unlink(obj)
    col.objects.link(obj)


def _is_automotive_coat_material(mat_name: str) -> bool:
    ml = (mat_name or "").lower()
    return ("bodypaint" in ml) or ml.startswith("livery")


def set_smooth_with_sharp_edges(
    obj: bpy.types.Object,
    angle_deg: float = 36.0,
    weighted: bool = True,
) -> None:
    """Apply smooth automotive surface shading with sharp crease preservation and area-weighted normals."""
    if not obj or obj.type != "MESH" or not obj.data or len(obj.data.polygons) == 0:
        return
    clear_stale_custom_normals(obj)
    mesh = obj.data
    mat_names = [m.name if m else "" for m in mesh.materials]
    coat_slots = {idx for idx, mn in enumerate(mat_names) if _is_automotive_coat_material(mn)}
    bm = bmesh.new()
    bm.from_mesh(mesh)
    bm.normal_update()
    rad = math.radians(angle_deg)
    mat_seam_rad = math.radians(18.0)
    for f in bm.faces:
        f.smooth = True
    for e in bm.edges:
        if len(e.link_faces) == 2:
            f0, f1 = e.link_faces[0], e.link_faces[1]
            ang = f0.normal.angle(f1.normal, 0.0)
            m0, m1 = f0.material_index, f1.material_index
            diff_mat = m0 != m1
            # Keep BodyPaint <-> Livery stripes smoothly shaded across curved fenders/trunks
            if diff_mat and m0 in coat_slots and m1 in coat_slots:
                diff_mat = False
            e.smooth = (ang <= rad) and not (diff_mat and ang > mat_seam_rad)
        else:
            e.smooth = False
    bm.to_mesh(mesh)
    bm.free()
    mesh.update()

    if weighted and len(mesh.polygons) >= 12:
        set_active(obj)
        mod = obj.modifiers.new(name="_GT3_WeightedNormal", type="WEIGHTED_NORMAL")
        mod.mode = "FACE_AREA"
        mod.weight = 50
        mod.keep_sharp = True
        try:
            bpy.ops.object.modifier_apply(modifier=mod.name)
        except Exception:
            if mod.name in obj.modifiers:
                obj.modifiers.remove(mod)


def recenter_mesh_to_point(obj: bpy.types.Object, pivot_world: mathutils.Vector) -> None:
    """Shift vertices by -pivot_world and move obj.location to pivot_world."""
    if not obj or obj.type != "MESH":
        return
    t = mathutils.Matrix.Translation(-pivot_world)
    obj.data.transform(t)
    obj.data.update()
    obj.location = pivot_world


def _clamp_decimated_bounds(
    obj: bpy.types.Object,
    vmin: mathutils.Vector,
    vmax: mathutils.Vector,
    pad: float = 0.008,
) -> None:
    """Prevent DECIMATE COLLAPSE quadric blowups (tall/deep protruding spike vertices)."""
    if not obj or obj.type != "MESH" or not obj.data or len(obj.data.vertices) == 0:
        return
    changed = False
    lx0, ly0, lz0 = vmin.x - pad, vmin.y - pad, vmin.z - pad
    lx1, ly1, lz1 = vmax.x + pad, vmax.y + pad, vmax.z + pad
    for v in obj.data.vertices:
        nx = max(lx0, min(lx1, v.co.x))
        ny = max(ly0, min(ly1, v.co.y))
        nz = max(lz0, min(lz1, v.co.z))
        if nx != v.co.x or ny != v.co.y or nz != v.co.z:
            v.co.x, v.co.y, v.co.z = nx, ny, nz
            changed = True
    if changed:
        obj.data.update()
        clean_mesh_geometry(obj, weld_dist=0.0, dedup_faces=False)


def decimate_object(obj: bpy.types.Object, ratio: float, angle_deg: float = 38.0) -> None:
    if not obj or obj.type != "MESH" or ratio >= 0.99 or len(obj.data.polygons) < 120:
        return
    vs = obj.data.vertices
    if not vs:
        return
    vmin = mathutils.Vector((min(v.co.x for v in vs), min(v.co.y for v in vs), min(v.co.z for v in vs)))
    vmax = mathutils.Vector((max(v.co.x for v in vs), max(v.co.y for v in vs), max(v.co.z for v in vs)))
    clear_stale_custom_normals(obj)
    set_active(obj)
    mod = obj.modifiers.new(name="DecimateGT3", type="DECIMATE")
    mod.decimate_type = "COLLAPSE"
    mod.ratio = max(0.14, min(1.0, ratio))
    mod.use_collapse_triangulate = True
    bpy.ops.object.modifier_apply(modifier=mod.name)
    _clamp_decimated_bounds(obj, vmin, vmax)
    set_smooth_with_sharp_edges(obj, angle_deg, weighted=True)


def resize_packed_images(max_dim: int = 512) -> None:
    """Clamp all packed/loaded images to <= max_dim and remove unused displacement maps."""
    for img in list(bpy.data.images):
        lname = img.name.lower()
        if any(k in lname for k in ("displacement", "height", "logo", "emblem", "41xyq", "marble")):
            if img.users == 0 or "displacement" in lname or "height" in lname or "logo" in lname or "41xyq" in lname or "marble" in lname:
                bpy.data.images.remove(img)
                continue
        w, h = img.size[0], img.size[1]
        if w > max_dim or h > max_dim:
            scale = max_dim / float(max(w, h))
            nw = max(16, int(round(w * scale)))
            nh = max(16, int(round(h * scale)))
            img.scale(nw, nh)
            img.pack()


# ---------------------------------------------------------------------------
# PBR Material Factory (Blender 4.2 Principled BSDF + glTF Safe)
# ---------------------------------------------------------------------------


def make_pbr_material(
    name: str,
    color: Tuple[float, float, float],
    metallic: float = 0.0,
    roughness: float = 0.5,
    coat: float = 0.0,
    coat_roughness: float = 0.08,
    alpha: float = 1.0,
    emission: Optional[Tuple[float, float, float]] = None,
    emission_strength: float = 0.0,
    double_sided: bool = False,
) -> bpy.types.Material:
    if name in bpy.data.materials:
        mat = bpy.data.materials[name]
    else:
        mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    mat.use_backface_culling = not double_sided
    nt = mat.node_tree
    nt.nodes.clear()

    out = nt.nodes.new("ShaderNodeOutputMaterial")
    out.location = (300, 0)
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.location = (0, 0)
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    bsdf.inputs["Base Color"].default_value = (color[0], color[1], color[2], 1.0)
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Alpha"].default_value = alpha
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = coat
    if "Coat Roughness" in bsdf.inputs:
        bsdf.inputs["Coat Roughness"].default_value = coat_roughness
    if emission is not None and emission_strength > 0.0:
        bsdf.inputs["Emission Color"].default_value = (emission[0], emission[1], emission[2], 1.0)
        bsdf.inputs["Emission Strength"].default_value = emission_strength
    if alpha < 0.99:
        mat.blend_method = "BLEND" if hasattr(mat, "blend_method") else "BLEND"
    return mat


def make_carbon_fiber_material(name: str = "CarbonFiber") -> bpy.types.Material:
    """Create procedural woven twill carbon fiber packed as tiny tileable texture for crisp glTF PBR."""
    if name in bpy.data.materials:
        return bpy.data.materials[name]

    tex_name = "GT3_Carbon_Albedo"
    if tex_name not in bpy.data.images:
        size = 64
        yy, xx = np.mgrid[0:size, 0:size]
        # 2x2 twill weave
        twill = ((xx // 4 + yy // 4) % 2)
        diag = (((xx + yy) // 4) % 2)
        val = np.where(twill == 0, 0.05 + 0.04 * diag, 0.025 + 0.03 * (1 - diag))
        rgba = np.zeros((size, size, 4), dtype=np.float32)
        rgba[:, :, 0] = val
        rgba[:, :, 1] = val * 1.02
        rgba[:, :, 2] = val * 1.06
        rgba[:, :, 3] = 1.0
        img = bpy.data.images.new(tex_name, width=size, height=size, alpha=False)
        img.pixels.foreach_set(rgba.ravel())
        img.pack()
    else:
        img = bpy.data.images[tex_name]

    mat = make_pbr_material(name, (0.04, 0.043, 0.048), metallic=0.12, roughness=0.28, coat=0.75, coat_roughness=0.10)
    nt = mat.node_tree
    bsdf = next(n for n in nt.nodes if n.type == "BSDF_PRINCIPLED")
    tex_coord = nt.nodes.new("ShaderNodeTexCoord")
    mapping = nt.nodes.new("ShaderNodeMapping")
    mapping.inputs["Scale"].default_value = (10.0, 10.0, 10.0)
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = img
    nt.links.new(tex_coord.outputs["UV"], mapping.inputs["Vector"])
    nt.links.new(mapping.outputs["Vector"], tex.inputs["Vector"])
    nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    return mat


def replace_material_slot_map(obj: bpy.types.Object, mapping_fn) -> None:
    if not obj or obj.type != "MESH":
        return
    for i, m in enumerate(list(obj.data.materials)):
        mname = m.name if m else ""
        new_mat = mapping_fn(mname, obj.name)
        if new_mat is not None:
            obj.data.materials[i] = new_mat


def assign_single_material(obj: bpy.types.Object, mat: bpy.types.Material) -> None:
    if not obj or obj.type != "MESH":
        return
    obj.data.materials.clear()
    obj.data.materials.append(mat)


def add_material_slot(obj: bpy.types.Object, mat: bpy.types.Material) -> int:
    for idx, m in enumerate(obj.data.materials):
        if m == mat:
            return idx
    obj.data.materials.append(mat)
    return len(obj.data.materials) - 1


def paint_livery_planes(
    obj: bpy.types.Object,
    rules: List[Tuple[mathutils.Vector, mathutils.Vector, bpy.types.Material, callable]],
) -> None:
    """
    Slice geometry crisply along mathematical planes using bmesh.ops.bisect_plane
    and assign livery materials to matching face zones without Z-fighting.

    Each rule: (plane_co, plane_no, mat, predicate(face_center, face_normal) -> bool)
    Wait: simpler — pass a list of bisect planes first to cut crisp seams, then pass
    predicate(face_center, face_normal) -> material_name!
    """
    pass


def apply_bmesh_livery_cuts(
    obj: bpy.types.Object,
    plane_defs: List[Tuple[str, Tuple[float, float, float], Tuple[float, float, float]]],
    classify_signed_fn,
    mat_lookup: Dict[str, bpy.types.Material],
    paint_slot_names: Tuple[str, ...] = ("BodyPaint",),
) -> None:
    """
    Cut crisp GT3 racing stripes & two-tone zones directly into `obj` mesh topology
    using C-level bmesh.ops.bisect_plane, keeping vertices continuous (zero normal seams)
    and evaluating the EXACT same signed plane distances in `classify_signed_fn` so
    there are never stair-stepped polygon borders.
    """
    if not obj or obj.type != "MESH":
        return
    slot_for_key: Dict[str, int] = {}
    for k, mat in mat_lookup.items():
        slot_for_key[k] = add_material_slot(obj, mat)

    paint_indices = {
        idx
        for idx, m in enumerate(obj.data.materials)
        if m and (m.name in paint_slot_names or m.name.startswith("BodyPaint"))
    }
    if not paint_indices:
        return

    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bm.faces.ensure_lookup_table()

    compiled = []
    for key, co, no in plane_defs:
        v_co = mathutils.Vector(co)
        v_no = mathutils.Vector(no).normalized()
        compiled.append((key, v_co, v_no))

        target_geom = []
        target_edges = set()
        target_verts = set()
        for f in bm.faces:
            if f.material_index in paint_indices:
                target_geom.append(f)
                for e in f.edges:
                    target_edges.add(e)
                for v in f.verts:
                    target_verts.add(v)
        geom = list(target_verts) + list(target_edges) + target_geom
        if not geom:
            continue
        bmesh.ops.bisect_plane(
            bm,
            geom=geom,
            dist=0.0002,
            plane_co=v_co,
            plane_no=v_no,
            use_snap_center=False,
            clear_outer=False,
            clear_inner=False,
        )

    bm.faces.ensure_lookup_table()
    bm.normal_update()
    for f in bm.faces:
        if f.material_index in paint_indices:
            c = f.calc_center_median()
            dists = {name: v_no.dot(c - v_co) for name, v_co, v_no in compiled}
            mat_key = classify_signed_fn(c, f.normal, dists)
            if mat_key and mat_key in slot_for_key:
                f.material_index = slot_for_key[mat_key]

    bm.to_mesh(obj.data)
    bm.free()
    obj.data.update()


def purge_orphans() -> None:
    for _ in range(4):
        bpy.data.orphans_purge(do_local_ids=True, do_linked_ids=True, do_recursive=True)


# ---------------------------------------------------------------------------
# Procedural GT3 Racing Enhancements (Cockpit, Roll Cage, Splitter, Diffuser, Tow Hook)
# ---------------------------------------------------------------------------


def build_gt3_cockpit_and_wheel(
    collection: bpy.types.Collection,
    seat_pos: Tuple[float, float, float],
    wheel_pos: Tuple[float, float, float],
    wheel_tilt_deg: float = 22.0,
    mats: Dict[str, bpy.types.Material] = None,
) -> Tuple[bpy.types.Object, bpy.types.Object]:
    """
    Create a crisp interior bucket seat, roll cage tubular frame, carbon dashboard
    shroud (Interior), and separately pivoted GT3 butterfly steering wheel (InteriorSteeringWheel).
    """
    sx, sy, sz = seat_pos
    bm = bmesh.new()

    # 1. Floor tub & dashboard cowling
    def add_box(cx, cy, cz, dx, dy, dz):
        m = mathutils.Matrix.Translation((cx, cy, cz)) @ mathutils.Matrix.Diagonal((dx, dy, dz, 1.0))
        ret = bmesh.ops.create_cube(bm, size=1.0, matrix=m)
        return ret["verts"]

    add_box(0.0, sy + 0.05, sz - 0.30, 1.24, 1.35, 0.06)  # Carbon tub floor
    add_box(0.0, sy - 0.56, sz + 0.04, 1.22, 0.34, 0.24)  # Dashboard cowl

    # 2. Racing bucket seat (driver left +X and passenger bay brace)
    add_box(sx, sy + 0.12, sz - 0.18, 0.44, 0.48, 0.10)  # Seat base
    m_back = (
        mathutils.Matrix.Translation((sx, sy + 0.34, sz + 0.14))
        @ mathutils.Matrix.Rotation(math.radians(-16), 4, "X")
        @ mathutils.Matrix.Diagonal((0.44, 0.09, 0.62, 1.0))
    )
    bmesh.ops.create_cube(bm, size=1.0, matrix=m_back)
    # Side bolsters
    for side in (-1.0, 1.0):
        m_bol = (
            mathutils.Matrix.Translation((sx + side * 0.22, sy + 0.20, sz + 0.06))
            @ mathutils.Matrix.Diagonal((0.06, 0.38, 0.44, 1.0))
        )
        bmesh.ops.create_cube(bm, size=1.0, matrix=m_bol)

    # 3. Tubular GT3 Roll Cage (diagonal A/B-pillar & rear X-brace)
    def add_tube(p0, p1, radius=0.022):
        v0, v1 = mathutils.Vector(p0), mathutils.Vector(p1)
        vec = v1 - v0
        length = vec.length
        if length < 1e-3:
            return
        mid = (v0 + v1) * 0.5
        rot = vec.normalized().to_track_quat("Z", "Y").to_matrix().to_4x4()
        mat = mathutils.Matrix.Translation(mid) @ rot
        bmesh.ops.create_cone(
            bm, cap_ends=True, cap_tris=True, segments=10,
            radius1=radius, radius2=radius, depth=length, matrix=mat
        )

    w_cage = 0.50
    y_f, y_m, y_r = sy - 0.42, sy + 0.32, sy + 0.72
    z_lo, z_hi = sz - 0.26, sz + 0.42
    for side in (-1.0, 1.0):
        add_tube((side * w_cage, y_f, z_lo), (side * w_cage, y_f + 0.25, z_hi))
        add_tube((side * w_cage, y_f + 0.25, z_hi), (side * w_cage, y_m, z_hi))
        add_tube((side * w_cage, y_m, z_hi), (side * w_cage, y_m, z_lo))
        add_tube((side * w_cage, y_m, z_hi), (side * (w_cage * 0.9), y_r, z_lo + 0.14))
    add_tube((-w_cage, y_f + 0.25, z_hi), (w_cage, y_f + 0.25, z_hi))
    add_tube((-w_cage, y_m, z_hi), (w_cage, y_m, z_hi))
    add_tube((-w_cage, y_m, z_hi), (w_cage, y_r, z_lo + 0.14), 0.018)
    add_tube((w_cage, y_m, z_hi), (-w_cage, y_r, z_lo + 0.14), 0.018)

    interior_mesh = bpy.data.meshes.new("Interior_Mesh")
    bm.to_mesh(interior_mesh)
    bm.free()
    interior_obj = bpy.data.objects.new("Interior", interior_mesh)
    collection.objects.link(interior_obj)
    assign_single_material(interior_obj, mats["Interior"])
    set_smooth_with_sharp_edges(interior_obj, 45.0)

    # 4. Separate GT3 Butterfly Steering Wheel (origin = wheel_pos, local face towards +Y driver)
    sw_bm = bmesh.new()
    # Steering ring (two side grips + top/bottom flat carbon chord)
    segs = 20
    r_w = 0.145
    tilt = math.radians(wheel_tilt_deg)
    # Build centered at (0,0,0) in local coords tilted nicely
    # Steering rim sits in XZ plane (facing +Y driver -> -Y in Blender / -Z Three.js)
    m_hub = mathutils.Matrix.Rotation(tilt, 4, "X") @ mathutils.Matrix.Rotation(math.pi / 2, 4, "X")
    bmesh.ops.create_cone(
        sw_bm, cap_ends=True, cap_tris=True, segments=16,
        radius1=0.042, radius2=0.042, depth=0.045, matrix=m_hub
    )
    # Cross bar + flat grips
    for gx in (-0.135, 0.135):
        m_g = (
            mathutils.Matrix.Rotation(tilt, 4, "X")
            @ mathutils.Matrix.Translation((gx, 0.0, 0.0))
            @ mathutils.Matrix.Diagonal((0.032, 0.028, 0.14, 1.0))
        )
        bmesh.ops.create_cube(sw_bm, size=1.0, matrix=m_g)
    for gz in (-0.065, 0.065):
        m_b = (
            mathutils.Matrix.Rotation(tilt, 4, "X")
            @ mathutils.Matrix.Translation((0.0, 0.0, gz))
            @ mathutils.Matrix.Diagonal((0.26, 0.022, 0.024, 1.0))
        )
        bmesh.ops.create_cube(sw_bm, size=1.0, matrix=m_b)

    sw_mesh = bpy.data.meshes.new("InteriorSteeringWheel_Mesh")
    sw_bm.to_mesh(sw_mesh)
    sw_bm.free()
    sw_obj = bpy.data.objects.new("InteriorSteeringWheel", sw_mesh)
    collection.objects.link(sw_obj)
    sw_obj.location = mathutils.Vector(wheel_pos)
    assign_single_material(sw_obj, mats["CarbonFiber"])
    set_smooth_with_sharp_edges(sw_obj, 45.0)
    return interior_obj, sw_obj


def add_gt3_diffuser_strakes(
    collection: bpy.types.Collection,
    y_back: float,
    half_width: float,
    z_floor: float,
    mat: bpy.types.Material,
) -> bpy.types.Object:
    bm = bmesh.new()
    # Flush undertray rear plank + 4 crisp carbon aero strakes tucked cleanly inside bumper line
    m_plank = mathutils.Matrix.Translation((0.0, y_back - 0.24, z_floor)) @ mathutils.Matrix.Diagonal((half_width * 1.85, 0.34, 0.020, 1.0))
    bmesh.ops.create_cube(bm, size=1.0, matrix=m_plank)
    for xs in (-0.48, -0.18, 0.18, 0.48):
        m_fin = (
            mathutils.Matrix.Translation((xs, y_back - 0.20, z_floor + 0.048))
            @ mathutils.Matrix.Diagonal((0.020, 0.28, 0.095, 1.0))
        )
        bmesh.ops.create_cube(bm, size=1.0, matrix=m_fin)
    mesh = bpy.data.meshes.new("RearDiffuser_Mesh")
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new("RearDiffuser", mesh)
    collection.objects.link(obj)
    assign_single_material(obj, mat)
    return obj


def add_gt3_tow_hook(
    collection: bpy.types.Collection,
    pos: Tuple[float, float, float],
    mat_red: bpy.types.Material,
) -> bpy.types.Object:
    bm = bmesh.new()
    x, y, z = pos
    # Rectangular red anodized motorsport tow strap/ring extending cleanly forward (-Y)
    m1 = mathutils.Matrix.Translation((x, y - 0.04, z)) @ mathutils.Matrix.Diagonal((0.052, 0.09, 0.012, 1.0))
    bmesh.ops.create_cube(bm, size=1.0, matrix=m1)
    mesh = bpy.data.meshes.new("TowHook_Mesh")
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new("TowHook", mesh)
    collection.objects.link(obj)
    assign_single_material(obj, mat_red)
    return obj


# ---------------------------------------------------------------------------
# Wheel Pipeline (Hub Alignment, Decimation, Stationary Calipers, Verification)
# ---------------------------------------------------------------------------


def finalize_wheel_groups(
    col: bpy.types.Collection,
    car_root: bpy.types.Object,
    wheel_specs: List[Tuple[str, List[bpy.types.Object], List[bpy.types.Object], float]],
    wheel_decimate_ratio: float = 0.28,
) -> Dict[str, dict]:
    """
    Create standard hierarchy under `Wheels`:
      Wheels -> FrontLeft/FrontRight/RearLeft/RearRight (origin at true wheel hub center)
        -> Wheel_<slot> (tires + rims + rotors, vertices shifted to local 0,0,0)
        -> BrakePad_<slot> (calipers, vertices shifted to local 0,0,0 -> stationary in game)

    wheel_specs rows: (slot_name, spin_objs, caliper_objs, brake_offset_adjust)
    """
    wheels_empty = bpy.data.objects.new("Wheels", None)
    col.objects.link(wheels_empty)
    wheels_empty.parent = car_root

    measured = {}
    for slot, spin_objs, cal_objs, _ in wheel_specs:
        w_obj = join_objects(spin_objs, f"Wheel_{slot}", col)
        b_min, b_max = world_bbox([w_obj])
        hub = mathutils.Vector((
            0.5 * (b_min.x + b_max.x),
            0.5 * (b_min.y + b_max.y),
            0.5 * (b_min.z + b_max.z),
        ))
        wheel_radius = 0.5 * (b_max.z - b_min.z)

        if wheel_decimate_ratio < 0.99:
            decimate_object(w_obj, wheel_decimate_ratio)

        # Create pivot empty at true hub center
        pivot = bpy.data.objects.new(slot, None)
        col.objects.link(pivot)
        pivot.parent = wheels_empty
        pivot.location = hub

        # Shift wheel vertices to local (0,0,0) around hub
        w_obj.data.transform(mathutils.Matrix.Translation(-hub))
        w_obj.data.update()
        w_obj.parent = pivot
        w_obj.location = (0.0, 0.0, 0.0)
        set_smooth_with_sharp_edges(w_obj, 42.0)

        # Shift calipers into same local hub space if present
        if cal_objs:
            cal_obj = join_objects(cal_objs, f"BrakePad_{slot}", col)
            if cal_obj:
                if len(cal_obj.data.polygons) > 600:
                    decimate_object(cal_obj, min(0.45, 500.0 / float(len(cal_obj.data.polygons))))
                cal_obj.data.transform(mathutils.Matrix.Translation(-hub))
                cal_obj.data.update()
                cal_obj.parent = pivot
                cal_obj.location = (0.0, 0.0, 0.0)
                set_smooth_with_sharp_edges(cal_obj, 45.0)

        # Convert Blender coords -> Three.js / glTF coords: (x, z, -y)
        measured[slot] = {
            "gltf_x": round(hub.x, 4),
            "gltf_y": round(hub.z, 4),
            "gltf_z": round(-hub.y, 4),
            "radius": round(wheel_radius, 4),
            "width": round(b_max.x - b_min.x, 4),
            "blender_z_min": round(b_min.z, 4),
        }
    return measured


# ---------------------------------------------------------------------------
# Studio Render Sheet Generator (2x2 Grid: Front 3/4, Side, Rear 3/4, Top)
# ---------------------------------------------------------------------------


def render_studio_sheet(car_id: str, target_center: mathutils.Vector, out_path: pathlib.Path) -> None:
    scene = bpy.context.scene
    avail_engines = {e.identifier for e in scene.render.bl_rna.properties["engine"].enum_items}
    scene.render.engine = "BLENDER_EEVEE_NEXT" if "BLENDER_EEVEE_NEXT" in avail_engines else "BLENDER_EEVEE"
    scene.render.resolution_x = 960
    scene.render.resolution_y = 540
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"

    # Bright clean neutral studio world
    world = bpy.data.worlds.new("StudioWorld")
    scene.world = world
    world.use_nodes = True
    nt = world.node_tree
    bg = nt.nodes.get("Background")
    if bg:
        bg.inputs["Color"].default_value = (0.16, 0.19, 0.24, 1.0)
        bg.inputs["Strength"].default_value = 1.6

    # Clean matte asphalt showcase floor at Z=0
    floor_bm = bmesh.new()
    bmesh.ops.create_grid(floor_bm, x_segments=1, y_segments=1, size=24.0)
    floor_mesh = bpy.data.meshes.new("_RenderFloor")
    floor_bm.to_mesh(floor_mesh)
    floor_bm.free()
    floor_obj = bpy.data.objects.new("_RenderFloor", floor_mesh)
    scene.collection.objects.link(floor_obj)
    floor_obj.location = (0.0, 0.0, -0.002)
    floor_mat = make_pbr_material("_RenderFloorMat", (0.075, 0.082, 0.095), roughness=0.58)
    assign_single_material(floor_obj, floor_mat)

    # 3-Point studio lighting + overhead softbox
    lights = [
        ("KeyLight", "AREA", (5.5, -5.5, 5.2), 1600.0, 4.5, (1.0, 0.98, 0.94)),
        ("FillLight", "AREA", (-5.8, -3.5, 3.6), 900.0, 5.0, (0.85, 0.92, 1.0)),
        ("RimLight", "AREA", (0.5, 6.2, 4.0), 1100.0, 4.5, (0.95, 0.98, 1.0)),
        ("TopSoft", "AREA", (0.0, 0.0, 6.5), 750.0, 6.0, (1.0, 1.0, 1.0)),
    ]
    created_helpers = [floor_obj]
    for lname, ltype, lpos, energy, size, col_rgb in lights:
        ldata = bpy.data.lights.new(lname, type=ltype)
        ldata.energy = energy
        ldata.size = size
        ldata.color = col_rgb
        lobj = bpy.data.objects.new(lname, ldata)
        scene.collection.objects.link(lobj)
        lobj.location = lpos
        direction = (target_center - mathutils.Vector(lpos)).normalized()
        lobj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
        created_helpers.append(lobj)

    cam_data = bpy.data.cameras.new("_StudioCam")
    cam_data.lens = 50.0
    cam_obj = bpy.data.objects.new("_StudioCam", cam_data)
    scene.collection.objects.link(cam_obj)
    scene.camera = cam_obj
    created_helpers.append(cam_obj)

    # 4 views: Front 3/4, Side Profile, Rear 3/4, Top Plan (generous margin around spoilers & splitters)
    views = [
        ("front34", (5.4, -6.1, 1.80), target_center + mathutils.Vector((0.0, 0.0, 0.14)), 48.0),
        ("side", (7.6, 0.0, 1.00), target_center + mathutils.Vector((0.0, 0.0, 0.14)), 48.0),
        ("rear34", (-5.5, 6.2, 1.85), target_center + mathutils.Vector((0.0, 0.0, 0.14)), 48.0),
        ("top", (0.0, 0.02, 10.6), mathutils.Vector((0.0, 0.0, 0.4)), 44.0),
    ]

    tile_paths = []
    for tag, cam_pos, aim, lens in views:
        cam_data.lens = lens
        cam_obj.location = cam_pos
        d = (aim - mathutils.Vector(cam_pos)).normalized()
        up = "Y" if tag != "top" else "Y"
        cam_obj.rotation_euler = d.to_track_quat("-Z", up).to_euler()
        tmp_png = out_path.parent / f"_tmp_{car_id}_{tag}.png"
        scene.render.filepath = str(tmp_png)
        bpy.ops.render.render(write_still=True)
        tile_paths.append(tmp_png)

    # Stitch 4 x (960x540) into 1920x1080 sheet via Blender Image pixel buffer
    sheet = bpy.data.images.new(f"sheet_{car_id}", width=1920, height=1080, alpha=False)
    canvas = np.zeros((1080, 1920, 4), dtype=np.float32)
    # Blender images are bottom-to-top rows!
    offsets = [
        (540, 0),    # Top-Left: front34
        (540, 960),  # Top-Right: side
        (0, 0),      # Bottom-Left: rear34
        (0, 960),    # Bottom-Right: top
    ]
    for (row0, col0), tp in zip(offsets, tile_paths):
        im = bpy.data.images.load(str(tp))
        arr = np.empty(960 * 540 * 4, dtype=np.float32)
        im.pixels.foreach_get(arr)
        arr = arr.reshape((540, 960, 4))
        canvas[row0 : row0 + 540, col0 : col0 + 960, :] = arr
        bpy.data.images.remove(im)
        tp.unlink(missing_ok=True)

    # Subtle 2px divider lines between quadrants
    canvas[539:541, :, :3] = 0.05
    canvas[:, 959:961, :3] = 0.05
    canvas[:, :, 3] = 1.0

    sheet.pixels.foreach_set(canvas.ravel())
    sheet.filepath_raw = str(out_path)
    sheet.file_format = "PNG"
    sheet.save()
    bpy.data.images.remove(sheet)

    for h in created_helpers:
        bpy.data.objects.remove(h, do_unlink=True)


# ---------------------------------------------------------------------------
# Export & Physics Verification
# ---------------------------------------------------------------------------


def _strip_unused_attributes(obj: bpy.types.Object) -> None:
    if obj.type != "MESH" or not obj.data:
        return
    mesh = obj.data
    while len(mesh.uv_layers) > 1:
        mesh.uv_layers.remove(mesh.uv_layers[-1])
    used_attrs = set()
    for mat in mesh.materials:
        if mat and mat.use_nodes and mat.node_tree:
            for node in mat.node_tree.nodes:
                if node.type in {"VERTEX_COLOR", "ATTRIBUTE"}:
                    name = getattr(node, "layer_name", None) or getattr(node, "attribute_name", None)
                    if name:
                        used_attrs.add(name)
    for attr in list(mesh.color_attributes):
        if attr.name not in used_attrs:
            mesh.color_attributes.remove(attr)


def _weld_split_vertices(obj: bpy.types.Object, merge_dist: float = 0.00020, sharp_deg: float = 36.0) -> None:
    if obj.type != "MESH" or not obj.data or len(obj.data.vertices) < 32:
        return
    mesh = obj.data
    clear_stale_custom_normals(obj)
    bm = bmesh.new()
    bm.from_mesh(mesh)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=merge_dist)
    deg = [f for f in bm.faces if f.calc_area() < 1e-8]
    if deg:
        bmesh.ops.delete(bm, geom=deg, context="FACES")
    if len(bm.edges) > 0:
        bmesh.ops.dissolve_degenerate(bm, dist=0.00010, edges=bm.edges[:])
    bm.normal_update()
    bm.to_mesh(mesh)
    bm.free()
    mesh.update()
    set_smooth_with_sharp_edges(obj, sharp_deg, weighted=True)


def _pin_material_seams(obj: bpy.types.Object, include_open_bounds: bool = False) -> str | None:
    if obj.type != "MESH" or not obj.data or len(obj.data.materials) <= 1:
        return None
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    pin_verts = set()
    for edge in bm.edges:
        if include_open_bounds and len(edge.link_faces) == 1:
            pin_verts.add(edge.verts[0].index)
            pin_verts.add(edge.verts[1].index)
        elif len(edge.link_faces) >= 2 and len({f.material_index for f in edge.link_faces}) > 1:
            pin_verts.add(edge.verts[0].index)
            pin_verts.add(edge.verts[1].index)
    bm.free()
    if not pin_verts:
        return None
    vg_name = "_gt3_seam_pin"
    if vg_name in obj.vertex_groups:
        obj.vertex_groups.remove(obj.vertex_groups[vg_name])
    vg = obj.vertex_groups.new(name=vg_name)
    vg.add(sorted(pin_verts), 1.0, "REPLACE")
    return vg_name


def _decimate_with_seams(obj: bpy.types.Object, ratio: float, pin_seams: bool = False, min_polys: int = 240) -> None:
    if obj.type != "MESH" or not obj.data or len(obj.data.polygons) < min_polys:
        return
    vs = obj.data.vertices
    if not vs:
        return
    vmin = mathutils.Vector((min(v.co.x for v in vs), min(v.co.y for v in vs), min(v.co.z for v in vs)))
    vmax = mathutils.Vector((max(v.co.x for v in vs), max(v.co.y for v in vs), max(v.co.z for v in vs)))
    clear_stale_custom_normals(obj)
    vg_name = _pin_material_seams(obj) if pin_seams else None
    bpy.context.view_layer.objects.active = obj
    mod = obj.modifiers.new(name="_GT3_LODDecimate", type="DECIMATE")
    mod.decimate_type = "COLLAPSE"
    mod.ratio = max(0.14, min(1.0, ratio))
    mod.use_collapse_triangulate = True
    if vg_name:
        mod.vertex_group = vg_name
        mod.invert_vertex_group = True
    try:
        bpy.ops.object.modifier_apply(modifier=mod.name)
    except Exception:
        if mod.name in obj.modifiers:
            obj.modifiers.remove(mod)
    if vg_name and vg_name in obj.vertex_groups:
        obj.vertex_groups.remove(obj.vertex_groups[vg_name])
    _clamp_decimated_bounds(obj, vmin, vmax)
    crease = 48.0 if obj.name == "Glass" else (44.0 if obj.name == "Body" else 36.0)
    set_smooth_with_sharp_edges(obj, crease, weighted=True)


def _export_with_sharp_splits(
    car_root: bpy.types.Object,
    out_path: pathlib.Path,
    common_kwargs: dict,
) -> None:
    """Snapshot welded mesh data, split sharp edges cleanly so glTF preserves panel creases & mirrors, export, and restore."""
    subtree: List[bpy.types.Object] = []
    stack = [car_root]
    while stack:
        o = stack.pop()
        subtree.append(o)
        stack.extend(list(o.children))

    backups: Dict[bpy.types.Object, bpy.types.Mesh] = {}
    for o in subtree:
        if o.type == "MESH" and o.data and len(o.data.polygons) > 0:
            backups[o] = o.data.copy()
            set_active(o)
            mod = o.modifiers.new(name="_GT3_EdgeSplit", type="EDGE_SPLIT")
            mod.use_edge_angle = False
            mod.use_edge_sharp = True
            try:
                bpy.ops.object.modifier_apply(modifier=mod.name)
            except Exception:
                if mod.name in o.modifiers:
                    o.modifiers.remove(mod)

    bpy.ops.object.select_all(action="DESELECT")
    for o in subtree:
        o.select_set(True)
    bpy.context.view_layer.objects.active = car_root
    bpy.ops.export_scene.gltf(filepath=str(out_path), **common_kwargs)

    for o, orig_mesh in backups.items():
        split_mesh = o.data
        o.data = orig_mesh
        bpy.data.meshes.remove(split_mesh, do_unlink=True)


def export_car_glbs(
    car_id: str,
    car_root: bpy.types.Object,
    decimate_targets: List[bpy.types.Object],
) -> None:
    for o in bpy.data.objects:
        if o.type == "MESH" and o.data and len(o.data.polygons) > 0:
            _strip_unused_attributes(o)
            is_glass = o.name == "Glass"
            crease = 48.0 if is_glass else (44.0 if o.name == "Body" else 36.0)
            clean_mesh_geometry(o, weld_dist=0.00020, dedup_faces=(o.name in {"Body", "Glass", "Headlights", "Mirrors", "RearWing"}))
            ensure_valid_uvs(o, tex_scale=0.65)
            set_smooth_with_sharp_edges(o, crease, weighted=True)

    common_kwargs = dict(
        export_format="GLB",
        export_yup=True,
        use_selection=True,
        export_apply=True,
        export_materials="EXPORT",
        export_normals=True,
        export_draco_mesh_compression_enable=True,
        export_draco_mesh_compression_level=7,
        export_draco_position_quantization=14,
        export_draco_normal_quantization=11,
        export_draco_texcoord_quantization=12,
    )

    # LOD0
    lod0_path = OUT_MODELS / f"{car_id}.glb"
    _export_with_sharp_splits(car_root, lod0_path, common_kwargs)

    # LOD1 (~52% body/wheels silhouette; conservative on Interior/Chassis to prevent decimate artifacts)
    for o in decimate_targets:
        if o.type != "MESH":
            continue
        if o.name in {"Interior", "Chassis"} or "SteeringWheel" in o.name:
            _decimate_with_seams(o, 0.56, pin_seams=False, min_polys=550)
        elif o.name.startswith("Wheel_"):
            _decimate_with_seams(o, 0.48, pin_seams=False)
        else:
            _decimate_with_seams(o, 0.52, pin_seams=True)
    lod1_path = OUT_MODELS / f"{car_id}_lod1.glb"
    _export_with_sharp_splits(car_root, lod1_path, common_kwargs)

    # LOD2 (~42% of LOD1 -> compact distant geometry without extreme degenerate vertex spikes)
    for o in decimate_targets:
        if o.type != "MESH":
            continue
        if o.name in {"Interior", "Chassis"} or "SteeringWheel" in o.name:
            _decimate_with_seams(o, 0.50, pin_seams=False, min_polys=450)
        elif o.name.startswith("Wheel_"):
            _decimate_with_seams(o, 0.42, pin_seams=False)
        else:
            _decimate_with_seams(o, 0.40, pin_seams=True)
    lod2_path = OUT_MODELS / f"{car_id}_lod2.glb"
    _export_with_sharp_splits(car_root, lod2_path, common_kwargs)

    for p in (lod0_path, lod1_path, lod2_path):
        print(f"EXPORTED {p.name}: {p.stat().st_size / 1024:.1f} KB")


# ---------------------------------------------------------------------------
# CAR 1: BMW M4 GT3 (CC0 Seatla Morake -> M Motorsport White / Blue / Red)
# ---------------------------------------------------------------------------


def build_bmw_m4_gt3() -> dict:
    car_id = "bmw-m4-gt3"
    bpy.ops.wm.open_mainfile(filepath=str(SRC_DIR / "src_car1_bmw_m4.blend"))

    # Remove brand logo image badges (clean open-source redistribution) & empties
    remove_names = {"Circle.001", "Circle.002", "Circle.006", "Circle.010", "Plane.063", "Plane.064", "Plane.065", "Plane.081"}
    for n in remove_names:
        if n in bpy.data.objects:
            bpy.data.objects.remove(bpy.data.objects[n], do_unlink=True)

    bake_world_transforms_and_flatten()

    # Source M4 is already Nose=-Y, +X=Left, +Z=Up, width=2.12, len=5.00.
    # Identify 4 wheel meshes & brake meshes BEFORE scaling to measure axle centers cleanly
    wheel_names = {
        "FrontLeft": ["mycar-wheel.Ft.L.002"],
        "FrontRight": ["mycar-wheel.Ft.L.015"],
        "RearLeft": ["mycar-wheel.Ft.L.001"],
        "RearRight": ["mycar-wheel.Ft.L.003"],
    }
    brake_names = {
        "FrontLeft": ["mycar-wheelbrake.Ft.L.002"],
        "FrontRight": ["mycar-wheelbrake.Ft.L.006"],
        "RearLeft": ["mycar-wheelbrake.Ft.L.001"],
        "RearRight": ["mycar-wheelbrake.Ft.L.003"],
    }

    all_meshes = [o for o in bpy.data.objects if o.type == "MESH"]
    wheel_objs_all = [bpy.data.objects[n] for lst in wheel_names.values() for n in lst]
    bmin, bmax = world_bbox(all_meshes)
    wmin, wmax = world_bbox(wheel_objs_all)

    # Center lateral X=0, center Y at midpoint of front & rear axle, ground tire bottom at Z=0
    fl_min, fl_max = world_bbox([bpy.data.objects[wheel_names["FrontLeft"][0]]])
    rl_min, rl_max = world_bbox([bpy.data.objects[wheel_names["RearLeft"][0]]])
    y_axle_mid = 0.5 * (0.5 * (fl_min.y + fl_max.y) + 0.5 * (rl_min.y + rl_max.y))
    x_mid = 0.5 * (bmin.x + bmax.x)

    # Scale gently to authentic BMW M4 GT3 length (~4.78 m) & keep wheels round & grounded
    cur_len = bmax.y - bmin.y
    scale = 4.78 / cur_len
    mat_norm = (
        mathutils.Matrix.Diagonal((scale, scale, scale, 1.0))
        @ mathutils.Matrix.Translation((-x_mid, -y_axle_mid, -wmin.z))
    )
    transform_all_meshes(mat_norm)

    # Create clean collection & CarRoot
    col = bpy.context.scene.collection
    car_root = bpy.data.objects.new("CarRoot", None)
    col.objects.link(car_root)

    # Materials
    mats = {
        "BodyPaint": make_pbr_material("BodyPaint", (0.94, 0.96, 0.98), metallic=0.06, roughness=0.14, coat=0.92),
        "LiveryBlue": make_pbr_material("LiveryBlue", (0.012, 0.14, 0.56), metallic=0.25, roughness=0.16, coat=0.88),
        "LiveryCyan": make_pbr_material("LiveryCyan", (0.04, 0.48, 0.90), metallic=0.20, roughness=0.16, coat=0.88),
        "LiveryRed": make_pbr_material("LiveryRed", (0.82, 0.025, 0.04), metallic=0.18, roughness=0.16, coat=0.88),
        "CarbonFiber": make_carbon_fiber_material("CarbonFiber"),
        "Glass": make_pbr_material("Glass", (0.02, 0.03, 0.045), metallic=0.08, roughness=0.04, coat=0.95, alpha=0.40),
        "LightLensClear": make_pbr_material("LightLensClear", (0.92, 0.95, 1.0), metallic=0.02, roughness=0.04, coat=0.95, alpha=0.12),
        "Headlights": make_pbr_material("Headlights", (1.0, 0.96, 0.72), roughness=0.08, emission=(1.0, 0.93, 0.58), emission_strength=9.0),
        "Taillights": make_pbr_material("Taillights", (0.95, 0.03, 0.03), roughness=0.10, emission=(1.0, 0.05, 0.02), emission_strength=7.5),
        "Interior": make_pbr_material("Interior", (0.07, 0.08, 0.095), metallic=0.22, roughness=0.65),
        "MetalDark": make_pbr_material("MetalDark", (0.10, 0.11, 0.13), metallic=0.85, roughness=0.32),
        "GrilleDark": make_pbr_material("GrilleDark", (0.025, 0.025, 0.03), metallic=0.45, roughness=0.50),
        "Chrome": make_pbr_material("Chrome", (0.80, 0.82, 0.85), metallic=0.96, roughness=0.14),
        "Tire": make_pbr_material("Tire", (0.032, 0.034, 0.038), metallic=0.02, roughness=0.84),
        "Rim": make_pbr_material("Rim", (0.15, 0.17, 0.20), metallic=0.90, roughness=0.24),
        "BrakeDisc": make_pbr_material("BrakeDisc", (0.50, 0.52, 0.56), metallic=0.92, roughness=0.28),
        "BrakeCaliper": make_pbr_material("BrakeCaliper", (0.80, 0.04, 0.04), metallic=0.48, roughness=0.24, coat=0.55),
    }

    # Categorize BMW M4 parts accurately
    cabin_glass_names = {"Plane.028"}
    # Include outer light cover bezels Plane.017 (front lens) & Plane.031 (rear smoked lens) so LEDs shine cleanly!
    light_lens_names = {"Plane.024", "Plane.058", "Plane.060", "Plane.017", "Plane.031"}
    headlight_names = {"Plane.019", "Plane.022", "Plane.023", "Plane.026", "Plane.057", "Plane.059", "Plane.061", "Plane.062"}
    taillight_names = {"Plane.029", "Plane.046", "Plane.054", "Plane.055", "Plane.056", "Plane.069"}
    wing_names = {"Spolier Wing", "Wing", "Wing tip", "Wing tip ring", "Spoiler Stands", "Spoiler Mounts", "Mount Stand fasteners", "Mount Stand fasteners "}
    mirror_names = {"Plane.034", "Plane.035", "Plane.036", "Plane.037", "Plane.038", "Plane.043"}
    diffuser_names = {"Plane.007", "Plane.008", "Plane.073"}
    # Upper-body & main paint shells:
    body_main_names = {"Plane.002", "Plane.004", "Plane.009", "Plane.011", "Plane.070", "Plane.071", "Plane.072", "Plane.074", "Plane.076", "Plane.077"}

    excluded = set().union(
        cabin_glass_names, light_lens_names, headlight_names, taillight_names, wing_names, mirror_names, diffuser_names, body_main_names,
        *(wheel_names.values()), *(brake_names.values())
    )
    chassis_names = [o.name for o in all_meshes if o.name not in excluded]

    # Map materials on wheels & brakes cleanly (keep forged rim / tire / rotor contrast!)
    def map_wheel_mat(mname, oname):
        ml = mname.lower()
        if "tyre" in ml or "side wall" in ml or "rubber" in ml:
            return mats["Tire"]
        if "disk" in ml or "disc" in ml:
            return mats["BrakeDisc"]
        if "clipper" in ml or "caliper" in ml:
            return mats["BrakeCaliper"]
        if "rim" in ml or "logo" in ml:
            return mats["Rim"]
        return mats["MetalDark"]

    for slot in ("FrontLeft", "FrontRight", "RearLeft", "RearRight"):
        for n in wheel_names[slot] + brake_names[slot]:
            replace_material_slot_map(bpy.data.objects[n], map_wheel_mat)

    # Map Bodywork materials cleanly before joining Body & adding crisp M Motorsport livery
    def map_body_mat(mname, oname):
        ml = mname.lower()
        if "dark body" in ml or oname in {"Plane.009", "Plane.011"}:
            return mats["BodyPaint"]
        if "carbon" in ml or "splitter" in ml:
            return mats["CarbonFiber"]
        return mats["GrilleDark"]

    for n in body_main_names:
        replace_material_slot_map(bpy.data.objects[n], map_body_mat)

    body_obj = join_objects([bpy.data.objects[n] for n in body_main_names], "Body", col)
    body_obj.parent = car_root

    # Cut & apply razor-sharp BMW M4 GT3 Livery: White base, Blue upper body, Red & Cyan motorsport stripes
    livery_planes = [
        ("x_r_in",   (-0.44, 0.0, 0.0), (1.0, 0.0, 0.0)),
        ("x_l_in",   ( 0.44, 0.0, 0.0), (1.0, 0.0, 0.0)),
        ("x_r_mid",  (-0.52, 0.0, 0.0), (1.0, 0.0, 0.0)),
        ("x_l_mid",  ( 0.52, 0.0, 0.0), (1.0, 0.0, 0.0)),
        ("x_r_out",  (-0.68, 0.0, 0.0), (1.0, 0.0, 0.0)),
        ("x_l_out",  ( 0.68, 0.0, 0.0), (1.0, 0.0, 0.0)),
        # Longitudinal transitions
        ("y_nose",   ( 0.0, -1.78, 0.0), (0.0, 1.0, 0.0)),
        ("y_door",   ( 0.0, -0.58, 0.0), (0.0, 1.0, 0.0)),
        ("y_rear",   ( 0.0,  1.88, 0.0), (0.0, 1.0, 0.0)),
        # Sleek 4-plane tapered BMW M Tricolor diagonal side slash!
        ("diag_1",   ( 0.0, 0.20, 0.44), (0.0, -0.40, 0.9165)),
        ("diag_2",   ( 0.0, 0.20, 0.52), (0.0, -0.40, 0.9165)),
        ("diag_3",   ( 0.0, 0.20, 0.60), (0.0, -0.40, 0.9165)),
        ("diag_4",   ( 0.0, 0.20, 0.76), (0.0, -0.40, 0.9165)),
        # Upper beltline & lower chin lip cuts
        ("z_belt",   ( 0.0, 0.0,  0.90), (0.0, 0.0, 1.0)),
        ("z_chin",   ( 0.0, 0.0,  0.34), (0.0, 0.0, 1.0)),
    ]

    def classify_bmw_livery(c: mathutils.Vector, n: mathutils.Vector, d: Dict[str, float]):
        in_center_44 = d["x_r_in"] > 0 and d["x_l_in"] < 0
        in_band_52 = (d["x_r_mid"] > 0 and d["x_l_mid"] < 0) and not in_center_44
        outside_68 = d["x_r_out"] < 0 or d["x_l_out"] > 0

        # Blue upper hood powerdome, roof & rear decklid + subtle red pinstriping
        if d["y_nose"] > 0 and d["z_belt"] > -0.15:
            if in_center_44:
                return "LiveryBlue"
            if in_band_52:
                return "LiveryRed"

        # Sleek M Tricolor diagonal slash across side skirt -> door -> rear haunch
        if outside_68 and d["y_door"] > 0 and d["y_rear"] < 0:
            if d["diag_3"] > 0 and d["diag_4"] < 0:
                return "LiveryBlue"
            if d["diag_2"] > 0 and d["diag_3"] < 0:
                return "LiveryCyan"
            if d["diag_1"] > 0 and d["diag_2"] < 0:
                return "LiveryRed"

        return "BodyPaint"

    apply_bmesh_livery_cuts(body_obj, livery_planes, classify_bmw_livery, mats, paint_slot_names=("BodyPaint",))
    clean_mesh_geometry(body_obj)
    set_smooth_with_sharp_edges(body_obj, 42.0)

    # Glass (Cabin smoked + crystal clear light covers)
    for n in light_lens_names:
        assign_single_material(bpy.data.objects[n], mats["LightLensClear"])
    for n in cabin_glass_names:
        assign_single_material(bpy.data.objects[n], mats["Glass"])
    glass_obj = join_objects([bpy.data.objects[n] for n in (cabin_glass_names | light_lens_names)], "Glass", col)
    glass_obj.parent = car_root
    decimate_object(glass_obj, 0.55)
    set_smooth_with_sharp_edges(glass_obj, 45.0)

    # Headlights & Taillights
    hl_obj = join_objects([bpy.data.objects[n] for n in headlight_names], "Headlights", col)
    assign_single_material(hl_obj, mats["Headlights"])
    hl_obj.parent = car_root

    tl_obj = join_objects([bpy.data.objects[n] for n in taillight_names], "Taillights", col)
    assign_single_material(tl_obj, mats["Taillights"])
    tl_obj.parent = car_root

    # Mirrors (Carbon / Red M-mirror accent)
    mirror_obj = join_objects([bpy.data.objects[n] for n in mirror_names], "Mirrors", col)
    assign_single_material(mirror_obj, mats["CarbonFiber"])
    mirror_obj.parent = car_root
    decimate_object(mirror_obj, 0.50)

    # Rear Wing (Carbon main foil + clean Blue endplates + Red trim + Metal pylons)
    def map_wing_mat(mname, oname):
        ml = mname.lower()
        if "silver" in ml or "hinge" in ml:
            return mats["MetalDark"]
        if "white" in ml and "ring" in oname.lower():
            return mats["LiveryRed"]
        if "fins" in ml:
            return mats["LiveryBlue"]
        return mats["CarbonFiber"]

    for n in wing_names:
        replace_material_slot_map(bpy.data.objects[n], map_wing_mat)
    wing_obj = join_objects([bpy.data.objects[n] for n in wing_names], "RearWing", col)
    wing_obj.parent = car_root
    decimate_object(wing_obj, 0.50)

    # Rear Diffuser + added GT3 vertical aero strakes
    for n in diffuser_names:
        replace_material_slot_map(bpy.data.objects[n], lambda *_: mats["CarbonFiber"])
    diff_base = [bpy.data.objects[n] for n in diffuser_names]
    diff_strakes = add_gt3_diffuser_strakes(col, y_back=2.12, half_width=0.66, z_floor=0.22, mat=mats["CarbonFiber"])
    diff_obj = join_objects(diff_base + [diff_strakes], "RearDiffuser", col)
    diff_obj.parent = car_root
    decimate_object(diff_obj, 0.55)

    # Chassis & Splitter & Kidney Grille
    def map_chassis_mat(mname, oname):
        ml = mname.lower()
        if "splitter" in ml or "carbon" in ml or "front diffuser" in oname.lower():
            return mats["CarbonFiber"]
        if "grill" in ml or "jet black" in ml or "wiper" in ml:
            return mats["GrilleDark"]
        if "exhaust" in ml or "silver" in ml:
            return mats["Chrome"]
        if "red" in ml:
            return mats["Taillights"]
        return mats["MetalDark"]

    # Replace duplicate grille layer Plane.052 cleanly to keep Chassis poly budget crisp
    for drop_n in ("Plane.052",):
        if drop_n in bpy.data.objects:
            bpy.data.objects.remove(bpy.data.objects[drop_n], do_unlink=True)
    chassis_names = [n for n in chassis_names if n != "Plane.052"]

    # Drop bright grey rear deck trim Plane.010 slightly inside Interior so it doesn't peek behind glass
    for n in ("Plane.010",):
        if n in bpy.data.objects:
            o = bpy.data.objects[n]
            o.data.transform(mathutils.Matrix.Translation((0.0, 0.0, -0.025)))
            o.data.update()

    for n in chassis_names:
        replace_material_slot_map(bpy.data.objects[n], map_chassis_mat)
        if n in {"Circle", "Plane.051", "Plane.013", "Plane.078", "Plane.080"}:
            decimate_object(bpy.data.objects[n], 0.25)
    tow_obj = add_gt3_tow_hook(col, (0.34, -2.26, 0.30), mats["LiveryRed"])
    chassis_obj = join_objects([bpy.data.objects[n] for n in chassis_names] + [tow_obj], "Chassis", col)
    chassis_obj.parent = car_root
    decimate_object(chassis_obj, 0.35)
    clean_mesh_geometry(chassis_obj)
    decimate_object(hl_obj, 0.25)
    decimate_object(tl_obj, 0.30)

    # GT3 Cockpit + Roll Cage + Steering Wheel
    interior_obj, sw_obj = build_gt3_cockpit_and_wheel(
        col, seat_pos=(0.34, 0.10, 0.68), wheel_pos=(0.34, -0.34, 0.85), mats=mats
    )
    interior_obj.parent = car_root
    sw_obj.parent = car_root

    # Finalize 4 wheels & stationary calipers
    wheel_specs = [
        (slot, [bpy.data.objects[n] for n in wheel_names[slot]], [bpy.data.objects[n] for n in brake_names[slot]], 0.0)
        for slot in ("FrontLeft", "FrontRight", "RearLeft", "RearRight")
    ]
    measured_wheels = finalize_wheel_groups(col, car_root, wheel_specs, wheel_decimate_ratio=0.22)

    return finalize_export_and_render(car_id, car_root, measured_wheels, mats, max_lod0_polys=62000)


# ---------------------------------------------------------------------------
# Shared Normalization, Auto-Wheel Detection, GT3 Aero & Export Pipeline
# ---------------------------------------------------------------------------


def auto_pair_wheels_and_brakes(
    wheel_candidates: List[bpy.types.Object],
    caliper_candidates: List[bpy.types.Object],
    exclude_wheel_substrs: Tuple[str, ...] = (),
) -> Dict[str, Tuple[List[bpy.types.Object], List[bpy.types.Object]]]:
    """
    Group spinning wheel parts (`FrontLeft`, `FrontRight`, `RearLeft`, `RearRight`) by signed (X, Y)
    centroid (Nose=-Y, Left=+X), and match each brake caliper to its nearest wheel hub.
    """
    buckets = {k: [] for k in ("FrontLeft", "FrontRight", "RearLeft", "RearRight")}
    for obj in wheel_candidates:
        lname = obj.name.lower()
        if any(s in lname for s in exclude_wheel_substrs):
            continue
        bmin, bmax = world_bbox([obj])
        c = 0.5 * (bmin + bmax)
        if c.y < 0:
            slot = "FrontLeft" if c.x >= 0 else "FrontRight"
        else:
            slot = "RearLeft" if c.x >= 0 else "RearRight"
        buckets[slot].append(obj)

    wheel_hubs = {}
    for slot, objs in buckets.items():
        bmin, bmax = world_bbox(objs)
        wheel_hubs[slot] = 0.5 * (bmin + bmax)

    calipers = {k: [] for k in buckets}
    for obj in caliper_candidates:
        bmin, bmax = world_bbox([obj])
        c = 0.5 * (bmin + bmax)
        best_slot = min(wheel_hubs.keys(), key=lambda s: (c - wheel_hubs[s]).length)
        calipers[best_slot].append(obj)

    return {s: (buckets[s], calipers[s]) for s in buckets}


def normalize_to_gt3_ground(
    rot_z_deg: float,
    target_length: float,
    wheel_spin_objs: List[bpy.types.Object],
    extra_target_width: Optional[float] = None,
) -> None:
    """
    Rotate scene around Z so Nose=-Y, center lateral X=0, center Y at axle midpoint,
    uniformly scale (and optionally adjust width cleanly) to target GT3 length, and seat tire bottoms at Z=0.
    """
    if abs(rot_z_deg) > 1e-3:
        transform_all_meshes(mathutils.Matrix.Rotation(math.radians(rot_z_deg), 4, "Z"))

    all_meshes = [o for o in bpy.data.objects if o.type == "MESH"]
    bmin, bmax = world_bbox(all_meshes)
    wmin, _ = world_bbox(wheel_spin_objs)

    # Axle Y midpoint computed from Front wheels (<0) and Rear wheels (>0)
    f_objs = [o for o in wheel_spin_objs if 0.5 * (world_bbox([o])[0].y + world_bbox([o])[1].y) < 0.5 * (bmin.y + bmax.y)]
    r_objs = [o for o in wheel_spin_objs if o not in f_objs]
    if f_objs and r_objs:
        fy0, fy1 = world_bbox(f_objs)
        ry0, ry1 = world_bbox(r_objs)
        y_mid = 0.5 * (0.5 * (fy0.y + fy1.y) + 0.5 * (ry0.y + ry1.y))
    else:
        y_mid = 0.5 * (bmin.y + bmax.y)

    x_mid = 0.5 * (bmin.x + bmax.x)
    cur_len = max(0.5, bmax.y - bmin.y)
    s_uni = target_length / cur_len
    sx = (extra_target_width / max(0.5, bmax.x - bmin.x)) if extra_target_width else s_uni

    mat_norm = (
        mathutils.Matrix.Diagonal((sx, s_uni, s_uni, 1.0))
        @ mathutils.Matrix.Translation((-x_mid, -y_mid, -wmin.z))
    )
    transform_all_meshes(mat_norm)


def build_base_gt3_materials(
    primary_rgb: Tuple[float, float, float],
    metallic: float = 0.18,
    roughness: float = 0.16,
    extras: Optional[Dict[str, bpy.types.Material]] = None,
) -> Dict[str, bpy.types.Material]:
    mats = {
        "BodyPaint": make_pbr_material("BodyPaint", primary_rgb, metallic=metallic, roughness=roughness, coat=0.92),
        "CarbonFiber": make_carbon_fiber_material("CarbonFiber"),
        "Glass": make_pbr_material("Glass", (0.025, 0.035, 0.05), metallic=0.08, roughness=0.04, coat=0.95, alpha=0.40),
        "LightLensClear": make_pbr_material("LightLensClear", (0.92, 0.95, 1.0), metallic=0.02, roughness=0.04, coat=0.95, alpha=0.14),
        "Headlights": make_pbr_material("Headlights", (1.0, 0.96, 0.72), roughness=0.08, emission=(1.0, 0.94, 0.62), emission_strength=9.0),
        "Taillights": make_pbr_material("Taillights", (0.95, 0.03, 0.03), roughness=0.10, emission=(1.0, 0.05, 0.02), emission_strength=7.5),
        "Interior": make_pbr_material("Interior", (0.065, 0.072, 0.085), metallic=0.22, roughness=0.66),
        "MetalDark": make_pbr_material("MetalDark", (0.10, 0.11, 0.13), metallic=0.85, roughness=0.32),
        "GrilleDark": make_pbr_material("GrilleDark", (0.025, 0.026, 0.032), metallic=0.45, roughness=0.52),
        "Chrome": make_pbr_material("Chrome", (0.80, 0.82, 0.85), metallic=0.96, roughness=0.14),
        "Tire": make_pbr_material("Tire", (0.032, 0.034, 0.038), metallic=0.02, roughness=0.84),
        "Rim": make_pbr_material("Rim", (0.15, 0.17, 0.20), metallic=0.90, roughness=0.24),
        "BrakeDisc": make_pbr_material("BrakeDisc", (0.50, 0.52, 0.56), metallic=0.92, roughness=0.28),
        "BrakeCaliper": make_pbr_material("BrakeCaliper", (0.80, 0.05, 0.05), metallic=0.48, roughness=0.24, coat=0.55),
    }
    if extras:
        mats.update(extras)
    return mats


def add_gt3_aero_package(
    col: bpy.types.Collection,
    y_front: float,
    y_rear: float,
    half_width: float,
    z_splitter: float,
    z_wing: float,
    y_wing: float,
    wing_span: float,
    mat_carbon: bpy.types.Material,
    mat_metal: bpy.types.Material,
    mat_endplate: bpy.types.Material,
    add_skirts: bool = True,
    add_splitter: bool = True,
    nose_taper: float = 0.22,
    canard_offset: float = 0.44,
) -> Tuple[Optional[bpy.types.Object], bpy.types.Object]:
    """
    Sculpt cambered carbon GT3 RearWing (foil + swan-neck mounts + contoured endplates)
    and contoured wedge-tapered carbon front splitter + fender canards + side skirts.
    """
    aero_bm = bmesh.new()
    if add_splitter:
        # Tapered curved carbon front splitter hugging wedge & GT bumper noses cleanly
        hw = half_width * 0.88
        y0 = y_front - 0.01  # nose tip leading edge
        y1 = y_front + nose_taper  # swept-back fender corner edge
        y_in = y1 + 0.24  # undertray anchor well inside front valance
        z_lo, z_hi = z_splitter - 0.011, z_splitter + 0.011
        ring_lo = [
            aero_bm.verts.new((-hw, y_in, z_lo)),
            aero_bm.verts.new(( hw, y_in, z_lo)),
            aero_bm.verts.new(( hw, y1,   z_lo)),
            aero_bm.verts.new(( hw * 0.45, y0, z_lo)),
            aero_bm.verts.new((-hw * 0.45, y0, z_lo)),
            aero_bm.verts.new((-hw, y1,   z_lo)),
        ]
        ring_hi = [
            aero_bm.verts.new((-hw, y_in, z_hi)),
            aero_bm.verts.new(( hw, y_in, z_hi)),
            aero_bm.verts.new(( hw, y1,   z_hi)),
            aero_bm.verts.new(( hw * 0.45, y0, z_hi)),
            aero_bm.verts.new((-hw * 0.45, y0, z_hi)),
            aero_bm.verts.new((-hw, y1,   z_hi)),
        ]
        aero_bm.faces.new(list(reversed(ring_lo)))
        aero_bm.faces.new(ring_hi)
        n = len(ring_lo)
        for i in range(n):
            j = (i + 1) % n
            aero_bm.faces.new([ring_lo[i], ring_lo[j], ring_hi[j], ring_hi[i]])
        bmesh.ops.recalc_face_normals(aero_bm, faces=aero_bm.faces)
    if add_skirts:
        skirt_len = (y_rear - y_front) * 0.42
        for s in (-1.0, 1.0):
            m_sk = (
                mathutils.Matrix.Translation((s * (half_width * 0.85), 0.0, z_splitter + 0.01))
                @ mathutils.Matrix.Diagonal((0.07, skirt_len, 0.020, 1.0))
            )
            bmesh.ops.create_cube(aero_bm, size=1.0, matrix=m_sk)

    front_aero_obj = None
    if len(aero_bm.verts) > 0:
        am = bpy.data.meshes.new("_GT3AeroKit_Mesh")
        aero_bm.to_mesh(am)
        front_aero_obj = bpy.data.objects.new("_GT3AeroKit", am)
        col.objects.link(front_aero_obj)
        assign_single_material(front_aero_obj, mat_carbon)
        set_active(front_aero_obj)
        bev = front_aero_obj.modifiers.new("_AeroBevel", type="BEVEL")
        bev.width = 0.0045
        bev.segments = 2
        bev.limit_method = "ANGLE"
        bev.angle_limit = math.radians(32)
        try:
            bpy.ops.object.modifier_apply(modifier=bev.name)
        except Exception:
            if bev.name in front_aero_obj.modifiers:
                front_aero_obj.modifiers.remove(bev)
        clean_mesh_geometry(front_aero_obj, weld_dist=0.0001)
        set_smooth_with_sharp_edges(front_aero_obj, 36.0, weighted=True)
    aero_bm.free()

    # Swan-Neck GT3 Rear Wing (Foil=Carbon, Swan-Neck Pylons=MetalDark, Endplates=mat_endplate)
    w_bm = bmesh.new()
    m_foil = (
        mathutils.Matrix.Translation((0.0, y_wing, z_wing))
        @ mathutils.Matrix.Rotation(math.radians(-9), 4, "X")
        @ mathutils.Matrix.Diagonal((wing_span, 0.28, 0.028, 1.0))
    )
    bmesh.ops.create_cube(w_bm, size=1.0, matrix=m_foil)
    m_gurney = (
        mathutils.Matrix.Translation((0.0, y_wing + 0.135, z_wing + 0.028))
        @ mathutils.Matrix.Diagonal((wing_span, 0.016, 0.032, 1.0))
    )
    bmesh.ops.create_cube(w_bm, size=1.0, matrix=m_gurney)

    foil_faces = set(w_bm.faces)
    for s in (-1.0, 1.0):
        px = s * (wing_span * 0.24)
        m_v = (
            mathutils.Matrix.Translation((px, y_wing - 0.12, z_wing - 0.20))
            @ mathutils.Matrix.Rotation(math.radians(22), 4, "X")
            @ mathutils.Matrix.Diagonal((0.026, 0.10, 0.42, 1.0))
        )
        bmesh.ops.create_cube(w_bm, size=1.0, matrix=m_v)
        m_top = (
            mathutils.Matrix.Translation((px, y_wing - 0.03, z_wing + 0.018))
            @ mathutils.Matrix.Diagonal((0.026, 0.15, 0.030, 1.0))
        )
        bmesh.ops.create_cube(w_bm, size=1.0, matrix=m_top)
    pylon_faces = set(w_bm.faces) - foil_faces

    for s in (-1.0, 1.0):
        m_ep = (
            mathutils.Matrix.Translation((s * (wing_span * 0.5 + 0.012), y_wing + 0.01, z_wing - 0.01))
            @ mathutils.Matrix.Diagonal((0.018, 0.34, 0.18, 1.0))
        )
        bmesh.ops.create_cube(w_bm, size=1.0, matrix=m_ep)
    endplate_faces = set(w_bm.faces) - foil_faces - pylon_faces

    for f in foil_faces:
        f.material_index = 0
    for f in pylon_faces:
        f.material_index = 1
    for f in endplate_faces:
        f.material_index = 2

    wm = bpy.data.meshes.new("RearWing_Mesh")
    w_bm.to_mesh(wm)
    w_bm.free()
    wing_obj = bpy.data.objects.new("RearWing", wm)
    col.objects.link(wing_obj)
    wing_obj.data.materials.append(mat_carbon)
    wing_obj.data.materials.append(mat_metal)
    wing_obj.data.materials.append(mat_endplate)
    set_active(wing_obj)
    w_bev = wing_obj.modifiers.new("_WingBevel", type="BEVEL")
    w_bev.width = 0.0055
    w_bev.segments = 2
    w_bev.limit_method = "ANGLE"
    w_bev.angle_limit = math.radians(32)
    try:
        bpy.ops.object.modifier_apply(modifier=w_bev.name)
    except Exception:
        if w_bev.name in wing_obj.modifiers:
            wing_obj.modifiers.remove(w_bev)
    clean_mesh_geometry(wing_obj, weld_dist=0.0001)
    set_smooth_with_sharp_edges(wing_obj, 36.0, weighted=True)
    return front_aero_obj, wing_obj


def _remove_faces_by_predicate(obj: bpy.types.Object, pred) -> int:
    """Delete polygon faces matching pred(poly_center, mat_name) cleanly via bmesh."""
    if not obj or obj.type != "MESH" or not obj.data or len(obj.data.polygons) == 0:
        return 0
    mats = obj.data.materials
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bm.faces.ensure_lookup_table()
    to_del = []
    for f in bm.faces:
        c = f.calc_center_median()
        mn = mats[f.material_index].name if f.material_index < len(mats) and mats[f.material_index] else ""
        if pred(c, mn):
            to_del.append(f)
    if to_del:
        bmesh.ops.delete(bm, geom=to_del, context="FACES")
        bm.to_mesh(obj.data)
        obj.data.update()
    bm.free()
    return len(to_del)


def build_ferrari_circular_taillights(
    col: bpy.types.Collection,
    mats: Dict[str, bpy.types.Material],
) -> Tuple[bpy.types.Object, bpy.types.Object]:
    """
    Build clean, high-precision 48-segment Ferrari 296 GT3 circular halo taillights
    with recessed matte black housing sleeves and jewel optic centers (zero coplanar
    CAD layering or Z-fighting). Returns (taillight_rings_obj, pod_housings_obj).
    """
    tl_bm = bmesh.new()
    hs_bm = bmesh.new()
    n_seg = 48
    pods = [(0.7906, 0.8920), (-0.7825, 0.8920)]

    def add_annulus_tube(bm, cx, cz, r_in, r_out, y_back, y_front, mat_idx=0):
        rb_o, rb_i, rf_o, rf_i = [], [], [], []
        for k in range(n_seg):
            ang = 2.0 * math.pi * k / n_seg
            ca, sa = math.cos(ang), math.sin(ang)
            rb_o.append(bm.verts.new((cx + r_out * ca, y_back, cz + r_out * sa)))
            rf_o.append(bm.verts.new((cx + r_out * ca, y_front, cz + r_out * sa)))
            rf_i.append(bm.verts.new((cx + r_in * ca, y_front, cz + r_in * sa)))
            rb_i.append(bm.verts.new((cx + r_in * ca, y_back, cz + r_in * sa)))
        for k in range(n_seg):
            kn = (k + 1) % n_seg
            for quad in (
                (rb_o[k], rb_o[kn], rf_o[kn], rf_o[k]),
                (rf_o[k], rf_o[kn], rf_i[kn], rf_i[k]),
                (rf_i[k], rf_i[kn], rb_i[kn], rb_i[k]),
                (rb_i[k], rb_i[kn], rb_o[kn], rb_o[k]),
            ):
                f = bm.faces.new(quad)
                f.material_index = mat_idx

    def add_disc(bm, cx, cz, r, y, mat_idx=0):
        ring = [
            bm.verts.new((cx + r * math.cos(2.0 * math.pi * k / n_seg), y, cz + r * math.sin(2.0 * math.pi * k / n_seg)))
            for k in range(n_seg)
        ]
        ctr = bm.verts.new((cx, y + 0.002, cz))
        for k in range(n_seg):
            kn = (k + 1) % n_seg
            f = bm.faces.new((ctr, ring[kn], ring[k]))
            f.material_index = mat_idx

    for cx, cz in pods:
        # 1. Outer recessed matte-black housing collar tucked 6mm behind halo ring (never protrudes over fender)
        add_annulus_tube(hs_bm, cx, cz, r_in=0.052, r_out=0.078, y_back=1.825, y_front=1.904, mat_idx=0)
        # 2. Inner dark optic cup backplate
        add_disc(hs_bm, cx, cz, r=0.056, y=1.898, mat_idx=0)
        # 3. Crisp thin chrome optical ring seated cleanly inside the recessed cup
        add_annulus_tube(hs_bm, cx, cz, r_in=0.041, r_out=0.047, y_back=1.901, y_front=1.907, mat_idx=1)
        # 4. Crisp outer luminous crimson LED halo ring (clear of body brow & dark sleeve)
        add_annulus_tube(tl_bm, cx, cz, r_in=0.054, r_out=0.074, y_back=1.906, y_front=1.918, mat_idx=0)
        # 5. Center ruby jewel brake optic dome
        add_disc(tl_bm, cx, cz, r=0.036, y=1.908, mat_idx=0)

    # Dark recessed backing baffles behind left/right rear grille pockets & trunk-line hairline
    # Prevents grey background void from showing behind perforated grille slats
    for bx_a, bx_b, by, bz_lo, bz_hi in (
        ( 0.42,  0.80, 1.855, 0.770, 0.905),
        (-0.80, -0.42, 1.855, 0.770, 0.905),
        (-0.56,  0.56, 1.945, 0.905, 0.955),
    ):
        bm_ret = bmesh.ops.create_cube(
            hs_bm,
            size=1.0,
            matrix=(
                mathutils.Matrix.Translation((0.5 * (bx_a + bx_b), by, 0.5 * (bz_lo + bz_hi)))
                @ mathutils.Matrix.Diagonal((abs(bx_b - bx_a), 0.006, abs(bz_hi - bz_lo), 1.0))
            ),
        )
        for bv in bm_ret["verts"]:
            for bf in bv.link_faces:
                bf.material_index = 0

    bmesh.ops.recalc_face_normals(tl_bm, faces=tl_bm.faces)
    bmesh.ops.recalc_face_normals(hs_bm, faces=hs_bm.faces)

    tl_m = bpy.data.meshes.new("_FerrariHaloPods_Mesh")
    tl_bm.to_mesh(tl_m)
    tl_bm.free()
    tl_pod_obj = bpy.data.objects.new("_FerrariHaloPods", tl_m)
    col.objects.link(tl_pod_obj)
    assign_single_material(tl_pod_obj, mats["Taillights"])
    set_smooth_with_sharp_edges(tl_pod_obj, 48.0, weighted=True)

    hs_m = bpy.data.meshes.new("_FerrariPodHousings_Mesh")
    hs_bm.to_mesh(hs_m)
    hs_bm.free()
    hs_obj = bpy.data.objects.new("_FerrariPodHousings", hs_m)
    col.objects.link(hs_obj)
    hs_obj.data.materials.append(mats["GrilleDark"])
    hs_obj.data.materials.append(mats["Chrome"])
    set_smooth_with_sharp_edges(hs_obj, 42.0, weighted=True)
    return tl_pod_obj, hs_obj


def build_ferrari_coupe_roof(
    col: bpy.types.Collection,
    mat_paint: bpy.types.Material,
    mat_glass: bpy.types.Material,
    mat_blackout: bpy.types.Material,
) -> Tuple[bpy.types.Object, bpy.types.Object, bpy.types.Object]:
    """
    Sculpt a smooth enclosed GT3 coupe roof panel + C-pillar flying buttresses +
    opaque inner windshield header sunstrip/headliner + flush side windows so the
    Ferrari 296 GT3 has a gap-free coupe roofline matching the windshield header arch.
    """
    bm = bmesh.new()
    # 9-point transverse profile tangent across the Spyder windshield header arch (x_mid ~ +0.004)
    # Station 0 tucks cleanly inside the upper windshield header flange (y=-0.395) to avoid any step/notch
    stations = [
        (-0.435, 0.610, 1.142, 1.242, 0.018),
        (-0.340, 0.652, 1.166, 1.260, 0.024),
        (-0.140, 0.686, 1.182, 1.268, 0.028),
        ( 0.140, 0.695, 1.186, 1.267, 0.028),
        ( 0.420, 0.672, 1.168, 1.246, 0.028),
        ( 0.720, 0.618, 1.124, 1.192, 0.026),
        ( 1.020, 0.556, 1.060, 1.102, 0.024),
        ( 1.320, 0.505, 0.990, 1.012, 0.022),
    ]
    ts = (-1.0, -0.82, -0.58, -0.30, 0.0, 0.30, 0.58, 0.82, 1.0)
    rings = []
    for y, hw, z_edge, z_crown, thick in stations:
        drop = z_crown - z_edge
        top_row = []
        bot_row = []
        for t in ts:
            x = 0.004 + hw * t
            # Smooth super-elliptic arch matches the real Ferrari A-pillar / windshield header profile
            arch = 0.34 * (t ** 2) + 0.66 * (t ** 4)
            z = z_crown - drop * arch
            top_row.append(bm.verts.new((x, y, z)))
            bot_row.append(bm.verts.new((0.004 + hw * 0.955 * t, y, z - thick)))
        rings.append((top_row, bot_row))

    n_cols = len(ts) - 1
    for i in range(len(rings) - 1):
        t0, b0 = rings[i]
        t1, b1 = rings[i + 1]
        for j in range(n_cols):
            bm.faces.new([t0[j], t0[j + 1], t1[j + 1], t1[j]])
            bm.faces.new([b1[j], b1[j + 1], b0[j + 1], b0[j]])
        bm.faces.new([t0[0], t1[0], b1[0], b0[0]])
        bm.faces.new([t1[n_cols], t0[n_cols], b0[n_cols], b1[n_cols]])
    for j in range(n_cols):
        bm.faces.new([rings[0][0][j + 1], rings[0][0][j], rings[0][1][j], rings[0][1][j + 1]])
        bm.faces.new([rings[-1][0][j], rings[-1][0][j + 1], rings[-1][1][j + 1], rings[-1][1][j]])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)

    roof_mesh = bpy.data.meshes.new("_FerrariCoupeRoof_Mesh")
    bm.to_mesh(roof_mesh)
    bm.free()
    roof_obj = bpy.data.objects.new("_FerrariCoupeRoof", roof_mesh)
    col.objects.link(roof_obj)
    assign_single_material(roof_obj, mat_paint)
    set_smooth_with_sharp_edges(roof_obj, 46.0)

    # Flush opaque matte black GT3 windshield sunstrip / header inner blackout + roof headliner
    # Kept strictly inside glass surface (>=10mm below windshield glass plane)
    bbm = bmesh.new()
    visor_rows = [
        (-0.515, 0.575, 1.108, 1.176),
        (-0.455, 0.602, 1.128, 1.202),
        (-0.375, 0.612, 1.134, 1.226),
        ( 0.050, 0.640, 1.142, 1.230),
        ( 0.600, 0.585, 1.102, 1.168),
    ]
    v_rings = []
    for y, hw, z_e, z_c in visor_rows:
        drop = z_c - z_e
        row = []
        for t in ts:
            x = 0.004 + hw * t
            z = z_c - drop * (0.34 * (t ** 2) + 0.66 * (t ** 4))
            row.append(bbm.verts.new((x, y, z)))
        v_rings.append(row)
    for i in range(len(v_rings) - 1):
        for j in range(n_cols):
            bbm.faces.new([v_rings[i][j], v_rings[i][j + 1], v_rings[i + 1][j + 1], v_rings[i + 1][j]])
    bmesh.ops.recalc_face_normals(bbm, faces=bbm.faces)
    bl_mesh = bpy.data.meshes.new("_FerrariHeaderBlackout_Mesh")
    bbm.to_mesh(bl_mesh)
    bbm.free()
    bl_obj = bpy.data.objects.new("_FerrariHeaderBlackout", bl_mesh)
    col.objects.link(bl_obj)
    assign_single_material(bl_obj, mat_blackout)
    set_smooth_with_sharp_edges(bl_obj, 46.0)

    # Full flush smoked side windows tucking cleanly under the roof rail and behind A-pillar
    gbm = bmesh.new()
    for s in (-1.0, 1.0):
        pts = [
            gbm.verts.new((0.004 + s * 0.625, -0.39, 1.150)),
            gbm.verts.new((0.004 + s * 0.678, -0.02, 1.182)),
            gbm.verts.new((0.004 + s * 0.670,  0.35, 1.170)),
            gbm.verts.new((0.004 + s * 0.610,  0.70, 1.100)),
            gbm.verts.new((0.004 + s * 0.745,  0.66, 0.840)),
            gbm.verts.new((0.004 + s * 0.755, -0.35, 0.830)),
        ]
        gbm.faces.new(pts if s > 0 else list(reversed(pts)))
    bmesh.ops.recalc_face_normals(gbm, faces=gbm.faces)
    gm = bpy.data.meshes.new("_FerrariSideGlass_Mesh")
    gbm.to_mesh(gm)
    gbm.free()
    g_obj = bpy.data.objects.new("_FerrariSideGlass", gm)
    col.objects.link(g_obj)
    assign_single_material(g_obj, mat_glass)
    return roof_obj, g_obj, bl_obj


def add_bentley_continental_fascia(
    col: bpy.types.Collection,
    y_nose: float,
    mats: Dict[str, bpy.types.Material],
) -> Tuple[bpy.types.Object, bpy.types.Object, bpy.types.Object]:
    """
    Add flush twin carbon hood extraction louvers nestled into the Continental hood bulge
    (without protruding front bricks or floating lights).
    Returns (hood_vents_obj, dummy_empty, dummy_empty2).
    """
    ch_bm = bmesh.new()
    for s in (-1.0, 1.0):
        m_lv = (
            mathutils.Matrix.Translation((s * 0.34, -1.28, 0.80))
            @ mathutils.Matrix.Rotation(math.radians(9), 4, "X")
            @ mathutils.Matrix.Diagonal((0.28, 0.44, 0.018, 1.0))
        )
        bmesh.ops.create_cube(ch_bm, size=1.0, matrix=m_lv)
    ch_m = bpy.data.meshes.new("_BentleyHoodVents_Mesh")
    ch_bm.to_mesh(ch_m)
    ch_bm.free()
    ch_obj = bpy.data.objects.new("_BentleyHoodVents", ch_m)
    col.objects.link(ch_obj)
    assign_single_material(ch_obj, mats["CarbonFiber"])
    return ch_obj, None, None


def claim_done(objs: List[bpy.types.Object]) -> None:
    for o in objs:
        if o and o.name in bpy.data.objects:
            o["gt3_done"] = 1


def unmark_all() -> None:
    for o in bpy.data.objects:
        if "gt3_done" in o:
            del o["gt3_done"]


def add_wheelhouse_arch_liners(
    col: bpy.types.Collection,
    axles: List[Tuple[float, float, float]],
    mat: bpy.types.Material,
) -> bpy.types.Object:
    """Build recessed matte dark wheel-well arch liners (Front/Rear left & right) so open fender vents/arches show solid wheel wells."""
    bm = bmesh.new()
    for x_inner, y_c, radius in axles:
        r_arch = radius + 0.042
        for sx in (-1.0, 1.0):
            x_in = sx * x_inner
            x_out = sx * (x_inner + 0.26)
            ring_a = []
            ring_b = []
            for k in range(13):
                ang = math.radians(-18 + k * 18)  # -18° to +198° semicircular arch
                yc = y_c - math.cos(ang) * r_arch
                zc = max(0.08, radius + math.sin(ang) * r_arch)
                ring_a.append(bm.verts.new((x_in, yc, zc)))
                ring_b.append(bm.verts.new((x_out, yc, zc)))
            for k in range(12):
                bm.faces.new(
                    [ring_a[k], ring_a[k + 1], ring_b[k + 1], ring_b[k]]
                    if sx > 0
                    else [ring_b[k], ring_b[k + 1], ring_a[k + 1], ring_a[k]]
                )
            # Inner vertical wheelhouse bulkhead wall closing inward gap behind front fender louver
            center_v = bm.verts.new((x_in, y_c, radius * 0.95))
            for k in range(12):
                bm.faces.new(
                    [ring_a[k], center_v, ring_a[k + 1]]
                    if sx > 0
                    else [ring_a[k + 1], center_v, ring_a[k]]
                )
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    m = bpy.data.meshes.new("_WheelhouseLiners_Mesh")
    bm.to_mesh(m)
    bm.free()
    obj = bpy.data.objects.new("_WheelhouseLiners", m)
    col.objects.link(obj)
    assign_single_material(obj, mat)
    set_smooth_with_sharp_edges(obj, 42.0, weighted=False)
    return obj


def finalize_export_and_render(
    car_id: str,
    car_root: bpy.types.Object,
    measured_wheels: Dict[str, dict],
    mats: Dict[str, bpy.types.Material],
    max_lod0_polys: int = 62000,
) -> dict:
    unmark_all()
    purge_orphans()
    bpy.context.view_layer.update()

    # Repair normals, weld split panels, remove coplanar internal backfaces, and build clean UVs BEFORE poly check & render
    for o in list(bpy.data.objects):
        if o.type == "MESH" and o.data and len(o.data.polygons) > 0:
            _strip_unused_attributes(o)
            is_glass = o.name == "Glass"
            clean_mesh_geometry(
                o,
                weld_dist=0.00020,
                dedup_faces=(o.name in {"Body", "Glass", "Headlights", "Mirrors", "RearWing", "Taillights"}),
            )
            ensure_valid_uvs(o, tex_scale=0.65)
            set_smooth_with_sharp_edges(o, 48.0 if is_glass else (44.0 if o.name == "Body" else 36.0), weighted=True)

    # Enforce polycount budget cleanly: trim dense Chassis/Interior/Lights first so wheels stay round!
    for _pass in range(5):
        total_polys = sum(len(o.data.polygons) for o in bpy.data.objects if o.type == "MESH")
        if total_polys <= max_lod0_polys:
            break
        reducible = [
            o for o in bpy.data.objects
            if o.type == "MESH"
            and (
                (o.name in {"Interior", "Headlights", "Taillights", "Glass", "RearWing"} and len(o.data.polygons) > 2200)
                or (o.name == "Chassis" and len(o.data.polygons) > 4800)
                or (o.name.startswith("Wheel_") and len(o.data.polygons) > 4800)
            )
        ]
        if not reducible:
            break
        factor = max(0.32, min(0.82, (max_lod0_polys * 0.85) / float(total_polys)))
        for o in reducible:
            decimate_object(o, factor)
            clean_mesh_geometry(o)
            ensure_valid_uvs(o, tex_scale=0.65)
            is_trans = o.name in {"Glass", "Headlights", "Taillights"}
            set_smooth_with_sharp_edges(o, 48.0 if is_trans else 36.0, weighted=True)

    bpy.context.view_layer.update()
    total_polys = sum(len(o.data.polygons) for o in bpy.data.objects if o.type == "MESH")
    print(f"[{car_id}] LOD0 TOTAL_POLYS={total_polys}")

    all_final = [o for o in bpy.data.objects if o.type == "MESH"]
    fmin, fmax = world_bbox(all_final)
    metrics = {
        "id": car_id,
        "polys_lod0": total_polys,
        "length": round(fmax.y - fmin.y, 4),
        "width": round(fmax.x - fmin.x, 4),
        "height": round(fmax.z - fmin.z, 4),
        "wheelBase": round(abs(measured_wheels["FrontLeft"]["gltf_z"] - measured_wheels["RearLeft"]["gltf_z"]), 4),
        "trackHalfWidth": round(0.5 * (abs(measured_wheels["FrontLeft"]["gltf_x"]) + abs(measured_wheels["RearLeft"]["gltf_x"])), 4),
        "wheelRadius": round(measured_wheels["FrontLeft"]["radius"], 4),
        "wheels": measured_wheels,
    }
    print(f"METRICS {car_id}: {metrics}")

    resize_packed_images(max_dim=512)
    bpy.ops.wm.save_as_mainfile(filepath=str(OUT_BLENDS / f"{car_id}.blend"))
    render_studio_sheet(car_id, mathutils.Vector((0.0, 0.0, 0.56)), OUT_RENDERS / f"{car_id}-sheet.png")

    # Seam-pinned LOD1/LOD2 simplification across body & mechanical sub-meshes
    decimate_targets = [
        o for o in bpy.data.objects
        if o.type == "MESH" and (
            o.name in {"Body", "Chassis", "Interior", "InteriorSteeringWheel", "RearWing", "Glass", "Headlights", "Taillights"}
            or o.name.startswith("Wheel_")
        )
    ]
    export_car_glbs(car_id, car_root, decimate_targets)
    return metrics


# ---------------------------------------------------------------------------
# CAR 2: FERRARI 296 GT3 (CC-BY 4.0 vicent091036 + Sculpted GT3 Coupe Roof & Aero)
# ---------------------------------------------------------------------------


def build_ferrari_296_gt3() -> dict:
    car_id = "ferrari-296-gt3"
    bpy.ops.import_scene.gltf(filepath=str(SRC_DIR / "src_car2_ferrari_threejs.glb"))
    for stray_name in ("Cube", "yellow_trim"):
        if stray_name in bpy.data.objects:
            bpy.data.objects.remove(bpy.data.objects[stray_name], do_unlink=True)
    bake_world_transforms_and_flatten()

    all_meshes = [o for o in bpy.data.objects if o.type == "MESH"]
    wheel_names = [o.name for o in all_meshes if any(k in o.name.lower() for k in ("wheel", "tire", "rim_", "centre", "nuts")) and "steering" not in o.name.lower()]
    caliper_names = [o.name for o in all_meshes if o.name.lower().startswith("brake.")]

    normalize_to_gt3_ground(180.0, target_length=4.62, wheel_spin_objs=[bpy.data.objects[n] for n in wheel_names])

    col = bpy.context.scene.collection
    car_root = bpy.data.objects.new("CarRoot", None)
    col.objects.link(car_root)

    mats = build_base_gt3_materials(
        primary_rgb=(0.76, 0.015, 0.025),
        metallic=0.14,
        roughness=0.14,
        extras={
            "LiveryWhite": make_pbr_material("LiveryWhite", (0.95, 0.96, 0.98), metallic=0.05, roughness=0.16, coat=0.90),
            "Rim": make_pbr_material("Rim", (0.14, 0.14, 0.16), metallic=0.92, roughness=0.22),
            "BrakeCaliper": make_pbr_material("BrakeCaliper", (0.92, 0.68, 0.02), metallic=0.45, roughness=0.24, coat=0.60),
        },
    )

    body_src = bpy.data.objects["body"]
    # Prune exact flipped twin components FIRST before welding or decimating (eliminates 15k internal Z-fighting)
    remove_flipped_duplicate_shells(body_src)
    clean_mesh_geometry(body_src, weld_dist=0.00020, dedup_faces=True)
    if len(body_src.data.polygons) > 23500:
        decimate_object(body_src, 22500.0 / float(len(body_src.data.polygons)))
    assign_single_material(body_src, mats["BodyPaint"])

    # Sculpt enclosed GT3 Coupe Roof + Windshield Header Blackout + Side Windows over Ferrari open top
    coupe_roof, side_glass, hdr_blackout = build_ferrari_coupe_roof(
        col, mats["BodyPaint"], mats["Glass"], mats["GrilleDark"]
    )
    body_obj = join_objects([body_src, coupe_roof], "Body", col)
    body_obj.parent = car_root

    f_planes = [
        ("x_c_l", ( 0.035, 0.0, 0.0), (1.0, 0.0, 0.0)),
        ("x_c_r", (-0.035, 0.0, 0.0), (1.0, 0.0, 0.0)),
        ("x_s_l", ( 0.21,  0.0, 0.0), (1.0, 0.0, 0.0)),
        ("x_s_r", (-0.21,  0.0, 0.0), (1.0, 0.0, 0.0)),
        ("x_side", (0.76, 0.0, 0.0), (1.0, 0.0, 0.0)),
        ("x_side_m", (-0.76, 0.0, 0.0), (1.0, 0.0, 0.0)),
        ("z_rocker", (0.0, 0.0, 0.24), (0.0, 0.0, 1.0)),
        ("y_nose", (0.0, -2.02, 0.0), (0.0, 1.0, 0.0)),
    ]

    def classify_ferrari(c, n, d):
        twin = (d["x_c_l"] > 0 and d["x_s_l"] < 0) or (d["x_c_r"] < 0 and d["x_s_r"] > 0)
        if twin and c.z > 0.44:
            return "LiveryWhite"
        if (d["x_side"] > 0 or d["x_side_m"] < 0) and d["z_rocker"] < 0:
            return "CarbonFiber"
        if d["y_nose"] < 0 and c.z < 0.30:
            return "CarbonFiber"
        return "BodyPaint"

    apply_bmesh_livery_cuts(body_obj, f_planes, classify_ferrari, mats)
    clean_mesh_geometry(body_obj)
    set_smooth_with_sharp_edges(body_obj, 42.0)
    claim_done([body_obj])

    f_glass = bpy.data.objects["glass"]
    remove_flipped_duplicate_shells(f_glass)
    # Remove redundant inner circular taillight glass lenses so they never Z-fight with machined LED pods
    _remove_faces_by_predicate(
        f_glass, lambda c, _mn: c.y > 1.72 and abs(c.x) > 0.60 and c.z > 0.72
    )
    glass_obj = join_objects([f_glass, side_glass], "Glass", col)
    assign_single_material(glass_obj, mats["Glass"])
    glass_obj.parent = car_root
    claim_done([glass_obj])

    for hn in ("lights", "leds"):
        if hn in bpy.data.objects:
            remove_flipped_duplicate_shells(bpy.data.objects[hn])
    hl_obj = join_objects([bpy.data.objects[n] for n in ("lights", "leds") if n in bpy.data.objects], "Headlights", col)
    assign_single_material(hl_obj, mats["Headlights"])
    hl_obj.parent = car_root
    claim_done([hl_obj])

    # Keep only deduplicated center 3rd brake light & lower bumper reflectors from lights_red;
    # replace shredded dual-shell circular CAD pods with precision 48-seg halo pods (no brakes overlap)
    if "brakes" in bpy.data.objects:
        bpy.data.objects.remove(bpy.data.objects["brakes"], do_unlink=True)
    lr_obj = bpy.data.objects["lights_red"]
    remove_flipped_duplicate_shells(lr_obj)
    _remove_faces_by_predicate(
        lr_obj, lambda c, _mn: c.y > 1.72 and abs(c.x) > 0.62 and c.z > 0.72
    )
    halo_pods, pod_housings = build_ferrari_circular_taillights(col, mats)
    tl_obj = join_objects([lr_obj, halo_pods], "Taillights", col)
    assign_single_material(tl_obj, mats["Taillights"])
    clean_mesh_geometry(tl_obj, weld_dist=0.00018, dedup_faces=True)
    set_smooth_with_sharp_edges(tl_obj, 48.0, weighted=True)
    tl_obj.parent = car_root
    claim_done([tl_obj])

    sw_parts = [o for o in bpy.data.objects if o.type == "MESH" and o.name.startswith("steering_")]
    sw_obj = join_objects(sw_parts, "InteriorSteeringWheel", col)
    sw_min, sw_max = world_bbox([sw_obj])
    recenter_mesh_to_point(sw_obj, 0.5 * (sw_min + sw_max))
    assign_single_material(sw_obj, mats["CarbonFiber"])
    decimate_object(sw_obj, 0.22)
    sw_obj.parent = car_root
    claim_done([sw_obj])

    int_parts = [bpy.data.objects[n] for n in ("interior_dark", "interior_light", "leather", "carpet", "trim", "blue") if n in bpy.data.objects]
    for io in int_parts:
        remove_flipped_duplicate_shells(io)
        # Strip Spyder sunvisors / inner windshield header trim protruding inside glass & rear bumper overflow
        _remove_faces_by_predicate(
            io,
            lambda c, _mn: (
                (-0.78 < c.y < 0.05 and c.z > 0.99)
                or (c.y > 1.55)
            ),
        )
    int_obj = join_objects(int_parts, "Interior", col)
    assign_single_material(int_obj, mats["Interior"])
    decimate_object(int_obj, 0.28)
    # Clamp remaining upper Spider trim behind header neatly below coupe roof & blackout liner
    for v in int_obj.data.vertices:
        if v.co.z > 1.11 and -0.45 < v.co.y < 1.45:
            v.co.z = 1.11 + (v.co.z - 1.11) * 0.12
    int_obj.data.update()
    clean_mesh_geometry(int_obj)
    set_smooth_with_sharp_edges(int_obj, 42.0)
    int_obj.parent = car_root
    claim_done([int_obj])

    bmin, bmax = world_bbox([body_obj])
    front_aero, wing_obj = add_gt3_aero_package(
        col,
        y_front=bmin.y + 0.03,
        y_rear=bmax.y - 0.10,
        half_width=0.98,
        z_splitter=0.14,
        z_wing=1.18,
        y_wing=2.04,
        wing_span=1.82,
        mat_carbon=mats["CarbonFiber"],
        mat_metal=mats["MetalDark"],
        mat_endplate=mats["BodyPaint"],
        nose_taper=0.28,
        canard_offset=0.46,
    )
    wing_obj.parent = car_root
    diff_obj = add_gt3_diffuser_strakes(col, y_back=bmax.y - 0.10, half_width=0.66, z_floor=0.15, mat=mats["CarbonFiber"])
    diff_obj.parent = car_root
    tow_obj = add_gt3_tow_hook(col, (0.34, bmin.y + 0.02, 0.24), mats["BodyPaint"])
    claim_done([wing_obj, diff_obj])

    wheel_objs_live = [bpy.data.objects[n] for n in wheel_names if n in bpy.data.objects]
    caliper_objs_live = [bpy.data.objects[n] for n in caliper_names if n in bpy.data.objects]
    claim_done(wheel_objs_live + caliper_objs_live)

    raw_ch = [o for o in bpy.data.objects if o.type == "MESH" and not o.get("gt3_done") and o not in (hdr_blackout, pod_housings)]
    for o in raw_ch:
        remove_flipped_duplicate_shells(o)
        def map_ferrari_ch(mn, on):
            ml = mn.lower()
            if "carbon" in ml or "aero" in on.lower():
                return mats["CarbonFiber"]
            if "chrome" in ml:
                return mats["Chrome"]
            if "yellow" in ml or "body" in ml or "towhook" in on.lower():
                return mats["CarbonFiber"]
            return mats["GrilleDark"]
        replace_material_slot_map(o, map_ferrari_ch)
        # Strip Spyder windshield header latches, inner cabin chrome clutter, overlapping pod rings,
        # and tiny rear decklid chrome emblem fragments that speckle over white center stripes
        _remove_faces_by_predicate(
            o,
            lambda c, mn: (
                (-0.78 < c.y < 0.15 and c.z > 1.12)
                or (mn == "Chrome" and -0.65 < c.y < 0.05 and c.z > 1.04)
                or (mn == "Chrome" and abs(c.x) < 0.24 and c.y > 1.65 and c.z > 0.72)
                or (c.y > 1.72 and abs(c.x) > 0.62 and c.z > 0.72)
            ),
        )
        # Recess rear grille edges immediately around circular taillight pockets so mesh slats never poke through
        if "grill" in o.name.lower():
            for v in o.data.vertices:
                if v.co.y > 1.85 and abs(v.co.x) > 0.65 and v.co.z > 0.78:
                    cx_p = 0.7906 if v.co.x > 0 else -0.7825
                    if math.hypot(v.co.x - cx_p, v.co.z - 0.8920) < 0.088:
                        v.co.y = min(v.co.y, 1.885)
            o.data.update()
    ch_decimated = join_objects(raw_ch, "_ChassisRaw", col)
    clean_mesh_geometry(ch_decimated, weld_dist=0.00020, dedup_faces=True)
    decimate_object(ch_decimated, 0.58)
    # Keep precision 48-seg pod housings & smooth header blackout un-decimated inside Chassis
    chassis_obj = join_objects([ch_decimated, hdr_blackout, pod_housings], "Chassis", col)
    clean_mesh_geometry(chassis_obj)
    chassis_obj.data.validate(clean_customdata=True)
    chassis_obj.parent = car_root

    def map_f_wheel(mn, on):
        ml = mn.lower()
        if "tire" in ml:
            return mats["Tire"]
        if "yellow" in ml:
            return mats["Rim"]
        if on.lower().startswith("brake"):
            return mats["BrakeCaliper"]
        return mats["Rim"]

    for o in wheel_objs_live + caliper_objs_live:
        remove_flipped_duplicate_shells(o)
        clean_mesh_geometry(o, weld_dist=0.00018, dedup_faces=True)
        replace_material_slot_map(o, map_f_wheel)
    paired = auto_pair_wheels_and_brakes(wheel_objs_live, caliper_objs_live)
    wheel_specs = [(s, paired[s][0], paired[s][1], 0.0) for s in ("FrontLeft", "FrontRight", "RearLeft", "RearRight")]
    # Leave Ferrari undecimated after removing inner twin shell so tires/rims stay crisp & round
    measured_wheels = finalize_wheel_groups(col, car_root, wheel_specs, wheel_decimate_ratio=0.92)

    return finalize_export_and_render(car_id, car_root, measured_wheels, mats, max_lod0_polys=62000)


# ---------------------------------------------------------------------------
# CAR 3: LAMBORGHINI HURACAN GT3 (MIT moizahmad418 -> Bright Metallic Green & Black Aero)
# ---------------------------------------------------------------------------


def build_lamborghini_huracan_gt3() -> dict:
    car_id = "lamborghini-huracan-gt3"
    bpy.ops.wm.open_mainfile(filepath=str(SRC_DIR / "src_car3_aventador.blend"))

    for obj in list(bpy.data.objects):
        n = obj.name
        if n.startswith(("Ground-Plane", "Obj_Shadow", "Obj_Rim_T0B", "CamPoint", "mCam")) or obj.type != "MESH":
            if obj.type != "EMPTY":
                bpy.data.objects.remove(obj, do_unlink=True)

    bake_world_transforms_and_flatten()
    all_meshes = [o for o in bpy.data.objects if o.type == "MESH"]
    wheel_names = [o.name for o in all_meshes if any(k in o.name for k in ("Obj_Tyre", "Obj_Rim_T0A", "Obj_DiscRotor", "Obj_WheelHub"))]
    caliper_names = [o.name for o in all_meshes if o.name.startswith("Obj_Caliper")]

    normalize_to_gt3_ground(90.0, target_length=4.66, wheel_spin_objs=[bpy.data.objects[n] for n in wheel_names])

    col = bpy.context.scene.collection
    car_root = bpy.data.objects.new("CarRoot", None)
    col.objects.link(car_root)

    mats = build_base_gt3_materials(
        primary_rgb=(0.04, 0.68, 0.10),
        metallic=0.38,
        roughness=0.15,
        extras={
            "LiveryBlack": make_pbr_material("LiveryBlack", (0.03, 0.035, 0.042), metallic=0.18, roughness=0.32),
            "LiveryWhite": make_pbr_material("LiveryWhite", (0.93, 0.95, 0.97), metallic=0.05, roughness=0.18, coat=0.85),
            "Rim": make_pbr_material("Rim", (0.09, 0.10, 0.11), metallic=0.88, roughness=0.26),
            "BrakeCaliper": make_pbr_material("BrakeCaliper", (0.14, 0.85, 0.12), metallic=0.42, roughness=0.24, coat=0.55),
        },
    )

    body_names = {"Obj_Hood", "Obj_RoofFrame", "Obj_Boot", "Obj_Upper_Fender", "Obj_Running_Board", "Obj_Bumper_Front", "Obj_Bumper_Rear", "Obj_Side_Doors"}
    body_objs = [bpy.data.objects[n] for n in body_names if n in bpy.data.objects]

    def map_lambo_body(mn, on):
        ml = mn.lower()
        if "body" in ml:
            return mats["BodyPaint"]
        if "windscreen" in ml or "glass" in ml:
            return mats["Glass"]
        if "turn" in ml:
            return mats["Headlights"]
        return mats["CarbonFiber"]

    for o in body_objs:
        replace_material_slot_map(o, map_lambo_body)
    body_obj = join_objects(body_objs, "Body", col)
    body_obj.parent = car_root

    l_planes = [
        ("x_c_l", ( 0.34, 0.0, 0.0), (1.0, 0.0, 0.0)),
        ("x_c_r", (-0.34, 0.0, 0.0), (1.0, 0.0, 0.0)),
        ("x_side_l", ( 0.72, 0.0, 0.0), (1.0, 0.0, 0.0)),
        ("x_side_r", (-0.72, 0.0, 0.0), (1.0, 0.0, 0.0)),
        ("diag_a", (0.0, 0.25, 0.44), (0.0, -0.36, 0.933)),
        ("diag_b", (0.0, 0.25, 0.50), (0.0, -0.36, 0.933)),
        ("diag_c", (0.0, 0.25, 0.56), (0.0, -0.36, 0.933)),
        ("y_hood", (0.0, -1.75, 0.0), (0.0, 1.0, 0.0)),
        ("y_door", (0.0, -0.50, 0.0), (0.0, 1.0, 0.0)),
        ("y_rear", (0.0, 1.65, 0.0), (0.0, 1.0, 0.0)),
    ]

    def classify_lambo(c, n, d):
        in_center = d["x_c_r"] > 0 and d["x_c_l"] < 0
        out_side = d["x_side_l"] > 0 or d["x_side_r"] < 0
        if in_center and d["y_hood"] > 0 and c.z > 0.62:
            return "LiveryBlack"
        if out_side and d["y_door"] > 0 and d["y_rear"] < 0:
            if d["diag_b"] > 0 and d["diag_c"] < 0:
                return "LiveryBlack"
            if d["diag_a"] > 0 and d["diag_b"] < 0:
                return "LiveryWhite"
        return "BodyPaint"

    apply_bmesh_livery_cuts(body_obj, l_planes, classify_lambo, mats)
    clean_mesh_geometry(body_obj)
    set_smooth_with_sharp_edges(body_obj, 42.0)
    claim_done([body_obj])

    cabin_glass = [bpy.data.objects[n] for n in ("Obj_WindScreen", "Obj_Rear_WindShield", "Obj_Upper_Fender_Near_Glass", "Obj_ORVM_Shield_Glass", "Obj_Interrior_Glass") if n in bpy.data.objects]
    light_lens = [bpy.data.objects[n] for n in ("Obj_Headlight_Glass", "Obj_Tail_Light_Glass", "Obj_Tail_Led_Glass") if n in bpy.data.objects]
    for o in cabin_glass:
        assign_single_material(o, mats["Glass"])
    for o in light_lens:
        assign_single_material(o, mats["LightLensClear"])
    glass_obj = join_objects(cabin_glass + light_lens, "Glass", col)
    glass_obj.parent = car_root
    claim_done([glass_obj])

    hl_obj = bpy.data.objects["Obj_HeadLight"]
    def map_l_hl(mn, on):
        ml = mn.lower()
        if "emissive" in ml:
            return mats["Headlights"]
        if "glass" in ml:
            return mats["LightLensClear"]
        return mats["GrilleDark"]
    replace_material_slot_map(hl_obj, map_l_hl)
    hl_obj.name = "Headlights"
    hl_obj.parent = car_root
    claim_done([hl_obj])

    tl_objs = [bpy.data.objects[n] for n in ("Obj_Tail_Light", "Obj_Tail_Led_Plate") if n in bpy.data.objects]
    for o in tl_objs:
        replace_material_slot_map(o, lambda mn, on: mats["Taillights"] if "reflector" in mn.lower() else mats["GrilleDark"])
    tl_obj = join_objects(tl_objs, "Taillights", col)
    tl_obj.parent = car_root
    claim_done([tl_obj])

    mirror_obj = bpy.data.objects["Obj_ORVM"]
    replace_material_slot_map(mirror_obj, lambda mn, on: mats["CarbonFiber"] if "cover" in mn.lower() else mats["Chrome"])
    mirror_obj.name = "Mirrors"
    mirror_obj.parent = car_root
    claim_done([mirror_obj])

    sw_objs = [o for o in bpy.data.objects if o.type == "MESH" and "Steering" in o.name and "Column" not in o.name]
    sw_obj = join_objects(sw_objs, "InteriorSteeringWheel", col)
    s0, s1 = world_bbox([sw_obj])
    recenter_mesh_to_point(sw_obj, 0.5 * (s0 + s1))
    assign_single_material(sw_obj, mats["CarbonFiber"])
    sw_obj.parent = car_root
    claim_done([sw_obj])

    int_objs = [o for o in bpy.data.objects if o.type == "MESH" and not o.get("gt3_done") and any(k in o.name for k in ("Obj_Interior", "Obj_Seat", "Obj_Cluster", "Obj_Dash"))]
    int_obj = join_objects(int_objs, "Interior", col)
    assign_single_material(int_obj, mats["Interior"])
    decimate_object(int_obj, 0.45)
    int_obj.parent = car_root
    claim_done([int_obj])

    bmin, bmax = world_bbox([body_obj])
    front_aero, wing_obj = add_gt3_aero_package(
        col,
        y_front=bmin.y + 0.02,
        y_rear=bmax.y - 0.08,
        half_width=1.01,
        z_splitter=0.115,
        z_wing=1.15,
        y_wing=2.04,
        wing_span=1.88,
        mat_carbon=mats["CarbonFiber"],
        mat_metal=mats["MetalDark"],
        mat_endplate=mats["BodyPaint"],
        nose_taper=0.38,
        canard_offset=0.58,
    )
    wing_obj.parent = car_root
    diff_obj = add_gt3_diffuser_strakes(col, y_back=bmax.y - 0.14, half_width=0.70, z_floor=0.13, mat=mats["CarbonFiber"])
    diff_obj.parent = car_root
    tow_obj = add_gt3_tow_hook(col, (0.34, bmin.y + 0.02, 0.22), mats["BodyPaint"])
    claim_done([wing_obj, diff_obj])

    wheel_objs_live = [bpy.data.objects[n] for n in wheel_names if n in bpy.data.objects]
    caliper_objs_live = [bpy.data.objects[n] for n in caliper_names if n in bpy.data.objects]
    claim_done(wheel_objs_live + caliper_objs_live)

    ch_objs = [o for o in bpy.data.objects if o.type == "MESH" and not o.get("gt3_done")]
    for o in ch_objs:
        replace_material_slot_map(o, lambda mn, on: mats["Chrome"] if "chrome" in mn.lower() else (mats["CarbonFiber"] if "aero" in on.lower() else mats["GrilleDark"]))
    chassis_obj = join_objects(ch_objs, "Chassis", col)
    clean_mesh_geometry(chassis_obj)
    chassis_obj.parent = car_root

    def map_l_wheel(mn, on):
        ml = mn.lower()
        if "tyre" in ml:
            return mats["Tire"]
        if "brushed" in ml or "disc" in on.lower():
            return mats["BrakeDisc"]
        if "caliper" in ml or "caliper" in on.lower():
            return mats["BrakeCaliper"]
        return mats["Rim"]

    for o in wheel_objs_live + caliper_objs_live:
        replace_material_slot_map(o, map_l_wheel)
    paired = auto_pair_wheels_and_brakes(wheel_objs_live, caliper_objs_live)
    wheel_specs = [(s, paired[s][0], paired[s][1], 0.0) for s in ("FrontLeft", "FrontRight", "RearLeft", "RearRight")]
    measured_wheels = finalize_wheel_groups(col, car_root, wheel_specs, wheel_decimate_ratio=0.72)

    return finalize_export_and_render(car_id, car_root, measured_wheels, mats, max_lod0_polys=62000)


# ---------------------------------------------------------------------------
# CAR 4: MERCEDES-AMG GT3 (CC0 Seatla Morake -> Silver / Charcoal / Turquoise)
# ---------------------------------------------------------------------------


def build_mercedes_amg_gt3() -> dict:
    car_id = "mercedes-amg-gt3"
    bpy.ops.wm.open_mainfile(filepath=str(SRC_DIR / "src_car4_amg_gt3.blend"))

    for n in ("Circle.006", "Plane.031", "Plane.047", "Plane.055", "Plane.060", "Plane.062", "Circle.002"):
        if n in bpy.data.objects:
            bpy.data.objects.remove(bpy.data.objects[n], do_unlink=True)

    bake_world_transforms_and_flatten()
    all_meshes = [o for o in bpy.data.objects if o.type == "MESH"]
    wheel_names = [o.name for o in all_meshes if "mycar-wheel." in o.name.lower()]
    caliper_names = [o.name for o in all_meshes if "wheelbrake" in o.name.lower()]

    normalize_to_gt3_ground(0.0, target_length=4.74, wheel_spin_objs=[bpy.data.objects[n] for n in wheel_names])

    col = bpy.context.scene.collection
    car_root = bpy.data.objects.new("CarRoot", None)
    col.objects.link(car_root)

    mats = build_base_gt3_materials(
        primary_rgb=(0.68, 0.72, 0.76),
        metallic=0.72,
        roughness=0.18,
        extras={
            "LiveryCharcoal": make_pbr_material("LiveryCharcoal", (0.09, 0.10, 0.12), metallic=0.42, roughness=0.26, coat=0.80),
            "LiveryTurquoise": make_pbr_material("LiveryTurquoise", (0.01, 0.74, 0.68), metallic=0.30, roughness=0.16, coat=0.90),
            "Rim": make_pbr_material("Rim", (0.08, 0.09, 0.11), metallic=0.88, roughness=0.26),
            "BrakeCaliper": make_pbr_material("BrakeCaliper", (0.01, 0.76, 0.70), metallic=0.45, roughness=0.24, coat=0.60),
        },
    )

    body_names = {
        "Plane", "Plane.001", "Plane.002", "Plane.003", "Plane.004", "Plane.005", "Plane.006",
        "Plane.007", "Plane.008", "Plane.009", "Plane.010", "Plane.011", "Plane.012", "Plane.013",
        "Plane.019", "Plane.022", "Plane.048", "Plane.053", "Plane.059", "Plane.066", "Plane.067",
    }
    body_objs = [bpy.data.objects[n] for n in body_names if n in bpy.data.objects]
    for o in body_objs:
        def map_amg_body(mn, on):
            ml = mn.lower()
            if "body" in ml or "hood" in ml or "white" in ml:
                return mats["BodyPaint"]
            if "accent" in ml or "flare" in ml:
                return mats["LiveryCharcoal"]
            return mats["CarbonFiber"]
        replace_material_slot_map(o, map_amg_body)
    body_obj = join_objects(body_objs, "Body", col)
    if len(body_obj.data.polygons) > 18000:
        decimate_object(body_obj, 17500.0 / float(len(body_obj.data.polygons)))
    body_obj.parent = car_root

    # Sleek Petronas AMG Silver + Charcoal Spine/Lower-Flank Wedge + Turquoise diagonal stripe (no vertical wall)
    a_planes = [
        ("x_in_l", ( 0.36, 0.0, 0.0), (1.0, 0.0, 0.0)),
        ("x_in_r", (-0.36, 0.0, 0.0), (1.0, 0.0, 0.0)),
        ("x_out_l", (0.70, 0.0, 0.0), (1.0, 0.0, 0.0)),
        ("x_out_r", (-0.70, 0.0, 0.0), (1.0, 0.0, 0.0)),
        ("diag_lo", (0.0, 0.15, 0.42), (0.0, -0.32, 0.947)),
        ("diag_hi", (0.0, 0.15, 0.49), (0.0, -0.32, 0.947)),
        ("y_door",  (0.0, -0.45, 0.0), (0.0, 1.0, 0.0)),
        ("y_front", (0.0, -1.60, 0.0), (0.0, 1.0, 0.0)),
    ]

    def classify_amg(c, n, d):
        in_spine = d["x_in_r"] > 0 and d["x_in_l"] < 0
        out_side = d["x_out_l"] > 0 or d["x_out_r"] < 0
        if in_spine and d["y_front"] > 0 and c.z > 0.60:
            return "LiveryCharcoal"
        if out_side and d["y_front"] > 0:
            if d["diag_lo"] > 0 and d["diag_hi"] < 0:
                return "LiveryTurquoise"
            if d["y_door"] > 0 and d["diag_lo"] < 0:
                return "LiveryCharcoal"
        return "BodyPaint"

    apply_bmesh_livery_cuts(body_obj, a_planes, classify_amg, mats)
    clean_mesh_geometry(body_obj)
    set_smooth_with_sharp_edges(body_obj, 42.0)
    claim_done([body_obj])

    cabin_glass = [bpy.data.objects[n] for n in ("Plane.037", "Plane.039") if n in bpy.data.objects]
    light_lens = [bpy.data.objects[n] for n in ("Plane.016", "Plane.032") if n in bpy.data.objects]
    for o in cabin_glass:
        assign_single_material(o, mats["Glass"])
    for o in light_lens:
        assign_single_material(o, mats["LightLensClear"])
    glass_obj = join_objects(cabin_glass + light_lens, "Glass", col)
    glass_obj.parent = car_root
    claim_done([glass_obj])

    hl_obj = join_objects([bpy.data.objects[n] for n in ("Plane.036",) if n in bpy.data.objects], "Headlights", col)
    assign_single_material(hl_obj, mats["Headlights"])
    hl_obj.parent = car_root
    claim_done([hl_obj])

    tl_objs = [bpy.data.objects[n] for n in ("Plane.014", "Plane.015", "Plane.017", "Plane.018") if n in bpy.data.objects]
    for o in tl_objs:
        replace_material_slot_map(o, lambda mn, on: mats["Taillights"] if "red" in mn.lower() else mats["GrilleDark"])
    tl_obj = join_objects(tl_objs, "Taillights", col)
    tl_obj.parent = car_root
    claim_done([tl_obj])

    wing_objs = [bpy.data.objects[n] for n in ("Cube.001", "Cube.002", "Cube.003", "Plane.040", "Plane.041", "Plane.042", "Plane.043") if n in bpy.data.objects]
    for o in wing_objs:
        def map_amg_wing(mn, on):
            ml = mn.lower()
            if "hinge" in ml or "silver" in ml:
                return mats["MetalDark"]
            if "fins" in ml:
                return mats["LiveryCharcoal"]
            if "white" in ml or "accent" in ml:
                return mats["LiveryTurquoise"]
            return mats["CarbonFiber"]
        replace_material_slot_map(o, map_amg_wing)
    wing_obj = join_objects(wing_objs, "RearWing", col)
    wing_obj.parent = car_root
    claim_done([wing_obj])

    diff_objs = [bpy.data.objects[n] for n in ("Plane.044", "Plane.020", "Plane.045", "Plane.046", "Plane.047") if n in bpy.data.objects]
    for o in diff_objs:
        replace_material_slot_map(o, lambda *_: mats["CarbonFiber"])
    diff_strakes = add_gt3_diffuser_strakes(col, y_back=2.14, half_width=0.68, z_floor=0.14, mat=mats["CarbonFiber"])
    diff_obj = join_objects(diff_objs + [diff_strakes], "RearDiffuser", col)
    diff_obj.parent = car_root
    claim_done([diff_obj])

    int_obj, sw_obj = build_gt3_cockpit_and_wheel(
        col, seat_pos=(0.34, 0.22, 0.58), wheel_pos=(0.34, -0.22, 0.76), mats=mats
    )
    int_obj.parent = car_root
    sw_obj.parent = car_root
    claim_done([int_obj, sw_obj])

    wheel_objs_live = [bpy.data.objects[n] for n in wheel_names if n in bpy.data.objects]
    caliper_objs_live = [bpy.data.objects[n] for n in caliper_names if n in bpy.data.objects]
    claim_done(wheel_objs_live + caliper_objs_live)

    add_gt3_tow_hook(col, (0.34, -2.32, 0.24), mats["LiveryTurquoise"])
    # Clean sleek vertical Panamericana GT3 grille slats inside AMG mouth (zero 260K hex static)
    g_bm = bmesh.new()
    for sx in (-0.42, -0.34, -0.26, -0.18, -0.10, 0.10, 0.18, 0.26, 0.34, 0.42):
        m_slat = mathutils.Matrix.Translation((sx, -2.18, 0.42)) @ mathutils.Matrix.Diagonal((0.014, 0.06, 0.30, 1.0))
        bmesh.ops.create_cube(g_bm, size=1.0, matrix=m_slat)
    gm = bpy.data.meshes.new("_AMGPanamericana_Mesh")
    g_bm.to_mesh(gm)
    g_bm.free()
    g_obj = bpy.data.objects.new("_AMGPanamericana", gm)
    col.objects.link(g_obj)
    assign_single_material(g_obj, mats["MetalDark"])

    ch_objs = [o for o in bpy.data.objects if o.type == "MESH" and not o.get("gt3_done")]
    for o in ch_objs:
        def map_amg_ch(mn, on):
            ml = mn.lower()
            if "splitter" in ml or "carbon" in ml or "fins" in ml:
                return mats["CarbonFiber"]
            if "accent" in ml or "white" in ml:
                return mats["LiveryTurquoise"]
            if "silver" in ml:
                return mats["MetalDark"] if on != "Circle.006" else mats["Chrome"]
            return mats["GrilleDark"]
        replace_material_slot_map(o, map_amg_ch)
        if "Bolt" in o.name and len(o.data.polygons) > 300:
            decimate_object(o, 0.14)
    chassis_obj = join_objects(ch_objs, "Chassis", col)
    decimate_object(chassis_obj, 0.35)
    clean_mesh_geometry(chassis_obj, weld_dist=0.00010, dedup_faces=False)
    chassis_obj.parent = car_root

    def map_amg_wheel(mn, on):
        ml = mn.lower()
        if "tyre" in ml or "side" in ml or "plastic" in ml:
            return mats["Tire"]
        if "disk" in ml:
            return mats["BrakeDisc"]
        if "clipper" in ml or "accent" in ml or "wheelbrake" in on.lower():
            return mats["BrakeCaliper"]
        return mats["Rim"]

    for o in wheel_objs_live + caliper_objs_live:
        replace_material_slot_map(o, map_amg_wheel)
    paired = auto_pair_wheels_and_brakes(wheel_objs_live, caliper_objs_live)
    wheel_specs = [(s, paired[s][0], paired[s][1], 0.0) for s in ("FrontLeft", "FrontRight", "RearLeft", "RearRight")]
    measured_wheels = finalize_wheel_groups(col, car_root, wheel_specs, wheel_decimate_ratio=0.25)

    return finalize_export_and_render(car_id, car_root, measured_wheels, mats, max_lod0_polys=62000)


# ---------------------------------------------------------------------------
# CAR 5: BENTLEY CONTINENTAL GT3 (CC0 abd3d -> Silver-White / British Green / Carbon + Sculpted Kit)
# ---------------------------------------------------------------------------


def build_bentley_continental_gt3() -> dict:
    car_id = "bentley-continental-gt3"
    bpy.ops.wm.open_mainfile(filepath=str(SRC_DIR / "src_car5_vantage.blend"))

    for o in list(bpy.data.objects):
        if o.name.startswith(("WGT-", "logo_", "latters")) or o.type != "MESH":
            if o.type != "EMPTY":
                bpy.data.objects.remove(o, do_unlink=True)

    bake_world_transforms_and_flatten()
    all_meshes = [o for o in bpy.data.objects if o.type == "MESH"]
    wheel_names = [o.name for o in all_meshes if any(o.name.startswith(p) for p in ("tyre.", "rim.", "rim_cy.", "disk_brake")) or o.name in {"tyre", "rim", "rim_cy", "disk_brake"}]
    caliper_names = [o.name for o in all_meshes if o.name.startswith("amv.wheelbrake")]

    paired_raw = auto_pair_wheels_and_brakes(
        [bpy.data.objects[n] for n in wheel_names],
        [bpy.data.objects[n] for n in caliper_names],
    )
    for slot, (w_objs, _) in paired_raw.items():
        b0, b1 = world_bbox(w_objs)
        hc = 0.5 * (b0 + b1)
        for wo in w_objs:
            s = 0.84 if wo.name.startswith("rim") else (1.07 if wo.name.startswith("tyre") else 0.86)
            t = mathutils.Matrix.Translation(hc) @ mathutils.Matrix.Diagonal((1.0, s, s, 1.0)) @ mathutils.Matrix.Translation(-hc)
            wo.data.transform(t)
            wo.data.update()

    tyre_only = [bpy.data.objects[n] for n in wheel_names if n.startswith("tyre")]
    normalize_to_gt3_ground(0.0, target_length=4.84, wheel_spin_objs=tyre_only, extra_target_width=2.02)

    col = bpy.context.scene.collection
    car_root = bpy.data.objects.new("CarRoot", None)
    col.objects.link(car_root)

    mats = build_base_gt3_materials(
        primary_rgb=(0.86, 0.88, 0.91),
        metallic=0.28,
        roughness=0.16,
        extras={
            "LiveryGreen": make_pbr_material("LiveryGreen", (0.02, 0.42, 0.14), metallic=0.25, roughness=0.16, coat=0.90),
            "LiveryLime": make_pbr_material("LiveryLime", (0.14, 0.78, 0.24), metallic=0.22, roughness=0.18, coat=0.88),
            "Rim": make_pbr_material("Rim", (0.12, 0.13, 0.15), metallic=0.92, roughness=0.22),
            "BrakeCaliper": make_pbr_material("BrakeCaliper", (0.12, 0.75, 0.22), metallic=0.45, roughness=0.24, coat=0.55),
        },
    )

    body_objs = [bpy.data.objects[n] for n in ("amv.body", "body", "body.001", "body.002", "door", "door_lock") if n in bpy.data.objects]
    for o in body_objs:
        assign_single_material(o, mats["BodyPaint"])
    body_obj = join_objects(body_objs, "Body", col)
    mod_sub = body_obj.modifiers.new("SmoothSub", type="SUBSURF")
    mod_sub.levels = 1
    mod_sub.render_levels = 1
    set_active(body_obj)
    bpy.ops.object.convert(target="MESH")
    if len(body_obj.data.polygons) > 20000:
        decimate_object(body_obj, 18000.0 / float(len(body_obj.data.polygons)))
    body_obj.parent = car_root

    b_planes = [
        ("x_g_in_l",  ( 0.04, 0.0, 0.0), (1.0, 0.0, 0.0)),
        ("x_g_in_r",  (-0.04, 0.0, 0.0), (1.0, 0.0, 0.0)),
        ("x_g_out_l", ( 0.24, 0.0, 0.0), (1.0, 0.0, 0.0)),
        ("x_g_out_r", (-0.24, 0.0, 0.0), (1.0, 0.0, 0.0)),
        ("x_side_l",  ( 0.72, 0.0, 0.0), (1.0, 0.0, 0.0)),
        ("x_side_r",  (-0.72, 0.0, 0.0), (1.0, 0.0, 0.0)),
        ("z_skirt",   ( 0.0, 0.0, 0.34), (0.0, 0.0, 1.0)),
        ("z_stripe",  ( 0.0, 0.0, 0.42), (0.0, 0.0, 1.0)),
        ("z_trunk",   ( 0.0, 0.0, 0.54), (0.0, 0.0, 1.0)),
        ("y_nose",    ( 0.0, -2.22, 0.0), (0.0, 1.0, 0.0)),
    ]

    def classify_bentley(c, n, d):
        twin = (d["x_g_in_l"] > 0 and d["x_g_out_l"] < 0) or (d["x_g_in_r"] < 0 and d["x_g_out_r"] > 0)
        if twin and d["y_nose"] > 0 and d["z_trunk"] > 0:
            return "LiveryGreen"
        if (d["x_side_l"] > 0 or d["x_side_r"] < 0) and d["y_nose"] > 0:
            if d["z_skirt"] > 0 and d["z_stripe"] < 0:
                return "LiveryGreen"
        return "BodyPaint"

    apply_bmesh_livery_cuts(body_obj, b_planes, classify_bentley, mats)
    clean_mesh_geometry(body_obj)
    set_smooth_with_sharp_edges(body_obj, 42.0)
    claim_done([body_obj])

    bmin, bmax = world_bbox([body_obj])
    b_grille, _dummy_hl, _dummy_ln = add_bentley_continental_fascia(col, y_nose=bmin.y + 0.06, mats=mats)

    cabin_glass = [bpy.data.objects[n] for n in ("windshield", "window_glass", "back_glass") if n in bpy.data.objects]
    old_lens = [bpy.data.objects[n] for n in ("headlight",) if n in bpy.data.objects]
    for o in cabin_glass:
        assign_single_material(o, mats["Glass"])
    for o in old_lens:
        assign_single_material(o, mats["LightLensClear"])
    glass_obj = join_objects(cabin_glass + old_lens, "Glass", col)
    glass_obj.parent = car_root
    claim_done([glass_obj])

    hl_src = [bpy.data.objects[n] for n in ("heaad_light_L",) if n in bpy.data.objects]
    hl_obj = join_objects(hl_src, "Headlights", col)
    assign_single_material(hl_obj, mats["Headlights"])
    hl_obj.parent = car_root
    claim_done([hl_obj])

    tl_objs = [bpy.data.objects[n] for n in ("back_light", "back_light.001") if n in bpy.data.objects]
    tl_obj = join_objects(tl_objs, "Taillights", col)
    assign_single_material(tl_obj, mats["Taillights"])
    tl_obj.parent = car_root
    claim_done([tl_obj])

    mirror_objs = [bpy.data.objects[n] for n in ("mirror", "mirror_arm") if n in bpy.data.objects]
    mirror_obj = join_objects(mirror_objs, "Mirrors", col)
    assign_single_material(mirror_obj, mats["CarbonFiber"])
    mirror_obj.parent = car_root
    claim_done([mirror_obj])

    sw_objs = [bpy.data.objects[n] for n in ("stearing", "stearing.001") if n in bpy.data.objects]
    if sw_objs:
        sw_obj = join_objects(sw_objs, "InteriorSteeringWheel", col)
        s0, s1 = world_bbox([sw_obj])
        recenter_mesh_to_point(sw_obj, 0.5 * (s0 + s1))
        assign_single_material(sw_obj, mats["CarbonFiber"])
        int_obj, _dummy_sw = build_gt3_cockpit_and_wheel(col, seat_pos=(0.35, 0.14, 0.62), wheel_pos=(0.35, -0.30, 0.78), mats=mats)
        bpy.data.objects.remove(_dummy_sw, do_unlink=True)
    else:
        int_obj, sw_obj = build_gt3_cockpit_and_wheel(col, seat_pos=(0.35, 0.14, 0.62), wheel_pos=(0.35, -0.30, 0.78), mats=mats)
    existing_seats = [bpy.data.objects[n] for n in ("seat", "seat.001") if n in bpy.data.objects]
    int_obj = join_objects([int_obj] + existing_seats, "Interior", col)
    assign_single_material(int_obj, mats["Interior"])
    int_obj.parent = car_root
    sw_obj.parent = car_root
    claim_done([int_obj, sw_obj])

    front_aero, wing_obj = add_gt3_aero_package(
        col,
        y_front=bmin.y + 0.05,
        y_rear=bmax.y - 0.08,
        half_width=0.98,
        z_splitter=0.135,
        z_wing=1.22,
        y_wing=bmax.y - 0.18,
        wing_span=1.88,
        mat_carbon=mats["CarbonFiber"],
        mat_metal=mats["MetalDark"],
        mat_endplate=mats["LiveryGreen"],
    )
    wing_obj.parent = car_root
    diff_obj = add_gt3_diffuser_strakes(col, y_back=bmax.y - 0.14, half_width=0.68, z_floor=0.14, mat=mats["CarbonFiber"])
    diff_obj.parent = car_root
    add_gt3_tow_hook(col, (0.34, bmin.y - 0.02, 0.24), mats["LiveryLime"])
    claim_done([wing_obj, diff_obj])

    wheel_objs_live = [bpy.data.objects[n] for n in wheel_names if n in bpy.data.objects]
    caliper_objs_live = [bpy.data.objects[n] for n in caliper_names if n in bpy.data.objects]
    claim_done(wheel_objs_live + caliper_objs_live)

    add_wheelhouse_arch_liners(col, [(0.59, -1.49, 0.416), (0.59, 1.49, 0.418)], mats["GrilleDark"])
    ch_objs = [o for o in bpy.data.objects if o.type == "MESH" and not o.get("gt3_done")]
    for o in ch_objs:
        replace_material_slot_map(o, lambda mn, on: mats["Chrome"] if ("chrome" in mn.lower() and on == "exhaust") else (mats["CarbonFiber"] if "aero" in on.lower() else mats["GrilleDark"]))
    chassis_obj = join_objects(ch_objs, "Chassis", col)
    clean_mesh_geometry(chassis_obj)
    chassis_obj.parent = car_root

    def map_b_wheel(mn, on):
        ml = mn.lower()
        if "tyre" in ml or on.lower().startswith("tyre"):
            return mats["Tire"]
        if "disk" in on.lower():
            return mats["BrakeDisc"]
        if "wheelbrake" in on.lower():
            return mats["BrakeCaliper"]
        return mats["Rim"]

    for o in wheel_objs_live + caliper_objs_live:
        replace_material_slot_map(o, map_b_wheel)
    paired = auto_pair_wheels_and_brakes(wheel_objs_live, caliper_objs_live)
    wheel_specs = [(s, paired[s][0], paired[s][1], 0.0) for s in ("FrontLeft", "FrontRight", "RearLeft", "RearRight")]
    measured_wheels = finalize_wheel_groups(col, car_root, wheel_specs, wheel_decimate_ratio=0.75)

    return finalize_export_and_render(car_id, car_root, measured_wheels, mats, max_lod0_polys=62000)


# ---------------------------------------------------------------------------
# CAR 6: FORD MUSTANG GT3 (CC-BY 4.0 toddeppe -> Metallic Dark Blue, White & Red Accents)
# ---------------------------------------------------------------------------


def build_ford_mustang_gt3() -> dict:
    car_id = "ford-mustang-gt3"
    bpy.ops.import_scene.gltf(filepath=str(SRC_DIR / "src_car6_mustang_gt3.glb"))

    bake_world_transforms_and_flatten()
    all_meshes = [o for o in bpy.data.objects if o.type == "MESH"]
    wheel_names = [o.name for o in all_meshes if any(o.name.startswith(p) for p in ("Tire-", "Tire_", "WheelFront-", "WheelRear-")) and "Caliper" not in o.name]
    caliper_names = [o.name for o in all_meshes if "Caliper" in o.name]
    tyre_only = [o for o in all_meshes if o.name.startswith(("Tire-", "Tire_"))]

    normalize_to_gt3_ground(0.0, target_length=4.78, wheel_spin_objs=tyre_only)

    col = bpy.context.scene.collection
    car_root = bpy.data.objects.new("CarRoot", None)
    col.objects.link(car_root)

    mats = build_base_gt3_materials(
        primary_rgb=(0.014, 0.072, 0.34),
        metallic=0.58,
        roughness=0.16,
        extras={
            "LiveryWhite": make_pbr_material("LiveryWhite", (0.94, 0.96, 0.98), metallic=0.06, roughness=0.16, coat=0.90),
            "LiveryRed": make_pbr_material("LiveryRed", (0.82, 0.03, 0.04), metallic=0.22, roughness=0.16, coat=0.88),
            "Rim": make_pbr_material("Rim", (0.11, 0.12, 0.14), metallic=0.90, roughness=0.24),
            "BrakeCaliper": make_pbr_material("BrakeCaliper", (0.82, 0.04, 0.04), metallic=0.45, roughness=0.24, coat=0.55),
        },
    )

    body_obj = bpy.data.objects["Body-Body"]
    clean_mesh_geometry(body_obj, weld_dist=0.00020, dedup_faces=True)
    decimate_object(body_obj, 0.78, angle_deg=44.0)
    assign_single_material(body_obj, mats["BodyPaint"])
    body_obj.name = "Body"
    body_obj.parent = car_root

    m_planes = [
        ("x_in_l",   ( 0.04, 0.0, 0.0), (1.0, 0.0, 0.0)),
        ("x_in_r",   (-0.04, 0.0, 0.0), (1.0, 0.0, 0.0)),
        ("x_out_l",  ( 0.24, 0.0, 0.0), (1.0, 0.0, 0.0)),
        ("x_out_r",  (-0.24, 0.0, 0.0), (1.0, 0.0, 0.0)),
        ("x_side_l", ( 0.72, 0.0, 0.0), (1.0, 0.0, 0.0)),
        ("x_side_r", (-0.72, 0.0, 0.0), (1.0, 0.0, 0.0)),
        ("diag_1",   ( 0.0, 0.10, 0.40), (0.0, -0.34, 0.94)),
        ("diag_2",   ( 0.0, 0.10, 0.50), (0.0, -0.34, 0.94)),
        ("diag_3",   ( 0.0, 0.10, 0.57), (0.0, -0.34, 0.94)),
        ("y_door",   ( 0.0, -0.65, 0.0), (0.0, 1.0, 0.0)),
        ("y_rear",   ( 0.0,  1.80, 0.0), (0.0, 1.0, 0.0)),
    ]

    def classify_mustang(c, n, d):
        twin = (d["x_in_l"] > 0 and d["x_out_l"] < 0) or (d["x_in_r"] < 0 and d["x_out_r"] > 0)
        if twin and c.z > 0.60 and c.y > -2.15:
            return "LiveryWhite"
        out_side = d["x_side_l"] > 0 or d["x_side_r"] < 0
        if out_side and d["y_door"] > 0 and d["y_rear"] < 0:
            if d["diag_2"] > 0 and d["diag_3"] < 0:
                return "LiveryRed"
            if d["diag_1"] > 0 and d["diag_2"] < 0:
                return "LiveryWhite"
        return "BodyPaint"

    apply_bmesh_livery_cuts(body_obj, m_planes, classify_mustang, mats)
    clean_mesh_geometry(body_obj)
    set_smooth_with_sharp_edges(body_obj, 42.0)
    claim_done([body_obj])

    cabin_g = [bpy.data.objects[n] for n in ("Glass-Glass", "Glass-Mirror", "Glass-Camera", "Glass-Fuel", "Glass-FuelCover") if n in bpy.data.objects]
    lens_g = [bpy.data.objects[n] for n in ("Glass-HeadLights", "Glass-LEDGlass") if n in bpy.data.objects]
    for o in cabin_g:
        assign_single_material(o, mats["Glass"])
    for o in lens_g:
        assign_single_material(o, mats["LightLensClear"])
    glass_obj = join_objects(cabin_g + lens_g, "Glass", col)
    decimate_object(glass_obj, 0.55)
    glass_obj.parent = car_root
    claim_done([glass_obj])

    hl_obj = bpy.data.objects["Glass-LED"]
    hl_obj.name = "Headlights"
    assign_single_material(hl_obj, mats["Headlights"])
    hl_obj.parent = car_root
    claim_done([hl_obj])

    tl_names = ("Glass-TailLight", "Glass-TailLightRed", "Glass-RainLight")
    tl_obj = join_objects([bpy.data.objects[n] for n in tl_names if n in bpy.data.objects], "Taillights", col)
    assign_single_material(tl_obj, mats["Taillights"])
    tl_obj.parent = car_root
    claim_done([tl_obj])

    mirror_obj = bpy.data.objects["Body-Mirror"]
    mirror_obj.name = "Mirrors"
    assign_single_material(mirror_obj, mats["LiveryWhite"])
    mirror_obj.parent = car_root
    claim_done([mirror_obj])

    wing_parts = [bpy.data.objects[n] for n in ("Body-Wing", "Body-GurneyFlap", "Body-EndPlate", "Body-WingMount") if n in bpy.data.objects]
    for o in wing_parts:
        if "EndPlate" in o.name:
            assign_single_material(o, mats["LiveryRed"])
        elif "Mount" in o.name:
            assign_single_material(o, mats["MetalDark"])
        else:
            assign_single_material(o, mats["CarbonFiber"])
    wing_obj = join_objects(wing_parts, "RearWing", col)
    wing_obj.parent = car_root
    claim_done([wing_obj])

    diff_obj = add_gt3_diffuser_strakes(col, y_back=2.12, half_width=0.68, z_floor=0.14, mat=mats["CarbonFiber"])
    diff_obj.parent = car_root
    claim_done([diff_obj])

    sw_obj = bpy.data.objects["Cockpit-SteeringWheel"]
    sw_obj.name = "InteriorSteeringWheel"
    s0, s1 = world_bbox([sw_obj])
    recenter_mesh_to_point(sw_obj, 0.5 * (s0 + s1))
    assign_single_material(sw_obj, mats["CarbonFiber"])
    decimate_object(sw_obj, 0.35)
    sw_obj.parent = car_root
    claim_done([sw_obj])

    int_parts = [o for o in bpy.data.objects if o.type == "MESH" and not o.get("gt3_done") and (o.name.startswith("Cockpit-") or o.name.startswith("Cockkpit") or o.name.startswith("Interior-"))]
    int_obj = join_objects(int_parts, "Interior", col)
    assign_single_material(int_obj, mats["Interior"])
    decimate_object(int_obj, 0.14)
    # Tuck upper Interior cage/headliner vertices cleanly beneath roof skin so cage never pokes through roof paint
    for v in int_obj.data.vertices:
        if v.co.z > 1.13:
            v.co.z = 1.13 + (v.co.z - 1.13) * 0.15
    int_obj.data.update()
    clean_mesh_geometry(int_obj)
    int_obj.parent = car_root
    claim_done([int_obj])

    wheel_objs_live = [bpy.data.objects[n] for n in wheel_names if n in bpy.data.objects]
    caliper_objs_live = [bpy.data.objects[n] for n in caliper_names if n in bpy.data.objects]
    claim_done(wheel_objs_live + caliper_objs_live)

    add_wheelhouse_arch_liners(col, [(0.57, -1.31, 0.334), (0.57, 1.31, 0.333)], mats["GrilleDark"])
    ch_parts = [o for o in bpy.data.objects if o.type == "MESH" and not o.get("gt3_done")]
    for o in ch_parts:
        def map_m_ch(mn, on):
            onl = on.lower()
            if "carbon" in onl or "underbody" in onl:
                return mats["CarbonFiber"]
            if "red" in onl or "towhook" in onl:
                return mats["LiveryRed"]
            if "silver" in onl or "exhaust" in onl:
                return mats["Chrome"]
            return mats["GrilleDark"]
        replace_material_slot_map(o, map_m_ch)
    chassis_obj = join_objects(ch_parts, "Chassis", col)
    decimate_object(chassis_obj, 0.65)
    clean_mesh_geometry(chassis_obj)
    chassis_obj.parent = car_root

    def map_m_wheel(mn, on):
        onl = on.lower()
        if onl.startswith("tire"):
            return mats["Tire"]
        if "disc" in onl:
            return mats["BrakeDisc"]
        if "caliper" in onl:
            return mats["BrakeCaliper"]
        return mats["Rim"]

    for o in wheel_objs_live + caliper_objs_live:
        replace_material_slot_map(o, map_m_wheel)
    paired = auto_pair_wheels_and_brakes(wheel_objs_live, caliper_objs_live)
    wheel_specs = [(s, paired[s][0], paired[s][1], 0.0) for s in ("FrontLeft", "FrontRight", "RearLeft", "RearRight")]
    measured_wheels = finalize_wheel_groups(col, car_root, wheel_specs, wheel_decimate_ratio=0.30)

    return finalize_export_and_render(car_id, car_root, measured_wheels, mats, max_lod0_polys=62000)


# ---------------------------------------------------------------------------
# Entry Point
# ---------------------------------------------------------------------------


BUILDERS = {
    "bmw-m4-gt3": build_bmw_m4_gt3,
    "ferrari-296-gt3": build_ferrari_296_gt3,
    "lamborghini-huracan-gt3": build_lamborghini_huracan_gt3,
    "mercedes-amg-gt3": build_mercedes_amg_gt3,
    "bentley-continental-gt3": build_bentley_continental_gt3,
    "ford-mustang-gt3": build_ford_mustang_gt3,
}


def main() -> None:
    argv = sys.argv
    script_args = argv[argv.index("--") + 1 :] if "--" in argv else []
    parser = argparse.ArgumentParser()
    parser.add_argument("--car", default="bmw-m4-gt3")
    args = parser.parse_args(script_args)

    targets = list(BUILDERS.keys()) if args.car == "all" else [c.strip() for c in args.car.split(",") if c.strip()]
    results = {}
    for cid in targets:
        if cid not in BUILDERS:
            raise ValueError(f"Unknown car id: {cid}")
        clear_scene()
        results[cid] = BUILDERS[cid]()
    print("BUILD COMPLETE:", results)


if __name__ == "__main__":
    main()
