"""Offline Sand3D + Blender (bpy) 3D Botanical Bough Spray & Bark Atlas Baker.

Renders high-detail 3D woody twigs + serrated/lobed leaves & conifer needle clusters
orthographically into compact mipmap-safe (alpha-bled) RGBA atlases for real-time WebGL.
Also generates procedural multi-species furrowed bark diffuse + tangent normal atlases.
"""

from __future__ import annotations

import math
import os
import bpy
import bmesh
import numpy as np
from mathutils import Euler, Vector


def _hex_srgb(h: str) -> tuple[float, float, float]:
    h = h.lstrip("#")
    return (int(h[0:2], 16) / 255.0, int(h[2:4], 16) / 255.0, int(h[4:6], 16) / 255.0)


def _srgb_to_linear(rgb: tuple[float, float, float]) -> tuple[float, float, float, float]:
    def conv(c):
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4

    return (conv(rgb[0]), conv(rgb[1]), conv(rgb[2]), 1.0)


def _bleed_alpha_rgba(rgba: np.ndarray, iterations: int = 10) -> np.ndarray:
    """Dilate RGB into transparent pixels so WebGL mipmapping never introduces white/black fringes."""
    out = rgba.copy()
    alpha = out[:, :, 3]
    valid = alpha > 16
    for _ in range(iterations):
        if np.all(valid):
            break
        rgb = out[:, :, :3].astype(np.float32)
        acc = np.zeros_like(rgb)
        cnt = np.zeros(alpha.shape, dtype=np.float32)
        for dy, dx in ((-1, 0), (1, 0), (0, -1), (0, 1), (-1, -1), (-1, 1), (1, -1), (1, 1)):
            sv = np.roll(np.roll(valid, dy, axis=0), dx, axis=1)
            sr = np.roll(np.roll(rgb, dy, axis=0), dx, axis=1)
            mask = sv & (~valid)
            acc[mask] += sr[mask]
            cnt[mask] += 1.0
        fill = cnt > 0
        out[fill, :3] = (acc[fill] / cnt[fill, None]).astype(np.uint8)
        valid |= fill
    return out


def _add_leaf_mesh_to_bmesh(
    bm: bmesh.types.BMesh,
    center: Vector,
    forward: Vector,
    up: Vector,
    length: float,
    width: float,
    shape: str,
    col_layer,
    rgba_lin: tuple[float, float, float, float],
):
    """Build a realistic curved multi-segment 3D leaf or pine needle into bmesh with vertex color."""
    fwd = forward.normalized()
    side = fwd.cross(up)
    if side.length < 1e-4:
        side = fwd.cross(Vector((1, 0, 0)))
    side.normalize()
    n_up = side.cross(fwd).normalized()

    if shape == "needle":
        # Crisp tapered pine/cypress needle blade
        pts = [
            center - side * (width * 0.45),
            center + side * (width * 0.45),
            center + fwd * (length * 0.55) + n_up * (length * 0.04) - side * (width * 0.30),
            center + fwd * (length * 0.55) + n_up * (length * 0.04) + side * (width * 0.30),
            center + fwd * length - n_up * (length * 0.06),
        ]
        vs = [bm.verts.new(p) for p in pts]
        faces = [(vs[0], vs[1], vs[3], vs[2]), (vs[2], vs[3], vs[4])]
    elif shape == "lobed":
        # Lobed oak/maple leaf silhouette (petiole + 3-lobed cupped blade)
        w0, w1, w2 = width * 0.24, width * 0.50, width * 0.34
        pts = [
            center,
            center + fwd * (length * 0.25) + n_up * (length * 0.02) - side * w0,
            center + fwd * (length * 0.25) + n_up * (length * 0.02) + side * w0,
            center + fwd * (length * 0.52) + n_up * (length * 0.05) - side * w1,
            center + fwd * (length * 0.52) + n_up * (length * 0.07),
            center + fwd * (length * 0.52) + n_up * (length * 0.05) + side * w1,
            center + fwd * (length * 0.78) + n_up * (length * 0.02) - side * w2,
            center + fwd * (length * 0.78) + n_up * (length * 0.02) + side * w2,
            center + fwd * length - n_up * (length * 0.03),
        ]
        vs = [bm.verts.new(p) for p in pts]
        faces = [
            (vs[0], vs[4], vs[1]),
            (vs[0], vs[2], vs[4]),
            (vs[1], vs[4], vs[3]),
            (vs[4], vs[2], vs[5]),
            (vs[3], vs[4], vs[6]),
            (vs[4], vs[5], vs[7]),
            (vs[6], vs[4], vs[8]),
            (vs[4], vs[7], vs[8]),
        ]
    else:
        # Pointed ovate birch / acacia / shrub leaf
        pts = [
            center,
            center + fwd * (length * 0.36) + n_up * (length * 0.03) - side * (width * 0.46),
            center + fwd * (length * 0.38) + n_up * (length * 0.05),
            center + fwd * (length * 0.36) + n_up * (length * 0.03) + side * (width * 0.46),
            center + fwd * (length * 0.74) + n_up * (length * 0.02) - side * (width * 0.30),
            center + fwd * (length * 0.74) + n_up * (length * 0.02) + side * (width * 0.30),
            center + fwd * length - n_up * (length * 0.04),
        ]
        vs = [bm.verts.new(p) for p in pts]
        faces = [
            (vs[0], vs[2], vs[1]),
            (vs[0], vs[3], vs[2]),
            (vs[1], vs[2], vs[4]),
            (vs[2], vs[3], vs[5]),
            (vs[4], vs[2], vs[6]),
            (vs[2], vs[5], vs[6]),
        ]

    for fverts in faces:
        try:
            f = bm.faces.new(fverts)
            f.smooth = True
            for loop in f.loops:
                loop[col_layer] = rgba_lin
        except ValueError:
            pass


def _add_twig_segment(bm: bmesh.types.BMesh, p0: Vector, p1: Vector, r0: float, r1: float, col_layer, rgba_lin):
    d = p1 - p0
    if d.length < 1e-4:
        return
    z_ax = d.normalized()
    ref = Vector((0, 0, 1)) if abs(z_ax.z) < 0.9 else Vector((1, 0, 0))
    x_ax = ref.cross(z_ax).normalized()
    y_ax = z_ax.cross(x_ax).normalized()
    segs = 5
    ring0 = []
    ring1 = []
    for i in range(segs):
        ang = (i / segs) * math.pi * 2
        off = x_ax * math.cos(ang) + y_ax * math.sin(ang)
        ring0.append(bm.verts.new(p0 + off * r0))
        ring1.append(bm.verts.new(p1 + off * r1))
    for i in range(segs):
        j = (i + 1) % segs
        try:
            f = bm.faces.new((ring0[i], ring0[j], ring1[j], ring1[i]))
            f.smooth = True
            for loop in f.loops:
                loop[col_layer] = rgba_lin
        except ValueError:
            pass


def _build_bough_spray_object(spec: dict, seed: int) -> bpy.types.Object:
    """Create a dense 3D woody branch spray covered in individual 3D leaves or needles."""
    rng = np.random.default_rng(seed)
    bm = bmesh.new()
    col_layer = bm.loops.layers.color.new("Col")

    bark_rgba = _srgb_to_linear(_hex_srgb(spec["bark"]))
    leaf_cols = [_srgb_to_linear(_hex_srgb(hx)) for hx in spec["greens"]]
    shape = spec["shape"]

    # Main central stem + forked sub-twigs centered cleanly inside [-0.42..+0.32] (zero tile-edge clipping)
    stems = [
        (Vector((0.0, -0.43, 0.0)), Vector((0.0, 0.28, 0.02)), 0.018, 0.005),
    ]
    n_twigs = spec.get("twigs", 12)
    for ti in range(n_twigs):
        t = 0.14 + (ti / max(1, n_twigs - 1)) * 0.78
        base = Vector((0.0, -0.43 + t * 0.68, 0.01))
        side_sgn = -1.0 if ti % 2 == 0 else 1.0
        ang = side_sgn * rng.uniform(0.48, 0.96)
        twig_len = rng.uniform(0.18, 0.34) * (1.0 - 0.32 * max(0.0, t - 0.5))
        tip = base + Vector((math.sin(ang) * twig_len, math.cos(ang) * twig_len, rng.uniform(-0.02, 0.04)))
        stems.append((base, tip, 0.011 * (1.0 - 0.35 * t), 0.003))

    for p0, p1, r0, r1 in stems:
        _add_twig_segment(bm, p0, p1, r0, r1, col_layer, bark_rgba)
        n_leaves = spec.get("leaves_per_twig", 18) if p0.x != 0 or r0 < 0.018 else 14
        for li in range(n_leaves):
            u = rng.uniform(0.08, 1.02)
            pos = p0.lerp(p1, min(1.0, u))
            dir_base = (p1 - p0).normalized()
            yaw = rng.uniform(-1.35, 1.35)
            pitch = rng.uniform(-0.28, 0.34)
            rot = Euler((pitch, rng.uniform(-0.25, 0.25), yaw), "XYZ")
            fwd = rot.to_matrix() @ dir_base
            up = Vector((rng.uniform(-0.18, 0.18), rng.uniform(-0.18, 0.18), 1.0)).normalized()
            l_len = spec["leaf_len"] * rng.uniform(0.75, 1.25)
            l_wid = spec["leaf_wid"] * rng.uniform(0.78, 1.22)
            c_idx = int(rng.integers(0, len(leaf_cols)))
            tint = rng.uniform(0.90, 1.18)
            c = leaf_cols[c_idx]
            col = (min(1.0, c[0] * tint), min(1.0, c[1] * tint), min(1.0, c[2] * tint), 1.0)
            _add_leaf_mesh_to_bmesh(bm, pos + Vector((0, 0, rng.uniform(-0.012, 0.020))), fwd, up, l_len, l_wid, shape, col_layer, col)

    mesh = bpy.data.meshes.new(spec["name"])
    bm.to_mesh(mesh)
    bm.free()

    obj = bpy.data.objects.new(spec["name"], mesh)
    mat = bpy.data.materials.new(f"mat_{spec['name']}")
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes["Principled BSDF"]
    bsdf.inputs["Roughness"].default_value = 0.78
    if "Specular IOR Level" in bsdf.inputs:
        bsdf.inputs["Specular IOR Level"].default_value = 0.14
    vcol = nt.nodes.new("ShaderNodeVertexColor")
    vcol.layer_name = "Col"
    nt.links.new(vcol.outputs["Color"], bsdf.inputs["Base Color"])
    obj.data.materials.append(mat)
    return obj


FOLIAGE_TILE_SPECS = {
    "oak": {
        "name": "spray_oak",
        "bark": "#523b2a",
        "greens": ["#326820", "#428229", "#559b34", "#68b03e"],
        "shape": "lobed",
        "twigs": 14,
        "leaves_per_twig": 26,
        "leaf_len": 0.092,
        "leaf_wid": 0.062,
    },
    "maple": {
        "name": "spray_maple",
        "bark": "#5a4230",
        "greens": ["#386e22", "#4b8b2c", "#5ea335", "#72b640"],
        "shape": "lobed",
        "twigs": 14,
        "leaves_per_twig": 26,
        "leaf_len": 0.098,
        "leaf_wid": 0.072,
    },
    "pine": {
        "name": "spray_pine",
        "bark": "#5e3e28",
        "greens": ["#1e4b21", "#2c632b", "#3a7834", "#4a8c3e"],
        "shape": "needle",
        "twigs": 14,
        "leaves_per_twig": 44,
        "leaf_len": 0.115,
        "leaf_wid": 0.018,
    },
    "birch": {
        "name": "spray_birch",
        "bark": "#a6a196",
        "greens": ["#3c7625", "#51952e", "#67ae39", "#7ec446"],
        "shape": "ovate",
        "twigs": 14,
        "leaves_per_twig": 28,
        "leaf_len": 0.078,
        "leaf_wid": 0.052,
    },
    "acacia": {
        "name": "spray_acacia",
        "bark": "#5e4631",
        "greens": ["#346421", "#477c2a", "#5c9433", "#6fa63e"],
        "shape": "ovate",
        "twigs": 15,
        "leaves_per_twig": 32,
        "leaf_len": 0.068,
        "leaf_wid": 0.036,
    },
    "cypress": {
        "name": "spray_cypress",
        "bark": "#4d3728",
        "greens": ["#1a431d", "#265826", "#336c2f", "#417e38"],
        "shape": "needle",
        "twigs": 14,
        "leaves_per_twig": 46,
        "leaf_len": 0.095,
        "leaf_wid": 0.019,
    },
}


def bake_foliage_atlas(out_path: str, tile_px: int = 512, species_list: list[str] | None = None):
    """Bake 3x2 RGBA botanical branch spray atlas (oak,maple,pine / birch,acacia,cypress) with alpha bleeding."""
    out_path = os.path.abspath(out_path)
    order = ["oak", "maple", "pine", "birch", "acacia", "cypress"]
    active = set(species_list or order)
    atlas = np.zeros((tile_px * 2, tile_px * 3, 4), dtype=np.uint8)

    for idx, sp in enumerate(order):
        if sp not in active:
            continue
        spec = FOLIAGE_TILE_SPECS[sp]
        bpy.ops.wm.read_factory_settings(use_empty=True)
        scene = bpy.context.scene
        for eng in ("BLENDER_EEVEE", "BLENDER_EEVEE_NEXT", "CYCLES"):
            try:
                scene.render.engine = eng
                break
            except Exception:
                pass
        scene.render.film_transparent = True
        scene.render.resolution_x = tile_px
        scene.render.resolution_y = tile_px
        scene.view_settings.view_transform = "Standard"

        world = bpy.data.worlds.new("BakeWorld")
        world.use_nodes = True
        bg = world.node_tree.nodes.get("Background")
        if bg:
            bg.inputs[0].default_value = (0.50, 0.62, 0.45, 1.0)
            bg.inputs[1].default_value = 1.12
        scene.world = world

        sun_d = bpy.data.lights.new("Sun", type="SUN")
        sun_d.energy = 2.75
        sun = bpy.data.objects.new("Sun", sun_d)
        sun.rotation_euler = (math.radians(24), math.radians(-18), 0.0)
        scene.collection.objects.link(sun)

        ob = _build_bough_spray_object(spec, seed=1000 + idx * 37)
        scene.collection.objects.link(ob)

        cam_d = bpy.data.cameras.new("Ortho")
        cam_d.type = "ORTHO"
        cam_d.ortho_scale = 1.04
        cam = bpy.data.objects.new("Ortho", cam_d)
        cam.location = (0.0, 0.0, 2.0)
        cam.rotation_euler = (0.0, 0.0, 0.0)
        scene.collection.objects.link(cam)
        scene.camera = cam

        tmp_tile = out_path + f"._{sp}.png"
        scene.render.filepath = tmp_tile
        scene.render.image_settings.file_format = "PNG"
        scene.render.image_settings.color_mode = "RGBA"
        scene.render.image_settings.color_depth = "8"
        bpy.ops.render.render(write_still=True)

        img = bpy.data.images.load(tmp_tile)
        pixels = (np.array(img.pixels[:], dtype=np.float32).reshape(tile_px, tile_px, 4) * 255.0).clip(0, 255).astype(np.uint8)
        # Blender image pixels are bottom-to-top; flip vertically for numpy image coordinates
        pixels = np.flipud(pixels)
        pixels = _bleed_alpha_rgba(pixels, iterations=12)

        row = idx // 3
        col = idx % 3
        y0 = row * tile_px
        x0 = col * tile_px
        atlas[y0 : y0 + tile_px, x0 : x0 + tile_px] = pixels
        bpy.data.images.remove(img)
        os.remove(tmp_tile)

    # Save merged 3x2 atlas via bpy
    bpy.ops.wm.read_factory_settings(use_empty=True)
    h, w, _ = atlas.shape
    out_img = bpy.data.images.new("FoliageAtlas", width=w, height=h, alpha=True)
    out_img.pixels = (np.flipud(atlas).astype(np.float32) / 255.0).ravel()
    out_img.filepath_raw = out_path
    out_img.file_format = "PNG"
    bpy.context.scene.render.image_settings.color_mode = "RGBA"
    bpy.context.scene.render.image_settings.color_depth = "8"
    bpy.context.scene.render.image_settings.compression = 95
    out_img.save_render(out_path) if False else out_img.save()
    return out_path


def bake_bark_atlas(diff_path: str, norm_path: str, tile_px: int = 256):
    """Generate 2x2 seamless domain-warped organic bark diffuse + tangent normal atlas using Sand3D noise."""
    import sand3d as s3d

    diff_path = os.path.abspath(diff_path)
    norm_path = os.path.abspath(norm_path)
    w, h = tile_px * 2, tile_px * 2
    diff = np.zeros((h, w, 3), dtype=np.float32)
    hbuf = np.zeros((h, w), dtype=np.float32)

    yy, xx = np.mgrid[0:tile_px, 0:tile_px]
    u = xx / float(tile_px)
    v = yy / float(tile_px)
    # Periodic coordinates on cylinder + torus wrap so tiles tile seamlessly around U and V
    cx = np.cos(u * math.pi * 2.0).ravel()
    sx = np.sin(u * math.pi * 2.0).ravel()
    cy = np.cos(v * math.pi * 2.0).ravel()
    sy = np.sin(v * math.pi * 2.0).ravel()

    n_coarse = s3d.noise(cx * 3.2, sx * 3.2, sy * 0.9 + cy * 0.9, seed=11).reshape(tile_px, tile_px)
    n_fine = s3d.noise(cx * 9.5 + 4.1, sx * 9.5, sy * 2.4 - cy * 2.4, seed=23).reshape(tile_px, tile_px)
    n_micro = s3d.noise(cx * 21.0, sx * 21.0 + 7.2, sy * 7.5 + cy * 7.5, seed=37).reshape(tile_px, tile_px)
    rng = np.random.default_rng(77)
    grain = rng.normal(0.0, 0.04, (tile_px, tile_px)).astype(np.float32)

    # Tile (0,0): Deep organic fissured Oak / Maple bark
    fur_oak = np.clip(0.54 + n_coarse * 0.28 + n_fine * 0.16 + n_micro * 0.08 + grain, 0.06, 0.96)
    hbuf[0:tile_px, 0:tile_px] = fur_oak
    diff[0:tile_px, 0:tile_px, 0] = 0.17 + fur_oak * 0.26
    diff[0:tile_px, 0:tile_px, 1] = 0.12 + fur_oak * 0.19
    diff[0:tile_px, 0:tile_px, 2] = 0.08 + fur_oak * 0.13

    # Tile (0,1): Plated scaly reddish-brown Pine bark
    plate = s3d.noise(cx * 2.8, sx * 2.8, sy * 3.6 + cy * 3.6, seed=41).reshape(tile_px, tile_px)
    fur_pine = np.clip(0.55 + np.abs(plate) * -0.42 + 0.22 + n_fine * 0.15 + grain, 0.08, 0.96)
    hbuf[0:tile_px, tile_px:w] = fur_pine
    diff[0:tile_px, tile_px:w, 0] = 0.22 + fur_pine * 0.34
    diff[0:tile_px, tile_px:w, 1] = 0.13 + fur_pine * 0.20
    diff[0:tile_px, tile_px:w, 2] = 0.08 + fur_pine * 0.13

    # Tile (1,0): Papery white Silver Birch with irregular horizontal lenticel crevices
    horiz = s3d.noise(cx * 1.4, sx * 1.4, sy * 11.0 + cy * 11.0, seed=53).reshape(tile_px, tile_px)
    dark_eye = np.clip((horiz - 0.30) * 3.6, 0.0, 1.0) * np.clip(0.6 + n_fine * 0.8, 0.0, 1.0)
    birch_h = np.clip(0.76 + n_coarse * 0.08 - dark_eye * 0.42 + grain * 0.5, 0.1, 0.98)
    hbuf[tile_px:h, 0:tile_px] = birch_h
    diff[tile_px:h, 0:tile_px, 0] = (0.78 + n_fine * 0.06 + grain * 0.3) * (1 - dark_eye * 0.82) + 0.12 * dark_eye
    diff[tile_px:h, 0:tile_px, 1] = (0.76 + n_fine * 0.06 + grain * 0.3) * (1 - dark_eye * 0.82) + 0.11 * dark_eye
    diff[tile_px:h, 0:tile_px, 2] = (0.71 + n_fine * 0.05 + grain * 0.3) * (1 - dark_eye * 0.82) + 0.10 * dark_eye

    # Tile (1,1): Stringy fibrous Acacia / Cypress bark
    fib = s3d.noise(cx * 6.5, sx * 6.5, sy * 1.5 + cy * 1.5, seed=67).reshape(tile_px, tile_px)
    fur_fib = np.clip(0.54 + fib * 0.28 + n_micro * 0.14 + grain, 0.08, 0.96)
    hbuf[tile_px:h, tile_px:w] = fur_fib
    diff[tile_px:h, tile_px:w, 0] = 0.20 + fur_fib * 0.25
    diff[tile_px:h, tile_px:w, 1] = 0.15 + fur_fib * 0.19
    diff[tile_px:h, tile_px:w, 2] = 0.10 + fur_fib * 0.13

    # Compute tangent normal map from height buffer
    dx = (np.roll(hbuf, 1, axis=1) - np.roll(hbuf, -1, axis=1)) * 2.4
    dy = (np.roll(hbuf, 1, axis=0) - np.roll(hbuf, -1, axis=0)) * 2.4
    nz = np.ones_like(dx)
    nlen = np.sqrt(dx * dx + dy * dy + nz * nz)
    norm_rgb = np.stack(((dx / nlen) * 0.5 + 0.5, (dy / nlen) * 0.5 + 0.5, (nz / nlen) * 0.5 + 0.5), axis=-1)

    bpy.ops.wm.read_factory_settings(use_empty=True)
    for arr, path in ((diff, diff_path), (norm_rgb, norm_path)):
        rgba = np.ones((h, w, 4), dtype=np.float32)
        rgba[:, :, :3] = np.clip(arr, 0.0, 1.0)
        img = bpy.data.images.new(os.path.basename(path), width=w, height=h, alpha=False)
        img.pixels = np.flipud(rgba).ravel()
        img.filepath_raw = path
        img.file_format = "PNG"
        img.save()


def _build_fern_or_grass_object(kind: str, seed: int) -> bpy.types.Object:
    """Build detailed 3D fern frond rosette or wild fescue grass clump for baking."""
    rng = np.random.default_rng(seed)
    bm = bmesh.new()
    col_layer = bm.loops.layers.color.new("Col")

    if kind == "fern_02":
        # Central rachis stem + 18 pairs of alternating pinnate leaflets
        _add_twig_segment(bm, Vector((0, -0.44, 0)), Vector((0, 0.42, 0)), 0.010, 0.002, col_layer, _srgb_to_linear(_hex_srgb("#2b5619")))
        fcols = [_srgb_to_linear(_hex_srgb(hx)) for hx in ("#2b641c", "#3e8325", "#549e32", "#67b23c")]
        for k in range(18):
            t = 0.08 + (k / 17.0) * 0.88
            y = -0.40 + t * 0.80
            pinna_len = (0.34 * math.sin(math.pow(t, 0.72) * math.pi)) + 0.04
            for sgn in (-1.0, 1.0):
                fwd = Vector((sgn * 0.90, 0.42, 0.04)).normalized()
                up = Vector((0, 0, 1))
                c = fcols[k % len(fcols)]
                _add_leaf_mesh_to_bmesh(bm, Vector((0, y, 0.01)), fwd, up, pinna_len, 0.048 * (1.0 - 0.45 * t), "ovate", col_layer, c)
    elif kind == "grass_medium_01":
        # Fan of 28 slender arching wild grass blades with richer olive-emerald base & warm sunlit tips
        base_col = _srgb_to_linear(_hex_srgb("#245215"))
        mid_col = _srgb_to_linear(_hex_srgb("#468222"))
        tip_col = _srgb_to_linear(_hex_srgb("#809e36"))
        for i in range(28):
            ang = rng.uniform(-0.85, 0.85)
            bx = rng.uniform(-0.18, 0.18)
            h_blade = rng.uniform(0.55, 0.88)
            bend = ang * 0.45 + rng.uniform(-0.15, 0.15)
            w0 = rng.uniform(0.018, 0.032)
            p0 = Vector((bx, -0.44, 0.0))
            p1 = Vector((bx + math.sin(ang) * h_blade * 0.55, -0.44 + h_blade * 0.54, 0.02))
            p2 = Vector((bx + math.sin(ang + bend) * h_blade * 0.95, -0.44 + h_blade, 0.0))
            vs = [
                bm.verts.new(p0 - Vector((w0, 0, 0))),
                bm.verts.new(p0 + Vector((w0, 0, 0))),
                bm.verts.new(p1 - Vector((w0 * 0.65, 0, 0))),
                bm.verts.new(p1 + Vector((w0 * 0.65, 0, 0))),
                bm.verts.new(p2),
            ]
            for fverts, fcols in [
                ((vs[0], vs[1], vs[3], vs[2]), (base_col, base_col, mid_col, mid_col)),
                ((vs[2], vs[3], vs[4]), (mid_col, mid_col, tip_col)),
            ]:
                try:
                    f = bm.faces.new(fverts)
                    f.smooth = True
                    for lp, c in zip(f.loops, fcols):
                        lp[col_layer] = c
                except ValueError:
                    pass
    else:
        return _build_bough_spray_object(
            {
                "name": kind,
                "bark": "#4a3624",
                "greens": ["#2a5d1b", "#3e7d25", "#52962e", "#69ac3a"] if kind == "shrub_01" else ["#31621d", "#488128", "#619b34", "#7aad42"],
                "shape": "ovate",
                "twigs": 13,
                "leaves_per_twig": 26,
                "leaf_len": 0.088,
                "leaf_wid": 0.058,
            },
            seed,
        )

    mesh = bpy.data.meshes.new(kind)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(kind, mesh)
    mat = bpy.data.materials.new(f"mat_{kind}")
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes["Principled BSDF"]
    bsdf.inputs["Roughness"].default_value = 0.82
    vcol = nt.nodes.new("ShaderNodeVertexColor")
    vcol.layer_name = "Col"
    nt.links.new(vcol.outputs["Color"], bsdf.inputs["Base Color"])
    obj.data.materials.append(mat)
    return obj


def bake_plants_atlas(out_path: str, tile_px: int = 256):
    """Bake 2x2 RGBA botanical understory plants atlas (shrub_01, shrub_02 / fern_02, grass_medium_01)."""
    out_path = os.path.abspath(out_path)
    order = ["shrub_01", "shrub_02", "fern_02", "grass_medium_01"]
    atlas = np.zeros((tile_px * 2, tile_px * 2, 4), dtype=np.uint8)

    for idx, kind in enumerate(order):
        bpy.ops.wm.read_factory_settings(use_empty=True)
        scene = bpy.context.scene
        for eng in ("BLENDER_EEVEE", "BLENDER_EEVEE_NEXT", "CYCLES"):
            try:
                scene.render.engine = eng
                break
            except Exception:
                pass
        scene.render.film_transparent = True
        scene.render.resolution_x = tile_px
        scene.render.resolution_y = tile_px
        scene.view_settings.view_transform = "Standard"

        world = bpy.data.worlds.new("BakeWorldP")
        world.use_nodes = True
        bg = world.node_tree.nodes.get("Background")
        if bg:
            bg.inputs[0].default_value = (0.48, 0.62, 0.42, 1.0)
            bg.inputs[1].default_value = 1.05
        scene.world = world

        sun_d = bpy.data.lights.new("SunP", type="SUN")
        sun_d.energy = 2.6
        sun = bpy.data.objects.new("SunP", sun_d)
        sun.rotation_euler = (math.radians(24), math.radians(-18), 0.0)
        scene.collection.objects.link(sun)

        ob = _build_fern_or_grass_object(kind, seed=1400 + idx * 41)
        scene.collection.objects.link(ob)

        cam_d = bpy.data.cameras.new("OrthoP")
        cam_d.type = "ORTHO"
        cam_d.ortho_scale = 0.96
        cam = bpy.data.objects.new("OrthoP", cam_d)
        cam.location = (0.0, 0.0, 2.0)
        scene.collection.objects.link(cam)
        scene.camera = cam

        tmp_tile = out_path + f"._{kind}.png"
        scene.render.filepath = tmp_tile
        scene.render.image_settings.file_format = "PNG"
        scene.render.image_settings.color_mode = "RGBA"
        scene.render.image_settings.color_depth = "8"
        bpy.ops.render.render(write_still=True)

        img = bpy.data.images.load(tmp_tile)
        pixels = (np.array(img.pixels[:], dtype=np.float32).reshape(tile_px, tile_px, 4) * 255.0).clip(0, 255).astype(np.uint8)
        pixels = _bleed_alpha_rgba(np.flipud(pixels), iterations=10)
        row, col = idx // 2, idx % 2
        atlas[row * tile_px : (row + 1) * tile_px, col * tile_px : (col + 1) * tile_px] = pixels
        bpy.data.images.remove(img)
        os.remove(tmp_tile)

    bpy.ops.wm.read_factory_settings(use_empty=True)
    h, w, _ = atlas.shape
    out_img = bpy.data.images.new("PlantsAtlas", width=w, height=h, alpha=True)
    out_img.pixels = (np.flipud(atlas).astype(np.float32) / 255.0).ravel()
    out_img.filepath_raw = out_path
    out_img.file_format = "PNG"
    out_img.save()
    return out_path
