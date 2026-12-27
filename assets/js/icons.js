/* Weather icon mapping — Meteocons 3.0.0-next.10 (MIT, Bas Milius), self-hosted in assets/icons/ */
(function () {
  "use strict";
  var FD = (window.FD = window.FD || {});

  // semantic key -> {day, night} Meteocons slug
  var SLUGS = {
    "clear":         { day: "clear-day", night: "clear-night" },
    "mostly-clear":  { day: "mostly-clear-day", night: "mostly-clear-night" },
    "partly-cloudy": { day: "partly-cloudy-day", night: "partly-cloudy-night" },
    "overcast":      { day: "overcast", night: "overcast-night" },
    "fog":           { day: "fog-day", night: "fog-night" },
    "drizzle":       { day: "drizzle", night: "drizzle" },
    "rain":          { day: "rain", night: "rain" },
    "showers":       { day: "partly-cloudy-day-rain", night: "partly-cloudy-night-rain" },
    "snow":          { day: "snow", night: "snow" },
    "snow-showers":  { day: "partly-cloudy-day-snow", night: "partly-cloudy-night-snow" },
    "sleet":         { day: "sleet", night: "sleet" },
    "thunder":       { day: "thunderstorms-day", night: "thunderstorms-night" }
  };
  var FALLBACK_KEY = "overcast";

  // Slugs present in the self-hosted animated set (verified in Phase 3).
  var ANIMATED = {
    "clear-day": 1, "clear-night": 1, "mostly-clear-day": 1, "mostly-clear-night": 1,
    "partly-cloudy-day": 1, "partly-cloudy-night": 1, "overcast": 1, "overcast-night": 1,
    "fog-day": 1, "fog-night": 1, "drizzle": 1, "rain": 1,
    "partly-cloudy-day-rain": 1, "partly-cloudy-night-rain": 1, "snow": 1,
    "partly-cloudy-day-snow": 1, "partly-cloudy-night-snow": 1, "sleet": 1,
    "thunderstorms-day": 1, "thunderstorms-night": 1
  };

  function slugFor(key, isDay) {
    var m = SLUGS[key] || SLUGS[FALLBACK_KEY];
    return isDay ? m.day : m.night;
  }

  // iconFor(key, isDay, animated|{animated:true}) -> local SVG path.
  // Unknown key -> overcast · missing animated -> static · unknown slug -> overcast.
  function iconFor(key, isDay, opts) {
    var animated = opts === true || !!(opts && opts.animated);
    var slug = slugFor(key, isDay);
    if (animated && ANIMATED[slug]) return "assets/icons/wx-anim/" + slug + ".svg";
    return "assets/icons/wx/" + slug + ".svg";
  }

  function staticFor(key, isDay) { return iconFor(key, isDay, false); }

  function fallbackStatic() { return "assets/icons/wx/" + SLUGS[FALLBACK_KEY].day + ".svg"; }

  FD.icons = { SLUGS: SLUGS, ANIMATED: ANIMATED, FALLBACK_KEY: FALLBACK_KEY, slugFor: slugFor, iconFor: iconFor, staticFor: staticFor, fallbackStatic: fallbackStatic };
})();
