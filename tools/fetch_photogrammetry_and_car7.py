"""Fetch verified CC0 Poly Haven photogrammetry models/textures and CC-BY 4.0 Porsche 992 GT3 R source."""

from __future__ import annotations

import json
import os
import urllib.request

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
STAGE_DIR = r"C:\Users\kadali bharat\.gemini\antigravity\scratch\photogrammetry_src"
os.makedirs(STAGE_DIR, exist_ok=True)


def download(url: str, dest: str):
    if os.path.exists(dest) and os.path.getsize(dest) > 1024:
        print("CACHED:", dest, os.path.getsize(dest))
        return
    print("DOWNLOADING:", url)
    req = urllib.request.Request(url, headers={"User-Agent": "ApexRacing3D/1.0"})
    with urllib.request.urlopen(req, timeout=60) as r, open(dest, "wb") as f:
        while True:
            chunk = r.read(65536)
            if not chunk:
                break
            f.write(chunk)
    print("SAVED:", dest, os.path.getsize(dest))


def fetch_json(url: str):
    req = urllib.request.Request(url, headers={"User-Agent": "ApexRacing3D/1.0"})
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.loads(r.read().decode("utf-8"))


def fetch_polyhaven_gltf_1k(asset_id: str):
    files = fetch_json(f"https://api.polyhaven.com/files/{asset_id}")
    gltf_entry = files["gltf"]["1k"]["gltf"]
    sub_dir = os.path.join(STAGE_DIR, asset_id)
    os.makedirs(sub_dir, exist_ok=True)
    main_path = os.path.join(sub_dir, f"{asset_id}_1k.gltf")
    download(gltf_entry["url"], main_path)
    for rel_path, info in gltf_entry.get("include", {}).items():
        target = os.path.join(sub_dir, rel_path.replace("/", os.sep))
        os.makedirs(os.path.dirname(target), exist_ok=True)
        download(info["url"], target)
    return main_path


def fetch_polyhaven_tex_disp_1k(asset_id: str, out_name: str):
    files = fetch_json(f"https://api.polyhaven.com/files/{asset_id}")
    disp = files.get("Displacement", {}).get("1k", {})
    # Prefer jpg -> png -> exr
    fmt = "jpg" if "jpg" in disp else ("png" if "png" in disp else next(iter(disp.keys())))
    url = disp[fmt]["url"]
    dest = os.path.join(STAGE_DIR, f"{out_name}.{fmt}")
    download(url, dest)
    return dest


def main():
    # 1. CC-BY 4.0 2024 Porsche 992 GT3 R (Dave via pissang/mutracer-assets)
    porsche_dir = os.path.join(STAGE_DIR, "porsche-992-gt3-r")
    os.makedirs(porsche_dir, exist_ok=True)
    download(
        "https://raw.githubusercontent.com/pissang/mutracer-assets/main/assets/porsche-992-gt3-r/attribution.json",
        os.path.join(porsche_dir, "attribution.json"),
    )
    download(
        "https://raw.githubusercontent.com/pissang/mutracer-assets/main/assets/porsche-992-gt3-r/model.glb",
        os.path.join(porsche_dir, "model.glb"),
    )

    # 2. CC0 Photogrammetry scanned environment models (Poly Haven)
    for mod_id in ("concrete_road_barrier", "namaqualand_boulder_02", "boulder_01"):
        fetch_polyhaven_gltf_1k(mod_id)

    # 3. CC0 Photogrammetry height/displacement maps for POM shaders
    fetch_polyhaven_tex_disp_1k("asphalt_track", "asphalt_track_disp_1k")
    fetch_polyhaven_tex_disp_1k("chipped_concrete", "concrete_barrier_disp_1k")
    fetch_polyhaven_tex_disp_1k("aerial_grass_rock", "aerial_grass_rock_disp_1k")
    print("ALL_FETCHED_OK")


if __name__ == "__main__":
    main()
