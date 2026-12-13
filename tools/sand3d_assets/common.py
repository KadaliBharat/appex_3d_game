"""Shared Sand3D helpers for building lightweight, deterministic, game-ready GLBs."""

from __future__ import annotations

import json
import math
import os
import struct
import numpy as np
import sand3d as s3d


def init_sand3d_meters():
    """Reset the Sand3D/Blender scene and set meters as modeling unit."""
    s3d.empty_scene()
    s3d.units("m")


def apply_draco_postpass(glb_path: str, level: int = 6):
    """Optionally quantize / compress static GLB geometry via bpy glTF Draco bridge."""
    import bpy

    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=glb_path)
    bpy.ops.export_scene.gltf(
        filepath=glb_path,
        export_format="GLB",
        export_apply=True,
        export_draco_mesh_compression_enable=True,
        export_draco_mesh_compression_level=level,
        export_draco_position_quantization=14,
        export_draco_normal_quantization=10,
        export_draco_color_quantization=10,
        export_vertex_color="MATERIAL",
    )


def build_bark_color_fn(base_hex: str, top_hex: str, noise_amp: float = 0.05, seed: int = 1, root_moss: bool = True):
    """Returns a vectorized s3d color(x, y, z, n, u) function for organic tree bark."""
    base = _hex_to_rgb(base_hex)
    top = _hex_to_rgb(top_hex)
    moss = np.array([0.16, 0.24, 0.09], dtype=np.float64)

    def color_fn(x, y, z, n, u):
        t = np.clip(u, 0.0, 1.0)[:, None]
        col = base * (1.0 - t) + top * t
        grain = s3d.noise(x * 3.8 + seed, y * 3.8, z * 1.4, seed=seed) * noise_amp
        col = col + grain[:, None]
        if root_moss:
            m = np.clip((0.7 - z) * 0.65, 0.0, 0.35)[:, None]
            col = col * (1.0 - m) + moss * m
        return np.clip(col, 0.02, 0.96)

    return color_fn


def build_birch_bark_color_fn(seed: int = 401):
    """Signature white birch bark with dark horizontal lenticel bands and furrowed dark base."""
    white = np.array([0.84, 0.82, 0.77], dtype=np.float64)
    cream = np.array([0.74, 0.71, 0.65], dtype=np.float64)
    dark = np.array([0.15, 0.14, 0.13], dtype=np.float64)

    def color_fn(x, y, z, n, u):
        ang = np.arctan2(y, x)
        band = s3d.noise(ang * 0.9, z * 6.5, np.zeros_like(z), seed=seed)
        lenticel = np.clip((band - 0.34) * 3.4, 0.0, 1.0)
        basal = np.clip((0.95 - z) * 1.15, 0.0, 0.85)
        speck = 0.5 + 0.5 * s3d.noise(x * 3.0, y * 3.0, z * 3.0, seed=seed + 7)
        col = cream * (1.0 - speck[:, None]) + white * speck[:, None]
        mark = np.maximum(lenticel, basal)[:, None]
        col = col * (1.0 - mark * 0.88) + dark * (mark * 0.88)
        return np.clip(col, 0.04, 0.94)

    return color_fn


def build_canopy_color_fn(
    shadow_hex: str,
    mid_hex: str,
    sun_hex: str,
    z_min: float,
    z_max: float,
    seed: int = 10,
    z_world_offset: float = 0.0,
):
    """Volumetric ambient-occluded chlorophyll shading (dark underside, rich mid, warm sunlit crest)."""
    c_sh = _hex_to_rgb(shadow_hex)
    c_mid = _hex_to_rgb(mid_hex)
    c_sun = _hex_to_rgb(sun_hex)
    z_span = max(0.5, z_max - z_min)

    def color_fn(x, y, z, n):
        zw = z + z_world_offset
        up = np.clip(n[2] * 0.5 + 0.5, 0.0, 1.0)
        h = np.clip((zw - z_min) / z_span, 0.0, 1.0)
        var = s3d.noise(x * 1.45 + seed, y * 1.45, zw * 1.15, seed=seed) * 0.14
        sun_w = np.clip(0.55 * up + 0.45 * h + var, 0.0, 1.0)
        col = np.where(
            (sun_w < 0.48)[:, None],
            c_sh + (c_mid - c_sh) * (sun_w / 0.48)[:, None],
            c_mid + (c_sun - c_mid) * ((sun_w - 0.48) / 0.52)[:, None],
        )
        return np.clip(col, 0.02, 0.90)

    return color_fn


def _hex_to_rgb(hex_str: str) -> np.ndarray:
    s = hex_str.lstrip("#")
    return np.array([int(s[0:2], 16) / 255.0, int(s[2:4], 16) / 255.0, int(s[4:6], 16) / 255.0], dtype=np.float64)


def merge_placed_solids(parts, material_kind: str, color, anchor_z: float = 0.0):
    """Merge placed Sand3D solids without losing world offsets by baking onto a tiny buried/base anchor or first part."""
    if not parts:
        raise ValueError("merge_placed_solids requires at least one part")
    if len(parts) == 1:
        ob = parts[0]
    else:
        ob = s3d.merge(*parts)
    s3d.material(ob, material_kind, color=color)
    return ob


def inspect_glb(glb_path: str) -> dict:
    """Read GLB binary header + JSON chunk to report exact file size, meshes, tris, and world bounds."""
    with open(glb_path, "rb") as f:
        data = f.read()
    chunk_len = struct.unpack_from("<I", data, 12)[0]
    g = json.loads(data[20:20 + chunk_len].decode("utf-8"))

    node_by_mesh = {}
    for node in g.get("nodes", []):
        if "mesh" in node:
            node_by_mesh.setdefault(node["mesh"], []).append(node)

    meshes_info = []
    min_y = float("inf")
    max_y = float("-inf")
    max_span_xz = 0.0
    total_tris = 0

    for m_idx, mesh in enumerate(g.get("meshes", [])):
        tris = 0
        m_min = [float("inf")] * 3
        m_max = [float("-inf")] * 3
        attrs = set()
        for prim in mesh.get("primitives", []):
            attrs.update(prim.get("attributes", {}).keys())
            if "indices" in prim:
                tris += g["accessors"][prim["indices"]]["count"] // 3
            pos_acc = g["accessors"][prim["attributes"]["POSITION"]]
            t = [0.0, 0.0, 0.0]
            nodes = node_by_mesh.get(m_idx, [])
            if nodes:
                t = nodes[0].get("translation", [0.0, 0.0, 0.0])
            for k in range(3):
                m_min[k] = min(m_min[k], pos_acc["min"][k] + t[k])
                m_max[k] = max(m_max[k], pos_acc["max"][k] + t[k])

        total_tris += tris
        if m_min[1] < min_y:
            min_y = m_min[1]
        if m_max[1] > max_y:
            max_y = m_max[1]
        max_span_xz = max(max_span_xz, m_max[0] - m_min[0], m_max[2] - m_min[2])
        meshes_info.append({
            "name": mesh.get("name", f"mesh_{m_idx}"),
            "tris": tris,
            "attrs": sorted(attrs),
            "min": [round(v, 3) for v in m_min],
            "max": [round(v, 3) for v in m_max],
        })

    return {
        "file": os.path.basename(glb_path),
        "bytes": len(data),
        "kb": round(len(data) / 1024.0, 2),
        "totalTris": total_tris,
        "width": round(max_span_xz, 2),
        "height": round(max_y - min_y, 2),
        "minY": round(min_y, 3),
        "meshes": meshes_info,
    }
