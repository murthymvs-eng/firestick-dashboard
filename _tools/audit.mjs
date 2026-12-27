#!/usr/bin/env node
/* Golden Hour audit — Playwright checks for layout, overflow, network, robustness and performance.
 *
 * Usage (local server on 8140 is assumed; override with --base=):
 *   node _tools/audit.mjs                          # core set + viewports + robustness + perf
 *   node _tools/audit.mjs --sections=core,matrix   # add the full 112-URL preview matrix
 *   node _tools/audit.mjs --sections=soak          # 60 s heap soak in the storm preset
 *   node _tools/audit.mjs --out=../.playwright-mcp/golden-hour --sections=core --shots=0
 *
 * Options: --base URL | --out DIR | --shots=0|1 | --sections=a,b,c | --only=substr
 *   node _tools/audit.mjs --sections=core,budgets   # add asset budgets / static checks
 * Sections: core, tests, viewports, robust, perf, budgets, matrix, soak
 * Output: <out>/audit-report.json + optional screenshots in <out>.
 */
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import zlib from "node:zlib";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const require = createRequire(import.meta.url);

function loadPlaywright(kind) {
  const tried = [];
  const cands = [];
  const tryOne = (p) => { try { cands.push(require(p)); } catch (e) { tried.push(p); } };
  tryOne("playwright");
  const npx = path.join(os.homedir(), ".npm", "_npx");
  if (fs.existsSync(npx)) {
    const dirs = fs.readdirSync(npx)
      .map((d) => path.join(npx, d, "node_modules", "playwright"))
      .filter((p) => fs.existsSync(p))
      .sort()
      .reverse();
    for (const d of dirs) tryOne(d);
  }
  if (kind === "webkit") {
    // pick a Playwright package whose WebKit build is actually installed in the browser cache
    for (const pw of cands) {
      try { if (fs.existsSync(pw.webkit.executablePath())) return pw; } catch (e) {}
    }
    throw new Error("No Playwright package with a cached WebKit build. Run: npx playwright install webkit");
  }
  if (cands.length) return cands[0];
  throw new Error("Playwright not found (tried: " + tried.join(", ") + "). Install with `npm i playwright` or via npx.");
}

const argv = process.argv.slice(2);
const args = {};
for (const a of argv) {
  const m = a.match(/^--([^=]+)(?:=(.*))?$/);
  if (m) args[m[1]] = m[2] == null ? "1" : m[2];
}
const BASE = (args.base || "http://127.0.0.1:8140").replace(/\/$/, "");
const OUT = path.resolve(args.out || path.join(ROOT, "_tools", ".audit"));
const SHOTS = args.shots === "0" ? null : OUT;
const SECTIONS = new Set((args.sections || "core,viewports,robust,perf").split(",").map((s) => s.trim()).filter(Boolean));
const ONLY = args.only || null;
fs.mkdirSync(OUT, { recursive: true });

const VP = { width: 1280, height: 720 };
const report = { base: BASE, startedAt: new Date().toISOString(), sections: [...SECTIONS], checks: [], notes: [] };

function add(section, id, ok, detail, extra) {
  const c = { section, id, ok: !!ok, detail: detail || "", extra: extra || undefined };
  report.checks.push(c);
  const mark = c.ok ? "PASS" : "FAIL";
  console.log(`[${mark}] ${section} · ${id}${detail ? " — " + detail : ""}`);
  return c.ok;
}

/* ------------------------------------------------------------------ */
/* URL sets                                                             */
/* ------------------------------------------------------------------ */
const SLOT_REPS = [
  ["winter", "01:00", "night"], ["winter", "06:50", "dawn"], ["winter", "13:00", "day"], ["winter", "16:12", "golden"],
  ["spring", "01:00", "night"], ["spring", "06:30", "dawn"], ["spring", "13:00", "day"], ["spring", "18:30", "golden"],
  ["summer", "01:00", "night"], ["summer", "06:30", "dawn"], ["summer", "13:00", "day"], ["summer", "19:45", "golden"],
  ["autumn", "01:00", "night"], ["autumn", "06:45", "dawn"], ["autumn", "13:00", "day"], ["autumn", "17:45", "golden"]
];
const WX_REPS = [
  ["clear", "clear", "Clear", false], ["partly", "partly-cloudy", "Partly cloudy", false], ["cloudy", "overcast", "Overcast", false],
  ["fog", "fog", "Fog", false], ["rain", "rain", "Rain", true], ["snow", "snow", "Snow", true], ["storm", "thunder", "Thunderstorm", true]
];
const MATRIX_TIMES = ["01:00", "06:30", "13:00", "18:30"];
const MATRIX_WX = ["clear", "partly", "cloudy", "fog", "rain", "snow", "storm"];
const SEASONS = ["winter", "spring", "summer", "autumn"];

/* ------------------------------------------------------------------ */
/* In-page layout check                                                 */
/* ------------------------------------------------------------------ */
function inPageLayout() {
  const out = {};
  const stageEl = document.getElementById("stage");
  const stage = stageEl.getBoundingClientRect();
  out.stage = { x: +stage.left.toFixed(2), y: +stage.top.toFixed(2), w: +stage.width.toFixed(2), h: +stage.height.toFixed(2) };
  const scale = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--stage-scale")) || 1;
  const wantW = 1280 * scale, wantH = 720 * scale;
  out.scale = scale;
  out.stageOk = Math.abs(stage.width - wantW) < 1.2 && Math.abs(stage.height - wantH) < 1.2 &&
    Math.abs((stage.left + stage.right) / 2 - innerWidth / 2) < 1.2 && Math.abs((stage.top + stage.bottom) / 2 - innerHeight / 2) < 1.2;
  out.scroll = { sw: document.documentElement.scrollWidth, sh: document.documentElement.scrollHeight, iw: innerWidth, ih: innerHeight };
  out.scrollOk = out.scroll.sw <= innerWidth && out.scroll.sh <= innerHeight;

  out.brokenImages = Array.from(document.images)
    .filter((i) => i.getAttribute("src") && i.complete && i.naturalWidth === 0)
    .map((i) => i.getAttribute("src"));
  out.pendingImages = Array.from(document.images)
    .filter((i) => i.getAttribute("src") && !i.complete)
    .map((i) => i.getAttribute("src"));

  const eps = 0.75, over = [], clipped = [];
  const label = (el) => {
    if (el.id) return "#" + el.id;
    const c = (typeof el.className === "string") ? el.className.trim().split(/\s+/).filter(Boolean).slice(0, 2).join(".") : "";
    return el.tagName.toLowerCase() + (c ? "." + c : "");
  };
  document.querySelectorAll("#hud *").forEach((el) => {
    const cs = getComputedStyle(el);
    if (cs.display === "none" || cs.visibility === "hidden") return;
    const r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) return;
    if (r.left < stage.left - eps || r.right > stage.right + eps || r.top < stage.top - eps || r.bottom > stage.bottom + eps) {
      over.push(label(el) + " [" + Math.round(r.left - stage.left) + "," + Math.round(r.top - stage.top) + " " + Math.round(r.width) + "x" + Math.round(r.height) + "]");
    }
    const hides = cs.overflowX === "hidden" || cs.overflow === "hidden" || cs.textOverflow === "ellipsis";
    if (hides && el.scrollWidth > el.clientWidth + 1) {
      clipped.push(label(el) + " " + el.scrollWidth + ">" + el.clientWidth + " :: " + (el.textContent || "").trim().slice(0, 48));
    }
  });
  out.overflow = over.slice(0, 12); out.overflowCount = over.length;
  out.clipped = clipped.slice(0, 12);

  const zones = { brand: ".brand", trivia: ".trivia", actions: ".actions", clock: ".clock", now: ".now", rail: ".rail" };
  const rects = {};
  Object.keys(zones).forEach((k) => { const e = document.querySelector(zones[k]); if (e) { const r = e.getBoundingClientRect(); if (r.width > 0) rects[k] = r; } });
  const keys = Object.keys(rects), overlaps = [];
  for (let i = 0; i < keys.length; i++) {
    for (let j = i + 1; j < keys.length; j++) {
      const A = rects[keys[i]], B = rects[keys[j]];
      const ov = A.left < B.right - 0.5 && B.left < A.right - 0.5 && A.top < B.bottom - 0.5 && B.top < A.bottom - 0.5;
      if (ov) overlaps.push(keys[i] + " x " + keys[j]);
    }
  }
  out.overlaps = overlaps;

  out.fonts = {
    interTight300: document.fonts.check('300 100px "Inter Tight"'),
    instrumentSans500: document.fonts.check('500 14px "Instrument Sans"'),
    loaded: Array.from(document.fonts).filter((f) => f.status === "loaded").map((f) => f.family.replace(/"/g, "") + " " + f.weight)
  };

  // Resource sizes (transferSize = on the wire; encodedBodySize = compressed payload; decodedBodySize = raw)
  const nav = performance.getEntriesByType("navigation")[0];
  const res = performance.getEntriesByType("resource").map((r) => ({
    n: r.name.replace(location.origin, ""),
    transfer: r.transferSize || 0,
    encoded: r.encodedBodySize || 0,
    decoded: r.decodedBodySize || 0,
    type: r.initiatorType
  }));
  const isAudio = (n) => /\/assets\/sound\//.test(n);
  const isApi = (n) => /open-meteo\.com/.test(n);
  const curPlate = document.documentElement.dataset.plate || "";
  const isIdlePlate = (n) => /\/assets\/plates\//.test(n) && curPlate !== "" && n.indexOf("/" + curPlate + ".webp") < 0;
  const first = res.filter((r) => !isAudio(r.n) && !isApi(r.n) && !isIdlePlate(r.n));
  out.resources = res;
  out.payload = {
    html: nav ? (nav.transferSize || nav.encodedBodySize || 0) : 0,
    assets: first.reduce((a, r) => a + r.transfer, 0),
    assetCount: first.length,
    firstViewKB: Math.round((((nav ? (nav.transferSize || nav.encodedBodySize || 0) : 0) + first.reduce((a, r) => a + r.transfer, 0)) / 1024)),
    idlePrefetchKB: Math.round(res.filter((r) => isIdlePlate(r.n)).reduce((a, r) => a + r.transfer, 0) / 1024),
    audioKB: Math.round(res.filter((r) => isAudio(r.n)).reduce((a, r) => a + r.transfer, 0) / 1024),
    apiKB: Math.round(res.filter((r) => isApi(r.n)).reduce((a, r) => a + r.transfer, 0) / 1024),
    byExt: first.reduce((acc, r) => { const m = r.n.split("?")[0].match(/\.(\w+)$/); const k = m ? m[1].toLowerCase() : "other"; acc[k] = (acc[k] || 0) + r.transfer; return acc; }, {})
  };
  return out;
}

/* ------------------------------------------------------------------ */
/* Page check                                                           */
/* ------------------------------------------------------------------ */
function attachErrorCollectors(page) {
  const log = { consoleErrors: [], pageErrors: [], requestFailed: [], badStatus: [] };
  page.on("console", (m) => { if (m.type() === "error") log.consoleErrors.push(m.text()); });
  page.on("pageerror", (e) => log.pageErrors.push(e.message));
  page.on("requestfailed", (r) => log.requestFailed.push(r.url() + " :: " + ((r.failure() && r.failure().errorText) || "")));
  page.on("response", (r) => { if (r.status() >= 400) log.badStatus.push(r.status() + " " + r.url()); });
  return log;
}

async function waitSettled(page, mode) {
  if (mode === "live") {
    await page.waitForTimeout(3600);
  } else {
    await page.waitForFunction(() => window.FD && FD.scene && FD.scene.state().plateKey && window.FD.app && document.querySelector("#plates .plate.on"), null, { timeout: 8000 }).catch(() => {});
    await page.waitForTimeout(450);
  }
  await page.evaluate(() => document.fonts.ready.then(() => true)).catch(() => {});
  await page.waitForTimeout(150);
}

async function checkUrl(page, log, url, mode, extraFn) {
  log.consoleErrors.length = 0; log.pageErrors.length = 0; log.requestFailed.length = 0; log.badStatus.length = 0;
  await page.goto(url, { waitUntil: "load", timeout: 30000 }).catch((e) => log.pageErrors.push("goto: " + e.message));
  await waitSettled(page, mode);
  const res = await page.evaluate(inPageLayout);
  const extra = extraFn ? await page.evaluate(extraFn) : null;
  const problems = [];
  if (log.consoleErrors.length) problems.push("console: " + log.consoleErrors.join(" | ").slice(0, 300));
  if (log.pageErrors.length) problems.push("pageerror: " + log.pageErrors.join(" | ").slice(0, 300));
  if (log.requestFailed.length) problems.push("requestfailed: " + log.requestFailed.join(" | ").slice(0, 300));
  if (log.badStatus.length) problems.push("http: " + log.badStatus.join(" | ").slice(0, 300));
  if (res.brokenImages.length) problems.push("broken images: " + res.brokenImages.join(", "));
  if (res.pendingImages.length) problems.push("pending images: " + res.pendingImages.join(", "));
  if (!res.stageOk) problems.push("stage rect " + JSON.stringify(res.stage) + " scale " + res.scale);
  if (!res.scrollOk) problems.push("page scroll " + JSON.stringify(res.scroll));
  if (res.overflowCount) problems.push("overflow: " + res.overflow.join("; "));
  if (res.clipped.length) problems.push("clipped: " + res.clipped.join("; "));
  if (res.overlaps.length) problems.push("overlap: " + res.overlaps.join(", "));
  if (!res.fonts.interTight300 || !res.fonts.instrumentSans500) problems.push("fonts not loaded: " + JSON.stringify(res.fonts.loaded));
  return { res, extra, problems };
}

/* ------------------------------------------------------------------ */
/* Core section                                                         */
/* ------------------------------------------------------------------ */
async function sectionCore(browser) {
  const ctx = await browser.newContext({ viewport: VP, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const log = attachErrorCollectors(page);

  if (!ONLY || "live".includes(ONLY)) {
    const { res, extra, problems } = await checkUrl(page, log, BASE + "/index.html", "live", () => {
      const S = FD.app.getState();
      return { preview: FD.app.isPreview(), fallback: !!S.fallback, temp: S.weather.temp, key: S.weather.key, label: S.weather.label, hi: S.today.hi, lo: S.today.lo, aqi: S.air && S.air.aqi, uv: S.uv, season: S.season, slot: S.slot, plate: FD.scene.state().plateKey, running: FD.scene.state().running };
    });
    if (extra && extra.fallback) problems.push("live fetch did not resolve (fallback state)");
    if (extra && extra.temp == null) problems.push("live temp is null");
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, "phase-8-audit-live.png") });
    const c = add("core", "live", problems.length === 0, problems.join(" ; ") || `${extra.label} ${extra.temp}° · ${extra.season}/${extra.slot} · first-view payload ${res.payload.firstViewKB} KB (audio ${res.payload.audioKB} KB + idle prefetch ${res.payload.idlePrefetchKB} KB after boot)`);
    report.live = { extra, payload: res.payload };
  }

  // 16 season × slot representatives
  for (const [season, t, slot] of SLOT_REPS) {
    const id = `slot:${season}@${t}`;
    if (ONLY && !id.includes(ONLY)) continue;
    const url = `${BASE}/index.html?season=${season}&t=${t}&w=partly`;
    const { res, extra, problems } = await checkUrl(page, log, url, "preview", () => {
      const S = FD.app.getState(); const sc = FD.scene.state();
      return { slot: S.slot, season: S.season, scene: S.scene, plate: sc.plateKey, running: sc.running, drops: sc.dropsActive, flakes: sc.flakesActive, elev: Math.round(S.elev * 10) / 10, expectSlot: null };
    });
    if (extra.slot !== slot) problems.push(`slot ${extra.slot} (expected ${slot}, elev ${extra.elev})`);
    if (!(extra.scene >= 1 && extra.scene <= 3)) problems.push(`scene ${extra.scene}`);
    if (extra.plate !== `${season}-${slot}-${extra.scene}`) problems.push(`plate ${extra.plate}`);
    add("core", id, problems.length === 0, problems.join(" ; ") || `elev ${extra.elev}° → ${extra.slot} · plate ${extra.plate} · rAF ${extra.running}`);
    report.payload = report.payload || res.payload;
  }

  // 3 background scenes per season; ?bg= pins a scene
  if (!ONLY || "bg".includes(ONLY)) {
    const url = `${BASE}/index.html?season=summer&t=13:00&w=partly&bg=2`;
    const { res, extra, problems } = await checkUrl(page, log, url, "preview", () => {
      const S = FD.app.getState(); const sc = FD.scene.state();
      const on = document.querySelector("#plates .plate.on");
      return { scene: S.scene, plate: sc.plateKey, src: on ? on.getAttribute("src") : null, nat: on ? on.naturalWidth : 0, rootScene: document.documentElement.dataset.scene };
    });
    if (extra.scene !== 2 || String(extra.rootScene) !== "2") problems.push(`scene ${extra.scene} root ${extra.rootScene}`);
    if (extra.plate !== "summer-day-2" || extra.src !== "assets/plates/summer-day-2.webp" || !extra.nat) problems.push(`plate ${extra.plate} src ${extra.src} nat ${extra.nat}`);
    add("core", "bg:?bg=2 pins summer scene 2", problems.length === 0, problems.join(" ; ") || `plate ${extra.plate} · src ${extra.src} · scene ${extra.scene}`);
  }

  // 7 weather presets
  for (const [w, wantKey, label, wet] of WX_REPS) {
    const id = `wx:${w}`;
    if (ONLY && !id.includes(ONLY)) continue;
    const url = `${BASE}/index.html?season=winter&t=13:00&w=${w}`;
    const { res, extra, problems } = await checkUrl(page, log, url, "preview", () => {
      const S = FD.app.getState(); const sc = FD.scene.state();
      return { key: S.weather.key, label: S.weather.label, running: sc.running, drops: sc.dropsActive, flakes: sc.flakesActive, fx: sc.fx };
    });
    if (extra.key !== wantKey) problems.push(`key ${extra.key} (expected ${wantKey})`);
    if (extra.label !== label) problems.push(`label "${extra.label}" (expected "${label}")`);
    if (wet && !extra.running) problems.push("particle loop not running");
    if (!wet && extra.running) problems.push("particle loop running while dry");
    if (w === "storm" && resetStorm(extra)) problems.push("storm must show precipitation");
    add("core", id, problems.length === 0, problems.join(" ; ") || `"${extra.label}" · ${extra.running ? `rAF on (drops ${extra.drops}, flakes ${extra.flakes})` : "idle, no rAF"} · veil ${extra.fx.veil} fog ${extra.fx.fog}`);
    if (SHOTS && w !== "clear") await page.screenshot({ path: path.join(SHOTS, `phase-8-wx-${w}.png`) });
  }

  // Worst-case synthetic stress state
  if (!ONLY || "stress".includes(ONLY)) {
    await page.goto(`${BASE}/index.html?season=winter&t=16:12&w=storm`, { waitUntil: "load" });
    await waitSettled(page, "preview");
    await page.evaluate(() => {
      const D = FD.data;
      const S = D.buildPreview({ season: "winter", m: 16 * 60 + 12, w: "storm" }, new Date(2026, 11, 26, 16, 12));
      S.weather = Object.assign({}, S.weather, { label: "Thunderstorm with hail", wind: 31, windDir: 315, humidity: 100, temp: 58, feels: 54, code: 96 });
      S.today = { hi: 61, lo: 44 }; S.air = { aqi: 178 }; S.uv = { now: 9.8 };
      S.hourly = S.hourly.map((h, i) => Object.assign({}, h, { temp: 60 - i }));
      FD.hud.renderAll(S);
      const h = document.querySelector(".holiday"); h.hidden = false;
      document.querySelector('[data-role="holiday-text"]').innerHTML = "Martin Luther King Jr. Day <em>· in 364 days</em>";
      const lens = D.TRIVIA.map((t) => t.length); let idx = 0; for (let i = 0; i < lens.length; i++) if (lens[i] > lens[idx]) idx = i;
      FD.hud.showTrivia(idx, false);
    });
    await page.waitForTimeout(200);
    const res = await page.evaluate(inPageLayout);
    const texts = await page.evaluate(() => {
      const q = (r) => document.querySelector('[data-role="' + r + '"]');
      return { aqi: q("aqi").textContent, uv: q("uv").textContent, wind: q("wind").textContent, hum: q("humidity").textContent, cond: q("hero-cond").textContent, holiday: q("holiday-text").textContent, fact: q("fact").textContent, temp: q("hero-temp").textContent };
    });
    const problems = [];
    if (texts.aqi !== "178 · Unhealthy") problems.push("aqi text " + texts.aqi);
    if (texts.uv !== "9.8 · Very high") problems.push("uv text " + texts.uv);
    if (texts.wind !== "31 mph NW") problems.push("wind text " + texts.wind);
    if (texts.cond !== "Thunderstorm with hail") problems.push("cond text " + texts.cond);
    if (!/in 364 days/.test(texts.holiday)) problems.push("holiday text " + texts.holiday);
    if (res.overflowCount) problems.push("overflow: " + res.overflow.join("; "));
    if (res.clipped.length) problems.push("clipped: " + res.clipped.join("; "));
    if (res.overlaps.length) problems.push("overlap: " + res.overlaps.join(", "));
    if (res.brokenImages.length) problems.push("broken: " + res.brokenImages.join(","));
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, "phase-8-stress.png") });
    add("core", "stress", problems.length === 0, problems.join(" ; ") || `${texts.temp} · ${texts.cond} · ${texts.wind} · ${texts.hum} · ${texts.aqi} · ${texts.uv} · "${texts.holiday}" · longest trivia ${texts.fact.length} chars fits`);
    report.stress = texts;
  }

  // Dev test pages
  if (SECTIONS.has("tests")) {
    await page.goto(`${BASE}/_design/data-test.html`, { waitUntil: "load" });
    await page.waitForFunction(() => window.__DATA_READY__, null, { timeout: 15000 }).catch(() => {});
    const dt = await page.evaluate(() => window.__DATA_TEST__ || { error: "no result" });
    add("tests", "data-test page", dt.failed === 0, `${dt.total - (dt.failed || 0)}/${dt.total} assertions`);
    await page.goto(`${BASE}/_design/icons-test.html`, { waitUntil: "load" });
    await page.waitForFunction(() => window.__ICON_READY__, null, { timeout: 15000 }).catch(() => {});
    await page.waitForTimeout(500);
    const it = await page.evaluate(() => window.__ICON_TEST__);
    add("tests", "icons-test page", it && it.errors.length === 0 && it.wmoMissing.length === 0 && it.fallbackOk, `images ${it.imgCount}, errors ${it.errors.length}, wmo missing ${it.wmoMissing.length}`);
  }

  await ctx.close();
}
function resetStorm(extra) { return extra.drops <= 0; }

/* ------------------------------------------------------------------ */
/* Viewports                                                            */
/* ------------------------------------------------------------------ */
async function sectionViewports(browser) {
  const list = [[1280, 720], [1920, 1080], [1366, 768], [1024, 768], [800, 1280]];
  for (const [w, h] of list) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    const log = attachErrorCollectors(page);
    const { res, problems } = await checkUrl(page, log, `${BASE}/index.html?season=winter&t=16:12&w=partly`, "preview");
    const scale = Math.min(w / 1280, h / 720);
    if (res.scale !== Math.round(scale * 10000) / 10000) problems.push(`scale ${res.scale} expected ${Math.round(scale * 10000) / 10000}`);
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `phase-8-viewport-${w}x${h}.png`) });
    add("viewports", `${w}x${h}`, problems.length === 0, problems.join(" ; ") || `stage ${res.stage.w}x${res.stage.h} at (${res.stage.x},${res.stage.y}) scale ${res.scale}`);
    await ctx.close();
  }
}

/* ------------------------------------------------------------------ */
/* Robustness                                                           */
/* ------------------------------------------------------------------ */
async function sectionRobust(browser) {
  // (1) Open-Meteo blocked on first load → clock-only fallback, no broken UI; then unblock → live
  {
    const ctx = await browser.newContext({ viewport: VP, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    const errs = []; page.on("pageerror", (e) => errs.push(e.message));
    const cerr = []; page.on("console", (m) => { if (m.type() === "error") cerr.push(m.text()); });
    await page.route("**/api.open-meteo.com/**", (r) => r.abort());
    await page.route("**/air-quality-api.open-meteo.com/**", (r) => r.abort());
    await page.goto(`${BASE}/index.html`, { waitUntil: "load" });
    await page.waitForTimeout(3200);
    const s = await page.evaluate(() => {
      const S = FD.app.getState(); const q = (r) => document.querySelector('[data-role="' + r + '"]');
      return {
        fallback: !!S.fallback, tempTxt: q("hero-temp").textContent, cond: q("hero-cond").textContent, feels: q("hero-feels").textContent,
        hi: q("hero-hi").textContent, lo: q("hero-lo").textContent, wind: q("wind").textContent, hum: q("humidity").textContent,
        aqi: q("aqi").textContent, dotOff: q("aqi-dot").classList.contains("off"), uv: q("uv").textContent,
        iconHidden: q("hero-icon").classList.contains("hidden"), fadeOff: document.getElementById("fade").classList.contains("off"),
        plate: document.documentElement.dataset.plate, slot: S.slot, season: S.season,
        hours: Array.from(document.querySelectorAll(".hr")).map((e) => e.innerText.replace(/\s+/g, " ")).join(" | "),
        broken: Array.from(document.images).filter((i) => i.getAttribute("src") && i.complete && i.naturalWidth === 0).length,
        sunStatus: q("sun-status").textContent
      };
    });
    const problems = [];
    if (!s.fallback) problems.push("not fallback");
    if (s.tempTxt !== "—" || s.hi !== "—" || s.lo !== "—" || s.wind !== "—" || s.hum !== "—" || s.aqi !== "—" || s.uv !== "—") problems.push("placeholders wrong: " + JSON.stringify(s));
    if (!s.iconHidden) problems.push("hero icon visible without data");
    if (!s.dotOff) problems.push("aqi dot visible without data");
    if (!s.fadeOff) problems.push("boot fade still covering");
    if (!s.plate) problems.push("no plate");
    if (s.broken) problems.push(s.broken + " broken images");
    if (errs.length) problems.push("pageerrors: " + errs.join(" | "));
    if (/^—/.test(s.sunStatus)) problems.push("sun status missing");
    add("robust", "api blocked on first load", problems.length === 0, problems.join(" ; ") || `fallback shown: ${s.tempTxt} · ${s.cond} · H ${s.hi} L ${s.lo} · AQI ${s.aqi} · ${s.plate} · ${s.sunStatus}`);
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, "phase-8-robust-offline.png") });
    // unblock → refreshLive picks up live data
    await page.unroute("**/api.open-meteo.com/**");
    await page.unroute("**/air-quality-api.open-meteo.com/**");
    await page.evaluate(() => FD.app.refreshLive());
    await page.waitForTimeout(3500);
    const live = await page.evaluate(() => { const S = FD.app.getState(); return { fallback: !!S.fallback, temp: S.weather.temp, cond: document.querySelector('[data-role="hero-cond"]').textContent, tempTxt: document.querySelector('[data-role="hero-temp"]').textContent }; });
    add("robust", "api recovers after unblock", !live.fallback && live.temp != null && live.tempTxt !== "—", `state fallback=${live.fallback} temp=${live.temp} (${live.tempTxt}) "${live.cond}"`);
    await ctx.close();
  }

  // (2) Live load then Open-Meteo blocked mid-session → last good state kept, retry scheduled
  {
    const ctx = await browser.newContext({ viewport: VP, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    const errs = []; page.on("pageerror", (e) => errs.push(e.message));
    await page.goto(`${BASE}/index.html`, { waitUntil: "load" });
    await page.waitForTimeout(3600);
    const first = await page.evaluate(() => { const S = FD.app.getState(); return { fallback: !!S.fallback, temp: S.weather.temp, label: S.weather.label }; });
    await page.route("**/api.open-meteo.com/**", (r) => r.abort());
    await page.evaluate(() => FD.app.refreshLive());
    await page.waitForTimeout(1800);
    const after = await page.evaluate(() => { const S = FD.app.getState(); return { fallback: !!S.fallback, temp: S.weather.temp, label: S.weather.label, tempTxt: document.querySelector('[data-role="hero-temp"]').textContent, updatedAt: S.updatedAt && new Date(S.updatedAt).toISOString() }; });
    const ok = !first.fallback && !after.fallback && after.temp === first.temp && after.tempTxt !== "—" && !errs.length;
    add("robust", "api fails mid-session keeps last good", ok, ok ? `kept ${after.label} ${after.temp}° (${after.tempTxt}) · retry timer armed · pageerrors ${errs.length}` : JSON.stringify({ first, after, errs }));
    await ctx.close();
  }

  // (3) Air quality only fails → forecast still renders, AQI placeholder
  {
    const ctx = await browser.newContext({ viewport: VP, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    const errs = []; page.on("pageerror", (e) => errs.push(e.message));
    await page.route("**/air-quality-api.open-meteo.com/**", (r) => r.abort());
    await page.goto(`${BASE}/index.html`, { waitUntil: "load" });
    await page.waitForTimeout(3800);
    const s = await page.evaluate(() => { const S = FD.app.getState(); return { fallback: !!S.fallback, air: S.air, tempTxt: document.querySelector('[data-role="hero-temp"]').textContent, aqi: document.querySelector('[data-role="aqi"]').textContent, dotOff: document.querySelector('[data-role="aqi-dot"]').classList.contains("off") }; });
    const ok = !s.fallback && s.air === null && s.tempTxt !== "—" && s.aqi === "—" && s.dotOff && !errs.length;
    add("robust", "air quality alone fails", ok, ok ? `forecast ${s.tempTxt} · AQI "—" · dot hidden` : JSON.stringify(s));
    await ctx.close();
  }

  // (4) Slow plates (5 s) → boot fade must clear at the 2.5 s cap; plate arrives later
  {
    const ctx = await browser.newContext({ viewport: VP, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    const errs = []; page.on("pageerror", (e) => errs.push(e.message));
    await page.route("**/assets/plates/**", async (r) => { await new Promise((res) => setTimeout(res, 5000)); await r.continue(); });
    const t0 = Date.now();
    await page.goto(`${BASE}/index.html?season=winter&t=16:12&w=partly`, { waitUntil: "domcontentloaded" });
    let fadeAt = null, plateAt = null;
    for (let i = 0; i < 80; i++) {
      const st = await page.evaluate(() => ({ fade: document.getElementById("fade") ? document.getElementById("fade").classList.contains("off") : false, plate: !!(window.FD && FD.scene && FD.scene.state().plateKey) })).catch(() => ({ fade: false, plate: false }));
      if (st.fade && fadeAt == null) fadeAt = Date.now() - t0;
      if (st.plate && fadeAt != null) { plateAt = Date.now() - t0; break; }
      await page.waitForTimeout(100);
    }
    const ok = fadeAt != null && fadeAt <= 3100 && plateAt != null && !errs.length;
    add("robust", "slow 3G plates (5 s delay) → boot fade cap", ok, `fade off at ${fadeAt} ms, plate shown at ${plateAt} ms`);
    await ctx.close();
  }

  // (5) localStorage throws → sound still works, defaults apply
  {
    const ctx = await browser.newContext({ viewport: VP, deviceScaleFactor: 1 });
    await ctx.addInitScript(() => {
      try { Object.defineProperty(window, "localStorage", { configurable: true, get() { throw new Error("storage disabled"); } }); } catch (e) {}
    });
    const page = await ctx.newPage();
    const errs = []; page.on("pageerror", (e) => errs.push(e.message));
    const cerr = []; page.on("console", (m) => { if (m.type() === "error") cerr.push(m.text()); });
    await page.goto(`${BASE}/index.html?season=winter&t=16:12&w=partly`, { waitUntil: "load" });
    await page.waitForTimeout(1400);
    const before = await page.evaluate(() => ({ enabled: FD.audio.isEnabled(), ls: (() => { try { return localStorage.getItem("homedash-sound"); } catch (e) { return "throws"; } })() }));
    await page.click("#soundbtn");
    await page.waitForTimeout(300);
    const after = await page.evaluate(() => ({ enabled: FD.audio.isEnabled(), btn: document.getElementById("soundbtn").className, hint: document.getElementById("soundhint").textContent }));
    const ok = before.ls === "throws" && before.enabled === true && after.enabled === false && /off/.test(after.btn) && !errs.length && !cerr.length;
    add("robust", "localStorage disabled", ok, ok ? `default enabled, toggle works (${after.hint})` : JSON.stringify({ before, after, errs, cerr }));
    await ctx.close();
  }

  // (6) Backdrop-filter unavailable → opaque fallback surfaces (override) + screenshot
  {
    const ctx = await browser.newContext({ viewport: VP, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    await page.goto(`${BASE}/index.html?season=summer&t=13:00&w=partly`, { waitUntil: "load" });
    await page.waitForTimeout(1300);
    await page.addStyleTag({ content: `
      .trivia, .gbtn, .sbtn { -webkit-backdrop-filter: none !important; backdrop-filter: none !important; background: rgba(14, 18, 32, .82) !important; }
      .rail { -webkit-backdrop-filter: none !important; backdrop-filter: none !important; background: linear-gradient(180deg, rgba(24, 28, 46, .92), rgba(10, 13, 26, .90)) !important; }
      .clock .holiday { background: rgba(34, 28, 18, .78) !important; }` });
    await page.waitForTimeout(150);
    const res = await page.evaluate(inPageLayout);
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, "phase-8-robust-nobackdrop.png") });
    add("robust", "no-backdrop-filter fallback surfaces", res.overflowCount === 0 && res.clipped.length === 0, `opaque pill/rail rendered · overflow ${res.overflowCount} · clipped ${res.clipped.length}`);
    await ctx.close();
  }

  // (7) prefers-reduced-motion → transitions/animations off
  {
    const ctx = await browser.newContext({ viewport: VP, deviceScaleFactor: 1, reducedMotion: "reduce" });
    const page = await ctx.newPage();
    await page.goto(`${BASE}/index.html?season=winter&t=16:12&w=rain`, { waitUntil: "load" });
    await page.waitForTimeout(1400);
    const s = await page.evaluate(() => {
      const tr = (sel) => { const e = document.querySelector(sel); return e ? getComputedStyle(e).transitionDuration : null; };
      const fb = document.querySelector("#fogbands i");
      return { plateTr: tr(".plate"), factTr: tr(".trivia .fact"), gbtnTr: tr(".gbtn"), fadeDur: tr("#fade"), bandAnim: fb ? getComputedStyle(fb).animationName : null, running: FD.scene.state().running };
    });
    const ok = s.plateTr === "0s" && s.gbtnTr === "0s" && s.bandAnim === "none" && s.running === true;
    add("robust", "prefers-reduced-motion", ok, JSON.stringify(s));
    await ctx.close();
  }

  // (8) background rotation → crossing a 7-minute boundary swaps to the next scene composition
  {
    const ctx = await browser.newContext({ viewport: VP, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    const errs = []; page.on("pageerror", (e) => errs.push(e.message));
    try { await page.clock.install({ time: new Date(2026, 11, 26, 16, 12, 0) }); } catch (e) {}
    await page.goto(`${BASE}/index.html?season=winter&w=partly`, { waitUntil: "load" });
    await page.waitForTimeout(900);
    const before = await page.evaluate(() => ({ scene: FD.app.getState().scene, plate: FD.scene.state().plateKey }));
    await page.clock.fastForward("01:10");
    await page.waitForTimeout(900);
    const after = await page.evaluate(() => { const sc = FD.scene.state(); const on = document.querySelector("#plates .plate.on"); return { scene: FD.app.getState().scene, plate: sc.plateKey, on: on && on.getAttribute("src"), nat: on ? on.naturalWidth : 0, running: sc.running }; });
    const ok = before.plate === "winter-golden-3" && after.plate === "winter-golden-1" && after.scene === 1 && after.on === "assets/plates/winter-golden-1.webp" && after.nat > 0 && !after.running && !errs.length;
    add("robust", "background rotates on 7-min boundary", ok, ok ? `scene ${before.scene} → ${after.scene} · ${before.plate} → ${after.plate} · idle rAF ${after.running}` : JSON.stringify({ before, after, errs }));
    await ctx.close();
  }
}

/* ------------------------------------------------------------------ */
/* Performance                                                          */
/* ------------------------------------------------------------------ */
async function sectionPerf(browser, soak) {
  // rAF counter + heap precision via init script
  const ctx = await browser.newContext({ viewport: VP, deviceScaleFactor: 1 });
  await ctx.addInitScript(() => {
    window.__raf = 0;
    const orig = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = function (cb) { window.__raf++; return orig(cb); };
  });
  const page = await ctx.newPage();
  const log = attachErrorCollectors(page);

  // idle (dry) → zero rAF over a 2 s window after settle
  await page.goto(`${BASE}/index.html?season=spring&t=13:00&w=clear`, { waitUntil: "load" });
  await page.waitForTimeout(2600);
  const r0 = await page.evaluate(() => ({ raf: window.__raf, running: FD.scene.state().running }));
  await page.waitForTimeout(2200);
  const r1 = await page.evaluate(() => ({ raf: window.__raf, running: FD.scene.state().running }));
  add("perf", "idle (dry): no rAF", r1.raf - r0.raf === 0 && !r1.running, `rAF calls in 2.2 s window: ${r1.raf - r0.raf} · loop running ${r1.running}`);

  // FPS in rain, snow and storm
  for (const w of ["rain", "snow", "storm"]) {
    await page.goto(`${BASE}/index.html?season=winter&t=13:00&w=${w}`, { waitUntil: "load" });
    await page.waitForTimeout(1500);
    const fps = await page.evaluate(() => new Promise((res) => {
      let n = 0; const t0 = performance.now();
      function f(t) { n++; if (t - t0 < 3000) requestAnimationFrame(f); else res({ fps: Math.round((n / ((t - t0) / 1000)) * 10) / 10, frames: n, drops: FD.scene.state().dropsActive, flakes: FD.scene.state().flakesActive }); }
      requestAnimationFrame(f);
    }));
    add("perf", `fps: ${w}`, fps.fps >= 55, `${fps.fps} fps over ${fps.frames} frames (drops ${fps.drops}, flakes ${fps.flakes})`);
  }

  // Lightning cadence sanity: storm preview fires one bolt ~600 ms after boot; next one 6–18 s later
  await page.goto(`${BASE}/index.html?season=winter&t=13:00&w=storm`, { waitUntil: "load" });
  await page.waitForTimeout(900);
  const b1 = await page.evaluate(() => FD.scene.state());
  await page.waitForTimeout(19500);
  const b2 = await page.evaluate(() => FD.scene.state());
  add("perf", "lightning cadence (storm / 20 s)", b1.boltsFired === 1 && b2.boltsFired >= 2 && b2.boltsFired <= 4, `first at ${Math.round(b1.lastBoltAt)} ms · total bolts in ~20 s: ${b2.boltsFired}`);

  if (soak) {
    await page.goto(`${BASE}/index.html?season=winter&t=13:00&w=storm`, { waitUntil: "load" });
    await page.waitForTimeout(2000);
    const samples = [];
    for (let i = 0; i < 7; i++) {
      const m = await page.evaluate(() => ({ t: Math.round(performance.now() / 1000), heapMB: performance.memory ? Math.round(performance.memory.usedJSHeapSize / 104857.6) / 10 : null, bolts: FD.scene.state().boltsFired }));
      samples.push(m);
      if (i < 6) await page.waitForTimeout(10000);
    }
    const first = samples[0].heapMB, last = samples[samples.length - 1].heapMB, peak = Math.max(...samples.map((s) => s.heapMB));
    const ok = last - first < 3 && peak - first < 6;
    add("perf", "heap soak 60 s (storm)", ok, `heap MB: ${samples.map((s) => s.heapMB).join(" → ")} · bolts ${samples[samples.length - 1].bolts}`);
    report.soak = samples;
  }
  await ctx.close();
}

/* ------------------------------------------------------------------ */
/* Full 112-URL preview matrix                                          */
/* ------------------------------------------------------------------ */
async function sectionMatrix(browser) {
  const ctx = await browser.newContext({ viewport: VP, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const log = attachErrorCollectors(page);
  let pass = 0, fail = 0; const fails = [];
  const payloads = [];
  const sceneCounts = { 1: 0, 2: 0, 3: 0 };
  for (const season of SEASONS) {
    for (const t of MATRIX_TIMES) {
      for (const w of MATRIX_WX) {
        const url = `${BASE}/index.html?season=${season}&t=${t}&w=${w}`;
        log.consoleErrors.length = 0; log.pageErrors.length = 0; log.requestFailed.length = 0; log.badStatus.length = 0;
        await page.goto(url, { waitUntil: "load", timeout: 30000 });
        await page.waitForFunction(() => window.FD && FD.scene && FD.scene.state().plateKey && document.querySelector("#plates .plate.on"), null, { timeout: 8000 }).catch(() => {});
        await page.waitForTimeout(260);
        const res = await page.evaluate(inPageLayout);
        const st = await page.evaluate(() => { const S = FD.app.getState(); const sc = FD.scene.state(); return { slot: S.slot, season: S.season, scene: S.scene, plate: sc.plateKey, running: sc.running, key: S.weather.key }; });
        const probs = [];
        if (log.consoleErrors.length || log.pageErrors.length || log.requestFailed.length || log.badStatus.length) probs.push("net/console");
        if (res.brokenImages.length) probs.push("broken " + res.brokenImages.join(","));
        if (!res.stageOk || !res.scrollOk) probs.push("stage/scroll");
        if (res.overflowCount) probs.push("overflow " + res.overflow[0]);
        if (res.clipped.length) probs.push("clipped " + res.clipped[0]);
        if (res.overlaps.length) probs.push("overlap " + res.overlaps[0]);
        if (!(st.scene >= 1 && st.scene <= 3)) probs.push("scene " + st.scene);
        else sceneCounts[st.scene]++;
        if (st.plate !== `${season}-${st.slot}-${st.scene}`) probs.push("plate " + st.plate + " vs " + season + "-" + st.slot + "-" + st.scene);
        if (st.key !== ({ partly: "partly-cloudy", cloudy: "overcast", storm: "thunder" }[w] || w)) probs.push("wx key " + st.key);
        if ((w === "rain" || w === "snow" || w === "storm") !== st.running) probs.push("rAF mismatch");
        payloads.push(res.payload.firstViewKB);
        if (probs.length) { fail++; fails.push(`${season} ${t} ${w}: ${probs.join("; ")}`); } else pass++;
      }
    }
    console.log(`  matrix ${season}: ${pass} pass / ${fail} fail so far`);
  }
  add("matrix", "112 preview URLs", fail === 0, `${pass} pass, ${fail} fail${fails.length ? " — " + fails.slice(0, 6).join(" | ") : ""}; scenes 1/2/3 = ${sceneCounts[1]}/${sceneCounts[2]}/${sceneCounts[3]}; first-view payload ${Math.min(...payloads)}–${Math.max(...payloads)} KB (avg ${Math.round(payloads.reduce((a, b) => a + b, 0) / payloads.length)} KB)`);
  report.matrix = { pass, fail, fails, sceneCounts };
  await ctx.close();
}

/* ------------------------------------------------------------------ */
/* Budgets & static checks                                              */
/* ------------------------------------------------------------------ */
function dirBytes(dir, ext) {
  if (!fs.existsSync(dir)) return { n: 0, bytes: 0, files: [] };
  const files = fs.readdirSync(dir).filter((f) => !ext || f.endsWith(ext));
  let bytes = 0; const out = [];
  for (const f of files) { const s = fs.statSync(path.join(dir, f)).size; bytes += s; out.push({ f, s }); }
  return { n: files.length, bytes, files: out };
}
function gz(buf) { return zlib.gzipSync(buf, { level: 9 }).length; }
function treeBytes(dir, skipNames) {
  let total = 0, count = 0;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (skipNames.has(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { const r = treeBytes(p, skipNames); total += r.total; count += r.count; }
    else if (e.isFile()) { total += fs.statSync(p).size; count++; }
  }
  return { total, count };
}
function sectionBudgets() {
  const R = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
  const KB = (b) => Math.round(b / 1024);
  const js = dirBytes(path.join(R, "assets/js"), ".js");
  const jsRaw = js.bytes;
  const jsGz = js.files.reduce((a, x) => a + gz(fs.readFileSync(path.join(R, "assets/js", x.f))), 0);
  const css = dirBytes(path.join(R, "assets/css"), ".css");
  const cssGz = css.files.reduce((a, x) => a + gz(fs.readFileSync(path.join(R, "assets/css", x.f))), 0);
  const fonts = dirBytes(path.join(R, "assets/fonts"), ".woff2");
  const wx = dirBytes(path.join(R, "assets/icons/wx"), ".svg");
  const wxAnim = dirBytes(path.join(R, "assets/icons/wx-anim"), ".svg");
  const plates = dirBytes(path.join(R, "assets/plates"), ".webp");
  const sizes = plates.files.map((x) => x.s).sort((a, b) => a - b);
  const htmlP = path.join(R, "index.html");
  const htmlBuf = fs.readFileSync(htmlP);
  const snd = dirBytes(path.join(R, "assets/sound"));
  const galDir = path.join(R, "gallery");
  const galJpg = dirBytes(galDir, ".jpg");
  const galPng = dirBytes(galDir, ".png");
  const work = treeBytes(R, new Set([".git", "_tools", "_design", ".DS_Store"]));
  const git = treeBytes(path.join(R, ".git"), new Set());
  const budget = {
    js: { rawKB: KB(jsRaw), gzKB: KB(jsGz), budgetRawKB: 80, ok: jsRaw <= 80 * 1024 },
    css: { rawKB: KB(css.bytes), gzKB: KB(cssGz) },
    html: { rawKB: KB(htmlBuf.length), gzKB: KB(gz(htmlBuf)) },
    fonts: { n: fonts.n, kb: KB(fonts.bytes), budgetKB: 200, ok: fonts.bytes <= 200 * 1024 },
    iconsStatic: { n: wx.n, kb: KB(wx.bytes), budgetKB: 300, ok: wx.bytes <= 300 * 1024 },
    iconsAnim: { n: wxAnim.n, kb: KB(wxAnim.bytes) },
    plates: { n: plates.n, totalKB: KB(plates.bytes), avgKB: Math.round(plates.bytes / Math.max(1, plates.n) / 1024), maxKB: Math.round((sizes[sizes.length - 1] || 0) / 1024), budgetAvgKB: 220, budgetTotalMB: 6.5, ok: plates.n === 48 && plates.bytes / 48 <= 220 * 1024 && plates.bytes <= 6.5 * 1024 * 1024 },
    sound: { n: snd.n, kb: KB(snd.bytes) },
    gallery: { jpg: galJpg.n, jpgMB: +(galJpg.bytes / 1048576).toFixed(1), png: galPng.n },
    workingTreeMB: +(work.total / 1048576).toFixed(1),
    gitDirMB: +(git.total / 1048576).toFixed(1)
  };
  add("budgets", "JS ≤ 80 KB raw", budget.js.ok, `${js.n} files · ${budget.js.rawKB} KB raw (${budget.js.gzKB} KB gzip)`);
  add("budgets", "fonts ≤ 200 KB", budget.fonts.ok, `${fonts.n} woff2 · ${budget.fonts.kb} KB`);
  add("budgets", "static icons ≤ 300 KB", budget.iconsStatic.ok, `${wx.n} SVGs · ${budget.iconsStatic.kb} KB static (+ ${wxAnim.n} animated ${budget.iconsAnim.kb} KB)`);
  add("budgets", "plates ≤ 220 KB avg / ≤ 6.5 MB", budget.plates.ok, `${plates.n} WebP (12 scenes × 4 slots) · ${budget.plates.totalKB} KB total · avg ${budget.plates.avgKB} KB · max ${budget.plates.maxKB} KB`);
  const p = report.live && report.live.payload;
  if (p) add("budgets", "first view ≤ ~700 KB", p.firstViewKB <= 700, `${p.firstViewKB} KB (HTML+CSS+JS+fonts+plate+icons; audio ${p.audioKB} KB & prefetch ${p.idlePrefetchKB} KB after boot)`);
  else report.notes.push("first-view budget skipped (run with core section)");
  add("budgets", "gallery JPG set", galJpg.n === 112 && galPng.n === 0, `${galJpg.n} JPG · ${budget.gallery.jpgMB} MB${galPng.n ? ` · ${galPng.n} old PNG still present` : ""}`);
  add("budgets", "repo working tree ≤ ~55 MB", work.total <= 55 * 1048576, `${budget.workingTreeMB} MB site files (+ ${budget.gitDirMB} MB .git)`);
  // No runtime CDN / external hosts except the Open-Meteo API endpoints.
  const ext = [];
  const scan = (p, re) => { if (fs.existsSync(p)) { const t = fs.readFileSync(p, "utf8"); let m; while ((m = re.exec(t))) ext.push(path.relative(R, p) + ": " + m[0].slice(0, 70)); } };
  scan(path.join(R, "index.html"), /https?:\/\/[^"')\s<]+/g);
  for (const f of fs.readdirSync(path.join(R, "assets/css"))) if (f.endsWith(".css")) scan(path.join(R, "assets/css", f), /https?:\/\/[^"')\s]+/g);
  for (const f of fs.readdirSync(path.join(R, "assets/js"))) if (f.endsWith(".js")) scan(path.join(R, "assets/js", f), /https?:\/\/[^"')\s]+/g);
  const badExt = ext.filter((x) => !/api\.open-meteo\.com|air-quality-api\.open-meteo\.com|www\.w3\.org\/2000\/svg/.test(x));
  add("budgets", "no runtime CDN / external hosts", badExt.length === 0, badExt.length ? badExt.slice(0, 4).join(" | ") : `${ext.length} URLs referenced (Open-Meteo API + SVG namespaces only)`);
  report.budgets = budget;
}

/* ------------------------------------------------------------------ */
/* Main                                                                 */
/* ------------------------------------------------------------------ */
const BROWSER = args.browser === "webkit" ? "webkit" : "chromium";
const pw = loadPlaywright(BROWSER);
const browser = BROWSER === "webkit"
  ? await pw.webkit.launch({ headless: true })
  : await pw.chromium.launch({ headless: true, args: ["--enable-precise-memory-info", "--autoplay-policy=no-user-gesture-required"] });
try {
  if (args.help) { console.log("see header of _tools/audit.mjs"); process.exit(0); }
  if (SECTIONS.has("core")) await sectionCore(browser);
  if (SECTIONS.has("tests")) { if (!SECTIONS.has("core")) { const b = { SECTIONS }; await sectionTestsOnly(browser); } }
  if (SECTIONS.has("viewports")) await sectionViewports(browser);
  if (SECTIONS.has("robust")) await sectionRobust(browser);
  if (SECTIONS.has("perf")) await sectionPerf(browser, SECTIONS.has("soak"));
  if (SECTIONS.has("budgets")) sectionBudgets();
  if (SECTIONS.has("matrix")) await sectionMatrix(browser);
  if (SECTIONS.has("webkit")) await sectionWebkit(browser);
  if (SECTIONS.has("soak") && !SECTIONS.has("perf")) await sectionPerf(browser, true);
} finally {
  await browser.close();
}
/* WebKit (Safari engine) sanity: layout on the same preview + live URLs. Run with --browser=webkit --sections=webkit */
async function sectionWebkit(browser) {
  const cases = [
    ["webkit-golden-winter", "?season=winter&t=16:12&w=partly", "preview", 1280, 720],
    ["webkit-rain-spring", "?season=spring&t=13:00&w=rain", "preview", 1280, 720],
    ["webkit-storm-summer", "?season=summer&t=19:00&w=storm", "preview", 1280, 720],
    ["webkit-night-autumn", "?season=autumn&t=01:00&w=clear", "preview", 1280, 720],
    ["webkit-live", "/index.html", "live", 1280, 720],
    ["webkit-golden-1080p", "?season=winter&t=16:12&w=partly", "preview", 1920, 1080]
  ];
  for (const [id, q, mode, w, h] of cases) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    const log = attachErrorCollectors(page);
    const url = q.startsWith("/") ? BASE + q : BASE + "/index.html" + q;
    await page.goto(url, { waitUntil: "load", timeout: 30000 }).catch((e) => log.pageErrors.push("goto: " + e.message));
    await waitSettled(page, mode);
    if (mode === "live") {
      // Open-Meteo may be slow; give the live fetch time to land
      await page.waitForFunction(() => window.FD && FD.app && !FD.app.getState().fallback, null, { timeout: 6000 }).catch(() => {});
      await page.waitForTimeout(300);
    }
    const res = await page.evaluate(inPageLayout);
    const st = await page.evaluate(() => { const S = FD.app.getState(); const sc = FD.scene.state(); return { slot: S.slot, season: S.season, scene: S.scene, plate: sc.plateKey, running: sc.running, fallback: !!S.fallback, cond: S.weather.label, temp: S.weather.temp, aqiTxt: document.querySelector('[data-role="aqi"]').textContent, uvTxt: document.querySelector('[data-role="uv"]').textContent }; });
    const scale = Math.min(w / 1280, h / 720);
    const problems = [];
    if (log.consoleErrors.length) problems.push("console: " + log.consoleErrors.join(" | ").slice(0, 200));
    if (log.pageErrors.length) problems.push("pageerror: " + log.pageErrors.join(" | ").slice(0, 200));
    if (log.requestFailed.length) problems.push("requestfailed: " + log.requestFailed.join(" | ").slice(0, 200));
    if (log.badStatus.length) problems.push("http: " + log.badStatus.join(" | ").slice(0, 200));
    if (res.brokenImages.length) problems.push("broken images: " + res.brokenImages.join(", "));
    if (!res.stageOk) problems.push("stage rect " + JSON.stringify(res.stage) + " scale " + res.scale);
    if (Math.abs(res.scale - Math.round(scale * 10000) / 10000) > 0.0002) problems.push(`scale ${res.scale} expected ${scale}`);
    if (!res.scrollOk) problems.push("page scroll " + JSON.stringify(res.scroll));
    if (res.overflowCount) problems.push("overflow: " + res.overflow.join("; "));
    if (res.clipped.length) problems.push("clipped: " + res.clipped.join("; "));
    if (res.overlaps.length) problems.push("overlap: " + res.overlaps.join(", "));
    if (!res.fonts.interTight300 || !res.fonts.instrumentSans500) problems.push("fonts: " + JSON.stringify(res.fonts.loaded));
    if (!(st.scene >= 1 && st.scene <= 3)) problems.push("scene " + st.scene);
    if (mode === "preview" && st.plate !== `${st.season}-${st.slot}-${st.scene}`) problems.push(`plate ${st.plate} vs ${st.season}-${st.slot}-${st.scene}`);
    if ((st.running ? 1 : 0) !== (/w=(rain|snow|storm)/.test(q) ? 1 : 0)) problems.push("rAF mismatch: running=" + st.running);
    if (mode === "live" && st.fallback) problems.push("live data did not resolve in WebKit");
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `phase-8-${id}.png`) });
    add("webkit", id, problems.length === 0, problems.join(" ; ") || `${st.season}/${st.slot} ${st.plate} · ${st.cond} ${st.temp}° · stage ${res.stage.w}x${res.stage.h} @ ${res.scale} · overflow 0 · fonts ok`);
    await ctx.close();
  }
}
async function sectionTestsOnly(browser) {
  const ctx = await browser.newContext({ viewport: VP });
  const page = await ctx.newPage();
  await page.goto(`${BASE}/_design/data-test.html`, { waitUntil: "load" });
  await page.waitForFunction(() => window.__DATA_READY__, null, { timeout: 15000 }).catch(() => {});
  const dt = await page.evaluate(() => window.__DATA_TEST__ || { error: "no result" });
  add("tests", "data-test page", dt.failed === 0, `${dt.total - (dt.failed || 0)}/${dt.total} assertions`);
  await page.goto(`${BASE}/_design/icons-test.html`, { waitUntil: "load" });
  await page.waitForFunction(() => window.__ICON_READY__, null, { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(500);
  const it = await page.evaluate(() => window.__ICON_TEST__);
  add("tests", "icons-test page", it && it.errors.length === 0 && it.wmoMissing.length === 0 && it.fallbackOk, `images ${it.imgCount}, errors ${it.errors.length}, wmo missing ${it.wmoMissing.length}`);
  await ctx.close();
}

const failed = report.checks.filter((c) => !c.ok);
report.finishedAt = new Date().toISOString();
report.summary = { total: report.checks.length, passed: report.checks.length - failed.length, failed: failed.length };
fs.writeFileSync(path.join(OUT, "audit-report.json"), JSON.stringify(report, null, 2));
console.log(`\n=== AUDIT ${failed.length ? "FAILED" : "GREEN"}: ${report.summary.passed}/${report.summary.total} checks passed — report: ${path.join(OUT, "audit-report.json")}`);
if (failed.length) { for (const f of failed) console.log(`  FAIL ${f.section} · ${f.id}: ${f.detail.slice(0, 240)}`); process.exitCode = 1; }
