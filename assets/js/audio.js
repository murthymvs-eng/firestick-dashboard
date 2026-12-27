/* Sound engine: Web Audio ambience loops (wind / rain / brook / snowdrop / crickets) + thunder / chime SFX.
   Persists mute in localStorage["homedash-sound"]; unlocks on the first tap or remote key press.
   Audio buffers are fetched as ArrayBuffers up front (no AudioContext until the first gesture, so no autoplay warnings). */
(function () {
  "use strict";
  var FD = (window.FD = window.FD || {});

  var ICON_ON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9.5v5h3.6L12 18V6L7.6 9.5H4Z"/><path d="M15.5 9a4.2 4.2 0 0 1 0 6M18.2 6.6a8 8 0 0 1 0 10.8"/></svg>';
  var ICON_OFF = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9.5v5h3.6L12 18V6L7.6 9.5H4Z"/><path d="M16 9.5l5 5M21 9.5l-5 5"/></svg>';

  var store = {
    get: function (k) { try { return window.localStorage.getItem(k); } catch (e) { return null; } },
    set: function (k, v) { try { window.localStorage.setItem(k, v); } catch (e) {} }
  };

  var A = {
    ctx: null, master: null,
    enabled: store.get("homedash-sound") !== "0",
    unlocked: false,
    loops: {},   // name -> { src, gain }
    raw: {},     // name -> ArrayBuffer (fetched before any gesture)
    buffers: {}, // name -> AudioBuffer (decoded once the context exists)
    decoding: {}
  };
  var el = {};
  var lastS = null;
  var LOOP_FILES = { wind: "assets/sound/wind.ogg", rain: "assets/sound/rain.ogg", brook: "assets/sound/brook.ogg", snowdrop: "assets/sound/snowdrop.ogg", crickets: "assets/sound/crickets.mp3" };
  var SFX_FILES = { thunder1: "assets/sound/thunder1.mp3", thunder3: "assets/sound/thunder3.mp3", chime: "assets/sound/chime.mp3" };

  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function rand(a, b) { return a + Math.random() * (b - a); }

  function audioCtx() {
    if (A.ctx) return A.ctx;
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    try { A.ctx = new AC(); } catch (e) { return null; }
    A.master = A.ctx.createGain();
    A.master.gain.value = A.enabled ? 1 : 0;
    A.master.connect(A.ctx.destination);
    return A.ctx;
  }

  function decode(name) {
    var ctx = A.ctx;
    if (!ctx || !A.raw[name] || A.buffers[name] || A.decoding[name]) return;
    A.decoding[name] = true;
    try {
      var p = ctx.decodeAudioData(A.raw[name], function (buf) {
        A.decoding[name] = false;
        A.buffers[name] = buf;
        if (LOOP_FILES[name]) startLoop(name, 0);
        if (A.unlocked) updateLoops();
      }, function () { A.decoding[name] = false; });
      if (p && p.catch) p.catch(function () { A.decoding[name] = false; });
    } catch (e) { A.decoding[name] = false; }
  }

  function loadBuffer(name, url) {
    fetch(url).then(function (r) { return r.ok ? r.arrayBuffer() : null; }).then(function (ab) {
      if (!ab) return;
      A.raw[name] = ab;
      if (A.ctx) decode(name);
    }).catch(function () {});
  }

  function startLoop(name, vol) {
    var ctx = A.ctx;
    if (!ctx || !A.buffers[name] || A.loops[name]) return;
    var src = ctx.createBufferSource();
    src.buffer = A.buffers[name];
    src.loop = true;
    var g = ctx.createGain();
    g.gain.value = 0;
    src.connect(g); g.connect(A.master); src.start();
    A.loops[name] = { src: src, gain: g };
    if (vol > 0) setLoopVol(name, vol);
  }

  function setLoopVol(name, vol) {
    var L = A.loops[name];
    if (!L || !A.ctx || !A.unlocked) return;
    var t = A.ctx.currentTime;
    L.gain.gain.cancelScheduledValues(t);
    L.gain.gain.setValueAtTime(Math.max(0.0001, L.gain.gain.value), t);
    L.gain.gain.linearRampToValueAtTime(Math.max(0.0001, vol), t + 1.5);
  }

  function setMasterTarget(v) {
    if (!A.ctx) return;
    var t = A.ctx.currentTime;
    A.master.gain.cancelScheduledValues(t);
    A.master.gain.setValueAtTime(Math.max(0, A.master.gain.value), t);
    A.master.gain.linearRampToValueAtTime(Math.max(0, v), t + 0.6);
  }

  // Balance ambience loops against the current state S.
  function updateLoops(S) {
    if (S) lastS = S;
    S = lastS;
    if (!A.unlocked || !A.ctx || !S || !S.weather) return;
    var w = S.weather;
    var wet = w.precip === "rain" || w.precip === "snow";
    setLoopVol("rain", w.precip === "rain" ? 0.55 : 0);
    setLoopVol("snowdrop", w.precip === "snow" ? 0.16 : 0);
    setLoopVol("brook", S.slot === "day" && !wet ? 0.18 : 0);
    var wind = w.wind == null || isNaN(w.wind) ? 8 : w.wind;
    setLoopVol("wind", 0.07 + 0.35 * clamp(wind / 35, 0, 1));
    var night = S.slot === "night";
    var warm = S.season === "spring" || S.season === "summer" || S.season === "autumn";
    setLoopVol("crickets", night && warm ? 0.28 : 0);
  }

  function playSfx(name, vol) {
    if (!A.unlocked || !A.enabled) return;
    var ctx = audioCtx();
    if (!ctx || !A.buffers[name]) return;
    var src = ctx.createBufferSource();
    src.buffer = A.buffers[name];
    var g = ctx.createGain();
    g.gain.value = vol || 0.7;
    var pan = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
    src.connect(g);
    if (pan) { pan.pan.value = rand(-0.6, 0.6); g.connect(pan); pan.connect(A.master); }
    else g.connect(A.master);
    src.start();
  }

  function thunder() {
    if (!A.unlocked || !A.enabled) return;
    setTimeout(function () { playSfx(Math.random() < 0.5 ? "thunder1" : "thunder3", 0.75); }, rand(700, 3500));
  }

  function chime(vol) { playSfx("chime", vol || 0.65); }

  // Must be called from (or after) a user gesture: creates/resumes the AudioContext.
  function unlock() {
    if (A.unlocked) return;
    var ctx = audioCtx();
    if (!ctx) return;
    Object.keys(A.raw).forEach(decode);
    var p;
    try { p = ctx.resume(); } catch (e) { p = null; }
    function done() {
      if (A.unlocked) return;
      A.unlocked = true;
      Object.keys(LOOP_FILES).forEach(function (n) { if (A.buffers[n]) startLoop(n, 0); });
      updateLoops();
      if (A.enabled) hideHint();
    }
    if (p && p.then) p.then(done, function () {});
    else done();
  }

  function markBtn() {
    if (!el.btn) return;
    el.btn.classList.toggle("off", !A.enabled);
    el.btn.innerHTML = A.enabled ? ICON_ON : ICON_OFF;
    el.btn.setAttribute("aria-pressed", A.enabled ? "true" : "false");
  }

  function showHint(text) {
    if (!el.hint) return;
    if (text) el.hint.textContent = text;
    el.hint.classList.add("show");
  }
  function hideHint() { if (el.hint) el.hint.classList.remove("show"); }

  function toggle() {
    A.enabled = !A.enabled;
    store.set("homedash-sound", A.enabled ? "1" : "0");
    markBtn();
    if (A.enabled) {
      unlock();
      setMasterTarget(0.8);
      hideHint();
    } else {
      setMasterTarget(0);
      showHint("Sound off — tap speaker to enable");
    }
    return A.enabled;
  }

  function init(opts) {
    opts = opts || {};
    el.btn = opts.btn || document.getElementById("soundbtn");
    el.hint = opts.hint || document.getElementById("soundhint");
    // prefetch audio bytes (decode happens once the AudioContext exists)
    Object.keys(LOOP_FILES).forEach(function (n) { loadBuffer(n, LOOP_FILES[n]); });
    Object.keys(SFX_FILES).forEach(function (n) { loadBuffer(n, SFX_FILES[n]); });
    markBtn();
    if (!A.enabled) showHint("Sound off — tap speaker to enable");

    window.addEventListener("pointerdown", function () {
      if (!A.enabled) return;
      if (!A.unlocked) showHint("Tap or press any button for sound");
      unlock();
    }, { passive: true });
    window.addEventListener("keydown", function () { if (A.enabled) unlock(); });

    // prompt for a tap when enabled but the browser has not let audio start yet
    setTimeout(function () {
      if (A.enabled && !A.unlocked) showHint("Tap or press any button for sound");
    }, 2500);
    // if the audio files never arrive, say so instead of an eternal "tap" hint
    setTimeout(function () {
      if (A.enabled && Object.keys(A.raw).length === 0) showHint("Audio unavailable");
    }, 8000);

    if (el.btn) {
      el.btn.addEventListener("click", function (e) {
        e.stopPropagation();
        toggle();
      });
    }
    // suspend when hidden, resume when back
    document.addEventListener("visibilitychange", function () {
      if (!A.unlocked || !A.ctx) return;
      if (document.visibilityState === "visible") {
        var p = A.ctx.resume();
        if (p && p.catch) p.catch(function () {});
      } else {
        try { A.ctx.suspend(); } catch (e) {}
      }
    });
  }

  FD.audio = {
    init: init, unlock: unlock, toggle: toggle, updateLoops: updateLoops,
    thunder: thunder, chime: chime,
    isEnabled: function () { return A.enabled; },
    isUnlocked: function () { return A.unlocked; },
    ctxState: function () { return A.ctx ? A.ctx.state : "none"; },
    buffersLoaded: function () { return Object.keys(A.buffers); },
    rawLoaded: function () { return Object.keys(A.raw); },
    loops: function () {
      var out = {};
      Object.keys(A.loops).forEach(function (n) { out[n] = Math.round(A.loops[n].gain.gain.value * 1000) / 1000; });
      return out;
    }
  };
})();
