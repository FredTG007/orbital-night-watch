// All GLSL for Orbital Night Watch. Colours are linear HDR; tone mapping + bloom happen in post.

export const NOISE = /* glsl */ `
vec3 mod289(vec3 x){return x-floor(x*(1.0/289.0))*289.0;}
vec4 mod289(vec4 x){return x-floor(x*(1.0/289.0))*289.0;}
vec4 permute(vec4 x){return mod289(((x*34.0)+10.0)*x);}
vec4 taylorInvSqrt(vec4 r){return 1.79284291400159-0.85373472095314*r;}
float snoise(vec3 v){
  const vec2 C=vec2(1.0/6.0,1.0/3.0);
  const vec4 D=vec4(0.0,0.5,1.0,2.0);
  vec3 i=floor(v+dot(v,C.yyy));
  vec3 x0=v-i+dot(i,C.xxx);
  vec3 g=step(x0.yzx,x0.xyz);
  vec3 l=1.0-g;
  vec3 i1=min(g.xyz,l.zxy);
  vec3 i2=max(g.xyz,l.zxy);
  vec3 x1=x0-i1+C.xxx;
  vec3 x2=x0-i2+C.yyy;
  vec3 x3=x0-D.yyy;
  i=mod289(i);
  vec4 p=permute(permute(permute(i.z+vec4(0.0,i1.z,i2.z,1.0))+i.y+vec4(0.0,i1.y,i2.y,1.0))+i.x+vec4(0.0,i1.x,i2.x,1.0));
  float n_=0.142857142857;
  vec3 ns=n_*D.wyz-D.xzx;
  vec4 j=p-49.0*floor(p*ns.z*ns.z);
  vec4 x_=floor(j*ns.z);
  vec4 y_=floor(j-7.0*x_);
  vec4 x=x_*ns.x+ns.yyyy;
  vec4 y=y_*ns.x+ns.yyyy;
  vec4 h=1.0-abs(x)-abs(y);
  vec4 b0=vec4(x.xy,y.xy);
  vec4 b1=vec4(x.zw,y.zw);
  vec4 s0=floor(b0)*2.0+1.0;
  vec4 s1=floor(b1)*2.0+1.0;
  vec4 sh=-step(h,vec4(0.0));
  vec4 a0=b0.xzyw+s0.xzyw*sh.xxyy;
  vec4 a1=b1.xzyw+s1.xzyw*sh.zzww;
  vec3 p0=vec3(a0.xy,h.x);
  vec3 p1=vec3(a0.zw,h.y);
  vec3 p2=vec3(a1.xy,h.z);
  vec3 p3=vec3(a1.zw,h.w);
  vec4 norm=taylorInvSqrt(vec4(dot(p0,p0),dot(p1,p1),dot(p2,p2),dot(p3,p3)));
  p0*=norm.x;p1*=norm.y;p2*=norm.z;p3*=norm.w;
  vec4 m=max(0.5-vec4(dot(x0,x0),dot(x1,x1),dot(x2,x2),dot(x3,x3)),0.0);
  m=m*m;
  return 105.0*dot(m*m,vec4(dot(p0,x0),dot(p1,x1),dot(p2,x2),dot(p3,x3)));
}
float hash13(vec3 p3){ p3=fract(p3*0.1031); p3+=dot(p3,p3.zyx+31.32); return fract((p3.x+p3.y)*p3.z); }
vec3 hash33(vec3 p3){ p3=fract(p3*vec3(0.1031,0.1030,0.0973)); p3+=dot(p3,p3.yxz+33.33); return fract((p3.xxy+p3.yxx)*p3.zyx); }
float fbm3(vec3 p){ float a=0.5,s=0.0; for(int i=0;i<3;i++){ s+=a*snoise(p); p=p*2.03+vec3(1.7,9.2,3.1); a*=0.5; } return s; }
float fbm5(vec3 p){ float a=0.5,s=0.0; for(int i=0;i<5;i++){ s+=a*snoise(p); p=p*2.01+vec3(1.7,9.2,3.1); a*=0.5; } return s; }
`;

/* ---------------------------------- EARTH ---------------------------------- */
export const earthVert = /* glsl */ `
varying vec3 vObj;
varying vec3 vNormalW;
varying vec3 vPosW;
void main(){
  vObj = position;
  vec4 wp = modelMatrix * vec4(position,1.0);
  vPosW = wp.xyz;
  vNormalW = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

export const earthFrag = /* glsl */ `
uniform sampler2D uMap;
uniform vec3 uSunDir;
uniform float uTime;
uniform float uCities;
uniform float uBump;
uniform float uSunIntensity;
varying vec3 vObj;
varying vec3 vNormalW;
varying vec3 vPosW;
${NOISE}
const float PI = 3.14159265359;

vec2 toUV(vec3 p){
  float lon = atan(-p.z, p.x);
  float lat = asin(clamp(p.y,-1.0,1.0));
  return vec2(lon/(2.0*PI)+0.5, 0.5 - lat/PI);
}

vec4 cubicW(float v){ vec4 n = vec4(1.0,2.0,3.0,4.0) - v; vec4 s = n*n*n; float x = s.x; float y = s.y - 4.0*s.x; float z = s.z - 4.0*s.y + 6.0*s.x; float w = 6.0 - x - y - z; return vec4(x,y,z,w)*(1.0/6.0); }
// 4-tap B-spline bicubic: smooth coastline contours when the camera is close
vec4 textureBicubic(sampler2D tex, vec2 uv){
  vec2 ts = vec2(textureSize(tex, 0));
  vec2 inv = 1.0 / ts;
  uv = uv * ts - 0.5;
  vec2 fxy = fract(uv); uv -= fxy;
  vec4 xc = cubicW(fxy.x), yc = cubicW(fxy.y);
  vec4 c = uv.xxyy + vec2(-0.5, 1.5).xyxy;
  vec4 s = vec4(xc.xz + xc.yw, yc.xz + yc.yw);
  vec4 off = (c + vec4(xc.yw, yc.yw) / s) * inv.xxyy;
  vec4 s0 = texture2D(tex, off.xz), s1 = texture2D(tex, off.yz), s2 = texture2D(tex, off.xw), s3 = texture2D(tex, off.yw);
  float sx = s.x / (s.x + s.y), sy = s.z / (s.z + s.w);
  return mix(mix(s3, s2, sx), mix(s1, s0, sx), sy);
}

vec3 perturb(vec3 pos, vec3 n, float h, float scale){
  vec3 dpdx = dFdx(pos), dpdy = dFdy(pos);
  float dhdx = dFdx(h), dhdy = dFdy(h);
  vec3 r1 = cross(dpdy, n), r2 = cross(n, dpdx);
  float det = dot(dpdx, r1);
  vec3 grad = sign(det) * (dhdx * r1 + dhdy * r2);
  vec3 bumped = abs(det) * n - scale * grad;
  // guard against degenerate / extreme gradients at quad edges
  float k = length(scale * grad) / max(abs(det), 1e-12);
  return normalize(mix(bumped, abs(det) * n, smoothstep(0.6, 1.5, k)));
}

void main(){
  vec3 p = normalize(vObj);
  vec3 N = normalize(vNormalW);
  vec3 V = normalize(cameraPosition - vPosW);
  vec3 L = normalize(uSunDir);
  float fw = length(fwidth(p));            // world-space footprint of a pixel on the sphere

  // ---- organic coastline: domain-warped lookup of the coarse planetary map
  vec3 warp = vec3(snoise(p*3.3), snoise(p*3.3+17.3), snoise(p*3.3-9.1)) * 0.010
            + vec3(snoise(p*13.0+4.0), snoise(p*13.0+11.0), snoise(p*13.0-7.0)) * 0.0045;
  float detailFade = 1.0 - smoothstep(0.004, 0.02, fw);
  float closeUp = 1.0 - smoothstep(0.0012, 0.006, fw);
  warp += vec3(snoise(p*46.0+2.0), snoise(p*46.0+9.0), snoise(p*46.0-4.0)) * 0.0016 * detailFade
        + vec3(snoise(p*150.0+1.0), snoise(p*150.0+6.0), snoise(p*150.0-8.0)) * 0.00055 * closeUp;
  vec3 pw = normalize(p + warp);
  vec2 muv = toUV(pw);
  vec4 m = closeUp > 0.01 ? mix(texture2D(uMap, muv), textureBicubic(uMap, muv), closeUp) : texture2D(uMap, muv);
  float fine = snoise(p*48.0)*0.55 + snoise(p*121.0)*0.3*detailFade + snoise(p*310.0)*0.15*detailFade;
  float coast = m.r + fine*mix(0.085, 0.03, closeUp);
  float aa = max(0.015, fw * 6.0);
  float land = smoothstep(0.5 - aa, 0.5 + aa, coast);

  float latR = asin(clamp(p.y,-1.0,1.0));
  float latA = abs(latR)/(0.5*PI);
  float lonD = degrees(atan(-p.z, p.x));

  // ---- relief
  float ridged = 1.0 - abs(snoise(p*22.0 + 3.0));
  ridged *= ridged;
  float hills = fbm3(p*9.0)*0.5+0.5;
  float mtn = m.b;
  float landRamp = smoothstep(0.42, 0.66, coast);
  float elev = landRamp * (0.12 + hills*0.25 + mtn*(0.35 + 0.65*ridged) + snoise(p*70.0)*0.05*detailFade);

  // ---- biome palette (linear)
  float arid = clamp(m.a + snoise(p*7.0)*0.12 + snoise(p*31.0)*0.05, 0.0, 1.0);
  vec3 tropical = vec3(0.018, 0.075, 0.020);
  vec3 temperate = vec3(0.045, 0.095, 0.028);
  vec3 boreal = vec3(0.030, 0.060, 0.034);
  vec3 tundra = vec3(0.16, 0.15, 0.12);
  vec3 grass = vec3(0.18, 0.17, 0.065);
  vec3 sand = mix(vec3(0.62, 0.43, 0.24), vec3(0.50, 0.26, 0.12), smoothstep(-0.3, 0.6, snoise(p*5.0)));
  sand = mix(sand, vec3(0.78, 0.62, 0.42), smoothstep(0.3, 0.9, snoise(p*17.0+2.0))*0.5);
  vec3 veg = mix(tropical, temperate, smoothstep(0.22, 0.42, latA));
  veg = mix(veg, boreal, smoothstep(0.52, 0.64, latA));
  veg = mix(veg, tundra, smoothstep(0.70, 0.80, latA));
  veg *= 0.85 + 0.35*hills;
  vec3 landCol = mix(veg, grass, smoothstep(0.22, 0.48, arid));
  landCol = mix(landCol, sand, smoothstep(0.48, 0.80, arid));
  vec3 rock = mix(vec3(0.16, 0.13, 0.10), vec3(0.28, 0.25, 0.22), ridged);
  landCol = mix(landCol, rock, smoothstep(0.30, 0.85, mtn) * (0.45 + 0.4*ridged));
  float snowLine = 0.78 - latA*0.75;
  float snow = smoothstep(snowLine, snowLine + 0.12, mtn*ridged + latA*0.25);
  // ice sheets: Antarctica, Greenland interior, high-arctic land
  float green = step(-75.0, lonD) * step(lonD, -12.0) * smoothstep(59.0, 62.0, degrees(latR));
  float ice = max(smoothstep(-61.0, -64.0, degrees(latR)), green * smoothstep(0.58, 0.75, coast));
  ice = max(ice, smoothstep(0.80, 0.86, latA + snoise(p*12.0)*0.03));
  vec3 iceCol = vec3(0.80, 0.85, 0.92) * (0.92 + 0.08*snoise(p*40.0));
  landCol = mix(landCol, vec3(0.85, 0.88, 0.93), snow*0.9);
  landCol = mix(landCol, iceCol, ice);

  // ---- ocean bathymetry
  float depth = smoothstep(0.50, 0.12, coast + snoise(p*6.0)*0.04);
  vec3 deep = vec3(0.0025, 0.012, 0.042);
  vec3 mid = vec3(0.005, 0.032, 0.085);
  vec3 shelf = vec3(0.020, 0.120, 0.150);
  vec3 ocean = mix(shelf, mid, smoothstep(0.0, 0.35, depth));
  ocean = mix(ocean, deep, smoothstep(0.35, 1.0, depth));
  ocean *= 0.85 + 0.3*(snoise(p*4.0)*0.5+0.5);
  // seasonal sea ice
  float seaIce = smoothstep(0.84, 0.90, latA + snoise(p*9.0)*0.04 + snoise(p*37.0)*0.015) ;
  ocean = mix(ocean, vec3(0.55, 0.62, 0.70), seaIce);

  landCol *= 1.35;
  vec3 albedo = mix(ocean, landCol, land);

  // ---- lighting
  vec3 Nb = perturb(vPosW, N, elev, uBump * (1.0 - ice*0.7));
  float sunDot = dot(N, L);
  float diff = max(dot(Nb, L), 0.0);
  float dayMask = smoothstep(-0.08, 0.16, sunDot);
  vec3 sunCol = mix(vec3(1.0, 0.36, 0.10), vec3(1.0, 0.96, 0.90), smoothstep(-0.02, 0.24, sunDot));
  vec3 col = albedo * sunCol * diff * uSunIntensity * mix(0.6, 1.0, dayMask);

  // ocean glint (sharp sun spot + broad sheen), rippled normal
  vec3 Nw = normalize(N + (vec3(snoise(p*160.0+uTime*0.02), snoise(p*160.0+7.0), snoise(p*160.0-5.0)))*0.035*detailFade);
  vec3 Hh = normalize(L + V);
  float nh = max(dot(Nw, Hh), 0.0);
  float spec = pow(nh, 900.0)*1.4 + pow(nh, 90.0)*0.07 + pow(nh, 14.0)*0.015;
  float fres = 0.04 + 0.96*pow(1.0 - max(dot(N, V), 0.0), 5.0);
  col += sunCol * spec * (1.0 - land) * (1.0 - seaIce) * smoothstep(0.0, 0.1, sunDot) * uSunIntensity * (0.6 + fres);

  // Rayleigh daytime haze + limb haze
  float rim = pow(1.0 - max(dot(N, V), 0.0), 2.2);
  vec3 sky = vec3(0.16, 0.36, 0.95);
  col = mix(col, sky * 0.35 * uSunIntensity * max(sunDot, 0.0), 0.10 * dayMask);
  col += sky * rim * 0.42 * smoothstep(-0.15, 0.45, sunDot);

  // twilight band: amber on sunward side, indigo on night side
  float tw = exp(-pow(sunDot / 0.11, 2.0));
  vec3 twCol = mix(vec3(0.16, 0.07, 0.36), vec3(1.0, 0.38, 0.10), smoothstep(-0.10, 0.06, sunDot));
  col += twCol * tw * (0.035 + 0.16*rim) * mix(1.0, 0.6, land);

  // faint earthshine so the night hemisphere still reads as a sphere
  col += albedo * vec3(0.10, 0.14, 0.26) * 0.06 * (1.0 - dayMask);

  // ---- city lights
  float night = 1.0 - smoothstep(-0.20, 0.05, sunDot);
  float dens = m.g * land * (1.0 - ice);
  // procedural light points at two scales (LOD-faded by pixel footprint)
  float lights = 0.0;
  {
    vec3 q = p * 380.0; vec3 ci = floor(q); vec3 f = fract(q);
    float r = hash13(ci); vec3 jit = hash33(ci)*0.6+0.2;
    float d = length(f - jit);
    float on = step(r, dens * 1.35);
    float tw1 = 0.75 + 0.25*sin(uTime*2.3 + r*91.0);
    lights += on * smoothstep(0.42, 0.0, d) * (0.6 + 0.8*hash13(ci+3.1)) * tw1 * (1.0 - smoothstep(0.004, 0.012, fw));
  }
  {
    vec3 q = p * 1050.0; vec3 ci = floor(q); vec3 f = fract(q);
    float r = hash13(ci+7.7); vec3 jit = hash33(ci+1.9)*0.6+0.2;
    float d = length(f - jit);
    float on = step(r, dens * 1.7);
    lights += on * smoothstep(0.40, 0.0, d) * 0.8 * (1.0 - smoothstep(0.0015, 0.005, fw));
  }
  float glowCity = pow(dens, 1.7) * mix(0.16, 1.0, smoothstep(0.0015, 0.012, fw));
  float twinkle = 0.88 + 0.12*sin(uTime*1.7 + hash13(floor(p*90.0))*40.0);
  float city = (glowCity * 1.9 + lights * smoothstep(0.03, 0.30, dens) * 1.8) * twinkle;
  vec3 cityCol = mix(vec3(1.0, 0.42, 0.10), vec3(1.0, 0.82, 0.52), clamp(city*0.9, 0.0, 1.0));
  col += cityCol * city * night * uCities * 2.6;
  // warm sodium haze over megacities
  col += vec3(1.0, 0.5, 0.18) * smoothstep(0.45, 1.0, m.g) * night * uCities * 0.035 * land;

  gl_FragColor = vec4(col, 1.0);
}`;

/* ---------------------------------- CLOUDS --------------------------------- */
export const cloudVert = earthVert;
export const cloudFrag = /* glsl */ `
uniform vec3 uSunDir;
uniform float uTime;
uniform float uSunIntensity;
varying vec3 vObj;
varying vec3 vNormalW;
varying vec3 vPosW;
${NOISE}
void main(){
  vec3 p = normalize(vObj);
  vec3 N = normalize(vNormalW);
  vec3 V = normalize(cameraPosition - vPosW);
  float lat = asin(clamp(p.y,-1.0,1.0));
  float t = uTime * 0.0035;
  vec3 q = p * 2.1 + vec3(t, 0.0, -t*0.6);
  vec3 w = vec3(fbm3(q*1.6 + 2.0), fbm3(q*1.6 + 7.3), fbm3(q*1.6 - 4.1));
  float cover = fbm3(p * 1.15 + vec3(3.0, t*0.5, 1.0)) * 0.5;
  float n = fbm5(q * 2.0 + w * 1.1) + cover;
  float bands = 0.16*exp(-pow(lat/0.10,2.0)) + 0.22*exp(-pow((abs(lat)-0.95)/0.20,2.0)) - 0.14*exp(-pow((abs(lat)-0.42)/0.14,2.0));
  float fw = length(fwidth(p));
  float close = 1.0 - smoothstep(0.0006, 0.004, fw);
  float wisps = snoise(p*26.0 + w*2.0)*0.12 + snoise(p*70.0)*0.06*(1.0 - smoothstep(0.003, 0.012, fw));
  wisps += (snoise(p*190.0 + w*3.0)*0.07 + snoise(p*520.0)*0.035) * close;
  float erode = fbm3(p*14.0 + w*1.5);
  float v = n + bands + wisps + erode*0.14;
  float c = smoothstep(mix(-0.10, 0.05, close), mix(0.72, 0.50, close), v);
  c = c * c * (3.0 - 2.0 * c);
  c *= 0.6 + 0.4*smoothstep(-0.5, 0.4, erode);

  float sunDot = dot(N, normalize(uSunDir));
  float day = smoothstep(-0.12, 0.22, sunDot);
  float tw = exp(-pow((sunDot - 0.02)/0.12, 2.0));
  vec3 lit = vec3(1.0) * (0.04 + 1.1 * pow(max(sunDot, 0.0), 0.75)) * uSunIntensity * 0.5;
  lit = mix(lit, vec3(1.0, 0.45, 0.20) * 1.1, tw * 0.75);
  vec3 nightCol = vec3(0.012, 0.016, 0.030);
  vec3 col = mix(nightCol, lit, day);
  float rim = pow(1.0 - max(dot(N, V), 0.0), 3.0);
  col += vec3(0.25, 0.45, 1.0) * rim * 0.25 * day;
  float alpha = c * mix(0.38, 0.88, day) * (1.0 - rim*0.5);
  gl_FragColor = vec4(col, alpha);
}`;

/* -------------------------------- ATMOSPHERE ------------------------------- */
export const atmoVert = /* glsl */ `
varying vec3 vPosW;
void main(){
  vec4 wp = modelMatrix * vec4(position,1.0);
  vPosW = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;
export const atmoFrag = /* glsl */ `
uniform vec3 uSunDir;
uniform float uRadius;
uniform float uIntensity;
varying vec3 vPosW;
void main(){
  vec3 ro = cameraPosition;
  vec3 rd = normalize(vPosW - ro);
  float t = -dot(ro, rd);
  vec3 c = ro + rd * max(t, 0.0);
  float d = length(c);
  float R = uRadius;
  float h = clamp((d - 1.0) / (R - 1.0), 0.0, 1.0);
  float dens = exp(-h * 6.0) * (1.0 - smoothstep(0.80, 1.0, h));
  // grazing path length boost
  float chord = sqrt(max(R*R - d*d, 0.0)) / sqrt(R*R - 1.0);
  dens *= 0.55 + 0.75*chord;
  vec3 L = normalize(uSunDir);
  vec3 cn = normalize(c);
  float sd = dot(cn, L);
  float lit = smoothstep(-0.38, 0.22, sd);
  vec3 dayC = vec3(0.26, 0.55, 1.0);
  vec3 sunset = vec3(1.0, 0.40, 0.10);
  vec3 crimson = vec3(0.65, 0.06, 0.05);
  vec3 col = mix(sunset, dayC, smoothstep(-0.02, 0.38, sd));
  col = mix(crimson, col, smoothstep(-0.28, -0.02, sd));
  vec3 high = vec3(0.10, 0.24, 0.85);
  col = mix(col, high, smoothstep(0.10, 0.65, h) * 0.75 * smoothstep(-0.3, 0.1, sd));
  float mu = max(dot(rd, L), 0.0);
  float mie = pow(mu, 16.0) * 0.5 + pow(mu, 120.0) * 1.0;
  vec3 outc = col * dens * lit * (0.9 + mie) * uIntensity;
  // faint green airglow on the night limb
  outc += vec3(0.05, 0.16, 0.10) * dens * (1.0 - lit) * 0.35 * uIntensity;
  gl_FragColor = vec4(outc, 1.0);
}`;

/* --------------------------------- STARS ----------------------------------- */
export const starVert = /* glsl */ `
attribute float aSize;
attribute vec3 aColor;
attribute float aPhase;
uniform float uTime;
uniform float uPixelRatio;
varying vec3 vColor;
varying float vTw;
void main(){
  vColor = aColor;
  vTw = 0.82 + 0.18*sin(uTime*(0.8 + aPhase*2.2) + aPhase*50.0);
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = aSize * uPixelRatio;
}`;
export const starFrag = /* glsl */ `
varying vec3 vColor;
varying float vTw;
void main(){
  vec2 uv = gl_PointCoord - 0.5;
  float r = length(uv);
  float core = smoothstep(0.5, 0.0, r);
  float a = pow(core, 2.6);
  gl_FragColor = vec4(vColor * a * vTw, 1.0);
}`;

export const skyVert = atmoVert;
export const skyFrag = /* glsl */ `
uniform vec3 uGalPole;
uniform vec3 uGalCenter;
varying vec3 vPosW;
${NOISE}
void main(){
  vec3 d = normalize(vPosW - cameraPosition);
  float b = dot(d, uGalPole);
  float band = exp(-b*b / 0.018);
  float bulge = pow(max(dot(d, uGalCenter), 0.0), 3.0);
  float n = fbm5(d * 5.0) * 0.5 + 0.5;
  float dust = smoothstep(0.35, 0.8, fbm3(d * 11.0 + 3.0) * 0.5 + 0.5);
  float glow = band * (0.45 + 0.9*bulge) * (0.55 + 0.6*n) * (1.0 - dust*0.65*band);
  vec3 col = mix(vec3(0.20, 0.22, 0.42), vec3(0.62, 0.48, 0.38), bulge*0.8) * glow * 0.075;
  col += vec3(0.04, 0.02, 0.07) * exp(-b*b/0.12) * 0.25;
  col += vec3(0.004, 0.006, 0.014);
  gl_FragColor = vec4(col, 1.0);
}`;

/* ----------------------------------- SUN ----------------------------------- */
export const sunVert = /* glsl */ `
uniform float uSize;
varying vec2 vUv;
void main(){
  vUv = uv - 0.5;
  vec4 mv = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
  mv.xy += position.xy * uSize;
  gl_Position = projectionMatrix * mv;
}`;
export const sunFrag = /* glsl */ `
uniform float uTime;
uniform float uOcc;
varying vec2 vUv;
void main(){
  vec2 uv = vUv;
  float r = length(uv);
  float a = atan(uv.y, uv.x);
  float core = smoothstep(0.035, 0.022, r) * 30.0;
  float corona = exp(-r * 24.0) * 5.0 + exp(-r * 8.0) * 0.8 + exp(-r*3.5)*0.12;
  float rays = pow(abs(cos(a * 3.0 + 0.3)), 60.0) + pow(abs(cos(a * 2.0 + 1.1)), 120.0) * 0.8;
  rays *= exp(-r * 6.0) * 1.6;
  float streak = exp(-abs(uv.y) * 160.0) * exp(-abs(uv.x) * 3.2) * 2.0;
  vec3 col = vec3(1.0, 0.92, 0.80) * core + vec3(1.0, 0.78, 0.52) * corona + vec3(1.0, 0.85, 0.65) * (rays + streak);
  col *= smoothstep(0.5, 0.3, r) * uOcc;
  gl_FragColor = vec4(col, 1.0);
}`;

/* ------------------------------ ORBIT TRACKS ------------------------------- */
export const orbitVert = /* glsl */ `
attribute float aT;
uniform float uPhase;
varying float vF;
varying float vDepthFade;
void main(){
  vF = fract(uPhase - aT + 1.0);
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vDepthFade = smoothstep(1.2, 3.8, -mv.z);
  gl_Position = projectionMatrix * mv;
}`;
export const orbitFrag = /* glsl */ `
uniform vec3 uColor;
uniform float uOpacity;
uniform float uTrail;
uniform float uHighlight;
varying float vF;
varying float vDepthFade;
void main(){
  float trail = mix(1.0, 0.16 + 0.84 * pow(1.0 - vF, 2.2), uTrail);
  float a = uOpacity * trail * (1.0 + uHighlight * 1.5) * mix(vDepthFade, 1.0, uHighlight*0.6);
  gl_FragColor = vec4(uColor * a, 1.0);
}`;

/* ---------------------------- SATELLITE MARKERS ---------------------------- */
export const markerVert = /* glsl */ `
attribute vec3 aColor;
attribute float aSize;
attribute float aKind;
attribute float aSel;
uniform float uPixelRatio;
uniform float uTime;
varying vec3 vColor;
varying float vKind;
varying float vSel;
void main(){
  vColor = aColor; vKind = aKind; vSel = aSel;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  float s = aSize * (1.0 + aSel * (0.6 + 0.15*sin(uTime*4.0)));
  gl_PointSize = s * uPixelRatio;
}`;
export const markerFrag = /* glsl */ `
varying vec3 vColor;
varying float vKind;
varying float vSel;
void main(){
  vec2 uv = gl_PointCoord - 0.5;
  float r = length(uv) * 2.0;
  float core = smoothstep(0.32, 0.12, r);
  float halo = exp(-r * 4.0) * 0.9;
  float ring = smoothstep(0.08, 0.0, abs(r - 0.78)) * step(0.5, vKind);
  vec3 col = vColor * (halo * 1.4 + ring * 1.6) + mix(vColor, vec3(1.0), 0.6) * core * 2.4;
  float a = clamp(core + halo + ring, 0.0, 1.0);
  if (a < 0.01) discard;
  gl_FragColor = vec4(col * a, 1.0);
}`;

/* ------------------------------- GROUND CONES ------------------------------ */
export const coneVert = /* glsl */ `
attribute float aV;
varying float vV;
void main(){
  vV = aV;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;
export const coneFrag = /* glsl */ `
uniform vec3 uColor;
uniform float uOpacity;
varying float vV;
void main(){
  float a = (0.015 + 0.11 * pow(vV, 4.0)) * uOpacity;
  gl_FragColor = vec4(uColor * a, 1.0);
}`;
