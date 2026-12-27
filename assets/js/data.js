/* Data layer: config, trivia, preview datasets, live Open-Meteo fetch + shaping, astronomy & formatting */
(function () {
  "use strict";
  var FD = (window.FD = window.FD || {});

  /* ---------------- config ---------------- */
  var CFG = {
    lat: 38.7249, lng: -121.0930, // El Dorado Hills, CA
    city: "El Dorado Hills", region: "California",
    tz: "America/Los_Angeles",
    refreshMs: 60 * 60 * 1000
  };

  /* ---------------- background scene rotation ----------------
     Three distinct landscape compositions per season (assets/plates/<season>-<slot>-<1..3>.webp).
     The scene advances every ROTATE_MIN minutes and is derived from the local clock so every
     device shows the same scene at the same time; it is continuous across midnight
     (1439/7 = 205 ≡ 1 mod 3, matching the +1 day rollover).
     Preview mode pins the scene to the season's anchor date + preview minutes. */
  var SCENE_COUNT = 3;
  var ROTATE_MIN = 7;

  /* ---------------- trivia (rotates every 60 s; kept short enough for the top pill) ---------------- */
  var TRIVIA = [
    "Honey never goes bad — 3,000-year-old jars from Egyptian tombs are still good to eat.",
    "Octopuses have three hearts and blue blood — two pump to the gills, one to the body.",
    "A group of flamingos is called a flamboyance. A group of otters is a romp!",
    "Bananas are berries, but strawberries aren't — ask any botanist.",
    "More than one million Earths could fit inside the Sun.",
    "Snails can sleep for three years straight when it's dry and food is scarce.",
    "A giraffe's neck has just 7 bones — the same number as yours.",
    "Butterflies taste with their feet to check if a leaf is good for their eggs.",
    "A lightning bolt can reach 30,000 °C — five times hotter than the Sun's surface.",
    "By weight, your bones are stronger than steel — and lighter than plastic.",
    "A day on Venus lasts longer than its year — 243 Earth days per single spin.",
    "Your heart beats about 100,000 times a day — 2.5 billion times in a lifetime.",
    "Sloths move so slowly that algae grows in their fur, hiding them in the trees.",
    "Earth has more trees than the Milky Way has stars — about 3 trillion of them.",
    "A shrimp's heart sits in its head, with its brain down in its body.",
    "Cows have best friends and get stressed when they are apart.",
    "The stapes, in your middle ear, is your smallest bone — smaller than a grain of rice.",
    "Male penguins court their mates by offering the best pebble they can find.",
    "A blue whale's tongue weighs about as much as an elephant.",
    "Falling fast, real raindrops are shaped more like tiny hamburgers.",
    "Bees can recognize human faces and remember them for weeks.",
    "The colossal squid has the biggest eyes of any animal — each over a foot wide!",
    "Kangaroos can't walk backwards — their legs and tail only go forward.",
    "A cheetah can sprint over 70 mph — faster than most drag race cars.",
    "Spider silk is stronger than steel of the same thickness, and far lighter.",
    "Your brain packs about 100 billion neurons, zapping messages nonstop.",
    "Some sea turtles live over 150 years — the oldest known hatched in 1770.",
    "The Moon drifts about an inch and a half farther from Earth every year.",
    "Rainbows are full circles — we only see half from down here on the ground.",
    "A hummingbird's heart can beat more than 1,000 times a minute.",
    "Bamboo can grow more than a foot in a single day.",
    "Sharks are older than trees — they have been swimming for 450 million years.",
    "A sneeze can blast droplets at over 100 miles per hour.",
    "The peregrine falcon dives at over 200 mph — the fastest bird on Earth."
  ];

  /* ---------------- WMO weather codes -> semantic key / label / precipitation ---------------- */
  var WMO = {
    0:  { key: "clear",         label: "Clear",                   precip: null,   fog: false },
    1:  { key: "mostly-clear",  label: "Mainly clear",            precip: null,   fog: false },
    2:  { key: "partly-cloudy", label: "Partly cloudy",           precip: null,   fog: false },
    3:  { key: "overcast",      label: "Overcast",                precip: null,   fog: false },
    45: { key: "fog",           label: "Fog",                     precip: null,   fog: true  },
    48: { key: "fog",           label: "Freezing fog",            precip: null,   fog: true  },
    51: { key: "drizzle",       label: "Light drizzle",           precip: "rain", fog: false },
    53: { key: "drizzle",       label: "Drizzle",                 precip: "rain", fog: false },
    55: { key: "drizzle",       label: "Dense drizzle",           precip: "rain", fog: false },
    56: { key: "sleet",         label: "Freezing drizzle",        precip: "rain", fog: false },
    57: { key: "sleet",         label: "Freezing drizzle",        precip: "rain", fog: false },
    61: { key: "rain",          label: "Light rain",              precip: "rain", fog: false },
    63: { key: "rain",          label: "Rain",                    precip: "rain", fog: false },
    65: { key: "rain",          label: "Heavy rain",              precip: "rain", fog: false },
    66: { key: "sleet",         label: "Freezing rain",           precip: "rain", fog: false },
    67: { key: "sleet",         label: "Freezing rain",           precip: "rain", fog: false },
    71: { key: "snow",          label: "Light snow",              precip: "snow", fog: false },
    73: { key: "snow",          label: "Snow",                    precip: "snow", fog: false },
    75: { key: "snow",          label: "Heavy snow",              precip: "snow", fog: false },
    77: { key: "snow",          label: "Snow grains",             precip: "snow", fog: false },
    80: { key: "showers",       label: "Light rain showers",      precip: "rain", fog: false },
    81: { key: "showers",       label: "Rain showers",            precip: "rain", fog: false },
    82: { key: "showers",       label: "Violent rain showers",    precip: "rain", fog: false },
    85: { key: "snow-showers",  label: "Snow showers",            precip: "snow", fog: false },
    86: { key: "snow-showers",  label: "Heavy snow showers",      precip: "snow", fog: false },
    95: { key: "thunder",       label: "Thunderstorm",            precip: "rain", fog: false },
    96: { key: "thunder",       label: "Thunderstorm with hail",  precip: "rain", fog: false },
    99: { key: "thunder",       label: "Severe thunderstorm",     precip: "rain", fog: false }
  };
  var WMO_FALLBACK = { key: "overcast", label: "Overcast", precip: null, fog: false };

  function wmoInfo(code) {
    if (code == null || isNaN(+code)) return WMO_FALLBACK;
    var c = Math.round(+code);
    if (WMO[c]) return WMO[c];
    if (c >= 51 && c <= 57) return WMO[53];
    if (c >= 61 && c <= 67) return WMO[63];
    if (c >= 71 && c <= 77) return WMO[73];
    if (c >= 80 && c <= 82) return WMO[81];
    if (c >= 85 && c <= 86) return WMO[85];
    if (c >= 95) return WMO[95];
    return WMO_FALLBACK;
  }

  /* ---------------- seasons & preview presets ---------------- */
  // Mid-season sunrise/sunset (minutes after midnight) & UV peak for El Dorado Hills, used only in preview / offline fallback.
  // utcOff = hours Pacific wall-time is behind UTC on the anchor date (PST 8, PDT 7) so solar elevation is location-correct anywhere.
  var SEASON_SUN = {
    winter: { sr: 7 * 60 + 21, ss: 16 * 60 + 49, month: 0,  day: 15, uv: 3.8, utcOff: 8 },
    spring: { sr: 6 * 60 + 45, ss: 19 * 60 + 25, month: 3,  day: 15, uv: 6.5, utcOff: 7 },
    summer: { sr: 5 * 60 + 45, ss: 20 * 60 + 30, month: 6,  day: 15, uv: 9.5, utcOff: 7 },
    autumn: { sr: 7 * 60 + 10, ss: 18 * 60 + 30, month: 9,  day: 15, uv: 5.0, utcOff: 7 }
  };

  // Deterministic weather scenarios for ?w= previews and gallery captures. Wind direction is meteorological (from).
  var WX_PRESETS = {
    clear:  { code: 0,  temp: 62, feels: 62, hi: 66, lo: 45, wind: 5,  windDir: 320, humidity: 38, cloud: 4,   aqi: 28, pop: 0 },
    partly: { code: 2,  temp: 58, feels: 56, hi: 61, lo: 44, wind: 8,  windDir: 225, humidity: 54, cloud: 45,  aqi: 32, pop: 10 },
    cloudy: { code: 3,  temp: 55, feels: 53, hi: 58, lo: 46, wind: 11, windDir: 270, humidity: 68, cloud: 92,  aqi: 41, pop: 20 },
    fog:    { code: 45, temp: 49, feels: 48, hi: 53, lo: 45, wind: 3,  windDir: 90,  humidity: 97, cloud: 100, aqi: 58, pop: 5 },
    rain:   { code: 63, temp: 52, feels: 49, hi: 54, lo: 46, wind: 14, windDir: 180, humidity: 91, cloud: 100, aqi: 24, pop: 85 },
    snow:   { code: 73, temp: 33, feels: 27, hi: 35, lo: 26, wind: 10, windDir: 0,   humidity: 86, cloud: 100, aqi: 19, pop: 80 },
    storm:  { code: 95, temp: 57, feels: 54, hi: 60, lo: 48, wind: 22, windDir: 225, humidity: 88, cloud: 100, aqi: 31, pop: 92 }
  };

  // 7-day outlook families per preset (deterministic, stays within each preset's weather family).
  var DAILY_KEYS = {
    clear:  ["clear", "clear", "mostly-clear", "partly-cloudy", "clear", "clear", "mostly-clear"],
    partly: ["partly-cloudy", "partly-cloudy", "mostly-clear", "clear", "partly-cloudy", "overcast", "partly-cloudy"],
    cloudy: ["overcast", "overcast", "partly-cloudy", "overcast", "partly-cloudy", "overcast", "overcast"],
    fog:    ["fog", "partly-cloudy", "clear", "partly-cloudy", "fog", "overcast", "partly-cloudy"],
    rain:   ["rain", "rain", "showers", "overcast", "partly-cloudy", "rain", "showers"],
    snow:   ["snow", "snow", "snow-showers", "overcast", "snow", "snow", "partly-cloudy"],
    storm:  ["thunder", "thunder", "showers", "partly-cloudy", "partly-cloudy", "thunder", "rain"]
  };
  var DAILY_DHI = [0, 1, 0, -1, 0, 1, 2];
  var DAILY_DLO = [0, 0, 1, 0, -1, 0, 1];

  // Normalised diurnal shape (°F above the daily low, peaking 15:00, bottoming 06:00). Anchored to the current hour in preview.
  var DIURNAL = [1.6, 1.2, 0.8, 0.5, 0.3, 0.2, 0.1, 0.0, 0.6, 1.6, 3.0, 4.8, 6.6, 8.4, 10.1, 11.4, 12.0, 10.0, 8.0, 6.0, 4.0, 3.0, 2.0, 1.6];

  /* ---------------- small math / format helpers ---------------- */
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function pad2(n) { return (n < 10 ? "0" : "") + n; }
  function mod(a, n) { return ((a % n) + n) % n; }
  function smoothstep(e0, e1, x) { var t = clamp((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t); }

  function isoMins(s) {
    var m = String(s).match(/T(\d{2}):(\d{2})/);
    return m ? (+m[1]) * 60 + (+m[2]) : null;
  }

  function fmtHourLabel(mins) {
    var h = Math.floor(mod(Math.round(mins), 1440) / 60) % 24;
    var ap = h >= 12 ? "PM" : "AM", hh = h % 12; if (hh === 0) hh = 12;
    return hh + " " + ap;
  }

  function fmtTime(mins) {
    if (mins == null || isNaN(mins)) return "—";
    var m = mod(Math.round(mins), 1440);
    var h = Math.floor(m / 60), mm = m % 60;
    var ap = h >= 12 ? "PM" : "AM", hh = h % 12; if (hh === 0) hh = 12;
    return hh + ":" + pad2(mm) + " " + ap;
  }

  function fmtTemp(v) { return v == null || isNaN(v) ? "—" : Math.round(v) + "°"; }

  function fmtDur(mins) {
    var d = Math.max(0, Math.round(mins));
    if (d < 60) return d + " min";
    var h = Math.floor(d / 60), m = d % 60;
    return m ? h + "h " + m + "m" : h + "h";
  }

  var COMPASS = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"];
  function windDir(deg) {
    if (deg == null || isNaN(deg)) return "";
    return COMPASS[Math.round(mod(+deg, 360) / 22.5) % 16];
  }

  // US AQI categories
  var AQI_SCALE = [
    { max: 50,   label: "Good",               color: "#6fe3a1" },
    { max: 100,  label: "Moderate",           color: "#ffd66b" },
    { max: 150,  label: "Unhealthy (sensitive)", color: "#ffab5e" },
    { max: 200,  label: "Unhealthy",          color: "#ff7a6b" },
    { max: 300,  label: "Very unhealthy",     color: "#c79bff" },
    { max: 9999, label: "Hazardous",          color: "#f0a0ae" }
  ];
  function aqiInfo(v) {
    if (v == null || isNaN(v)) return null;
    var n = Math.round(+v);
    for (var i = 0; i < AQI_SCALE.length; i++) if (n <= AQI_SCALE[i].max) return AQI_SCALE[i];
    return AQI_SCALE[AQI_SCALE.length - 1];
  }

  function uvInfo(v) {
    if (v == null || isNaN(v)) return null;
    var n = +v;
    var label = n < 3 ? "Low" : n < 6 ? "Moderate" : n < 8 ? "High" : n < 11 ? "Very high" : "Extreme";
    return { value: Math.round(n * 10) / 10, label: label };
  }

  /* ---------------- astronomy ---------------- */
  // Low-precision NOAA solar elevation (degrees above horizon) for a Date instant + lat/lng.
  function solarElevation(date, lat, lng) {
    var rad = Math.PI / 180;
    var start = Date.UTC(date.getUTCFullYear(), 0, 0);
    var dayOfYear = Math.floor((Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()) - start) / 86400000);
    var hourUTC = date.getUTCHours() + date.getUTCMinutes() / 60 + date.getUTCSeconds() / 3600;
    var g = (2 * Math.PI / 365) * (dayOfYear - 1 + (hourUTC - 12) / 24);
    var eqtime = 229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g) - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g));
    var decl = 0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g) - 0.006758 * Math.cos(2 * g) + 0.000907 * Math.sin(2 * g) - 0.002697 * Math.cos(3 * g) + 0.00148 * Math.sin(3 * g);
    var tst = hourUTC * 60 + eqtime + lng * 4;
    var ha = (tst / 4 - 180) * rad;
    var latR = lat * rad;
    var cosZ = Math.sin(latR) * Math.sin(decl) + Math.cos(latR) * Math.cos(decl) * Math.cos(ha);
    // apparent elevation: 0° = sunrise/sunset (includes the conventional 0.833° refraction + semidiameter allowance)
    return Math.asin(clamp(cosZ, -1, 1)) / rad + 0.833;
  }

  // dawn: sun rising between -6° and 8° · golden: sun falling between -6° and 14° · night below -6° · else day
  function slotFor(elev, rising) {
    if (elev < -6) return "night";
    if (rising) return elev < 8 ? "dawn" : "day";
    return elev < 14 ? "golden" : "day";
  }

  function slotAt(date, lat, lng) {
    var elev = solarElevation(date, lat, lng);
    var later = solarElevation(new Date(date.getTime() + 10 * 60000), lat, lng);
    var rising = later > elev;
    return { elev: elev, rising: rising, slot: slotFor(elev, rising) };
  }

  // Season ranges (northern hemisphere): spring Mar 20–Jun 19, summer Jun 20–Sep 21, autumn Sep 22–Dec 19, else winter.
  function seasonForDate(d) {
    var m = d.getMonth(), day = d.getDate();
    if ((m === 2 && day >= 20) || m === 3 || m === 4 || (m === 5 && day < 20)) return "spring";
    if ((m === 5 && day >= 20) || m === 6 || m === 7 || (m === 8 && day < 22)) return "summer";
    if ((m === 8 && day >= 22) || m === 9 || m === 10 || (m === 11 && day < 20)) return "autumn";
    return "winter";
  }

  /* ---------------- background scene selection ---------------- */
  // Local calendar day number since 1970-01-01 (timezone-independent day count) + minute-of-day bucket.
  function dayNumber(y, m, d) { return Math.floor(Date.UTC(y, m, d) / 86400000); }
  function sceneAt(dayNum, minutes) {
    var m = clamp(minutes, 0, 1440 - 1e-6);
    return mod(dayNum + Math.floor(m / ROTATE_MIN), SCENE_COUNT) + 1;
  }
  // Live mode: local clock, rotates every 7 minutes.
  function sceneFor(d) {
    return sceneAt(dayNumber(d.getFullYear(), d.getMonth(), d.getDate()), d.getHours() * 60 + d.getMinutes() + d.getSeconds() / 60);
  }
  // Preview mode: season anchor date (Jan 15 / Apr 15 / Jul 15 / Oct 15 of the current year) + preview time.
  function sceneForPreview(season, minutes, year) {
    var sun = SEASON_SUN[season] || SEASON_SUN.winter;
    return sceneAt(dayNumber(year || new Date().getFullYear(), sun.month, sun.day), minutes);
  }

  // Sun arc + status text for the rail.
  function sunInfo(min, sr, ss) {
    var out = { frac: 0, mode: "before", status: "—" };
    if (sr == null || ss == null) return out;
    if (min < sr) {
      out.mode = "before";
      out.status = "Rises in " + fmtDur(sr - min);
      out.frac = 0;
    } else if (min < ss) {
      out.mode = "day";
      out.status = "Sets in " + fmtDur(ss - min);
      out.frac = clamp((min - sr) / (ss - sr), 0, 1);
    } else {
      out.mode = "after";
      out.status = "Rises in " + fmtDur(1440 - min + sr);
      out.frac = 1;
    }
    return out;
  }

  /* ---------------- preview mode (?season= &t=HH:MM &w=) ---------------- */
  function parsePreview() {
    var out = { season: null, m: null, w: null, bg: null };
    try {
      var q = new URLSearchParams(location.search);
      var s = (q.get("season") || "").toLowerCase();
      if (SEASON_SUN[s]) out.season = s;
      var mm = (q.get("t") || "").match(/^(\d{1,2}):(\d{2})$/);
      if (mm) out.m = Math.min(23, +mm[1]) * 60 + Math.min(59, +mm[2]);
      var w = (q.get("w") || "").toLowerCase();
      if (WX_PRESETS[w]) out.w = w;
      var b = (q.get("bg") || "").match(/^([1-9]\d*)$/);
      if (b) { var bi = Math.min(SCENE_COUNT, +b[1]); if (bi >= 1) out.bg = bi; }
    } catch (e) {}
    return out;
  }
  function hasPreview(pv) { return !!(pv && (pv.season || pv.m != null || pv.w || pv.bg)); }

  // Date whose UTC instant equals the given Pacific wall-clock time on the season's anchor date.
  function previewDate(season, minutes, now) {
    var sun = SEASON_SUN[season] || SEASON_SUN.winter;
    var year = (now || new Date()).getFullYear();
    var h = Math.floor(mod(minutes, 1440) / 60), m = Math.floor(mod(minutes, 1440) % 60);
    return new Date(Date.UTC(year, sun.month, sun.day, h + sun.utcOff, m, 0, 0));
  }

  // Build a complete, deterministic state for preview mode (no network).
  function buildPreview(pv, now) {
    now = now || new Date();
    var season = (pv && pv.season) || seasonForDate(now);
    var wkey = (pv && pv.w) || "partly";
    var p = WX_PRESETS[wkey];
    var sun = SEASON_SUN[season];
    var minutes = pv && pv.m != null ? pv.m : now.getHours() * 60 + now.getMinutes();
    var pd = previewDate(season, minutes, now);
    var sa = slotAt(pd, CFG.lat, CFG.lng);
    var scene = (pv && pv.bg) || sceneForPreview(season, minutes, now.getFullYear());
    var info = wmoInfo(p.code);
    var hour = Math.floor(mod(minutes, 1440) / 60);

    function isDayHour(h) { return h * 60 >= sun.sr && h * 60 < sun.ss; }
    function tempAt(h) { return Math.round(p.temp + DIURNAL[h] - DIURNAL[hour]); }

    var hourly = [];
    for (var i = 0; i < 12; i++) {
      var h = (hour + i) % 24;
      hourly.push({
        t: h * 60,
        label: fmtHourLabel(h * 60),
        key: info.key,
        temp: tempAt(h),
        pop: p.pop,
        isDay: isDayHour(h)
      });
    }

    var dayNames = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    var keys = DAILY_KEYS[wkey] || DAILY_KEYS.partly;
    var daily = [];
    for (var d = 0; d < 7; d++) {
      var dd = new Date(now.getFullYear(), now.getMonth(), now.getDate() + d);
      daily.push({
        t: dd.getFullYear() + "-" + pad2(dd.getMonth() + 1) + "-" + pad2(dd.getDate()),
        label: d === 0 ? "Today" : dayNames[dd.getDay()],
        key: keys[d],
        hi: p.hi + DAILY_DHI[d],
        lo: p.lo + DAILY_DLO[d]
      });
    }

    var uvFactor = { night: 0, dawn: 0.14, day: 1, golden: 0.42 }[sa.slot];
    var uvNow = Math.round(sun.uv * uvFactor * (1 - 0.55 * p.cloud / 100) * 10) / 10;

    return {
      now: now,
      min: minutes,
      season: season,
      slot: sa.slot,
      scene: scene,
      elev: sa.elev,
      sr: sun.sr,
      ss: sun.ss,
      weather: {
        temp: p.temp, feels: p.feels, code: p.code, key: info.key, label: info.label,
        isDay: minutes >= sun.sr && minutes < sun.ss, wind: p.wind, windDir: p.windDir, humidity: p.humidity,
        cloud: p.cloud, precip: info.precip, fog: info.fog
      },
      air: { aqi: p.aqi, pm25: null, pm10: null, o3: null },
      uv: { now: uvNow },
      hourly: hourly,
      daily: daily,
      today: { hi: p.hi, lo: p.lo },
      updatedAt: now,
      preview: true,
      preset: wkey
    };
  }

  // Offline / first-paint fallback for live mode: real clock, sun and slot, placeholder weather.
  function buildFallback(now) {
    now = now || new Date();
    var season = seasonForDate(now);
    var sun = SEASON_SUN[season];
    var minutes = now.getHours() * 60 + now.getMinutes() + now.getSeconds() / 60;
    var sa = slotAt(now, CFG.lat, CFG.lng);
    return {
      now: now,
      min: minutes,
      season: season,
      slot: sa.slot,
      scene: sceneFor(now),
      elev: sa.elev,
      sr: sun.sr,
      ss: sun.ss,
      weather: {
        temp: null, feels: null, code: null, key: null, label: "—",
        isDay: sa.elev > 0, wind: null, windDir: null, humidity: null,
        cloud: null, precip: null, fog: false
      },
      air: null,
      uv: null,
      hourly: [],
      daily: [],
      today: { hi: null, lo: null },
      updatedAt: null,
      preview: false,
      fallback: true
    };
  }

  /* ---------------- live data (Open-Meteo, keyless) ---------------- */
  function forecastURL() {
    return "https://api.open-meteo.com/v1/forecast"
      + "?latitude=" + CFG.lat + "&longitude=" + CFG.lng
      + "&current=temperature_2m,relative_humidity_2m,apparent_temperature,is_day,weather_code,cloud_cover,wind_speed_10m,wind_direction_10m"
      + "&hourly=temperature_2m,weather_code,precipitation_probability,is_day,uv_index"
      + "&daily=sunrise,sunset,weather_code,temperature_2m_max,temperature_2m_min"
      + "&timezone=" + encodeURIComponent(CFG.tz)
      + "&temperature_unit=fahrenheit&wind_speed_unit=mph&forecast_days=7";
  }
  function airURL() {
    return "https://air-quality-api.open-meteo.com/v1/air-quality"
      + "?latitude=" + CFG.lat + "&longitude=" + CFG.lng
      + "&current=us_aqi,pm2_5,pm10,ozone&timezone=" + encodeURIComponent(CFG.tz);
  }

  function getJSON(url, timeoutMs) {
    return new Promise(function (resolve, reject) {
      var done = false, ctrl = null, timer = null;
      function finish(err, data) {
        if (done) return;
        done = true;
        if (timer) clearTimeout(timer);
        if (err) reject(err); else resolve(data);
      }
      try {
        if (typeof AbortController !== "undefined") {
          ctrl = new AbortController();
          timer = setTimeout(function () { try { ctrl.abort(); } catch (e) {} finish(new Error("timeout")); }, timeoutMs || 12000);
        }
        fetch(url, ctrl ? { signal: ctrl.signal, cache: "no-store" } : { cache: "no-store" }).then(function (r) {
          if (!r.ok) throw new Error("http " + r.status);
          return r.json();
        }).then(function (j) { finish(null, j); }, function (e) { finish(e); });
      } catch (e) { finish(e); }
    });
  }

  // Shape a forecast payload (+ optional air-quality payload) into state S.
  function shapeLive(j, a, now) {
    now = now || new Date();
    if (!j || !j.current) throw new Error("bad forecast payload");
    var c = j.current, h = j.hourly || {}, d = j.daily || {};
    var season = seasonForDate(now);
    var seaSun = SEASON_SUN[season];
    var sr = (d.sunrise && d.sunrise[0] != null) ? isoMins(d.sunrise[0]) : null;
    var ss = (d.sunset && d.sunset[0] != null) ? isoMins(d.sunset[0]) : null;
    if (sr == null) sr = seaSun.sr;
    if (ss == null) ss = seaSun.ss;

    var minutes = now.getHours() * 60 + now.getMinutes() + now.getSeconds() / 60;
    var sa = slotAt(now, CFG.lat, CFG.lng);
    var info = wmoInfo(c.weather_code);
    var hour = now.getHours();

    // Locate the current hour in the API's local-time hourly array.
    var hIdx = hour;
    var stamp = now.getFullYear() + "-" + pad2(now.getMonth() + 1) + "-" + pad2(now.getDate()) + "T" + pad2(hour) + ":00";
    if (h.time && h.time.length) {
      var found = h.time.indexOf(stamp);
      if (found >= 0) hIdx = found;
      else if (hIdx >= h.time.length) hIdx = Math.max(0, h.time.length - 12);
    }

    var hourly = [];
    if (h.time && h.time.length) {
      for (var i = 0; i < 12 && hIdx + i < h.time.length; i++) {
        var k = hIdx + i;
        var code = h.weather_code && h.weather_code[k] != null ? h.weather_code[k] : c.weather_code;
        hourly.push({
          t: isoMins(h.time[k]),
          label: fmtHourLabel(isoMins(h.time[k])),
          key: wmoInfo(code).key,
          temp: h.temperature_2m ? h.temperature_2m[k] : null,
          pop: h.precipitation_probability ? h.precipitation_probability[k] : null,
          isDay: h.is_day && h.is_day[k] != null ? h.is_day[k] === 1 : (i === 0 ? c.is_day === 1 : true)
        });
      }
    }

    var daily = [];
    if (d.time && d.time.length) {
      var wk = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
      for (var di = 0; di < d.time.length && di < 7; di++) {
        var dt = new Date(d.time[di] + "T12:00:00");
        daily.push({
          t: d.time[di],
          label: di === 0 ? "Today" : wk[dt.getDay()],
          key: wmoInfo(d.weather_code ? d.weather_code[di] : null).key,
          hi: d.temperature_2m_max ? d.temperature_2m_max[di] : null,
          lo: d.temperature_2m_min ? d.temperature_2m_min[di] : null
        });
      }
    }

    // current UV: linear interpolation of hourly values around "now"
    var uvNow = null;
    if (h.uv_index && h.uv_index[hIdx] != null) {
      var u0 = h.uv_index[hIdx];
      var u1 = (hIdx + 1 < h.uv_index.length && h.uv_index[hIdx + 1] != null) ? h.uv_index[hIdx + 1] : u0;
      var frac = (now.getMinutes() + now.getSeconds() / 60) / 60;
      uvNow = Math.max(0, Math.round((u0 + (u1 - u0) * frac) * 10) / 10);
    }

    var air = null;
    if (a && a.current && a.current.us_aqi != null) {
      air = { aqi: a.current.us_aqi, pm25: a.current.pm2_5 != null ? a.current.pm2_5 : null, pm10: a.current.pm10 != null ? a.current.pm10 : null, o3: a.current.ozone != null ? a.current.ozone : null };
    }

    return {
      now: now,
      min: minutes,
      season: season,
      slot: sa.slot,
      scene: sceneFor(now),
      elev: sa.elev,
      sr: sr,
      ss: ss,
      weather: {
        temp: c.temperature_2m,
        feels: c.apparent_temperature,
        code: c.weather_code == null ? null : c.weather_code | 0,
        key: info.key,
        label: info.label,
        isDay: c.is_day != null ? c.is_day === 1 : sa.elev > 0,
        wind: c.wind_speed_10m,
        windDir: c.wind_direction_10m,
        humidity: c.relative_humidity_2m,
        cloud: c.cloud_cover,
        precip: info.precip,
        fog: info.fog
      },
      air: air,
      uv: uvNow == null ? null : { now: uvNow },
      hourly: hourly,
      daily: daily,
      today: {
        hi: d.temperature_2m_max && d.temperature_2m_max[0] != null ? d.temperature_2m_max[0] : null,
        lo: d.temperature_2m_min && d.temperature_2m_min[0] != null ? d.temperature_2m_min[0] : null
      },
      updatedAt: now,
      preview: false
    };
  }

  // Fetch forecast (required) + air quality (optional); resolves with state S.
  function fetchLive() {
    var forecast = getJSON(forecastURL(), 12000);
    var air = getJSON(airURL(), 10000).catch(function () { return null; });
    return Promise.all([forecast, air]).then(function (res) {
      return shapeLive(res[0], res[1], new Date());
    });
  }

  FD.data = {
    CFG: CFG, TRIVIA: TRIVIA, WMO: WMO, WMO_FALLBACK: WMO_FALLBACK, SEASON_SUN: SEASON_SUN, WX_PRESETS: WX_PRESETS,
    DIURNAL: DIURNAL, DAILY_KEYS: DAILY_KEYS, AQI_SCALE: AQI_SCALE, SCENE_COUNT: SCENE_COUNT, ROTATE_MIN: ROTATE_MIN,
    wmoInfo: wmoInfo,
    clamp: clamp, mod: mod, pad2: pad2, smoothstep: smoothstep, isoMins: isoMins,
    fmtHourLabel: fmtHourLabel, fmtTime: fmtTime, fmtTemp: fmtTemp, fmtDur: fmtDur, windDir: windDir,
    aqiInfo: aqiInfo, uvInfo: uvInfo,
    solarElevation: solarElevation, slotFor: slotFor, slotAt: slotAt, seasonForDate: seasonForDate, sunInfo: sunInfo,
    sceneAt: sceneAt, sceneFor: sceneFor, sceneForPreview: sceneForPreview,
    parsePreview: parsePreview, hasPreview: hasPreview, previewDate: previewDate, buildPreview: buildPreview, buildFallback: buildFallback,
    forecastURL: forecastURL, airURL: airURL, shapeLive: shapeLive, fetchLive: fetchLive
  };
})();
