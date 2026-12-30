import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MU, R_E, DEG, solveKepler, meanMotion, orbitalPeriod, circularVelocity, visViva, makeElements, propagate,
  eciToEcef, ecefToEci, ecefToLatLon, latLonToEcef, subSatellitePoint, gmst, sunPosition, subSolarPoint,
  isSunlit, j2Rates, footprintAngle, visualRadius, regimeOf,
} from '../src/orbital.js';
import { buildCatalog, CATALOG_EPOCH } from '../src/satellites.js';

const close = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} expected ${b} ± ${tol}, got ${a}`);
const norm = (v) => Math.hypot(v[0], v[1], v[2]);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

test('constants match spec', () => {
  assert.equal(MU, 398600.4418);
  assert.equal(R_E, 6371);
});

test('Kepler solver satisfies M = E − e sin E across eccentricities', () => {
  for (const e of [0, 0.001, 0.1, 0.5, 0.9, 0.97]) {
    for (let M = -6; M <= 12; M += 0.37) {
      const E = solveKepler(M, e);
      const Mw = ((M % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
      close(E - e * Math.sin(E), Mw, 1e-10, `e=${e} M=${M}`);
    }
  }
});

test('ISS-class orbit: period ≈ 92.8 min, speed ≈ 7.66 km/s', () => {
  const a = R_E + 420;
  close(orbitalPeriod(a) / 60, 92.82, 0.1, 'period');
  close(circularVelocity(a), 7.66, 0.01, 'speed');
});

test('GEO: period equals one sidereal day and radius 42164 km', () => {
  close(orbitalPeriod(42164.17), 86164.09, 2, 'sidereal day');
  close(42164.17 - R_E, 35793, 10, 'altitude vs 35786 nominal (spherical R_E)');
});

test('GPS: half-sidereal-day period', () => {
  close(orbitalPeriod(26559.7) / 3600, 11.967, 0.01);
});

test('propagation conserves radius & speed on circular orbit and returns to start after one period', () => {
  const el = makeElements({ altKm: 420, e: 0, incDeg: 51.6, raanDeg: 40, argpDeg: 10, maDeg: 25, epoch: 0, j2: false });
  const T = orbitalPeriod(el.a) * 1000;
  const s0 = propagate(el, 0);
  for (let k = 0; k <= 16; k++) {
    const s = propagate(el, (T * k) / 16);
    close(norm(s.r), el.a, 1e-6, 'radius');
    close(norm(s.v), circularVelocity(el.a), 1e-9, 'speed');
    close(dot(s.r, s.v), 0, 1e-6, 'r ⟂ v');
  }
  const s1 = propagate(el, T);
  for (let i = 0; i < 3; i++) close(s1.r[i], s0.r[i], 1e-5, 'closure');
});

test('eccentric orbit obeys vis-viva and conserves angular momentum', () => {
  const el = makeElements({ a: 12000, e: 0.3, incDeg: 63.4, raanDeg: 100, argpDeg: 270, maDeg: 0, epoch: 0, j2: false });
  const h0 = Math.sqrt(MU * el.a * (1 - el.e ** 2));
  for (let t = 0; t < 14000e3; t += 997e3) {
    const s = propagate(el, t);
    const r = norm(s.r);
    close(norm(s.v), visViva(r, el.a), 1e-9, 'vis-viva');
    const h = [s.r[1] * s.v[2] - s.r[2] * s.v[1], s.r[2] * s.v[0] - s.r[0] * s.v[2], s.r[0] * s.v[1] - s.r[1] * s.v[0]];
    close(norm(h), h0, 1e-6, '|h|');
    close(Math.acos(h[2] / norm(h)) / DEG, 63.4, 1e-9, 'inclination from h');
  }
  close(norm(propagate(el, 0).r), el.a * (1 - el.e), 1e-6, 'perigee radius');
});

test('maximum latitude of ground track equals inclination', () => {
  const el = makeElements({ altKm: 420, e: 0, incDeg: 51.64, raanDeg: 0, maDeg: 0, epoch: 0, j2: false });
  let maxLat = 0;
  const T = orbitalPeriod(el.a) * 1000;
  for (let t = 0; t < T; t += T / 2000) maxLat = Math.max(maxLat, subSatellitePoint(propagate(el, t).r, t).lat);
  close(maxLat, 51.64, 0.01);
});

test('lat/lon ↔ ECEF ↔ ECI round-trips', () => {
  const t = Date.UTC(2026, 11, 24, 18, 30);
  for (const [la, lo] of [[0, 0], [51.5, -0.13], [-33.9, 151.2], [89, 45], [-60, -170]]) {
    const ecef = latLonToEcef(la, lo, R_E + 500);
    const back = ecefToLatLon(eciToEcef(ecefToEci(ecef, t), t));
    close(back.lat, la, 1e-9); close(back.lon, lo, 1e-9); close(back.alt, 500, 1e-7);
  }
});

test('GMST reference value (J2000 epoch = 280.46°) and sidereal rate', () => {
  close(gmst(Date.UTC(2000, 0, 1, 12)) / DEG, 280.46061837, 1e-6);
  const d = (gmst(Date.UTC(2026, 0, 1, 1)) - gmst(Date.UTC(2026, 0, 1, 0))) / DEG;
  close(d, 15.0411, 0.001, 'deg per solar hour');
});

test('Sun: solstice declination ≈ −23.44° and subsolar longitude near noon meridian', () => {
  const t = Date.UTC(2026, 11, 21, 12);
  const ss = subSolarPoint(t);
  close(ss.lat, -23.44, 0.05, 'declination');
  close(ss.lon, 0, 1.0, 'subsolar lon at 12:00 UTC (equation of time ≈ +1.7 min)');
  const eq = subSolarPoint(Date.UTC(2026, 2, 20, 12));
  close(eq.lat, 0, 0.5, 'equinox declination');
  close(norm(sunPosition(t).dir), 1, 1e-12);
});

test('sunlit / eclipse state uses cylindrical Earth shadow', () => {
  const s = [1, 0, 0];
  assert.equal(isSunlit([R_E + 400, 0, 0], s), true, 'sub-solar side');
  assert.equal(isSunlit([-(R_E + 400), 0, 0], s), false, 'anti-solar side in shadow');
  assert.equal(isSunlit([-(R_E + 400), R_E + 100, 0], s), true, 'behind Earth but outside shadow cylinder');
  assert.equal(isSunlit([0, R_E + 400, 0], s), true, 'terminator plane');
  assert.equal(isSunlit([-42164, 0, 0], s), false, 'GEO equinox eclipse');
});

test('ISS spends roughly 35–40% of an orbit in eclipse at low beta', () => {
  const el = makeElements({ altKm: 420, e: 0, incDeg: 0, epoch: 0, j2: false });
  const T = orbitalPeriod(el.a) * 1000;
  let dark = 0, N = 4000;
  for (let k = 0; k < N; k++) if (!isSunlit(propagate(el, (T * k) / N).r, [1, 0, 0])) dark++;
  close(dark / N, 0.389, 0.01);
});

test('J2: Sentinel-2A plane precesses ~0.9856°/day (sun-synchronous), ISS regresses ~5°/day', () => {
  const sso = j2Rates(R_E + 786, 0.0001, 98.57 * DEG);
  close((sso.raanDot * 86400) / DEG, 0.9856, 0.03, 'SSO');
  const iss = j2Rates(R_E + 420, 0, 51.64 * DEG);
  close((iss.raanDot * 86400) / DEG, -5.0, 0.2, 'ISS nodal regression');
});

test('footprint, visual scaling monotonic and regime classifier', () => {
  close(footprintAngle(420) / DEG, 20.3, 0.2, 'ISS horizon half-angle');
  close(footprintAngle(35786) / DEG, 81.3, 0.2, 'GEO horizon half-angle');
  assert.ok(visualRadius(420) < visualRadius(786) && visualRadius(786) < visualRadius(20200) && visualRadius(20200) < visualRadius(35786));
  assert.ok(visualRadius(420) > 1.05 && visualRadius(35786) < 2.6);
  assert.equal(regimeOf(420, 51.6), 'LEO');
  assert.equal(regimeOf(786, 98.6), 'SSO');
  assert.equal(regimeOf(20200, 55), 'MEO');
  assert.equal(regimeOf(35786, 0), 'GEO');
});

test('catalog: counts, altitudes and GEO sub-satellite longitudes', () => {
  const cat = buildCatalog();
  assert.equal(cat.filter((s) => s.group === 'gps').length, 12);
  assert.equal(cat.filter((s) => s.group === 'starlink').length, 48);
  assert.equal(cat.filter((s) => s.group === 'geo').length, 3);
  for (const id of ['iss', 'hst', 'css', 's2a', 'jwst']) assert.ok(cat.find((s) => s.id === id), id);
  const t = CATALOG_EPOCH + 5 * 3600e3;
  const alt = (id) => subSatellitePoint(propagate(cat.find((s) => s.id === id).el, t).r, t);
  close(alt('iss').alt, 420, 4); close(alt('hst').alt, 535, 3); close(alt('css').alt, 390, 4); close(alt('s2a').alt, 786, 2);
  close(Math.abs(alt('iss').lat), 0, 51.7);
  for (const [id, lon] of [['goes', -75.2], ['mtg', 0], ['hima', 140.7]]) {
    const p = alt(id);
    close(p.lon, lon, 0.05, `${id} longitude stays fixed`);
    close(p.lat, 0, 1e-9);
  }
});

test('?t= start time: malformed / missing values fall back instead of producing NaN sim time', async () => {
  // main.js seeds state.simTime from ?t=; a NaN there makes updateClock() throw
  // "Invalid time value" before the render loop starts (app stuck on boot screen).
  const { parseSimTime } = await import('../src/orbital.js');
  assert.equal(typeof parseSimTime, 'function', 'orbital.js must export parseSimTime');
  const now = Date.UTC(2026, 11, 28, 12);
  assert.equal(parseSimTime('2026-12-24T18:30:00Z', now), Date.UTC(2026, 11, 24, 18, 30));
  assert.equal(parseSimTime(CATALOG_EPOCH, now), CATALOG_EPOCH);
  for (const bad of [null, undefined, '', 'garbage', '2026-13-40', '1766600000000', NaN, Infinity, 9e15]) {
    const t = parseSimTime(bad, now);
    assert.equal(t, now, `fallback for ${String(bad)}`);
    assert.doesNotThrow(() => new Date(t).toISOString());
    assert.ok(Number.isFinite(gmst(t)) && Number.isFinite(subSolarPoint(t).lon));
  }
});
