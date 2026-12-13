// ЛАВКА СЛОВ — 3D-набор: рендер, свет, небо, вода, шум, примитивы.
import * as THREE from "/vendor/three.module.min.js";
export { THREE };

export const R = (a, b) => a + Math.random() * (b - a);
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
export function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ s >>> 15, 1 | s);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}
const hash2 = (x, y, s) => { const n = Math.sin(x * 127.1 + y * 311.7 + s * 74.7) * 43758.5453; return n - Math.floor(n); };
export function vnoise(x, y, s = 0) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = hash2(xi, yi, s), b = hash2(xi + 1, yi, s), c = hash2(xi, yi + 1, s), d = hash2(xi + 1, yi + 1, s);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
export function fbm(x, y, oct = 4, s = 0) {
  let a = .5, f = 1, r = 0, n = 0;
  for (let i = 0; i < oct; i++) { r += a * vnoise(x * f, y * f, s + i * 13); n += a; a *= .5; f *= 2; }
  return r / n;
}

/* ---------- материалы ---------- */
const MC = new Map();
export function mat(color, o = {}) {
  const key = o.map ? null : color + JSON.stringify(o);
  let m = key && MC.get(key);
  if (m) return m;
  m = new THREE.MeshStandardMaterial({ color, roughness: o.r ?? .65, metalness: o.m ?? 0 });
  if (o.e !== undefined) { m.emissive = new THREE.Color(o.e); m.emissiveIntensity = o.ei ?? 1; }
  if (o.op !== undefined) { m.transparent = true; m.opacity = o.op; m.depthWrite = o.dw ?? false; }
  if (o.side) m.side = THREE.DoubleSide;
  if (o.flat) m.flatShading = true;
  if (o.map) m.map = o.map;
  if (o.fog === false) m.fog = false;
  if (key) MC.set(key, m);
  return m;
}

/* ---------- геометрия ---------- */
export const GEO = {
  sph: new THREE.SphereGeometry(1, 28, 20),
  box: new THREE.BoxGeometry(1, 1, 1),
};
for (const k in GEO) GEO[k].userData.shared = true;

export function M(geo, material, o = {}) {
  const m = new THREE.Mesh(geo, material);
  if (o.p) m.position.set(o.p[0], o.p[1], o.p[2]);
  if (o.r) m.rotation.set(o.r[0], o.r[1], o.r[2]);
  if (o.s !== undefined) Array.isArray(o.s) ? m.scale.set(o.s[0], o.s[1], o.s[2]) : m.scale.setScalar(o.s);
  m.castShadow = o.cast ?? true;
  m.receiveShadow = o.recv ?? false;
  if (o.to) o.to.add(m);
  return m;
}
export const ball = (m, s, p, to, o) => M(GEO.sph, m, { s, p, to, ...o });
export const box = (m, s, p, to, o) => M(GEO.box, m, { s, p, to, ...o });
export const cyl = (m, rt, rb, h, p, to, o) => M(new THREE.CylinderGeometry(rt, rb, h, o?.seg || 18, 1, !!o?.open), m, { p, to, ...o });
export const cone = (m, r, h, p, to, o) => M(new THREE.ConeGeometry(r, h, o?.seg || 18), m, { p, to, ...o });
export const caps = (m, r, len, p, to, o) => M(new THREE.CapsuleGeometry(r, len, 6, 14), m, { p, to, ...o });
export const torus = (m, r, t, p, to, o) => M(new THREE.TorusGeometry(r, t, 10, o?.seg || 28, o?.arc || Math.PI * 2), m, { p, to, ...o });
export const lathe = (m, pts, p, to, o) =>
  M(new THREE.LatheGeometry(pts.map(a => new THREE.Vector2(a[0], a[1])), o?.seg || 28), m, { p, to, ...o });
export const curve3 = (pts) => new THREE.CatmullRomCurve3(pts.map(a => new THREE.Vector3(a[0], a[1], a[2])));
export const tube = (m, pts, r, p, to, o) =>
  M(new THREE.TubeGeometry(curve3(pts), o?.seg || 24, r, o?.rs || 8, false), m, { p, to, ...o });
export function grp(o = {}, to) {
  const g = new THREE.Group();
  if (o.p) g.position.set(o.p[0], o.p[1], o.p[2]);
  if (o.r) g.rotation.set(o.r[0], o.r[1], o.r[2]);
  if (o.s !== undefined) Array.isArray(o.s) ? g.scale.set(o.s[0], o.s[1], o.s[2]) : g.scale.setScalar(o.s);
  if (to) to.add(g);
  return g;
}
// неровный «булыжник»/крона/облако: сфера, смятая шумом
export function blobGeo(seed = 1, amp = .35, seg = 14, freq = 1.3) {
  const g = new THREE.SphereGeometry(1, seg, Math.round(seg * .7));
  const a = g.attributes.position;
  for (let i = 0; i < a.count; i++) {
    const x = a.getX(i), y = a.getY(i), z = a.getZ(i);
    const k = 1 + (fbm(x * freq + z * .7 + seed, y * freq - z * .5 + seed * 1.7, 3, seed) - .5) * 2 * amp;
    a.setXYZ(i, x * k, y * k, z * k);
  }
  g.computeVertexNormals();
  return g;
}
// сдвиг вершин по дуге: кончик шляпы/хвоста загибается
export function bend(geo, kx = 0, kz = 0) {
  const a = geo.attributes.position;
  for (let i = 0; i < a.count; i++) { const y = a.getY(i); a.setX(i, a.getX(i) + kx * y * y); a.setZ(i, a.getZ(i) + kz * y * y); }
  geo.computeVertexNormals();
  return geo;
}

/* ---------- текстуры ---------- */
function canvasTex(w, h, draw) {
  const c = document.createElement("canvas"); c.width = w; c.height = h;
  draw(c.getContext("2d"), w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
let _dot;
export const dotTex = () => _dot || (_dot = canvasTex(64, 64, (x) => {
  const g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, "rgba(255,255,255,1)"); g.addColorStop(.35, "rgba(255,255,255,.7)"); g.addColorStop(1, "rgba(255,255,255,0)");
  x.fillStyle = g; x.fillRect(0, 0, 64, 64);
}));
export const stripeTex = (c1, c2, n = 7) => canvasTex(8, 256, (x, w, h) => {
  for (let i = 0; i < n; i++) { x.fillStyle = i % 2 ? c2 : c1; x.fillRect(0, i * h / n, w, h / n + 1); }
});
export const pieTex = (cols) => canvasTex(512, 512, (x) => {
  const n = cols.length * 2;
  for (let i = 0; i < n; i++) {
    x.beginPath(); x.moveTo(256, 256); x.arc(256, 256, 256, i / n * Math.PI * 2, (i + 1) / n * Math.PI * 2); x.closePath();
    x.fillStyle = cols[i % cols.length]; x.fill(); x.strokeStyle = "rgba(60,30,0,.55)"; x.lineWidth = 5; x.stroke();
  }
});

/* ---------- частицы ---------- */
export class Particles {
  // o: n, min[3], max[3], vel(i)->[vx,vy,vz], size, color, opacity, add, sway
  constructor(o) {
    this.o = o; const n = o.n;
    this.pos = new Float32Array(n * 3); this.vel = new Float32Array(n * 3); this.ph = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      for (let k = 0; k < 3; k++) this.pos[i * 3 + k] = R(o.min[k], o.max[k]);
      const v = o.vel(i); this.vel.set(v, i * 3); this.ph[i] = R(0, 6.28);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(this.pos, 3));
    this.obj = new THREE.Points(g, new THREE.PointsMaterial({
      size: o.size || .2, map: dotTex(), color: o.color || 0xffffff, transparent: true, opacity: o.opacity ?? 1,
      depthWrite: false, blending: o.add ? THREE.AdditiveBlending : THREE.NormalBlending, fog: o.fog ?? true,
    }));
    this.obj.frustumCulled = false;
  }
  tick(t, dt) {
    const { pos, vel, ph, o } = this, sw = o.sway || 0;
    for (let i = 0, n = o.n; i < n; i++) {
      const j = i * 3;
      pos[j] += (vel[j] + Math.sin(t * 1.3 + ph[i]) * sw) * dt;
      pos[j + 1] += vel[j + 1] * dt;
      pos[j + 2] += (vel[j + 2] + Math.cos(t * 1.1 + ph[i]) * sw) * dt;
      for (let k = 0; k < 3; k++) {
        const a = o.min[k], b = o.max[k];
        if (pos[j + k] < a) pos[j + k] += b - a; else if (pos[j + k] > b) pos[j + k] -= b - a;
      }
    }
    this.obj.geometry.attributes.position.needsUpdate = true;
  }
}

/* ---------- небо ---------- */
function makeSky() {
  const m = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: {
      uTop: { value: new THREE.Color() }, uMid: { value: new THREE.Color() }, uBot: { value: new THREE.Color() },
      uSunDir: { value: new THREE.Vector3(0, 1, 0) }, uSunCol: { value: new THREE.Color() },
      uDisc: { value: 1 }, uGlow: { value: 1 },
    },
    vertexShader: `varying vec3 vDir;
      void main(){ vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`,
    fragmentShader: `varying vec3 vDir;
      uniform vec3 uTop, uMid, uBot, uSunDir, uSunCol; uniform float uDisc, uGlow;
      void main(){
        vec3 d = normalize(vDir); float h = d.y;
        vec3 c = mix(uBot, uMid, smoothstep(-.02, .2, h));
        c = mix(c, uTop, smoothstep(.16, .7, h));
        float s = max(dot(d, uSunDir), 0.);
        c += uSunCol * (pow(s, 6.) * .22 + pow(s, 60.) * .5) * uGlow;
        c = mix(c, uSunCol * 1.6, smoothstep(uDisc - .0006, uDisc, s));
        gl_FragColor = vec4(c, 1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const s = new THREE.Mesh(new THREE.SphereGeometry(900, 32, 20), m);
  s.renderOrder = -10; s.frustumCulled = false;
  return s;
}

/* ---------- вода / лава (плоскость с анимированными нормалями) ---------- */
export function makeWater(o) {
  const col = (c) => ({ value: new THREE.Color(c) });
  const m = new THREE.ShaderMaterial({
    fog: true, transparent: (o.opacity ?? 1) < 1,
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {
      uTime: { value: 0 }, uDeep: col(o.deep), uShallow: col(o.shallow), uSky: col(o.sky), uFoam: col(o.foam || "#ffffff"),
      uSunDir: { value: new THREE.Vector3(...(o.sunDir || [0, 1, 0])).normalize() }, uSunCol: col(o.sunCol || "#ffffff"),
      uFreq: { value: o.freq ?? 1 }, uChop: { value: o.chop ?? 1 }, uSpeed: { value: o.speed ?? 1 },
      uShoreZ: { value: o.shoreZ ?? 1e6 }, uFoamAmt: { value: o.foamAmt ?? 1 }, uEmis: { value: o.emis ?? 0 },
      uOpacity: { value: o.opacity ?? 1 }, uSpec: { value: o.spec ?? 1 },
    }]),
    vertexShader: `varying vec3 vW;
      #include <fog_pars_vertex>
      void main(){
        vec4 wp = modelMatrix * vec4(position, 1.); vW = wp.xyz;
        vec4 mvPosition = viewMatrix * wp; gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: `varying vec3 vW;
      uniform float uTime, uFreq, uChop, uSpeed, uShoreZ, uFoamAmt, uEmis, uOpacity, uSpec;
      uniform vec3 uDeep, uShallow, uSky, uFoam, uSunDir, uSunCol;
      #include <fog_pars_fragment>
      float wv(vec2 p, vec2 d, float f, float s, float ph){ return sin(dot(p, d) * f * uFreq + uTime * s * uSpeed + ph); }
      float hgt(vec2 p){
        float h = wv(p, vec2(.8,.6), .32, 1.0, 0.) * .5;
        h += wv(p, vec2(-.4,.9), .61, 1.3, 1.3) * .28;
        h += wv(p, vec2(.95,-.3), 1.13, 1.8, 2.1) * .14;
        h += wv(p, vec2(.2,1.), 2.3, 2.5, 4.) * .08;
        h += wv(p, vec2(-.7,.4), 4.1, 3.1, 5.) * .04;
        return h;
      }
      void main(){
        vec2 p = vW.xz; float e = .12;
        float h = hgt(p); float att = 1. / (1. + length(cameraPosition - vW) * .012);
        vec3 n = normalize(vec3(-(hgt(p + vec2(e, 0.)) - h) / e * uChop * att, 1., -(hgt(p + vec2(0., e)) - h) / e * uChop * att));
        vec3 v = normalize(cameraPosition - vW);
        float fr = pow(1. - max(dot(n, v), 0.), 3.);
        vec3 c = mix(uDeep, uShallow, clamp(h * .5 + .5, 0., 1.) * .55);
        float sh = smoothstep(uShoreZ - 22., uShoreZ, vW.z);
        c = mix(c, uShallow * 1.15, sh * .75);
        c = mix(c, uSky, fr * .7);
        float sp = pow(max(dot(reflect(-uSunDir, n), v), 0.), 90.);
        c += uSunCol * sp * 1.4 * uSpec;
        float crest = smoothstep(.62, .95, h) * uFoamAmt * .5 * att;
        float band = sin((vW.z - uShoreZ) * 1.5 + uTime * 1.1 * uSpeed + sin(vW.x * .35 + uTime * .3) * 1.6);
        float sf = smoothstep(uShoreZ - 6., uShoreZ - .2, vW.z) * smoothstep(.55, 1., band) * uFoamAmt;
        c = mix(c, uFoam, clamp(crest + sf, 0., 1.));
        c += c * uEmis;
        gl_FragColor = vec4(c, uOpacity);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(o.w || 800, o.d || 500).rotateX(-Math.PI / 2), m);
  mesh.position.set(...(o.p || [0, 0, 0]));
  mesh.userData.tick = (t) => { m.uniforms.uTime.value = t; };
  return mesh;
}

/* ---------- рельеф ---------- */
const _c = new THREE.Color();
export function makeTerrain(o) {
  // o: w,d,sw,sd, cx,cz, hf(x,z)->y, cf(x,y,z,ny,color)
  const g = new THREE.PlaneGeometry(o.w, o.d, o.sw, o.sd).rotateX(-Math.PI / 2);
  const a = g.attributes.position, cx = o.cx || 0, cz = o.cz || 0;
  for (let i = 0; i < a.count; i++) {
    const x = a.getX(i) + cx, z = a.getZ(i) + cz;
    a.setXYZ(i, x, o.hf(x, z), z);
  }
  g.computeVertexNormals();
  const nrm = g.attributes.normal, col = new Float32Array(a.count * 3);
  for (let i = 0; i < a.count; i++) {
    o.cf(a.getX(i), a.getY(i), a.getZ(i), nrm.getY(i), _c);
    col[i * 3] = _c.r; col[i * 3 + 1] = _c.g; col[i * 3 + 2] = _c.b;
  }
  g.setAttribute("color", new THREE.BufferAttribute(col, 3));
  const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: o.rough ?? .95 }));
  m.receiveShadow = true; m.castShadow = !!o.cast;
  return m;
}

/* ---------- сцена: рендер + свет + цикл ---------- */
export class Stage {
  constructor(canvas, o = {}) {
    this.canvas = canvas;
    const r = this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
    r.setPixelRatio(Math.min(window.devicePixelRatio || 1, o.maxDpr || 1.5));
    r.shadowMap.enabled = o.shadows !== false; r.shadowMap.type = THREE.PCFSoftShadowMap;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(o.fov || 40, 1, .1, 2000);
    this.hemi = new THREE.HemisphereLight(0xffffff, 0x888888, 1);
    const s = this.sun = new THREE.DirectionalLight(0xffffff, 2);
    s.castShadow = true; s.shadow.mapSize.set(o.shadowSize || 2048, o.shadowSize || 2048);
    const sc = s.shadow.camera, e = o.shadowExtent || 16;
    sc.left = -e; sc.right = e; sc.top = e; sc.bottom = -e; sc.near = 1; sc.far = 120;
    s.shadow.bias = -.0004; s.shadow.normalBias = .04;
    this.fill = new THREE.DirectionalLight(0xffffff, .5);
    this.sky = makeSky();
    this.scene.add(this.hemi, s, s.target, this.fill, this.fill.target, this.sky);
    this.shadowCenter = new THREE.Vector3(...(o.shadowCenter || [0, 0, 0]));
    this.tickers = new Set(); this.time = 0; this.fps = o.fps || 0; this._acc = 0;
    this._clock = new THREE.Clock();
    window.addEventListener("resize", () => this.resize());
    this.resize();
  }
  resize() {
    const w = this.canvas.clientWidth || window.innerWidth, h = this.canvas.clientHeight || window.innerHeight;
    this.w = w; this.h = h;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
    if (this.onResize) this.onResize();
  }
  // e: sky{top,mid,bot,sunDir,sunCol,disc,glow}, light{dir,col,int}, hemi{sky,ground,int}, fill{col,int}, fog{col,near,far}, exposure
  setEnv(e) {
    const u = this.sky.material.uniforms;
    u.uTop.value.set(e.sky.top); u.uMid.value.set(e.sky.mid); u.uBot.value.set(e.sky.bot);
    u.uSunDir.value.set(...e.sky.sunDir).normalize(); u.uSunCol.value.set(e.sky.sunCol);
    u.uDisc.value = e.sky.disc ?? .9993; u.uGlow.value = e.sky.glow ?? 1;
    this.sun.color.set(e.light.col); this.sun.intensity = e.light.int;
    const d = new THREE.Vector3(...e.light.dir).normalize();
    this.sun.target.position.copy(this.shadowCenter);
    this.sun.position.copy(this.shadowCenter).addScaledVector(d, 60);
    this.hemi.color.set(e.hemi.sky); this.hemi.groundColor.set(e.hemi.ground); this.hemi.intensity = e.hemi.int;
    this.fill.color.set(e.fill?.col || "#ffffff"); this.fill.intensity = e.fill?.int ?? .5;
    this.scene.fog = e.fog ? new THREE.Fog(e.fog.col, e.fog.near, e.fog.far) : null;
    this.renderer.toneMappingExposure = e.exposure ?? 1;
  }
  start() {
    const loop = () => {
      requestAnimationFrame(loop);
      const raw = this._clock.getDelta();
      if (document.hidden) return;
      if (this.fps) { this._acc += raw; if (this._acc < 1 / this.fps) return; this._acc = 0; }
      const dt = Math.min(.05, this.fps ? Math.max(raw, 1 / this.fps) : raw);
      this.time += dt;
      // заполняющий свет всегда светит со стороны камеры
      this.fill.position.copy(this.camera.position); this.fill.position.y += 2;
      this.camera.getWorldDirection(this.fill.target.position).multiplyScalar(20).add(this.camera.position);
      for (const f of this.tickers) f(this.time, dt);
      if (this.update) this.update(this.time, dt);
      this.renderer.render(this.scene, this.camera);
    };
    loop();
  }
}
