/* HUD renderers — pure DOM writers, idempotent (skip writes when the rendered value has not changed) */
(function () {
  "use strict";
  var FD = (window.FD = window.FD || {});

  var el = {}, cache = {}, lastIcon = { key: null, isDay: true };
  var triviaTimer = null, triviaToken = 0;
  var ICON_FALLBACK = "assets/icons/wx/overcast.svg";
  var WEEKDAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

  function $(role) { return document.querySelector('[data-role="' + role + '"]'); }

  function init() {
    el.time = $("clock-time");
    el.ap = $("clock-ap");
    el.date = $("clock-date");
    el.holiday = $("holiday");
    el.holidayText = $("holiday-text");
    el.heroIcon = $("hero-icon");
    el.heroTemp = $("hero-temp");
    el.heroCond = $("hero-cond");
    el.heroFeels = $("hero-feels");
    el.heroHi = $("hero-hi");
    el.heroLo = $("hero-lo");
    el.hours = $("hours");
    el.sun = $("sun");
    el.sunStatus = $("sun-status");
    el.sunProg = $("sun-prog");
    el.sunHalo = $("sun-halo");
    el.sunDot = $("sun-dot");
    el.sunrise = $("sunrise");
    el.sunset = $("sunset");
    el.wind = $("wind");
    el.humidity = $("humidity");
    el.aqiDot = $("aqi-dot");
    el.aqi = $("aqi");
    el.uv = $("uv");
    el.fact = $("fact");

    if (el.heroIcon) {
      el.heroIcon.addEventListener("error", function () {
        var L = lastIcon;
        if (!L || !L.key) return;
        var stat = FD.icons.staticFor(L.key, L.isDay);
        var cur = el.heroIcon.getAttribute("src") || "";
        if (cur !== ICON_FALLBACK) {
          /* animated -> static -> generic overcast */
          el.heroIcon.src = /\/wx-anim\//.test(cur) ? stat : ICON_FALLBACK;
        }
      });
    }
  }

  function setText(node, key, val) {
    if (!node) return;
    if (cache[key] === val) return;
    cache[key] = val;
    node.textContent = val;
  }

  /* ---------------- holidays (US federal, same list as v1) ---------------- */
  function nthWeekdayOfMonth(year, month, weekday, n) {
    var days = new Date(year, month + 1, 0).getDate(), count = 0, res = null;
    for (var d = 1; d <= days; d++) {
      if (new Date(year, month, d).getDay() === weekday) {
        count++; res = new Date(year, month, d);
        if (n > 0 && count === n) return res;
      }
    }
    return res;
  }
  function upcomingHolidays(from, howMany) {
    var y = from.getFullYear(), list = [];
    list.push([new Date(y, 0, 1), "New Year's Day"]);
    list.push([nthWeekdayOfMonth(y, 0, 1, 3), "Martin Luther King Jr. Day"]);
    list.push([nthWeekdayOfMonth(y, 1, 1, 3), "Presidents' Day"]);
    list.push([nthWeekdayOfMonth(y, 4, 1, -1), "Memorial Day"]);
    list.push([new Date(y, 5, 19), "Juneteenth"]);
    list.push([new Date(y, 6, 4), "Independence Day"]);
    list.push([nthWeekdayOfMonth(y, 8, 1, 1), "Labor Day"]);
    list.push([nthWeekdayOfMonth(y, 9, 1, 2), "Columbus Day"]);
    list.push([new Date(y, 10, 11), "Veterans Day"]);
    list.push([nthWeekdayOfMonth(y, 10, 4, 4), "Thanksgiving"]);
    list.push([new Date(y, 11, 25), "Christmas Day"]);
    list.push([new Date(y + 1, 0, 1), "New Year's Day"]);
    list.sort(function (a, b) { return a[0] - b[0]; });
    var today = new Date(y, from.getMonth(), from.getDate()), out = [];
    for (var i = 0; i < list.length && out.length < howMany; i++) {
      if (list[i][0] >= today) out.push(list[i]);
    }
    return out;
  }

  /* ---------------- clock block ---------------- */
  function renderClock(S) {
    if (!S || !S.now) return;
    var min = ((S.min % 1440) + 1440) % 1440;
    var h = Math.floor(min / 60) % 24, m = Math.floor(min % 60);
    var hh = h % 12; if (hh === 0) hh = 12;
    setText(el.time, "time", hh + ":" + (m < 10 ? "0" : "") + m);
    setText(el.ap, "ap", h >= 12 ? "PM" : "AM");

    var now = S.now;
    var dayKey = now.getFullYear() + "-" + now.getMonth() + "-" + now.getDate();
    if (cache.dayKey !== dayKey) {
      cache.dayKey = dayKey;
      if (el.date) el.date.textContent = now.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });
      var hols = upcomingHolidays(now, 1);
      if (el.holiday && el.holidayText) {
        if (!hols.length) {
          el.holiday.hidden = true;
        } else {
          var today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
          var diff = Math.round((hols[0][0] - today) / 86400000);
          var name = hols[0][1];
          if (diff <= 0) el.holidayText.textContent = "Today: " + name + "!";
          else if (diff === 1) el.holidayText.textContent = "Tomorrow: " + name;
          else el.holidayText.innerHTML = name + ' <em>· in ' + diff + " days</em>";
          el.holiday.hidden = false;
        }
      }
    }
  }

  /* ---------------- hero (now) ---------------- */
  function renderHero(S) {
    if (!S || !S.weather) return;
    var w = S.weather, today = S.today || {};
    if (el.heroIcon) {
      if (w.key == null) {
        if (!el.heroIcon.classList.contains("hidden")) el.heroIcon.classList.add("hidden");
        lastIcon = { key: null, isDay: true };
      } else {
        lastIcon = { key: w.key, isDay: !!w.isDay };
        var src = FD.icons.iconFor(w.key, w.isDay, true);
        if (cache.heroIconSrc !== src) {
          cache.heroIconSrc = src;
          el.heroIcon.classList.remove("hidden");
          el.heroIcon.src = src;
        }
      }
    }
    var tempTxt = FD.data.fmtTemp(w.temp);
    setText(el.heroTemp, "heroTemp", tempTxt);
    if (el.heroTemp) el.heroTemp.classList.toggle("ph", w.temp == null || isNaN(w.temp));
    setText(el.heroCond, "heroCond", w.label || "—");
    setText(el.heroFeels, "heroFeels", w.feels == null || isNaN(w.feels) ? "Feels like —" : "Feels like " + Math.round(w.feels) + "°");
    setText(el.heroHi, "heroHi", FD.data.fmtTemp(today.hi));
    setText(el.heroLo, "heroLo", FD.data.fmtTemp(today.lo));
  }

  /* ---------------- glass rail ---------------- */
  function renderHours(S) {
    if (!el.hours) return;
    var list = (S.hourly || []).slice(1, 7);
    var sig = [];
    for (var i = 0; i < 6; i++) {
      var c = list[i];
      sig.push(c ? c.label + "|" + c.key + "|" + (c.isDay ? 1 : 0) + "|" + FD.data.fmtTemp(c.temp) : "-");
    }
    sig = sig.join("~") + "|" + (S.preview ? "p" : "l");
    if (cache.hoursSig === sig) return;
    cache.hoursSig = sig;
    var html = "";
    for (var j = 0; j < 6; j++) {
      var h = list[j];
      if (h) {
        html += '<div class="hr' + (j === 0 ? " first" : "") + '">'
          + "<span>" + h.label + "</span>"
          + '<img src="' + FD.icons.staticFor(h.key, h.isDay) + '" alt="" width="30" height="30">'
          + "<b>" + FD.data.fmtTemp(h.temp) + "</b></div>";
      } else {
        html += '<div class="hr' + (j === 0 ? " first" : "") + '"><span>—</span>'
          + '<img class="dim" src="' + ICON_FALLBACK + '" alt="" width="30" height="30"><b>—</b></div>';
      }
    }
    el.hours.innerHTML = html;
  }

  function renderSun(S) {
    var info = FD.data.sunInfo(S.min, S.sr, S.ss);
    setText(el.sunStatus, "sunStatus", info.status);
    var f = Math.max(0, Math.min(1, info.frac));
    var ang = Math.PI * f;
    var x = 108 - 96 * Math.cos(ang), y = 30 - 25 * Math.sin(ang);
    var xs = x.toFixed(1), ys = y.toFixed(1);
    if (el.sunDot && cache.sunX !== xs + "," + ys) {
      cache.sunX = xs + "," + ys;
      el.sunDot.setAttribute("cx", xs); el.sunDot.setAttribute("cy", ys);
      if (el.sunHalo) { el.sunHalo.setAttribute("cx", xs); el.sunHalo.setAttribute("cy", ys); }
    }
    var d = f > 0.004 ? "M12 30 A 96 25 0 0 1 " + xs + " " + ys : "";
    if (el.sunProg && cache.sunD !== d) { cache.sunD = d; el.sunProg.setAttribute("d", d); }
    if (el.sun) {
      var off = info.mode !== "day";
      if (cache.sunOff !== off) { cache.sunOff = off; el.sun.classList.toggle("off", off); }
    }
    setText(el.sunrise, "sunrise", FD.data.fmtTime(S.sr));
    setText(el.sunset, "sunset", FD.data.fmtTime(S.ss));
  }

  function renderStats(S) {
    var w = S.weather || {};
    /* wind */
    var windHtml = "—";
    if (w.wind != null && !isNaN(w.wind)) {
      var dirTxt = FD.data.windDir(w.windDir);
      windHtml = Math.round(w.wind) + " mph" + (dirTxt ? " <em>" + dirTxt + "</em>" : "");
    }
    if (el.wind && cache.windHtml !== windHtml) { cache.windHtml = windHtml; el.wind.innerHTML = windHtml; }
    /* humidity */
    setText(el.humidity, "humidity", w.humidity == null || isNaN(w.humidity) ? "—" : Math.round(w.humidity) + "%");
    /* air quality */
    var aqi = S.air && S.air.aqi != null ? S.air.aqi : null;
    var aqiCat = FD.data.aqiInfo(aqi);
    if (el.aqi) {
      var aqiTxt = aqiCat ? Math.round(aqi) + " · " + aqiCat.label : "—";
      if (cache.aqiTxt !== aqiTxt) { cache.aqiTxt = aqiTxt; el.aqi.textContent = aqiTxt; }
    }
    if (el.aqiDot) {
      var dotSig = aqiCat ? "on|" + aqiCat.color : "off";
      if (cache.aqiDot !== dotSig) {
        cache.aqiDot = dotSig;
        el.aqiDot.classList.toggle("off", !aqiCat);
        if (aqiCat) el.aqiDot.style.color = aqiCat.color;
      }
    }
    /* UV */
    var uv = S.uv && S.uv.now != null ? FD.data.uvInfo(S.uv.now) : null;
    setText(el.uv, "uv", uv ? uv.value.toFixed(1) + " · " + uv.label : "—");
  }

  function renderRail(S) {
    renderHours(S);
    renderSun(S);
    renderStats(S);
  }

  /* ---------------- trivia ---------------- */
  function showTrivia(idx, animate) {
    var list = FD.data.TRIVIA, n = list.length;
    var text = list[((idx % n) + n) % n];
    if (!el.fact) return;
    var token = ++triviaToken;
    if (triviaTimer) { clearTimeout(triviaTimer); triviaTimer = null; }
    if (!animate) {
      el.fact.textContent = text;
      void el.fact.offsetWidth;
      el.fact.classList.add("on");
      return;
    }
    el.fact.classList.remove("on");
    triviaTimer = setTimeout(function () {
      if (token !== triviaToken) return;
      el.fact.textContent = text;
      el.fact.classList.add("on");
    }, 340);
  }

  function renderAll(S) {
    renderClock(S);
    renderHero(S);
    renderRail(S);
  }

  FD.hud = { init: init, renderAll: renderAll, renderClock: renderClock, renderHero: renderHero, renderRail: renderRail, showTrivia: showTrivia };
})();
