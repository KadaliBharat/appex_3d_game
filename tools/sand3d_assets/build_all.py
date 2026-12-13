"""Full Stage 4 Deterministic Sand3D Asset Pipeline for Apex Racing 3D.

Generates lightweight, Draco-compressed vertex-colored GLB assets:
- 6 tree species with 3 LODs (oak, maple, pine, birch, acacia, cypress)
- 4 ground/understory vegetation assets (shrub_01, shrub_02, fern_02, grass_medium_01)
- 3x2 orthographic RGBA tree_impostor_atlas.png + manifest.json
- 5 terrain & motorsport props (rock_01, rock_02, track_barrier, marshal_booth, grandstand_prop)

All geometries are authored procedurally in Sand3D + bpy offline; zero runtime network fetches.
"""

from __future__ import annotations

import json
import math
import os
import sys
import numpy as np
import sand3d as s3d

sys.path.insert(0, os.path.dirname(__file__))
from common import (
    apply_draco_postpass,
    build_bark_color_fn,
    build_birch_bark_color_fn,
    build_canopy_color_fn,
    init_sand3d_meters,
    inspect_glb,
)

REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
TREES_DIR = os.path.join(REPO_ROOT, "frontend", "public", "models", "trees")
PROPS_DIR = os.path.join(REPO_ROOT, "frontend", "public", "models", "props")


def _hex(h: str) -> np.ndarray:
    h = h.lstrip("#")
    return np.array([int(h[0:2], 16) / 255.0, int(h[2:4], 16) / 255.0, int(h[4:6], 16) / 255.0], dtype=np.float64)


def _lobe(name: str, w: float, d: float, h: float, x: float, y: float, z: float, disp: float, seed: int, facets: int):
    with s3d.facets(max(5, facets), smooth=False):
        b = s3d.sphere(name, w)
        if abs(d - w) > 0.04 or abs(h - w) > 0.04:
            s3d.scale(b, (1.0, d / max(0.1, w), h / max(0.1, w)))
        if disp > 0.02:
            s3d.displace(b, disp, max(0.60, w * 0.40), seed=seed, step=max(0.65, w / max(2.0, facets * 0.45)))
        s3d.smooth(b, 80)
        return s3d.at(b, x=x, y=y, z=z)


def _outward_tufts(
    name: str,
    carrier,
    n_sites: int,
    leaf_len: float,
    leaf_wid: float,
    blades: int,
    lean: float,
    seed: int,
    droop_z: float = 0.0,
    min_normal_z: float = -0.62,
):
    sites = s3d.scatter(n_sites, carrier, seed=seed)
    sites = s3d.Frames([f for f in sites if f.normal.z > min_normal_z])

    def radial_dir(x, y, z, n):
        nv = np.asarray(n).T.copy()
        nv[:, 2] += droop_z
        norms = np.maximum(np.linalg.norm(nv, axis=1, keepdims=True), 1e-4)
        return nv / norms

    return s3d.tufts(
        name,
        sites,
        height=lambda x, y, z, n: np.full(len(x), leaf_len) * (0.78 + 0.44 * np.abs(s3d.noise(x, y, z, seed=seed + 1))),
        width=lambda x, y, z, n: np.full(len(x), leaf_wid) * (0.80 + 0.40 * np.abs(s3d.noise(x + 3, y, z, seed=seed + 2))),
        blades=blades,
        lean=lean,
        direction=radial_dir,
        shape="blade",
        seed=seed + 3,
    )


def _make_color_fn_solid(rgb_a: np.ndarray, rgb_b: np.ndarray | None = None, noise_scale: float = 2.0, seed: int = 1):
    def col_fn(x, y, z, n):
        if rgb_b is None:
            return np.broadcast_to(rgb_a, (len(x), 3)).copy()
        w = (0.5 + 0.5 * s3d.noise(x * noise_scale, y * noise_scale, z * noise_scale, seed=seed))[:, None]
        return np.clip(rgb_a * (1.0 - w) + rgb_b * w, 0.03, 0.96)

    return col_fn


# ---------------------------------------------------------------------------
# Six Reference Trees (LOD0, LOD1, LOD2)
# ---------------------------------------------------------------------------


def build_oak(seed: int = 101):
    """Wide spreading gnarled oak dome (~10m x 8.8m)."""
    init_sand3d_meters()
    rng = np.random.default_rng(seed)

    def _trunk(name, facets, step, levels, children):
        with s3d.facets(facets, smooth=True):
            axes = s3d.branches(
                length=4.3, d=0.82, levels=levels, children=children, attach=(0.48, 0.92),
                angle=48, azimuth=137.508, length_ratio=0.62, diameter_ratio=0.52,
                tip_ratio=0.22, wander=12, droop=-5, seed=seed, step=step,
            )
            wires = [s3d.wire(f"{name}_ax{i}", ax.path, ax.d, tip=("flat", "sharp")) for i, ax in enumerate(axes)]
            trunk = wires[0] if len(wires) == 1 else s3d.merge(*wires)
            trunk.name = name
            s3d.material(trunk, "bark", roughness=0.94, color=build_bark_color_fn("#422f22", "#654b38", 0.06, seed=seed))
            return trunk, axes

    def _crown(name, axes, lod):
        blobs = []
        z0 = 4.3
        cf = 7 if lod == 0 else 6 if lod == 1 else 5
        blobs.append(_lobe(f"{name}_c0", 4.3, 4.1, 3.0, 0.0, 0.0, z0, 0.34 if lod < 2 else 0.16, seed + 1, cf))
        for k, tp in enumerate(list(axes.tips)[: (6 if lod == 0 else 4 if lod == 1 else 2)]):
            w = float(rng.uniform(2.6, 3.5))
            h = w * 0.72
            blobs.append(_lobe(f"{name}_c{k+1}", w, w * 0.94, h, float(tp.origin.x), float(tp.origin.y), max(3.4, float(tp.origin.z) - h * 0.45), 0.25 if lod == 0 else 0.10, seed + 20 + k, 6 if lod == 0 else 5))
        core = s3d.merge(*blobs)
        if lod <= 1:
            sprays = _outward_tufts(f"{name}_sp", core, n_sites=76 if lod == 0 else 34, leaf_len=1.55 if lod == 0 else 1.85, leaf_wid=1.18 if lod == 0 else 1.45, blades=3 if lod == 0 else 2, lean=58, seed=seed + 50 + lod, droop_z=0.04)
            crown, z_off = s3d.merge(sprays, core), 0.0
        else:
            crown, z_off = core, z0
        crown.name = name
        s3d.material(crown, "leaf", roughness=0.92, color=build_canopy_color_fn("#26551b", "#3c7c22", "#60a632", 3.2, 9.6, seed=seed + 5, z_world_offset=z_off))
        return crown

    t0, a0 = _trunk("LOD0_trunk", 5, 2.4, 2, 2); c0 = _crown("LOD0_crown", a0, 0)
    t1, a1 = _trunk("LOD1_trunk", 4, 2.9, 1, 3); c1 = _crown("LOD1_crown", a1, 1)
    t2, a2 = _trunk("LOD2_trunk", 4, 3.8, 1, 2); c2 = _crown("LOD2_crown", a2, 2)
    return s3d.group("OakTree", t0, c0, t1, c1, t2, c2)


def build_maple(seed: int = 201):
    """Symmetrical rounded deciduous Maple crown (~8.6m x 9.8m)."""
    init_sand3d_meters()
    rng = np.random.default_rng(seed)

    def _trunk(name, facets, step, levels, children):
        with s3d.facets(facets, smooth=True):
            axes = s3d.branches(
                length=4.5, d=0.68, levels=levels, children=children, attach=(0.45, 0.90),
                angle=38, azimuth=137.508, length_ratio=0.62, diameter_ratio=0.54,
                tip_ratio=0.22, wander=9, droop=-3, seed=seed, step=step,
            )
            wires = [s3d.wire(f"{name}_ax{i}", ax.path, ax.d, tip=("flat", "sharp")) for i, ax in enumerate(axes)]
            trunk = wires[0] if len(wires) == 1 else s3d.merge(*wires)
            trunk.name = name
            s3d.material(trunk, "bark", roughness=0.94, color=build_bark_color_fn("#4a3728", "#6f5642", 0.05, seed=seed))
            return trunk, axes

    def _crown(name, axes, lod):
        blobs = []
        z0 = 4.2
        cf = 7 if lod == 0 else 6 if lod == 1 else 5
        blobs.append(_lobe(f"{name}_c0", 4.1, 4.1, 4.3, 0.0, 0.0, z0, 0.28 if lod < 2 else 0.14, seed + 1, cf))
        blobs.append(_lobe(f"{name}_top", 3.3, 3.2, 2.7, 0.1, -0.1, 6.7, 0.22 if lod == 0 else 0.08, seed + 2, 6 if lod == 0 else 5))
        for k, tp in enumerate(list(axes.tips)[: (5 if lod == 0 else 3 if lod == 1 else 2)]):
            w = float(rng.uniform(2.5, 3.2))
            blobs.append(_lobe(f"{name}_c{k+2}", w, w * 0.95, w * 0.88, float(tp.origin.x), float(tp.origin.y), max(3.6, float(tp.origin.z) - w * 0.42), 0.22 if lod == 0 else 0.0, seed + 30 + k, 6 if lod == 0 else 5))
        core = s3d.merge(*blobs)
        if lod <= 1:
            sprays = _outward_tufts(f"{name}_sp", core, n_sites=74 if lod == 0 else 32, leaf_len=1.45 if lod == 0 else 1.75, leaf_wid=1.15 if lod == 0 else 1.38, blades=3 if lod == 0 else 2, lean=55, seed=seed + 55 + lod, droop_z=0.06)
            crown, z_off = s3d.merge(sprays, core), 0.0
        else:
            crown, z_off = core, z0
        crown.name = name
        s3d.material(crown, "leaf", roughness=0.92, color=build_canopy_color_fn("#26581c", "#468926", "#72b334", 3.6, 10.2, seed=seed + 7, z_world_offset=z_off))
        return crown

    t0, a0 = _trunk("LOD0_trunk", 5, 2.4, 2, 2); c0 = _crown("LOD0_crown", a0, 0)
    t1, a1 = _trunk("LOD1_trunk", 4, 2.9, 1, 3); c1 = _crown("LOD1_crown", a1, 1)
    t2, a2 = _trunk("LOD2_trunk", 4, 3.8, 1, 2); c2 = _crown("LOD2_crown", a2, 2)
    return s3d.group("MapleTree", t0, c0, t1, c1, t2, c2)


def build_pine(seed: int = 301):
    """Tall tiered conifer Pine (~5.4m x 11.8m)."""
    init_sand3d_meters()

    def _trunk(name, facets, boughs):
        with s3d.facets(facets, smooth=True):
            pts = [(0.0, 0.0, 0.0), (0.06, -0.04, 3.8), (-0.05, 0.06, 7.6), (0.0, 0.0, 11.4)]
            wires = [s3d.wire(name, pts, [(0.0, 0.48), (0.35, 0.30), (0.75, 0.16), (1.0, 0.05)], tip=("flat", "sharp"))]
            if boughs:
                for k, (bz, r_len) in enumerate([(3.6, 1.8), (5.3, 1.5), (7.0, 1.2), (8.6, 0.85)]):
                    for arm in range(3):
                        ang = arm * 2.094 + k * 0.72
                        ax_pts = [(0.0, 0.0, bz), (math.cos(ang) * r_len * 0.55, math.sin(ang) * r_len * 0.55, bz - 0.15), (math.cos(ang) * r_len, math.sin(ang) * r_len, bz - 0.32)]
                        wires.append(s3d.wire(f"{name}_b{k}_{arm}", ax_pts, [(0.0, 0.12), (1.0, 0.04)], tip="sharp"))
            trunk = wires[0] if len(wires) == 1 else s3d.merge(*wires)
            trunk.name = name
            s3d.material(trunk, "bark", roughness=0.94, color=build_bark_color_fn("#422b1d", "#724b2e", 0.05, seed=seed))
            return trunk

    def _crown(name, lod):
        tiers = (
            [(3.0, 2.8, 2.1), (4.6, 2.5, 2.0), (6.2, 2.1, 1.9), (7.8, 1.7, 1.8), (9.3, 1.2, 1.7), (10.7, 0.75, 1.4)]
            if lod == 0
            else [(3.2, 3.0, 2.5), (5.5, 2.4, 2.4), (7.8, 1.7, 2.2), (10.0, 0.95, 1.9)]
            if lod == 1
            else [(3.2, 3.7, 4.0), (6.8, 2.6, 3.6), (9.8, 1.4, 2.7)]
        )
        cores = []
        z0 = tiers[0][0]
        for k, (tz, w, h) in enumerate(tiers):
            with s3d.facets(6 if lod == 0 else 5, smooth=False):
                c = s3d.cone(f"{name}_t{k}", w, h, d2=w * 0.14)
                s3d.displace(c, 0.28 if lod < 2 else 0.16, max(0.75, w * 0.35), seed=seed + k, step=1.7 if lod == 0 else 2.5)
                s3d.smooth(c, 50)
                cores.append(s3d.at(c, z=tz))
        core_merged = s3d.merge(*cores)
        if lod <= 1:
            needles = _outward_tufts(f"{name}_nd", core_merged, n_sites=92 if lod == 0 else 40, leaf_len=1.50 if lod == 0 else 1.70, leaf_wid=0.80 if lod == 0 else 1.00, blades=3 if lod == 0 else 2, lean=56, seed=seed + 70 + lod, droop_z=-0.30)
            crown, z_off = s3d.merge(needles, core_merged), 0.0
        else:
            crown, z_off = core_merged, z0
        crown.name = name
        s3d.material(crown, "leaf", roughness=0.92, color=build_canopy_color_fn("#1d451e", "#2b5e27", "#427d34", 2.8, 12.6, seed=seed + 9, z_world_offset=z_off))
        return crown

    t0 = _trunk("LOD0_trunk", 5, True); c0 = _crown("LOD0_crown", 0)
    t1 = _trunk("LOD1_trunk", 4, False); c1 = _crown("LOD1_crown", 1)
    t2 = _trunk("LOD2_trunk", 4, False); c2 = _crown("LOD2_crown", 2)
    return s3d.group("PineTree", t0, c0, t1, c1, t2, c2)


def build_birch(seed: int = 401):
    """Multi-stem Silver Birch with lenticel white bark and airy bright green canopy (~5.8m x 9.6m)."""
    init_sand3d_meters()

    def _trunk(name, facets, step, levels, twin):
        with s3d.facets(facets, smooth=True):
            axes = s3d.branches(
                length=4.7, d=0.28, levels=levels, children=2 if levels >= 2 else 3, attach=(0.52, 0.92),
                angle=32, azimuth=137.508, length_ratio=0.62, diameter_ratio=0.54, tip_ratio=0.22,
                wander=10, droop=-4, seed=seed, step=step,
            )
            wires = [s3d.wire(f"{name}_ax{i}", ax.path, ax.d, tip=("flat", "sharp")) for i, ax in enumerate(axes)]
            if twin:
                wires.append(s3d.wire(f"{name}_s2", [(0.12, -0.08, 0.0), (0.35, -0.22, 2.4), (0.72, -0.35, 5.2), (1.05, -0.45, 7.2)], [(0.0, 0.22), (0.6, 0.13), (1.0, 0.05)], tip=("flat", "sharp")))
            trunk = wires[0] if len(wires) == 1 else s3d.merge(*wires)
            trunk.name = name
            s3d.material(trunk, "bark", roughness=0.92, color=build_birch_bark_color_fn(seed=seed))
            return trunk, axes

    def _crown(name, axes, lod):
        blobs = []
        z0 = 4.9
        cf = 7 if lod == 0 else 6 if lod == 1 else 5
        blobs.append(_lobe(f"{name}_b0", 2.8, 2.6, 2.5, -0.1, 0.0, z0, 0.24 if lod < 2 else 0.12, seed + 1, cf))
        offsets = [(1.05, -0.45, 6.2, 2.5), (-0.95, 0.55, 5.4, 2.4), (0.25, 0.85, 6.9, 2.2), (-0.55, -0.75, 6.1, 2.1)]
        for k, (ox, oy, oz, w) in enumerate(offsets[: (4 if lod == 0 else 3 if lod == 1 else 2)]):
            blobs.append(_lobe(f"{name}_b{k+1}", w, w * 0.92, w * 0.88, ox, oy, oz, 0.18 if lod == 0 else 0.08, seed + 10 + k, 6 if lod == 0 else 5))
        core = s3d.merge(*blobs)
        if lod <= 1:
            sprays = _outward_tufts(f"{name}_sp", core, n_sites=64 if lod == 0 else 28, leaf_len=1.25 if lod == 0 else 1.45, leaf_wid=0.95 if lod == 0 else 1.15, blades=3 if lod == 0 else 2, lean=56, seed=seed + 60 + lod, droop_z=0.02)
            crown, z_off = s3d.merge(sprays, core), 0.0
        else:
            crown, z_off = core, z0
        crown.name = name
        s3d.material(crown, "leaf", roughness=0.92, color=build_canopy_color_fn("#2b5c1c", "#4a9028", "#74be3d", 4.0, 9.5, seed=seed + 4, z_world_offset=z_off))
        return crown

    t0, a0 = _trunk("LOD0_trunk", 5, 2.4, 2, True); c0 = _crown("LOD0_crown", a0, 0)
    t1, a1 = _trunk("LOD1_trunk", 4, 2.8, 1, True); c1 = _crown("LOD1_crown", a1, 1)
    t2, a2 = _trunk("LOD2_trunk", 4, 3.8, 1, False); c2 = _crown("LOD2_crown", a2, 2)
    return s3d.group("BirchTree", t0, c0, t1, c1, t2, c2)


def build_acacia(seed: int = 501):
    """Flat-topped savannah/Mediterranean Acacia umbrella (~12.2m x 7.5m)."""
    init_sand3d_meters()

    def _trunk(name, facets, step, levels):
        with s3d.facets(facets, smooth=True):
            axes = s3d.branches(
                length=3.4, d=0.66, levels=levels, children=3 if levels >= 2 else 3, attach=(0.42, 0.94),
                angle=56, azimuth=137.508, length_ratio=0.72, diameter_ratio=0.52, tip_ratio=0.22,
                wander=12, droop=-10, seed=seed, step=step,
            )
            wires = [s3d.wire(f"{name}_ax{i}", ax.path, ax.d, tip=("flat", "sharp")) for i, ax in enumerate(axes)]
            trunk = wires[0] if len(wires) == 1 else s3d.merge(*wires)
            trunk.name = name
            s3d.material(trunk, "bark", roughness=0.94, color=build_bark_color_fn("#4a3625", "#765a40", 0.06, seed=seed))
            return trunk, axes

    def _crown(name, axes, lod):
        blobs = []
        z0 = 5.0
        cf = 7 if lod == 0 else 6 if lod == 1 else 5
        # Wide flat umbrella decks matching Acacia silhouette with soft curved undersides
        blobs.append(_lobe(f"{name}_u0", 6.1, 5.7, 1.85, 0.0, 0.0, z0, 0.26 if lod < 2 else 0.12, seed + 1, cf))
        decks = [(2.6, 1.4, 5.2, 4.6, 1.65), (-2.5, 1.6, 5.3, 4.4, 1.65), (0.3, -2.6, 4.9, 4.5, 1.60), (-1.4, -2.0, 5.5, 3.8, 1.50)]
        for k, (dx, dy, dz, w, h) in enumerate(decks[: (4 if lod == 0 else 3 if lod == 1 else 2)]):
            blobs.append(_lobe(f"{name}_u{k+1}", w, w * 0.92, h, dx, dy, dz, 0.20 if lod == 0 else 0.0, seed + 15 + k, 6 if lod == 0 else 5))
        core = s3d.merge(*blobs)
        if lod <= 1:
            sprays = _outward_tufts(f"{name}_sp", core, n_sites=84 if lod == 0 else 36, leaf_len=1.42 if lod == 0 else 1.68, leaf_wid=1.15 if lod == 0 else 1.38, blades=3 if lod == 0 else 2, lean=64, seed=seed + 65 + lod, droop_z=-0.02, min_normal_z=-0.50)
            crown, z_off = s3d.merge(sprays, core), 0.0
        else:
            crown, z_off = core, z0
        crown.name = name
        s3d.material(crown, "leaf", roughness=0.92, color=build_canopy_color_fn("#264f18", "#447824", "#689d35", 4.4, 7.2, seed=seed + 5, z_world_offset=z_off))
        return crown

    t0, a0 = _trunk("LOD0_trunk", 5, 2.2, 2); c0 = _crown("LOD0_crown", a0, 0)
    t1, a1 = _trunk("LOD1_trunk", 4, 2.7, 1); c1 = _crown("LOD1_crown", a1, 1)
    t2, a2 = _trunk("LOD2_trunk", 4, 3.6, 1); c2 = _crown("LOD2_crown", a2, 2)
    return s3d.group("AcaciaTree", t0, c0, t1, c1, t2, c2)


def build_cypress(seed: int = 601):
    """Tall narrow columnar Mediterranean Cypress spire (~3.1m x 13.0m)."""
    init_sand3d_meters()

    def _trunk(name, facets):
        with s3d.facets(facets, smooth=True):
            pts = [(0.0, 0.0, 0.0), (0.04, -0.02, 4.2), (-0.03, 0.03, 8.6), (0.0, 0.0, 12.6)]
            trunk = s3d.wire(name, pts, [(0.0, 0.34), (0.35, 0.24), (0.75, 0.12), (1.0, 0.04)], tip=("flat", "sharp"))
            trunk.name = name
            s3d.material(trunk, "bark", roughness=0.94, color=build_bark_color_fn("#3c2b20", "#5d4332", 0.05, seed=seed))
            return trunk

    def _crown(name, lod):
        stacks = (
            [(1.6, 1.75, 3.2), (3.4, 2.05, 3.2), (5.4, 1.85, 3.2), (7.4, 1.50, 3.0), (9.4, 1.05, 2.8), (11.2, 0.65, 2.2)]
            if lod == 0
            else [(1.7, 1.95, 4.2), (4.7, 2.05, 4.2), (7.9, 1.45, 3.8), (10.7, 0.75, 2.6)]
            if lod == 1
            else [(1.8, 2.10, 5.4), (5.8, 1.80, 5.0), (9.6, 0.90, 3.6)]
        )
        cores = []
        z0 = stacks[0][0]
        for k, (sz, w, h) in enumerate(stacks):
            with s3d.facets(6 if lod == 0 else 5, smooth=False):
                c = s3d.cone(f"{name}_s{k}", w, h, d2=w * 0.42)
                s3d.displace(c, 0.18 if lod < 2 else 0.10, max(0.55, w * 0.45), seed=seed + k, step=1.4 if lod == 0 else 2.1)
                s3d.smooth(c, 75)
                cores.append(s3d.at(c, x=math.sin(k * 2.1 + seed) * 0.10, y=math.cos(k * 1.7 + seed) * 0.10, z=sz))
        core_merged = s3d.merge(*cores)
        if lod <= 1:
            sprays = _outward_tufts(f"{name}_sp", core_merged, n_sites=54 if lod == 0 else 26, leaf_len=1.05 if lod == 0 else 1.25, leaf_wid=0.55 if lod == 0 else 0.72, blades=2, lean=20, seed=seed + 75 + lod, droop_z=0.72)
            crown, z_off = s3d.merge(sprays, core_merged), 0.0
        else:
            crown, z_off = core_merged, z0
        crown.name = name
        s3d.material(crown, "leaf", roughness=0.92, color=build_canopy_color_fn("#193b1a", "#265423", "#3a7230", 1.8, 13.0, seed=seed + 8, z_world_offset=z_off))
        return crown

    t0 = _trunk("LOD0_trunk", 5); c0 = _crown("LOD0_crown", 0)
    t1 = _trunk("LOD1_trunk", 4); c1 = _crown("LOD1_crown", 1)
    t2 = _trunk("LOD2_trunk", 4); c2 = _crown("LOD2_crown", 2)
    return s3d.group("CypressTree", t0, c0, t1, c1, t2, c2)


# ---------------------------------------------------------------------------
# Understory Vegetation (shrub_01, shrub_02, fern_02, grass_medium_01)
# ---------------------------------------------------------------------------


def build_shrub_01(seed: int = 701):
    init_sand3d_meters()
    with s3d.facets(5, smooth=False):
        core = s3d.at(s3d.dome("sh_core", 1.15, 0.72), z=0.0)
        s3d.displace(core, 0.10, 0.45, seed=seed, step=0.65)
        sites = s3d.Frames([f for f in s3d.scatter(34, core, seed=seed + 1) if f.origin.z > 0.18 and f.normal.z > 0.0])
    sprays = s3d.tufts("shrub_01", sites, height=0.54, width=0.34, blades=3, lean=54, seed=seed + 2)
    ob = s3d.merge(sprays, core)
    ob.name = "shrub_01"
    s3d.material(ob, "leaf", roughness=0.90, color=build_canopy_color_fn("#245218", "#3d7a22", "#5ea432", 0.0, 1.15, seed=seed + 3))
    return s3d.group("Shrub01", ob)


def build_shrub_02(seed: int = 711):
    init_sand3d_meters()
    with s3d.facets(5, smooth=False):
        c1 = s3d.at(s3d.dome("s2a", 1.45, 0.85), x=-0.12, y=0.05, z=0.0)
        c2 = s3d.at(s3d.dome("s2b", 1.05, 0.72), x=0.36, y=-0.15, z=0.0)
        core = s3d.merge(c1, c2)
        s3d.displace(core, 0.11, 0.50, seed=seed, step=0.68)
        sites = s3d.Frames([f for f in s3d.scatter(38, core, seed=seed + 1) if f.origin.z > 0.18 and f.normal.z > 0.0])
    sprays = s3d.tufts("shrub_02", sites, height=0.62, width=0.38, blades=3, lean=58, seed=seed + 2)
    ob = s3d.merge(sprays, core)
    ob.name = "shrub_02"
    s3d.material(ob, "leaf", roughness=0.90, color=build_canopy_color_fn("#26561b", "#458325", "#6aa836", 0.0, 1.35, seed=seed + 3))
    return s3d.group("Shrub02", ob)


def build_fern_02(seed: int = 721):
    init_sand3d_meters()
    with s3d.facets(6, smooth=False):
        pad = s3d.cone("fern_base", 0.36, 0.06, d2=0.05)
    sites = s3d.Frames([f for f in s3d.scatter(24, pad, seed=seed) if f.normal.z > 0.25])
    fronds = s3d.tufts(
        "fern_02",
        sites,
        height=lambda x, y, z, n: 0.48 + 0.30 * np.hypot(x, y),
        width=0.20,
        blades=2,
        lean=58,
        shape="blade",
        seed=seed + 2,
    )
    fronds.name = "fern_02"
    s3d.material(fronds, "leaf", roughness=0.88, color=build_canopy_color_fn("#225617", "#3f8624", "#65b035", 0.0, 0.72, seed=seed + 3))
    return s3d.group("Fern02", fronds)


def build_grass_medium_01(seed: int = 731):
    """Ultra-lightweight (~24-36 tris) wild embankment grass clump."""
    init_sand3d_meters()
    with s3d.facets(6, smooth=False):
        pad = s3d.cone("grass_base", 0.26, 0.06, d2=0.04)
    sites = s3d.Frames([f for f in s3d.scatter(14, pad, seed=seed) if f.normal.z > 0.25])
    tuft = s3d.tufts(
        "grass_medium_01",
        sites,
        height=lambda x, y, z, n: 0.52 + 0.26 * np.abs(s3d.noise(x * 4, y * 4, z, seed=seed)),
        width=0.11,
        blades=2,
        lean=28,
        shape="blade",
        seed=seed + 2,
    )
    tuft.name = "grass_medium_01"
    s3d.material(tuft, "leaf", roughness=0.88, color=build_canopy_color_fn("#2c5f18", "#4f8d26", "#7cb238", 0.0, 0.68, seed=seed + 4))
    return s3d.group("GrassMedium01", tuft)


# ---------------------------------------------------------------------------
# Terrain & Motorsport Environment Props
# ---------------------------------------------------------------------------


def _build_granite_rock(name: str, rad_layers, seed: int, dark_hex: str, light_hex: str):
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

    dark, light, moss = _hex(dark_hex), _hex(light_hex), _hex("#3b5524")

    def r_col(x, y, z, n):
        strata = 0.5 + 0.5 * s3d.noise(x * 2.2, y * 2.2, z * 4.5, seed=seed)
        base = dark * (1.0 - strata[:, None]) + light * strata[:, None]
        mw = np.clip((n[2] - 0.58) * 1.35, 0.0, 0.42)[:, None]
        return np.clip(base * (1.0 - mw) + moss * mw, 0.08, 0.85)

    rock.name = name
    s3d.material(rock, "rock", roughness=0.92, color=r_col)
    return s3d.group(name, rock)


def build_rock_01():
    return _build_granite_rock("rock_01", [(0.0, 1.18, 7), (0.34, 1.04, 7), (0.68, 0.72, 5), (0.94, 0.36, 4)], 801, "#4b4945", "#7a766e")


def build_rock_02():
    return _build_granite_rock("rock_02", [(0.0, 1.35, 8), (0.28, 1.15, 7), (0.56, 0.85, 5), (0.78, 0.42, 4)], 817, "#454842", "#70746a")


def build_track_barrier():
    """Tecpro / FIA modular motorsport safety barrier (3.0m x 0.70m x 0.96m, alternating red/white)."""
    init_sand3d_meters()
    red = _hex("#c02227")
    white = _hex("#e8eaee")
    parts = []
    for seg, sx in enumerate([-1.0, 0.0, 1.0]):
        pts = [
            (sx - 0.49, -0.35, 0.0), (sx + 0.49, -0.35, 0.0), (sx + 0.49, 0.35, 0.0), (sx - 0.49, 0.35, 0.0),
            (sx - 0.49, -0.28, 0.86), (sx + 0.49, -0.28, 0.86), (sx + 0.49, 0.28, 0.86), (sx - 0.49, 0.28, 0.86),
            (sx - 0.47, -0.22, 0.95), (sx + 0.47, -0.22, 0.95), (sx + 0.47, 0.22, 0.95), (sx - 0.47, 0.22, 0.95),
        ]
        with s3d.facets(4, smooth=False):
            parts.append(s3d.hull(f"bar_seg{seg}", pts))
    b = s3d.merge(*parts)
    b.name = "track_barrier"

    def bar_col(x, y, z, n):
        is_mid = np.abs(x) < 0.505
        col = np.where(is_mid[:, None], white, red)
        shade = 0.86 + 0.14 * np.clip(n[2] * 0.5 + 0.5, 0.0, 1.0)
        return np.clip(col * shade[:, None], 0.04, 0.95)

    s3d.material(b, "plastic", roughness=0.58, color=bar_col)
    return s3d.group("TrackBarrier", b)


def build_marshal_booth():
    """Compact motorsport corner marshal flagging booth (~2.2m x 1.8m x 2.75m, single draw call)."""
    init_sand3d_meters()
    concrete = _hex("#6e7278")
    body = _hex("#d8dbe0")
    trim = _hex("#cf3b1e")
    dark_glass = _hex("#1b2633")
    with s3d.facets(4, smooth=False):
        plinth = s3d.at(s3d.box("mb_plinth", 2.2, 1.8, 0.16), z=0.0)
        cabin = s3d.at(s3d.box("mb_cabin", 1.85, 1.45, 2.25), z=0.16)
        visor = s3d.at(s3d.box("mb_visor", 2.25, 1.85, 0.16), z=2.40)
        stripe = s3d.at(s3d.box("mb_stripe", 1.92, 1.52, 0.18), z=2.18)
        win = s3d.at(s3d.box("mb_win", 1.90, 0.95, 0.85), y=0.0, z=1.22)
    booth = s3d.merge(plinth, cabin, visor, stripe, win)
    booth.name = "marshal_booth"

    def booth_col(x, y, z, n):
        col = np.broadcast_to(body, (len(x), 3)).copy()
        col[z < 0.18] = concrete
        col[z > 2.16] = trim
        is_win = (z >= 1.20) & (z <= 2.08) & ((np.abs(x) > 0.91) | (np.abs(y) < 0.49))
        col[is_win] = dark_glass
        return col

    s3d.material(booth, "painted_metal", roughness=0.65, color=booth_col)
    return s3d.group("MarshalBooth", booth)


def build_grandstand_prop():
    """Compact paddock hospitality / spectator shelter awning (~5.6m x 3.1m x 3.7m, single draw call)."""
    init_sand3d_meters()
    concrete = _hex("#767b82")
    steel = _hex("#2d343e")
    awning = _hex("#c62c2b")
    bench = _hex("#b8c0c8")
    objs = []
    with s3d.facets(4, smooth=False):
        objs.append(s3d.at(s3d.box("gs_deck", 5.4, 2.8, 0.22), z=0.0))
        objs.append(s3d.at(s3d.box("gs_t1", 5.0, 0.72, 0.42), y=-0.45, z=0.22))
        objs.append(s3d.at(s3d.box("gs_t2", 5.0, 0.72, 0.84), y=0.45, z=0.22))
        objs.append(s3d.at(s3d.box("gs_roof", 5.6, 3.1, 0.16), z=3.45))
        objs.append(s3d.at(s3d.box("gs_fascia", 5.64, 3.14, 0.24), z=3.36))
        for px in (-2.5, 0.0, 2.5):
            for py in (-1.25, 1.25):
                objs.append(s3d.at(s3d.box(f"gs_p_{px}_{py}", 0.12, 0.12, 3.25), x=px, y=py, z=0.22))
    gs = s3d.merge(*objs)
    gs.name = "grandstand_prop"

    def gs_col(x, y, z, n):
        col = np.broadcast_to(steel, (len(x), 3)).copy()
        col[z < 0.24] = concrete
        is_bench = (z >= 0.24) & (z <= 1.08) & (np.abs(y) < 0.85) & (np.abs(x) < 2.52)
        col[is_bench] = bench
        col[(z >= 3.34) & (z <= 3.60)] = awning
        col[z > 3.60] = concrete
        return col

    s3d.material(gs, "painted_metal", roughness=0.62, color=gs_col)
    return s3d.group("GrandstandProp", gs)


# ---------------------------------------------------------------------------
# 3x2 Orthographic RGBA Tree Impostor Atlas + Preview Lineup
# ---------------------------------------------------------------------------


def render_impostor_atlas_and_lineup(tree_specs: list[dict]):
    """Render 3x2 orthographic RGBA tree_impostor_atlas.png matching forestEnvironment.js UV layout."""
    import bpy

    # Three.js flips PNG Y -> vRow=0 (oak,maple,pine) sits at TOP half of PNG; vRow=1 (birch,acacia,cypress) at BOTTOM half.
    # Placing each tree in a virtual orthographic 3x2 grid in world X-Z space lets 1 crisp EEVEE pass render all 6 cells!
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

    sun_data = bpy.data.lights.new(name="AtlasSun", type="SUN")
    sun_data.energy = 3.2
    sun = bpy.data.objects.new(name="AtlasSun", object_data=sun_data)
    sun.rotation_euler = (math.radians(38), 0.0, math.radians(-30))
    scene.collection.objects.link(sun)

    world = bpy.data.worlds.new("AtlasWorld")
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs[0].default_value = (0.36, 0.42, 0.36, 1.0)
        bg.inputs[1].default_value = 0.85
    scene.world = world

    # Cell slot size in normalized camera meters (height=2 cells -> ortho_scale = 3.0 -> cell=1.0m width x 1.0m height? Wait: 768/512 = 1.5!)
    # With ortho_scale = 3.0 (horizontal span across 3 columns = 3.0 -> 1.0 per col; vertical span = 3.0 * 512/768 = 2.0 -> 1.0 per row!)
    for sp_idx, spec in enumerate(tree_specs):
        col = sp_idx % 3
        row = sp_idx // 3
        span = spec["impostorSpan"]
        s_norm = 0.96 / max(0.1, span)  # tiny safety pad inside 1.0x1.0 cell
        cx = (col - 1.0) * 1.0  # cols 0,1,2 -> x = -1.0, 0.0, +1.0
        cz = 0.5 if row == 0 else -0.5  # row 0 top [+0.0..+1.0], row 1 bottom [-1.0..0.0]

        before = set(bpy.data.objects)
        bpy.ops.import_scene.gltf(filepath=spec["path"])
        added = [o for o in bpy.data.objects if o not in before]
        for o in added:
            if o.type == "MESH":
                # Keep only LOD0 meshes in impostor atlas
                if not o.name.startswith("LOD0_"):
                    o.hide_render = True
                    continue
                if o.data:
                    for mat in o.data.materials:
                        if mat and mat.use_nodes:
                            for node in mat.node_tree.nodes:
                                if node.type == "BSDF_PRINCIPLED":
                                    if "Specular IOR Level" in node.inputs:
                                        node.inputs["Specular IOR Level"].default_value = 0.05
                                    if "Roughness" in node.inputs:
                                        node.inputs["Roughness"].default_value = 0.92
            if o.parent is None:
                o.location = (cx, 0.0, cz - (0.48 if row == 0 else 0.48))
                # Wait: Wait! GLTF import puts Y-up -> Blender Z-up automatically, so o.location.z = bottom = cz - 0.5!
                o.location = (cx, 0.0, 0.01 if row == 0 else -0.99)
                o.scale = (s_norm, s_norm, s_norm)

    cam_data = bpy.data.cameras.new("AtlasCam")
    cam_data.type = "ORTHO"
    cam_data.ortho_scale = 3.0
    cam = bpy.data.objects.new("AtlasCam", cam_data)
    cam.location = (0.0, -25.0, 0.0)
    cam.rotation_euler = (math.radians(90.0), 0.0, 0.0)
    scene.collection.objects.link(cam)
    scene.camera = cam

    atlas_path = os.path.join(TREES_DIR, "tree_impostor_atlas.png")
    scene.render.filepath = atlas_path
    bpy.ops.render.render(write_still=True)

    # Also render a quick opaque daylight lineup sheet showing all 6 trees + plants + props
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    for eng in ("BLENDER_EEVEE", "BLENDER_EEVEE_NEXT", "CYCLES"):
        try:
            scene.render.engine = eng
            break
        except Exception:
            pass
    scene.render.resolution_x = 1600
    scene.render.resolution_y = 640
    scene.view_settings.view_transform = "Standard"

    bpy.ops.mesh.primitive_plane_add(size=180, location=(0, 0, 0))
    ground = bpy.context.active_object
    gm = bpy.data.materials.new("Ground")
    gm.use_nodes = True
    gm.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.20, 0.30, 0.14, 1.0)
    gm.node_tree.nodes["Principled BSDF"].inputs["Roughness"].default_value = 0.95
    ground.data.materials.append(gm)

    w2 = bpy.data.worlds.new("Sky2")
    w2.use_nodes = True
    w2.node_tree.nodes["Background"].inputs[0].default_value = (0.48, 0.62, 0.78, 1.0)
    w2.node_tree.nodes["Background"].inputs[1].default_value = 1.05
    scene.world = w2

    sun2_d = bpy.data.lights.new("Sun2", type="SUN")
    sun2_d.energy = 3.6
    sun2 = bpy.data.objects.new("Sun2", sun2_d)
    sun2.rotation_euler = (math.radians(46), math.radians(15), math.radians(-35))
    scene.collection.objects.link(sun2)

    all_paths = [spec["path"] for spec in tree_specs] + [
        os.path.join(TREES_DIR, "shrub_01.glb"),
        os.path.join(TREES_DIR, "shrub_02.glb"),
        os.path.join(TREES_DIR, "fern_02.glb"),
        os.path.join(TREES_DIR, "grass_medium_01.glb"),
        os.path.join(PROPS_DIR, "rock_01.glb"),
        os.path.join(PROPS_DIR, "rock_02.glb"),
        os.path.join(PROPS_DIR, "track_barrier.glb"),
        os.path.join(PROPS_DIR, "marshal_booth.glb"),
        os.path.join(PROPS_DIR, "grandstand_prop.glb"),
    ]
    xs = [-33, -23, -14, -6, 3, 12, 18.5, 21.5, 24.0, 26.0, 29.0, 32.5, 37.0, 42.0, 49.0]
    for path, px in zip(all_paths, xs):
        before = set(bpy.data.objects)
        bpy.ops.import_scene.gltf(filepath=path)
        for o in set(bpy.data.objects) - before:
            if o.type == "MESH" and ("LOD1_" in o.name or "LOD2_" in o.name):
                o.hide_render = True
            if o.parent is None:
                o.location = (px, 0.0, 0.0)

    cam2_d = bpy.data.cameras.new("Cam2")
    cam2_d.lens = 38
    cam2 = bpy.data.objects.new("Cam2", cam2_d)
    cam2.location = (8.0, -58.0, 10.5)
    cam2.rotation_euler = (math.radians(82.5), 0.0, 0.0)
    scene.collection.objects.link(cam2)
    scene.camera = cam2

    lineup_path = os.path.join(os.path.dirname(__file__), "stage4_lineup.png")
    scene.render.filepath = lineup_path
    bpy.ops.render.render(write_still=True)
    return atlas_path, lineup_path


def _export_and_inspect(root, out_path: str):
    s3d.export(root, out_path, colors="vertex")
    apply_draco_postpass(out_path, level=6)
    return inspect_glb(out_path)


def main():
    os.makedirs(TREES_DIR, exist_ok=True)
    os.makedirs(PROPS_DIR, exist_ok=True)

    tree_builders = [
        ("oak", build_oak),
        ("maple", build_maple),
        ("pine", build_pine),
        ("birch", build_birch),
        ("acacia", build_acacia),
        ("cypress", build_cypress),
    ]
    plant_builders = [
        ("shrub_01", build_shrub_01),
        ("shrub_02", build_shrub_02),
        ("fern_02", build_fern_02),
        ("grass_medium_01", build_grass_medium_01),
    ]
    prop_builders = [
        ("rock_01", build_rock_01),
        ("rock_02", build_rock_02),
        ("track_barrier", build_track_barrier),
        ("marshal_booth", build_marshal_booth),
        ("grandstand_prop", build_grandstand_prop),
    ]

    manifest = {"sand3d": True, "trees": {}, "plants": {}, "props": {}}
    atlas_specs = []
    report_rows = []

    for sp, fn in tree_builders:
        path = os.path.join(TREES_DIR, f"{sp}.glb")
        info = _export_and_inspect(fn(), path)
        lod_tris = {"lod0": 0, "lod1": 0, "lod2": 0}
        for m in info["meshes"]:
            nm = m["name"].lower()
            for idx in (0, 1, 2):
                if f"lod{idx}" in nm:
                    lod_tris[f"lod{idx}"] += m["tris"]
        span = round(max(info["width"], info["height"]) * 1.08, 2)
        manifest["trees"][sp] = {
            "width": info["width"],
            "height": info["height"],
            "kb": info["kb"],
            "tris": lod_tris,
            "impostorSpan": span,
        }
        atlas_specs.append({"species": sp, "path": path, "impostorSpan": span})
        report_rows.append((f"trees/{sp}.glb", info))

    for pid, fn in plant_builders:
        path = os.path.join(TREES_DIR, f"{pid}.glb")
        info = _export_and_inspect(fn(), path)
        manifest["plants"][pid] = {"height": info["height"], "kb": info["kb"], "tris": info["totalTris"]}
        report_rows.append((f"trees/{pid}.glb", info))

    for pr, fn in prop_builders:
        path = os.path.join(PROPS_DIR, f"{pr}.glb")
        info = _export_and_inspect(fn(), path)
        manifest["props"][pr] = {"width": info["width"], "height": info["height"], "kb": info["kb"], "tris": info["totalTris"]}
        report_rows.append((f"props/{pr}.glb", info))

    atlas_path, lineup_path = render_impostor_atlas_and_lineup(atlas_specs)
    atlas_kb = round(os.path.getsize(atlas_path) / 1024, 2)
    manifest["impostorAtlas"] = {"file": "tree_impostor_atlas.png", "kb": atlas_kb, "layout": "3x2"}

    manifest_path = os.path.join(TREES_DIR, "manifest.json")
    with open(manifest_path, "w", encoding="utf-8") as f:
        json.dump(manifest, f, indent=2)

    print("\n=== SAND3D ASSET EXPORT SUMMARY ===")
    total_kb = atlas_kb
    for label, info in report_rows:
        total_kb += info["kb"]
        print(f"  {label:28s}  {info['kb']:6.2f} KB   tris={info['totalTris']:5d}   minY={info['minY']:+.3f}   size={info['width']}x{info['height']}m")
    print(f"  {'trees/tree_impostor_atlas.png':28s}  {atlas_kb:6.2f} KB")
    print(f"TOTAL BUNDLE SIZE: {round(total_kb, 2)} KB")
    print(f"LINEUP RENDER: {lineup_path}")


if __name__ == "__main__":
    main()
