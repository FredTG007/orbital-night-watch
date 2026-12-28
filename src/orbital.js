// Orbital mechanics core — pure math, no rendering deps (unit-tested under node --test).
// Frames: ECI (J2000-ish, equatorial, x → vernal equinox, z → north pole), ECEF (Earth-fixed).

export const MU = 398600.4418;        // km^3 / s^2
export const R_E = 6371;              // km (mean radius, spherical Earth model)
export const R_EQ = 6378.137;         // km (equatorial radius, used for J2 secular rates)
export const J2 = 1.08262668e-3;
export const OMEGA_E = 7.2921150e-5;  // rad/s, Earth sidereal rotation rate
export const AU = 149597870.7;        // km
export const DEG = Math.PI / 180;
export const TWO_PI = Math.PI * 2;

const wrap2pi = (x) => ((x % TWO_PI) + TWO_PI) % TWO_PI;

/**
 * Resolve a user-supplied simulation time (URL `?t=` / debug hook) to epoch ms.
 * Accepts a finite number or a Date.parse-able string; anything else (missing,
 * malformed, out of range) falls back, so the sim never runs on NaN time.
 */
export function parseSimTime(value, fallback) {
  const ms = typeof value === 'number' ? value : value ? Date.parse(value) : NaN;
  return Number.isFinite(ms) && Math.abs(ms) <= 8.64e15 ? ms : fallback;
}

export function julianDate(ms) {
  return ms / 86400000 + 2440587.5;
}

/** Greenwich Mean Sidereal Time (rad) — IAU 1982 expression. */
export function gmst(ms) {
  const jd = julianDate(ms);
  const d = jd - 2451545.0;
  const T = d / 36525;
  const g = 280.46061837 + 360.98564736629 * d + 0.000387933 * T * T - (T * T * T) / 38710000;
  return wrap2pi(g * DEG);
}

/** Mean motion (rad/s) for semi-major axis a (km). */
export function meanMotion(a) {
  return Math.sqrt(MU / (a * a * a));
}

/** Orbital period (s). */
export function orbitalPeriod(a) {
  return TWO_PI / meanMotion(a);
}

/** Circular-orbit speed (km/s) at radius r. */
export function circularVelocity(r) {
  return Math.sqrt(MU / r);
}

/** Vis-viva speed (km/s). */
export function visViva(r, a) {
  return Math.sqrt(MU * (2 / r - 1 / a));
}

/** Solve Kepler's equation M = E − e sin E for eccentric anomaly E (Newton–Raphson). */
export function solveKepler(M, e) {
  M = wrap2pi(M);
  let E = e < 0.8 ? M : Math.PI;
  for (let k = 0; k < 50; k++) {
    const f = E - e * Math.sin(E) - M;
    const dE = f / (1 - e * Math.cos(E));
    E -= dE;
    if (Math.abs(dE) < 1e-13) break;
  }
  return E;
}

export function trueAnomalyFromE(E, e) {
  return 2 * Math.atan2(Math.sqrt(1 + e) * Math.sin(E / 2), Math.sqrt(1 - e) * Math.cos(E / 2));
}

/** Secular J2 rates (rad/s) for RAAN, argument of perigee and mean anomaly. */
export function j2Rates(a, e, i) {
  const n = meanMotion(a);
  const p = a * (1 - e * e);
  const k = 1.5 * n * J2 * (R_EQ / p) ** 2;
  const c = Math.cos(i);
  return {
    raanDot: -k * c,
    argpDot: 0.5 * k * (5 * c * c - 1),
    mDot: 0.5 * k * Math.sqrt(1 - e * e) * (3 * c * c - 1),
  };
}

/**
 * Build classical elements. Angles in degrees for ergonomics; stored in radians.
 * { altKm | a, e, incDeg, raanDeg, argpDeg, maDeg, epoch(ms), j2(bool) }
 */
export function makeElements({ a, altKm, e = 0, incDeg = 0, raanDeg = 0, argpDeg = 0, maDeg = 0, epoch = 0, j2 = true }) {
  const sma = a ?? R_E + altKm;
  return { a: sma, e, i: incDeg * DEG, raan: raanDeg * DEG, argp: argpDeg * DEG, M0: maDeg * DEG, epoch, j2 };
}

/** Propagate elements to time ms. Returns ECI position (km) and velocity (km/s) plus anomalies. */
export function propagate(el, ms) {
  const dt = (ms - el.epoch) / 1000;
  const n = meanMotion(el.a);
  let raan = el.raan, argp = el.argp, mdot = n;
  if (el.j2) {
    const r = j2Rates(el.a, el.e, el.i);
    raan += r.raanDot * dt;
    argp += r.argpDot * dt;
    mdot += r.mDot;
  }
  const M = wrap2pi(el.M0 + mdot * dt);
  const e = el.e;
  const E = solveKepler(M, e);
  const nu = trueAnomalyFromE(E, e);
  const rmag = el.a * (1 - e * Math.cos(E));
  const p = el.a * (1 - e * e);
  // Perifocal position/velocity
  const cnu = Math.cos(nu), snu = Math.sin(nu);
  const xp = rmag * cnu, yp = rmag * snu;
  const h = Math.sqrt(MU / p);
  const vxp = -h * snu, vyp = h * (e + cnu);
  // Rotation perifocal → ECI: Rz(raan) Rx(i) Rz(argp)
  const cO = Math.cos(raan), sO = Math.sin(raan);
  const ci = Math.cos(el.i), si = Math.sin(el.i);
  const cw = Math.cos(argp), sw = Math.sin(argp);
  const r11 = cO * cw - sO * sw * ci, r12 = -cO * sw - sO * cw * ci;
  const r21 = sO * cw + cO * sw * ci, r22 = -sO * sw + cO * cw * ci;
  const r31 = sw * si, r32 = cw * si;
  return {
    r: [r11 * xp + r12 * yp, r21 * xp + r22 * yp, r31 * xp + r32 * yp],
    v: [r11 * vxp + r12 * vyp, r21 * vxp + r22 * vyp, r31 * vxp + r32 * vyp],
    M, E, nu, raan, argp,
  };
}

/** Rotate an ECI vector into ECEF at time ms. */
export function eciToEcef(r, ms) {
  const g = gmst(ms);
  const c = Math.cos(g), s = Math.sin(g);
  return [c * r[0] + s * r[1], -s * r[0] + c * r[1], r[2]];
}

export function ecefToEci(r, ms) {
  const g = gmst(ms);
  const c = Math.cos(g), s = Math.sin(g);
  return [c * r[0] - s * r[1], s * r[0] + c * r[1], r[2]];
}

/** Geocentric (spherical Earth) lat/lon in degrees + altitude km from an ECEF vector. */
export function ecefToLatLon(r) {
  const rm = Math.hypot(r[0], r[1], r[2]);
  return {
    lat: Math.asin(r[2] / rm) / DEG,
    lon: Math.atan2(r[1], r[0]) / DEG,
    alt: rm - R_E,
  };
}

export function latLonToEcef(latDeg, lonDeg, radius = R_E) {
  const la = latDeg * DEG, lo = lonDeg * DEG;
  return [radius * Math.cos(la) * Math.cos(lo), radius * Math.cos(la) * Math.sin(lo), radius * Math.sin(la)];
}

export function subSatellitePoint(rEci, ms) {
  return ecefToLatLon(eciToEcef(rEci, ms));
}

/** Low-precision solar ephemeris (Astronomical Almanac). Returns ECI unit vector & distance (km). */
export function sunPosition(ms) {
  const n = julianDate(ms) - 2451545.0;
  const L = (280.460 + 0.9856474 * n) * DEG;
  const g = (357.528 + 0.9856003 * n) * DEG;
  const lambda = L + (1.915 * Math.sin(g) + 0.020 * Math.sin(2 * g)) * DEG;
  const eps = (23.439 - 0.0000004 * n) * DEG;
  const dist = (1.00014 - 0.01671 * Math.cos(g) - 0.00014 * Math.cos(2 * g)) * AU;
  const dir = [Math.cos(lambda), Math.cos(eps) * Math.sin(lambda), Math.sin(eps) * Math.sin(lambda)];
  return { dir, dist };
}

export function subSolarPoint(ms) {
  return ecefToLatLon(eciToEcef(sunPosition(ms).dir.map((x) => x * R_E), ms));
}

/** Cylindrical Earth-shadow test. true → sunlit. */
export function isSunlit(rEci, sunDir) {
  const d = rEci[0] * sunDir[0] + rEci[1] * sunDir[1] + rEci[2] * sunDir[2];
  if (d >= 0) return true;
  const px = rEci[0] - d * sunDir[0], py = rEci[1] - d * sunDir[1], pz = rEci[2] - d * sunDir[2];
  return Math.hypot(px, py, pz) > R_E;
}

/** Ground footprint half-angle (rad, Earth-central) for a satellite at altitude h visible above minimum elevation. */
export function footprintAngle(altKm, minElevDeg = 0) {
  const eps = minElevDeg * DEG;
  const rho = Math.asin((R_E / (R_E + altKm)) * Math.cos(eps));
  return Math.PI / 2 - eps - rho;
}

/** Compressed visual altitude: Earth radius = 1 scene unit; log scaling keeps LEO/MEO/GEO legible. */
export const VIS = { k: 0.45, a0: 1500 };
export function visualRadius(altKm) {
  return 1 + VIS.k * Math.log(1 + Math.max(altKm, 0) / VIS.a0);
}

/** Regime classification from altitude. */
export function regimeOf(altKm, incDeg) {
  if (altKm > 1e5) return 'L2';
  if (altKm > 34000) return 'GEO';
  if (altKm > 2000) return 'MEO';
  if (incDeg > 95 && incDeg < 105) return 'SSO';
  return 'LEO';
}
