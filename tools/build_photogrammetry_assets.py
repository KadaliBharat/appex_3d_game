"""Convert Poly Haven CC0 photogrammetry scans into compact Draco GLBs for frontend/public/models/props/."""

from __future__ import annotations

import os
import tempfile
import bpy
import mathutils

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
SRC_ROOT = r"C:\Users\kadali bharat\.gemini\antigravity\scratch\photogrammetry_src"
OUT_DIR = os.path.join(ROOT, "frontend", "public", "models", "props")
os.makedirs(OUT_DIR, exist_ok=True)

ASSETS = [
    {
        "id": "concrete_barrier_scan",
        "gltf": os.path.join(SRC_ROOT, "concrete_road_barrier", "concrete_road_barrier_1k.gltf"),
        "target_tris": 1200,
        "uniform_scale": 1.15,
        "embed_z": -0.01,
    },
    {
        "id": "boulder_scan_01",
        "gltf": os.path.join(SRC_ROOT, "boulder_01", "boulder_01_1k.gltf"),
        "target_tris": 1100,
        "uniform_scale": 1.0,
        "embed_z": -0.05,
    },
    {
        "id": "boulder_scan_02",
        "gltf": os.path.join(SRC_ROOT, "namaqualand_boulder_02", "namaqualand_boulder_02_1k.gltf"),
        "target_tris": 1250,
        "uniform_scale": 1.0,
        "embed_z": -0.05,
    },
]


def downscale_images_to_384(tmp_dir: str):
    """Resize loaded photogrammetry images to 384px & unpack so glTF embeds compact textures."""
    for idx, img in enumerate(list(bpy.data.images)):
        if img.size[0] == 0 or img.size[1] == 0:
            continue
        if img.packed_file is not None:
            img.unpack(method="REMOVE")
        w, h = img.size[0], img.size[1]
        if w > 384 or h > 384:
            img.scale(384, 384)
        # Keep non-color data maps lossless PNG at 384px (normal/ORM) or JPEG for albedo
        is_color = "diff" in img.name.lower() or "albedo" in img.name.lower() or "base" in img.name.lower()
        ext = "jpg" if is_color else "png"
        out_tex = os.path.join(tmp_dir, f"tex_{idx}.{ext}")
        img.filepath_raw = out_tex
        img.file_format = "JPEG" if is_color else "PNG"
        bpy.context.scene.render.image_settings.file_format = img.file_format
        bpy.context.scene.render.image_settings.quality = 82
        img.save()
        img.filepath = out_tex
        img.reload()


def process_asset(cfg: dict, tmp_dir: str):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=cfg["gltf"])

    meshes = [o for o in bpy.data.objects if o.type == "MESH"]
    assert len(meshes) >= 1, f"Expected mesh in {cfg['gltf']}"

    # Join if multiple meshes
    bpy.ops.object.select_all(action="DESELECT")
    for o in meshes:
        o.select_set(True)
    bpy.context.view_layer.objects.active = meshes[0]
    if len(meshes) > 1:
        bpy.ops.object.join()

    obj = bpy.context.view_layer.objects.active
    obj.name = cfg["id"]
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

    # Merge split UV seams vertices lightly only if decimate needs manifold connectivity
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.mesh.remove_doubles(threshold=0.0005)
    bpy.ops.object.mode_set(mode="OBJECT")

    # Decimate cleanly preserving UVs
    bpy.context.evaluated_depsgraph_get().update()
    tri_count = sum(max(1, len(p.vertices) - 2) for p in obj.data.polygons)
    if tri_count > cfg["target_tris"]:
        ratio = max(0.005, cfg["target_tris"] / float(tri_count))
        mod = obj.modifiers.new(name="DecimateScan", type="DECIMATE")
        mod.decimate_type = "COLLAPSE"
        mod.ratio = ratio
        mod.use_collapse_triangulate = True
        bpy.ops.object.modifier_apply(modifier=mod.name)

    # Scale uniformly, center X/Y at origin, ground minZ to embed_z
    s = cfg["uniform_scale"]
    if s != 1.0:
        for v in obj.data.vertices:
            v.co *= s
    obj.data.update()

    xs = [v.co.x for v in obj.data.vertices]
    ys = [v.co.y for v in obj.data.vertices]
    zs = [v.co.z for v in obj.data.vertices]
    cx = 0.5 * (min(xs) + max(xs))
    cy = 0.5 * (min(ys) + max(ys))
    dz = min(zs) - cfg["embed_z"]
    for v in obj.data.vertices:
        v.co.x -= cx
        v.co.y -= cy
        v.co.z -= dz
    obj.data.update()

    # Smooth shading with sharp seams preserved automatically by angle
    bpy.ops.object.shade_smooth()

    downscale_images_to_384(tmp_dir)

    out_path = os.path.join(OUT_DIR, f"{cfg['id']}.glb")
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format="GLB",
        use_selection=True,
        export_apply=True,
        export_normals=True,
        export_tangents=True,
        export_image_format="AUTO",
        export_jpeg_quality=82,
        export_draco_mesh_compression_enable=True,
        export_draco_mesh_compression_level=6,
    )

    final_tris = sum(max(1, len(p.vertices) - 2) for p in obj.data.polygons)
    sz_kb = os.path.getsize(out_path) / 1024.0
    print(f"BUILT {cfg['id']}.glb -> {final_tris} tris, {sz_kb:.1f} KB")


def main():
    with tempfile.TemporaryDirectory() as tmp_dir:
        for cfg in ASSETS:
            process_asset(cfg, tmp_dir)


if __name__ == "__main__":
    main()
