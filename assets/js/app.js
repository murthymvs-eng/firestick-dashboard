/* App: boot, stage scaling, timers, trivia rotation, weather refresh, kiosk plumbing, self-heal */
(function () {
  "use strict";
  var FD = (window.FD = window.FD || {});
  var D = FD.data, H = FD.hud, SC = FD.scene, AU = FD.audio;

  var PV = null, previewMode = false, liveMode = false;
  var S = null;
  var lastHeartbeat = Date.now();
  var lastMinuteKey = -1;
  var chimeHour = -1;

  var lastAudioBalance = 0;
  var lastFetchAt = 0, fetching = false, retryTimer = null;
  var revealed = false, fadeTimer = null;
  var stallUntil = 0; /* test hook: simulate a frozen main thread until this timestamp */
  var el = {};

  function heartbeat() {
    if (Date.now() < stallUntil) return;
    lastHeartbeat = Date.now();
  }

  /* ---------------- stage scaling ---------------- */
  function stageScale() {
    var s = Math.min(window.innerWidth / 1280, window.innerHeight / 720);
    if (!(s > 0) || !isFinite(s)) s = 1;
    document.documentElement.style.setProperty("--stage-scale", String(Math.round(s * 10000) / 10000));
  }

  /* ---------------- boot fade ---------------- */
  function reveal() {
    if (revealed) return;
    revealed = true;
    if (fadeTimer) { clearTimeout(fadeTimer); fadeTimer = null; }
    if (el.fade) el.fade.classList.add("off");
  }

  /* ---------------- state application ---------------- */
  function minuteOf(now) {
    return now.getHours() * 60 + now.getMinutes() + now.getSeconds() / 60;
  }

  function applyState(next, opts) {
    opts = opts || {};
    S = next;
    var root = document.documentElement;
    root.dataset.season = S.season;
    root.dataset.slot = S.slot;
    root.dataset.scene = String(S.scene || 1);
    root.dataset.weather = (S.weather && S.weather.key) || "";
    if (!previewMode) S._dayKey = S.now.getFullYear() + "-" + S.now.getMonth() + "-" + S.now.getDate();
    H.renderAll(S);
    if (AU && AU.updateLoops) AU.updateLoops(S);
    var p = SC.set(S, opts);
    return p && p.then ? p : Promise.resolve(false);
  }

  /* ---------------- live weather ---------------- */
  function clearRetry() {
    if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
  }

  function refreshLive(force) {
    if (!liveMode || fetching) return;
    if (!force && lastFetchAt && Date.now() - lastFetchAt < 60000) return;
    fetching = true;
    D.fetchLive().then(function (next) {
      fetching = false;
      lastFetchAt = Date.now();
      clearRetry();
      if (previewMode || !next) return;
      applyState(next).then(reveal);
    }).catch(function () {
      fetching = false;
      if (previewMode) return;
      // offline: keep the last good state (or the clock-only fallback) and retry in 2 min
      clearRetry();
      retryTimer = setTimeout(function () { retryTimer = null; refreshLive(true); }, 2 * 60 * 1000);
    });
  }

  /* ---------------- chime (live clock only, top of the hour) ---------------- */
  function checkChime(now) {
    var h = now.getHours(), m = now.getMinutes(), s = now.getSeconds();
    if (m === 0 && (s === 0 || s === 1) && chimeHour !== h) {
      chimeHour = h;
      if (AU && AU.chime) AU.chime(0.65);
    }
  }

  /* ---------------- 1 s heartbeat timer ---------------- */
  function tick() {
    if (Date.now() < stallUntil) return;
    lastHeartbeat = Date.now();
    if (!S) return;
    var now = new Date();

    if (previewMode) {
      if (PV.m == null) {
        // live clock inside preview (?w= / ?season= without ?t=): rebuild the deterministic state as minutes pass
        var mk = now.getHours() * 60 + now.getMinutes();
        if (mk !== lastMinuteKey) {
          lastMinuteKey = mk;
          applyState(D.buildPreview(PV, now));
        }
      } else {
        H.renderClock(S);
      }
      return;
    }

    /* live mode: advance clock, sun arc fraction, slot/season, chime, ambience rebalance */
    var prev = S;
    S.now = now;
    S.min = minuteOf(now);
    H.renderClock(S);
    H.renderRail(S);

    var todayKey = now.getFullYear() + "-" + now.getMonth() + "-" + now.getDate();
    if (prev._dayKey && prev._dayKey !== todayKey) {
      S._dayKey = todayKey;
      var sun = D.SEASON_SUN[S.season] || D.SEASON_SUN.winter;
      S.sr = sun.sr; S.ss = sun.ss;
      refreshLive(true);
    }

    var slot = D.slotAt(now, D.CFG.lat, D.CFG.lng).slot;
    var season = D.seasonForDate(now);
    var scene = D.sceneFor(now);
    if (slot !== S.slot || season !== S.season || scene !== S.scene) {
      var sceneMoved = scene !== S.scene;
      S.slot = slot;
      S.season = season;
      S.scene = scene;
      applyState(S);
      if (sceneMoved) SC.preloadNext(season, slot, scene);
    }

    checkChime(now);

    if (Date.now() - lastAudioBalance > 5000) {
      lastAudioBalance = Date.now();
      if (AU && AU.updateLoops) AU.updateLoops(S);
    }

    /* prefetch the plate we will need in 25 minutes */
    var soon = new Date(now.getTime() + 25 * 60000);
    var fSlot = D.slotAt(soon, D.CFG.lat, D.CFG.lng).slot;
    var fSeason = D.seasonForDate(soon);
    if (fSlot !== S.slot || fSeason !== S.season) SC.preload(fSeason, fSlot, D.sceneFor(soon));
  }

  /* ---------------- kiosk plumbing ---------------- */
  function tryFullscreen() {
    if (document.fullscreenElement || document.webkitFullscreenElement) return;
    var d = document.documentElement;
    var fn = d.requestFullscreen || d.webkitRequestFullscreen || d.msRequestFullscreen;
    if (!fn) return;
    try {
      var p = fn.call(d, { navigationUI: "hide" });
      if (p && p.catch) p.catch(function () {});
    } catch (e) {}
  }

  function kioskGesture() {
    tryFullscreen();
    if (AU && AU.unlock) AU.unlock();
  }

  /* ---------------- boot ---------------- */
  function boot() {
    PV = D.parsePreview();
    previewMode = D.hasPreview(PV);
    liveMode = !previewMode;
    if (previewMode) document.documentElement.classList.add("preview");
    else document.documentElement.classList.add("live");

    el.fade = document.getElementById("fade");
    el.kiosksel = document.getElementById("kiosksel");

    stageScale();
    window.addEventListener("resize", stageScale);
    window.addEventListener("orientationchange", stageScale);
    document.addEventListener("fullscreenchange", stageScale);
    document.addEventListener("webkitfullscreenchange", stageScale);

    SC.init();
    H.init();
    AU.init({ btn: document.getElementById("soundbtn"), hint: document.getElementById("soundhint") });

    // public handle (used by scene rAF heartbeat and audit tooling)
    FD.app = {
      heartbeat: heartbeat,
      reveal: reveal,
      tick: tick,
      refreshLive: function () { refreshLive(true); },
      getState: function () { return S; },
      isPreview: function () { return previewMode; },
      previewParams: function () { return PV; },
      heartbeatAge: function () { return Date.now() - lastHeartbeat; },
      _setHeartbeat: function (t) { lastHeartbeat = t; },
      _stall: function (ms) { stallUntil = Date.now() + (ms || 20000); },
      _checkChime: function (d) { checkChime(d || new Date()); }
    };

    var now = new Date();
    var initial = previewMode ? D.buildPreview(PV, now) : D.buildFallback(now);

    // hard cap: never stay behind the boot fade longer than 2.5 s
    fadeTimer = setTimeout(reveal, 2500);
    applyState(initial, { instant: previewMode }).then(function () {
      if (previewMode) { reveal(); return; }
      // reveal once the first plate is decoded (or the fade cap fires)
      reveal();
      refreshLive(true);
    });

    // trivia: first fact immediately, then rotate every 60 s
    var idx = 0;
    H.showTrivia(0, false);
    setInterval(function () {
      idx = (idx + 1) % D.TRIVIA.length;
      H.showTrivia(idx, true);
    }, 60000);

    // 1 s heartbeat timer
    setInterval(tick, 1000);

    // hourly weather refresh (live only)
    setInterval(function () { if (liveMode) refreshLive(true); }, D.CFG.refreshMs);

    // idle prefetch: the other three slots of the current scene (+ the next rotation target in live mode)
    setTimeout(function () {
      if (!S) return;
      SC.preloadSeason(S.season, S.scene || 1, S.slot);
      if (liveMode) SC.preloadNext(S.season, S.slot, S.scene || 1);
    }, 4000);

    // kiosk plumbing
    document.addEventListener("contextmenu", function (e) { e.preventDefault(); });
    tryFullscreen();
    window.addEventListener("pointerdown", function () { tryFullscreen(); }, { passive: true });
    window.addEventListener("keydown", function () { tryFullscreen(); });
    if (el.kiosksel) {
      try { el.kiosksel.focus({ preventScroll: true }); } catch (e) { try { el.kiosksel.focus(); } catch (e2) {} }
      el.kiosksel.addEventListener("click", kioskGesture);
    }

    // wake from standby / switch back to the tab
    document.addEventListener("visibilitychange", function () {
      if (document.visibilityState === "visible") {
        lastHeartbeat = Date.now();
        if (liveMode && (!lastFetchAt || Date.now() - lastFetchAt > 15 * 60 * 1000)) refreshLive(true);
      }
    });

    // self-heal: if the page stalls while visible (timer + rAF heartbeat both silent > 15 s), reload
    setInterval(function () {
      if (document.visibilityState === "visible" && Date.now() - lastHeartbeat > 15000) {
        try { location.reload(); } catch (e) {}
      }
    }, 5000);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
