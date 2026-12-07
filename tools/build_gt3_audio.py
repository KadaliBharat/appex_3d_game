"""
Authentic multi-RPM GT3 racing audio pipeline for Apex Racing 3D.

Builds click-free, pitch-stabilized (de-chirped), Vorbis loop-padded OGG stems from
verified open-licensed (CC BY 3.0 / CC0) recordings matched to each vehicle's real engine family:
  1. BMW M4 GT3        -> BMW M4 GTS (S55) & BMW M3 Comp (S58) 3.0L Inline-6 [CC BY 3.0]
  2. Ferrari 296 GT3   -> Ferrari 296 3.0L 120-deg Twin-Turbo V6 [CC BY 3.0]
  3. Huracan GT3       -> Lamborghini Huracan Performante 5.2L NA V10 [CC BY 3.0]
  4. Mercedes-AMG GT3  -> Mercedes-AMG GT / C63 AMG V8 [CC BY 3.0]
  5. Continental GT3   -> Bentley Continental GT endurance twin-turbo [CC BY 3.0]
  6. Ford Mustang GT3  -> Ford Mustang GT (S550) 5.0L Coyote V8 [CC BY 3.0]

Run via Blender Python (`aud` + `numpy`):
  blender.exe --background --python tools/build_gt3_audio.py
"""

import json
import os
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
        "car_name": "BMW M4 GT3 (Inline-6 P58 Family)",
        "sources": [
            "BMW M4 GTS with Fi Exhaust (S55 3.0L Inline-6) — YouTube bigVKnaP69Q — Artist: FiExhaust — License: CC BY 3.0 (https://creativecommons.org/licenses/by/3.0) via Wikimedia Commons",
            "BMW M3 (G80) Competition with Fi Exhaust (S58 3.0L Inline-6, direct GT3 sibling block) — YouTube qv_a5bJeFPg — Artist: FiExhaust — License: CC BY 3.0 (https://creativecommons.org/licenses/by/3.0) via Wikimedia Commons",
        ],
        "substitution_note": "Production F82 M4 GTS (S55) & G80 M3 (S58) twin-turbo inline-6 exhaust/engine recordings substituted for private P58 GT3 track telemetry stems.",
    },
    {
        "car_id": "ferrari-296-gt3",
        "car_name": "Ferrari 296 GT3 (120-deg Twin-Turbo V6)",
        "sources": [
            "Ferrari 296 - engine and exhaust sound — YouTube b9Qx9rpCsA0 — Artist: Supercars and beyond — License: CC BY 3.0 (https://creativecommons.org/licenses/by/3.0) via Wikimedia Commons",
        ],
        "substitution_note": "Road-spec Ferrari 296 (same F163 120-deg twin-turbo V6 architecture) substituted for sealed GT3 competition stems.",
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
        "substitution_note": "AMG GT / C63 twin-turbo V8 exhaust recordings substituted (GT3 race chassis uses naturally aspirated 6.2L M159 V8; requires paid/private M159 dyno stems for exact displacement timbre).",
    },
    {
        "car_id": "bentley-continental-gt3",
        "car_name": "Bentley Continental GT3 (Endurance Twin-Turbo V8 Family)",
        "sources": [
            "Bentley Continental GT - engine and exhaust sound — YouTube -bw4NjaboM4 — Artist: GLITTER — License: CC BY 3.0 (https://creativecommons.org/licenses/by/3.0) via Wikimedia Commons",
        ],
        "substitution_note": "Continental GT production exhaust substituted for stripped-interior Continental GT3 endurance V8 telemetry stems.",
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
]


def highpass_dc(sig, cutoff_hz=30.0):
    if len(sig) < 16:
        return sig
    sig = sig - np.mean(sig)
    spec = np.fft.rfft(sig)
    freqs = np.fft.rfftfreq(len(sig), 1.0 / SR)
    atten = np.clip((freqs - cutoff_hz * 0.5) / max(1.0, cutoff_hz), 0.0, 1.0)
    return np.fft.irfft(spec * (atten ** 1.5), n=len(sig))


def bandpass_eq(sig, low_hz=30.0, high_hz=9600.0):
    if len(sig) < 16:
        return sig
    sig = sig - np.mean(sig)
    spec = np.fft.rfft(sig)
    freqs = np.fft.rfftfreq(len(sig), 1.0 / SR)
    hp = np.clip((freqs - low_hz * 0.5) / max(1.0, low_hz), 0.0, 1.0) ** 1.5
    lp = 1.0 / (1.0 + (freqs / max(60.0, high_hz)) ** 3.5)
    return np.fft.irfft(spec * hp * lp, n=len(sig))


def sculpt_gt3_character(sig, car_id):
    """Applies subtle architectural exhaust/induction EQ curves strictly preserving organic combustion texture."""
    if len(sig) < 32:
        return sig
    spec = np.fft.rfft(sig)
    freqs = np.fft.rfftfreq(len(sig), 1.0 / SR)
    gain = np.ones_like(freqs)

    if car_id == "bmw-m4-gt3":
        # Tight inline-6 midrange rasp (620Hz) + clean turbo intake presence (2.6-4.2kHz)
        gain += 0.24 * np.exp(-0.5 * ((freqs - 640.0) / 280.0) ** 2)
        gain += 0.16 * np.exp(-0.5 * ((freqs - 3100.0) / 1100.0) ** 2)
    elif car_id == "ferrari-296-gt3":
        # Crisp 120-deg V6 harmonic snarl (1.1-2.5kHz) + light upper shriek
        gain += 0.28 * np.exp(-0.5 * ((freqs - 1350.0) / 550.0) ** 2)
        gain += 0.18 * np.exp(-0.5 * ((freqs - 3400.0) / 1100.0) ** 2)
    elif car_id == "lamborghini-huracan-gt3":
        # NA V10 howling upper-mid dominance (1.6-3.8kHz) + clean lean bass
        gain -= 0.12 * np.exp(-0.5 * ((freqs - 110.0) / 65.0) ** 2)
        gain += 0.36 * np.exp(-0.5 * ((freqs - 2100.0) / 880.0) ** 2)
        gain += 0.20 * np.exp(-0.5 * ((freqs - 4100.0) / 1200.0) ** 2)
    elif car_id == "mercedes-amg-gt3":
        # Deep chest-thumping AMG V8 baritone pulse (90-220Hz) + bark (520Hz)
        gain += 0.32 * np.exp(-0.5 * ((freqs - 125.0) / 65.0) ** 2)
        gain += 0.24 * np.exp(-0.5 * ((freqs - 520.0) / 240.0) ** 2)
    elif car_id == "bentley-continental-gt3":
        # Warm twin-turbo endurance V8 low-end authority (75-180Hz) + smooth high taper
        gain += 0.36 * np.exp(-0.5 * ((freqs - 105.0) / 55.0) ** 2)
        gain += 0.16 * np.exp(-0.5 * ((freqs - 420.0) / 200.0) ** 2)
        gain -= 0.10 * np.clip((freqs - 4200.0) / 4000.0, 0.0, 1.0)
    elif car_id == "ford-mustang-gt3":
        # American crossplane/header rumble (140Hz) + aggressive exhaust bark (850-2100Hz)
        gain += 0.28 * np.exp(-0.5 * ((freqs - 145.0) / 70.0) ** 2)
        gain += 0.28 * np.exp(-0.5 * ((freqs - 950.0) / 440.0) ** 2)

    return np.fft.irfft(spec * gain, n=len(sig))


def load_mono(abs_path):
    snd = aud.Sound(abs_path)
    src_sr = float(snd.specs[0])
    arr = snd.data()
    mono = arr.mean(axis=1) if arr.ndim == 2 else arr
    mono = mono.astype(np.float32, copy=False)
    if abs(src_sr - SR) > 1:
        n_out = max(1, int(round(len(mono) * SR / src_sr)))
        x_old = np.linspace(0.0, 1.0, len(mono), endpoint=False)
        x_new = np.linspace(0.0, 1.0, n_out, endpoint=False)
        mono = np.interp(x_new, x_old, mono).astype(np.float32)
    if len(mono):
        mono = mono - np.float32(np.mean(mono[:: max(1, len(mono) // 65536)]))
    return mono


def slice_sec(sig, t0, t1):
    i0 = max(0, int(round(t0 * SR)))
    i1 = min(len(sig), int(round(t1 * SR)))
    if i1 <= i0 + 64:
        return sig[: min(len(sig), int(0.8 * SR))].astype(np.float64, copy=True)
    return sig[i0:i1].astype(np.float64, copy=True)


def estimate_fundamental_hz(sig, min_hz=38.0, max_hz=380.0):
    n = min(len(sig), 16384)
    if n < 512:
        return (min_hz + max_hz) * 0.5
    win = (sig[:n] - np.mean(sig[:n])) * np.hanning(n)
    spec = np.abs(np.fft.rfft(win))
    freqs = np.fft.rfftfreq(n, 1.0 / SR)
    mask = (freqs >= min_hz) & (freqs <= max_hz)
    if not np.any(mask):
        return (min_hz + max_hz) * 0.5
    sub_f = freqs[mask]
    sub_m = spec[mask]
    peak_val = float(np.max(sub_m))
    strong = np.where(sub_m >= peak_val * 0.36)[0]
    idx = int(strong[0]) if len(strong) else int(np.argmax(sub_m))
    return float(sub_f[idx])


def dechirp_constant_rpm(sig, min_hz, max_hz):
    """
    Flattens subtle rev-sweep drift inside an extracted clip to steady constant RPM before WSOLA,
    preventing chorusing/pitch-wobble when grains overlap-add in the long loop.
    """
    n = len(sig)
    if n < int(0.55 * SR):
        return sig.copy(), estimate_fundamental_hz(sig, min_hz, max_hz)

    win = int(0.28 * SR)
    step = max(1, (n - win) // 4)
    centers = []
    f0s = []
    for pos in range(0, n - win + 1, step):
        f0 = estimate_fundamental_hz(sig[pos : pos + win], min_hz * 0.85, max_hz * 1.15)
        centers.append(pos + win * 0.5)
        f0s.append(f0)

    if len(f0s) < 2:
        return sig.copy(), estimate_fundamental_hz(sig, min_hz, max_hz)

    med_f0 = float(np.median(f0s))
    # Compute slow continuous pitch curve & clip stabilization adjustment to +-14%
    idx_grid = np.arange(n, dtype=np.float64)
    f0_curve = np.interp(idx_grid, centers, f0s)
    rate_curve = np.clip(med_f0 / np.maximum(24.0, f0_curve), 0.86, 1.16)
    inv_pos = np.cumsum(1.0 / rate_curve)
    inv_pos = (inv_pos - inv_pos[0]) * ((n - 2) / max(1.0, inv_pos[-1] - inv_pos[0]))
    out = np.interp(inv_pos, np.arange(n, dtype=np.float64), sig)
    return out, med_f0


def pitch_resample(sig, factor):
    if abs(factor - 1.0) < 0.005 or len(sig) < 32:
        return sig.copy()
    n_out = max(64, int(round(len(sig) / factor)))
    x_old = np.linspace(0.0, 1.0, len(sig), endpoint=False)
    x_new = np.linspace(0.0, 1.0, n_out, endpoint=False)
    return np.interp(x_new, x_old, sig)


def wsola_extend_loop(seg, target_dur=2.25):
    """
    Extends an authentic constant-RPM combustion recording window into a long (2.0-2.5 s),
    phase-coherent loop core using correlation-locked WSOLA grain overlap-add.
    """
    seg = highpass_dc(seg, 30.0)
    target_n = max(int(1.8 * SR), int(round(target_dur * SR)))

    grain_n = max(int(0.24 * SR), min(int(0.42 * SR), len(seg) // 2))
    xfade = max(512, min(int(0.095 * SR), grain_n // 3))
    step_out = grain_n - xfade

    if len(seg) < target_n + xfade + 512:
        rng = np.random.default_rng(int(abs(np.sum(seg[:32])) * 1000) % 99991 + 7)
        out = np.zeros(target_n + xfade * 2, dtype=np.float64)
        g0 = seg[:grain_n].copy()
        out[:grain_n] = g0
        write_pos = step_out
        theta = np.linspace(0.0, np.pi * 0.5, xfade, endpoint=False)
        fade_out = np.cos(theta)
        fade_in = np.sin(theta)
        max_cand = max(64, len(seg) - grain_n - 16)

        while write_pos + grain_n <= len(out):
            anchor = out[write_pos : write_pos + xfade]
            base_off = int(rng.integers(0, max_cand)) if max_cand > 64 else 0
            lo = max(0, base_off - int(0.06 * SR))
            hi = min(max_cand, base_off + int(0.06 * SR))
            best_off = base_off
            best_corr = -1e18
            for cand in range(lo, max(lo + 1, hi), 3):
                c = float(np.dot(anchor, seg[cand : cand + xfade]))
                if c > best_corr:
                    best_corr = c
                    best_off = cand
            grain = seg[best_off : best_off + grain_n].copy()
            out[write_pos : write_pos + xfade] = anchor * fade_out + grain[:xfade] * fade_in
            out[write_pos + xfade : write_pos + grain_n] = grain[xfade:]
            write_pos += step_out
        seg = out[: target_n + xfade * 2]

    start_idx = min(256, len(seg) // 16)
    wrap_xf = max(512, min(int(0.11 * SR), len(seg) // 6))
    raw_end = min(len(seg) - wrap_xf - 32, start_idx + target_n)
    lo = max(start_idx + wrap_xf + 512, raw_end - 2600)
    hi = min(len(seg) - wrap_xf - 1, raw_end + 1400)
    tmpl = seg[start_idx : start_idx + wrap_xf]
    best_end = raw_end
    best_corr = -1e18
    for cand in range(lo, max(lo + 1, hi), 2):
        c = float(np.dot(tmpl, seg[cand : cand + wrap_xf]))
        if c > best_corr:
            best_corr = c
            best_end = cand

    body = seg[start_idx:best_end].copy()
    tail = seg[best_end : best_end + wrap_xf].copy()
    theta = np.linspace(0.0, np.pi * 0.5, wrap_xf, endpoint=False)
    body[:wrap_xf] = body[:wrap_xf] * np.sin(theta) + tail * np.cos(theta)
    return body


def safe_master_level(sig, target_rms=0.195, max_peak=0.68):
    sig = highpass_dc(sig, 30.0)
    rms = float(np.sqrt(np.mean(sig ** 2)))
    if rms > 1e-6:
        sig = sig * (target_rms / rms)
    peak = float(np.max(np.abs(sig))) if len(sig) else 0.0
    if peak > max_peak:
        sig = np.tanh(sig * (max_peak / peak) * 1.12) * (max_peak / np.tanh(1.12))
    return sig.astype(np.float64)


def wrap_for_vorbis_loop(core, target_rms=0.195, max_peak=0.68):
    leveled = safe_master_level(core, target_rms=target_rms, max_peak=max_peak)
    cur_rms = float(np.sqrt(np.mean(leveled ** 2)))
    if 1e-5 < cur_rms < target_rms * 0.85:
        leveled = np.tanh((leveled / cur_rms) * target_rms * 1.1) * 0.85
        leveled = safe_master_level(leveled, target_rms=target_rms, max_peak=max_peak)
    pad_n = int(round(LOOP_PAD_SEC * SR))
    if len(leveled) <= pad_n + 64:
        leveled = np.tile(leveled, 2)
    pre = leveled[-pad_n:].copy()
    post = leveled[:pad_n].copy()
    full = np.concatenate([pre, leveled, post])
    nf = min(180, len(full) // 16)
    full[:nf] *= np.linspace(0.0, 1.0, nf)
    full[-nf:] *= np.linspace(1.0, 0.0, nf)
    loop_start = pad_n / SR
    loop_end = (pad_n + len(leveled)) / SR
    return full.astype(np.float32), round(loop_start, 5), round(loop_end, 5)


def make_oneshot(sig, attack_s=0.005, release_s=0.08, target_rms=0.22, max_peak=0.70):
    sig = bandpass_eq(sig, 30.0, 9400.0)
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


def find_best_engine_slice(sig, min_hz, max_hz, hint_t=None, win_sec=0.95, avoid_times=None):
    """
    Locates the purest pitch-stable combustion harmonic segment within [min_hz, max_hz],
    searching around hint_t (plus full-track fallback) and avoiding reuse of already extracted segments.
    """
    win = int(0.42 * SR)
    local_hop = int(0.18 * SR)
    global_hop = int(0.42 * SR)
    freqs = np.fft.rfftfreq(win, 1.0 / SR)
    hann = np.hanning(win)
    mask_l = (freqs >= 45) & (freqs <= 550)
    mask_m = (freqs > 550) & (freqs <= 2400)
    mask_h = (freqs > 2400) & (freqs <= 8500)
    mask_f0 = (freqs >= min_hz) & (freqs <= max_hz)
    overall_rms = float(np.sqrt(np.mean(sig[::16].astype(np.float64) ** 2))) + 1e-6

    def scan_range(start_sample, end_sample, hop):
        b_score = -1e18
        b_t = None
        b_f0 = (min_hz + max_hz) * 0.5
        for i in range(start_sample, max(start_sample + 1, end_sample), hop):
            t_cur = i / SR
            if avoid_times and any(abs(t_cur - at) < 1.3 for at in avoid_times):
                continue
            seg = sig[i : i + win].astype(np.float64)
            nxt = sig[i + local_hop : i + local_hop + win].astype(np.float64)
            if len(seg) < win or len(nxt) < win:
                continue
            r0 = float(np.sqrt(np.mean(seg ** 2)))
            if r0 < overall_rms * 0.22:
                continue
            sp0 = np.abs(np.fft.rfft((seg - np.mean(seg)) * hann))
            sp1 = np.abs(np.fft.rfft((nxt - np.mean(nxt)) * hann))
            e0 = float(np.sum(sp0 ** 2)) + 1e-12
            fl = float(np.sum(sp0[mask_l] ** 2)) / e0
            fm = float(np.sum(sp0[mask_m] ** 2)) / e0
            fh = float(np.sum(sp0[mask_h] ** 2)) / e0
            if fl < 0.20 or fm < 0.05 or fh > 0.45 or fh < 0.004:
                continue
            if not np.any(mask_f0):
                continue
            bm = freqs[mask_f0]
            bs = sp0[mask_f0]
            pk = float(np.max(bs))
            strong = np.where(bs >= pk * 0.36)[0]
            f0 = float(bm[strong[0]]) if len(strong) else float(bm[np.argmax(bs)])

            f1 = estimate_fundamental_hz(nxt, min_hz * 0.85, max_hz * 1.15)
            pitch_stab = max(0.0, 1.0 - abs(f1 - f0) / max(30.0, f0) * 5.0)
            m2 = (freqs >= 1.85 * f0) & (freqs <= 2.15 * f0)
            m3 = (freqs >= 2.80 * f0) & (freqs <= 3.20 * f0)
            h2 = float(np.max(sp0[m2]) / max(1e-9, pk)) if np.any(m2) else 0.0
            h3 = float(np.max(sp0[m3]) / max(1e-9, pk)) if np.any(m3) else 0.0
            cos = float(np.dot(sp0, sp1) / ((np.linalg.norm(sp0) + 1e-9) * (np.linalg.norm(sp1) + 1e-9)))
            hint_bonus = 0.0 if hint_t is None else max(0.0, 0.18 - abs(t_cur - hint_t) * 0.025)
            score = cos + 0.45 * pitch_stab + 0.35 * min(h2, 1.0) + 0.25 * min(h3, 1.0) + 0.25 * min(fm * 2.5, 1.0) + hint_bonus
            if score > b_score:
                b_score = score
                b_t = t_cur
                b_f0 = f0
        return b_score, b_t, b_f0

    start_s = 0 if hint_t is None else max(0, int((hint_t - 9.0) * SR))
    end_s = len(sig) - win * 2 if hint_t is None else min(len(sig) - win * 2, int((hint_t + 9.0) * SR))
    hop_init = global_hop if hint_t is None else local_hop
    score, best_t, best_f0 = scan_range(start_s, end_s, hop_init)

    if best_t is None or score < 0.7:
        g_score, g_t, g_f0 = scan_range(0, len(sig) - win * 2, global_hop)
        if g_t is not None and (best_t is None or g_score > score):
            best_t, best_f0 = g_t, g_f0

    if best_t is None:
        best_t = hint_t or 1.0

    extracted = slice_sec(sig, max(0.0, best_t - 0.12), min(len(sig) / SR, best_t + win_sec))
    return extracted, best_f0, best_t


def find_crackle_burst(sig, hint_t=None):
    """Extracts a sharp real exhaust overrun/backfire burst around high crest-factor events."""
    win = int(0.32 * SR)
    hop = int(0.08 * SR)
    overall_rms = float(np.sqrt(np.mean(sig[::16].astype(np.float64) ** 2))) + 1e-6
    lo = 0 if hint_t is None else max(0, int((hint_t - 4.0) * SR))
    hi = len(sig) - win if hint_t is None else min(len(sig) - win, int((hint_t + 4.0) * SR))
    best_cr = -1.0
    best_i = lo
    for i in range(lo, max(lo + 1, hi), hop):
        seg = sig[i : i + win].astype(np.float64)
        r = float(np.sqrt(np.mean(seg ** 2)))
        if r < overall_rms * 0.42:
            continue
        cr = float(np.max(np.abs(seg))) / max(1e-6, r)
        if cr > best_cr:
            best_cr = cr
            best_i = i
    return bandpass_eq(sig[best_i : best_i + int(0.38 * SR)].astype(np.float64), 55.0, 6800.0)


def make_real_band_stem(src_sig, car_id, min_hz, max_hz, hint_t, target_hz, dur, rms, avoid_times=None, tilt_low=32.0, tilt_hi=9600.0):
    raw_seg, _approx_f0, chosen_t = find_best_engine_slice(
        src_sig, min_hz, max_hz, hint_t=hint_t, win_sec=0.95, avoid_times=avoid_times
    )
    stabilized, measured_f0 = dechirp_constant_rpm(raw_seg, min_hz, max_hz)
    sculpted = sculpt_gt3_character(bandpass_eq(stabilized, tilt_low, tilt_hi), car_id)
    # Keep natural pitch trim inside [0.80, 1.24] to preserve realistic timbre
    factor = float(np.clip(target_hz / max(36.0, measured_f0), 0.80, 1.24))
    trimmed = pitch_resample(sculpted, factor)
    core = wsola_extend_loop(trimmed, target_dur=dur)
    padded, ls, le = wrap_for_vorbis_loop(core, target_rms=rms, max_peak=0.68)
    return padded, ls, le, core, measured_f0, chosen_t, factor


def make_start_sample(crank_wav, idle_core, pitch_crank=1.0):
    crank = bandpass_eq(slice_sec(pitch_resample(crank_wav, pitch_crank), 0.04, 0.72), 42.0, 7400.0)
    flare = wsola_extend_loop(pitch_resample(idle_core[: int(0.9 * SR)], 1.20), target_dur=0.72)[: int(0.72 * SR)]
    flare *= np.linspace(1.26, 0.80, len(flare))
    xf = min(int(0.11 * SR), len(crank) // 3, len(flare) // 3)
    theta = np.linspace(0.0, np.pi * 0.5, xf, endpoint=False)
    out = np.empty(len(crank) + len(flare) - xf, dtype=np.float64)
    out[: len(crank) - xf] = crank[:-xf]
    out[len(crank) - xf : len(crank)] = crank[-xf:] * np.cos(theta) + flare[:xf] * np.sin(theta)
    out[len(crank) :] = flare[xf:]
    return make_oneshot(out, attack_s=0.010, release_s=0.14, target_rms=0.21, max_peak=0.68)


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
    return make_oneshot(spindown * fade, attack_s=0.008, release_s=0.12, target_rms=0.17, max_peak=0.62)


def make_shift_sample(mech_wav, bark_core, pop_src=None, upshift=True):
    mech = bandpass_eq(slice_sec(mech_wav, 0.0, 0.11), 65.0, 5600.0) * 0.58
    bark = pitch_resample(bark_core[: int(0.6 * SR)], 1.06 if upshift else 1.18)
    seg = bark[: int((0.23 if upshift else 0.35) * SR)].copy()
    t = np.linspace(0.0, 1.0, len(seg))
    env = (0.28 + 0.72 * np.clip((t - 0.20) / 0.32, 0.0, 1.0)) if upshift else (
        np.sin(np.pi * np.clip(t / 0.62, 0.0, 1.0)) * 0.92 + 0.25 * (1.0 - t)
    )
    out = np.zeros(max(len(mech), len(seg)), dtype=np.float64)
    out[: len(mech)] += mech
    out[: len(seg)] += seg * env * 0.88
    if not upshift and pop_src is not None:
        lp = min(len(out), len(pop_src))
        out[:lp] += pop_src[:lp] * 0.42
    return make_oneshot(out, attack_s=0.005, release_s=0.08, target_rms=0.22, max_peak=0.68)


def make_backfire_sample(pop_src, overrun_core):
    p1 = bandpass_eq(pop_src[: int(0.14 * SR)], 65.0, 6800.0) * 0.80
    bark = bandpass_eq(overrun_core[: int(0.32 * SR)], 65.0, 5000.0) * 0.54
    n = int(0.38 * SR)
    out = np.zeros(n, dtype=np.float64)
    out[: len(p1)] += p1
    off2 = int(0.085 * SR)
    l2 = min(len(p1), n - off2)
    out[off2 : off2 + l2] += p1[:l2] * 0.58
    out[: len(bark)] += bark
    return make_oneshot(out, attack_s=0.004, release_s=0.10, target_rms=0.22, max_peak=0.68)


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
    print(f"Rebuilding pitch-stabilized CC-BY multi-band GT3 engine stems from: {CCBY_ROOT}", flush=True)

    start_crank_a = load_mono(os.path.join(SRC_ROOT, "oga_startup_02.wav"))
    start_crank_b = load_mono(os.path.join(SRC_ROOT, "oga_generic_start.wav"))
    bump_front = load_mono(os.path.join(SRC_ROOT, "stunt_rally", "sounds", "bump_front.wav"))
    bump_rear = load_mono(os.path.join(SRC_ROOT, "stunt_rally", "sounds", "bump_rear.wav"))

    cache = {}
    def get_ccby(fname):
        if fname not in cache:
            cache[fname] = load_mono(os.path.join(CCBY_ROOT, fname))
        return cache[fname]

    cars_cfg = {
        "bmw-m4-gt3": {
            "crank": start_crank_a,
            "crank_p": 1.06,
            "pop_file": ("bmw_m3_g80_fi.opus", 38.5),
            "bands": [
                ("idle", "bmw_m4_gts_fi.opus", 48, 92, 20.2, 74.0, 2.30, 0.175),
                ("low", "bmw_m4_gts_fi.opus", 92, 145, 44.6, 112.0, 2.20, 0.190),
                ("mid", "bmw_m4_gts_fi.opus", 138, 205, 10.0, 162.0, 2.15, 0.195),
                ("high", "bmw_m4_gts_fi.opus", 195, 275, 48.4, 224.0, 2.10, 0.200),
                ("redline", "bmw_m3_g80_fi.opus", 225, 365, None, 278.0, 2.00, 0.205),
                ("accel_load", "bmw_m3_g80_fi.opus", 125, 195, 57.7, 178.0, 2.10, 0.195),
                ("decel", "bmw_m3_g80_fi.opus", 95, 165, 20.8, 138.0, 2.15, 0.185),
                ("overrun", "bmw_m4_gts_fi.opus", 72, 135, 39.0, 102.0, 2.20, 0.180),
            ],
        },
        "ferrari-296-gt3": {
            "crank": start_crank_a,
            "crank_p": 1.14,
            "pop_file": ("ferrari_296.opus", 22.0),
            "bands": [
                ("idle", "ferrari_296.opus", 48, 92, 25.0, 74.0, 2.30, 0.175),
                ("low", "ferrari_296.opus", 95, 145, 62.0, 116.0, 2.20, 0.190),
                ("mid", "ferrari_296.opus", 145, 210, 33.6, 172.0, 2.15, 0.195),
                ("high", "ferrari_296.opus", 195, 255, 46.2, 238.0, 2.10, 0.200),
                ("redline", "ferrari_296.opus", 235, 355, None, 294.0, 2.00, 0.205),
                ("accel_load", "ferrari_296.opus", 150, 220, 5.0, 192.0, 2.10, 0.195),
                ("decel", "ferrari_296.opus", 100, 165, 51.6, 142.0, 2.15, 0.185),
                ("overrun", "ferrari_296.opus", 65, 125, 12.0, 100.0, 2.20, 0.180),
            ],
        },
        "lamborghini-huracan-gt3": {
            "crank": start_crank_b,
            "crank_p": 1.16,
            "pop_file": ("huracan_fi_2.opus", 255.0),
            "bands": [
                ("idle", "huracan_fi_1.opus", 55, 98, 90.6, 82.0, 2.30, 0.175),
                ("low", "huracan_fi_2.opus", 95, 148, 55.5, 122.0, 2.20, 0.190),
                ("mid", "huracan_fi_2.opus", 145, 200, 351.5, 178.0, 2.15, 0.195),
                ("high", "huracan_fi_1.opus", 200, 285, 377.0, 246.0, 2.10, 0.200),
                ("redline", "huracan_fi_1.opus", 250, 350, 25.4, 316.0, 2.00, 0.205),
                ("accel_load", "huracan_fi_1.opus", 145, 210, 392.4, 204.0, 2.10, 0.195),
                ("decel", "huracan_fi_2.opus", 125, 185, 185.5, 158.0, 2.15, 0.185),
                ("overrun", "huracan_fi_2.opus", 95, 145, 310.5, 118.0, 2.20, 0.180),
            ],
        },
        "mercedes-amg-gt3": {
            "crank": start_crank_a,
            "crank_p": 0.90,
            "pop_file": ("amg_gt_fi.opus", 32.4),
            "bands": [
                ("idle", "amg_gt_fi.opus", 45, 88, 41.8, 62.0, 2.30, 0.175),
                ("low", "amg_gt_fi.opus", 88, 140, 58.4, 98.0, 2.20, 0.190),
                ("mid", "amg_gt_fi.opus", 132, 195, 75.8, 142.0, 2.15, 0.195),
                ("high", "amg_gt_fi.opus", 185, 285, 14.0, 196.0, 2.10, 0.200),
                ("redline", "amg_gt_fi.opus", 225, 340, 79.6, 252.0, 2.00, 0.205),
                ("accel_load", "amg_c63_w205.opus", 130, 200, None, 162.0, 2.10, 0.195),
                ("decel", "amg_c63_w205.opus", 90, 150, 90.2, 124.0, 2.15, 0.185),
                ("overrun", "amg_c63_w205.opus", 62, 118, 35.7, 88.0, 2.20, 0.180),
            ],
        },
        "bentley-continental-gt3": {
            "crank": start_crank_b,
            "crank_p": 0.86,
            "pop_file": ("bentley_cont_gt.opus", 101.5),
            "bands": [
                ("idle", "bentley_cont_gt.opus", 48, 88, None, 64.0, 2.30, 0.175),
                ("low", "bentley_cont_gt.opus", 85, 130, None, 96.0, 2.20, 0.190),
                ("mid", "bentley_cont_gt.opus", 125, 185, None, 138.0, 2.15, 0.195),
                ("high", "bentley_cont_gt.opus", 180, 260, None, 192.0, 2.10, 0.200),
                ("redline", "bentley_cont_gt.opus", 205, 310, None, 240.0, 2.00, 0.205),
                ("accel_load", "bentley_cont_gt.opus", 135, 195, None, 158.0, 2.10, 0.195),
                ("decel", "bentley_cont_gt.opus", 95, 155, None, 122.0, 2.15, 0.185),
                ("overrun", "bentley_cont_gt.opus", 65, 115, None, 86.0, 2.20, 0.180),
            ],
        },
        "ford-mustang-gt3": {
            "crank": start_crank_a,
            "crank_p": 0.84,
            "pop_file": ("mustang_mod.opus", 198.6),
            "bands": [
                ("idle", "mustang_gt_s550.opus", 45, 88, 22.5, 62.0, 2.30, 0.175),
                ("low", "mustang_gt_s550.opus", 86, 135, 20.0, 96.0, 2.20, 0.190),
                ("mid", "mustang_mod.opus", 132, 195, 15.4, 138.0, 2.15, 0.195),
                ("high", "mustang_mod.opus", 185, 255, 318.4, 192.0, 2.10, 0.200),
                ("redline", "mustang_mod.opus", 225, 330, 508.6, 248.0, 2.00, 0.205),
                ("accel_load", "mustang_mod.opus", 155, 235, 420.0, 168.0, 2.10, 0.195),
                ("decel", "mustang_gt_s550.opus", 115, 185, 30.2, 128.0, 2.15, 0.185),
                ("overrun", "mustang_mod.opus", 75, 130, 51.2, 92.0, 2.20, 0.180),
            ],
        },
    }

    manifest = {"engines": {}, "sfx": {}}
    total_bytes = 0

    for car_id, cfg in cars_cfg.items():
        manifest["engines"][car_id] = {}
        cores = {}
        used_times = {}
        print(f"Building {car_id}...", flush=True)

        for name, src_fname, lo_hz, hi_hz, hint_t, target_hz, dur, rms in cfg["bands"]:
            src_sig = get_ccby(src_fname)
            avoid = used_times.setdefault(src_fname, [])
            padded, ls, le, core, f0_meas, t_chosen, factor = make_real_band_stem(
                src_sig, car_id, lo_hz, hi_hz, hint_t, target_hz, dur, rms, avoid_times=avoid
            )
            avoid.append(t_chosen)
            cores[name] = core
            rel = f"engines/{car_id}/{name}.ogg"
            _, sz = save_ogg(rel, padded, channels=1)
            total_bytes += sz
            manifest["engines"][car_id][name] = {
                "path": f"./audio/{rel}",
                "bytes": sz,
                "dur": round(len(padded) / SR, 3),
                "loopStart": ls,
                "loopEnd": le,
                "srcFreqHz": round(f0_meas, 1),
                "targetHz": round(target_hz, 1),
                "resampleFactor": round(factor, 3),
            }
            print(f"  {name:11s} t={t_chosen:6.2f}s srcHz={f0_meas:5.1f} -> factor={factor:.2f} dur={len(padded)/SR:.2f}s", flush=True)

        pop_fname, pop_hint = cfg["pop_file"]
        pop_src = find_crackle_burst(get_ccby(pop_fname), hint_t=pop_hint)
        upshift = make_shift_sample(bump_front, cores["high"], upshift=True)
        downshift = make_shift_sample(bump_rear, cores["mid"], pop_src=pop_src, upshift=False)
        backfire = make_backfire_sample(pop_src, cores["overrun"])
        start_s = make_start_sample(cfg["crank"], cores["idle"], pitch_crank=cfg["crank_p"])
        cache.clear()
        stop_s = make_stop_sample(cores["idle"])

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

    # SFX & Environment Stems (keep crisp zero-clipping masters)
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

    tyre_screech, ts_ls, ts_le = wrap_for_vorbis_loop(wsola_extend_loop(bandpass_eq(tyre_squeal_raw, 180, 6200), 1.95), 0.15, 0.58)
    roll_base = bandpass_eq(mix_n(slice_sec(terrain1, 0.0, 1.0), 0.55, slice_sec(rumble_raw, 1.0, 2.0), 0.45), 40, 1100)
    tyre_rolling, tr_ls, tr_le = wrap_for_vorbis_loop(wsola_extend_loop(roll_base, 1.65), 0.14, 0.52)

    kerb_cell = np.zeros(int(0.082 * SR), dtype=np.float64)
    bf = slice_sec(bump_front, 0.0, 0.065) * 0.55
    t3 = slice_sec(terrain3, 0.08, 0.145) * 0.35
    kerb_cell[: len(bf)] += bf
    kerb_cell[: len(t3)] += t3
    kerb_rumble, kr_ls, kr_le = wrap_for_vorbis_loop(wsola_extend_loop(np.tile(kerb_cell, 16), 1.65), 0.16, 0.56)

    gravel_loop, gr_ls, gr_le = wrap_for_vorbis_loop(wsola_extend_loop(bandpass_eq(gravel_raw, 80, 6800), 1.85), 0.15, 0.56)
    brake_base = bandpass_eq(mix_n(slice_sec(crash_screech, 0.1, 1.5), 0.45, slice_sec(rumble_raw, 2.0, 3.4), 0.45), 90, 2800)
    brake_rasp, br_ls, br_le = wrap_for_vorbis_loop(wsola_extend_loop(brake_base, 1.65), 0.14, 0.54)

    nitro_base = bandpass_eq(mix_n(slice_sec(boost_raw, 0.25, 1.55), 0.4, slice_sec(wind_raw, 0.1, 1.4), 0.6), 90, 4800)
    nitro_whoosh, ni_ls, ni_le = wrap_for_vorbis_loop(wsola_extend_loop(nitro_base, 1.55), 0.14, 0.54)

    crowd_base = bandpass_eq(mix_n(slice_sec(ambience_raw, 1.0, 3.5), 0.65, slice_sec(wind_raw, 0.2, 2.7), 0.35), 110, 2200)
    crowd_amb, cr_ls, cr_le = wrap_for_vorbis_loop(wsola_extend_loop(crowd_base, 2.2), 0.12, 0.48)

    tunnel_base = bandpass_eq(mix_n(slice_sec(rumble_raw, 3.0, 5.2), 0.6, slice_sec(wind_raw, 0.2, 2.4), 0.4), 90, 750)
    tunnel_amb, tu_ls, tu_le = wrap_for_vorbis_loop(wsola_extend_loop(tunnel_base, 2.0), 0.13, 0.50)

    col_light = make_oneshot(crash_light_raw, attack_s=0.004, release_s=0.10, target_rms=0.19, max_peak=0.66)
    col_heavy = make_oneshot(crash_heavy_raw, attack_s=0.004, release_s=0.14, target_rms=0.22, max_peak=0.70)

    rng = np.random.default_rng(42)
    ir_len = int(0.65 * SR)
    t_ir = np.linspace(0.0, 0.65, ir_len)
    decay = np.exp(-t_ir * 6.8) * (1.0 - np.exp(-t_ir * 120.0))
    ir_l = bandpass_eq(rng.standard_normal(ir_len) * decay, low_hz=220.0, high_hz=2600.0)
    ir_r = bandpass_eq(rng.standard_normal(ir_len) * decay, low_hz=220.0, high_hz=2600.0)
    ir_stereo = np.column_stack([ir_l, ir_r])
    ir_stereo = (ir_stereo / max(1e-6, float(np.max(np.abs(ir_stereo)))) * 0.24).astype(np.float32)

    sfx_loop_items = [
        ("tyre_screech", tyre_screech, ts_ls, ts_le),
        ("tyre_rolling", tyre_rolling, tr_ls, tr_le),
        ("kerb_rumble", kerb_rumble, kr_ls, kr_le),
        ("gravel_loop", gravel_loop, gr_ls, gr_le),
        ("brake_rasp", brake_rasp, br_ls, br_le),
        ("nitro_whoosh", nitro_whoosh, ni_ls, ni_le),
        ("crowd_ambience", crowd_amb, cr_ls, cr_le),
        ("tunnel_ambience", tunnel_amb, tu_ls, tu_le),
    ]
    for name, arr, ls, le in sfx_loop_items:
        rel = f"sfx/{name}.ogg"
        _, sz = save_ogg(rel, arr, channels=1)
        total_bytes += sz
        manifest["sfx"][name] = {
            "path": f"./audio/{rel}",
            "bytes": sz,
            "dur": round(len(arr) / SR, 3),
            "loopStart": ls,
            "loopEnd": le,
        }

    for name, arr, ch in [("collision_light", col_light, 1), ("collision_heavy", col_heavy, 1), ("tunnel_ir", ir_stereo, 2)]:
        rel = f"sfx/{name}.ogg"
        _, sz = save_ogg(rel, arr, channels=ch)
        total_bytes += sz
        manifest["sfx"][name] = {"path": f"./audio/{rel}", "bytes": sz, "dur": round(len(arr) / SR, 3)}

    manifest_fp = os.path.join(OUT_ROOT, "manifest.json")
    with open(manifest_fp, "w", encoding="utf-8") as f:
        json.dump(manifest, f, indent=2)

    write_attribution_doc()
    print(f"DONE! Rebuilt pitch-stabilized 6-car CC-BY + SFX OGG stems ({total_bytes / 1024:.1f} KB total).")


if __name__ == "__main__":
    main()
