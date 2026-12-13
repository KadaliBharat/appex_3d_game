"""Stage 1 Sand3D Stadium & Grass Starter Generator.

Generates 2 Stage 1 starter assets using sand3d==1.7.0 + bpy==5.2.5:
  1. grass_patch.glb      - Multi-height organic Sand3D tufts grass cluster
  2. grandstand_bay.glb   - Modular covered multi-tier motorsport grandstand bay (+Z front in glTF)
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

OUT_DIR = os.path.join(os.path.dirname(__file__), "stage1_out")


def _bake_vertex_ao_grad(obj, z_min: float, z_max: float, base_col: tuple[float, float, float], tip_col: tuple[float, float, float]):
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    col_layer = bm.loops.layers.color.verify()
    span = max(0.05, z_max - z_min)
    for f in bm.faces:
        for lp in f.loops:
            t = max(0.0, min(1.0, (lp.vert.co.z - z_min) / span))
            r = base_col[0] + (tip_col[0] - base_col[0]) * t
            g = base_col[1] + (tip_col[1] - base_col[1]) * t
            b = base_col[2] + (tip_col[2] - base_col[2]) * t
            lp[col_layer] = (r, g, b, 1.0)
    bm.to_mesh(obj.data)
    bm.free()


def build_grass_patch(glb_path: str, *, blades: int = 24, height: float = 0.42, width: float = 0.068, radius: float = 0.62, seed: int = 731):
    """Build an organic multi-height Sand3D grass tuft patch with natural arch & root-to-tip gradient."""
    init_sand3d_meters()
    rng = np.random.default_rng(seed)

    sites_short, sites_mid, sites_tall = [], [], []
    for i in range(blades):
        ang = rng.uniform(0.0, math.pi * 2.0)
        rad = math.sqrt(rng.uniform(0.0, 1.0)) * radius
        x = math.cos(ang) * rad
        y = math.sin(ang) * rad
        yaw = ang + rng.uniform(-0.9, 0.9)
        fr = s3d.Frame((x, y, 0.0), normal=(0.0, 0.0, 1.0), up=(math.sin(yaw), math.cos(yaw), 0.0))
        if i % 4 == 0:
            sites_tall.append(fr)
        elif i % 2 == 0:
            sites_mid.append(fr)
        else:
            sites_short.append(fr)

    parts = [
        s3d.tufts("grass_short", sites_short, height=height * 0.65, width=width * 0.90, blades=1, lean=38, shape="blade", seed=seed),
        s3d.tufts("grass_mid", sites_mid, height=height * 0.96, width=width, blades=1, lean=44, shape="blade", seed=seed + 11),
        s3d.tufts("grass_tall", sites_tall, height=height * 1.32, width=width * 1.08, blades=1, lean=50, shape="blade", seed=seed + 23),
    ]
    ob = s3d.merge(*parts)
    ob.name = "grass_patch_LOD0"

    s3d.material(ob, "grass", color="#4e7e2f", roughness=0.84)
    _bake_vertex_ao_grad(
        bpy.data.objects[ob.name],
        0.0,
        height * 1.32,
        (0.24, 0.43, 0.14),
        (0.66, 0.86, 0.36),
    )

    s3d.export(ob, glb_path)
    apply_draco_postpass(glb_path, level=6)
    return inspect_glb(glb_path)


def build_grandstand_bay(glb_path: str, width: float = 18.0, tiers: int = 8):
    """Build a reusable 18m modular covered motorsport grandstand bay (front seats face +Z in glTF)."""
    init_sand3d_meters()

    tier_depth = 1.08
    tier_rise = 0.56
    # In Blender Z-up, -Y exports to +Z in glTF. Front seating faces -Y; rear wall sits at +Y.
    front_y = -2.0
    total_depth = tiers * tier_depth
    total_h = 1.6 + tiers * tier_rise

    concrete_parts = []
    steel_parts = []
    seat_parts = []
    glass_parts = []
    light_parts = []

    # 1. Podium front retaining wall & stepped-profile side containment walls
    podium = s3d.at(s3d.box("podium", width, 0.72, 1.75), 0.0, front_y, 0.0)
    concrete_parts.append(podium)
    for sx in (-width * 0.5 + 0.28, width * 0.5 - 0.28):
        sw_low = s3d.at(s3d.box(f"side_low_{sx}", 0.48, total_depth + 1.4, 2.1), sx, front_y + total_depth * 0.5 + 0.35, 0.0)
        sw_mid = s3d.at(s3d.box(f"side_mid_{sx}", 0.48, total_depth * 0.72, total_h * 0.65), sx, front_y + total_depth * 0.64, 0.0)
        sw_hi = s3d.at(s3d.box(f"side_hi_{sx}", 0.48, total_depth * 0.38, total_h + 0.4), sx, front_y + total_depth * 0.84, 0.0)
        concrete_parts.extend([sw_low, sw_mid, sw_hi])

    # 2. Stepped seating risers + individual tier seat benches (skipping center stairway gap)
    aisle_w = 1.85
    half_span = (width - aisle_w - 1.3) * 0.5
    for t in range(tiers):
        ry = 1.55 + t * tier_rise
        rz = front_y + 0.9 + t * tier_depth
        riser = s3d.at(s3d.box(f"riser_{t}", width - 0.6, tier_depth + 0.08, tier_rise + 0.16), 0.0, rz, ry - 0.25)
        concrete_parts.append(riser)

        for sgn in (-1, 1):
            bx = sgn * (aisle_w * 0.5 + half_span * 0.5 + 0.15)
            bench = s3d.at(s3d.box(f"seat_{t}_{sgn}", half_span, 0.44, 0.12), bx, rz - 0.08, ry + 0.22)
            seat_back = s3d.at(s3d.box(f"seat_bk_{t}_{sgn}", half_span, 0.10, 0.34), bx, rz + 0.14, ry + 0.42)
            seat_parts.extend([bench, seat_back])

    # Central stairway diagonal ramp & low-poly brushed-steel handrails
    diag_pitch = math.degrees(math.atan2(total_h - 1.55, total_depth))
    diag_len = math.hypot(total_depth, total_h - 1.55)
    stair_ramp = s3d.at(
        s3d.box("center_stair", aisle_w, diag_len, 0.16),
        0.0,
        front_y + 0.9 + total_depth * 0.5,
        1.55 + (total_h - 1.55) * 0.5,
        rx=diag_pitch,
    )
    concrete_parts.append(stair_ramp)

    with s3d.facets(5):
        for rx in (-aisle_w * 0.46, aisle_w * 0.46):
            p0 = (rx, front_y + 0.9, 2.35)
            p1 = (rx, front_y + 0.9 + total_depth, total_h + 0.85)
            rail = s3d.wire(f"rail_{rx}", [p0, p1], 0.055, tip="flat")
            steel_parts.append(rail)

    # 3. Rear concourse structural wall + VIP glass hospitality suite strip overlooking track
    rear_y = front_y + 1.5 + total_depth
    back_wall = s3d.at(s3d.box("back_wall", width, 0.95, total_h + 3.4), 0.0, rear_y, 0.0)
    concrete_parts.append(back_wall)

    vip_glass = s3d.at(s3d.box("vip_glass", width - 1.0, 2.8, 2.5), 0.0, rear_y - 1.2, total_h + 0.35)
    glass_parts.append(vip_glass)

    # 4. Cantilevered structural steel columns, roof ribs, tension masts & canopy deck
    roof_z = total_h + 4.4
    roof_depth = total_depth + 6.8
    roof_cy = front_y - 1.3 + roof_depth * 0.5
    canopy = s3d.at(s3d.box("canopy_deck", width + 0.4, roof_depth, 0.34), 0.0, roof_cy, roof_z, rx=5.0)
    steel_parts.append(canopy)

    fascia = s3d.at(s3d.box("canopy_fascia", width + 0.4, 0.28, 0.44), 0.0, roof_cy - roof_depth * 0.49, roof_z + 0.28)
    seat_parts.append(fascia)

    with s3d.facets(5):
        for col_x in (-width * 0.45, 0.0, width * 0.45):
            col = s3d.at(s3d.box(f"col_{col_x}", 0.52, 0.62, roof_z + 1.6), col_x, rear_y + 0.45, 0.0)
            rib = s3d.at(s3d.box(f"rib_{col_x}", 0.36, roof_depth - 0.4, 0.52), col_x, roof_cy, roof_z - 0.38, rx=5.0)
            mast = s3d.at(s3d.box(f"mast_{col_x}", 0.40, 0.40, 2.4), col_x, rear_y + 0.45, roof_z + 1.6)
            cable = s3d.wire(
                f"cable_{col_x}",
                [(col_x, rear_y + 0.45, roof_z + 3.8), (col_x, roof_cy - roof_depth * 0.35, roof_z + 0.25)],
                0.055,
                tip="flat",
            )
            steel_parts.extend([col, rib, mast, cable])

    # Under-canopy floodlight luminaire bar
    lbar = s3d.at(s3d.box("flood_bar", width * 0.72, 0.32, 0.26), 0.0, roof_cy - roof_depth * 0.43, roof_z - 0.16, rx=-22.0)
    light_parts.append(lbar)

    m_conc = s3d.merge(*concrete_parts)
    m_conc.name = "Stand_Concrete"
    s3d.material(m_conc, "concrete", color="#b8c2ce", roughness=0.84)

    m_steel = s3d.merge(*steel_parts)
    m_steel.name = "Stand_Steel"
    s3d.material(m_steel, "painted_metal", color="#222d3f", roughness=0.44, metallic=0.65)

    m_seat = s3d.merge(*seat_parts)
    m_seat.name = "Stand_Seats"
    s3d.material(m_seat, "plastic", color="#c81e28", roughness=0.48)

    m_glass = s3d.merge(*glass_parts)
    m_glass.name = "Stand_VIPGlass"
    s3d.material(m_glass, "glass", color="#0f2844", roughness=0.10)

    m_light = s3d.merge(*light_parts)
    m_light.name = "Stand_Lights"
    s3d.material(m_light, "light", color="#fff6df", emission=2.4)

    asm = s3d.assembly("Grandstand_Bay", m_conc, m_steel, m_seat, m_glass, m_light)
    s3d.export(asm, glb_path)
    apply_draco_postpass(glb_path, level=6)
    return inspect_glb(glb_path)


def render_stage1_preview(grass_glb: str, stand_glb: str, out_png: str):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    for eng in ("BLENDER_EEVEE_NEXT", "BLENDER_EEVEE", "CYCLES"):
        try:
            scene.render.engine = eng
            break
        except Exception:
            pass
    scene.render.resolution_x = 1280
    scene.render.resolution_y = 640
    scene.view_settings.view_transform = "Standard"

    bpy.ops.mesh.primitive_plane_add(size=120, location=(0, 0, 0))
    gnd = bpy.context.active_object
    gm = bpy.data.materials.new("Lawn")
    gm.use_nodes = True
    gm.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.18, 0.30, 0.12, 1.0)
    gm.node_tree.nodes["Principled BSDF"].inputs["Roughness"].default_value = 0.92
    gnd.data.materials.append(gm)

    world = bpy.data.worlds.new("Sky")
    world.use_nodes = True
    world.node_tree.nodes["Background"].inputs[0].default_value = (0.52, 0.68, 0.85, 1.0)
    world.node_tree.nodes["Background"].inputs[1].default_value = 1.0
    scene.world = world

    sun_d = bpy.data.lights.new("Sun", type="SUN")
    sun_d.energy = 3.2
    sun = bpy.data.objects.new("Sun", sun_d)
    sun.rotation_euler = (math.radians(42), math.radians(15), math.radians(-30))
    scene.collection.objects.link(sun)

    # Grandstand bay (front seating faces -Y toward camera)
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=stand_glb)
    for o in set(bpy.data.objects) - before:
        if o.parent is None:
            o.location = (0.0, 2.0, 0.0)

    # Organic grass patches in foreground
    for gx, gy in [(-5.0, -9.0), (-2.5, -10.2), (0.0, -9.5), (2.8, -10.5), (5.2, -8.8)]:
        b2 = set(bpy.data.objects)
        bpy.ops.import_scene.gltf(filepath=grass_glb)
        for o in set(bpy.data.objects) - b2:
            if o.parent is None:
                o.location = (gx, gy, 0.0)
                o.scale = (1.6, 1.6, 1.6)

    cam_d = bpy.data.cameras.new("PreviewCam")
    cam_d.lens = 24
    cam = bpy.data.objects.new("PreviewCam", cam_d)
    cam.location = (15.5, -28.0, 8.2)
    cam.rotation_euler = (math.radians(82.0), 0.0, math.radians(28.0))
    scene.collection.objects.link(cam)
    scene.camera = cam

    scene.render.filepath = out_png
    bpy.ops.render.render(write_still=True)


def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    grass_glb = os.path.join(OUT_DIR, "grass_patch.glb")
    stand_glb = os.path.join(OUT_DIR, "grandstand_bay.glb")
    g_info = build_grass_patch(grass_glb)
    s_info = build_grandstand_bay(stand_glb)
    preview_png = os.path.join(OUT_DIR, "stage1_stadium_preview.png")
    render_stage1_preview(grass_glb, stand_glb, preview_png)

    summary = {
        "grass_patch": g_info,
        "grandstand_bay": s_info,
        "preview": preview_png,
    }
    with open(os.path.join(OUT_DIR, "stage1_stadium_manifest.json"), "w", encoding="utf-8") as f:
        json.dump(summary, f, indent=2)
    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    main()
