# Golden Hour — Fire TV kiosk dashboard

A full-screen weather + clock dashboard for a Fire TV Stick, redesigned as **Golden Hour**: photoreal seasonal landscape plates behind an editorial HUD (oversized clock, live conditions, six-hour rail, sun arc, air quality, UV, rotating trivia, holiday chip).

- **Live dashboard:** https://murthymvs-eng.github.io/firestick-dashboard/
- **Preview gallery (112 captures):** https://murthymvs-eng.github.io/firestick-dashboard/gallery/
- **Location:** El Dorado Hills, California · **Live data:** [Open-Meteo](https://open-meteo.com/) (forecast + air quality, no API key)

![Golden Hour — spring evening, partly cloudy](gallery/spring-1830-partly.jpg)

## What changed in v2

| v1 “Classic” | v2 “Golden Hour” |
|---|---|
| 4 cartoon scene backdrops + PNG sprite overlays | 16 photoreal WebP plates (4 seasons × dawn / day / golden / night) with live canvas rain/snow, fog bands and lightning |
| Rounded blue panels, Nunito | 1280×720 fixed stage scaled to any screen, glass HUD, self-hosted Inter Tight + Instrument Sans |
| Emoji icons | Self-hosted [Meteocons](https://github.com/basmilius/weather-icons) SVG icons (animated hero icon, static hourly rail) |
| 112 PNG gallery captures (~51 MB) | 112 JPEG captures (`gallery/*.jpg`, quality 86, ~11 MB) with neutral time labels |

`v1-classic` is kept as a git tag for instant rollback.

## How it works

### Stage
The UI lives on a fixed **1280×720** stage (`#stage`) centred in the viewport and scaled with `--stage-scale = min(vw/1280, vh/720)` — 1.5× on a 1080p Fire TV output, letterboxed on anything else. No build step, no framework, no runtime CDN: `index.html` loads six classic `defer` scripts (`data → icons → scene → audio → hud → app`) that hang off `window.FD`.

### Seasonal plates and lighting slots
`assets/plates/<season>-<slot>.webp` — 16 graded plates generated from four season masters (`_tools/gen_plates.py` via ComfyUI, then `_tools/grade_plates.py` for deterministic dawn/day/golden/night grades).

- **Season** is picked from the calendar: `spring` Mar 20 – Jun 19 · `summer` Jun 20 – Sep 21 · `autumn` Sep 22 – Dec 19 · `winter` Dec 20 – Mar 19.
- **Slot** is picked from the sun's apparent elevation for the location at the current time (with the standard +0.833° refraction offset, so 0° = sunrise/sunset):
  - `< −6°` → **night**
  - rising and −6°…8° → **dawn**
  - falling and −6°…14° → **golden**
  - otherwise → **day**

Plates crossfade (1.8 s) when the hour changes slot, and the next plate is prefetched after the first paint. Weather overlays sit on top of the plate: tone veil + gradient shift for overcast/fog, drifting fog bands, seeded canvas rain/snow particles, and lightning bolts with a flash overlay in storms. The particle loop runs only while rain, snow or lightning is on screen — dry weather is completely idle (zero `requestAnimationFrame` calls).

### Live data
`assets/js/data.js` fetches Open-Meteo with `America/Los_Angeles`, Fahrenheit and mph:
- forecast: current conditions, hourly (next 24 h), 7-day daily (today's H/L, sunrise/sunset) — refreshed every hour and retried after failures, keeping the last good data on screen;
- air quality: US AQI (green/amber dot) — if it fails, AQI shows `—`;
- UV is interpolated between the current and next hourly value; wind is shown in mph with a 16-point compass.

If the first fetch fails, the clock/date/holiday/sun-arc still render and weather values show `—`; the next retry fills them in.

### Preview URLs
Append any of these to `index.html` (all three are optional and can be combined; gallery captures use all three):

| Param | Values | Effect |
|---|---|---|
| `season` | `spring`, `summer`, `autumn`, `winter` | Force the season plate |
| `t` | `HH:MM` (24 h) | Force the clock, solar position and slot; deterministic date (Sat 26 Dec 2026) |
| `w` | `clear`, `partly`, `cloudy`, `fog`, `rain`, `snow`, `storm` | Force the weather condition and deterministic preset data |

Preview mode is fully offline and deterministic: no network requests, no transitions, boot fade hidden, seeded particles, and in `storm` a single lightning bolt fires ~600 ms after boot. The 112 combinations (`4 seasons × 4 times × 7 conditions`) are what `gallery/` shows.

Example: [`?season=winter&t=16:12&w=partly`](https://murthymvs-eng.github.io/firestick-dashboard/?season=winter&t=16:12&w=partly) → winter golden-hour plate, 4:12 PM, “Sets in 37 min”, 5–10 PM 56° 54° 52° 50° 49° 48°.

### Sound
Web Audio ambience built from the files in `assets/sound/`: wind, rain, brook, snowdrop and crickets loops mixed per season/weather (e.g. rain in wet weather, crickets on clear nights, brook in spring/summer days), plus thunder rumbles during storms and an hourly chime. Browsers block autoplay, so audio unlocks on the first tap / key press (the Stage click target and `#kiosksel` both request fullscreen and unlock audio); a hint appears if sound is still locked after a couple of seconds. Mute is remembered in `localStorage["homedash-sound"]`.

### Kiosk behaviour (preserved from v1)
- Boot fade from `#05070e` (capped at ~2.5 s even if the plate loads slowly; hidden in preview mode).
- `#kiosksel` — invisible 2×2 px focus target in the bottom-left corner; focusing it and clicking/OK enters fullscreen and unlocks audio. The sound and gallery buttons in the top-right are real buttons/links and reachable with the Fire TV remote.
- Context menu is blocked on the stage.
- Trivia rotates every 60 s from a list of 34 facts; holiday chip shows the next US federal holiday countdown; hourly chime on the hour (skipped when `?t=` is set).
- Visibility handling: when the tab/TV is hidden, timers and particle animation pause and audio is suspended; on return everything resumes.
- Self-heal: a heartbeat is stamped every second and every animation frame; if it goes stale > 15 s while the page is visible (checked every 5 s), the page reloads itself.

## Repository layout

```
index.html                  # markup only: scene layers, HUD, script tags
assets/
  css/fonts.css             # self-hosted @font-face (Inter Tight, Instrument Sans)
  css/app.css               # tokens, stage/scene layers, HUD, preview mode, fallbacks
  js/data.js                # config, trivia, presets, Open-Meteo fetch + shaping, solar/slot/season
  js/icons.js               # WMO code -> semantic key -> Meteocons slug/path
  js/scene.js               # plate crossfade/preload, weather veils/fog, canvas rain/snow, lightning
  js/audio.js               # Web Audio ambience + thunder/chime + mute persistence + hints
  js/hud.js                 # DOM renderers: clock, hero, hourly rail, sun arc, stats, trivia
  js/app.js                 # boot, stage scale, timers/heartbeat, kiosk plumbing, self-heal
  fonts/                    # inter-tight-var.woff2, instrument-sans-var.woff2
  icons/wx/                 # 20 static Meteocons SVGs (hourly rail, fallbacks)
  icons/wx-anim/            # 20 animated Meteocons SVGs (hero icon)
  icons/favicon.svg, LICENSE.md
  plates/                   # 16 WebP plates: <season>-<dawn|day|golden|night>.webp
  sky/fog.png               # fog band texture (the only v1 sky asset still used)
  sprites/bolt1-3.png       # lightning bolts
  sound/                    # wind/rain/brook/snowdrop .ogg, crickets/chime/thunder .mp3
gallery/
  index.html                # preview gallery (season tabs, lazy-loaded JPGs)
  <season>-<time>-<weather>.jpg   # 112 captures at 1280×720
_tools/                     # dev-only (Jekyll ignores _-prefixed folders)
  gen_plates.py             # ComfyUI prompts + seeds for the 4 season masters
  grade_plates.py           # deterministic dawn/day/golden/night grading -> assets/plates/*.webp
  capture_gallery.mjs       # Playwright capture of the 112 gallery JPGs
  audit.mjs                 # Playwright audit: overflow, console, network, robustness, perf, budgets
  fixtures/                 # saved Open-Meteo responses used by _design/data-test.html
  plates-src/               # masters + candidates (dev only, git-ignored)
_design/                    # dev test pages + archived Proposal A mockup (not published)
```

## Regenerating things

Start a local server from the repo root (the audit and capture scripts talk to it):

```bash
python3 -m http.server 8140 --bind 127.0.0.1
```

**Gallery captures** (needs Playwright + Chromium; the script also looks in the `npx` cache):

```bash
node _tools/capture_gallery.mjs                      # all 112 → gallery/*.jpg
node _tools/capture_gallery.mjs --season=winter      # one season (28 frames)
node _tools/capture_gallery.mjs --only=winter-1830   # filter by filename
```

Each frame is opened at 1280×720 in preview mode, waits for fonts + the decoded plate + 1.4 s, and saves a JPEG at quality 86. Storm frames freeze the scene loop on the lightning bolt (~700 ms after boot) so the strike is in the still.

**Audit** (same Playwright lookup):

```bash
node _tools/audit.mjs                                              # core + viewports + robustness + perf
node _tools/audit.mjs --sections=core,tests,viewports,robust,perf,budgets,matrix,soak
```

Sections: `core` (live boot, 16 season×slot reps, 7 weather presets, synthetic worst-case stress state), `tests` (`_design/data-test.html` data assertions, `_design/icons-test.html` icons), `viewports` (1280×720, 1920×1080, 1366×768, 1024×768, 800×1280), `robust` (API blocked first-load and mid-session, air quality alone failing, 5 s delayed plates vs. boot-fade cap, localStorage throwing, no-backdrop-filter surfaces, reduced motion), `perf` (idle rAF count, rain/snow/storm FPS, lightning cadence), `budgets` (asset sizes, gzip, no CDN), `matrix` (all 112 preview URLs), `soak` (60 s heap stability in a storm). Writes `audit-report.json` plus screenshots to `--out=DIR` and exits non-zero on any failure.

**Plates** (optional; requires Python + Pillow + NumPy, and ComfyUI on the local GPU box for generation):

```bash
python3 _tools/gen_plates.py       # season master candidates → _tools/plates-src/candidates/
python3 _tools/grade_plates.py     # masters → assets/plates/<season>-<slot>.webp
```

`_design/data-test.html` and `_design/icons-test.html` are self-checking dev pages served by the same local server (`/…/_design/data-test.html`).

## Publish / update

GitHub Pages serves `main` from the repository root; Jekyll ignores `_`-prefixed folders (`_tools/` and `_design/` stay local and are never published).

```bash
git add -A && git commit -m "update" && git push
```

Pages redeploys in ~30 s–2 min. To roll back to the classic dashboard: `git checkout v1-classic` or `git revert` the merge commit and push.

## Fire TV Stick checklist

1. Open https://murthymvs-eng.github.io/firestick-dashboard/ in Silk; wait for the fade; confirm the plate fills the screen with no cropped HUD and no scrollbars.
2. Press OK / tap the screen: it should enter fullscreen and unlock sound (hint disappears; ambience matches the weather).
3. Use the remote D-pad to reach the sound and gallery buttons (top-right); toggle sound, open the gallery, press Back.
4. Leave it running ≥ 30 min in rain or clear weather: no stutter, clock accurate, trivia rotates every minute, data refreshes at the hour.
5. Turn the TV off and back on: the dashboard resumes without a reload, or reloads cleanly via self-heal.

## Credits & licences

- **Meteocons** 3.0.0-next.10 by Bas Milius — MIT (`assets/icons/LICENSE.md`).
- **Inter Tight** (The Inter Project Authors) and **Instrument Sans** (The Instrument Sans Project Authors) — SIL Open Font License 1.1, latin subset variable woff2 files.
- **Open-Meteo** forecast + air-quality APIs — keyless, CC BY 4.0.
- Landscape plates generated locally (ComfyUI / Qwen-Image) and graded with `_tools/grade_plates.py`; sound effects shipped with the project.
