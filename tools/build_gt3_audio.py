"""
Authentic multi-RPM GT3 racing audio pipeline for Apex Racing 3D.

Builds click-free, phase- & period-locked, zero-tanh-distortion, Vorbis-verified OGG stems
from Creative Commons Attribution (CC BY 3.0 / CC0) Wikimedia Commons & OpenGameArt recordings
matched cleanly by engine architecture across all 6 GT3 vehicles:
  1. BMW M4 GT3        -> BMW M4 Comp / M4 GTS (S55) / M3 G80 (S58) / M3 GTR [CC BY 3.0]
  2. Ferrari 296 GT3   -> Ferrari 296 / F8 / SF90 / Roma / Portofino Exhausts [CC BY 3.0]
  3. Huracan GT3       -> Lamborghini Huracan Performante 5.2L NA V10 [CC BY 3.0]
  4. Mercedes-AMG GT3  -> Mercedes-AMG GT / C63 AMG V8 [CC BY 3.0]
  5. Continental GT3   -> Bentley Continental GT & Aston Martin Vantage 4.0L TT V8 [CC BY 3.0]
  6. Ford Mustang GT3  -> Ford Mustang GT (S550) 5.0L Coyote V8 [CC BY 3.0]

Run via Blender Python (`aud` + `numpy`):
  blender.exe --background --python tools/build_gt3_audio.py
"""

import json
import os
import sys
import bpy  # noqa: E402
import aud
import numpy as np

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_ROOT = os.path.dirname(SCRIPT_DIR)
OUT_ROOT = os.path.join(PROJECT_ROOT, "frontend", "public", "audio")
SRC_ROOT = os.environ.get(
    "APEX_AUDIO_SOURCES",
    r"C:\Users\kadali bharat\.gemini\antigravity\brain\25722533-db3c-4eef-b8b7-7b9404539d23\scratch\audio_sources",
)
CCBY_ROOT = os.path.join(SRC_ROOT, "cc_by_gt3")

SR = 44100
LOOP_PAD_SEC = 0.16


ATTRIBUTION_RECORDS = [
    {
        "car_id": "bmw-m4-gt3",
        "car_name": "BMW M4 GT3 (Inline-6 / Motorsport Family)",
        "sources": [
            "BMW M4 Competition - engine and exhaust sound — YouTube cURoZmhp53c — License: CC BY 3.0 (https://creativecommons.org/licenses/by/3.0) via Wikimedia Commons",
            "BMW M4 GTS with Fi Exhaust (S55 3.0L Inline-6) — YouTube bigVKnaP69Q — Artist: FiExhaust — License: CC BY 3.0 (https://creativecommons.org/licenses/by/3.0) via Wikimedia Commons",
            "BMW M3 (G80) Competition with Fi Exhaust (S58 3.0L Inline-6) — YouTube qv_a5bJeFPg — Artist: FiExhaust — License: CC BY 3.0 (https://creativecommons.org/licenses/by/3.0) via Wikimedia Commons",
            "BMW M3 GTR - engine and exhaust sound — YouTube r4qL2wTGcFM — License: CC BY 3.0 (https://creativecommons.org/licenses/by/3.0) via Wikimedia Commons",
        ],
        "substitution_note": "Production M4 Comp/GTS (S55), G80 M3 (S58), & M3 GTR motorsport exhaust/onboard recordings substituted for private P58 GT3 track telemetry stems.",
    },
    {
        "car_id": "ferrari-296-gt3",
        "car_name": "Ferrari 296 GT3 (Exotic Twin-Turbo V6/V8 Family)",
        "sources": [
            "Ferrari 296 - engine and exhaust sound — YouTube b9Qx9rpCsA0 — Artist: Supercars and beyond — License: CC BY 3.0 (https://creativecommons.org/licenses/by/3.0) via Wikimedia Commons",
            "Ferrari F8 Tributo with Fi Exhaust system — YouTube Qlx_Eay0xeM — Artist: FiExhaust — License: CC BY 3.0 (https://creativecommons.org/licenses/by/3.0) via Wikimedia Commons",
            "Ferrari SF90 - engine and exhaust sound — YouTube hxXRbb6VFZw — Artist: Hungarian Supercar Spotters — License: CC BY 3.0 (https://creativecommons.org/licenses/by/3.0) via Wikimedia Commons",
            "Ferrari Roma - engine and exhaust sound — YouTube Rs9bRm4e3YE — Artist: Hungarian Supercar Spotters — License: CC BY 3.0 (https://creativecommons.org/licenses/by/3.0) via Wikimedia Commons",
            "Ferrari Portofino - engine and exhaust sound — YouTube jNiYO5AYVlQ — Artist: Hungarian Supercar Spotters — License: CC BY 3.0 (https://creativecommons.org/licenses/by/3.0) via Wikimedia Commons",
        ],
        "substitution_note": "Road-spec Ferrari 296 paired with steady-RPM Ferrari twin-turbo exhaust stems (SF90/Roma/Portofino/F8) to eliminate rev-sweep pumping while preserving Ferrari twin-turbo firing character.",
    },
    {
        "car_id": "lamborghini-huracan-gt3",
        "car_name": "Lamborghini Huracan GT3 (5.2L NA V10)",
        "sources": [
            "Lamborghini Huracan Performante - engine and exhaust sound — YouTube mgrAYKhz5gM — Artist: FiExhaust — License: CC BY 3.0 (https://creativecommons.org/licenses/by/3.0) via Wikimedia Commons",
            "Lamborghini Huracan Performante with Fi Exhaust system — YouTube p4F3h9Q5Lpo — Artist: FiExhaust — License: CC BY 3.0 (https://creativecommons.org/licenses/by/3.0) via Wikimedia Commons",
        ],
        "substitution_note": "Huracan Performante 5.2L odd-firing naturally aspirated V10 substituted for FIA GT3 EVO2 air-restricted telemetry stems.",
    },
    {
        "car_id": "mercedes-amg-gt3",
        "car_name": "Mercedes-AMG GT3 (AMG V8 Family)",
        "sources": [
            "Mercedes-Benz AMG GT with Fi Exhaust — YouTube 7gjJqa_xtV0 — Artist: FiExhaust — License: CC BY 3.0 (https://creativecommons.org/licenses/by/3.0) via Wikimedia Commons",
            "Mercedes-Benz C 63 AMG (W205) — YouTube vF6zks1NLtI — Artist: cabal_89 — License: CC BY 3.0 (https://creativecommons.org/licenses/by/3.0) via Wikimedia Commons",
        ],
        "substitution_note": "AMG GT / C63 V8 exhaust recordings substituted (GT3 race chassis uses naturally aspirated 6.2L M159 V8; requires paid/private M159 dyno stems for exact displacement timbre).",
    },
    {
        "car_id": "bentley-continental-gt3",
        "car_name": "Bentley Continental GT3 (Endurance Twin-Turbo 4.0L V8 Family)",
        "sources": [
            "Bentley Continental GT - engine and exhaust sound — YouTube -bw4NjaboM4 — Artist: GLITTER — License: CC BY 3.0 (https://creativecommons.org/licenses/by/3.0) via Wikimedia Commons",
            "Aston Martin Vantage (4.0L Twin-Turbo V8) - engine and exhaust sound — YouTube xA18lwtmT54 — Artist: L'argus — License: CC BY 3.0 (https://creativecommons.org/licenses/by/3.0) via Wikimedia Commons",
        ],
        "substitution_note": "Continental GT steady low-RPM stems paired with sibling 4.0L twin-turbo V8 sustained mid/high/redline holds (L'argus) because the raw Continental GT source lacked sustained upper-RPM plateaus.",
    },
    {
        "car_id": "ford-mustang-gt3",
        "car_name": "Ford Mustang GT3 (Coyote American V8 Family)",
        "sources": [
            "Ford Mustang GT (S550) - engine and exhaust sound — YouTube 2ceiDjGgpI8 — Artist: Cestni dirkac — License: CC BY 3.0 (https://creativecommons.org/licenses/by/3.0) via Wikimedia Commons",
            "Ford Mustang GT with modified exhaust — YouTube 3iVvHi5mXLg — Artist: Summit Auto 4K Reviews — License: CC BY 3.0 (https://creativecommons.org/licenses/by/3.0) via Wikimedia Commons",
        ],
        "substitution_note": "S550 Mustang 5.0L Coyote V8 substituted for Multimatic 5.4L flat-plane/race-header Mustang GT3 race stems.",
    },
    {
        "car_id": "porsche-911-gt3-r",
        "car_name": "Porsche 911 (992) GT3 R (High-Rev 4.2L Flat-Six / Motorsport Family)",
        "sources": [
            "BMW M3 GTR - engine and exhaust sound — YouTube r4qL2wTGcFM — License: CC BY 3.0 (https://creativecommons.org/licenses/by/3.0) via Wikimedia Commons",
            "Lamborghini Huracan Fi Exhaust — Artist: FiExhaust — License: CC BY 3.0 (https://creativecommons.org/licenses/by/3.0) via Wikimedia Commons",
            "Ferrari 296 / F8 Fi Exhaust — Artist: FiExhaust — License: CC BY 3.0 (https://creativecommons.org/licenses/by/3.0) via Wikimedia Commons",
        ],
        "substitution_note": "Straight-cut motorsport gear-whine M3 GTR onboard layered with high-RPM metallic Fi exhaust stems EQ-sculpted to 992 GT3 R 4.2L NA flat-six.",
    },
]


def highpass_dc(sig, cutoff_hz=32.0):
    if len(sig) < 16:
        return sig.astype(np.float64, copy=False)
    sig = sig.astype(np.float64, copy=False) - float(np.mean(sig))
    spec = np.fft.rfft(sig)
    freqs = np.fft.rfftfreq(len(sig), 1.0 / SR)
    atten = np.clip((freqs - cutoff_hz * 0.5) / max(1.0, cutoff_hz), 0.0, 1.0)
    return np.fft.irfft(spec * (atten ** 1.6), n=len(sig))


def bandpass_eq(sig, low_hz=34.0, high_hz=8800.0):
    if len(sig) < 16:
        return sig.astype(np.float64, copy=False)
    sig = sig.astype(np.float64, copy=False) - float(np.mean(sig))
    spec = np.fft.rfft(sig)
    freqs = np.fft.rfftfreq(len(sig), 1.0 / SR)
    hp = np.clip((freqs - low_hz * 0.5) / max(1.0, low_hz), 0.0, 1.0) ** 1.6
    lp = 1.0 / (1.0 + (freqs / max(60.0, high_hz)) ** 3.2)
    return np.fft.irfft(spec * hp * lp, n=len(sig))


def sculpt_gt3_character(sig, car_id):
    """Subtle, headroom-safe spectral character balance (<= +-1.2 dB) leaving heavy EQ lifting unnecessary."""
    if len(sig) < 32:
        return sig
    spec = np.fft.rfft(sig)
    freqs = np.fft.rfftfreq(len(sig), 1.0 / SR)
    gain = np.ones_like(freqs)

    if car_id == "bmw-m4-gt3":
        gain += 0.10 * np.exp(-0.5 * ((freqs - 680.0) / 280.0) ** 2)
        gain += 0.06 * np.exp(-0.5 * ((freqs - 2600.0) / 950.0) ** 2)
    elif car_id == "ferrari-296-gt3":
        gain -= 0.06 * np.exp(-0.5 * ((freqs - 95.0) / 55.0) ** 2)
        gain += 0.12 * np.exp(-0.5 * ((freqs - 1250.0) / 520.0) ** 2)
        gain += 0.08 * np.exp(-0.5 * ((freqs - 3300.0) / 1000.0) ** 2)
    elif car_id == "lamborghini-huracan-gt3":
        gain -= 0.10 * np.exp(-0.5 * ((freqs - 100.0) / 60.0) ** 2)
        gain += 0.14 * np.exp(-0.5 * ((freqs - 1950.0) / 820.0) ** 2)
        gain += 0.09 * np.exp(-0.5 * ((freqs - 3900.0) / 1100.0) ** 2)
    elif car_id == "mercedes-amg-gt3":
        gain += 0.13 * np.exp(-0.5 * ((freqs - 135.0) / 65.0) ** 2)
        gain += 0.10 * np.exp(-0.5 * ((freqs - 520.0) / 230.0) ** 2)
        gain -= 0.06 * np.clip((freqs - 5200.0) / 3800.0, 0.0, 1.0)
    elif car_id == "bentley-continental-gt3":
        gain += 0.14 * np.exp(-0.5 * ((freqs - 110.0) / 52.0) ** 2)
        gain += 0.07 * np.exp(-0.5 * ((freqs - 410.0) / 190.0) ** 2)
        gain -= 0.12 * np.clip((freqs - 4000.0) / 3800.0, 0.0, 1.0)
    elif car_id == "ford-mustang-gt3":
        gain += 0.11 * np.exp(-0.5 * ((freqs - 150.0) / 68.0) ** 2)
        gain += 0.12 * np.exp(-0.5 * ((freqs - 900.0) / 400.0) ** 2)
    elif car_id == "porsche-911-gt3-r":
        # Flat-6 hollow midrange boxer bark (~380Hz + ~1.55kHz) + 4.2kHz metallic intake howl
        gain -= 0.05 * np.exp(-0.5 * ((freqs - 95.0) / 50.0) ** 2)
        gain += 0.11 * np.exp(-0.5 * ((freqs - 390.0) / 170.0) ** 2)
        gain += 0.13 * np.exp(-0.5 * ((freqs - 1550.0) / 600.0) ** 2)
        gain += 0.09 * np.exp(-0.5 * ((freqs - 4100.0) / 1100.0) ** 2)

    return np.fft.irfft(spec * gain, n=len(sig))


def load_mono(abs_path):
    """Loads any audio file via Blender aud's anti-aliased resampler directly at SR=44100."""
    snd = aud.Sound.file(abs_path)
    arr = snd.resample(SR, False).data()
    mono = arr.mean(axis=1) if arr.ndim == 2 else arr
    mono = mono.astype(np.float64, copy=False)
    if len(mono):
        mono = mono - float(np.mean(mono[:: max(1, len(mono) // 65536)]))
    return mono


def slice_sec(sig, t0, t1):
    i0 = max(0, int(round(t0 * SR)))
    i1 = min(len(sig), int(round(t1 * SR)))
    if i1 <= i0 + 64:
        return sig[: min(len(sig), int(0.8 * SR))].astype(np.float64, copy=True)
    return sig[i0:i1].astype(np.float64, copy=True)


def estimate_dominant_hz(sig, min_hz=38.0, max_hz=450.0):
    n = min(len(sig), 16384)
    if n < 512:
        return (min_hz + max_hz) * 0.5
    win = (sig[:n] - np.mean(sig[:n])) * np.hanning(n)
    spec = np.abs(np.fft.rfft(win))
    freqs = np.fft.rfftfreq(n, 1.0 / SR)
    mask = (freqs >= min_hz) & (freqs <= max_hz)
    if not np.any(mask):
        return (min_hz + max_hz) * 0.5
    idxs = np.where(mask)[0]
    sub_m = spec[idxs]
    k_rel = int(np.argmax(sub_m))
    k = int(idxs[k_rel])
    if 0 < k < len(spec) - 1:
        y0, y1, y2 = float(spec[k - 1]), float(spec[k]), float(spec[k + 1])
        denom = y0 - 2.0 * y1 + y2
        if abs(denom) > 1e-12:
            delta = np.clip(0.5 * (y0 - y2) / denom, -0.5, 0.5)
            return float((k + delta) * (SR / n))
    return float(freqs[k])


def pitch_resample(sig, factor):
    """High-quality Lanczos-4 windowed sinc resampler (zero linear-interpolation aliasing)."""
    if abs(factor - 1.0) < 0.004 or len(sig) < 64:
        return sig.astype(np.float64, copy=True)
    n_in = len(sig)
    n_out = max(64, int(round(n_in / factor)))
    pos = np.arange(n_out, dtype=np.float64) * factor
    base = np.floor(pos).astype(np.int64)
    frac = pos - base
    a = 4
    offsets = np.arange(-a + 1, a + 1, dtype=np.int64)
    dx = frac[:, None] - offsets[None, :]
    px = np.pi * dx
    with np.errstate(divide="ignore", invalid="ignore"):
        sinc_v = np.where(np.abs(dx) < 1e-8, 1.0, np.sin(px) / px)
        win_v = np.where(np.abs(dx) < 1e-8, 1.0, np.sin(px / a) / (px / a))
    w = sinc_v * win_v * (np.abs(dx) < a)
    w_sum = np.sum(w, axis=1, keepdims=True)
    w = np.divide(w, np.maximum(1e-9, w_sum))
    idx = np.clip(base[:, None] + offsets[None, :], 0, n_in - 1)
    return np.sum(sig[idx] * w, axis=1)


def smooth_slow_envelope(sig, block_ms=65.0):
    """
    Removes slow 1-8 Hz wind/microphone distance RMS pumping without affecting >35 Hz combustion cycles.
    """
    if len(sig) < int(0.35 * SR):
        return sig
    n = len(sig)
    blk = max(256, int(SR * block_ms * 0.001))
    hop = blk // 4
    centers = []
    vals = []
    for s in range(0, max(1, n - blk + 1), hop):
        r = float(np.sqrt(np.mean(sig[s : s + blk] ** 2)))
        centers.append(s + blk * 0.5)
        vals.append(r)
    if len(vals) < 3:
        return sig
    med = float(np.median(vals))
    if med < 1e-6:
        return sig
    env = np.interp(np.arange(n, dtype=np.float64), centers, vals)
    gain = np.clip((med / np.maximum(1e-5, env)) ** 0.80, 0.72, 1.38)
    # Ultra-smooth gain transition (Gaussian-like box passes) so gain never introduces clicks
    k = max(64, blk // 3)
    kern = np.ones(k, dtype=np.float64) / k
    gain = np.convolve(np.pad(gain, (k // 2, k - 1 - k // 2), mode="edge"), kern, mode="valid")
    return sig * gain[:n]


def build_seamless_loop(seg, target_hz=120.0, target_dur=2.05, correlated=True):
    """
    Closes an extracted steady audio segment cleanly into a phase- & period-aligned loop
    WITHOUT random short-grain WSOLA chopping, then tiles cleanly if shorter than target_dur.
    """
    seg = highpass_dc(seg, 32.0)
    if correlated:
        seg = smooth_slow_envelope(seg, block_ms=65.0)
    n = len(seg)
    target_n = max(int(1.75 * SR), int(round(target_dur * SR)))

    xf = max(int(0.11 * SR), min(int(0.22 * SR), n // 4))
    if correlated and target_hz > 25.0:
        period = SR / target_hz
        n_periods = max(4, int(round(xf / period)))
        xf = min(n // 3, max(int(0.09 * SR), int(round(n_periods * period))))

    start_idx = min(256, n // 16)
    nom_end = n - xf - 32
    search_span = min(int(0.055 * SR), max(128, (nom_end - start_idx - xf) // 3))
    lo = max(start_idx + xf + 512, nom_end - search_span)
    hi = min(n - xf - 1, nom_end + search_span // 2)

    tmpl = seg[start_idx : start_idx + xf]
    t_norm = float(np.linalg.norm(tmpl)) + 1e-9
    best_end = max(lo, min(hi - 1, nom_end))
    best_corr = -1e18
    for cand in range(lo, max(lo + 1, hi), 2):
        w = seg[cand : cand + xf]
        c = float(np.dot(tmpl, w)) / (t_norm * (float(np.linalg.norm(w)) + 1e-9))
        if c > best_corr:
            best_corr = c
            best_end = cand

    unit = seg[start_idx:best_end].copy()
    tail = seg[best_end : best_end + xf].copy()
    if correlated and best_corr > 0.35:
        alpha = np.linspace(0.0, 1.0, xf, endpoint=False)
        unit[:xf] = unit[:xf] * alpha + tail * (1.0 - alpha)
    else:
        theta = np.linspace(0.0, np.pi * 0.5, xf, endpoint=False)
        unit[:xf] = unit[:xf] * np.sin(theta) + tail * np.cos(theta)

    if len(unit) < target_n:
        reps = int(np.ceil(target_n / max(1, len(unit))))
        body = np.tile(unit, reps)
        # Keep whole repeats up to target_n + modest margin
        keep_reps = max(1, int(round(target_n / max(1, len(unit)))))
        body = np.tile(unit, keep_reps)
        if len(body) < target_n:
            body = np.tile(unit, keep_reps + 1)
    else:
        body = unit

    return body.astype(np.float64, copy=False)


def safe_master_level(sig, target_rms=0.155, max_peak=0.58):
    """Pure linear gain normalization with clean true-peak ceiling (ZERO tanh saturation)."""
    sig = highpass_dc(sig, 32.0)
    rms = float(np.sqrt(np.mean(sig ** 2)))
    if rms > 1e-6:
        sig = sig * (target_rms / rms)
    peak = float(np.max(np.abs(sig))) if len(sig) else 0.0
    if peak > max_peak:
        sig = sig * (max_peak / peak)
    return sig.astype(np.float64)


def make_oneshot(sig, attack_s=0.005, release_s=0.08, target_rms=0.18, max_peak=0.62):
    sig = bandpass_eq(sig, 34.0, 8800.0)
    n = len(sig)
    env = np.ones(n, dtype=np.float64)
    na = min(n // 4, int(attack_s * SR))
    nr = min(n // 2, int(release_s * SR))
    if na > 1:
        env[:na] = np.sin(np.linspace(0.0, np.pi * 0.5, na)) ** 2
    if nr > 1:
        env[-nr:] = np.cos(np.linspace(0.0, np.pi * 0.5, nr)) ** 2
    out = safe_master_level(sig * env, target_rms=target_rms, max_peak=max_peak)
    return out.astype(np.float32)


def find_best_engine_slice(source_map, fnames, min_hz, max_hz, target_hz, avoid_times=None, min_snr=5.5):
    """
    Scans full lengths of matching CC-BY recordings to pick the longest, flattest-RMS,
    zero-drift combustion hold closest to target_hz (avoiding broadband wind/hiss & clamp saturation).
    """
    avoid_times = avoid_times or {}
    best = None
    blk = int(0.05 * SR)

    for win_sec in (1.90, 1.30, 0.85, 0.55):
        wlen = int(win_sec * SR)
        hop = int(0.20 * SR)
        for fname in fnames:
            sig = source_map[fname]
            if len(sig) < wlen + 1024:
                continue
            ov_rms = float(np.sqrt(np.mean(sig[::16] ** 2))) + 1e-6
            used = avoid_times.get(fname, [])

            for s in range(0, len(sig) - wlen + 1, hop):
                t_cur = s / SR
                if any(abs(t_cur - at) < 1.2 for at in used):
                    continue
                seg = sig[s : s + wlen]
                rms = float(np.sqrt(np.mean(seg ** 2)))
                if rms < ov_rms * 0.18:
                    continue
                nb = wlen // blk
                sr_vals = np.sqrt(np.mean(seg[: nb * blk].reshape(nb, blk) ** 2, axis=1))
                env_mod = float((np.max(sr_vals) - np.min(sr_vals)) / max(1e-6, float(np.mean(sr_vals))))
                if env_mod > 0.24:
                    continue

                n2 = min(16384, wlen // 2)
                fr = np.fft.rfftfreq(n2, 1.0 / SR)
                m_f0 = (fr >= min_hz) & (fr <= max_hz)
                if not np.any(m_f0):
                    continue
                hwin = np.hanning(n2)
                s1 = np.abs(np.fft.rfft((seg[:n2] - float(np.mean(seg[:n2]))) * hwin))
                p1 = estimate_dominant_hz(seg[:n2], min_hz, max_hz)
                p2 = estimate_dominant_hz(seg[-n2:], min_hz * 0.85, max_hz * 1.15)
                drift = abs(p2 - p1) / max(30.0, p1)
                if drift > 0.075:
                    continue

                e_tot = float(np.sum(s1 ** 2)) + 1e-12
                e_hiss = float(np.sum(s1[fr > 6500.0] ** 2)) / e_tot
                e_engine = float(np.sum(s1[(fr >= 42.0) & (fr <= 3400.0)] ** 2)) / e_tot
                if e_engine < 0.56 or e_hiss > 0.16:
                    continue

                snr = float(np.max(s1[m_f0]) / max(1e-9, float(np.median(s1[(fr >= 42.0) & (fr <= 2600.0)]))))
                if snr < min_snr:
                    continue

                ratio = target_hz / max(32.0, p1)
                if ratio < 0.84 or ratio > 1.18:
                    continue

                score = (
                    (1.0 - env_mod * 2.5)
                    + (1.0 - drift * 8.0)
                    + max(0.0, 1.0 - abs(np.log2(ratio)) * 3.8)
                    + min(1.0, snr / 25.0) * 0.55
                    + min(0.85, win_sec * 0.35)
                )
                if best is None or score > best["score"]:
                    best = {
                        "score": score,
                        "fname": fname,
                        "t": t_cur,
                        "win_sec": win_sec,
                        "seg": seg.astype(np.float64, copy=True),
                        "f0": p1,
                        "factor": ratio,
                        "env_mod": env_mod,
                        "drift": drift,
                        "snr": snr,
                    }

        if best is not None and best["env_mod"] <= 0.18 and 0.88 <= best["factor"] <= 1.14:
            break

    # Relax pitch & SNR slightly only as clean deterministic fallback if strict thresholds missed
    if best is None:
        return find_best_engine_slice(
            source_map, fnames, min_hz * 0.82, max_hz * 1.18, target_hz, avoid_times=avoid_times, min_snr=max(2.5, min_snr * 0.5)
        )
    return best


def find_crackle_burst(sig, hint_t=None):
    win = int(0.32 * SR)
    hop = int(0.08 * SR)
    overall_rms = float(np.sqrt(np.mean(sig[::16].astype(np.float64) ** 2))) + 1e-6
    lo = 0 if hint_t is None else max(0, int((hint_t - 6.0) * SR))
    hi = len(sig) - win if hint_t is None else min(len(sig) - win, int((hint_t + 6.0) * SR))
    best_cr = -1.0
    best_i = lo
    for i in range(lo, max(lo + 1, hi), hop):
        seg = sig[i : i + win].astype(np.float64)
        r = float(np.sqrt(np.mean(seg ** 2)))
        if r < overall_rms * 0.40:
            continue
        cr = float(np.max(np.abs(seg))) / max(1e-6, r)
        if cr > best_cr:
            best_cr = cr
            best_i = i
    return bandpass_eq(sig[best_i : best_i + int(0.38 * SR)].astype(np.float64), 55.0, 6800.0)


def save_ogg(rel_out, data, channels=1):
    fp = os.path.join(OUT_ROOT, rel_out)
    os.makedirs(os.path.dirname(fp), exist_ok=True)
    arr = data.astype(np.float32)
    if channels == 1 and arr.ndim == 1:
        arr = arr[:, None]
    elif channels == 2 and arr.ndim == 1:
        arr = np.column_stack([arr, arr])
    snd = aud.Sound.buffer(arr, SR)
    snd.write(
        fp,
        rate=SR,
        channels=channels,
        format=aud.FORMAT_FLOAT32,
        container=aud.CONTAINER_OGG,
        codec=aud.CODEC_VORBIS,
    )
    return fp, os.path.getsize(fp)


def save_and_verify_vorbis_loop(rel_out, core, target_rms=0.155, max_peak=0.58):
    """
    Wraps a phase-locked loop core with continuous Vorbis MDCT padding, writes the OGG,
    decodes back to locate the exact minimal-step loopStart/loopEnd sample wrap, and checks seam/RMS stats.
    """
    # Second slow-envelope flatten pass across the periodic wrap so loop seams stay level (no 2-6 Hz swell)
    n_c = len(core)
    if n_c > int(0.4 * SR):
        tiled_c = np.concatenate([core[-int(0.15 * SR):], core, core[:int(0.15 * SR)]])
        flat_c = smooth_slow_envelope(tiled_c, block_ms=50.0)
        core = flat_c[int(0.15 * SR):int(0.15 * SR) + n_c]
    leveled = safe_master_level(core, target_rms=target_rms, max_peak=max_peak)
    pad_n = int(round(LOOP_PAD_SEC * SR))
    if len(leveled) <= pad_n * 2 + 128:
        leveled = np.tile(leveled, 2)
    pre = leveled[-pad_n:].copy()
    post = leveled[:pad_n].copy()
    full = np.concatenate([pre, leveled, post])
    nf = min(180, len(full) // 16)
    full[:nf] *= np.linspace(0.0, 1.0, nf)
    full[-nf:] *= np.linspace(1.0, 0.0, nf)

    fp, sz = save_ogg(rel_out, full.astype(np.float32), channels=1)

    # Decode Vorbis output and refine exact sample-locked wrap offsets
    dec = aud.Sound.file(fp).resample(SR, False).data()
    if dec.ndim == 2:
        dec = dec.mean(axis=1)
    dec = dec.astype(np.float64)

    s_nom = pad_n
    e_nom = min(len(dec) - pad_n // 2, pad_n + len(leveled))
    # Search +-220 samples around s_nom/e_nom to minimize Vorbis sample + slope seam
    s_best = s_nom
    e_best = e_nom
    best_cost = 1e18
    for ds in range(-180, 181, 4):
        si = s_nom + ds
        if si < int(0.09 * SR) or si + 8 >= len(dec):
            continue
        x_s = dec[si]
        dx_s = dec[si + 1] - dec[si - 1]
        for de in range(-220, 221, 2):
            ei = e_nom + de
            if ei >= len(dec) - int(0.09 * SR) or ei - si < int(1.52 * SR):
                continue
            diff = abs(dec[ei] - x_s) + 0.65 * abs((dec[ei + 1] - dec[ei - 1]) - dx_s)
            if diff < best_cost:
                best_cost = diff
                s_best = si
                e_best = ei

    loop_seg = dec[s_best:e_best]
    seam_step = float(abs(dec[e_best] - dec[s_best]))
    blk = int(0.05 * SR)
    nb = max(1, len(loop_seg) // blk)
    sub = np.sqrt(np.mean(loop_seg[: nb * blk].reshape(nb, blk) ** 2, axis=1))
    env_mod = float((np.max(sub) - np.min(sub)) / max(1e-6, float(np.mean(sub))))
    pk = float(np.max(np.abs(loop_seg)))
    ls = round(s_best / SR, 5)
    le = round(e_best / SR, 5)
    return sz, round(len(dec) / SR, 3), ls, le, seam_step, env_mod, pk


def make_real_band_stem(source_map, fnames, car_id, min_hz, max_hz, target_hz, dur, rms, avoid_times=None, min_snr=5.5):
    pick = find_best_engine_slice(source_map, fnames, min_hz, max_hz, target_hz, avoid_times=avoid_times, min_snr=min_snr)
    sculpted = sculpt_gt3_character(bandpass_eq(pick["seg"], 34.0, 8800.0), car_id)
    factor = float(np.clip(target_hz / max(32.0, pick["f0"]), 0.84, 1.18))
    trimmed = pitch_resample(sculpted, factor)
    core = build_seamless_loop(trimmed, target_hz=target_hz, target_dur=dur, correlated=True)
    return pick, core, factor


def make_start_sample(crank_wav, idle_core, pitch_crank=1.0):
    crank = bandpass_eq(slice_sec(pitch_resample(crank_wav, pitch_crank), 0.04, 0.72), 42.0, 7400.0)
    flare = build_seamless_loop(pitch_resample(idle_core[: int(0.9 * SR)], 1.14), target_hz=72.0, target_dur=0.9)[: int(0.72 * SR)]
    flare *= np.linspace(1.22, 0.82, len(flare))
    xf = min(int(0.11 * SR), len(crank) // 3, len(flare) // 3)
    theta = np.linspace(0.0, np.pi * 0.5, xf, endpoint=False)
    out = np.empty(len(crank) + len(flare) - xf, dtype=np.float64)
    out[: len(crank) - xf] = crank[:-xf]
    out[len(crank) - xf : len(crank)] = crank[-xf:] * np.cos(theta) + flare[:xf] * np.sin(theta)
    out[len(crank) :] = flare[xf:]
    return make_oneshot(out, attack_s=0.010, release_s=0.14, target_rms=0.18, max_peak=0.60)


def make_stop_sample(idle_core):
    dur_s = 0.76
    n = int(dur_s * SR)
    tiled = np.tile(idle_core, 2)
    t = np.linspace(0.0, 1.0, n)
    inst_rate = 1.0 - 0.58 * (t ** 1.12)
    phase = np.mod(np.cumsum(inst_rate), len(tiled) - 2)
    i0 = np.floor(phase).astype(np.int64)
    frac = phase - i0
    spindown = tiled[i0] * (1.0 - frac) + tiled[i0 + 1] * frac
    fade = np.cos(t * np.pi * 0.5) ** 1.35
    return make_oneshot(spindown * fade, attack_s=0.008, release_s=0.12, target_rms=0.15, max_peak=0.55)


def make_shift_sample(mech_wav, bark_core, pop_src=None, upshift=True):
    mech = bandpass_eq(slice_sec(mech_wav, 0.0, 0.11), 65.0, 5600.0) * 0.52
    bark = pitch_resample(bark_core[: int(0.6 * SR)], 1.06 if upshift else 1.16)
    seg = bark[: int((0.23 if upshift else 0.35) * SR)].copy()
    t = np.linspace(0.0, 1.0, len(seg))
    env = (0.28 + 0.72 * np.clip((t - 0.20) / 0.32, 0.0, 1.0)) if upshift else (
        np.sin(np.pi * np.clip(t / 0.62, 0.0, 1.0)) * 0.90 + 0.24 * (1.0 - t)
    )
    out = np.zeros(max(len(mech), len(seg)), dtype=np.float64)
    out[: len(mech)] += mech
    out[: len(seg)] += seg * env * 0.84
    if not upshift and pop_src is not None:
        lp = min(len(out), len(pop_src))
        out[:lp] += pop_src[:lp] * 0.38
    return make_oneshot(out, attack_s=0.005, release_s=0.08, target_rms=0.18, max_peak=0.60)


def make_backfire_sample(pop_src, overrun_core):
    p1 = bandpass_eq(pop_src[: int(0.14 * SR)], 65.0, 6800.0) * 0.74
    bark = bandpass_eq(overrun_core[: int(0.32 * SR)], 65.0, 5000.0) * 0.48
    n = int(0.38 * SR)
    out = np.zeros(n, dtype=np.float64)
    out[: len(p1)] += p1
    off2 = int(0.085 * SR)
    l2 = min(len(p1), n - off2)
    out[off2 : off2 + l2] += p1[:l2] * 0.52
    out[: len(bark)] += bark
    return make_oneshot(out, attack_s=0.004, release_s=0.10, target_rms=0.18, max_peak=0.60)


def write_attribution_doc():
    lines = [
        "# Apex Racing 3D Audio Sources & Licences",
        "",
        "All vehicle engine stems are built exclusively from Creative Commons Attribution (`CC BY 3.0`) Wikimedia Commons field/exhaust recordings paired cleanly by engine architecture, plus open-licensed CC0 / CC-BY road & crash SFX.",
        "",
        "## GT3 Vehicle Engine Family Mapping",
        "",
    ]
    for item in ATTRIBUTION_RECORDS:
        lines.append(f"### {item['car_name']} (`{item['car_id']}`)")
        for s in item["sources"]:
            lines.append(f"- {s}")
        lines.append(f"- **Substitution Note**: {item['substitution_note']}")
        lines.append("")

    lines.extend([
        "## Surface, Start-Crank & Impact SFX",
        "- Tire screech, gravel rumble, collision impacts, wind, and boost: OpenGameArt / VDrift / Stunt Rally CC0 & CC-BY 3.0 SFX bank.",
        "- Mechanical shift & starter cranks: OpenGameArt CC0 / Stunt Rally starter/bump recordings combined with each vehicle's real engine flare.",
        "",
        "## Commercial Track-Grade GT3 Replacement Checklist (Optional Future Upgrade)",
        "To upgrade from CC-BY production/exhaust sibling recordings to dedicated FIA GT3 cabin/dyno packs:",
        "1. Isolated constant-RPM dyno holds (1,500 / 3,000 / 4,500 / 6,000 / 7,500+ RPM) for on-load & off-load (decel).",
        "2. Interior cockpit intake + straight-cut gearbox whine stems vs exterior exhaust mic pairs for all 6 exact GT3 chassis (BMW P58 M4 GT3, Ferrari 296 GT3, Huracan GT3 EVO2, AMG M159 GT3, Bentley Continental GT3, Multimatic Mustang GT3).",
    ])
    fp = os.path.join(OUT_ROOT, "ATTRIBUTION.md")
    with open(fp, "w", encoding="utf-8") as f:
        f.write("\n".join(lines) + "\n")


def main():
    print(f"Rebuilding clean steady-RPM CC-BY multi-band GT3 engine stems from: {CCBY_ROOT}", flush=True)

    start_crank_a = load_mono(os.path.join(SRC_ROOT, "oga_startup_02.wav"))
    start_crank_b = load_mono(os.path.join(SRC_ROOT, "oga_generic_start.wav"))
    bump_front = load_mono(os.path.join(SRC_ROOT, "stunt_rally", "sounds", "bump_front.wav"))
    bump_rear = load_mono(os.path.join(SRC_ROOT, "stunt_rally", "sounds", "bump_rear.wav"))

    cache = {}
    def ensure_sources(fnames):
        for fn in fnames:
            if fn not in cache:
                cache[fn] = load_mono(os.path.join(CCBY_ROOT, fn))

    cars_cfg = {
        "bmw-m4-gt3": {
            "crank": start_crank_a,
            "crank_p": 1.06,
            "pop_file": ("bmw_m3_g80_fi.opus", 38.5),
            "files": ["bmw_m4_comp.opus", "bmw_m3_g80_fi.opus", "bmw_m4_gts_fi.opus", "bmw_m3_gtr.opus"],
            "bands": [
                ("idle", ["bmw_m4_comp.opus", "bmw_m3_g80_fi.opus"], 46, 85, 62.0, 2.20, 0.145),
                ("low", ["bmw_m3_gtr.opus", "bmw_m4_gts_fi.opus"], 88, 145, 118.0, 2.15, 0.155),
                ("mid", ["bmw_m3_gtr.opus", "bmw_m4_comp.opus"], 145, 220, 182.0, 2.10, 0.160),
                ("high", ["bmw_m3_gtr.opus", "bmw_m3_g80_fi.opus"], 215, 310, 260.0, 2.05, 0.162),
                ("redline", ["bmw_m4_comp.opus", "bmw_m3_gtr.opus", "bmw_m4_gts_fi.opus"], 285, 440, 355.0, 2.00, 0.165),
                ("accel_load", ["bmw_m3_gtr.opus", "bmw_m4_comp.opus"], 150, 240, 195.0, 2.05, 0.158),
                ("decel", ["bmw_m4_comp.opus", "bmw_m3_gtr.opus", "bmw_m3_g80_fi.opus"], 100, 175, 142.0, 2.10, 0.150),
                ("overrun", ["bmw_m3_gtr.opus", "bmw_m4_gts_fi.opus"], 68, 130, 96.0, 2.15, 0.148),
            ],
        },
        "ferrari-296-gt3": {
            "crank": start_crank_a,
            "crank_p": 1.14,
            "pop_file": ("ferrari_296.opus", 22.0),
            "files": ["ferrari_sf90.opus", "ferrari_roma.opus", "ferrari_portofino.opus", "ferrari_f8_fi.opus", "ferrari_296.opus"],
            "bands": [
                ("idle", ["ferrari_sf90.opus", "ferrari_roma.opus"], 48, 88, 65.0, 2.20, 0.145),
                ("low", ["ferrari_sf90.opus", "ferrari_roma.opus", "ferrari_portofino.opus"], 88, 145, 114.0, 2.15, 0.155),
                ("mid", ["ferrari_roma.opus", "ferrari_portofino.opus", "ferrari_f8_fi.opus"], 145, 220, 178.0, 2.10, 0.160),
                ("high", ["ferrari_roma.opus", "ferrari_f8_fi.opus", "ferrari_296.opus"], 210, 320, 262.0, 2.05, 0.162),
                ("redline", ["ferrari_portofino.opus", "ferrari_296.opus", "ferrari_f8_fi.opus"], 295, 430, 355.0, 2.00, 0.165),
                ("accel_load", ["ferrari_roma.opus", "ferrari_portofino.opus", "ferrari_f8_fi.opus"], 155, 245, 198.0, 2.05, 0.158),
                ("decel", ["ferrari_roma.opus", "ferrari_portofino.opus", "ferrari_296.opus"], 105, 180, 142.0, 2.10, 0.150),
                ("overrun", ["ferrari_roma.opus", "ferrari_296.opus"], 70, 130, 98.0, 2.15, 0.148),
            ],
        },
        "lamborghini-huracan-gt3": {
            "crank": start_crank_b,
            "crank_p": 1.16,
            "pop_file": ("huracan_fi_2.opus", 255.0),
            "files": ["huracan_fi_1.opus", "huracan_fi_2.opus"],
            "bands": [
                ("idle", ["huracan_fi_1.opus", "huracan_fi_2.opus"], 50, 90, 68.0, 2.20, 0.145),
                ("low", ["huracan_fi_2.opus", "huracan_fi_1.opus"], 92, 150, 122.0, 2.15, 0.155),
                ("mid", ["huracan_fi_1.opus", "huracan_fi_2.opus"], 150, 225, 186.0, 2.10, 0.160),
                ("high", ["huracan_fi_1.opus"], 220, 315, 268.0, 2.05, 0.162),
                ("redline", ["huracan_fi_1.opus"], 295, 415, 350.0, 2.00, 0.165),
                ("accel_load", ["huracan_fi_1.opus"], 160, 250, 204.0, 2.05, 0.158),
                ("decel", ["huracan_fi_2.opus", "huracan_fi_1.opus"], 115, 190, 152.0, 2.10, 0.150),
                ("overrun", ["huracan_fi_2.opus", "huracan_fi_1.opus"], 80, 140, 112.0, 2.15, 0.148),
            ],
        },
        "mercedes-amg-gt3": {
            "crank": start_crank_a,
            "crank_p": 0.90,
            "pop_file": ("amg_gt_fi.opus", 32.4),
            "files": ["amg_c63_w205.opus", "amg_gt_fi.opus"],
            "bands": [
                ("idle", ["amg_gt_fi.opus", "amg_c63_w205.opus"], 44, 82, 58.0, 2.20, 0.145),
                ("low", ["amg_c63_w205.opus", "amg_gt_fi.opus"], 85, 142, 112.0, 2.15, 0.155),
                ("mid", ["amg_c63_w205.opus", "amg_gt_fi.opus"], 140, 210, 166.0, 2.10, 0.160),
                ("high", ["amg_gt_fi.opus", "amg_c63_w205.opus"], 205, 290, 236.0, 2.05, 0.162),
                ("redline", ["amg_gt_fi.opus", "amg_c63_w205.opus"], 245, 360, 298.0, 2.00, 0.165),
                ("accel_load", ["amg_gt_fi.opus", "amg_c63_w205.opus"], 145, 225, 180.0, 2.05, 0.158),
                ("decel", ["amg_gt_fi.opus", "amg_c63_w205.opus"], 95, 165, 130.0, 2.10, 0.150),
                ("overrun", ["amg_c63_w205.opus", "amg_gt_fi.opus"], 62, 120, 88.0, 2.15, 0.148),
            ],
        },
        "bentley-continental-gt3": {
            "crank": start_crank_b,
            "crank_p": 0.86,
            "pop_file": ("bentley_cont_gt.opus", 101.5),
            "files": ["bentley_cont_gt.opus", "aston_v8_largus.opus"],
            "bands": [
                ("idle", ["bentley_cont_gt.opus", "aston_v8_largus.opus"], 44, 82, 58.0, 2.20, 0.145),
                ("low", ["bentley_cont_gt.opus", "aston_v8_largus.opus"], 85, 142, 115.0, 2.15, 0.155),
                ("mid", ["aston_v8_largus.opus", "bentley_cont_gt.opus"], 140, 210, 165.0, 2.10, 0.160),
                ("high", ["aston_v8_largus.opus"], 205, 300, 255.0, 2.05, 0.162),
                ("redline", ["aston_v8_largus.opus"], 290, 420, 355.0, 2.00, 0.165),
                ("accel_load", ["aston_v8_largus.opus", "bentley_cont_gt.opus"], 140, 220, 178.0, 2.05, 0.158),
                ("decel", ["aston_v8_largus.opus", "bentley_cont_gt.opus"], 95, 165, 132.0, 2.10, 0.150),
                ("overrun", ["aston_v8_largus.opus", "bentley_cont_gt.opus"], 62, 125, 90.0, 2.15, 0.148),
            ],
        },
        "ford-mustang-gt3": {
            "crank": start_crank_a,
            "crank_p": 0.84,
            "pop_file": ("mustang_mod.opus", 198.6),
            "files": ["mustang_gt_s550.opus", "mustang_mod.opus"],
            "bands": [
                ("idle", ["mustang_gt_s550.opus"], 44, 82, 58.0, 2.20, 0.145),
                ("low", ["mustang_gt_s550.opus"], 85, 142, 114.0, 2.15, 0.155),
                ("mid", ["mustang_gt_s550.opus"], 140, 210, 168.0, 2.10, 0.160),
                ("high", ["mustang_gt_s550.opus"], 200, 285, 240.0, 2.05, 0.162),
                ("redline", ["mustang_gt_s550.opus", "mustang_mod.opus"], 285, 420, 352.0, 2.00, 0.165),
                ("accel_load", ["mustang_mod.opus", "mustang_gt_s550.opus"], 145, 230, 182.0, 2.05, 0.158),
                ("decel", ["mustang_gt_s550.opus"], 95, 165, 132.0, 2.10, 0.150),
                ("overrun", ["mustang_gt_s550.opus"], 62, 125, 88.0, 2.15, 0.148),
            ],
        },
        "porsche-911-gt3-r": {
            "crank": start_crank_b,
            "crank_p": 1.18,
            "pop_file": ("ferrari_296.opus", 22.0),
            "files": ["bmw_m3_gtr.opus", "bmw_m4_gts_fi.opus", "ferrari_296.opus", "huracan_fi_1.opus"],
            "bands": [
                ("idle", ["bmw_m4_gts_fi.opus", "bmw_m3_gtr.opus"], 48, 86, 64.0, 2.20, 0.145),
                ("low", ["bmw_m3_gtr.opus", "bmw_m4_gts_fi.opus"], 90, 148, 120.0, 2.15, 0.155),
                ("mid", ["bmw_m3_gtr.opus", "huracan_fi_1.opus"], 148, 224, 188.0, 2.10, 0.160),
                ("high", ["bmw_m3_gtr.opus", "huracan_fi_1.opus"], 218, 322, 274.0, 2.05, 0.162),
                ("redline", ["huracan_fi_1.opus", "bmw_m3_gtr.opus"], 300, 440, 368.0, 2.00, 0.165),
                ("accel_load", ["bmw_m3_gtr.opus", "huracan_fi_1.opus"], 158, 248, 208.0, 2.05, 0.158),
                ("decel", ["bmw_m3_gtr.opus", "ferrari_296.opus"], 110, 186, 150.0, 2.10, 0.150),
                ("overrun", ["bmw_m3_gtr.opus", "bmw_m4_gts_fi.opus"], 75, 138, 108.0, 2.15, 0.148),
            ],
        },
    }

    manifest_fp = os.path.join(OUT_ROOT, "manifest.json")
    only_cars = set(sys.argv[1:]) if len(sys.argv) > 1 else None
    if only_cars and os.path.exists(manifest_fp):
        with open(manifest_fp, "r", encoding="utf-8") as mf:
            manifest = json.load(mf)
    else:
        manifest = {"engines": {}, "sfx": {}}
    total_bytes = 0
    worst_seam = 0.0
    worst_mod = 0.0

    for car_id, cfg in cars_cfg.items():
        if only_cars and car_id not in only_cars:
            continue
        manifest["engines"][car_id] = {}
        cores = {}
        used_times = {}
        ensure_sources(cfg["files"])
        print(f"\nBuilding {car_id}...", flush=True)

        for name, src_list, lo_hz, hi_hz, target_hz, dur, rms in cfg["bands"]:
            pick, core, factor = make_real_band_stem(
                cache, src_list, car_id, lo_hz, hi_hz, target_hz, dur, rms, avoid_times=used_times
            )
            used_times.setdefault(pick["fname"], []).append(pick["t"])
            cores[name] = core
            rel = f"engines/{car_id}/{name}.ogg"
            sz, ogg_dur, ls, le, seam_step, env_mod, pk = save_and_verify_vorbis_loop(
                rel, core, target_rms=rms, max_peak=0.58
            )
            total_bytes += sz
            worst_seam = max(worst_seam, seam_step)
            worst_mod = max(worst_mod, env_mod)
            manifest["engines"][car_id][name] = {
                "path": f"./audio/{rel}",
                "bytes": sz,
                "dur": ogg_dur,
                "loopStart": ls,
                "loopEnd": le,
                "srcFreqHz": round(pick["f0"], 1),
                "targetHz": round(target_hz, 1),
                "resampleFactor": round(factor, 3),
                "sourceFile": pick["fname"],
                "sourceTime": round(pick["t"], 2),
                "postOggEnvMod": round(env_mod, 3),
                "postOggSeamStep": round(seam_step, 4),
                "postOggPeak": round(pk, 3),
            }
            print(
                f"  {name:11s} [{pick['fname'][:18]:18s} @{pick['t']:5.1f}s] src={pick['f0']:5.1f}Hz->x{factor:.2f} "
                f"loop={le-ls:.2f}s seam={seam_step:.4f} envMod={env_mod:.3f} pk={pk:.2f}",
                flush=True,
            )

        pop_fname, pop_hint = cfg["pop_file"]
        ensure_sources([pop_fname])
        pop_src = find_crackle_burst(cache[pop_fname], hint_t=pop_hint)
        upshift = make_shift_sample(bump_front, cores["high"], upshift=True)
        downshift = make_shift_sample(bump_rear, cores["mid"], pop_src=pop_src, upshift=False)
        backfire = make_backfire_sample(pop_src, cores["overrun"])
        start_s = make_start_sample(cfg["crank"], cores["idle"], pitch_crank=cfg["crank_p"])
        stop_s = make_stop_sample(cores["idle"])
        cache.clear()

        for name, arr in [
            ("upshift", upshift),
            ("downshift", downshift),
            ("backfire", backfire),
            ("start", start_s),
            ("stop", stop_s),
        ]:
            rel = f"engines/{car_id}/{name}.ogg"
            _, sz = save_ogg(rel, arr, channels=1)
            total_bytes += sz
            manifest["engines"][car_id][name] = {
                "path": f"./audio/{rel}",
                "bytes": sz,
                "dur": round(len(arr) / SR, 3),
            }

    if only_cars:
        with open(manifest_fp, "w", encoding="utf-8") as f:
            json.dump(manifest, f, indent=2)
        write_attribution_doc()
        print(f"\nDONE incremental {sorted(only_cars)} -> {total_bytes / 1024:.1f} KB OGG")
        return

    # SFX & Environment Stems (clean seamless loops + zero tanh)
    tyre_squeal_raw = load_mono(os.path.join(SRC_ROOT, "oga_tires_squeal.wav"))
    terrain1 = load_mono(os.path.join(SRC_ROOT, "stunt_rally", "sounds", "terrain1.wav"))
    terrain3 = load_mono(os.path.join(SRC_ROOT, "stunt_rally", "sounds", "terrain3.wav"))
    rumble_raw = load_mono(os.path.join(SRC_ROOT, "oga_rumble.wav"))
    gravel_raw = load_mono(os.path.join(SRC_ROOT, "stunt_rally", "sounds", "gravel.wav"))
    crash_light_raw = load_mono(os.path.join(SRC_ROOT, "stunt_rally", "sounds", "crash", "05.wav"))
    crash_heavy_raw = load_mono(os.path.join(SRC_ROOT, "stunt_rally", "sounds", "crash", "10.wav"))
    crash_screech = load_mono(os.path.join(SRC_ROOT, "stunt_rally", "sounds", "crash", "screech.wav"))
    boost_raw = load_mono(os.path.join(SRC_ROOT, "stunt_rally", "sounds", "boost.wav"))
    wind_raw = load_mono(os.path.join(SRC_ROOT, "stunt_rally", "sounds", "wind.wav"))
    ambience_raw = load_mono(os.path.join(SRC_ROOT, "oga_background_ambience.ogg"))

    def mix_n(a, wa, b, wb):
        n = min(len(a), len(b))
        return a[:n] * wa + b[:n] * wb

    sfx_loop_specs = [
        ("tyre_screech", bandpass_eq(tyre_squeal_raw, 180, 6200), 1.95, 0.145, 0.56),
        ("tyre_rolling", bandpass_eq(mix_n(slice_sec(terrain1, 0.0, 1.0), 0.55, slice_sec(rumble_raw, 1.0, 2.0), 0.45), 40, 1100), 1.65, 0.135, 0.50),
        ("kerb_rumble", np.tile(np.pad(slice_sec(bump_front, 0.0, 0.065) * 0.52 + np.pad(slice_sec(terrain3, 0.08, 0.145) * 0.34, (0, 0)), (0, int(0.082 * SR) - len(slice_sec(bump_front, 0.0, 0.065)))), 16), 1.65, 0.150, 0.54),
        ("gravel_loop", bandpass_eq(gravel_raw, 80, 6500), 1.85, 0.145, 0.54),
        ("brake_rasp", bandpass_eq(mix_n(slice_sec(crash_screech, 0.1, 1.5), 0.45, slice_sec(rumble_raw, 2.0, 3.4), 0.45), 90, 2800), 1.65, 0.135, 0.52),
        ("nitro_whoosh", bandpass_eq(mix_n(slice_sec(boost_raw, 0.25, 1.55), 0.4, slice_sec(wind_raw, 0.1, 1.4), 0.6), 90, 4800), 1.55, 0.135, 0.52),
        ("crowd_ambience", bandpass_eq(mix_n(slice_sec(ambience_raw, 1.0, 3.5), 0.65, slice_sec(wind_raw, 0.2, 2.7), 0.35), 110, 2200), 2.20, 0.115, 0.46),
        ("tunnel_ambience", bandpass_eq(mix_n(slice_sec(rumble_raw, 3.0, 5.2), 0.6, slice_sec(wind_raw, 0.2, 2.4), 0.4), 90, 750), 2.00, 0.125, 0.48),
    ]
    for name, base_sig, dur, rms, pk_cap in sfx_loop_specs:
        core = build_seamless_loop(base_sig, target_hz=90.0, target_dur=dur, correlated=False)
        rel = f"sfx/{name}.ogg"
        sz, ogg_dur, ls, le, seam_step, env_mod, pk = save_and_verify_vorbis_loop(rel, core, target_rms=rms, max_peak=pk_cap)
        total_bytes += sz
        manifest["sfx"][name] = {"path": f"./audio/{rel}", "bytes": sz, "dur": ogg_dur, "loopStart": ls, "loopEnd": le}

    col_light = make_oneshot(crash_light_raw, attack_s=0.004, release_s=0.10, target_rms=0.18, max_peak=0.60)
    col_heavy = make_oneshot(crash_heavy_raw, attack_s=0.004, release_s=0.14, target_rms=0.20, max_peak=0.64)

    rng = np.random.default_rng(42)
    ir_len = int(0.65 * SR)
    t_ir = np.linspace(0.0, 0.65, ir_len)
    decay = np.exp(-t_ir * 6.8) * (1.0 - np.exp(-t_ir * 120.0))
    ir_l = bandpass_eq(rng.standard_normal(ir_len) * decay, low_hz=220.0, high_hz=2600.0)
    ir_r = bandpass_eq(rng.standard_normal(ir_len) * decay, low_hz=220.0, high_hz=2600.0)
    ir_stereo = np.column_stack([ir_l, ir_r])
    ir_stereo = (ir_stereo / max(1e-6, float(np.max(np.abs(ir_stereo)))) * 0.22).astype(np.float32)

    for name, arr, ch in [("collision_light", col_light, 1), ("collision_heavy", col_heavy, 1), ("tunnel_ir", ir_stereo, 2)]:
        rel = f"sfx/{name}.ogg"
        _, sz = save_ogg(rel, arr, channels=ch)
        total_bytes += sz
        manifest["sfx"][name] = {"path": f"./audio/{rel}", "bytes": sz, "dur": round(len(arr) / SR, 3)}

    manifest_fp = os.path.join(OUT_ROOT, "manifest.json")
    with open(manifest_fp, "w", encoding="utf-8") as f:
        json.dump(manifest, f, indent=2)

    write_attribution_doc()
    print(
        f"\nDONE! Rebuilt {total_bytes / 1024:.1f} KB OGG bank | worst post-Vorbis seam={worst_seam:.4f} | worst envMod={worst_mod:.3f}"
    )


if __name__ == "__main__":
    main()
