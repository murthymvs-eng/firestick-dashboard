/* Scene engine: plate stack + crossfade + preload, weather veils, canvas precipitation, lightning */
(function () {
  "use strict";
  var FD = (window.FD = window.FD || {});
  var W = 1280, H = 720, SLOTS = ["dawn", "day", "golden", "night"];
  var TAU = Math.PI * 2;

  var el = {};
  var plateIdx = 0, plateKey = "", plateScene = 0, plateToken = 0;
  var plateReady = {};
  var SCENE_COUNT = (FD.data && FD.data.SCENE_COUNT) || 3;
  var ctx = null;
  var previewMode = false;

  /* ---------------- seeded PRNG (mulberry32) ---------------- */
  var rngState = 0x5eed1e;
  function srand(s) { rngState = s | 0; }
  function rng() {
    rngState = (rngState + 0x6D2B79F5) | 0;
    var t = Math.imul(rngState ^ (rngState >>> 15), 1 | rngState);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  function rand(a, b) { return a + (b - a) * rng(); }

  /* ---------------- fx state ---------------- */
  var fx = { veil: 0, fog: 0, rain: 0, snow: 0, storm: 0, slant: -0.16, windDir: null };
  var curFxKey = "";
  var drops = [], flakes = [], dropsActive = 0, flakesActive = 0;
  var running = false, loopId = 0, lastFrameTs = 0;
  var flashStart = -1, nextBoltAt = 0;
  var previewStormFired = false, previewArmedAt = 0;
  var boltsFired = 0, lastBoltAt = 0;

  function $(id) { return document.getElementById(id); }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function smooth(e0, e1, x) { var t = clamp((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t); }
  function round3(v) { return Math.round(v * 1000) / 1000; }

  function init() {
    el.scene = $("scene");
    el.plates = $("plates");
    el.fx = $("fx");
    el.flash = $("flash");
    el.bolt = $("bolt");
    el.layers = el.plates ? Array.prototype.slice.call(el.plates.querySelectorAll(".plate")) : [];
    ctx = el.fx ? el.fx.getContext("2d") : null;
    previewMode = document.documentElement.classList.contains("preview");
    document.addEventListener("visibilitychange", onVisibility);
  }

  /* ---------------- plates ---------------- */
  function normScene(scene) {
    var n = Math.round(+scene);
    return n >= 1 && n <= SCENE_COUNT ? n : 1;
  }
  function plateSrc(season, slot, scene) { return "assets/plates/" + season + "-" + slot + "-" + normScene(scene) + ".webp"; }

  // Swap to the season-slot-scene plate with a 1.8 s crossfade (instant in preview).
  // Resolves true when shown, false when failed or still loading after 4.5 s (a late image is still applied when it arrives).
  function setPlate(season, slot, scene, opts) {
    if (scene && typeof scene === "object") { opts = scene; scene = 1; }
    opts = opts || {};
    scene = normScene(scene);
    var key = season + "-" + slot + "-" + scene;
    if (key === plateKey) return Promise.resolve(true);
    var token = ++plateToken;
    var img = el.layers.length ? el.layers[1 - plateIdx] : null;
    if (!img) { plateKey = key; return Promise.resolve(false); }
    var prevIdx = plateIdx, settled = false, timer = null;

    function finish(ok) {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolve(ok);
    }
    var resolve;
    var promise = new Promise(function (res) { resolve = res; });

    function apply() {
      if (token !== plateToken) return;
      plateReady[key] = true;
      var prev = el.layers[prevIdx];
      img.classList.add("on");
      if (plateKey && prev !== img) prev.classList.remove("on");
      if (prev !== img) {
        setTimeout(function () {
          if (!prev.classList.contains("on") && el.layers[plateIdx] !== prev) prev.removeAttribute("src");
        }, opts.instant || previewMode ? 0 : 2000);
      }
      plateIdx = 1 - prevIdx;
      plateKey = key;
      plateScene = scene;
      if (el.plates) el.plates.classList.remove("no-plate");
      document.documentElement.setAttribute("data-plate", key);
    }
    img.onload = function () {
      if (token !== plateToken) { finish(false); return; }
      var go = function () { apply(); finish(true); };
      if (img.decode) img.decode().then(go, go); else go();
    };
    img.onerror = function () { finish(false); };
    timer = setTimeout(function () { finish(false); }, 4500);
    img.src = plateSrc(season, slot, scene);
    if (img.complete && img.naturalWidth > 0) img.onload();
    return promise;
  }

  function preload(season, slot, scene) {
    scene = normScene(scene);
    var key = season + "-" + slot + "-" + scene;
    if (key === plateKey || plateReady[key]) return;
    plateReady[key] = "loading";
    var im = new Image();
    im.onload = function () { plateReady[key] = true; };
    im.onerror = function () { plateReady[key] = false; };
    im.src = plateSrc(season, slot, scene);
  }

  // Idle prefetch for the current scene: its other three lighting slots (same composition).
  function preloadSeason(season, scene, keepSlot) {
    if (typeof scene === "string") { scene = 1; }
    scene = normScene(scene);
    SLOTS.forEach(function (sl) { if (sl !== keepSlot) preload(season, sl, scene); });
  }

  // Prefetch the next rotation target (same season + slot, next scene composition).
  function preloadNext(season, slot, scene) {
    scene = normScene(scene);
    preload(season, slot, (scene % SCENE_COUNT) + 1);
  }

  /* ---------------- weather -> fx drivers ---------------- */
  function fxFromWeather(w) {
    w = w || {};
    var code = w.code == null ? null : Math.round(+w.code);
    var cloud = w.cloud;
    if (cloud == null) {
      if (w.key === "clear") cloud = 4;
      else if (w.key === "mostly-clear") cloud = 20;
      else if (w.key === "partly-cloudy") cloud = 45;
      else if (w.key == null) cloud = 0;
      else cloud = 100;
    }
    var veil = 0.85 * smooth(45, 100, cloud);
    var fog = w.fog ? 0.86 : 0;
    var rain = 0, snow = 0, storm = 0;
    var key = w.key;
    if (key === "drizzle") rain = 0.36;
    else if (key === "showers") rain = code >= 82 ? 0.9 : 0.62;
    else if (key === "rain") rain = code >= 65 ? 0.95 : code === 63 ? 0.7 : 0.55;
    else if (key === "sleet") rain = 0.5;
    else if (key === "snow") snow = code >= 75 ? 0.95 : code === 73 ? 0.7 : code === 71 ? 0.45 : 0.55;
    else if (key === "snow-showers") snow = code >= 86 ? 0.9 : 0.6;
    else if (key === "thunder") { rain = code >= 96 ? 0.95 : 0.8; storm = 1; veil = Math.max(veil, 0.92); }
    if (fog) veil = Math.max(veil, 0.45);

    var slant = -0.14;
    if (w.windDir != null && !isNaN(w.windDir) && rain > 0) {
      // meteorological direction: wind from deg, blowing toward deg+180
      slant = clamp(-Math.sin(+w.windDir * Math.PI / 180) * 0.24, -0.34, 0.34);
      if (Math.abs(slant) < 0.08) slant = slant < 0 ? -0.08 : 0.08;
    }
    return { veil: round3(veil), fog: fog, rain: rain, snow: snow, storm: storm, slant: slant, windDir: w.windDir == null ? null : w.windDir };
  }

  function resetParticles() {
    srand(0x51A7 + Math.round(fx.rain * 100) * 7 + Math.round(fx.snow * 100) * 13);
    dropsActive = fx.rain <= 0 ? 0 : fx.rain < 0.5 ? 84 : fx.rain < 0.85 ? 140 : 200;
    flakesActive = fx.snow <= 0 ? 0 : fx.snow < 0.5 ? 90 : fx.snow < 0.85 ? 130 : 170;
    drops = [];
    for (var i = 0; i < dropsActive; i++) {
      drops.push({
        x: rand(-160, W + 200), y: rand(-H, H),
        len: rand(14, 34), speed: rand(900, 1400),
        alpha: rand(0.18, 0.42), w: rand(0.9, 1.7)
      });
    }
    flakes = [];
    for (var j = 0; j < flakesActive; j++) {
      var r = rand(1.2, 3.2);
      flakes.push({
        x: rand(0, W), y: rand(-H, H), r: r, speed: rand(40, 80),
        alpha: rand(0.45, 0.92), amp: rand(8, 34), freq: rand(0.5, 1.6), phase: rand(0, TAU),
        big: r > 2.3
      });
    }
  }

  function needsLoop() { return fx.rain > 0 || fx.snow > 0 || fx.storm > 0; }

  function clearCanvas() {
    if (ctx) ctx.clearRect(0, 0, W, H);
    if (el.flash) el.flash.style.opacity = "0";
    if (el.bolt) el.bolt.style.opacity = "0";
  }

  function applyFx(f, weather) {
    var key = f.veil + "|" + f.fog + "|" + f.rain + "|" + f.snow + "|" + f.storm;
    var changed = key !== curFxKey;
    var prevSlant = fx.slant, prevStorm = fx.storm;
    fx = f;
    if (el.scene) {
      el.scene.style.setProperty("--veil", String(f.veil));
      el.scene.style.setProperty("--fogfx", String(f.fog));
    }
    if (!changed) {
      if (f.slant !== prevSlant && drops.length) {
        // wind shift only: keep particle positions, adjust drift by nudging x
        for (var i = 0; i < drops.length; i++) drops[i].x += (f.slant - prevSlant) * 120;
      }
      return;
    }
    curFxKey = key;
    resetParticles();
    if (f.storm > 0 && prevStorm <= 0) {
      /* newly stormy: arm the first bolt */
      if (previewMode) previewArmedAt = performance.now();
      else { srand((Date.now() & 0xffff) ^ 0x9173); nextBoltAt = performance.now() + rand(5000, 14000); }
    } else if (f.storm <= 0) {
      flashStart = -1;
      previewStormFired = false;
      previewArmedAt = 0;
      if (el.bolt) el.bolt.style.opacity = "0";
      if (el.flash) el.flash.style.opacity = "0";
    }
    if (needsLoop()) startLoop();
    else { stopLoop(); clearCanvas(); }
    if (running) step(0, 0); // paint the first frame immediately (deterministic preview layout)
  }

  /* ---------------- lightning ---------------- */
  var BOLT_CACHE = ["assets/sprites/bolt1.png", "assets/sprites/bolt2.png", "assets/sprites/bolt3.png"];

  function triggerBolt(now) {
    flashStart = now;
    boltsFired++; lastBoltAt = now;
    srand(((now * 31) | 0) ^ 0x0b017);
    var idx = Math.floor(rand(0, 3));
    var x = rand(16, 84);
    var top = rand(6, 70);
    var h = rand(360, 500);
    if (el.bolt) {
      el.bolt.src = BOLT_CACHE[idx] || BOLT_CACHE[0];
      el.bolt.style.left = x + "%";
      el.bolt.style.top = top + "px";
      el.bolt.style.height = Math.round(h) + "px";
    }
    if (FD.audio && FD.audio.thunder) FD.audio.thunder();
  }

  function updateLightning(now) {
    if (fx.storm <= 0) {
      if (el.flash) el.flash.style.opacity = "0";
      if (el.bolt) el.bolt.style.opacity = "0";
      return;
    }
    if (previewMode && !previewStormFired && previewArmedAt && now - previewArmedAt >= 600) {
      previewStormFired = true;
      triggerBolt(now);
      srand(0x7717);
      nextBoltAt = now + rand(6000, 18000);
    } else if (!previewMode || previewStormFired) {
      if (now >= nextBoltAt && flashStart < 0) {
        triggerBolt(now);
        srand(((now * 17) | 0) ^ 0xbeef);
        nextBoltAt = now + rand(6000, 18000);
      }
    }
    var t = flashStart < 0 ? -1 : now - flashStart;
    var a = 0, boltA = 0;
    if (t >= 0) {
      if (t <= 90) a = 0.55 * (1 - t / 90);
      if (t >= 190 && t <= 330) a = Math.max(a, 0.4 * (1 - (t - 190) / 140));
      if (t < 140) boltA = 1;
      if (t > 420) flashStart = -1;
    }
    if (el.flash) el.flash.style.opacity = a > 0.01 ? a.toFixed(3) : "0";
    if (el.bolt) el.bolt.style.opacity = boltA ? "1" : "0";
  }

  /* ---------------- particle loop (rAF only while precip / storm) ---------------- */
  function step(dt, t) {
    var now = performance.now();
    if (ctx) {
      ctx.clearRect(0, 0, W, H);
      var slant = fx.slant, i, d, f;
      if (dropsActive) {
        ctx.lineCap = "round";
        for (i = 0; i < dropsActive; i++) {
          d = drops[i];
          if (dt > 0) {
            d.y += d.speed * dt;
            d.x += slant * d.speed * dt;
            if (d.y > H + 40) {
              d.y = -d.len - rng() * 90;
              d.x = rng() * (W + 260) - 130 - slant * 140;
            } else if (d.x < -170) d.x += W + 320;
            else if (d.x > W + 170) d.x -= W + 320;
          }
          ctx.strokeStyle = "rgba(216,230,248," + d.alpha.toFixed(3) + ")";
          ctx.lineWidth = d.w;
          ctx.beginPath();
          ctx.moveTo(d.x, d.y);
          ctx.lineTo(d.x + slant * d.len, d.y + d.len);
          ctx.stroke();
        }
      }
      if (flakesActive) {
        for (i = 0; i < flakesActive; i++) {
          f = flakes[i];
          if (dt > 0) {
            f.y += f.speed * dt;
            if (f.y > H + 8) {
              f.y = -8 - rng() * 30;
              f.x = rng() * (W + 40) - 20;
            }
          }
          var sx = f.x + Math.sin(t * f.freq + f.phase) * f.amp;
          ctx.fillStyle = "rgba(255,255,255," + f.alpha.toFixed(3) + ")";
          ctx.beginPath();
          ctx.arc(sx, f.y, f.r, 0, TAU);
          ctx.fill();
          if (f.big) {
            ctx.fillStyle = "rgba(255,255,255," + (f.alpha * 0.22).toFixed(3) + ")";
            ctx.beginPath();
            ctx.arc(sx, f.y, f.r * 2.3, 0, TAU);
            ctx.fill();
          }
        }
      }
    }
    updateLightning(now);
  }

  function frame(ts) {
    if (!running) return;
    var dt = lastFrameTs ? Math.min(0.05, (ts - lastFrameTs) / 1000) : 0.016;
    lastFrameTs = ts;
    step(dt, ts / 1000);
    if (FD.app && FD.app.heartbeat) FD.app.heartbeat();
    if (running) loopId = requestAnimationFrame(frame);
  }

  function startLoop() {
    if (running) return;
    if (document.visibilityState === "hidden") return;
    if (el.fx) el.fx.style.display = "";
    running = true;
    lastFrameTs = 0;
    loopId = requestAnimationFrame(frame);
  }

  function stopLoop() {
    if (!running) return;
    running = false;
    if (loopId) cancelAnimationFrame(loopId);
    loopId = 0;
  }

  function onVisibility() {
    if (document.visibilityState === "hidden") {
      stopLoop();
      if (el.flash) el.flash.style.opacity = "0";
      if (el.bolt) el.bolt.style.opacity = "0";
    } else if (needsLoop()) {
      flashStart = -1;
      startLoop();
    }
  }

  // Called on every state change.
  function set(S, opts) {
    if (!S) return Promise.resolve(false);
    var f = fxFromWeather(S.weather);
    applyFx(f, S.weather);
    return setPlate(S.season, S.slot, S.scene == null ? 1 : S.scene, opts);
  }

  FD.scene = {
    init: init,
    set: set,
    setPlate: setPlate,
    plateSrc: plateSrc,
    preload: preload,
    preloadSeason: preloadSeason,
    preloadNext: preloadNext,
    fxFromWeather: fxFromWeather,
    isLooping: function () { return running; },
    state: function () { return { plateKey: plateKey, scene: plateScene, fx: fx, dropsActive: dropsActive, flakesActive: flakesActive, running: running, boltsFired: boltsFired, lastBoltAt: lastBoltAt, previewStormFired: previewStormFired }; },
    _triggerBolt: function () { if (fx.storm > 0) triggerBolt(performance.now()); }
  };
})();
