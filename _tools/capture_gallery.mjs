#!/usr/bin/env node
/* Golden Hour gallery capture — 4 seasons × 4 times × 7 weathers = 112 JPEG frames.
 *
 * Requires a local server (default http://127.0.0.1:8140) serving the repo root:
 *   python3 -m http.server 8140 --bind 127.0.0.1
 *
 * Usage:
 *   node _tools/capture_gallery.mjs                        # all 112 frames → gallery/<season>-<time>-<weather>.jpg
 *   node _tools/capture_gallery.mjs --season=winter        # one season (28 frames)
 *   node _tools/capture_gallery.mjs --only=winter-1830     # filename substring filter
 *   node _tools/capture_gallery.mjs --only=storm --quality=84
 *
 * Options: --base URL | --out DIR (default <repo>/gallery) | --season=a,b | --only=substr | --quality=86
 *
 * Every frame opens index.html in preview mode (?season=&t=&w=), so transitions are instant, the
 * clock/date/preset data are deterministic and the particle fields are seeded. For storm frames the
 * capture is frozen on the deterministic lightning bolt (~600 ms after boot, bolt at full opacity,
 * flash overlay at zero) so the strike is part of the still.
 */
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const require = createRequire(import.meta.url);

function loadPlaywright() {
  const tried = [];
  const tryOne = (p) => { try { return require(p); } catch (e) { tried.push(p); return null; } };
  let pw = tryOne("playwright");
  if (pw) return pw;
  const npx = path.join(os.homedir(), ".npm", "_npx");
  if (fs.existsSync(npx)) {
    const dirs = fs.readdirSync(npx)
      .map((d) => path.join(npx, d, "node_modules", "playwright"))
      .filter((p) => fs.existsSync(p))
      .sort()
      .reverse();
    for (const d of dirs) { pw = tryOne(d); if (pw) return pw; }
  }
  throw new Error("Playwright not found (tried: " + tried.join(", ") + "). Install with `npm i playwright` or via npx.");
}

const argv = process.argv.slice(2);
const args = {};
for (const a of argv) {
  const m = a.match(/^--([^=]+)(?:=(.*))?$/);
  if (m) args[m[1]] = m[2] == null ? "1" : m[2];
}
const BASE = (args.base || "http://127.0.0.1:8140").replace(/\/$/, "");
const OUT = path.resolve(args.out || path.join(ROOT, "gallery"));
const QUALITY = Math.max(40, Math.min(100, parseInt(args.quality || "86", 10) || 86));
const SEASONS = ["winter", "spring", "summer", "autumn"];
const TIMES = [["0100", "01:00"], ["0630", "06:30"], ["1300", "13:00"], ["1830", "18:30"]];
const WEATHERS = ["clear", "partly", "cloudy", "fog", "rain", "snow", "storm"];

const seasonFilter = args.season ? args.season.split(",").map((s) => s.trim()).filter(Boolean) : null;
const only = args.only || null;
fs.mkdirSync(OUT, { recursive: true });

const jobs = [];
for (const season of SEASONS) {
  if (seasonFilter && !seasonFilter.includes(season)) continue;
  for (const [tid, clock] of TIMES) {
    for (const w of WEATHERS) {
      const name = `${season}-${tid}-${w}.jpg`;
      if (only && !name.includes(only) && `${season}-${tid}-${w}` !== only) continue;
      jobs.push({ season, tid, clock, w, name, url: `${BASE}/index.html?season=${season}&t=${encodeURIComponent(clock)}&w=${w}` });
    }
  }
}
if (!jobs.length) { console.error("No frames matched the filters."); process.exit(1); }

const STORM_ARM = () => {
  // Runs before page scripts on storm frames. Wraps rAF so the scene loop stops on the frame where
  // the preview lightning bolt (~600 ms after boot) is at full opacity and the flash overlay is at
  // zero: the frame after the freeze check is queued but dropped, so no further paint happens.
  window.__capFrozen = false;
  window.__capBoltAtFreeze = null;
  const orig = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = function (cb) {
    if (window.__capFrozen) return 0;
    return orig(function (ts) {
      if (window.__capFrozen) return;
      cb(ts);
      const sc = window.FD && window.FD.scene && window.FD.scene.state ? window.FD.scene.state() : null;
      if (sc && sc.boltsFired >= 1 && sc.lastBoltAt > 0) {
        const t = performance.now() - sc.lastBoltAt;
        if (t >= 95 && t < 145) {
          window.__capFrozen = true;
          window.__capBoltAtFreeze = Math.round(t);
        }
      }
    });
  };
};

const pw = loadPlaywright();
const browser = await pw.chromium.launch({ headless: true });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
const page = await ctx.newPage();
const failures = [];
const results = [];
const t0 = Date.now();

async function grab(job) {
  const dest = path.join(OUT, job.name);
  const { season, w } = job;
  const expectedPlate = `${season}-`;
  const isStorm = w === "storm";
  const errors = [];
  const onErr = (e) => errors.push(e.message || String(e));
  const onConsole = (m) => { if (m.type() === "error") errors.push("console: " + m.text()); };
  const onBad = (r) => { if (r.status() >= 400) errors.push("http " + r.status() + " " + r.url()); };
  if (isStorm) await page.addInitScript(STORM_ARM);
  page.on("pageerror", onErr); page.on("console", onConsole); page.on("response", onBad);
  const tJob = Date.now();
  try {
    await page.goto(job.url, { waitUntil: "domcontentloaded", timeout: 30000 });
    // Wait for the fonts + the current season-slot plate to be shown & decoded.
    const readyStart = Date.now();
    let ready = false;
    while (Date.now() - readyStart < 8000) {
      const ok = await page.evaluate(([prefix]) => {
        if (!(window.FD && FD.scene && FD.app)) return false;
        const st = FD.scene.state();
        const on = document.querySelector("#plates .plate.on");
        return !!st.plateKey && st.plateKey.indexOf(prefix) === 0 && !!on && on.complete && on.naturalWidth > 0 &&
          document.documentElement.dataset.plate === st.plateKey && document.fonts.status === "loaded";
      }, [expectedPlate]).catch(() => false);
      if (ok) { ready = true; break; }
      await page.waitForTimeout(25);
    }
    if (!ready) throw new Error("plate/fonts not ready within 8 s");
    await page.evaluate(() => document.fonts.ready.then(() => true)).catch(() => {});

    let frozenAt = null;
    if (isStorm) {
      // wait for the in-page watcher to freeze on the bolt (~600 ms after boot)
      let frozen = false;
      const tFrozen = Date.now();
      while (Date.now() - tFrozen < 4000) {
        const st = await page.evaluate(() => ({ frozen: !!window.__capFrozen, at: window.__capBoltAtFreeze })).catch(() => ({}));
        if (st.frozen) { frozen = true; frozenAt = st.at; break; }
        await page.waitForTimeout(8);
      }
      if (!frozen) throw new Error("storm bolt freeze timed out");
      await page.waitForTimeout(140);
      const vis = await page.evaluate(() => ({ bolt: document.getElementById("bolt").style.opacity, flash: document.getElementById("flash").style.opacity, src: document.getElementById("bolt").getAttribute("src") }));
      if (vis.bolt !== "1" || parseFloat(vis.flash) > 0.01) throw new Error("bolt/flash wrong at freeze: " + JSON.stringify(vis));
    } else {
      // settle: fonts + plate decoded + 1.4 s (deterministic seeded particles mid-fall)
      await page.waitForTimeout(1400);
    }
    await page.screenshot({ path: dest, type: "jpeg", quality: QUALITY, fullPage: false });
    if (errors.length) failures.push(`${job.name}: ${errors.join(" | ").slice(0, 200)}`);
    return { name: job.name, bytes: fs.statSync(dest).size, ms: Date.now() - tJob, frozenAt };
  } finally {
    page.off("pageerror", onErr); page.off("console", onConsole); page.off("response", onBad);
  }
}

for (let i = 0; i < jobs.length; i++) {
  const job = jobs[i];
  let res = null, lastErr = null;
  const attempts = job.w === "storm" ? 2 : 1;
  for (let a = 0; a < attempts && !res; a++) {
    try { res = await grab(job); }
    catch (e) { lastErr = e; try { await page.goto("about:blank"); } catch (e2) {} }
  }
  if (res) {
    results.push(res);
    console.log(`[${String(i + 1).padStart(3)}/${jobs.length}] ${job.name} ${Math.round(res.bytes / 1024)} KB (${(res.ms / 1000).toFixed(1)} s)${res.frozenAt != null ? " ⚡+" + res.frozenAt + "ms" : ""}`);
  } else {
    failures.push(`${job.name}: ${lastErr && lastErr.message}`);
    console.log(`[${String(i + 1).padStart(3)}/${jobs.length}] FAIL ${job.name}: ${lastErr && lastErr.message}`);
  }
}

await browser.close();
const total = results.reduce((a, r) => a + r.bytes, 0);
const sizes = results.map((r) => r.bytes).sort((a, b) => a - b);
const summary = {
  frames: jobs.length, ok: results.length, failed: failures.length, failures,
  quality: QUALITY, totalMB: +(total / 1048576).toFixed(2),
  avgKB: results.length ? Math.round(total / results.length / 1024) : 0,
  minKB: sizes.length ? Math.round(sizes[0] / 1024) : 0,
  maxKB: sizes.length ? Math.round(sizes[sizes.length - 1] / 1024) : 0,
  elapsedS: Math.round((Date.now() - t0) / 1000),
  out: OUT
};
const summaryPath = OUT === path.join(ROOT, "gallery") ? path.join(ROOT, "_tools", ".gallery-capture.json") : path.join(OUT, "_capture-summary.json");
fs.writeFileSync(summaryPath, JSON.stringify({ summary, results }, null, 2));
console.log(`\n=== ${summary.ok}/${summary.frames} frames → ${OUT} · ${summary.totalMB} MB total · avg ${summary.avgKB} KB (${summary.minKB}–${summary.maxKB} KB) · ${summary.elapsedS} s`);
if (failures.length) { console.log("FAILURES:\n" + failures.join("\n")); process.exitCode = 1; }
