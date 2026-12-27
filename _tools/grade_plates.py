#!/usr/bin/env python3
"""Grade the season scene masters into dawn / day / golden / night plates.

Three distinct landscape compositions per season (12 scenes) x 4 lighting slots = 48 WebPs:
assets/plates/<season>-<slot>-<1|2|3>.webp. Deterministic: same master + recipe -> same plate.
Usage: python3 _tools/grade_plates.py [--preview]
"""
import os, sys, glob
import numpy as np
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "_tools", "plates-src")
CAND = os.path.join(SRC, "candidates")
OUT = os.path.join(ROOT, "assets", "plates")
os.makedirs(OUT, exist_ok=True)

SEASONS = ["winter", "spring", "summer", "autumn"]

# Scene 1 keeps the original graded masters; scenes 2-3 use the alternate season candidates.
MASTERS = {
    "winter": [
        os.path.join(SRC, "ref-winter-master.png"),
        os.path.join(CAND, "win-b_00001_.png"),
        os.path.join(CAND, "win-c_00001_.png"),
    ],
    "spring": [
        os.path.join(SRC, "ref-spring-master.png"),
        os.path.join(CAND, "spr-b_00001_.png"),
        os.path.join(CAND, "spr-c_00001_.png"),
    ],
    "summer": [
        os.path.join(SRC, "ref-summer-master.png"),
        os.path.join(CAND, "sum-b_00001_.png"),
        os.path.join(CAND, "sum-c_00001_.png"),
    ],
    "autumn": [
        os.path.join(SRC, "ref-golden-master.png"),
        os.path.join(CAND, "aut-a_00001_.png"),
        os.path.join(CAND, "aut-b_00001_.png"),
    ],
}

rng = np.random.default_rng(20261226)

def to_f(im):
    return np.asarray(im.convert("RGB"), dtype=np.float32) / 255.0

def to_im(a):
    return Image.fromarray(np.clip(a * 255.0 + 0.5, 0, 255).astype(np.uint8), "RGB")

def smoothstep(e0, e1, x):
    t = np.clip((x - e0) / (e1 - e0), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)

def luma(a):
    return 0.2126 * a[..., 0] + 0.7152 * a[..., 1] + 0.0722 * a[..., 2]

def sat(a, s):
    y = luma(a)[..., None]
    return y + (a - y) * s

def contrast(a, c):
    return 0.5 + (a - 0.5) * c

def gain(a, r, g, b):
    return a * np.array([r, g, b], dtype=np.float32)

def screen(a, glow):
    """glow: (h,w,3) additive screen layer in 0..1"""
    return 1.0 - (1.0 - np.clip(a, 0, 1)) * (1.0 - np.clip(glow, 0, 1))

def radial(xx, yy, cx, cy, rx, ry, power=2.0):
    d = np.sqrt(((xx - cx) / rx) ** 2 + ((yy - cy) / ry) ** 2)
    return np.clip(1.0 - d, 0.0, 1.0) ** power

def vignette(a, xx, yy, amount, cx=0.5, cy=0.5):
    r = np.sqrt(((xx - cx) / 0.75) ** 2 + ((yy - cy) / 0.75) ** 2)
    v = 1.0 - amount * smoothstep(0.45, 1.1, r)
    return a * v[..., None]

def grain(a, sigma=0.006):
    n = rng.normal(0.0, sigma, a.shape[:2]).astype(np.float32)
    return a + n[..., None]

def grade_day(a, xx, yy, season):
    x = a.copy()
    x = gain(x, 1.0, 1.0, 1.0)
    x = contrast(x, 1.04)
    if season == "autumn":
        # pull the warm golden master toward clean afternoon light
        x = gain(x, 0.955, 1.0, 1.055)
        x = contrast(x, 1.03)
    x = np.clip(x * 1.03, 0, 1)
    x = sat(x, 1.04)
    return x

def grade_golden(a, xx, yy, season):
    x = np.clip(a, 0, 1).copy()
    y = luma(x)
    hi = smoothstep(0.40, 0.95, y)[..., None]
    sh = (1.0 - smoothstep(0.02, 0.50, y))[..., None]
    if season == "autumn":
        # the approved reference is already golden hour: keep it, just a touch richer
        x = contrast(x, 1.025)
        x = sat(x, 1.03)
        x = gain(x, 1.015, 1.0, 0.985)
        glow = radial(xx, yy, 0.10, 0.42, 0.50, 0.38, 1.7) * 0.07
        x = screen(x, glow[..., None] * np.array([1.0, 0.70, 0.40], dtype=np.float32))
        x = vignette(x, xx, yy, 0.22)
        return np.clip(x * 0.985, 0, 1)
    # warm the highlights, deepen contrast, pull the sky top toward dusk blue
    x = x * (1.0 + hi * np.array([0.10, 0.015, -0.155], dtype=np.float32))
    x = x + sh * np.array([0.012, 0.004, -0.008], dtype=np.float32)
    top = (1.0 - smoothstep(0.0, 0.50, yy))[..., None]
    x = x * (1.0 - top * np.array([0.15, 0.10, 0.00], dtype=np.float32))
    x = contrast(x, 1.09)
    x = sat(x, 1.07)
    x = gain(x, 1.035, 1.0, 0.945)
    x = np.clip(x * 0.965, 0, 1)
    # warm low sun glow hugging the left horizon + a wide amber wash
    glow = radial(xx, yy, 0.08, 0.455, 0.60, 0.28, 1.7) * 0.46
    x = screen(x, glow[..., None] * np.array([1.0, 0.58, 0.30], dtype=np.float32))
    wash = radial(xx, yy, 0.16, 0.40, 0.95, 0.52, 1.4) * 0.17
    x = screen(x, wash[..., None] * np.array([1.0, 0.70, 0.42], dtype=np.float32))
    x = vignette(x, xx, yy, 0.24)
    return np.clip(x, 0, 1)

def grade_dawn(a, xx, yy, season):
    x = np.clip(a, 0, 1).copy()
    y = luma(x)
    sh = (1.0 - smoothstep(0.0, 0.55, y))[..., None]
    sky = (1.0 - smoothstep(0.34, 0.60, yy))[..., None]
    # cool lifted shadows, softer contrast, gentle fade
    x = x + sh * np.array([-0.030, 0.0, 0.070], dtype=np.float32)
    x = 0.5 + (x - 0.5) * 0.92
    x = x * 0.92 + 0.05
    x = sat(x, 0.92)
    # lavender-pink wash from the upper left, peach glow low on the left horizon
    g1 = radial(xx, yy, 0.34, 0.08, 0.92, 0.50, 1.4) * 0.22
    x = screen(x, g1[..., None] * np.array([0.90, 0.50, 0.72], dtype=np.float32))
    g2 = radial(xx, yy, 0.08, 0.46, 0.66, 0.27, 1.7) * 0.46
    g2 = g2 * (0.35 + 0.65 * sky[..., 0])
    x = screen(x, g2[..., None] * np.array([1.0, 0.58, 0.36], dtype=np.float32))
    x = vignette(x, xx, yy, 0.14)
    return np.clip(x, 0, 1)

def grade_night(a, xx, yy, season):
    x = np.clip(a, 0, 1).copy()
    x = x ** 1.20
    x = contrast(x, 1.07)
    x = sat(x, 0.74)
    x = x * np.array([0.360, 0.435, 0.630], dtype=np.float32)   # deep blue moonlit base
    # moonlit lift toward the horizon + soft moon glow upper right (keeps ridges readable)
    hband = np.exp(-((yy - 0.52) / 0.17) ** 2)
    moon = radial(xx, yy, 0.74, 0.16, 0.55, 0.40, 1.6)
    lift = (0.075 * hband + 0.085 * moon)[..., None] * np.array([0.62, 0.78, 1.10], dtype=np.float32)
    x = screen(x, lift)
    y = luma(x)
    deep = (1.0 - smoothstep(0.02, 0.22, y))[..., None]
    x = x + deep * np.array([0.006, 0.014, 0.040], dtype=np.float32)
    x = vignette(x, xx, yy, 0.28)
    return np.clip(x, 0, 1)

GRADERS = {"day": grade_day, "golden": grade_golden, "dawn": grade_dawn, "night": grade_night}
SLOTS = ["dawn", "day", "golden", "night"]

def build(season, slot, a, xx, yy):
    x = GRADERS[slot](a, xx, yy, season)
    x = grain(x, 0.005)
    return np.clip(x, 0, 1)

def main():
    preview_only = "--preview" in sys.argv
    scenes = [(s, i + 1) for s in SEASONS for i in range(len(MASTERS[s]))]
    tw, th = 480, 270
    sheet = Image.new("RGB", (tw * 4, th * len(scenes)), (8, 10, 16))
    big = Image.new("RGB", (640 * 4, 360 * len(scenes)), (8, 10, 16))
    expected = set()
    for row, (season, scene) in enumerate(scenes):
        src = MASTERS[season][scene - 1]
        if not os.path.exists(src):
            raise SystemExit("missing master: " + src + " (run _tools/gen_plates.py first)")
        im = Image.open(src).convert("RGB").resize((1536, 864), Image.LANCZOS)
        a = to_f(im)
        h, w, _ = a.shape
        yy = np.linspace(0, 1, h, dtype=np.float32)[:, None]
        xx = np.linspace(0, 1, w, dtype=np.float32)[None, :]
        for ti, slot in enumerate(SLOTS):
            x = build(season, slot, a, xx, yy)
            out = to_im(x)
            name = f"{season}-{slot}-{scene}.webp"
            expected.add(name)
            if not preview_only:
                dst = os.path.join(OUT, name)
                out.save(dst, "WEBP", quality=80, method=6)
                print(f"{name} {os.path.getsize(dst)//1024} KB", flush=True)
            sheet.paste(out.resize((tw, th), Image.LANCZOS), (ti * tw, row * th))
            if not preview_only:
                big.paste(out.resize((640, 360), Image.LANCZOS), (ti * 640, row * 360))
    sheet.save(os.path.join(SRC, "graded-sheet.jpg"), quality=90)
    if not preview_only:
        # drop plates from older layouts (e.g. the single-scene <season>-<slot>.webp set)
        for old in glob.glob(os.path.join(OUT, "*.webp")):
            if os.path.basename(old) not in expected:
                os.remove(old)
                print("removed stale", os.path.basename(old), flush=True)
        big.save(os.path.join(SRC, "graded-sheet-big.jpg"), quality=88)
    print(f"sheet done ({len(expected)} plates)")

if __name__ == "__main__":
    main()
