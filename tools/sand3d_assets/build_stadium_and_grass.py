"""Sand3D Motorsport Stadium & Multi-Variant Grass Procedural Asset Builder.

Generates compressed, instancing-ready GLB modules via sand3d==1.7.0 + bpy==5.2.5:

1. Varied 3D Grass Clusters (frontend/public/models/trees/):
   - grass_short.glb       (dense lawn/verge tuft)
   - grass_medium.glb      (meadow multi-height cluster)
   - grass_tall_wild.glb   (wild slope/embankment tuft with golden tips)

2. Modular Motorsport Stadium Suite (frontend/public/models/stadium/):
   - grandstand_bay.glb    (18m 8-tier covered grandstand with seating rows, aisles, rails, VIP glass mullions, truss roof & lights)
   - pit_garage_bay.glb    (18m 2-story pit garage bay with shutter door, balcony rail, VIP glass deck & roof HVAC)
   - race_control_tower.glb (multi-story FIA race control tower with wraparound steward glass deck & radar mast)
   - floodlight_tower.glb  (16m stadium floodlight mast with cross-arm & 6 LED luminaires)
   - pedestrian_bridge.glb (28m clear-span steel truss crossover skybridge with stair piers & glass corridor)
   - camera_platform.glb   (elevated broadcast camera tower)
   - marshal_booth.glb     (trackside FIA marshal safety post with overhang roof & trim)
   - ad_board_bay.glb      (12m framed trackside hoarding panel)
   - timing_totem.glb      (15m multi-tier circuit timing & scoring pylon)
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
PROPS_DIR = os.path.join(REPO_ROOT, "frontend", "public", "models", "props")
STADIUM_DIR = os.path.join(REPO_ROOT, "frontend", "public", "models", "stadium")


def _bake_vertex_ao_grad(obj, z_min: float, z_max: float, base_col: tuple[float, float, float], tip_col: tuple[float, float, float], rng=None):
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    col_layer = bm.loops.layers.color.verify()
    span = max(0.05, z_max - z_min)
    for f in bm.faces:
        f_jit = (0.94 + rng.random() * 0.14) if rng is not None else 1.0
        for lp in f.loops:
            t = max(0.0, min(1.0, (lp.vert.co.z - z_min) / span))
            r = (base_col[0] + (tip_col[0] - base_col[0]) * t) * f_jit
            g = (base_col[1] + (tip_col[1] - base_col[1]) * t) * f_jit
            b = (base_col[2] + (tip_col[2] - base_col[2]) * t) * f_jit
            lp[col_layer] = (max(0.0, min(1.0, r)), max(0.0, min(1.0, g)), max(0.0, min(1.0, b)), 1.0)
    bm.to_mesh(obj.data)
    bm.free()


def build_grass_variant(
    filename: str,
    *,
    blades: int,
    height: float,
    width: float,
    radius: float,
    lean_base: float,
    base_rgb: tuple[float, float, float],
    tip_rgb: tuple[float, float, float],
    seed: int,
):
    """Build one organic varied Sand3D grass cluster GLB."""
    init_sand3d_meters()
    rng = np.random.default_rng(seed)

    sites_short, sites_mid, sites_tall = [], [], []
    for i in range(blades):
        ang = rng.uniform(0.0, math.pi * 2.0)
        rad = math.sqrt(rng.uniform(0.0, 1.0)) * radius
        x = math.cos(ang) * rad
        y = math.sin(ang) * rad
        yaw = ang + rng.uniform(-0.95, 0.95)
        fr = s3d.Frame((x, y, 0.0), normal=(0.0, 0.0, 1.0), up=(math.sin(yaw), math.cos(yaw), 0.0))
        if i % 4 == 0:
            sites_tall.append(fr)
        elif i % 2 == 0:
            sites_mid.append(fr)
        else:
            sites_short.append(fr)

    parts = []
    if sites_short:
        parts.append(s3d.tufts("g_short", sites_short, height=height * 0.64, width=width * 0.88, blades=1, lean=lean_base, shape="blade", seed=seed))
    if sites_mid:
        parts.append(s3d.tufts("g_mid", sites_mid, height=height * 0.96, width=width, blades=1, lean=lean_base + 7, shape="blade", seed=seed + 13))
    if sites_tall:
        parts.append(s3d.tufts("g_tall", sites_tall, height=height * 1.32, width=width * 1.12, blades=1, lean=lean_base + 14, shape="blade", seed=seed + 29))

    ob = parts[0] if len(parts) == 1 else s3d.merge(*parts)
    ob.name = filename.replace(".glb", "")
    s3d.material(ob, "grass", color="#507e30", roughness=0.84)
    _bake_vertex_ao_grad(bpy.data.objects[ob.name], 0.0, height * 1.32, base_rgb, tip_rgb, rng=rng)

    out_path = os.path.join(TREES_DIR, filename)
    s3d.export(ob, out_path)
    apply_draco_postpass(out_path, level=6)
    return inspect_glb(out_path)


def build_grandstand_bay(out_path: str, width: float = 18.0, tiers: int = 8):
    """Modular 18m covered motorsport grandstand bay (+Z front in glTF)."""
    init_sand3d_meters()

    tier_depth = 1.08
    tier_rise = 0.56
    front_y = -2.0
    total_depth = tiers * tier_depth
    total_h = 1.6 + tiers * tier_rise

    concrete_parts, steel_parts, seat_parts, glass_parts, light_parts = [], [], [], [], []

    # 1. Podium front retaining wall & tapered concrete side containment walls
    concrete_parts.append(s3d.at(s3d.box("podium", width, 0.72, 1.75), 0.0, front_y, 0.0))
    for sx in (-width * 0.5 + 0.26, width * 0.5 - 0.26):
        concrete_parts.append(s3d.at(s3d.box(f"sw_lo_{sx}", 0.48, total_depth + 1.4, 2.15), sx, front_y + total_depth * 0.5 + 0.35, 0.0))
        concrete_parts.append(s3d.at(s3d.box(f"sw_md_{sx}", 0.48, total_depth * 0.72, total_h * 0.66), sx, front_y + total_depth * 0.64, 0.0))
        concrete_parts.append(s3d.at(s3d.box(f"sw_hi_{sx}", 0.48, total_depth * 0.36, total_h + 0.45), sx, front_y + total_depth * 0.85, 0.0))

    # 2. Stepped seating risers + individual bench seats + central staircase & rails
    aisle_w = 1.85
    half_span = (width - aisle_w - 1.3) * 0.5
    for t in range(tiers):
        ry = 1.55 + t * tier_rise
        rz = front_y + 0.9 + t * tier_depth
        concrete_parts.append(s3d.at(s3d.box(f"riser_{t}", width - 0.6, tier_depth + 0.08, tier_rise + 0.16), 0.0, rz, ry - 0.25))
        for sgn in (-1, 1):
            bx = sgn * (aisle_w * 0.5 + half_span * 0.5 + 0.15)
            seat_parts.append(s3d.at(s3d.box(f"seat_{t}_{sgn}", half_span, 0.44, 0.12), bx, rz - 0.08, ry + 0.22))
            seat_parts.append(s3d.at(s3d.box(f"sbk_{t}_{sgn}", half_span, 0.10, 0.34), bx, rz + 0.14, ry + 0.42))

    diag_pitch = math.degrees(math.atan2(total_h - 1.55, total_depth))
    diag_len = math.hypot(total_depth, total_h - 1.55)
    concrete_parts.append(
        s3d.at(s3d.box("stair_ramp", aisle_w, diag_len, 0.16), 0.0, front_y + 0.9 + total_depth * 0.5, 1.55 + (total_h - 1.55) * 0.5, rx=diag_pitch)
    )
    with s3d.facets(5):
        for rx in (-aisle_w * 0.46, aisle_w * 0.46):
            steel_parts.append(s3d.wire(f"rail_{rx}", [(rx, front_y + 0.9, 2.35), (rx, front_y + 0.9 + total_depth, total_h + 0.85)], 0.055, tip="flat"))

    # 3. Rear concourse structural wall + VIP hospitality glass suite with steel mullions
    rear_y = front_y + 1.5 + total_depth
    concrete_parts.append(s3d.at(s3d.box("back_wall", width, 0.95, total_h + 3.4), 0.0, rear_y, 0.0))
    glass_parts.append(s3d.at(s3d.box("vip_glass", width - 1.0, 2.8, 2.45), 0.0, rear_y - 1.2, total_h + 0.35))
    for mx in (-6.0, -2.0, 2.0, 6.0):
        steel_parts.append(s3d.at(s3d.box(f"mull_{mx}", 0.14, 2.9, 2.52), mx, rear_y - 1.2, total_h + 0.32))

    # 4. Cantilevered upward-pitched canopy deck (-6 deg so front lip lifts cleanly), fascia, columns, cables & lights
    roof_z = total_h + 4.25
    roof_depth = total_depth + 6.8
    roof_cy = front_y - 1.3 + roof_depth * 0.5
    tilt_deg = -6.0
    front_lift = (roof_depth * 0.5) * math.sin(math.radians(-tilt_deg))

    steel_parts.append(s3d.at(s3d.box("canopy_deck", width + 0.4, roof_depth, 0.34), 0.0, roof_cy, roof_z, rx=tilt_deg))
    seat_parts.append(s3d.at(s3d.box("canopy_fascia", width + 0.4, 0.28, 0.50), 0.0, roof_cy - roof_depth * 0.49, roof_z + front_lift - 0.06))

    with s3d.facets(5):
        for col_x in (-width * 0.45, 0.0, width * 0.45):
            steel_parts.append(s3d.at(s3d.box(f"col_{col_x}", 0.52, 0.62, roof_z + 1.8), col_x, rear_y + 0.45, 0.0))
            steel_parts.append(s3d.at(s3d.box(f"rib_{col_x}", 0.36, roof_depth - 0.4, 0.52), col_x, roof_cy, roof_z - 0.36, rx=tilt_deg))
            steel_parts.append(s3d.at(s3d.box(f"mast_{col_x}", 0.40, 0.40, 2.4), col_x, rear_y + 0.45, roof_z + 1.8))
            steel_parts.append(
                s3d.wire(
                    f"cable_{col_x}",
                    [(col_x, rear_y + 0.45, roof_z + 3.9), (col_x, roof_cy - roof_depth * 0.34, roof_z + front_lift * 0.72)],
                    0.055,
                    tip="flat",
                )
            )

    light_parts.append(s3d.at(s3d.box("flood_bar", width * 0.74, 0.32, 0.24), 0.0, roof_cy - roof_depth * 0.42, roof_z + front_lift * 0.85 - 0.24, rx=-22.0))

    def _finish(parts, name, kind, color, **kw):
        m = parts[0] if len(parts) == 1 else s3d.merge(*parts)
        m.name = name
        s3d.material(m, kind, color=color, **kw)
        return m

    asm = s3d.assembly(
        "Grandstand_Bay",
        _finish(concrete_parts, "Stand_Concrete", "concrete", "#b8c2ce", roughness=0.84),
        _finish(steel_parts, "Stand_Steel", "painted_metal", "#222d3f", roughness=0.44, metallic=0.65),
        _finish(seat_parts, "Stand_Seats", "plastic", "#c81e28", roughness=0.48),
        _finish(glass_parts, "Stand_VIPGlass", "glass", "#0f2844", roughness=0.10),
        _finish(light_parts, "Stand_Lights", "light", "#fff6df", emission=2.4),
    )
    s3d.export(asm, out_path)
    apply_draco_postpass(out_path, level=6)
    return inspect_glb(out_path)


def build_pit_garage_bay(out_path: str, width: float = 18.0):
    """Modular 18m 2-story Pit Garage + VIP Paddock Club gallery (+Z front faces pit lane)."""
    init_sand3d_meters()
    concrete_parts, steel_parts, dark_parts, trim_parts, glass_parts, light_parts = [], [], [], [], [], []

    # Concrete garage core piers & lower facade
    dark_parts.append(s3d.at(s3d.box("core_shell", width, 14.5, 5.2), 0.0, 0.5, 0.0))
    for px in (-width * 0.5 + 0.45, 0.0, width * 0.5 - 0.45):
        concrete_parts.append(s3d.at(s3d.box(f"pier_{px}", 0.82, 1.2, 5.3), px, -6.9, 0.0))

    # Two recessed rolled garage doors + glowing header strip per 18m bay
    for gx in (-width * 0.24, width * 0.24):
        dark_parts.append(s3d.at(s3d.box(f"door_{gx}", 6.6, 0.45, 3.85), gx, -6.95, 0.0))
        light_parts.append(s3d.at(s3d.box(f"hdr_l_{gx}", 6.3, 0.35, 0.26), gx, -7.15, 4.15))

    # 2nd-floor cantilevered concrete terrace slab + white fascia trim
    trim_parts.append(s3d.at(s3d.box("vip_floor", width + 0.2, 18.8, 0.54), 0.0, -1.2, 5.2))
    # Balcony glass balustrade facing pit lane
    glass_parts.append(s3d.at(s3d.box("balcony_glass", width - 0.4, 0.12, 1.15), 0.0, -10.35, 5.74))
    steel_parts.append(s3d.at(s3d.box("balcony_rail", width, 0.16, 0.10), 0.0, -10.35, 6.89))

    # Upper VIP Lounge glazed gallery + mullions + overhanging roof canopy
    glass_parts.append(s3d.at(s3d.box("vip_suite", width - 0.6, 12.8, 3.75), 0.0, 0.6, 5.74))
    for mx in (-6.0, -2.0, 2.0, 6.0):
        steel_parts.append(s3d.at(s3d.box(f"vmul_{mx}", 0.18, 13.0, 3.8), mx, 0.6, 5.74))

    trim_parts.append(s3d.at(s3d.box("vip_roof", width + 0.3, 21.2, 0.68), 0.0, -1.8, 9.48))
    steel_parts.append(s3d.at(s3d.box("roof_hvac", 3.6, 2.8, 1.15), -3.5, 2.5, 10.16))
    steel_parts.append(s3d.at(s3d.box("roof_hvac2", 2.8, 2.2, 0.95), 4.2, 3.0, 10.16))

    def _m(parts, nm, kind, col, **kw):
        o = parts[0] if len(parts) == 1 else s3d.merge(*parts)
        o.name = nm
        s3d.material(o, kind, color=col, **kw)
        return o

    asm = s3d.assembly(
        "Pit_Garage_Bay",
        _m(concrete_parts, "Pit_Concrete", "concrete", "#bcc6d2", roughness=0.82),
        _m(steel_parts, "Pit_Steel", "painted_metal", "#253042", roughness=0.45, metallic=0.62),
        _m(dark_parts, "Pit_Dark", "painted_metal", "#131b29", roughness=0.72),
        _m(trim_parts, "Pit_WhiteTrim", "painted_metal", "#e8eef5", roughness=0.38),
        _m(glass_parts, "Pit_Glass", "glass", "#0d233c", roughness=0.08),
        _m(light_parts, "Pit_Lights", "light", "#fff5db", emission=2.0),
    )
    s3d.export(asm, out_path)
    apply_draco_postpass(out_path, level=6)
    return inspect_glb(out_path)


def build_race_control_tower(out_path: str):
    """Multi-story Race Control & Media Center Tower."""
    init_sand3d_meters()
    conc, steel, glass, trim, lights = [], [], [], [], []

    conc.append(s3d.at(s3d.box("base_podium", 15.0, 11.5, 15.0), 0.0, 0.0, 0.0))
    for fx in (-5.5, 5.5):
        steel.append(s3d.at(s3d.box(f"spine_{fx}", 0.9, 12.1, 15.2), fx, 0.0, 0.0))

    # Wrap-around cantilevered Steward Observation Deck
    trim.append(s3d.at(s3d.box("deck_floor", 19.5, 15.0, 0.65), 0.0, -0.8, 15.0))
    glass.append(s3d.at(s3d.box("deck_glass", 18.6, 14.2, 4.4), 0.0, -0.8, 15.65))
    for mx in (-7.2, -3.6, 0.0, 3.6, 7.2):
        steel.append(s3d.at(s3d.box(f"rcmul_{mx}", 0.22, 14.5, 4.5), mx, -0.8, 15.65))
    trim.append(s3d.at(s3d.box("deck_roof", 20.6, 16.0, 0.72), 0.0, -0.8, 20.05))
    lights.append(s3d.at(s3d.box("rc_halo", 19.8, 15.2, 0.24), 0.0, -0.8, 19.85))

    with s3d.facets(8):
        steel.append(s3d.at(s3d.cylinder("mast_core", 0.55, 6.2), 0.0, 0.0, 20.77))
        trim.append(s3d.at(s3d.cylinder("radar_dish", 2.4, 0.45), 0.0, 0.0, 25.4))

    def _m(parts, nm, kind, col, **kw):
        o = parts[0] if len(parts) == 1 else s3d.merge(*parts)
        o.name = nm
        s3d.material(o, kind, color=col, **kw)
        return o

    asm = s3d.assembly(
        "Race_Control_Tower",
        _m(conc, "RC_Concrete", "concrete", "#b8c2ce", roughness=0.80),
        _m(steel, "RC_Steel", "painted_metal", "#1e293b", roughness=0.45, metallic=0.65),
        _m(trim, "RC_Trim", "painted_metal", "#eef3f8", roughness=0.38),
        _m(glass, "RC_Glass", "glass", "#0c223b", roughness=0.08),
        _m(lights, "RC_Lights", "light", "#e0f2fe", emission=2.2),
    )
    s3d.export(asm, out_path)
    apply_draco_postpass(out_path, level=6)
    return inspect_glb(out_path)


def build_floodlight_tower(out_path: str):
    """16m Stadium Floodlight Tower with concrete base, tapered steel mast & 6-head LED rack."""
    init_sand3d_meters()
    conc, steel, lights = [], [], []
    with s3d.facets(6):
        conc.append(s3d.at(s3d.cylinder("footing", 0.85, 0.9), 0.0, 0.0, 0.0))
        steel.append(s3d.at(s3d.cylinder("mast_lo", 0.44, 8.5), 0.0, 0.0, 0.9))
        steel.append(s3d.at(s3d.cylinder("mast_hi", 0.30, 7.6), 0.0, 0.0, 9.2))
    steel.append(s3d.at(s3d.box("cross_arm", 3.6, 0.35, 0.35), 0.0, -0.35, 16.4))
    steel.append(s3d.at(s3d.box("head_hood", 3.4, 0.52, 0.95), 0.0, -0.55, 15.85, rx=-24.0))
    for lx in (-1.15, 0.0, 1.15):
        for lz in (15.65, 16.15):
            lights.append(s3d.at(s3d.box(f"lamp_{lx}_{lz}", 0.82, 0.16, 0.34), lx, -0.82, lz, rx=-24.0))

    def _m(parts, nm, kind, col, **kw):
        o = parts[0] if len(parts) == 1 else s3d.merge(*parts)
        o.name = nm
        s3d.material(o, kind, color=col, **kw)
        return o

    asm = s3d.assembly(
        "Floodlight_Tower",
        _m(conc, "FL_Concrete", "concrete", "#9ca7b4", roughness=0.88),
        _m(steel, "FL_Steel", "painted_metal", "#334155", roughness=0.48, metallic=0.62),
        _m(lights, "FL_Lights", "light", "#fff7e2", emission=3.0),
    )
    s3d.export(asm, out_path)
    apply_draco_postpass(out_path, level=6)
    return inspect_glb(out_path)


def build_pedestrian_bridge(out_path: str, span: float = 28.0):
    """Architectural motorsport pedestrian crossover skybridge straddling road cleanly at 7.6m clearance."""
    init_sand3d_meters()
    conc, steel, glass, trim = [], [], [], []
    half = span * 0.5
    deck_z = 7.4

    # Twin end concrete elevator/stair towers outside barriers
    for sx in (-half, half):
        conc.append(s3d.at(s3d.box(f"tower_{sx}", 2.6, 3.8, 10.6), sx, 0.0, 0.0))
        trim.append(s3d.at(s3d.box(f"cap_{sx}", 3.0, 4.2, 0.5), sx, 0.0, 10.6))

    # Clear-span steel deck + side truss chords + enclosed glazed walkway
    steel.append(s3d.at(s3d.box("bridge_deck", span - 1.4, 3.2, 0.55), 0.0, 0.0, deck_z))
    trim.append(s3d.at(s3d.box("bridge_roof", span + 0.4, 3.5, 0.38), 0.0, 0.0, deck_z + 2.9))
    glass.append(s3d.at(s3d.box("walkway_glass", span - 2.4, 2.7, 2.35), 0.0, 0.0, deck_z + 0.55))

    # Diagonal architectural steel truss ribs along both facades
    n_ribs = 7
    for i in range(n_ribs):
        rx = -half + 2.0 + i * ((span - 4.0) / (n_ribs - 1))
        for sy in (-1.45, 1.45):
            steel.append(s3d.at(s3d.box(f"rib_{i}_{sy}", 0.24, 0.22, 2.55), rx, sy, deck_z + 0.45))

    def _m(parts, nm, kind, col, **kw):
        o = parts[0] if len(parts) == 1 else s3d.merge(*parts)
        o.name = nm
        s3d.material(o, kind, color=col, **kw)
        return o

    asm = s3d.assembly(
        "Pedestrian_Bridge",
        _m(conc, "BR_Concrete", "concrete", "#b4beca", roughness=0.82),
        _m(steel, "BR_Steel", "painted_metal", "#1e293b", roughness=0.42, metallic=0.65),
        _m(trim, "BR_Trim", "painted_metal", "#f1f5f9", roughness=0.38),
        _m(glass, "BR_Glass", "glass", "#0e2742", roughness=0.10),
    )
    s3d.export(asm, out_path)
    apply_draco_postpass(out_path, level=6)
    return inspect_glb(out_path)


def build_camera_platform(out_path: str):
    """Elevated broadcast TV camera tower & operator cage."""
    init_sand3d_meters()
    steel, trim = [], []
    with s3d.facets(6):
        steel.append(s3d.at(s3d.cylinder("cam_col", 0.36, 7.2), 0.0, 0.0, 0.0))
    steel.append(s3d.at(s3d.box("cam_deck", 2.2, 2.2, 0.22), 0.0, 0.0, 7.2))
    trim.append(s3d.at(s3d.box("cam_rail_f", 2.2, 0.10, 0.95), 0.0, -1.05, 7.42))
    trim.append(s3d.at(s3d.box("cam_rail_b", 2.2, 0.10, 0.95), 0.0, 1.05, 7.42))
    steel.append(s3d.at(s3d.box("cam_pod", 0.55, 0.95, 0.45), 0.0, -0.35, 8.15))

    m_s = s3d.merge(*steel)
    m_s.name = "CAM_Steel"
    s3d.material(m_s, "painted_metal", color="#273244", roughness=0.48, metallic=0.6)
    m_t = s3d.merge(*trim)
    m_t.name = "CAM_Trim"
    s3d.material(m_t, "painted_metal", color="#e2e8f0", roughness=0.4)

    s3d.export(s3d.assembly("Camera_Platform", m_s, m_t), out_path)
    apply_draco_postpass(out_path, level=6)
    return inspect_glb(out_path)


def build_marshal_booth(out_path: str):
    """Detailed FIA trackside marshal safety bunker booth."""
    init_sand3d_meters()
    conc = s3d.at(s3d.box("m_base", 2.2, 2.2, 1.25), 0.0, 0.0, 0.0)
    steel = s3d.merge(
        s3d.at(s3d.box("mp_fl", 0.16, 0.16, 1.3), -0.95, -0.95, 1.25),
        s3d.at(s3d.box("mp_fr", 0.16, 0.16, 1.3), 0.95, -0.95, 1.25),
        s3d.at(s3d.box("mp_bl", 0.16, 0.16, 1.3), -0.95, 0.95, 1.25),
        s3d.at(s3d.box("mp_br", 0.16, 0.16, 1.3), 0.95, 0.95, 1.25),
        s3d.at(s3d.box("m_back", 2.0, 0.18, 1.2), 0.0, 0.95, 1.25),
    )
    trim = s3d.at(s3d.box("m_roof", 2.65, 2.75, 0.24), 0.0, -0.08, 2.52, rx=-5.0)
    s3d.material(conc, "concrete", color="#8f9aa8", roughness=0.85)
    s3d.material(steel, "painted_metal", color="#263142", roughness=0.48, metallic=0.6)
    s3d.material(trim, "plastic", color="#ea580c", roughness=0.45)

    s3d.export(s3d.assembly("Marshal_Booth", conc, steel, trim), out_path)
    apply_draco_postpass(out_path, level=6)
    return inspect_glb(out_path)


def build_ad_board_bay(out_path: str):
    """12m framed motorsport trackside hoarding board."""
    init_sand3d_meters()
    frame = s3d.merge(
        s3d.at(s3d.box("ad_frame", 12.0, 0.24, 1.25), 0.0, 0.0, 0.15),
        s3d.at(s3d.box("ad_leg_l", 0.22, 0.45, 0.25), -5.2, 0.0, 0.0),
        s3d.at(s3d.box("ad_leg_r", 0.22, 0.45, 0.25), 5.2, 0.0, 0.0),
    )
    face = s3d.at(s3d.box("ad_face", 11.7, 0.08, 1.05), 0.0, -0.13, 0.24)
    s3d.material(frame, "painted_metal", color="#1b2434", roughness=0.45, metallic=0.6)
    s3d.material(face, "plastic", color="#dc2626", roughness=0.42)
    s3d.export(s3d.assembly("Ad_Board", frame, face), out_path)
    apply_draco_postpass(out_path, level=6)
    return inspect_glb(out_path)


def render_stadium_lineup(stadium_paths: list[str], grass_paths: list[str], out_png: str):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    for eng in ("BLENDER_EEVEE_NEXT", "BLENDER_EEVEE", "CYCLES"):
        try:
            scene.render.engine = eng
            break
        except Exception:
            pass
    scene.render.resolution_x = 1600
    scene.render.resolution_y = 720
    scene.view_settings.view_transform = "Standard"

    bpy.ops.mesh.primitive_plane_add(size=240, location=(0, 0, 0))
    gnd = bpy.context.active_object
    gm = bpy.data.materials.new("Meadow")
    gm.use_nodes = True
    gm.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.19, 0.30, 0.12, 1.0)
    gm.node_tree.nodes["Principled BSDF"].inputs["Roughness"].default_value = 0.92
    gnd.data.materials.append(gm)

    world = bpy.data.worlds.new("Sky")
    world.use_nodes = True
    world.node_tree.nodes["Background"].inputs[0].default_value = (0.50, 0.67, 0.84, 1.0)
    world.node_tree.nodes["Background"].inputs[1].default_value = 1.0
    scene.world = world

    sun_d = bpy.data.lights.new("Sun", type="SUN")
    sun_d.energy = 3.2
    sun = bpy.data.objects.new("Sun", sun_d)
    sun.rotation_euler = (math.radians(44), math.radians(15), math.radians(-30))
    scene.collection.objects.link(sun)

    offsets = [-46.0, -24.0, -4.0, 14.0, 32.0, 50.0, 58.0, 66.0]
    for path, px in zip(stadium_paths, offsets):
        before = set(bpy.data.objects)
        bpy.ops.import_scene.gltf(filepath=path)
        for o in set(bpy.data.objects) - before:
            if o.parent is None:
                o.location = (px, 0.0, 0.0)

    for idx, gp in enumerate(grass_paths):
        for rep in range(3):
            b2 = set(bpy.data.objects)
            bpy.ops.import_scene.gltf(filepath=gp)
            for o in set(bpy.data.objects) - b2:
                if o.parent is None:
                    o.location = (-12.0 + idx * 9.0 + rep * 2.2, -16.0 - rep * 1.4, 0.0)
                    o.scale = (1.5, 1.5, 1.5)

    cam_d = bpy.data.cameras.new("LineupCam")
    cam_d.lens = 24
    cam = bpy.data.objects.new("LineupCam", cam_d)
    cam.location = (6.0, -68.0, 18.0)
    cam.rotation_euler = (math.radians(78.0), 0.0, 0.0)
    scene.collection.objects.link(cam)
    scene.camera = cam

    scene.render.filepath = out_png
    bpy.ops.render.render(write_still=True)


def main():
    os.makedirs(TREES_DIR, exist_ok=True)
    os.makedirs(PROPS_DIR, exist_ok=True)
    os.makedirs(STADIUM_DIR, exist_ok=True)

    manifest = {"sand3d": True, "grassVariants": {}, "stadium": {}}

    grass_specs = [
        ("grass_short.glb", dict(blades=18, height=0.28, width=0.062, radius=0.58, lean_base=34, base_rgb=(0.24, 0.43, 0.14), tip_rgb=(0.56, 0.80, 0.30), seed=741)),
        ("grass_medium.glb", dict(blades=24, height=0.44, width=0.068, radius=0.66, lean_base=38, base_rgb=(0.23, 0.41, 0.13), tip_rgb=(0.64, 0.85, 0.34), seed=751)),
        ("grass_tall_wild.glb", dict(blades=26, height=0.64, width=0.072, radius=0.72, lean_base=42, base_rgb=(0.25, 0.38, 0.12), tip_rgb=(0.74, 0.80, 0.36), seed=761)),
    ]
    grass_paths = []
    for fname, kw in grass_specs:
        info = build_grass_variant(fname, **kw)
        manifest["grassVariants"][fname.replace(".glb", "")] = info
        grass_paths.append(os.path.join(TREES_DIR, fname))

    stadium_builders = [
        ("grandstand_bay.glb", build_grandstand_bay),
        ("pit_garage_bay.glb", build_pit_garage_bay),
        ("race_control_tower.glb", build_race_control_tower),
        ("pedestrian_bridge.glb", build_pedestrian_bridge),
        ("floodlight_tower.glb", build_floodlight_tower),
        ("camera_platform.glb", build_camera_platform),
        ("marshal_booth.glb", build_marshal_booth),
        ("ad_board_bay.glb", build_ad_board_bay),
    ]
    stadium_paths = []
    for fname, fn in stadium_builders:
        p = os.path.join(STADIUM_DIR, fname)
        info = fn(p)
        manifest["stadium"][fname.replace(".glb", "")] = info
        stadium_paths.append(p)

    # Also keep props/marshal_booth.glb synced with the upgraded Sand3D marshal booth
    build_marshal_booth(os.path.join(PROPS_DIR, "marshal_booth.glb"))

    lineup_png = os.path.join(os.path.dirname(__file__), "stage4_stadium_lineup.png")
    render_stadium_lineup(stadium_paths, grass_paths, lineup_png)

    with open(os.path.join(STADIUM_DIR, "manifest.json"), "w", encoding="utf-8") as f:
        json.dump(manifest, f, indent=2)

    print("\n=== SAND3D STADIUM & GRASS ASSET SUITE ===")
    total_kb = 0.0
    for grp in ("grassVariants", "stadium"):
        for k, v in manifest[grp].items():
            total_kb += v["kb"]
            print(f"  {grp:14s} {k:22s} {v['kb']:6.2f} KB  tris={v['totalTris']:5d}  W={v['width']:5.2f}  H={v['height']:5.2f}")
    print(f"TOTAL NEW ASSETS: {round(total_kb, 2)} KB | Lineup: {lineup_png}")


if __name__ == "__main__":
    main()
