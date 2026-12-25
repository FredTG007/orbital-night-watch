// Curated satellite catalog — Keplerian elements at a fixed catalog epoch.
import { makeElements, gmst, R_E, DEG } from './orbital.js';

export const CATALOG_EPOCH = Date.UTC(2026, 11, 24, 0, 0, 0);

export const REGIME_COLORS = {
  ISS: '#ffc65c',
  LEO: '#5fd4ff',
  SSO: '#6dffc1',
  MEO: '#b48cff',
  GEO: '#ff9a57',
  L2: '#ff6fb5',
  STARLINK: '#8fb8ff',
};

export const REGIME_LABEL = {
  ISS: 'Crewed LEO',
  CSS: 'Crewed LEO',
  LEO: 'LEO',
  SSO: 'Sun-Sync Polar',
  MEO: 'MEO · GNSS',
  GEO: 'Geostationary',
  L2: 'Sun–Earth L2',
  STARLINK: 'LEO Shell',
};

function geoElements(lonDeg) {
  // Place a geostationary satellite over lonDeg at catalog epoch (M0 = GMST + λ for e=0,i=0).
  const ma = gmst(CATALOG_EPOCH) / DEG + lonDeg;
  return makeElements({ a: 42164.17, e: 0, incDeg: 0, raanDeg: 0, argpDeg: 0, maDeg: ma, epoch: CATALOG_EPOCH, j2: false });
}

export function buildCatalog() {
  const E = CATALOG_EPOCH;
  const sats = [];
  const add = (s) => { sats.push({ drawOrbit: true, hero: false, ...s }); };

  add({
    id: 'iss', name: 'ISS (Zarya)', short: 'ISS', norad: '25544', cospar: '1998-067A', group: 'flagship',
    regime: 'ISS', color: REGIME_COLORS.ISS, hero: true,
    el: makeElements({ altKm: 420, e: 0.0004, incDeg: 51.64, raanDeg: 118.4, argpDeg: 62.0, maDeg: 300.0, epoch: E }),
    note: 'Continuously crewed since Nov 2000 · ~15.5 orbits per day.',
  });
  add({
    id: 'hst', name: 'Hubble Space Telescope', short: 'HST', norad: '20580', cospar: '1990-037B', group: 'flagship',
    regime: 'LEO', color: REGIME_COLORS.LEO, hero: true,
    el: makeElements({ altKm: 535, e: 0.0002, incDeg: 28.47, raanDeg: 210.0, argpDeg: 90.0, maDeg: 40.0, epoch: E }),
    note: '2.4 m Ritchey–Chrétien optical/UV observatory.',
  });
  add({
    id: 'css', name: 'Tiangong (CSS)', short: 'CSS', norad: '48274', cospar: '2021-035A', group: 'flagship',
    regime: 'LEO', badge: 'CSS', color: '#ff7d7d', hero: true,
    el: makeElements({ altKm: 390, e: 0.0005, incDeg: 41.47, raanDeg: 330.0, argpDeg: 20.0, maDeg: 150.0, epoch: E }),
    note: 'China Space Station — Tianhe core module with Wentian & Mengtian.',
  });
  add({
    id: 's2a', name: 'Sentinel-2A', short: 'S2A', norad: '40697', cospar: '2015-028A', group: 'flagship',
    regime: 'SSO', color: REGIME_COLORS.SSO, hero: true,
    el: makeElements({ altKm: 786, e: 0.0001, incDeg: 98.57, raanDeg: 0, argpDeg: 90.0, maDeg: 200.0, epoch: E }),
    note: 'Sun-synchronous: J2 precesses its plane ~0.986°/day, locking 10:30 local descending node.',
  });
  // Sentinel's RAAN set relative to the Sun for a 10:30 LTDN-ish plane.
  {
    const s = sats[sats.length - 1];
    // RAAN ≈ sun right ascension − 22.5° (10:30 local time descending ≈ 22:30 ascending)
    const n = (E / 86400000 + 2440587.5) - 2451545.0;
    const L = 280.46 + 0.9856474 * n;
    s.el.raan = ((L + 180 - 22.5) % 360) * DEG;
  }
  add({
    id: 'jwst', name: 'JWST (L2 Beacon)', short: 'JWST', norad: '50463', cospar: '2021-130A', group: 'flagship',
    regime: 'L2', color: REGIME_COLORS.L2, hero: true, special: 'L2', drawOrbit: false,
    el: null,
    note: 'Halo orbit around Sun–Earth L2, ~1.5 million km anti-sunward. Rendered as a compressed directional beacon.',
  });

  // GEO weather ring
  const geo = [
    ['goes', 'GOES-East (GOES-19)', 'GOES-E', '60133', '2024-119A', -75.2],
    ['mtg', 'Meteosat-12 (MTG-I1)', 'MSG-12', '54743', '2022-170C', 0.0],
    ['hima', 'Himawari-9', 'HIMA-9', '41836', '2016-064A', 140.7],
  ];
  for (const [id, name, short, norad, cospar, lon] of geo) {
    add({ id, name, short, norad, cospar, group: 'geo', regime: 'GEO', color: REGIME_COLORS.GEO, hero: true, el: geoElements(lon), drawOrbit: id === 'goes',
      note: `Station-kept over ${Math.abs(lon).toFixed(1)}°${lon < 0 ? 'W' : 'E'} · full-disk imagery every 10 min.` });
  }

  // GPS MEO — 6 planes (A–F) × 2 active slots shown, 55°, 20 200 km
  const planes = 'ABCDEF';
  let prn = 1;
  for (let p = 0; p < 6; p++) {
    for (let k = 0; k < 2; k++) {
      const slot = k + 1;
      add({
        id: `gps-${planes[p]}${slot}`, name: `GPS ${planes[p]}${slot} (PRN ${String(prn).padStart(2, '0')})`, short: `G${String(prn).padStart(2, '0')}`,
        norad: `GPS-${planes[p]}${slot}`, cospar: `PRN ${String(prn).padStart(2, '0')}`, group: 'gps', regime: 'MEO', color: REGIME_COLORS.MEO,
        el: makeElements({ a: 26559.7, e: 0.006, incDeg: 55, raanDeg: p * 60 + 12, argpDeg: 30 * p, maDeg: k * 180 + p * 40, epoch: E }),
        drawOrbit: k === 0,
        note: 'Navstar GPS · 11 h 58 m period (half a sidereal day) · ground track repeats daily.',
      });
      prn++;
    }
  }

  // Starlink-like Walker-delta shell: 6 planes × 6 @ 53°, 550 km + 2 polar planes × 6 @ 97.6°, 560 km
  let sn = 0;
  const walker = (planesN, perPlane, inc, alt, raanOff, f, tag) => {
    for (let p = 0; p < planesN; p++) {
      for (let k = 0; k < perPlane; k++) {
        sn++;
        const raan = raanOff + (360 / planesN) * p * (inc > 90 ? 0.5 : 1);
        const ma = (360 / perPlane) * k + (360 * f * p) / (planesN * perPlane);
        add({
          id: `sl-${sn}`, name: `STARLINK-${4100 + sn * 7}`, short: `SL-${sn}`, norad: `SIM-${56000 + sn}`, cospar: `Shell ${tag} · P${p + 1}`,
          group: 'starlink', regime: 'STARLINK', color: REGIME_COLORS.STARLINK,
          el: makeElements({ altKm: alt, e: 0.0001, incDeg: inc, raanDeg: raan, argpDeg: 0, maDeg: ma, epoch: E }),
          drawOrbit: k === 0,
          note: `Walker-delta ${planesN * perPlane}/${planesN}/${f} shell · ${inc}° · inter-plane phasing.`,
        });
      }
    }
  };
  walker(6, 6, 53.0, 550, 15, 1, 'A');
  walker(2, 6, 97.6, 560, 75, 1, 'P');

  return sats;
}

export const GROUPS = [
  { id: 'flagship', label: 'Flagship Missions', open: true },
  { id: 'geo', label: 'GEO Weather Ring', open: true },
  { id: 'gps', label: 'GPS MEO Constellation', open: false },
  { id: 'starlink', label: 'Starlink-like LEO Shell', open: false },
];

export const L2_DISTANCE_KM = 1.5e6;
export { R_E };
