// End-to-end verification of the standalone production bundle (dist/index.html) in headless Chromium
// with SwiftShader WebGL2. Drives the real UI (clicks/keys), asserts behaviour, captures proof shots.
import { chromium } from 'playwright-core';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as O from '../src/orbital.js';
import { buildCatalog } from '../src/satellites.js';
import { pointInLand } from '../src/earthmap.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const PROOF = path.join(ROOT, 'proof');
const SIM_T = '2026-12-24T18:30:00Z';
const SYSTEM_BROWSERS = [
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
];

function resolveChromiumPath() {
  if (process.env.CHROME_PATH) {
    if (fs.existsSync(process.env.CHROME_PATH)) return process.env.CHROME_PATH;
    console.warn(`Warning: CHROME_PATH not found: ${process.env.CHROME_PATH}`);
  }
  const sys = SYSTEM_BROWSERS.find((p) => fs.existsSync(p));
  if (sys) return sys;
  try {
    const pw = chromium.executablePath();
    if (pw && fs.existsSync(pw)) return pw;
  } catch {
    // ignore and let launch report missing browser
  }
  return null;
}

const results = [];
let failures = 0;
function check(name, ok, detail = '') {
  results.push({ name, ok: !!ok, detail });
  if (!ok) failures++;
  console.log(`${ok ? '  ✔' : '  ✘'} ${name}${detail ? `  — ${detail}` : ''}`);
}

// ---------- static server for dist/ ----------
if (!fs.existsSync(path.join(DIST, 'index.html'))) {
  console.error('dist/index.html missing — run `npm run build` first');
  process.exit(1);
}
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml' };
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  let file = path.join(DIST, decodeURIComponent(url.pathname));
  if (!file.startsWith(DIST)) { res.writeHead(403); res.end(); return; }
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
  if (!fs.existsSync(file)) { res.writeHead(404); res.end('not found'); return; }
  res.writeHead(200, { 'content-type': MIME[path.extname(file)] ?? 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const PORT = server.address().port;
const ORIGIN = `http://127.0.0.1:${PORT}`;

const executablePath = resolveChromiumPath();
if (!executablePath) {
  console.error('No Chromium browser found. Set CHROME_PATH or install Chrome/Chromium.');
  process.exit(1);
}
console.log(`Chromium: ${executablePath}\nServing:  ${ORIGIN}/  (dist)\n`);

const browser = await chromium.launch({
  executablePath,
  headless: true,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });

const consoleErrors = [], pageErrors = [], externalRequests = [], webglWarnings = [];
page.on('console', (m) => {
  const txt = m.text();
  if (m.type() === 'error') consoleErrors.push(txt);
  if (/webgl|GL_|shader/i.test(txt) && (m.type() === 'warning' || m.type() === 'error')) webglWarnings.push(txt);
});
page.on('pageerror', (e) => pageErrors.push(e.message));
page.on('request', (r) => {
  const u = r.url();
  if (!u.startsWith(ORIGIN) && !u.startsWith('data:') && !u.startsWith('blob:')) externalRequests.push(u);
});

const D = (fn, arg) => page.evaluate(fn, arg);
const st = () => D(() => window.__ORBITAL_DEBUG__.state());
const sleep = (ms) => page.waitForTimeout(ms);
async function settle(extra = 1200) {
  await page.waitForFunction(() => window.__ORBITAL_DEBUG__.isSettled(), null, { timeout: 120000 });
  await sleep(extra);
  // make sure a couple of fresh frames (and CSS transitions) have been presented
  await D(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
}
async function telemetry() {
  return D(() => {
    const c = document.getElementById('telemetry');
    return {
      visible: !c.classList.contains('empty'), name: document.getElementById('tmName').textContent,
      alt: Number(c.dataset.alt), lat: Number(c.dataset.lat), lon: Number(c.dataset.lon),
      velText: document.getElementById('tmVel').textContent, sunText: document.getElementById('tmSunTxt').textContent,
    };
  });
}
function findIssShowcasePass(from) {
  const iss = buildCatalog().find((s) => s.id === 'iss');
  let best = null;
  for (let t = from + 120e3; t < from + 24 * 3600e3; t += 20e3) {
    const r = O.propagate(iss.el, t).r, r2 = O.propagate(iss.el, t + 60e3).r;
    const s = O.sunPosition(t).dir;
    const rm = Math.hypot(...r), elev = (r[0] * s[0] + r[1] * s[1] + r[2] * s[2]) / rm;
    const elev2 = (r2[0] * s[0] + r2[1] * s[1] + r2[2] * s[2]) / Math.hypot(...r2);
    const ll = O.subSatellitePoint(r, t);
    if (elev > 0.15 && elev < 0.6 && ll.lat > 8 && ll.lat < 50) {
      let land = 0;
      for (const ahead of [0, 90e3, 180e3, 300e3, 420e3]) {
        const q = O.subSatellitePoint(O.propagate(iss.el, t + ahead).r, t + ahead);
        if (pointInLand(q.lon, q.lat)) land++;
      }
      const score = land * 0.2 - Math.abs(elev - 0.38) - Math.abs(ll.lat - 32) / 150 + (elev2 < elev ? 0.05 : 0);
      if (!best || score > best.score) best = { t, score };
      if (best && t - best.t > 8 * 3600e3) break;
    }
  }
  return best ? best.t : from;
}
const clockText = () => D(() => document.getElementById('clockDate').textContent + ' ' + document.getElementById('clockTime').textContent);

try {
  // ---------------- boot ----------------
  console.log('Boot');
  await page.goto(`${ORIGIN}/?t=${SIM_T}`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__ORBITAL_DEBUG__ && window.__ORBITAL_DEBUG__.state().frame > 5, null, { timeout: 120000 });
  const gl2 = await D(() => {
    const c = document.querySelector('#scene');
    const gl = c && c.getContext('webgl2');
    return { isGL2: !!gl && gl instanceof WebGL2RenderingContext, renderer: gl ? gl.getParameter(gl.RENDERER) : null, w: c.width, h: c.height };
  });
  check('WebGL2 context active on #scene canvas', gl2.isGL2, `${gl2.renderer} · ${gl2.w}×${gl2.h}`);
  check('Boot overlay dismissed', await D(() => document.getElementById('boot').classList.contains('done')));
  const s0 = await st();
  check('Simulation clock seeded from ?t=', Math.abs(s0.simTime - Date.parse(SIM_T)) < 3600e3, s0.iso);
  check('Catalog loaded (68 objects incl. 12 GPS, 48 Starlink-like, 3 GEO)', await D(() => {
    const ids = window.__ORBITAL_DEBUG__.satIds();
    return ids.length === 68 && ids.filter((i) => i.startsWith('gps-')).length === 12 && ids.filter((i) => i.startsWith('sl-')).length === 48;
  }));

  const px = await D(() => window.__ORBITAL_DEBUG__.pixelStats());
  check('Canvas has rich, non-blank rendered pixels', px.litFraction > 0.08 && px.uniqueColors > 250 && px.std > 12,
    `lit=${(px.litFraction * 100).toFixed(1)}% unique=${px.uniqueColors} σ=${px.std.toFixed(1)} mean=${px.mean.toFixed(1)}`);
  check('No WebGL errors after first frames', (await D(() => window.__ORBITAL_DEBUG__.glErrors())).length === 0);

  // ---------------- selection via HUD roster ----------------
  console.log('\nSatellite selection & live telemetry');
  await page.click('#speeds .speed[data-speed="10"]');
  await page.click('#sat-iss');
  await sleep(400);
  let t1 = await telemetry();
  check('Roster click selects ISS', (await st()).selected === 'iss' && t1.visible && t1.name === 'ISS (Zarya)', t1.name);
  check('ISS altitude within 400–440 km', t1.alt > 400 && t1.alt < 440, `${t1.alt.toFixed(1)} km`);
  check('ISS velocity ≈ 7.66 km/s', /^7\.6\d/.test(t1.velText), t1.velText);
  check('ISS |lat| ≤ inclination 51.64°', Math.abs(t1.lat) <= 51.7, `${t1.lat.toFixed(3)}°`);
  let t2 = t1;
  for (let i = 0; i < 40 && t2.lat === t1.lat && t2.lon === t1.lon; i++) { await sleep(500); t2 = await telemetry(); }
  check('Telemetry updates live (sub-satellite point moves)', t2.lat !== t1.lat || t2.lon !== t1.lon, `${t1.lat.toFixed(4)},${t1.lon.toFixed(4)} → ${t2.lat.toFixed(4)},${t2.lon.toFixed(4)}`);
  check('Sunlit/eclipse indicator populated', /Sunlit|Eclipse/.test(t2.sunText), t2.sunText);

  // ---------------- canvas picking (real mouse click on a projected marker) ----------------
  await page.keyboard.press('Escape');
  await sleep(300);
  check('Esc deselects', (await st()).selected === null && !(await telemetry()).visible);
  const target = await D(() => {
    const D = window.__ORBITAL_DEBUG__;
    const prefer = ['hst', 'css', 's2a', 'iss', 'goes', 'mtg', 'hima', 'jwst', ...D.satIds()];
    for (const id of prefer) {
      const p = D.projectSat(id);
      if (p && p.vis && p.x > 300 && p.x < 980 && p.y > 90 && p.y < 620) return { id, ...p };
    }
    return null;
  });
  if (target) {
    await page.mouse.click(target.x, target.y);
    await sleep(500);
    const sel = (await st()).selected;
    check('Canvas click on marker picks satellite (screen-space raycast)', sel === target.id, `clicked ${target.id} @ ${target.x.toFixed(0)},${target.y.toFixed(0)} → ${sel}`);
  } else check('Canvas click on marker picks satellite (screen-space raycast)', false, 'no visible marker found');

  // ---------------- time warp ----------------
  console.log('\nTime warp');
  await page.click('#sat-iss');
  await page.click('#speeds .speed[data-speed="1"]');
  let a = await st();
  check('1x preset sets warp = 1', a.warp === 1 && a.playing);
  const c1 = await clockText();
  const tA = await telemetry();
  await page.click('#speeds .speed[data-speed="1000"]');
  check('1000x preset sets warp = 1000', (await st()).warp === 1000);
  await sleep(3000);
  const b = await st();
  const tB = await telemetry();
  const c2 = await clockText();
  check('Sim clock advances fast at 1000x', b.simTime - a.simTime > 200e3, `+${((b.simTime - a.simTime) / 1000).toFixed(0)} s sim`);
  check('UTC clock display changes', c1 !== c2, `${c1} → ${c2}`);
  check('ISS position moves under warp', Math.hypot(tB.lat - tA.lat, tB.lon - tA.lon) > 1, `Δ=${Math.hypot(tB.lat - tA.lat, tB.lon - tA.lon).toFixed(2)}°`);
  await page.click('#playBtn');
  const p1 = await st();
  await sleep(1500);
  const p2 = await st();
  check('Pause freezes the simulation clock', !p1.playing && p1.simTime === p2.simTime);
  check('Play button reflects paused state', await D(() => document.getElementById('playBtn').classList.contains('paused')));
  await page.click('#playBtn');
  check('Resume playing', (await st()).playing);
  await page.$eval('#warpSlider', (el) => { el.value = '500'; el.dispatchEvent(new Event('input', { bubbles: true })); });
  const sw = (await st()).warp;
  check('Continuous slider sets log-scaled warp', Math.abs(sw - Math.pow(10, 1.5)) < 0.5, `×${sw.toFixed(2)}`);
  await page.click('#speeds .speed[data-speed="1"]');

  // ---------------- layers ----------------
  console.log('\nLayer toggles');
  for (const [layer, flag] of [['orbits', 'orbitsVisible'], ['clouds', 'cloudsVisible'], ['terminator', 'terminatorVisible'], ['cities', null], ['cones', null]]) {
    const before = (await st()).layers[layer];
    await page.click(`#layer-${layer}`);
    await sleep(250);
    const mid = await st();
    const flagOk = flag ? mid[flag] === !before : true;
    const btnOn = await D((l) => document.getElementById(`layer-${l}`).classList.contains('on'), layer);
    await page.click(`#layer-${layer}`);
    await sleep(150);
    const after = await st();
    check(`Layer "${layer}" toggles off/on`, mid.layers[layer] === !before && btnOn === !before && flagOk && after.layers[layer] === before);
  }
  // showcase the terminator line in the proof shots
  await page.click('#layer-terminator');

  // ---------------- HUD collapse / panels / audio ----------------
  console.log('\nHUD');
  await page.keyboard.press('h');
  await sleep(300);
  check('H key hides HUD', (await st()).hud === false && await D(() => document.getElementById('hud').classList.contains('hidden')));
  await page.click('#hudShow');
  await sleep(300);
  check('Restore button shows HUD', (await st()).hud === true);
  await page.click('#hudBtn');
  await sleep(200);
  const hidBtn = (await st()).hud === false;
  await page.keyboard.press('H');
  await sleep(200);
  check('HUD toggle button + H expand round-trip', hidBtn && (await st()).hud === true);
  await page.click('#rosterHead');
  const collapsed = await D(() => document.getElementById('roster').classList.contains('collapsed'));
  await page.click('#rosterHead');
  check('Roster panel collapses & expands', collapsed && !(await D(() => document.getElementById('roster').classList.contains('collapsed'))));
  await page.click('#audioBtn');
  await sleep(400);
  const audioOn = await D(() => document.getElementById('audioBtn').classList.contains('on'));
  await page.click('#audioBtn');
  await sleep(300);
  check('WebAudio drone toggles on then muted', audioOn && !(await D(() => document.getElementById('audioBtn').classList.contains('on'))));

  // ---------------- camera presets + proof screenshots ----------------
  console.log('\nCamera presets & proof screenshots');
  fs.mkdirSync(PROOF, { recursive: true });
  const shots = [];
  async function shoot(file) {
    const stats = await D(() => window.__ORBITAL_DEBUG__.pixelStats());
    await page.screenshot({ path: path.join(PROOF, file) });
    shots.push({ file, ...stats });
    check(`Screenshot ${file} rich & non-blank`, stats.litFraction > 0.05 && stats.uniqueColors > 200, `lit=${(stats.litFraction * 100).toFixed(1)}% unique=${stats.uniqueColors} mean=${stats.mean.toFixed(1)}`);
  }

  // 1 — Global Twilight
  await page.keyboard.press('Escape');
  await page.click('#preset-twilight');
  await settle(1800);
  let s = await st();
  check('Preset "Global Twilight" flies to hero terminator view', s.preset === 'twilight' && s.camRadius > 3.5 && s.camRadius < 4.5, `r=${s.camRadius.toFixed(2)}`);
  await shoot('01_twilight_globe.png');

  // 2 — ISS Chase Cam (with telemetry card). Wait for a showcase pass: ISS sunlit over populated
  // northern latitudes, heading into dusk so the terminator + city lights lie ahead of the chase camera.
  const passT = findIssShowcasePass((await st()).simTime);
  await D((t) => window.__ORBITAL_DEBUG__.setTime(t), passT);
  console.log(`    (ISS showcase pass @ ${new Date(passT).toISOString()})`);
  await page.click('#preset-iss');
  await settle(2200);
  s = await st();
  const iss = await D(() => window.__ORBITAL_DEBUG__.sat('iss'));
  const tel = await telemetry();
  check('Preset "ISS Chase Cam" selects + follows ISS', s.preset === 'iss' && s.selected === 'iss' && s.following === 'iss' && tel.visible);
  check('Chase camera rides just above ISS altitude', s.camRadius > 1.08 && s.camRadius < 1.25, `r=${s.camRadius.toFixed(3)} · ISS alt ${iss.alt.toFixed(1)} km`);
  await shoot('02_iss_telemetry.png');

  // 3 — Polar Constellation
  await page.keyboard.press('Escape');
  await page.click('#preset-polar');
  await settle(1800);
  s = await st();
  check('Preset "Polar Constellation" frames LEO/MEO/GEO shells from high latitude', s.preset === 'polar' && s.camRadius > 7 && s.camera[1] > 5, `r=${s.camRadius.toFixed(2)} y=${s.camera[1].toFixed(2)}`);
  await shoot('03_polar_constellations.png');

  // 4 — Dawn Horizon (terminator overlay off so the limb stays pristine). Scrub the clock to
  // Christmas-morning dawn over East Asia so the sunrise terminator crosses dense city lights.
  await page.click('#layer-terminator');
  await D((t) => window.__ORBITAL_DEBUG__.setTime(t), Date.parse('2026-12-24T22:20:00Z'));
  console.log('    (dawn scrubbed to 2026-12-24T22:20:00Z)');
  await page.click('#preset-dawn');
  await settle(2200);
  s = await st();
  check('Preset "Dawn Horizon" grazing close-up over night side', s.preset === 'dawn' && s.camRadius > 1.05 && s.camRadius < 1.2, `r=${s.camRadius.toFixed(3)}`);
  await shoot('04_night_cities_closeup.png');

  // keyboard preset shortcut sanity
  await page.keyboard.press('1');
  await sleep(300);
  check('Keyboard shortcut 1 triggers Global Twilight', (await st()).preset === 'twilight');
  await settle(300);

  // ---------------- final health ----------------
  console.log('\nHealth');
  const glErr = await D(() => window.__ORBITAL_DEBUG__.glErrors());
  check('0 WebGL errors (gl.getError)', glErr.length === 0, glErr.join(','));
  check('0 WebGL/shader console warnings', webglWarnings.length === 0, webglWarnings.slice(0, 2).join(' | '));
  check('0 console errors', consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' | '));
  check('0 page errors', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '));
  check('0 external network requests (fully offline)', externalRequests.length === 0, externalRequests.slice(0, 3).join(' | '));
  const html = fs.readFileSync(path.join(DIST, 'index.html'), 'utf8');
  check('Bundle is a single self-contained file (no external src/href)', !/(src|href)=["']https?:\/\//i.test(html) && !/<script[^>]+src=/.test(html) && !/<link[^>]+stylesheet/.test(html));

  fs.writeFileSync(path.join(PROOF, 'verify-results.json'), JSON.stringify({ when: new Date().toISOString(), simTime: SIM_T, chromium: executablePath, renderer: gl2.renderer, results, shots, failures }, null, 2));
} catch (e) {
  check('verification script completed', false, e.stack || String(e));
} finally {
  await browser.close();
  server.close();
}

const passed = results.filter((r) => r.ok).length;
console.log(`\n${failures === 0 ? 'PASS' : 'FAIL'} — ${passed}/${results.length} checks passed`);
process.exit(failures === 0 ? 0 : 1);
