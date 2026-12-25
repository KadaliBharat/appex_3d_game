"""Build normalized LOD0/LOD1/LOD2 Draco GLBs for the 7th GT3 car: 2024 Porsche 911 (992) GT3 R."""

from __future__ import annotations

import os
import pathlib
import sys
import bpy
import mathutils

TOOLS_DIR = pathlib.Path(__file__).resolve().parent
if str(TOOLS_DIR) not in sys.path:
    sys.path.insert(0, str(TOOLS_DIR))

import build_gt3_fleet as fleet  # noqa: E402

SRC_GLB = pathlib.Path(r"C:\Users\kadali bharat\.gemini\antigravity\scratch\photogrammetry_src\porsche-992-gt3-r\model.glb")


def mat_names_of(obj: bpy.types.Object) -> str:
    return " ".join((m.name if m else "") for m in obj.data.materials).lower()


def classify_wheel_quadrant(obj: bpy.types.Object) -> str | None:
    bmin, bmax = fleet.world_bbox([obj])
    cx = 0.5 * (bmin.x + bmax.x)
    cy = 0.5 * (bmin.y + bmax.y)
    # After 10x scaling: +X = Left, -X = Right, -Y = Front, +Y = Rear
    if abs(cx) < 0.45:
        return None
    lr = "Left" if cx > 0.0 else "Right"
    fb = "Front" if cy < 0.0 else "Rear"
    return f"{fb}{lr}"


def main():
    car_id = "porsche-911-gt3-r"
    fleet.clear_scene()
    bpy.ops.import_scene.gltf(filepath=str(SRC_GLB))

    # Drop static speed-blur wheel overlays and debug placeholder quads
    for o in list(bpy.data.objects):
        if o.type != "MESH":
            continue
        mn = mat_names_of(o)
        if "rim_blur" in mn or "worldgridmaterial" in mn or "phisics_dash" in mn:
            bpy.data.objects.remove(o, do_unlink=True)

    fleet.bake_world_transforms_and_flatten()

    # Raw asset was 0.1x scale (~0.476m long). Scale 10.0x first to inspect true meters.
    fleet.transform_all_meshes(mathutils.Matrix.Diagonal((10.0, 10.0, 10.0, 1.0)))

    # Identify wheel/tire/rim and brake/caliper meshes BEFORE final centering
    wheel_groups: dict[str, list[bpy.types.Object]] = {
        "FrontLeft": [],
        "FrontRight": [],
        "RearLeft": [],
        "RearRight": [],
    }
    brake_groups: dict[str, list[bpy.types.Object]] = {
        "FrontLeft": [],
        "FrontRight": [],
        "RearLeft": [],
        "RearRight": [],
    }
    tire_objs: list[bpy.types.Object] = []

    for o in list(bpy.data.objects):
        if o.type != "MESH":
            continue
        mn = mat_names_of(o)
        quad = classify_wheel_quadrant(o)
        if not quad:
            continue
        if "tyre" in mn or "tire" in mn:
            wheel_groups[quad].append(o)
            tire_objs.append(o)
        elif "ext_rim" in mn:
            wheel_groups[quad].append(o)
        elif "ext_disc" in mn or "ext_caliper" in mn or o.name in {"Object_180", "Object_187", "Object_197", "Object_204"}:
            brake_groups[quad].append(o)

    all_meshes = [o for o in bpy.data.objects if o.type == "MESH"]
    bmin, bmax = fleet.world_bbox(all_meshes)
    wmin, wmax = fleet.world_bbox(tire_objs)

    fl_min, fl_max = fleet.world_bbox([o for o in wheel_groups["FrontLeft"]])
    rl_min, rl_max = fleet.world_bbox([o for o in wheel_groups["RearLeft"]])
    y_axle_mid = 0.5 * (0.5 * (fl_min.y + fl_max.y) + 0.5 * (rl_min.y + rl_max.y))
    x_mid = 0.5 * (bmin.x + bmax.x)

    # Normalize exactly to real 992 GT3 R proportions (~4.66m length) with tire bottom grounded at Z=0
    cur_len = bmax.y - bmin.y
    scale = 4.66 / cur_len
    mat_norm = (
        mathutils.Matrix.Diagonal((scale, scale, scale, 1.0))
        @ mathutils.Matrix.Translation((-x_mid, -y_axle_mid, -wmin.z))
    )
    fleet.transform_all_meshes(mat_norm)

    col = bpy.context.scene.collection
    car_root = bpy.data.objects.new("CarRoot", None)
    col.objects.link(car_root)

    # Standard materials (matching carBuilder.js names)
    mats = {
        "BodyPaint": fleet.make_pbr_material("BodyPaint", (0.92, 0.72, 0.12), metallic=0.32, roughness=0.16, coat=0.98),
        "CarbonFiber": fleet.make_carbon_fiber_material("CarbonFiber"),
        "Glass": fleet.make_pbr_material("Glass", (0.02, 0.03, 0.045), metallic=0.08, roughness=0.04, coat=0.95, alpha=0.40),
        "LightLensClear": fleet.make_pbr_material("LightLensClear", (0.94, 0.96, 1.0), metallic=0.02, roughness=0.04, coat=0.95, alpha=0.14),
        "Headlights": fleet.make_pbr_material("Headlights", (1.0, 0.96, 0.78), roughness=0.08, emission=(1.0, 0.94, 0.68), emission_strength=9.5),
        "Taillights": fleet.make_pbr_material("Taillights", (0.96, 0.04, 0.04), roughness=0.10, emission=(1.0, 0.05, 0.02), emission_strength=8.0),
        "Interior": fleet.make_pbr_material("Interior", (0.07, 0.075, 0.09), metallic=0.20, roughness=0.66),
        "MetalDark": fleet.make_pbr_material("MetalDark", (0.09, 0.10, 0.12), metallic=0.86, roughness=0.30),
        "GrilleDark": fleet.make_pbr_material("GrilleDark", (0.025, 0.025, 0.03), metallic=0.45, roughness=0.50),
        "Chrome": fleet.make_pbr_material("Chrome", (0.82, 0.84, 0.87), metallic=0.96, roughness=0.14),
        "Tire": fleet.make_pbr_material("Tire", (0.035, 0.037, 0.042), metallic=0.02, roughness=0.84),
        "Rim": fleet.make_pbr_material("Rim", (0.68, 0.56, 0.24), metallic=0.92, roughness=0.22),
        "BrakeDisc": fleet.make_pbr_material("BrakeDisc", (0.50, 0.52, 0.56), metallic=0.92, roughness=0.28),
        "BrakeCaliper": fleet.make_pbr_material("BrakeCaliper", (0.86, 0.06, 0.04), metallic=0.48, roughness=0.24, coat=0.55),
    }

    wheel_flat = [o for lst in wheel_groups.values() for o in lst]
    brake_flat = [o for lst in brake_groups.values() for o in lst]
    wheel_set = set(wheel_flat + brake_flat)

    body_objs = []
    glass_objs = []
    lens_objs = []
    hl_objs = []
    tl_objs = []
    int_objs = []
    chassis_objs = []

    for o in list(bpy.data.objects):
        if o.type != "MESH" or o in wheel_set:
            continue
        mn = mat_names_of(o)
        omin, omax = fleet.world_bbox([o])
        cy = 0.5 * (omin.y + omax.y)
        if "carpaint" in mn or "ext_tamp" in mn or "mirror" in mn:
            body_objs.append(o)
        elif "ext_glass_emissive" in mn:
            lens_objs.append(o)
        elif "windows" in mn or "windshield" in mn or "int_glass" in mn:
            glass_objs.append(o)
        elif "emissive_light_front" in mn or ("aux_light" in mn and cy < -1.5):
            hl_objs.append(o)
        elif "emissive_light_rear" in mn:
            tl_objs.append(o)
        elif "int_" in mn or "seat_" in mn or "steer" in mn or "sparco" in mn or "display" in mn or "belt_" in mn or "led_" in mn:
            int_objs.append(o)
        else:
            chassis_objs.append(o)

    # Use clean uniform GT3 BodyPaint (supports all HUD paint swatches + clearcoat flake shader)
    # Pre-clean split seams BEFORE decimating so curved 992 fenders/roof stay silky smooth without faceting.
    for o in body_objs:
        fleet.clean_mesh_geometry(o, weld_dist=0.00025, dedup_faces=True)
        if len(o.data.polygons) > 15000:
            fleet.decimate_object(o, 0.54)
            fleet.clean_mesh_geometry(o, weld_dist=0.00015, dedup_faces=False)
        fleet.replace_material_slot_map(
            o,
            lambda mn, on: mats["BodyPaint"]
            if "carpaint" in mn.lower()
            else (mats["Chrome"] if "mirror" in mn.lower() else mats["CarbonFiber"]),
        )
    body_obj = fleet.join_objects(body_objs, "Body", col)
    fleet.set_smooth_with_sharp_edges(body_obj, 52.0, weighted=True)
    body_obj.parent = car_root
    fleet.claim_done([body_obj])

    for o in glass_objs:
        fleet.assign_single_material(o, mats["Glass"])
    for o in lens_objs:
        fleet.assign_single_material(o, mats["LightLensClear"])
    glass_obj = fleet.join_objects(glass_objs + lens_objs, "Glass", col)
    glass_obj.parent = car_root
    fleet.claim_done([glass_obj])

    for o in hl_objs:
        fleet.assign_single_material(o, mats["Headlights"])
    hl_obj = fleet.join_objects(hl_objs, "Headlights", col)
    hl_obj.parent = car_root
    fleet.claim_done([hl_obj])

    for o in tl_objs:
        fleet.assign_single_material(o, mats["Taillights"])
    tl_obj = fleet.join_objects(tl_objs, "Taillights", col)
    tl_obj.parent = car_root
    fleet.claim_done([tl_obj])

    for o in int_objs:
        if len(o.data.polygons) > 6000:
            fleet.decimate_object(o, 0.14)
        fleet.replace_material_slot_map(o, lambda mn, on: mats["CarbonFiber"] if "carbon" in mn.lower() else mats["Interior"])
    int_obj = fleet.join_objects(int_objs, "Interior", col)
    if len(int_obj.data.polygons) > 5500:
        fleet.decimate_object(int_obj, 5500.0 / float(len(int_obj.data.polygons)))
    int_obj.parent = car_root
    fleet.claim_done([int_obj])

    for o in chassis_objs:
        if len(o.data.polygons) > 6000:
            fleet.decimate_object(o, 0.35)
        def map_ch(mn, on):
            ml = mn.lower()
            if "kevlar" in ml or "carbon" in ml or "banner" in ml:
                return mats["CarbonFiber"]
            if "exalt" in ml or "mech" in ml:
                return mats["MetalDark"]
            return mats["GrilleDark"]
        fleet.replace_material_slot_map(o, map_ch)
    chassis_obj = fleet.join_objects(chassis_objs, "Chassis", col)
    if len(chassis_obj.data.polygons) > 7500:
        fleet.decimate_object(chassis_obj, 7500.0 / float(len(chassis_obj.data.polygons)))
    chassis_obj.parent = car_root
    fleet.claim_done([chassis_obj])

    # Wheel & brake material mapping
    for o in wheel_flat + brake_flat:
        def map_w(mn, on):
            ml = mn.lower()
            if "tyre" in ml or "tire" in ml:
                return mats["Tire"]
            if "disc" in ml:
                return mats["BrakeDisc"]
            if "caliper" in ml:
                return mats["BrakeCaliper"]
            if "detail" in ml:
                return mats["Chrome"]
            return mats["Rim"]
        fleet.replace_material_slot_map(o, map_w)

    wheel_specs = [
        (slot, wheel_groups[slot], brake_groups[slot], 0.0)
        for slot in ("FrontLeft", "FrontRight", "RearLeft", "RearRight")
    ]
    measured_wheels = fleet.finalize_wheel_groups(col, car_root, wheel_specs, wheel_decimate_ratio=0.52)

    return fleet.finalize_export_and_render(
        car_id,
        car_root,
        measured_wheels,
        mats,
        max_lod0_polys=58000,
    )


if __name__ == "__main__":
    main()
