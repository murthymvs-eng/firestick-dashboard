#!/usr/bin/env python3
"""Generate season master candidates for the Golden Hour plate library."""
import json, os, subprocess, sys, time

ROOT = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(ROOT, "plates-src", "candidates")
GEN = os.path.expanduser("~/.config/opencode/skills/comfyui-image-gen/qwen_image.py")
os.makedirs(OUT, exist_ok=True)

BASE = ("Photorealistic landscape photograph of the Sierra Nevada foothills near El Dorado Hills, Northern California. "
        "Wide view across rolling rangeland hills dotted with scattered live oak trees, a calm blue lake winding through the valley floor at mid-distance, "
        "layered blue mountain ridges along the horizon, a vast open sky filling the top half with soft scattered clouds. "
        "Horizon across the middle of the frame, darker detailed grassy foreground in the lower corners. "
        "{season} "
        "Warm low sun from the left, crisp natural colors, deep focus, shot on a full-frame camera, 35mm lens, f/8, ISO 100. "
        "No text, no people, no buildings, no roads, no fences, no watermarks.")

SEASONS = {
    "autumn": ("Autumn: dry golden-amber grass covering the rolling hills, oaks with warm amber and russet foliage, "
               "gentle haze over the distant blue ridges, soft peach and gold clouds, late afternoon golden hour light."),
    "winter": ("Winter: snow dusting the distant mountain ridge tops, frosted pale grass on the rolling hills, bare oak trees, "
               "crisp clear cold air, cool blue sky with thin wispy clouds, low warm winter sun from the left."),
    "spring": ("Spring: lush emerald green grass covering the rolling hills, patches of yellow and orange wildflowers, fresh green oaks, "
               "soft white cumulus clouds, clear fresh air, bright warm late-afternoon sun from the left."),
    "summer": ("Summer: sun-dried golden grass on the rolling hills, deep green oaks, clear deep-blue sky with a few small bright clouds near the horizon, "
               "warm dry haze over the far ridges, warm late-afternoon sun from the left."),
}

JOBS = [
    ("win-a", "winter", 7201), ("win-b", "winter", 7202), ("win-c", "winter", 7203),
    ("spr-a", "spring", 7211), ("spr-b", "spring", 7212), ("spr-c", "spring", 7213),
    ("sum-a", "summer", 7221), ("sum-b", "summer", 7222), ("sum-c", "summer", 7223),
    ("aut-a", "autumn", 7231), ("aut-b", "autumn", 7232),
]

manifest_path = os.path.join(OUT, "manifest.json")
manifest = []
for prefix, season, seed in JOBS:
    prompt = BASE.format(season=SEASONS[season])
    cmd = [sys.executable, GEN, prompt, "--width", "1536", "--height", "864", "--steps", "8", "--cfg", "1.0",
           "--seed", str(seed), "--prefix", prefix, "-o", OUT, "--json"]
    t0 = time.time()
    print(f"[JOB] {prefix} season={season} seed={seed}", flush=True)
    try:
        r = subprocess.run(cmd, capture_output=True, text=True, timeout=1500)
    except subprocess.TimeoutExpired:
        print(f"[FAIL] {prefix} timeout", flush=True)
        continue
    out = (r.stdout or "").strip().splitlines()
    data = None
    for line in reversed(out):
        if line.startswith("{"):
            try:
                data = json.loads(line)
                break
            except Exception:
                pass
    if r.returncode != 0 or not data:
        print(f"[FAIL] {prefix} rc={r.returncode} stderr={r.stderr[-400:]} stdout={r.stdout[-300:]}", flush=True)
        continue
    entry = {"prefix": prefix, "season": season, "seed": seed, "files": data.get("files", []), "secs": round(time.time() - t0, 1)}
    manifest.append(entry)
    with open(manifest_path, "w") as fh:
        json.dump(manifest, fh, indent=1)
    print(f"[OK] {prefix} {entry['files']} in {entry['secs']}s", flush=True)
print("[DONE] generated", len(manifest), "candidates", flush=True)
