# Proposal A — "Golden Hour" · design archive

Source of truth for the approved look is the static mockup in this folder:

- `a-reference.html` — self-contained mockup (1280×720 stage, fonts + HUD CSS transcribed into `assets/css/app.css`).
- `a-reference.png` — rendered capture of the mockup at 1280×720.

## What was transcribed into the dashboard

| Mockup element | Implementation |
|---|---|
| Stage 1280×720 scaled by `--stage-scale` | `#stage` fixed 1280×720, centred and scaled in `assets/js/app.js` `stageScale()` |
| Scene stack (plate, tone, fog wash/bands, canvas, flash, bolt, scrims) | `index.html` `#scene` + `assets/js/scene.js` |
| Top bar (brand, trivia pill, actions) | `index.html` `.top`, `assets/css/app.css` `.top*`, `assets/js/hud.js` |
| Clock block (172 px Inter Tight 300 time, date, holiday chip) | `.clock`, `renderClock()` |
| Hero (animated icon 140 px, 112 px temp, condition/feels/H-L) | `.now`, `renderHero()` |
| Glass rail (6 hours · sun arc · 4 stats) | `.rail`, `renderHours()`, `renderSun()`, `renderStats()` |
| Preview mode (instant transitions, hidden fade/hint) | `html.preview` rules in `app.css` |

## Deliberate differences from the mockup

- **Gallery button** — the mockup shows only the sound button; the build adds a matching 40 px glass gallery button to its left (locked decision).
- **Hourly cells** — the mockup highlights the "now" cell; the rail shows the next six hours (`hourly.slice(1, 7)`) with the first upcoming hour marked `.hr.first`.
- **Icons** — the mockup uses Meteocons-style artwork; the build uses the self-hosted Meteocons SVG set (`assets/icons/wx/` static, `assets/icons/wx-anim/` for the hero).
- **Plate artwork** — the mockup's photo is illustrative; the build ships 48 generated + graded plates (12 distinct compositions — three per season — × 4 lighting slots) in `assets/plates/`, rotating every 7 minutes; see `_tools/grade_plates.py`.
- **Divider** — the trivia pill keeps the thin vertical divider (`<i>`) matching the mockup.

## Parity capture

`.playwright-mcp/golden-hour/phase-6-parity-winter-partly.png` at
`?season=winter&t=16:12&w=partly` reads 4:12 PM · Saturday, December 26 · New Year's Day · in 6 days ·
58° · Partly cloudy · Feels like 56° · H 61° L 44° · 5–10 PM 56° 54° 52° 50° 49° 48° ·
Sets in 37 min · 7:21 AM / 4:49 PM · 8 mph SW · 54% · 32 · Good · 1.2 · Low.
