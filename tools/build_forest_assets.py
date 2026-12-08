"""
Builds game-ready, Draco-compressed multi-LOD CC0 botanical tree & plant GLB assets
for Apex Racing 3D from verified Poly Haven photogrammetry sources (`tools/polyhaven_cache/`).

Exports into `frontend/public/models/trees/`:
- oak.glb, maple.glb, pine.glb, birch.glb, acacia.glb, cypress.glb
  (each containing LOD0, LOD1, LOD2 meshes sharing 1 Bark + 1 Foliage PBR material)
- shrub_01.glb, shrub_02.glb, fern_02.glb, grass_medium_01.glb
- tree_impostor_atlas.png (1536x1024 3x2 studio render atlas of all 6 final LOD0 trees)
- manifest.json (verified triangle counts, bounds, and LOD3 impostor sizes)

Usage (via Blender 4.2+):
  python tools/build_forest_assets.py   # orchestrates preprocessing + Blender headless build
"""

import json
import math
import os
import random
import shutil
import struct
import subprocess
import sys

ROOT_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
CACHE_DIR = os.path.join(ROOT_DIR, 'tools', 'polyhaven_cache')
WORK_DIR = os.path.join(ROOT_DIR, 'tools', 'forest_build_tmp')
OUT_DIR = os.path.join(ROOT_DIR, 'frontend', 'public', 'models', 'trees')
BLENDER_EXE = os.path.join(ROOT_DIR, '..', 'tools', 'blender-4.2.9-windows-x64', 'blender.exe')


def read_accessor(g, bin_data, acc_idx):
    acc = g['accessors'][acc_idx]
    bv = g['bufferViews'][acc['bufferView']]
    offset = bv.get('byteOffset', 0) + acc.get('byteOffset', 0)
    stride = bv.get('byteStride', 0)
    comp = {5126: ('f', 4), 5123: ('H', 2), 5125: ('I', 4), 5121: ('B', 1)}[acc['componentType']]
    n_comp = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}[acc['type']]
    item_bytes = comp[1] * n_comp
    cnt = acc['count']
    if stride == 0 or stride == item_bytes:
        vals = struct.unpack_from('<' + comp[0] * (cnt * n_comp), bin_data, offset)
        return list(vals) if n_comp == 1 else [vals[i:i + n_comp] for i in range(0, len(vals), n_comp)]
    return [struct.unpack_from('<' + comp[0] * n_comp, bin_data, offset + i * stride) for i in range(cnt)]


def write_sub_gltf(out_dir, out_name, g, bin_data, prim_refs, crop_box=None, max_tris=None):
    new_bin = bytearray()
    bvs = []
    accs = []
    nodes = []
    meshes = []

    def add_buf(raw, target, acc_meta):
        while len(new_bin) % 4 != 0:
            new_bin.append(0)
        off = len(new_bin)
        new_bin.extend(raw)
        bv_idx = len(bvs)
        bvs.append({'buffer': 0, 'byteOffset': off, 'byteLength': len(raw), 'target': target})
        acc_idx = len(accs)
        accs.append({**acc_meta, 'bufferView': bv_idx})
        return acc_idx

    for m_idx, p_indices in prim_refs:
        m = g['meshes'][m_idx]
        new_prims = []
        for pi in p_indices:
            p = m['primitives'][pi]
            pos = read_accessor(g, bin_data, p['attributes']['POSITION'])
            norm = read_accessor(g, bin_data, p['attributes']['NORMAL']) if 'NORMAL' in p['attributes'] else [(0, 1, 0)] * len(pos)
            uv = read_accessor(g, bin_data, p['attributes']['TEXCOORD_0']) if 'TEXCOORD_0' in p['attributes'] else [(0, 0)] * len(pos)
            idxs = read_accessor(g, bin_data, p['indices'])

            if crop_box is not None:
                kept_tris = []
                xmin, xmax, ymin, ymax, zmin, zmax = crop_box
                cx_b, cy_b, cz_b = (xmin + xmax) * 0.5, (ymin + ymax) * 0.5, (zmin + zmax) * 0.5
                for ti in range(0, len(idxs), 3):
                    i0, i1, i2 = idxs[ti], idxs[ti + 1], idxs[ti + 2]
                    x0, y0, z0 = pos[i0]
                    if xmin <= x0 <= xmax and ymin <= y0 <= ymax and zmin <= z0 <= zmax:
                        d2 = (x0 - cx_b) ** 2 + (y0 - cy_b) ** 2 + (z0 - cz_b) ** 2
                        kept_tris.append((d2, i0, i1, i2))
                if not kept_tris:
                    continue
                if max_tris and len(kept_tris) > max_tris:
                    kept_tris.sort(key=lambda t: t[0])
                    kept_tris = kept_tris[:max_tris]
                kept_tris = [(a, b, c) for _, a, b, c in kept_tris]
                remap = {}
                npos, nnorm, nuv, nidx = [], [], [], []
                for tri in kept_tris:
                    for old_v in tri:
                        nv = remap.get(old_v)
                        if nv is None:
                            nv = len(npos)
                            remap[old_v] = nv
                            npos.append(pos[old_v])
                            nnorm.append(norm[old_v])
                            nuv.append(uv[old_v])
                        nidx.append(nv)
                pos, norm, uv, idxs = npos, nnorm, nuv, nidx

            xs = [v[0] for v in pos]
            ys = [v[1] for v in pos]
            zs = [v[2] for v in pos]
            pos_raw = struct.pack('<' + 'f' * (len(pos) * 3), *[c for v in pos for c in v])
            norm_raw = struct.pack('<' + 'f' * (len(norm) * 3), *[c for v in norm for c in v])
            uv_raw = struct.pack('<' + 'f' * (len(uv) * 2), *[c for v in uv for c in v])
            idx_raw = struct.pack('<' + 'I' * len(idxs), *idxs)

            a_pos = add_buf(pos_raw, 34962, {'componentType': 5126, 'count': len(pos), 'type': 'VEC3', 'min': [min(xs), min(ys), min(zs)], 'max': [max(xs), max(ys), max(zs)]})
            a_nrm = add_buf(norm_raw, 34962, {'componentType': 5126, 'count': len(norm), 'type': 'VEC3'})
            a_uv = add_buf(uv_raw, 34962, {'componentType': 5126, 'count': len(uv), 'type': 'VEC2'})
            a_idx = add_buf(idx_raw, 34963, {'componentType': 5125, 'count': len(idxs), 'type': 'SCALAR'})
            new_prims.append({'attributes': {'POSITION': a_pos, 'NORMAL': a_nrm, 'TEXCOORD_0': a_uv}, 'indices': a_idx, 'material': p.get('material', 0)})
        if new_prims:
            mi = len(meshes)
            meshes.append({'name': f"{out_name}_{mi}", 'primitives': new_prims})
            nodes.append({'name': f"{out_name}_n{mi}", 'mesh': mi})

    os.makedirs(out_dir, exist_ok=True)
    with open(os.path.join(out_dir, f"{out_name}.bin"), 'wb') as f:
        f.write(new_bin)
    out_g = {
        'asset': {'version': '2.0'},
        'scene': 0,
        'scenes': [{'nodes': list(range(len(nodes)))}],
        'nodes': nodes,
        'meshes': meshes,
        'materials': list(g.get('materials', [])),
        'images': list(g.get('images', [])),
        'textures': list(g.get('textures', [])),
        'samplers': list(g.get('samplers', [])),
        'bufferViews': bvs,
        'accessors': accs,
        'buffers': [{'uri': f"{out_name}.bin", 'byteLength': len(new_bin)}],
    }
    with open(os.path.join(out_dir, f"{out_name}.gltf"), 'w', encoding='utf-8') as f:
        json.dump(out_g, f)


def sample_canopy_voxels(g, bin_data, mesh_idx, prim_indices, cell_size=0.65, max_clusters=80):
    voxels = {}
    for pi in prim_indices:
        p = g['meshes'][mesh_idx]['primitives'][pi]
        pos = read_accessor(g, bin_data, p['attributes']['POSITION'])
        for idx in range(0, len(pos), 6):
            x, y, z = pos[idx]
            key = (round(x / cell_size), round(y / cell_size), round(z / cell_size))
            if key not in voxels:
                voxels[key] = [0.0, 0.0, 0.0, 0]
            v = voxels[key]
            v[0] += x
            v[1] += y
            v[2] += z
            v[3] += 1
    items = sorted(voxels.values(), key=lambda c: -c[3])
    return [[c[0] / c[3], c[1] / c[3], c[2] / c[3], c[3]] for c in items[:max_clusters]]


def prepare_subsets():
    os.makedirs(WORK_DIR, exist_ok=True)
    specs = [
        # (source_asset, trunk_refs, leaf_refs, crop_box, voxel_size, max_voxels)
        # Leaf_refs put LEAVES prim first (plus fine twigs) so sprig bakes capture dense botanical leaves cleanly
        ('island_tree_01', [(0, [0])], [(0, [1])],    (0.15, 0.95, 2.35, 3.15, -0.65, 0.35), 0.56, 86),
        ('tree_small_02',  [(0, [2])], [(0, [1])],    (-0.20, 0.70, 3.05, 3.95, -0.15, 0.95), 0.44, 88),
        ('pine_tree_01',   [(1, [1])], [(1, [2])],    (0.15, 1.55, 7.60, 9.40, -0.55, 0.85), 0.92, 82),
        ('island_tree_03', [(0, [0])], [(0, [1])],    (0.38, 1.04, 1.02, 1.46, -0.25, 0.55), 0.34, 68),
        ('island_tree_02', [(0, [0])], [(0, [1])],    (-0.55, 0.65, 1.95, 2.55, 0.65, 1.75), 0.48, 84),
        ('jacaranda_tree', [(0, [1])], [(0, [2])],    (-1.5, 3.5, 10.5, 13.8, -2.5, 1.5),  1.40, 40),
        ('fir_tree_01',    [(1, [1])], [(1, [2])],    (-0.15, 1.05, 8.60, 10.30, -0.75, 0.45), 0.85, 86),
    ]
    for aid, trunk_refs, leaf_refs, crop_box, vox_sz, max_vox in specs:
        adir = os.path.join(CACHE_DIR, aid)
        with open(os.path.join(adir, f"{aid}.gltf"), 'r', encoding='utf-8') as f:
            g = json.load(f)
        with open(os.path.join(adir, g['buffers'][0]['uri']), 'rb') as f:
            b = f.read()
        write_sub_gltf(adir, "_build_trunk", g, b, trunk_refs, crop_box=None)
        write_sub_gltf(adir, "_build_sprig", g, b, leaf_refs, crop_box=crop_box, max_tris=52000)
        clusters = sample_canopy_voxels(g, b, leaf_refs[0][0], leaf_refs[0][1], cell_size=vox_sz, max_clusters=max_vox)
        with open(os.path.join(WORK_DIR, f"{aid}_clusters.json"), 'w', encoding='utf-8') as f:
            json.dump(clusters, f)
        print(f"Prepared {aid}: trunk + sprig + {len(clusters)} canopy clusters")


# ---------------------------------------------------------------------------
# Blender stage (invoked automatically when running inside Blender Python)
# ---------------------------------------------------------------------------
def run_blender_build():
    import bpy
    import bmesh
    import mathutils
    import numpy as np

    os.makedirs(OUT_DIR, exist_ok=True)
    barks_dir = os.path.join(CACHE_DIR, 'barks')

    def create_white_birch_bark_png(out_png):
        # Synthesizes crisp papery white Silver Birch bark with horizontal charcoal lenticel markings
        size = 512
        img = bpy.data.images.new("_birch_bark", width=size, height=size, alpha=False)
        arr = np.ones((size, size, 4), dtype=np.float32)
        rng = np.random.default_rng(19)
        y_grid, x_grid = np.mgrid[0:size, 0:size]
        paper = 0.84 + 0.06 * np.sin(y_grid * 0.14 + np.sin(x_grid * 0.04) * 1.5)
        grain = (rng.random((size, size)) - 0.5) * 0.08
        tone = np.clip(paper + grain, 0.72, 0.94)
        arr[:, :, 0] = tone + 0.02
        arr[:, :, 1] = tone + 0.01
        arr[:, :, 2] = tone - 0.02
        # Horizontal dark lenticel bands & diamond knots
        for _ in range(95):
            yy = int(rng.integers(6, size - 6))
            xx = int(rng.integers(0, size))
            lw = int(rng.integers(14, 58))
            lh = int(rng.integers(2, 6))
            for dy in range(-lh, lh + 1):
                py = (yy + dy) % size
                falloff = 1.0 - abs(dy) / (lh + 1)
                for dx in range(-lw, lw + 1):
                    px = (xx + dx) % size
                    xw = 1.0 - abs(dx) / (lw + 1)
                    mask = min(1.0, falloff * xw * 1.45)
                    dark = 0.14 + rng.random() * 0.10
                    arr[py, px, :3] = arr[py, px, :3] * (1.0 - mask) + dark * mask
        img.pixels = arr.ravel().tolist()
        img.filepath_raw = out_png
        img.file_format = 'JPEG'
        img.save()
        bpy.data.images.remove(img)

    def bleed_rgba_png(png_path, out_path, resize_to=None, circular_fade=False):
        img = bpy.data.images.load(png_path)
        if resize_to and (img.size[0] != resize_to or img.size[1] != resize_to):
            img.scale(resize_to, resize_to)
        w, h = img.size
        px = np.array(img.pixels[:], dtype=np.float32).reshape((h, w, 4))
        alpha = px[:, :, 3]
        solid = alpha > 0.14
        for _ in range(8):
            cur = px.copy()
            for dy, dx in [(-1, 0), (1, 0), (0, -1), (0, 1)]:
                shifted_a = np.roll(np.roll(solid, dy, axis=0), dx, axis=1)
                shifted_rgb = np.roll(np.roll(cur[:, :, :3], dy, axis=0), dx, axis=1)
                fill_mask = (~solid) & shifted_a
                px[fill_mask, :3] = shifted_rgb[fill_mask]
                solid = solid | fill_mask
        # Rich deep natural woodland color grading + crisp lacy alpha boundaries
        px[:, :, 3] = np.where(alpha > 0.10, np.clip(alpha * 1.22, 0.0, 1.0), 0.0)
        yy, xx = np.mgrid[0:h, 0:w]
        if circular_fade:
            # Smooth radial circle fade inside outer margin so sprig quads never show square straight corners
            dist_edge = np.hypot(xx / w - 0.5, yy / h - 0.5) * 2.0
            edge_mask = np.clip((0.92 - dist_edge) / 0.16, 0.0, 1.0)
        else:
            dist_edge = np.maximum(np.abs(xx / w - 0.5), np.abs(yy / h - 0.5)) * 2.0
            edge_mask = np.clip((0.98 - dist_edge) / 0.03, 0.0, 1.0)
        px[:, :, 3] *= edge_mask
        img.pixels = px.ravel().tolist()
        img.filepath_raw = out_path
        img.file_format = 'PNG'
        img.save()
        bpy.data.images.remove(img)

    def render_dense_sprig_card(source_id, out_png, hue_tint=(1.0, 1.0, 1.0), extra_rot_copies=None, ortho_scale_mul=1.16):
        bpy.ops.wm.read_factory_settings(use_empty=True)
        bpy.ops.import_scene.gltf(filepath=os.path.join(CACHE_DIR, source_id, "_build_sprig.gltf"))
        objs = [o for o in bpy.data.objects if o.type == 'MESH']
        if not objs:
            return
        bpy.context.view_layer.update()
        xs, ys, zs = [], [], []
        for o in objs:
            for c in o.bound_box:
                wc = o.matrix_world @ mathutils.Vector(c)
                xs.append(wc.x); ys.append(wc.y); zs.append(wc.z)
        cx, cy, cz = (min(xs) + max(xs)) * 0.5, (min(ys) + max(ys)) * 0.5, (min(zs) + max(zs)) * 0.5
        dx, dy, dz = max(xs) - min(xs), max(ys) - min(ys), max(zs) - min(zs)
        span = max(0.65, max(dx, dz) * 1.12)

        # Center cleanly at origin; overlay rotated copies for lush realistic botanical fullness without clipping borders
        bpy.ops.object.select_all(action='DESELECT')
        for o in objs:
            o.location = (o.location.x - cx, o.location.y - cy, o.location.z - cz)
            o.select_set(True)
        bpy.context.view_layer.objects.active = objs[0]
        bpy.ops.object.transform_apply(location=True, rotation=False, scale=False)
        cx, cy, cz = 0.0, 0.0, 0.0
        copies = extra_rot_copies if extra_rot_copies is not None else [(2.15, 0.18, 0.04, -0.04)]
        for ang_z, ang_x, sh_x_mul, sh_z_mul in copies:
            for o in objs:
                d = o.copy()
                d.data = o.data.copy()
                d.location = (o.location.x + span * sh_x_mul, o.location.y, o.location.z + span * sh_z_mul)
                d.rotation_euler = (o.rotation_euler.x + ang_x, o.rotation_euler.y, o.rotation_euler.z + ang_z)
                bpy.context.collection.objects.link(d)

        if hue_tint != (1.0, 1.0, 1.0):
            for m in bpy.data.materials:
                if not m.use_nodes:
                    continue
                bsdf = m.node_tree.nodes.get("Principled BSDF")
                if bsdf and bsdf.inputs["Base Color"].is_linked:
                    src = bsdf.inputs["Base Color"].links[0].from_socket
                    mix = m.node_tree.nodes.new("ShaderNodeMix")
                    mix.data_type = 'RGBA'
                    mix.blend_type = 'MULTIPLY'
                    mix.inputs["Factor"].default_value = 1.0
                    mix.inputs["B"].default_value = (hue_tint[0], hue_tint[1], hue_tint[2], 1.0)
                    m.node_tree.links.new(src, mix.inputs["A"])
                    m.node_tree.links.new(mix.outputs["Result"], bsdf.inputs["Base Color"])

        scene = bpy.context.scene
        scene.render.engine = 'BLENDER_EEVEE_NEXT'
        scene.render.resolution_x = 512
        scene.render.resolution_y = 512
        scene.render.film_transparent = True
        scene.render.image_settings.file_format = 'PNG'
        scene.render.image_settings.color_mode = 'RGBA'

        world = bpy.data.worlds.new("W")
        scene.world = world
        world.use_nodes = True
        bg = world.node_tree.nodes.get("Background")
        bg.inputs[0].default_value = (0.34, 0.44, 0.32, 1.0)
        bg.inputs[1].default_value = 0.62

        sun = bpy.data.lights.new("S", type='SUN')
        sun.energy = 2.1
        so = bpy.data.objects.new("S", sun)
        so.rotation_euler = (0.55, 0.25, 0.6)
        scene.collection.objects.link(so)

        cam_d = bpy.data.cameras.new("C")
        cam_d.type = 'ORTHO'
        cam_d.ortho_scale = span * ortho_scale_mul
        cam = bpy.data.objects.new("C", cam_d)
        cam.location = (cx, cy - span * 2.5, cz + span * 0.28)
        cam.rotation_euler = (mathutils.Vector((cx, cy, cz)) - cam.location).to_track_quat('-Z', 'Y').to_euler()
        scene.collection.objects.link(cam)
        scene.camera = cam
        raw_png = out_png.replace('.png', '_raw.png')
        scene.render.filepath = raw_png
        bpy.ops.render.render(write_still=True)
        bleed_rgba_png(raw_png, out_png, 512, circular_fade=True)
        if os.path.exists(raw_png):
            os.remove(raw_png)

    def prepare_512_jpg(src_path, out_name):
        if not src_path or not os.path.exists(src_path):
            return None
        cached = os.path.join(WORK_DIR, out_name)
        if not os.path.exists(cached):
            img = bpy.data.images.load(src_path)
            if max(img.size) > 512:
                img.scale(512, 512)
            img.filepath_raw = cached
            img.file_format = 'JPEG'
            img.save()
            bpy.data.images.remove(img)
        return cached

    def make_bark_material(name, bark_id=None, override_diff=None, override_nor=None):
        mat = bpy.data.materials.new(name)
        mat.use_nodes = True
        nt = mat.node_tree
        bsdf = nt.nodes.get("Principled BSDF")
        bsdf.inputs["Roughness"].default_value = 0.88

        raw_diff = override_diff or os.path.join(barks_dir, bark_id, f"{bark_id}_Diffuse.jpg")
        raw_nor = override_nor or os.path.join(barks_dir, bark_id, f"{bark_id}_nor_gl.jpg")
        diff_path = prepare_512_jpg(raw_diff, f"bark_{bark_id or name}_diff.jpg")
        nor_path = prepare_512_jpg(raw_nor, f"bark_{bark_id or name}_nor.jpg")

        if diff_path:
            t_diff = nt.nodes.new("ShaderNodeTexImage")
            t_diff.image = bpy.data.images.load(diff_path)
            nt.links.new(t_diff.outputs["Color"], bsdf.inputs["Base Color"])
        if nor_path:
            n_img = bpy.data.images.load(nor_path)
            n_img.colorspace_settings.name = 'Non-Color'
            t_nor = nt.nodes.new("ShaderNodeTexImage")
            t_nor.image = n_img
            nm = nt.nodes.new("ShaderNodeNormalMap")
            nm.inputs["Strength"].default_value = 1.0
            nt.links.new(t_nor.outputs["Color"], nm.inputs["Color"])
            nt.links.new(nm.outputs["Normal"], bsdf.inputs["Normal"])
        return mat

    def create_canopy_cluster_mesh(name, clusters, cluster_w, cards_per_cluster, mat, crown_center_z, crown_rad, squeeze_xz=1.0, flatten_y=1.0, y_shift=0.0, pitch_bias=0.82, pitch_spread=0.68, seed=1):
        bm = bmesh.new()
        uv_layer = bm.loops.layers.uv.new("UVMap")
        col_layer = bm.loops.layers.color.new("Col")
        rng = random.Random(seed)

        for idx, (gx, gy, gz, cnt) in enumerate(clusters):
            center = mathutils.Vector((gx * squeeze_xz, -gz * squeeze_xz, gy * flatten_y + y_shift))
            rad = cluster_w * (0.84 + 0.34 * min(1.0, cnt / 450.0))
            n_cards = cards_per_cluster if idx < int(len(clusters) * 0.72) else max(1, cards_per_cluster - 1)
            for ci in range(n_cards):
                eul = mathutils.Euler((
                    pitch_bias + (rng.random() - 0.5) * pitch_spread,
                    (rng.random() - 0.5) * (0.52 if abs(pitch_bias) < 0.35 else 0.92),
                    ci * (math.pi * 2 / max(2, n_cards)) + rng.random() * 0.85,
                ))
                rot = eul.to_matrix()
                hw = rad * 0.5
                pts = [(-hw, -hw, -0.14 * rad), (hw, -hw, -0.14 * rad), (hw, hw, -0.14 * rad), (-hw, hw, -0.14 * rad), (0, 0, 0.14 * rad)]
                uvs = [(0, 0), (1, 0), (1, 1), (0, 1), (0.5, 0.5)]
                vs = []
                vcols = []
                for p_loc in pts:
                    wp = center + (rot @ mathutils.Vector(p_loc))
                    vs.append(bm.verts.new(wp))
                    rel = mathutils.Vector((wp.x, wp.y, wp.z - crown_center_z))
                    radial = min(1.0, rel.length / max(0.5, crown_rad))
                    sky = max(0.0, min(1.0, (rel.z / max(0.5, crown_rad)) * 0.45 + 0.58))
                    ao = 0.58 + 0.46 * (0.54 * radial + 0.46 * sky)
                    vcols.append((ao, ao, ao, 1.0))

                for tri in [(0, 1, 4), (1, 2, 4), (2, 3, 4), (3, 0, 4)]:
                    f = bm.faces.new((vs[tri[0]], vs[tri[1]], vs[tri[2]]))
                    for loop in f.loops:
                        vi = vs.index(loop.vert)
                        loop[uv_layer].uv = uvs[vi]
                        loop[col_layer] = vcols[vi]

        mesh = bpy.data.meshes.new(name)
        bm.to_mesh(mesh)
        bm.free()
        mesh.materials.append(mat)
        c_vec = mathutils.Vector((0.0, 0.0, crown_center_z))
        mesh.normals_split_custom_set_from_vertices([(v.co - c_vec).normalized() for v in mesh.vertices])
        obj = bpy.data.objects.new(name, mesh)
        bpy.context.collection.objects.link(obj)
        return obj

    def create_tube_branch_mesh(name, limbs_spec, mat):
        bm = bmesh.new()
        uv_layer = bm.loops.layers.uv.new("UVMap")
        for pts, rads, segs in limbs_spec:
            rings = []
            len_acc = 0.0
            for i, (px, py, pz) in enumerate(pts):
                if i > 0:
                    p0 = pts[i - 1]
                    len_acc += math.hypot(px - p0[0], py - p0[1], pz - p0[2])
                p_prev = pts[max(0, i - 1)]
                p_next = pts[min(len(pts) - 1, i + 1)]
                tan = mathutils.Vector((p_next[0] - p_prev[0], p_next[1] - p_prev[1], p_next[2] - p_prev[2]))
                if tan.length_squared < 1e-6:
                    tan = mathutils.Vector((0, 0, 1))
                tan.normalize()
                ref = mathutils.Vector((1, 0, 0) if abs(tan.z) > 0.9 else (0, 0, 1))
                side = ref.cross(tan).normalized()
                bi = tan.cross(side).normalized()
                ring = []
                r = rads[i]
                for s in range(segs):
                    ang = (s / segs) * math.pi * 2
                    co = mathutils.Vector((px, py, pz)) + (side * math.cos(ang) + bi * math.sin(ang)) * r
                    ring.append((bm.verts.new(co), s / segs, len_acc * 0.45))
                rings.append(ring)
            for i in range(len(rings) - 1):
                for s in range(segs):
                    ns = (s + 1) % segs
                    v0, u0, vv0 = rings[i][s]
                    v1, u1, vv1 = rings[i][ns]
                    v2, u2, vv2 = rings[i + 1][ns]
                    v3, u3, vv3 = rings[i + 1][s]
                    u_hi0 = 1.0 if ns == 0 else u1
                    u_hi1 = 1.0 if ns == 0 else u2
                    f = bm.faces.new((v0, v1, v2, v3))
                    f.smooth = True
                    uv_coords = [(u0, vv0), (u_hi0, vv1), (u_hi1, vv2), (u3, vv3)]
                    for lp, uvc in zip(f.loops, uv_coords):
                        lp[uv_layer].uv = uvc
        bmesh.ops.triangulate(bm, faces=bm.faces[:])
        mesh = bpy.data.meshes.new(name)
        bm.to_mesh(mesh)
        bm.free()
        mesh.materials.append(mat)
        obj = bpy.data.objects.new(name, mesh)
        bpy.context.collection.objects.link(obj)
        return obj

    # Step A: Bake real PNG sprig cards & birch bark
    birch_bark_png = os.path.join(WORK_DIR, "birch_bark_diff.jpg")
    create_white_birch_bark_png(birch_bark_png)

    sprig_jobs = [
        ('oak',     'island_tree_01', (0.74, 0.90, 0.56), None, 1.16),
        ('maple',   'tree_small_02',  (0.88, 0.92, 0.50), None, 1.16),
        ('pine',    'pine_tree_01',   (0.62, 0.86, 0.48), [(2.05, 0.22, 0.04, -0.04), (-1.90, -0.20, -0.04, 0.04)], 0.96),
        ('birch',   'island_tree_03', (0.88, 1.02, 0.54), None, 1.14),
        ('acacia',  'jacaranda_tree', (0.78, 0.88, 0.50), None, 1.16),
        ('cypress', 'fir_tree_01',    (0.54, 0.78, 0.46), [(2.10, 0.16, 0.03, -0.03), (-1.85, -0.18, -0.03, 0.03)], 1.00),
    ]
    for sp, src_aid, tint, copies, omul in sprig_jobs:
        render_dense_sprig_card(src_aid, os.path.join(WORK_DIR, f"{sp}_sprig.png"), hue_tint=tint, extra_rot_copies=copies, ortho_scale_mul=omul)
        print(f"Baked real 3D Poly Haven sprig texture for {sp} (from {src_aid})")

    # Step B: Build 6 species GLBs (each with LOD0, LOD1, LOD2)
    species_defs = {
        'oak': {
            'src': 'island_tree_01',
            'bark': ('jolcham_oak_bark_01', None, None),
            'target_h': 9.8,
            'sink': 0.24,
            'scale_xyz': (1.05, 1.05, 1.0),
            'lod': [(0.045, 78, 1.16, 3), (0.018, 36, 1.48, 2), (0.008, 16, 1.88, 2)],
            'pitch_bias': 0.84,  # Lush angled outward broadleaf sprays (no pancake shelves)
            'pitch_spread': 0.72,
            'extra_limbs': [],
        },
        'maple': {
            'src': 'tree_small_02',
            'bark': ('trident_maple_bark', None, None),
            'target_h': 9.6,
            'sink': 0.20,
            'scale_xyz': (1.02, 1.02, 1.04),
            'lod': [(0.055, 80, 0.96, 3), (0.022, 36, 1.24, 2), (0.009, 16, 1.56, 2)],
            'pitch_bias': 0.86,
            'pitch_spread': 0.76,
            'extra_limbs': [],
        },
        'pine': {
            'src': 'pine_tree_01',
            'bark': ('pine_bark', None, None),
            'target_h': 12.2,
            'sink': 0.25,
            'scale_xyz': (1.0, 1.0, 1.0),
            'lod': [(0.032, 82, 2.20, 3), (0.014, 40, 2.65, 2), (0.007, 19, 3.20, 2)],
            'pitch_bias': 0.46,  # Sweeping conifer bough layers tucked around trunk
            'pitch_spread': 0.46,
            'extra_limbs': [
                ([(0.0, 0.0, 4.9 + k * 0.95), (math.cos(k * 2.2) * (1.12 - k * 0.08), math.sin(k * 2.2) * (1.12 - k * 0.08), 4.65 + k * 0.95)], [0.062 - k * 0.004, 0.016], 5)
                for k in range(7)
            ],
        },
        'birch': {
            'src': None,  # Sculpted graceful multi-stem European Silver Birch with real white/black lenticel bark + Poly Haven island_tree_03 foliage
            'cluster_src': 'island_tree_03',
            'bark': ('bark_platanus', birch_bark_png, None),
            'target_h': 9.6,
            'sink': 0.22,
            'scale_xyz': (1.0, 1.0, 1.0),
            'lod': [(0.0, 68, 0.86, 3), (0.0, 32, 1.08, 2), (0.0, 15, 1.34, 2)],
            'pitch_bias': 0.90,
            'pitch_spread': 0.74,
        },
        'acacia': {
            'src': 'island_tree_02',
            'bark': ('tree_bark_03', None, None),
            'target_h': 7.8,
            'sink': 0.18,
            'scale_xyz': (1.34, 1.34, 0.88),
            'lod': [(0.055, 78, 1.22, 3), (0.022, 36, 1.56, 2), (0.009, 15, 1.92, 2)],
            'pitch_bias': 0.22,  # True flat horizontal layered savanna umbrella canopy!
            'pitch_spread': 0.28,
            'extra_limbs': [],
        },
        'cypress': {
            'src': 'fir_tree_01',
            'bark': ('japanese_cedar_bark', None, None),
            'target_h': 11.8,
            'sink': 0.22,
            'scale_xyz': (0.42, 0.42, 1.0),  # Tall narrow columnar silhouette
            'lod': [(0.032, 82, 1.52, 3), (0.014, 38, 1.90, 2), (0.007, 18, 2.32, 2)],
            'pitch_bias': 0.98,  # Steeply ascending compact evergreen plumes around column
            'pitch_spread': 0.56,
            'extra_limbs': [
                ([(0.0, 0.0, 2.6 + k * 0.95), (math.cos(k * 2.1) * 0.30, math.sin(k * 2.1) * 0.30, 3.45 + k * 0.95)], [0.042, 0.012], 4)
                for k in range(8)
            ],
        },
    }

    manifest = {'trees': {}, 'plants': {}}

    for sp, cfg in species_defs.items():
        bpy.ops.wm.read_factory_settings(use_empty=True)
        c_src = cfg.get('cluster_src', cfg['src'])
        with open(os.path.join(WORK_DIR, f"{c_src}_clusters.json"), 'r', encoding='utf-8') as f:
            clusters = json.load(f)

        bark_id, ov_diff, ov_nor = cfg['bark']
        bark_mat = make_bark_material(f"{sp}_Bark", bark_id, ov_diff, ov_nor)

        leaf_mat = bpy.data.materials.new(f"{sp}_Leaves")
        leaf_mat.use_nodes = True
        nt = leaf_mat.node_tree
        bsdf = nt.nodes.get("Principled BSDF")
        bsdf.inputs["Roughness"].default_value = 0.78
        tex_img = bpy.data.images.load(os.path.join(WORK_DIR, f"{sp}_sprig.png"))
        t_node = nt.nodes.new("ShaderNodeTexImage")
        t_node.image = tex_img
        nt.links.new(t_node.outputs["Color"], bsdf.inputs["Base Color"])
        nt.links.new(t_node.outputs["Alpha"], bsdf.inputs["Alpha"])

        # Measure clusters Y span for smooth crown normals
        sx, sy_z, sz_h = cfg['scale_xyz']
        c_shift_x, c_shift_y = 0.0, 0.0
        if sp == 'birch':
            # Center island_tree_03 foliage cloud over (0, 0) & stretch cleanly up past branch tips (z ~ 1.30..3.30m)
            xs_c = [c[0] for c in clusters]; ys_c = [c[1] for c in clusters]; zs_c = [c[2] for c in clusters]
            ox_c = (min(xs_c) + max(xs_c)) * 0.5
            oz_c = (min(zs_c) + max(zs_c)) * 0.5
            cy_min, cy_span = min(ys_c), max(0.15, max(ys_c) - min(ys_c))
            clusters = [[(c[0] - ox_c) * 1.02, 1.28 + ((c[1] - cy_min) / cy_span) * 2.02, (c[2] - oz_c) * 1.02, c[3]] for c in clusters]
        elif sp == 'pine':
            # Keep apex cluster attached right around leader top (eliminate isolated floating top tuft)
            max_y = max(c[1] for c in clusters)
            clusters = [[c[0] * (0.75 if c[1] > max_y - 0.6 else 1.0), min(c[1], max_y - 0.55), c[2] * (0.75 if c[1] > max_y - 0.6 else 1.0), c[3]] for c in clusters]
        elif sp == 'cypress':
            # Pull cypress foliage down into a continuous columnar flame from 20% trunk height to leader apex
            ys_c = [c[1] for c in clusters]
            cy_min, cy_max = min(ys_c), max(ys_c)
            clusters = [[c[0], cy_min * 0.42 + ((c[1] - cy_min) / max(0.1, cy_max - cy_min)) * (cy_max - cy_min * 0.42), c[2], c[3]] for c in clusters]
        elif sp == 'acacia':
            # Flatten canopy slightly wider at upper tier for iconic flat umbrella look
            clusters = [[c[0] * 1.12, 1.55 + (c[1] - 1.55) * 0.62, c[2] * 1.12, c[3]] for c in clusters]

        ys_raw = [c[1] * sz_h for c in clusters]
        crown_cz = (min(ys_raw) + max(ys_raw)) * 0.5
        crown_rad = max(1.5, (max(ys_raw) - min(ys_raw)) * 0.65)

        lod_tris = {}
        raw_trunk_objs = []
        if cfg['src']:
            before = set(bpy.data.objects)
            bpy.ops.import_scene.gltf(filepath=os.path.join(CACHE_DIR, cfg['src'], "_build_trunk.gltf"))
            raw_trunk_objs = [o for o in bpy.data.objects if o not in before and o.type == 'MESH']
            # Combine multi-part trunk if needed and apply scale_xyz cleanly
            if len(raw_trunk_objs) > 1:
                bpy.ops.object.select_all(action='DESELECT')
                for o in raw_trunk_objs:
                    o.select_set(True)
                bpy.context.view_layer.objects.active = raw_trunk_objs[0]
                bpy.ops.object.join()
                raw_trunk_objs = [bpy.context.view_layer.objects.active]
            base_trunk = raw_trunk_objs[0]
            # Replace material cleanly with Poly Haven CC0 bark
            base_trunk.data.materials.clear()
            base_trunk.data.materials.append(bark_mat)
            base_trunk.scale = (base_trunk.scale.x * sx, base_trunk.scale.y * sy_z, base_trunk.scale.z * sz_h)
            bpy.context.view_layer.objects.active = base_trunk
            bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
            base_trunk.hide_set(True)
            base_trunk.hide_render = True

        # Build LOD0, LOD1, LOD2
        all_lod_objs = []
        for l_idx, (dec_ratio, n_clust, c_w, c_cards) in enumerate(cfg['lod']):
            # Trunk mesh
            if sp == 'birch':
                segs = 7 if l_idx == 0 else (5 if l_idx == 1 else 4)
                stems = [
                    ([[0.0, 0.0, -0.25], [-0.04, 0.02, 0.5], [-0.14, 0.08, 1.5], [-0.18, 0.12, 2.35], [-0.08, 0.06, 2.95]], [0.11, 0.08, 0.06, 0.032, 0.010], segs),
                    ([[0.02, -0.02, -0.25], [0.14, -0.06, 0.55], [0.26, -0.12, 1.45], [0.32, -0.14, 2.20], [0.24, -0.09, 2.70]], [0.085, 0.062, 0.045, 0.024, 0.008], max(4, segs - 1)),
                ]
                if l_idx == 0:
                    stems.append(([[-0.14, 0.08, 1.65], [-0.45, 0.25, 2.25], [-0.72, 0.38, 2.75]], [0.036, 0.022, 0.008], 4))
                    stems.append(([[0.28, -0.14, 1.55], [0.58, -0.32, 2.15], [0.78, -0.45, 2.55]], [0.030, 0.018, 0.008], 4))
                t_obj = create_tube_branch_mesh(f"LOD{l_idx}_Trunk", stems, bark_mat)
            else:
                t_obj = raw_trunk_objs[0].copy()
                t_obj.data = raw_trunk_objs[0].data.copy()
                t_obj.name = f"LOD{l_idx}_Trunk"
                bpy.context.collection.objects.link(t_obj)
                mod = t_obj.modifiers.new("Dec", 'DECIMATE')
                mod.ratio = dec_ratio
                bpy.context.view_layer.objects.active = t_obj
                bpy.ops.object.modifier_apply(modifier=mod.name)
                if l_idx <= 1 and cfg.get('extra_limbs'):
                    limbs = create_tube_branch_mesh(f"_limbs_{l_idx}", cfg['extra_limbs'], bark_mat)
                    bpy.ops.object.select_all(action='DESELECT')
                    t_obj.select_set(True); limbs.select_set(True)
                    bpy.context.view_layer.objects.active = t_obj
                    bpy.ops.object.join()

            c_obj = create_canopy_cluster_mesh(
                f"LOD{l_idx}_Crown",
                clusters[:n_clust],
                c_w,
                c_cards,
                leaf_mat,
                crown_cz,
                crown_rad,
                squeeze_xz=sx if c_src != 'island_tree_03' and sp != 'acacia' else 1.0,
                flatten_y=sz_h if c_src != 'island_tree_03' and sp != 'acacia' else 1.0,
                pitch_bias=cfg['pitch_bias'],
                pitch_spread=cfg['pitch_spread'],
                seed=300 + hash(sp) % 97 + l_idx * 17,
            )
            all_lod_objs.extend([t_obj, c_obj])
            lod_tris[f"lod{l_idx}"] = len(t_obj.data.polygons) + len(c_obj.data.polygons)

        # Remove hidden raw trunk so only LOD0/1/2 export cleanly
        for r in raw_trunk_objs:
            bpy.data.objects.remove(r, do_unlink=True)

        # Normalize height + anchor roots cleanly below Z=0 (-sink)
        bpy.context.view_layer.update()
        zs_box = [(o.matrix_world @ mathutils.Vector(c)).z for o in all_lod_objs if o.name.startswith("LOD0_") for c in o.bound_box]
        xs_box = [(o.matrix_world @ mathutils.Vector(c)).x for o in all_lod_objs if o.name.startswith("LOD0_") for c in o.bound_box]
        ys_box = [(o.matrix_world @ mathutils.Vector(c)).y for o in all_lod_objs if o.name.startswith("LOD0_") for c in o.bound_box]
        raw_h = max(zs_box) - min(zs_box)
        sc = cfg['target_h'] / max(0.1, raw_h)
        minz = min(zs_box)
        cx0 = (min(xs_box) + max(xs_box)) * 0.5
        cy0 = (min(ys_box) + max(ys_box)) * 0.5
        for o in all_lod_objs:
            o.scale = (sc, sc, sc)
            o.location = (-cx0 * sc, -cy0 * sc, -minz * sc - cfg['sink'])
            bpy.context.view_layer.objects.active = o
            bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

        bpy.context.view_layer.update()
        l0_xs = [(o.matrix_world @ mathutils.Vector(c)).x for o in all_lod_objs if o.name.startswith("LOD0_") for c in o.bound_box]
        l0_ys = [(o.matrix_world @ mathutils.Vector(c)).y for o in all_lod_objs if o.name.startswith("LOD0_") for c in o.bound_box]
        l0_zs = [(o.matrix_world @ mathutils.Vector(c)).z for o in all_lod_objs if o.name.startswith("LOD0_") for c in o.bound_box]
        w_m = max(max(l0_xs) - min(l0_xs), max(l0_ys) - min(l0_ys))
        h_m = max(l0_zs)

        out_glb = os.path.join(OUT_DIR, f"{sp}.glb")
        bpy.ops.export_scene.gltf(
            filepath=out_glb,
            export_format='GLB',
            export_draco_mesh_compression_enable=True,
            export_draco_mesh_compression_level=6,
            export_texcoords=True,
            export_normals=True,
            export_vertex_color='ACTIVE',
            export_image_format='AUTO',
        )
        manifest['trees'][sp] = {'width': round(w_m, 2), 'height': round(h_m, 2), 'tris': lod_tris}
        print(f"Exported {sp}.glb | size={os.path.getsize(out_glb)/1024:.1f} KB | width={w_m:.2f}m h={h_m:.2f}m | tris={lod_tris}")

    # Step C: Build lush compact shrub_01 / shrub_02 (using baked Poly Haven broadleaf sprigs on natural multi-dome mounds)
    # and export decimated fern_02 & grass_medium_01 directly from Poly Haven photogrammetry meshes!
    for sh_id, sh_sprig, sh_h, sh_r, n_cl, sh_seed in [
        ('shrub_01', 'oak_sprig.png',   1.38, 0.92, 14, 71),
        ('shrub_02', 'maple_sprig.png', 1.65, 1.15, 18, 93),
    ]:
        bpy.ops.wm.read_factory_settings(use_empty=True)
        sh_mat = bpy.data.materials.new(f"{sh_id}_Leaves")
        sh_mat.use_nodes = True
        bsdf = sh_mat.node_tree.nodes.get("Principled BSDF")
        bsdf.inputs["Roughness"].default_value = 0.80
        t_node = sh_mat.node_tree.nodes.new("ShaderNodeTexImage")
        t_node.image = bpy.data.images.load(os.path.join(WORK_DIR, sh_sprig))
        sh_mat.node_tree.links.new(t_node.outputs["Color"], bsdf.inputs["Base Color"])
        sh_mat.node_tree.links.new(t_node.outputs["Alpha"], bsdf.inputs["Alpha"])

        rng_sh = random.Random(sh_seed)
        sh_clusters = []
        for ci in range(n_cl):
            ang = ci * 2.39996 + rng_sh.random() * 0.4
            rad = (0.12 + 0.72 * math.sqrt((ci + 0.5) / n_cl)) * sh_r
            hz = (0.28 + 0.66 * (1.0 - (ci / n_cl) * 0.55)) * sh_h
            # Remember create_canopy_cluster_mesh reads (gx, gy, gz, cnt) and sets center=(gx, -gz, gy) in Blender Z-up
            sh_clusters.append([math.cos(ang) * rad, hz, math.sin(ang) * rad, 320])
        sh_obj = create_canopy_cluster_mesh(
            sh_id,
            sh_clusters,
            0.78 * sh_r,
            3,
            sh_mat,
            sh_h * 0.48,
            sh_r * 1.05,
            pitch_bias=0.88,
            pitch_spread=0.72,
            seed=sh_seed,
        )
        out_glb = os.path.join(OUT_DIR, f"{sh_id}.glb")
        bpy.ops.export_scene.gltf(
            filepath=out_glb,
            export_format='GLB',
            export_draco_mesh_compression_enable=True,
            export_draco_mesh_compression_level=6,
            export_texcoords=True,
            export_normals=True,
            export_vertex_color='ACTIVE',
            export_image_format='AUTO',
        )
        t_cnt = len(sh_obj.data.polygons)
        manifest['plants'][sh_id] = {'height': sh_h, 'tris': t_cnt}
        print(f"Exported {sh_id}.glb | size={os.path.getsize(out_glb)/1024:.1f} KB | tris={t_cnt}")

    ground_specs = [
        ('fern_02',         'fern_02',         0.28, 0.85, -0.04, 0),   # Dense woodland fern rosette
        ('grass_medium_01', 'grass_medium_01', 0.015, 0.78, -0.04, 0),  # Tight 3-clump roadside wild grass cluster (~320 tris)
    ]
    for out_aid, src_aid, ratio, tgt_h, sink_z, pick_idx in ground_specs:
        bpy.ops.wm.read_factory_settings(use_empty=True)
        bpy.ops.import_scene.gltf(filepath=os.path.join(CACHE_DIR, src_aid, f"{src_aid}.gltf"))
        meshes = [o for o in bpy.data.objects if o.type == 'MESH']
        if src_aid in ('shrub_02', 'fern_02') and len(meshes) > pick_idx:
            keep = meshes[pick_idx]
            for extra in meshes:
                if extra is not keep:
                    bpy.data.objects.remove(extra, do_unlink=True)
            meshes = [keep]
        elif src_aid == 'grass_medium_01' and len(meshes) >= 4:
            # Keep 3 varied grass tufts arranged cleanly in a natural 0.9m roadside cluster
            kept = meshes[:3]
            for extra in meshes[3:]:
                bpy.data.objects.remove(extra, do_unlink=True)
            for idx, ko in enumerate(kept):
                a = idx * 2.09
                bpy.context.view_layer.update()
                xs_k = [(ko.matrix_world @ mathutils.Vector(c)).x for c in ko.bound_box]
                ys_k = [(ko.matrix_world @ mathutils.Vector(c)).y for c in ko.bound_box]
                ko.location.x += math.cos(a) * 0.28 - (min(xs_k) + max(xs_k)) * 0.5
                ko.location.y += math.sin(a) * 0.28 - (min(ys_k) + max(ys_k)) * 0.5
                ko.rotation_euler.z = a
            meshes = kept

        if len(meshes) > 1:
            bpy.ops.object.select_all(action='DESELECT')
            for o in meshes:
                o.select_set(True)
            bpy.context.view_layer.objects.active = meshes[0]
            bpy.ops.object.join()
        else:
            bpy.context.view_layer.objects.active = meshes[0]
        obj = bpy.context.view_layer.objects.active
        obj.name = out_aid
        # Resize attached images to 512px max for compact GLB payload
        for img in bpy.data.images:
            if max(img.size) > 512:
                img.scale(512, 512)
        mod = obj.modifiers.new("Dec", 'DECIMATE')
        mod.ratio = ratio
        bpy.ops.object.modifier_apply(modifier=mod.name)

        bpy.context.view_layer.update()
        zs = [(obj.matrix_world @ mathutils.Vector(c)).z for c in obj.bound_box]
        xs = [(obj.matrix_world @ mathutils.Vector(c)).x for c in obj.bound_box]
        ys = [(obj.matrix_world @ mathutils.Vector(c)).y for c in obj.bound_box]
        sc = tgt_h / max(0.05, max(zs) - min(zs))
        cx, cy, minz = (min(xs) + max(xs)) * 0.5, (min(ys) + max(ys)) * 0.5, min(zs)
        obj.scale = (sc, sc, sc)
        obj.location = (-cx * sc, -cy * sc, -minz * sc + sink_z)
        bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
        out_glb = os.path.join(OUT_DIR, f"{out_aid}.glb")
        bpy.ops.export_scene.gltf(
            filepath=out_glb,
            export_format='GLB',
            export_draco_mesh_compression_enable=True,
            export_draco_mesh_compression_level=6,
            export_texcoords=True,
            export_normals=True,
            export_image_format='AUTO',
        )
        t_cnt = len(obj.data.polygons)
        manifest['plants'][out_aid] = {'height': tgt_h, 'tris': t_cnt}
        print(f"Exported {out_aid}.glb | size={os.path.getsize(out_glb)/1024:.1f} KB | tris={t_cnt}")

    # Step D: Bake 3x2 LOD3 Impostor Atlas (512px per tile = 1536x1024) directly from finished LOD0 GLB trees!
    atlas_w, atlas_h = 1536, 1024
    atlas = np.zeros((atlas_h, atlas_w, 4), dtype=np.float32)
    order = ['oak', 'maple', 'pine', 'birch', 'acacia', 'cypress']

    for idx, sp in enumerate(order):
        bpy.ops.wm.read_factory_settings(use_empty=True)
        bpy.ops.import_scene.gltf(filepath=os.path.join(OUT_DIR, f"{sp}.glb"))
        # Hide LOD1 & LOD2 so impostor renders ONLY highest-detail LOD0
        l0_objs = []
        for o in bpy.data.objects:
            if o.type != 'MESH':
                continue
            if o.name.startswith("LOD0"):
                l0_objs.append(o)
            else:
                o.hide_render = True
                o.hide_set(True)
        bpy.context.view_layer.update()
        zs = [(o.matrix_world @ mathutils.Vector(c)).z for o in l0_objs for c in o.bound_box]
        xs = [(o.matrix_world @ mathutils.Vector(c)).x for o in l0_objs for c in o.bound_box]
        h_val = max(zs) - min(zs)
        w_val = max(xs) - min(xs)
        ortho_s = max(h_val, w_val) * 1.08
        manifest['trees'][sp]['impostorSpan'] = round(ortho_s, 2)

        scene = bpy.context.scene
        scene.render.engine = 'BLENDER_EEVEE_NEXT'
        scene.render.resolution_x = 512
        scene.render.resolution_y = 512
        scene.render.film_transparent = True
        scene.render.image_settings.file_format = 'PNG'
        scene.render.image_settings.color_mode = 'RGBA'
        world = bpy.data.worlds.new("W")
        scene.world = world
        world.use_nodes = True
        bg = world.node_tree.nodes.get("Background")
        bg.inputs[0].default_value = (0.72, 0.80, 0.88, 1.0)
        bg.inputs[1].default_value = 1.3
        sun = bpy.data.lights.new("S", type='SUN')
        sun.energy = 2.6
        so = bpy.data.objects.new("S", sun)
        so.rotation_euler = (0.62, 0.18, 0.45)
        scene.collection.objects.link(so)

        cam_d = bpy.data.cameras.new("C")
        cam_d.type = 'ORTHO'
        cam_d.ortho_scale = ortho_s
        cam = bpy.data.objects.new("C", cam_d)
        cam.location = (0.0, -35.0, min(zs) + ortho_s * 0.49)
        cam.rotation_euler = (math.pi * 0.5, 0.0, 0.0)
        scene.collection.objects.link(cam)
        scene.camera = cam

        raw_t = os.path.join(WORK_DIR, f"imp_{sp}_raw.png")
        bled_t = os.path.join(WORK_DIR, f"imp_{sp}.png")
        scene.render.filepath = raw_t
        bpy.ops.render.render(write_still=True)
        bleed_rgba_png(raw_t, bled_t, 512)
        if os.path.exists(raw_t):
            os.remove(raw_t)

        t_img = bpy.data.images.load(bled_t)
        px = np.array(t_img.pixels[:], dtype=np.float32).reshape((512, 512, 4))
        col = idx % 3
        row = idx // 3
        # Note Blender bottom-up pixel buffer: row=0 goes to top [512:1024], row=1 goes to bottom [0:512]
        y_off = (1 - row) * 512
        x_off = col * 512
        atlas[y_off:y_off + 512, x_off:x_off + 512, :] = px
        bpy.data.images.remove(t_img)

    a_img = bpy.data.images.new("_atlas", width=atlas_w, height=atlas_h, alpha=True)
    a_img.pixels = atlas.ravel().tolist()
    atlas_path = os.path.join(OUT_DIR, "tree_impostor_atlas.png")
    a_img.filepath_raw = atlas_path
    a_img.file_format = 'PNG'
    a_img.save()
    bpy.data.images.remove(a_img)

    with open(os.path.join(OUT_DIR, "manifest.json"), 'w', encoding='utf-8') as f:
        json.dump(manifest, f, indent=2)
    print(f"Saved tree_impostor_atlas.png ({os.path.getsize(atlas_path)/1024:.1f} KB) + manifest.json")

    # Step E: Render a clean 10-asset lineup showcase of the exported LOD0 GLBs so we can visually verify all 6 trees & ground plants!
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.engine = 'BLENDER_EEVEE_NEXT'
    scene.render.resolution_x = 1600
    scene.render.resolution_y = 720
    scene.render.film_transparent = False
    world = bpy.data.worlds.new("W")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    bg.inputs[0].default_value = (0.50, 0.65, 0.82, 1.0)
    bg.inputs[1].default_value = 1.15
    sun = bpy.data.lights.new("Sun", type='SUN')
    sun.energy = 3.2
    so = bpy.data.objects.new("Sun", sun)
    so.rotation_euler = (0.65, 0.25, 0.50)
    scene.collection.objects.link(so)

    x_pos = -26.0
    for sp in order:
        before = set(bpy.data.objects)
        bpy.ops.import_scene.gltf(filepath=os.path.join(OUT_DIR, f"{sp}.glb"))
        for o in bpy.data.objects:
            if o not in before and o.type == 'MESH':
                if o.name.startswith("LOD0"):
                    o.location.x += x_pos
                else:
                    o.hide_render = True
        x_pos += 10.4
    for p_idx, pid in enumerate(['shrub_01', 'shrub_02', 'fern_02', 'grass_medium_01']):
        before = set(bpy.data.objects)
        bpy.ops.import_scene.gltf(filepath=os.path.join(OUT_DIR, f"{pid}.glb"))
        for o in bpy.data.objects:
            if o not in before and o.type == 'MESH':
                o.location.x += -6.0 + p_idx * 4.0
                o.location.y -= 7.0

    cam_d = bpy.data.cameras.new("C")
    cam_d.lens = 32.0
    cam = bpy.data.objects.new("C", cam_d)
    cam.location = (0.0, -54.0, 7.0)
    cam.rotation_euler = (1.51, 0.0, 0.0)
    scene.collection.objects.link(cam)
    scene.camera = cam
    showcase_png = os.path.join(WORK_DIR, "all_6_trees_lineup.png")
    scene.render.filepath = showcase_png
    bpy.ops.render.render(write_still=True)
    print(f"Saved showcase render: {showcase_png}")


if __name__ == '__main__':
    if '--blender-stage' in sys.argv:
        run_blender_build()
    else:
        prepare_subsets()
        cmd = [BLENDER_EXE, '--background', '--python', __file__, '--', '--blender-stage']
        subprocess.run(cmd, check=True)
