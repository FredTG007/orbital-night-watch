import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import './style.css';
import * as O from './orbital.js';
import { buildCatalog, GROUPS, REGIME_LABEL, L2_DISTANCE_KM } from './satellites.js';
import { generateEarthMap } from './earthmap.js';
import * as S from './shaders.js';
import { SpaceDrone } from './audio.js';

/* =========================================================================
   Boot / renderer
   ========================================================================= */
const $ = (id) => document.getElementById(id);
const app = $('app');
const params = new URLSearchParams(location.search);

let renderer;
try {
  renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance', alpha: false });
  if (!renderer.getContext() || !(renderer.getContext() instanceof WebGL2RenderingContext)) throw new Error('WebGL2 unavailable');
} catch (e) {
  $('fallback').style.display = 'grid';
  $('boot').classList.add('done');
  throw e;
}
const DPR = Math.min(window.devicePixelRatio || 1, 2);
renderer.setPixelRatio(DPR);
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.domElement.id = 'scene';
renderer.domElement.tabIndex = 0;
app.prepend(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x000000);
const camera = new THREE.PerspectiveCamera(40, window.innerWidth / window.innerHeight, 0.002, 6000);
camera.position.set(0, 1.2, 3.6);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.085;
controls.rotateSpeed = 0.5;
controls.zoomSpeed = 0.8;
controls.panSpeed = 0.5;
controls.minDistance = 0.012;
controls.maxDistance = 40;
const Y = new THREE.Vector3(0, 1, 0);
function setControlsUp(up) {
  camera.up.copy(up).normalize();
  controls._quat.setFromUnitVectors(camera.up, Y);
  controls._quatInverse.copy(controls._quat).invert();
}

const rt = new THREE.WebGLRenderTarget(window.innerWidth * DPR, window.innerHeight * DPR, { type: THREE.HalfFloatType, samples: 4 });
const composer = new EffectComposer(renderer, rt);
composer.setPixelRatio(DPR);
composer.setSize(window.innerWidth, window.innerHeight);
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(window.innerWidth, window.innerHeight), 0.62, 0.5, 0.78);
composer.addPass(bloom);
composer.addPass(new OutputPass());

/* =========================================================================
   Simulation state
   ========================================================================= */
const startParam = params.get('t');
const state = {
  simTime: startParam ? Date.parse(startParam) : Date.now(),
  warp: 10,
  playing: true,
  selected: null,
  follow: null,
  preset: null,
  layers: { orbits: true, cities: true, clouds: true, cones: true, terminator: false },
  hud: true,
  frame: 0,
  realTime: 0,
};
const simStart = state.simTime;

/* =========================================================================
   Helpers
   ========================================================================= */
const eciToV3 = (r, s = 1, out = new THREE.Vector3()) => out.set(r[0] * s, r[2] * s, -r[1] * s);
const v3ToEci = (v) => [v.x, -v.z, v.y];
const ecefToLocal = (r, s = 1, out = new THREE.Vector3()) => out.set(r[0] * s, r[2] * s, -r[1] * s);
const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const sunV = new THREE.Vector3(1, 0, 0);
const tmpV = new THREE.Vector3(), tmpV2 = new THREE.Vector3(), tmpV3 = new THREE.Vector3();

function latLonOfDir(v, t) {
  const e = O.eciToEcef(v3ToEci(v), t);
  return O.ecefToLatLon(e);
}
function fmtLat(x) { return `${Math.abs(x).toFixed(3)}°<small>${x >= 0 ? 'N' : 'S'}</small>`; }
function fmtLon(x) { return `${Math.abs(x).toFixed(3)}°<small>${x >= 0 ? 'E' : 'W'}</small>`; }

/* =========================================================================
   Earth
   ========================================================================= */
const map = generateEarthMap(2048);
const mapTex = new THREE.DataTexture(map.data, map.width, map.height, THREE.RGBAFormat);
mapTex.wrapS = THREE.RepeatWrapping;
mapTex.wrapT = THREE.ClampToEdgeWrapping;
mapTex.magFilter = THREE.LinearFilter;
mapTex.minFilter = THREE.LinearFilter;
mapTex.generateMipmaps = false;
mapTex.needsUpdate = true;

const earthGroup = new THREE.Group();
scene.add(earthGroup);
const earthUniforms = {
  uMap: { value: mapTex },
  uSunDir: { value: sunV },
  uTime: { value: 0 },
  uCities: { value: 1 },
  uBump: { value: 0.0045 },
  uSunIntensity: { value: 1.9 },
};
const earth = new THREE.Mesh(
  new THREE.SphereGeometry(1, 320, 160),
  new THREE.ShaderMaterial({ uniforms: earthUniforms, vertexShader: S.earthVert, fragmentShader: S.earthFrag }),
);
earth.name = 'earth';
earthGroup.add(earth);

const cloudUniforms = { uSunDir: { value: sunV }, uTime: { value: 0 }, uSunIntensity: { value: 1.9 } };
const clouds = new THREE.Mesh(
  new THREE.SphereGeometry(1.011, 192, 96),
  new THREE.ShaderMaterial({ uniforms: cloudUniforms, vertexShader: S.cloudVert, fragmentShader: S.cloudFrag, transparent: true, depthWrite: false }),
);
clouds.renderOrder = 3;
earthGroup.add(clouds);

const ATMO_R = 1.055;
const atmo = new THREE.Mesh(
  new THREE.SphereGeometry(ATMO_R, 128, 64),
  new THREE.ShaderMaterial({
    uniforms: { uSunDir: { value: sunV }, uRadius: { value: ATMO_R }, uIntensity: { value: 1.2 } },
    vertexShader: S.atmoVert, fragmentShader: S.atmoFrag,
    side: THREE.BackSide, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  }),
);
atmo.renderOrder = 4;
scene.add(atmo);

/* =========================================================================
   Sky: Milky Way, stars, Sun
   ========================================================================= */
function eqDir(raDeg, decDeg) {
  const ra = raDeg * O.DEG, dec = decDeg * O.DEG;
  return eciToV3([Math.cos(dec) * Math.cos(ra), Math.cos(dec) * Math.sin(ra), Math.sin(dec)]);
}
const galPole = eqDir(192.859, 27.128).normalize();
const galCenter = eqDir(266.405, -28.936).normalize();
const sky = new THREE.Mesh(
  new THREE.SphereGeometry(2500, 64, 32),
  new THREE.ShaderMaterial({ uniforms: { uGalPole: { value: galPole }, uGalCenter: { value: galCenter } }, vertexShader: S.skyVert, fragmentShader: S.skyFrag, side: THREE.BackSide, depthWrite: false }),
);
sky.renderOrder = -10;
scene.add(sky);

function starColor(tempK) {
  // compact blackbody approximation → linear RGB
  const t = tempK / 100;
  let r, g, b;
  if (t <= 66) { r = 255; g = 99.47 * Math.log(t) - 161.12; b = t <= 19 ? 0 : 138.52 * Math.log(t - 10) - 305.04; }
  else { r = 329.7 * Math.pow(t - 60, -0.1332); g = 288.12 * Math.pow(t - 60, -0.0755); b = 255; }
  const c = new THREE.Color(Math.min(255, Math.max(0, r)) / 255, Math.min(255, Math.max(0, g)) / 255, Math.min(255, Math.max(0, b)) / 255);
  return c.convertSRGBToLinear();
}
const starUniforms = { uTime: { value: 0 }, uPixelRatio: { value: DPR } };
{
  const N = 9000;
  const pos = new Float32Array(N * 3), col = new Float32Array(N * 3), size = new Float32Array(N), phase = new Float32Array(N);
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const e1 = new THREE.Vector3().crossVectors(galPole, new THREE.Vector3(0.3, 0.2, 0.9)).normalize();
  const e2 = new THREE.Vector3().crossVectors(galPole, e1).normalize();
  for (let i = 0; i < N; i++) {
    let d;
    if (rnd() < 0.42) {
      const a = rnd() * Math.PI * 2;
      const b = (rnd() + rnd() + rnd() - 1.5) * 0.16;
      d = new THREE.Vector3().addScaledVector(e1, Math.cos(a)).addScaledVector(e2, Math.sin(a)).addScaledVector(galPole, b).normalize();
    } else {
      const u = rnd() * 2 - 1, a = rnd() * Math.PI * 2, s = Math.sqrt(1 - u * u);
      d = new THREE.Vector3(s * Math.cos(a), u, s * Math.sin(a));
    }
    d.multiplyScalar(2200);
    pos.set([d.x, d.y, d.z], i * 3);
    const mag = Math.pow(rnd(), 3.2);
    const temps = [3200, 4200, 5200, 5800, 6500, 7500, 9500, 14000, 22000];
    const tk = temps[Math.min(temps.length - 1, Math.floor(Math.pow(rnd(), 0.9) * temps.length))];
    const c = starColor(tk);
    const bright = 0.25 + mag * 3.2;
    col.set([c.r * bright, c.g * bright, c.b * bright], i * 3);
    size[i] = 1.2 + mag * 4.2;
    phase[i] = rnd();
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
  g.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
  g.setAttribute('aPhase', new THREE.BufferAttribute(phase, 1));
  const stars = new THREE.Points(g, new THREE.ShaderMaterial({ uniforms: starUniforms, vertexShader: S.starVert, fragmentShader: S.starFrag, depthWrite: false, blending: THREE.AdditiveBlending, transparent: true }));
  stars.renderOrder = -9;
  stars.frustumCulled = false;
  scene.add(stars);
}

const sunUniforms = { uTime: { value: 0 }, uSize: { value: 300 }, uOcc: { value: 1 } };
const sun = new THREE.Mesh(
  new THREE.PlaneGeometry(1, 1),
  new THREE.ShaderMaterial({ uniforms: sunUniforms, vertexShader: S.sunVert, fragmentShader: S.sunFrag, depthWrite: false, transparent: true, blending: THREE.AdditiveBlending }),
);
sun.frustumCulled = false;
sun.renderOrder = -5;
scene.add(sun);

const sunLight = new THREE.DirectionalLight(0xfff3e0, 3.2);
scene.add(sunLight);
scene.add(new THREE.AmbientLight(0x6070a0, 0.25));

/* =========================================================================
   Terminator great-circle
   ========================================================================= */
const terminator = (() => {
  const pts = [];
  for (let i = 0; i <= 256; i++) { const a = (i / 256) * Math.PI * 2; pts.push(new THREE.Vector3(Math.cos(a) * 1.004, 0, Math.sin(a) * 1.004)); }
  const g = new THREE.BufferGeometry().setFromPoints(pts);
  const line = new THREE.Line(g, new THREE.LineDashedMaterial({ color: new THREE.Color(1.0, 0.5, 0.16), dashSize: 0.018, gapSize: 0.014, transparent: true, opacity: 0.5, depthWrite: false, blending: THREE.AdditiveBlending }));
  line.computeLineDistances();
  line.visible = false;
  line.renderOrder = 5;
  scene.add(line);
  return line;
})();

/* =========================================================================
   Satellites
   ========================================================================= */
const catalog = buildCatalog();
const sats = catalog.map((def, idx) => ({
  def, idx,
  pos: new THREE.Vector3(), vel: new THREE.Vector3(),
  r: [0, 0, 0], v: [0, 0, 0], lat: 0, lon: 0, alt: 0, speed: 0, sunlit: true, M: 0,
  period: def.el ? O.orbitalPeriod(def.el.a) : 0,
  screen: { x: -1e4, y: -1e4, vis: false },
}));
const satById = Object.fromEntries(sats.map((s) => [s.def.id, s]));
const markerSize = (s) => (s.def.id === 'iss' ? 17 : s.def.special === 'L2' ? 15 : s.def.hero ? 13 : s.def.group === 'gps' ? 8.5 : 5.5);

const markerGeo = new THREE.BufferGeometry();
const mPos = new Float32Array(sats.length * 3), mCol = new Float32Array(sats.length * 3), mSize = new Float32Array(sats.length), mKind = new Float32Array(sats.length), mSel = new Float32Array(sats.length);
sats.forEach((s, i) => {
  const c = new THREE.Color(s.def.color).convertSRGBToLinear();
  mCol.set([c.r, c.g, c.b], i * 3); mSize[i] = markerSize(s); mKind[i] = s.def.hero ? 1 : 0;
});
markerGeo.setAttribute('position', new THREE.BufferAttribute(mPos, 3));
markerGeo.setAttribute('aColor', new THREE.BufferAttribute(mCol, 3));
markerGeo.setAttribute('aSize', new THREE.BufferAttribute(mSize, 1));
markerGeo.setAttribute('aKind', new THREE.BufferAttribute(mKind, 1));
markerGeo.setAttribute('aSel', new THREE.BufferAttribute(mSel, 1));
const markerUniforms = { uPixelRatio: { value: DPR }, uTime: { value: 0 } };
const markers = new THREE.Points(markerGeo, new THREE.ShaderMaterial({ uniforms: markerUniforms, vertexShader: S.markerVert, fragmentShader: S.markerFrag, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
markers.frustumCulled = false;
markers.renderOrder = 8;
scene.add(markers);
const baseCol = mCol.slice();

// Orbit tracks
const orbitGroup = new THREE.Group();
scene.add(orbitGroup);
const ORBIT_N = 240;
const orbitLines = [];
for (const s of sats) {
  if (!s.def.drawOrbit || !s.def.el) continue;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array((ORBIT_N + 1) * 3), 3));
  const aT = new Float32Array(ORBIT_N + 1);
  for (let k = 0; k <= ORBIT_N; k++) aT[k] = k / ORBIT_N;
  g.setAttribute('aT', new THREE.BufferAttribute(aT, 1));
  const shared = s.def.group !== 'flagship';
  const c = new THREE.Color(s.def.color).lerp(new THREE.Color(1, 1, 1), 0.18).convertSRGBToLinear();
  const u = {
    uColor: { value: c }, uPhase: { value: 0 },
    uOpacity: { value: s.def.group === 'starlink' ? 0.12 : s.def.group === 'gps' ? 0.22 : s.def.group === 'geo' ? 0.5 : 0.85 },
    uTrail: { value: shared ? 0 : 1 }, uHighlight: { value: 0 },
  };
  const line = new THREE.Line(g, new THREE.ShaderMaterial({ uniforms: u, vertexShader: S.orbitVert, fragmentShader: S.orbitFrag, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
  line.frustumCulled = false;
  line.renderOrder = 6;
  orbitGroup.add(line);
  orbitLines.push({ sat: s, line, u, builtAt: 0 });
}
function rebuildOrbit(o, t) {
  const el = o.sat.def.el;
  const T = O.orbitalPeriod(el.a) * 1000;
  const arr = o.line.geometry.attributes.position.array;
  for (let k = 0; k <= ORBIT_N; k++) {
    const st = O.propagate(el, t + (k === ORBIT_N ? 0 : (T * k) / ORBIT_N));
    const rm = Math.hypot(st.r[0], st.r[1], st.r[2]);
    const vr = O.visualRadius(rm - O.R_E) / rm;
    arr[k * 3] = st.r[0] * vr; arr[k * 3 + 1] = st.r[2] * vr; arr[k * 3 + 2] = -st.r[1] * vr;
  }
  o.line.geometry.attributes.position.needsUpdate = true;
  o.builtAt = t; o.T = T;
}

// L2 beacon guide line
const l2Line = (() => {
  const g = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(1, 0, 0)]);
  const l = new THREE.Line(g, new THREE.LineDashedMaterial({ color: new THREE.Color('#ff6fb5').convertSRGBToLinear().multiplyScalar(0.8), dashSize: 0.06, gapSize: 0.05, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
  l.frustumCulled = false;
  scene.add(l);
  return l;
})();

// ISS miniature model
const issModel = (() => {
  const g = new THREE.Group();
  const metal = new THREE.MeshStandardMaterial({ color: 0xd9d2c0, metalness: 0.55, roughness: 0.35 });
  const goldFoil = new THREE.MeshStandardMaterial({ color: 0xffc65c, metalness: 0.8, roughness: 0.3, emissive: 0x3a2508 });
  const panel = new THREE.MeshStandardMaterial({ color: 0x2a3f7a, metalness: 0.4, roughness: 0.35, emissive: 0x0b1638, side: THREE.DoubleSide });
  const radiator = new THREE.MeshStandardMaterial({ color: 0xf2f4f8, metalness: 0.1, roughness: 0.6, side: THREE.DoubleSide });
  g.add(new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.035, 0.045), metal));
  const mod = (len, r, x, y, z, rotX = true, mat = metal) => {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, 16), mat);
    if (rotX) m.rotation.x = Math.PI / 2;
    m.position.set(x, y, z); g.add(m);
  };
  mod(0.62, 0.042, 0, -0.04, 0);
  mod(0.2, 0.05, 0, -0.04, 0.32, true, goldFoil);
  mod(0.16, 0.038, 0.1, -0.04, -0.12, false);
  mod(0.16, 0.038, -0.1, -0.04, -0.12, false);
  for (const sx of [-1, 1]) {
    for (const off of [0.42, 0.53]) {
      for (const sz of [-1, 1]) {
        const p = new THREE.Mesh(new THREE.PlaneGeometry(0.085, 0.34), panel);
        p.rotation.x = -Math.PI / 2; p.position.set(sx * off, 0, sz * 0.2); g.add(p);
      }
    }
    const rad = new THREE.Mesh(new THREE.PlaneGeometry(0.06, 0.16), radiator);
    rad.position.set(sx * 0.16, 0, -0.1); rad.rotation.x = -Math.PI / 2.4; g.add(rad);
  }
  g.scale.setScalar(0.0075);
  scene.add(g);
  return g;
})();

// Ground cones + footprints
const CONE_N = 64;
function makeCone(color) {
  const g = new THREE.BufferGeometry();
  const pos = new Float32Array((CONE_N + 2) * 3), av = new Float32Array(CONE_N + 2);
  av[0] = 0; for (let i = 1; i < CONE_N + 2; i++) av[i] = 1;
  const idx = [];
  for (let i = 1; i <= CONE_N; i++) idx.push(0, i, i + 1);
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aV', new THREE.BufferAttribute(av, 1));
  g.setIndex(idx);
  const c = new THREE.Color(color).convertSRGBToLinear();
  const u = { uColor: { value: c }, uOpacity: { value: 1 } };
  const mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({ uniforms: u, vertexShader: S.coneVert, fragmentShader: S.coneFrag, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending }));
  mesh.frustumCulled = false; mesh.renderOrder = 7;
  const rg = new THREE.BufferGeometry();
  rg.setAttribute('position', new THREE.BufferAttribute(new Float32Array((CONE_N + 1) * 3), 3));
  const ring = new THREE.Line(rg, new THREE.LineBasicMaterial({ color: c.clone().multiplyScalar(1.2), transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending }));
  ring.frustumCulled = false; ring.renderOrder = 7;
  const grp = new THREE.Group(); grp.add(mesh, ring);
  scene.add(grp);
  return { grp, mesh, ring, u };
}
const cones = {};
for (const s of sats) if (s.def.hero && s.def.el) cones[s.def.id] = makeCone(s.def.color);
const selCone = makeCone('#ffffff');
function updateCone(cone, s) {
  const u = tmpV.copy(s.pos).normalize();
  const lam = O.footprintAngle(Math.min(s.alt, 40000), 10);
  const e1 = tmpV2.crossVectors(u, Math.abs(u.y) < 0.9 ? Y : new THREE.Vector3(1, 0, 0)).normalize();
  const e2 = tmpV3.crossVectors(u, e1).normalize();
  const pos = cone.mesh.geometry.attributes.position.array;
  const rpos = cone.ring.geometry.attributes.position.array;
  pos[0] = s.pos.x; pos[1] = s.pos.y; pos[2] = s.pos.z;
  const cl = Math.cos(lam), sl = Math.sin(lam), R = 1.004;
  for (let i = 0; i <= CONE_N; i++) {
    const a = (i / CONE_N) * Math.PI * 2;
    const ca = Math.cos(a), sa = Math.sin(a);
    const x = (u.x * cl + sl * (ca * e1.x + sa * e2.x)) * R;
    const y = (u.y * cl + sl * (ca * e1.y + sa * e2.y)) * R;
    const z = (u.z * cl + sl * (ca * e1.z + sa * e2.z)) * R;
    pos.set([x, y, z], (i + 1) * 3);
    rpos.set([x, y, z], i * 3);
  }
  cone.mesh.geometry.attributes.position.needsUpdate = true;
  cone.ring.geometry.attributes.position.needsUpdate = true;
}

// Ground track (Earth-fixed, child of rotating Earth group)
const TRACK_N = 420;
const trackGeo = new THREE.BufferGeometry();
trackGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(TRACK_N * 3), 3));
trackGeo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(TRACK_N * 3), 3));
const groundTrack = new THREE.Line(trackGeo, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
groundTrack.frustumCulled = false;
groundTrack.renderOrder = 2;
groundTrack.visible = false;
earthGroup.add(groundTrack);
function rebuildGroundTrack(s, t) {
  if (!s || !s.def.el || s.def.group === 'geo') { groundTrack.visible = false; return; }
  const T = s.period * 1000;
  const span = s.def.group === 'gps' ? 1.0 : 1.6;
  const t0 = t - T * span * 0.35;
  const pos = trackGeo.attributes.position.array, col = trackGeo.attributes.color.array;
  const c = new THREE.Color(s.def.color).convertSRGBToLinear();
  for (let k = 0; k < TRACK_N; k++) {
    const tk = t0 + (T * span * k) / (TRACK_N - 1);
    const st = O.propagate(s.def.el, tk);
    const e = O.eciToEcef(st.r, tk);
    const m = 1.0035 / Math.hypot(e[0], e[1], e[2]);
    pos[k * 3] = e[0] * m; pos[k * 3 + 1] = e[2] * m; pos[k * 3 + 2] = -e[1] * m;
    const f = (tk - t) / (T * span * 0.65);
    const b = tk < t ? 0.25 + 0.35 * (1 + (tk - t) / (T * span * 0.35)) : 1.1 * Math.pow(1 - Math.min(1, f), 0.6) + 0.12;
    col[k * 3] = c.r * b; col[k * 3 + 1] = c.g * b; col[k * 3 + 2] = c.b * b;
  }
  trackGeo.attributes.position.needsUpdate = true;
  trackGeo.attributes.color.needsUpdate = true;
  groundTrack.visible = state.layers.cones;
}

/* =========================================================================
   Propagation step
   ========================================================================= */
function propagateAll(t) {
  const sd = O.sunPosition(t).dir;
  eciToV3(sd, 1, sunV).normalize();
  earthGroup.rotation.y = O.gmst(t);
  for (const s of sats) {
    if (s.def.special === 'L2') {
      // Sun–Earth L2: anti-sunward 1.5M km, plus a gentle ~180-day halo wobble
      const ph = ((t - simStart) / 86400000 / 178) * Math.PI * 2 + 1.0;
      const dist = L2_DISTANCE_KM;
      s.r = [-sd[0] * dist, -sd[1] * dist, -sd[2] * dist];
      s.alt = dist - O.R_E;
      s.speed = 29.78;
      const rv = O.visualRadius(s.alt);
      const side = tmpV.crossVectors(sunV, Y).normalize();
      s.pos.copy(sunV).multiplyScalar(-rv).addScaledVector(side, Math.cos(ph) * 0.35).addScaledVector(Y, Math.sin(ph) * 0.22);
      const ll = latLonOfDir(tmpV2.copy(sunV).negate(), t);
      s.lat = ll.lat; s.lon = ll.lon; s.sunlit = true; s.M = (ph / (Math.PI * 2)) % 1;
      continue;
    }
    const st = O.propagate(s.def.el, t);
    s.r = st.r; s.v = st.v; s.M = st.M / (Math.PI * 2);
    const rm = Math.hypot(st.r[0], st.r[1], st.r[2]);
    s.alt = rm - O.R_E;
    s.speed = Math.hypot(st.v[0], st.v[1], st.v[2]);
    eciToV3(st.r, O.visualRadius(s.alt) / rm, s.pos);
    eciToV3(st.v, 1, s.vel).normalize();
    const ll = O.subSatellitePoint(st.r, t);
    s.lat = ll.lat; s.lon = ll.lon;
    s.sunlit = O.isSunlit(st.r, sd);
  }
  // marker buffers
  for (const s of sats) {
    const i = s.idx;
    mPos[i * 3] = s.pos.x; mPos[i * 3 + 1] = s.pos.y; mPos[i * 3 + 2] = s.pos.z;
    const dim = s.sunlit ? 1 : 0.42;
    mCol[i * 3] = baseCol[i * 3] * dim; mCol[i * 3 + 1] = baseCol[i * 3 + 1] * dim; mCol[i * 3 + 2] = baseCol[i * 3 + 2] * dim;
    mSel[i] = state.selected === s ? 1 : 0;
  }
  markerGeo.attributes.position.needsUpdate = true;
  markerGeo.attributes.aColor.needsUpdate = true;
  markerGeo.attributes.aSel.needsUpdate = true;
}

/* =========================================================================
   Camera choreography
   ========================================================================= */
let tween = null;
function camSnapshot() {
  return { pos: camera.position.clone(), target: controls.target.clone(), up: camera.up.clone() };
}
function slerpDir(a, b, t, out) {
  const d = Math.min(1, Math.max(-1, a.dot(b)));
  const ang = Math.acos(d);
  if (ang < 1e-5) return out.copy(a);
  const s = Math.sin(ang);
  if (s < 1e-4) { // antipodal — rotate through an arbitrary perpendicular
    const perp = tmpV3.crossVectors(a, Y).normalize();
    return out.copy(a).multiplyScalar(Math.cos(Math.PI * t)).addScaledVector(perp, Math.sin(Math.PI * t));
  }
  return out.copy(a).multiplyScalar(Math.sin((1 - t) * ang) / s).addScaledVector(b, Math.sin(t * ang) / s);
}
function flyTo(destFn, { duration = 2.6, onDone = null } = {}) {
  tween = { from: camSnapshot(), destFn, t: 0, duration, onDone };
}
function stepTween(dt) {
  if (!tween) return;
  tween.t = Math.min(1, tween.t + dt / tween.duration);
  const e = easeInOut(tween.t);
  const d = tween.destFn();
  const a = tween.from.pos, b = d.pos;
  const ra = a.length(), rb = b.length();
  const da = a.clone().divideScalar(ra), db = b.clone().divideScalar(rb);
  const ang = Math.acos(Math.min(1, Math.max(-1, da.dot(db))));
  const dir = slerpDir(da, db, e, new THREE.Vector3());
  const r = Math.exp(Math.log(ra) * (1 - e) + Math.log(rb) * e) * (1 + Math.sin(Math.PI * e) * 0.35 * (ang / Math.PI));
  camera.position.copy(dir.multiplyScalar(Math.max(r, 1.03)));
  controls.target.lerpVectors(tween.from.target, d.target, e);
  const up = tween.from.up.clone().lerp(d.up, e);
  if (up.lengthSq() < 1e-6) up.copy(d.up);
  setControlsUp(up);
  camera.lookAt(controls.target);
  if (tween.t >= 1) {
    const done = tween.onDone;
    tween = null;
    controls.update();
    if (done) done();
  }
}

function localBasis(s) {
  const r = s.pos.clone().normalize();
  let t = s.vel.clone();
  if (s.def.special === 'L2' || t.lengthSq() < 1e-8) t = new THREE.Vector3().crossVectors(Y, r);
  t.addScaledVector(r, -t.dot(r)).normalize();
  const n = new THREE.Vector3().crossVectors(r, t).normalize();
  return { r, t, n };
}
function chaseOffsets(s) {
  const k = Math.max(1, (s.pos.length() - 1) / 0.11);
  if (s.def.id === 'iss') return { cam: new THREE.Vector3(0.012, 0.017, -0.05), tgt: new THREE.Vector3(0.0, -0.034, 0.045) };
  return { cam: new THREE.Vector3(0.012 * k, 0.02 * k, -0.06 * k), tgt: new THREE.Vector3(0, -0.03 * k, 0.04 * k) };
}
function fromLocal(s, B, v) {
  return s.pos.clone().addScaledVector(B.n, v.x).addScaledVector(B.r, v.y).addScaledVector(B.t, v.z);
}
function toLocal(s, B, w) {
  const d = w.clone().sub(s.pos);
  return new THREE.Vector3(d.dot(B.n), d.dot(B.r), d.dot(B.t));
}

function startFollow(s, offsets) {
  const B = localBasis(s);
  state.follow = { sat: s, cam: offsets?.cam ?? toLocal(s, B, camera.position), tgt: offsets?.tgt ?? toLocal(s, B, controls.target) };
  updateFollowUI();
}
function stopFollow() {
  state.follow = null;
  updateFollowUI();
}
function stepFollow() {
  const f = state.follow;
  if (!f || tween) return;
  const s = f.sat;
  const B = localBasis(s);
  camera.position.copy(fromLocal(s, B, f.cam));
  controls.target.copy(fromLocal(s, B, f.tgt));
  setControlsUp(B.r);
}
function captureFollow() {
  const f = state.follow;
  if (!f || tween) return;
  const B = localBasis(f.sat);
  f.cam = toLocal(f.sat, B, camera.position);
  f.tgt = toLocal(f.sat, B, controls.target);
}

// --- Preset framings (scored against the procedural map so the shot is always rich) ---
function dirFromLatLonECEF(lat, lon, t) {
  const e = O.latLonToEcef(lat, lon, 1);
  return eciToV3(O.ecefToEci(e, t));
}
function twilightFraming() {
  const t = state.simTime;
  const sunH = new THREE.Vector3(sunV.x, 0, sunV.z).normalize();
  let best = null;
  const samples = [];
  for (let lat = -60; lat <= 72; lat += 4) for (let lon = -180; lon < 180; lon += 4) samples.push([lat, lon, dirFromLatLonECEF(lat, lon, t)]);
  for (const side of [-1, 1]) {
    for (const rot of [78, 92, 106]) {
      for (const tilt of [14, 26]) {
        const a = side * rot * O.DEG;
        const c = sunH.clone().applyAxisAngle(Y, a);
        c.multiplyScalar(Math.cos(tilt * O.DEG)).addScaledVector(Y, Math.sin(tilt * O.DEG)).normalize();
        let score = 0;
        for (const [lat, lon, p] of samples) {
          const w = p.dot(c);
          if (w <= 0.15) continue;
          const sd = p.dot(sunV);
          const ww = Math.pow(w, 1.5) * Math.cos(lat * O.DEG);
          if (sd < -0.04) score += map.sample(lon, lat, 1) * ww * 1.2;
          else score += map.sample(lon, lat, 0) * ww * 0.22;
        }
        if (!best || score > best.score) best = { score, c };
      }
    }
  }
  const c = best.c;
  const right = new THREE.Vector3().crossVectors(c, Y).normalize();
  return { pos: c.clone().multiplyScalar(3.95), target: right.multiplyScalar(0.0), up: Y.clone() };
}
function polarFraming() {
  const sunH = new THREE.Vector3(sunV.x, 0, sunV.z).normalize();
  const c = sunH.clone().applyAxisAngle(Y, 75 * O.DEG).multiplyScalar(Math.cos(58 * O.DEG)).addScaledVector(Y, Math.sin(58 * O.DEG)).normalize();
  return { pos: c.multiplyScalar(8.2), target: new THREE.Vector3(0, -0.15, 0), up: Y.clone() };
}
let dawnCache = null;
let lastDawnCands = [];
function dawnFraming() {
  const t = state.simTime;
  const cands = [];
  const sv = sunV.clone();
  const axis = new THREE.Vector3().crossVectors(sv, Y).normalize();
  const axis2 = new THREE.Vector3().crossVectors(sv, axis).normalize();
  let best = null;
  for (let k = 0; k < 72; k++) {
    const a = (k / 72) * Math.PI * 2;
    const P = axis.clone().multiplyScalar(Math.cos(a)).addScaledVector(axis2, Math.sin(a)).normalize(); // on terminator
    const llP = latLonOfDir(P, t);
    if (Math.abs(llP.lat) > 58) continue;
    let score = 0;
    const lateral = new THREE.Vector3().crossVectors(P, sv).normalize();
    for (let b = 4; b <= 26; b += 2.5) {
      for (const l of [-9, -4.5, 0, 4.5, 9]) {
        const q = P.clone().multiplyScalar(Math.cos(b * O.DEG)).addScaledVector(sv, -Math.sin(b * O.DEG)).addScaledVector(lateral, Math.sin(l * O.DEG)).normalize();
        const ll = latLonOfDir(q, t);
        score += map.sample(ll.lon, ll.lat, 1) * (1.2 - Math.abs(l) / 12) * (b < 20 ? 1 : 0.6);
      }
    }
    for (let l = -12; l <= 12; l += 4) {
      const q = P.clone().addScaledVector(lateral, Math.sin(l * O.DEG)).normalize();
      const ll = latLonOfDir(q, t);
      score += map.sample(ll.lon, ll.lat, 0) * 0.08;
    }
    cands.push({ score, lat: llP.lat, lon: llP.lon });
    if (!best || score > best.score) best = { score, P };
  }
  lastDawnCands = cands.sort((x, y) => y.score - x.score).slice(0, 6);
  const P = best.P;
  const b = 29 * O.DEG;
  const C = P.clone().multiplyScalar(Math.cos(b)).addScaledVector(sv, -Math.sin(b)).normalize();
  const camPos = C.clone().multiplyScalar(1.125);
  const f = sv.clone().addScaledVector(C, -sv.dot(C)).normalize();
  const pitch = 31 * O.DEG;
  const dir = f.clone().multiplyScalar(Math.cos(pitch)).addScaledVector(C, -Math.sin(pitch)).normalize();
  dawnCache = { pos: camPos, target: camPos.clone().addScaledVector(dir, 0.35), up: C.clone() };
  return dawnCache;
}

function applyPreset(name, { instant = false } = {}) {
  state.preset = name;
  document.querySelectorAll('.preset').forEach((b) => b.classList.toggle('active', b.dataset.preset === name));
  stopFollow();
  if (name === 'iss') {
    const s = satById.iss;
    select(s, { fly: false });
    const off = chaseOffsets(s);
    const dest = () => { const B = localBasis(s); return { pos: fromLocal(s, B, off.cam), target: fromLocal(s, B, off.tgt), up: B.r }; };
    if (instant) { const d = dest(); camera.position.copy(d.pos); controls.target.copy(d.target); setControlsUp(d.up); startFollow(s, off); return; }
    flyTo(dest, { duration: 3.0, onDone: () => startFollow(s, off) });
    toast('ISS chase cam · locked');
    return;
  }
  let d;
  if (name === 'twilight') d = twilightFraming();
  else if (name === 'polar') d = polarFraming();
  else if (name === 'dawn') d = dawnFraming();
  if (!d) return;
  if (instant) { camera.position.copy(d.pos); controls.target.copy(d.target); setControlsUp(d.up); camera.lookAt(d.target); return; }
  flyTo(() => d, { duration: name === 'dawn' ? 3.2 : 2.6 });
  toast({ twilight: 'Global twilight', polar: 'Polar constellation view', dawn: 'Dawn horizon · night cities' }[name]);
}

/* =========================================================================
   HUD
   ========================================================================= */
const drone = new SpaceDrone();
const toastEl = $('toast');
let toastTimer = 0;
function toast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('show'), 1800);
}

// Roster
const rosterList = $('rosterList');
$('rosterCount').textContent = sats.length;
const rowById = {};
for (const g of GROUPS) {
  const members = sats.filter((s) => s.def.group === g.id);
  const label = document.createElement('div');
  label.className = 'group-label' + (g.open ? ' open' : '');
  label.innerHTML = `<span><i class="caret">▸</i>${g.label}</span><span>${members.length}</span>`;
  const body = document.createElement('div');
  body.className = 'group-body' + (g.open ? '' : ' closed');
  label.addEventListener('click', () => { label.classList.toggle('open'); body.classList.toggle('closed'); });
  for (const s of members) {
    const row = document.createElement('button');
    row.className = 'sat-row';
    row.dataset.sat = s.def.id;
    row.id = `sat-${s.def.id}`;
    row.style.color = s.def.color;
    row.innerHTML = `<i class="dot"></i><span class="nm" style="color:var(--text)">${s.def.name}</span><span class="alt"></span>`;
    row.addEventListener('click', () => select(s, { fly: true }));
    body.appendChild(row);
    rowById[s.def.id] = row;
  }
  rosterList.append(label, body);
}
$('rosterHead').addEventListener('click', () => $('roster').classList.toggle('collapsed'));
$('layersHead').addEventListener('click', () => $('layers').classList.toggle('collapsed'));

function fmtAlt(a) {
  if (a > 1e5) return `${(a / 1e6).toFixed(2)}M km`;
  return `${Math.round(a).toLocaleString('en-US')} km`;
}
function updateRosterAlts() {
  for (const s of sats) {
    const row = rowById[s.def.id];
    if (row && row.offsetParent !== null) row.lastChild.textContent = fmtAlt(s.alt);
  }
}

// Labels
const labelsEl = $('labels');
const labelEls = {};
for (const s of sats) {
  if (!s.def.hero) continue;
  const el = document.createElement('div');
  el.className = 'sat-label';
  el.style.setProperty('--c', s.def.color);
  el.textContent = s.def.special === 'L2' ? 'JWST · L2 1.5M km' : s.def.short;
  labelsEl.appendChild(el);
  labelEls[s.def.id] = el;
}
let selLabel = document.createElement('div');
selLabel.className = 'sat-label sel hidden';
labelsEl.appendChild(selLabel);
const reticle = $('reticle');

// Selection + telemetry
const tm = {
  card: $('telemetry'), name: $('tmName'), id: $('tmId'), badge: $('tmBadge'), alt: $('tmAlt'), vel: $('tmVel'), inc: $('tmInc'), per: $('tmPer'),
  lat: $('tmLat'), lon: $('tmLon'), sun: $('tmSun'), sunTxt: $('tmSunTxt'), note: $('tmNote'), phase: $('tmPhase'),
};
function select(s, { fly = false } = {}) {
  if (typeof s === 'string') s = satById[s];
  if (!s) return;
  const prev = state.selected;
  state.selected = s;
  for (const id in rowById) rowById[id].classList.toggle('selected', id === s.def.id);
  const row = rowById[s.def.id];
  if (row) {
    const body = row.parentElement;
    if (body.classList.contains('closed')) { body.classList.remove('closed'); body.previousSibling.classList.add('open'); }
    row.scrollIntoView({ block: 'nearest' });
  }
  tm.card.classList.remove('empty');
  tm.card.style.color = s.def.color;
  tm.name.textContent = s.def.name;
  tm.id.textContent = `NORAD ${s.def.norad} · ${s.def.cospar}`;
  tm.badge.textContent = REGIME_LABEL[s.def.badge ?? s.def.regime] ?? s.def.regime;
  tm.note.textContent = s.def.note ?? '';
  reticle.style.color = s.def.color;
  for (const o of orbitLines) o.u.uHighlight.value = o.sat === s || (o.sat.def.group === s.def.group && o.sat.def.group !== 'flagship' && planeKey(o.sat) === planeKey(s)) ? 1 : 0;
  rebuildGroundTrack(s, state.simTime);
  updateTelemetry(true);
  if (prev !== s) drone.blip(s.def.id === 'iss' ? 990 : 760);
  if (state.follow && state.follow.sat !== s) stopFollow();
  if (fly) flyToSat(s);
}
function planeKey(s) {
  if (!s.def.el) return s.def.id;
  return `${s.def.group}:${s.def.el.i.toFixed(3)}:${s.def.el.raan.toFixed(3)}:${s.def.el.a.toFixed(0)}`;
}
function deselect() {
  state.selected = null;
  stopFollow();
  tm.card.classList.add('empty');
  for (const id in rowById) rowById[id].classList.remove('selected');
  for (const o of orbitLines) o.u.uHighlight.value = 0;
  groundTrack.visible = false;
  reticle.classList.add('hidden');
  selLabel.classList.add('hidden');
}
function flyToSat(s) {
  state.preset = null;
  document.querySelectorAll('.preset').forEach((b) => b.classList.remove('active'));
  stopFollow();
  flyTo(() => {
    const p = s.pos.clone();
    const r = p.length();
    const dist = Math.max(0.45, r * 0.9);
    const dir = p.clone().normalize();
    const side = new THREE.Vector3().crossVectors(dir, Y).normalize();
    const pos = p.clone().addScaledVector(dir, dist).addScaledVector(side, dist * 0.35).addScaledVector(Y, dist * 0.25);
    return { pos, target: p.clone().multiplyScalar(0.55), up: Y.clone() };
  }, { duration: 2.4 });
}
function updateTelemetry(force = false) {
  const s = state.selected;
  if (!s) return;
  if (s.def.special === 'L2') {
    tm.alt.innerHTML = `${(s.alt / 1e6).toFixed(3)}<small>M km</small>`;
    tm.vel.innerHTML = `${s.speed.toFixed(2)}<small>km/s ☉</small>`;
    tm.inc.innerHTML = `Halo<small>L2</small>`;
    tm.per.innerHTML = `~178<small>d halo</small>`;
  } else {
    tm.alt.innerHTML = `${s.alt.toFixed(1)}<small>km</small>`;
    tm.vel.innerHTML = `${s.speed.toFixed(3)}<small>km/s</small>`;
    tm.inc.innerHTML = `${(s.def.el.i / O.DEG).toFixed(2)}<small>°</small>`;
    tm.per.innerHTML = s.period > 36000 ? `${(s.period / 3600).toFixed(2)}<small>h</small>` : `${(s.period / 60).toFixed(2)}<small>min</small>`;
  }
  tm.lat.innerHTML = fmtLat(s.lat);
  tm.lon.innerHTML = fmtLon(s.lon);
  tm.sun.classList.toggle('eclipse', !s.sunlit);
  tm.sunTxt.textContent = s.def.special === 'L2' ? 'Sunlit · permanent (L2 halo)' : s.sunlit ? 'Sunlit · solar arrays generating' : "Eclipse · in Earth's shadow";
  tm.phase.style.width = `${(s.M * 100).toFixed(1)}%`;
  tm.card.dataset.alt = s.alt.toFixed(3);
  tm.card.dataset.lat = s.lat.toFixed(5);
  tm.card.dataset.lon = s.lon.toFixed(5);
}
$('tmClose').addEventListener('click', deselect);
$('followBtn').addEventListener('click', () => {
  const s = state.selected;
  if (!s) return;
  if (state.follow) { stopFollow(); toast('Follow released'); return; }
  const off = chaseOffsets(s);
  state.preset = s.def.id === 'iss' ? 'iss' : null;
  document.querySelectorAll('.preset').forEach((b) => b.classList.toggle('active', b.dataset.preset === state.preset));
  flyTo(() => { const B = localBasis(s); return { pos: fromLocal(s, B, off.cam), target: fromLocal(s, B, off.tgt), up: B.r }; }, { duration: 2.8, onDone: () => startFollow(s, off) });
  toast(`Chasing ${s.def.name}`);
});
$('flyBtn').addEventListener('click', () => state.selected && flyToSat(state.selected));
function updateFollowUI() {
  const on = !!state.follow;
  $('followBtn').classList.toggle('on', on);
  $('followTxt').textContent = on ? 'Following · Release' : 'Follow / Chase';
}

// Layers
const layerApply = {
  orbits: (v) => { orbitGroup.visible = v; l2Line.visible = v; },
  cities: () => {},
  clouds: (v) => { clouds.visible = v; },
  cones: (v) => { groundTrack.visible = v && !!state.selected && state.selected.def.group !== 'geo' && !!state.selected.def.el; },
  terminator: (v) => { terminator.visible = v; },
};
document.querySelectorAll('.toggle').forEach((b) => {
  b.addEventListener('click', () => {
    const k = b.dataset.layer;
    state.layers[k] = !state.layers[k];
    b.classList.toggle('on', state.layers[k]);
    layerApply[k](state.layers[k]);
  });
});

// Time controls
const playBtn = $('playBtn'), slider = $('warpSlider'), readout = $('warpReadout');
function setWarp(w, fromSlider = false) {
  state.warp = Math.max(1, Math.min(1000, w));
  if (!fromSlider) slider.value = String(Math.round((Math.log10(state.warp) / 3) * 1000));
  slider.style.setProperty('--fill', `${(slider.value / 10).toFixed(1)}%`);
  readout.textContent = `×${state.warp >= 100 ? Math.round(state.warp) : state.warp.toFixed(state.warp < 10 ? 2 : 1)}`;
  document.querySelectorAll('.speed').forEach((b) => b.classList.toggle('active', Math.abs(Number(b.dataset.speed) - state.warp) < 0.01));
}
function setPlaying(p) {
  state.playing = p;
  playBtn.classList.toggle('paused', !p);
  playBtn.setAttribute('aria-label', p ? 'Pause' : 'Play');
}
document.querySelectorAll('.speed').forEach((b) => b.addEventListener('click', () => { setWarp(Number(b.dataset.speed)); if (!state.playing) setPlaying(true); }));
slider.addEventListener('input', () => setWarp(Math.pow(10, (Number(slider.value) / 1000) * 3), true));
playBtn.addEventListener('click', () => setPlaying(!state.playing));
setWarp(state.warp);

const clockDate = $('clockDate'), clockTime = $('clockTime');
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function updateClock() {
  const d = new Date(state.simTime);
  clockDate.textContent = `${DAYS[d.getUTCDay()]} · ${String(d.getUTCDate()).padStart(2, '0')} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
  clockTime.textContent = d.toISOString().slice(11, 19);
}

// Presets, HUD, audio
document.querySelectorAll('.preset').forEach((b) => b.addEventListener('click', () => applyPreset(b.dataset.preset)));
function setHud(v) {
  state.hud = v;
  $('hud').classList.toggle('hidden', !v);
  $('hudShow').classList.toggle('show', !v);
}
$('hudBtn').addEventListener('click', () => setHud(false));
$('hudShow').addEventListener('click', () => setHud(true));
$('audioBtn').addEventListener('click', async () => {
  const on = await drone.toggle();
  $('audioBtn').classList.toggle('on', on);
  $('audioBtn').setAttribute('aria-pressed', String(on));
  $('audioBtn').title = on ? 'Ambient space drone (playing)' : 'Ambient space drone (muted)';
  toast(on ? 'Ambient drone · on' : 'Ambient drone · muted');
});

window.addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLInputElement && e.target.type !== 'range') return;
  if (e.key === 'h' || e.key === 'H') setHud(!state.hud);
  else if (e.code === 'Space') { e.preventDefault(); setPlaying(!state.playing); }
  else if (e.key === '1') applyPreset('twilight');
  else if (e.key === '2') applyPreset('iss');
  else if (e.key === '3') applyPreset('polar');
  else if (e.key === '4') applyPreset('dawn');
  else if (e.key === 'Escape') deselect();
  else if ((e.key === 'f' || e.key === 'F') && state.selected) $('followBtn').click();
});

// Picking — generous screen-space nearest-marker pick with Earth occlusion test
function occluded(p) {
  const o = camera.position;
  const d = tmpV.copy(p).sub(o);
  const dist = d.length();
  d.divideScalar(dist);
  const b = o.dot(d), c = o.lengthSq() - 0.998;
  const disc = b * b - c;
  if (disc <= 0) return false;
  const t1 = -b - Math.sqrt(disc);
  return t1 > 0 && t1 < dist;
}
function projectSats() {
  const w = window.innerWidth, h = window.innerHeight;
  for (const s of sats) {
    tmpV2.copy(s.pos).project(camera);
    const inFront = tmpV2.z < 1 && tmpV2.z > -1;
    s.screen.x = (tmpV2.x * 0.5 + 0.5) * w;
    s.screen.y = (-tmpV2.y * 0.5 + 0.5) * h;
    s.screen.vis = inFront && s.screen.x > -40 && s.screen.x < w + 40 && s.screen.y > -40 && s.screen.y < h + 40 && !occluded(s.pos);
  }
}
function pickAt(x, y) {
  projectSats();
  let best = null, bd = 26;
  for (const s of sats) {
    if (!s.screen.vis) continue;
    const d = Math.hypot(s.screen.x - x, s.screen.y - y) - (s.def.hero ? 6 : 0);
    if (d < bd) { bd = d; best = s; }
  }
  return best;
}
let downXY = null;
renderer.domElement.addEventListener('pointerdown', (e) => { downXY = [e.clientX, e.clientY, performance.now()]; });
renderer.domElement.addEventListener('pointerup', (e) => {
  if (!downXY) return;
  const moved = Math.hypot(e.clientX - downXY[0], e.clientY - downXY[1]);
  if (moved < 6 && performance.now() - downXY[2] < 600) {
    const s = pickAt(e.clientX, e.clientY);
    if (s) { select(s); toast(`${s.def.name} acquired`); }
  }
  downXY = null;
});
renderer.domElement.addEventListener('pointermove', (e) => {
  if (downXY) return;
  const s = pickAt(e.clientX, e.clientY);
  renderer.domElement.style.cursor = s ? 'pointer' : 'grab';
});
controls.addEventListener('start', () => {
  if (tween) tween = null;
  if (!state.follow && state.preset) { state.preset = null; document.querySelectorAll('.preset').forEach((b) => b.classList.remove('active')); }
});

window.addEventListener('resize', () => {
  const w = window.innerWidth, h = window.innerHeight;
  camera.aspect = w / h; camera.updateProjectionMatrix();
  renderer.setSize(w, h); composer.setSize(w, h);
});

/* =========================================================================
   Main loop
   ========================================================================= */
let lastNow = performance.now();
const coneFade = (s) => { const d = camera.position.distanceTo(s.pos); return Math.min(1, Math.max(0.12, (d - 0.05) / 0.5)); };
let lastHud = 0, lastOrbit = -1, lastTrack = 0, fpsAcc = 0, fpsN = 0, fps = 0;
let cityLevel = 1;

function updateLabels() {
  const w = window.innerWidth, h = window.innerHeight;
  const camDist = camera.position.length();
  for (const id in labelEls) {
    const s = satById[id], el = labelEls[id];
    const show = s.screen.vis && state.selected !== s && !(id === 'iss' && state.follow?.sat === s);
    el.classList.toggle('hidden', !show);
    if (show) el.style.transform = `translate(${(s.screen.x + 8).toFixed(1)}px, ${(s.screen.y - 7).toFixed(1)}px)`;
  }
  const s = state.selected;
  if (s && s.screen.vis) {
    reticle.classList.remove('hidden');
    reticle.style.transform = `translate(${s.screen.x.toFixed(1)}px, ${s.screen.y.toFixed(1)}px)`;
    selLabel.classList.remove('hidden');
    selLabel.style.setProperty('--c', s.def.color);
    selLabel.textContent = `${s.def.short} · ${fmtAlt(s.alt)}`;
    selLabel.style.transform = `translate(${(s.screen.x + 24).toFixed(1)}px, ${(s.screen.y - 26).toFixed(1)}px)`;
  } else {
    reticle.classList.add('hidden');
    selLabel.classList.add('hidden');
  }
  void w; void h; void camDist;
}

function frame(rawDt) {
  const dtReal = Math.min(rawDt, 0.1);
  state.frame++;
  state.realTime += dtReal;
  if (state.playing) state.simTime += Math.min(rawDt, 0.25) * 1000 * state.warp;
  const t = state.simTime;

  propagateAll(t);

  // orbit tracks: rebuild periodically (J2 precession), animate trail phase continuously
  if (state.frame - lastOrbit > 8 || Math.abs(t - (orbitLines[0]?.builtAt ?? t)) > 3600e3) {
    for (const o of orbitLines) rebuildOrbit(o, t);
    lastOrbit = state.frame;
  }
  for (const o of orbitLines) o.u.uPhase.value = (((t - o.builtAt) / o.T) % 1 + 1) % 1;

  // cones
  for (const id in cones) {
    const s = satById[id], c = cones[id];
    const vis = state.layers.cones && (s.def.group === 'flagship' || state.selected === s);
    c.grp.visible = vis;
    if (vis) updateCone(c, s);
    c.u.uOpacity.value = (state.selected === s ? 1.4 : 0.45) * coneFade(s);
  }
  const sel = state.selected;
  selCone.grp.visible = !!(sel && state.layers.cones && !cones[sel.def.id] && sel.def.el);
  if (selCone.grp.visible) { selCone.u.uColor.value.set(sel.def.color).convertSRGBToLinear(); selCone.u.uOpacity.value = 1.2 * coneFade(sel); updateCone(selCone, sel); }
  if (sel && state.realTime - lastTrack > 0.5) { rebuildGroundTrack(sel, t); lastTrack = state.realTime; }

  // ISS model orientation
  const iss = satById.iss;
  const B = localBasis(iss);
  issModel.position.copy(iss.pos);
  issModel.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(B.n, B.r, B.t));

  // L2 line
  const jw = satById.jwst;
  const lp = l2Line.geometry.attributes.position.array;
  const st = jw.pos.clone().normalize().multiplyScalar(1.08);
  lp[0] = st.x; lp[1] = st.y; lp[2] = st.z; lp[3] = jw.pos.x; lp[4] = jw.pos.y; lp[5] = jw.pos.z;
  l2Line.geometry.attributes.position.needsUpdate = true;
  l2Line.computeLineDistances();

  // sky + lights
  sun.position.copy(sunV).multiplyScalar(1500);
  sunLight.position.copy(sunV).multiplyScalar(10);
  terminator.quaternion.setFromUnitVectors(Y, sunV);

  cityLevel += ((state.layers.cities ? 1 : 0) - cityLevel) * Math.min(1, dtReal * 5);
  earthUniforms.uCities.value = cityLevel;
  earthUniforms.uTime.value = state.realTime;
  cloudUniforms.uTime.value = state.realTime * 0.6 + ((t - simStart) / 3600e3) * 4.0;
  clouds.rotation.y = ((t - simStart) / 86400e3) * 0.35;
  starUniforms.uTime.value = state.realTime;
  sunUniforms.uTime.value = state.realTime;
  markerUniforms.uTime.value = state.realTime;

  // camera
  if (tween) stepTween(Math.min(rawDt, 0.5));
  else {
    stepFollow();
    controls.update();
    captureFollow();
  }
  // never let the camera sink below the cloud deck
  const cr = camera.position.length();
  if (cr < 1.03) camera.position.multiplyScalar(1.03 / cr);

  // sun visibility (soft occlusion by Earth disc) — keep the flare from bleeding through the planet
  const toSun = sunV.clone();
  const o = camera.position;
  const b = o.dot(toSun), c = o.lengthSq() - 1.0;
  const disc = b * b - c;
  let occ = 1;
  if (disc > 0 && -b - Math.sqrt(disc) > 0) occ = 0;
  else if (disc > -0.02 && b < 0) occ = Math.min(1, -disc / 0.02);
  sunUniforms.uOcc.value += (occ - sunUniforms.uOcc.value) * Math.min(1, dtReal * 8);

  projectSats();
  updateLabels();

  if (state.realTime - lastHud > 0.1) {
    updateClock();
    updateTelemetry();
    lastHud = state.realTime;
    if (state.frame % 20 === 0) updateRosterAlts();
  }

  composer.render(dtReal);
}

function loop() {
  const now = performance.now();
  const raw = (now - lastNow) / 1000;
  lastNow = now;
  fpsAcc += raw; fpsN++;
  if (fpsAcc > 1) { fps = fpsN / fpsAcc; fpsAcc = 0; fpsN = 0; }
  frame(raw);
  if (state.frame === 3) $('boot').classList.add('done');
  requestAnimationFrame(loop);
}

// initial view
propagateAll(state.simTime);
for (const o of orbitLines) rebuildOrbit(o, state.simTime);
applyPreset(params.get('preset') || 'twilight', { instant: true });
// Warm up every shader program up-front (avoids first-use hitches when layers/selection reveal objects)
{
  const hidden = [];
  scene.traverse((o) => { if (!o.visible) { hidden.push(o); o.visible = true; } });
  renderer.compile(scene, camera);
  for (const o of hidden) o.visible = false;
}
updateClock();
updateRosterAlts();
requestAnimationFrame(loop);

/* =========================================================================
   Debug hook (deterministic assertions in Playwright; real UI is still clicked)
   ========================================================================= */
window.__ORBITAL_DEBUG__ = {
  version: '1.0.0',
  state: () => ({
    simTime: state.simTime, iso: new Date(state.simTime).toISOString(), warp: state.warp, playing: state.playing,
    selected: state.selected?.def.id ?? null, following: state.follow?.sat.def.id ?? null, preset: state.preset,
    tweening: !!tween, hud: state.hud, layers: { ...state.layers }, frame: state.frame, fps,
    camera: camera.position.toArray(), target: controls.target.toArray(), camRadius: camera.position.length(),
    cloudsVisible: clouds.visible, orbitsVisible: orbitGroup.visible, terminatorVisible: terminator.visible, cityLevel,
  }),
  sat: (id) => {
    const s = satById[id];
    if (!s) return null;
    return { id, name: s.def.name, alt: s.alt, speed: s.speed, lat: s.lat, lon: s.lon, sunlit: s.sunlit, period: s.period, inc: s.def.el ? s.def.el.i / O.DEG : null, screen: { ...s.screen } };
  },
  satIds: () => sats.map((s) => s.def.id),
  dawnCandidates: () => lastDawnCands,
  setTime: (v) => { state.simTime = typeof v === 'number' ? v : Date.parse(v); propagateAll(state.simTime); for (const o of orbitLines) rebuildOrbit(o, state.simTime); },
  setWarp: (w) => setWarp(w),
  select: (id) => select(id),
  preset: (name, instant = false) => applyPreset(name, { instant }),
  isSettled: () => !tween && state.frame > 5,
  projectSat: (id) => { projectSats(); const s = satById[id]; return s ? { ...s.screen } : null; },
  glErrors: () => {
    const gl = renderer.getContext();
    const errs = [];
    for (let i = 0; i < 16; i++) { const e = gl.getError(); if (e === gl.NO_ERROR) break; errs.push(e); }
    return errs;
  },
  pixelStats: () => {
    composer.render(0);
    const gl = renderer.getContext();
    const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
    const px = new Uint8Array(w * h * 4);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
    let lit = 0, sum = 0, sumSq = 0, n = 0;
    const buckets = new Set();
    for (let i = 0; i < px.length; i += 4 * 7) {
      const l = 0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2];
      sum += l; sumSq += l * l; n++;
      if (l > 12) lit++;
      buckets.add(((px[i] >> 4) << 8) | ((px[i + 1] >> 4) << 4) | (px[i + 2] >> 4));
    }
    const mean = sum / n;
    return { width: w, height: h, mean, std: Math.sqrt(Math.max(0, sumSq / n - mean * mean)), litFraction: lit / n, uniqueColors: buckets.size };
  },
};
