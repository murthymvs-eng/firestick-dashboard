# Third-party assets

## Meteocons — weather icons

- Files: `assets/icons/wx/*.svg` (static set) and `assets/icons/wx-anim/*.svg` (animated set, used for the hero icon only)
- Source: https://github.com/basmilius/weather-icons (package `@meteocons/svg`, 3.0.0-next.10)
- License: MIT — Copyright (c) 2020–2024 Bas Milius
- Modifications: none (files copied verbatim; the same 20 slugs in each set)
- Slugs: clear-day, clear-night, mostly-clear-day, mostly-clear-night, partly-cloudy-day,
  partly-cloudy-night, overcast, overcast-night, fog-day, fog-night, drizzle, rain,
  partly-cloudy-day-rain, partly-cloudy-night-rain, snow, partly-cloudy-day-snow,
  partly-cloudy-night-snow, sleet, thunderstorms-day, thunderstorms-night

## Fonts

- `assets/fonts/inter-tight-var.woff2` — Inter Tight variable (wght 300–600), © The Inter Project Authors.
  License: SIL Open Font License 1.1 — https://openfontlicense.org
- `assets/fonts/instrument-sans-var.woff2` — Instrument Sans variable (wght 400–700), © The Instrument Sans Project Authors.
  License: SIL Open Font License 1.1 — https://openfontlicense.org

## Sound

- `assets/sound/*` — generated/synthesised ambience loops and SFX shipped with the project (see README).

## Weather data

- Open-Meteo forecast + air-quality APIs (keyless, CC BY 4.0 — https://open-meteo.com/en/license).
  Runtime data is fetched directly from `api.open-meteo.com` / `air-quality-api.open-meteo.com`;
  no data is bundled.
