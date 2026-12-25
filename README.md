# Orbital Night Watch

A real-time 3D Earth and satellite observatory built with Three.js on WebGL2. Fully offline and entirely procedural — zero external network requests, and no external texture, font, or audio assets.

| Global Twilight | ISS Chase Cam & Telemetry |
|---|---|
| ![Global Twilight](docs/01_twilight_globe.png) | ![ISS Chase Cam and Telemetry](docs/02_iss_telemetry.png) |

| Polar Constellation | Dawn Horizon (Night Cities Close-up) |
|---|---|
| ![Polar Constellation](docs/03_polar_constellations.png) | ![Dawn Horizon Night Cities Close-up](docs/04_night_cities_closeup.png) |

## Offline single-file build

A ready-to-run standalone bundle is shipped at [`dist/index.html`](dist/index.html) (~703 kB uncompressed, ~185 kB gzipped). All JavaScript, CSS, shaders, procedural Earth data, and the favicon are inlined.

- Open `dist/index.html` directly via `file://` in any WebGL2-capable browser, or serve it from any static host.
- Zero runtime network requests.

## Features

- **Procedural Earth & atmosphere (GLSL / WebGL2):**
  - Domain-warped, multi-scale coastlines with bicubic filtering up close, ocean bathymetry and sun glint with ripple normals, land biomes (tropical/temperate/boreal forest, steppe, desert, rock, snow-line), polar/sea ice, Greenland/Antarctic ice sheets, and derivative bump-mapped relief.
  - Day/night terminator with an amber-to-indigo twilight band, Rayleigh limb haze, earthshine, and twinkling LOD city lights.
  - Drifting cloud sphere, additive atmospheric scattering shell (sunset/crimson terminator, Mie forward scatter, airglow), 9,000-star galactic-plane starfield with a procedural Milky Way, solar corona billboard, and UnrealBloom with ACES tone mapping.
- **Orbital mechanics & catalog (68 tracked objects):**
  - Keplerian propagation with secular J2 precession ($\mu = 398600.4418\text{ km}^3/\text{s}^2$, $R_\oplus = 6371\text{ km}$; GEO held station-kept), GMST Earth rotation, solar ephemeris, and cylindrical-shadow eclipse dimming.
  - Logarithmic display altitude compression ($r = 1 + 0.45\ln(1 + h/1500\text{ km})$) for readable multi-shell framing while the HUD reports physical altitude, velocity, inclination, period, and sub-satellite coordinates.
  - Includes ISS (with miniature 3D model), HST, Tiangong, Sentinel-2A (sun-synchronous), JWST (L2 beacon), 12 GPS satellites across 6 MEO planes, 48 Starlink-like satellites (Walker 36/6/1 at 53° plus 2 polar planes at 97.6°), and 3 GEO satellites (GOES-East, Meteosat-12, Himawari-9).
- **Observatory HUD & audio:**
  - Glassmorphic tracked-object roster, live telemetry card, 5 toggleable visual layers (Orbits, City Lights, Clouds, Ground Cones, Terminator Line), time warp bar (`1x`–`1000x` presets + continuous log slider + play/pause), screen-space satellite picking with Earth-occlusion testing, and an optional WebAudio synthesized ambient space drone (muted by default).

## Controls

| Input | Action |
|---|---|
| Drag / Scroll | Orbit and zoom camera (`OrbitControls`) |
| Click satellite or roster item | Select object and open live telemetry |
| `1` / `2` / `3` / `4` | Camera presets: Global Twilight, ISS Chase Cam, Polar Constellation, Dawn Horizon |
| `F` | Toggle Follow / Chase camera on selected satellite |
| `Space` | Play / Pause simulation clock |
| `H` | Hide / Show HUD |
| `Esc` | Deselect current satellite |

URL parameters are also supported: `?t=2026-12-24T18:30:00Z` sets the initial simulation UTC timestamp and `?preset=twilight|iss|polar|dawn` selects an initial camera preset.

## Quickstart

```bash
git clone https://github.com/FredTG007/orbital-night-watch.git
cd orbital-night-watch
npm install

npm run dev      # local Vite dev server
npm run build    # rebuild standalone single-file dist/index.html
npm test         # run orbital mechanics unit tests
```

## Tests

- **Unit tests (`npm test`):** runs `node --test tests/orbital.test.mjs` (16 tests) covering the Kepler solver (eccentricity 0–0.97), ISS/GEO/GPS orbital periods and speeds, orbital conservation and closure, coordinate frame round-trips (lat/lon ↔ ECEF ↔ ECI), GMST and solar declination, cylindrical-shadow eclipse fraction, J2 nodal precession, footprint geometry, and catalog integrity.
- **End-to-end WebGL2 verification (`npm run verify`):** runs `node tests/verify.mjs` (49 checks) against `dist/index.html` in headless Chromium (SwiftShader WebGL2), exercising real clicks and keyboard shortcuts for rendering health, live telemetry, screen-space picking, time warp, layer toggles, HUD collapse, WebAudio toggle, camera presets, zero WebGL/console/page errors, and zero external network requests. Set `CHROME_PATH=/path/to/chrome` if Chromium is not at a standard system path.

## Caveats

- **Illustrative orbits, not live TLEs:** Satellite elements are representative Keplerian parameters at a fixed catalog epoch. Orbits are physically consistent, but positions do not reflect real-time spacecraft tracking data.
- **Simplified coastlines:** The procedural Earth map is drawn at boot from hand-simplified coastline polygons plus relief, aridity, and metro data — recognizable at global and orbital scales, not survey-accurate.
- **Software WebGL performance:** Headless E2E verification under SwiftShader runs at ~1–3 fps and takes a few minutes; interactive viewing expects a hardware WebGL2 GPU.

## License

MIT — see [LICENSE](LICENSE).
