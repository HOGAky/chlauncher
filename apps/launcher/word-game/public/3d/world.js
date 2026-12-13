// ЛАВКА СЛОВ — 3D-мир: пять биомов (берег, джунгли, лёд, пустыня, вулкан) + персонаж на переднем плане.
import { THREE, R, clamp, lerp, sstep, rng, fbm, mat, M, ball, box, cyl, cone, caps, torus, tube, grp, blobGeo, dotTex,
  Particles, makeWater, makeTerrain, Stage } from "/3d/kit.js";
import { Actor } from "/3d/chars.js";

const PI = Math.PI, C2 = new THREE.Color();
const shared = (g) => { g.userData.shared = true; return g; };
const BLOBS = [1, 2, 3, 4].map(s => shared(blobGeo(s * 7.3, .32, 14)));
const rock = (m, s, p, to, i = 0, r) => M(BLOBS[i % 4], m, { s, p, r, to, recv: true });
const GOLD = mat("#ffc233", { r: .3, e: "#a86400", ei: .4 });

function frond(L, wd, rise, droop) {
  const geo = new THREE.PlaneGeometry(L, wd, 10, 2).rotateX(-PI / 2).translate(L / 2, 0, 0), a = geo.attributes.position;
  for (let j = 0; j < a.count; j++) {
    const t = a.getX(j) / L, w = Math.pow(Math.sin(PI * Math.min(1, t * .92 + .08)), .6), z = a.getZ(j) * w;
    a.setZ(j, z); a.setY(j, t * rise - t * t * droop - Math.abs(z) * .45);
  }
  geo.computeVertexNormals();
  return shared(geo);
}
const FR = [frond(3, 1, .9, 2.2), frond(3.6, 1.05, 1, 2.6), frond(2.6, .9, .8, 1.8)];
const LEAF = [mat("#2f9a48", { r: .7, side: 1 }), mat("#3fb257", { r: .7, side: 1 }), mat("#237a3a", { r: .7, side: 1 })];

function palm(to, x, y, z, h = 6.5, lean = 1, seed = 1) {
  const g = grp({ p: [x, y, z] }, to), rnd = rng(seed);
  tube(mat("#8a5a34", { r: .9 }), [[0, -.4, 0], [lean * .25, h * .35, 0], [lean * .7, h * .72, 0], [lean, h, 0]], .2, [0, 0, 0], g, { seg: 14 });
  const crown = grp({ p: [lean, h, 0] }, g);
  for (let i = 0; i < 9; i++) M(FR[i % 3], LEAF[i % 2], { to: crown, r: [0, i / 9 * PI * 2 + rnd() * .5, (rnd() - .4) * .35] });
  for (let i = 0; i < 3; i++) ball(mat("#5b3a1e", { r: .8 }), .17, [Math.cos(i * 2.1) * .22, -.15, Math.sin(i * 2.1) * .22], crown);
  return crown;
}
function fern(to, x, y, z, s = 1, m = LEAF[0]) {
  const g = grp({ p: [x, y, z], s }, to);
  for (let i = 0; i < 8; i++) M(FR[i % 3], m, { to: g, r: [0, i / 8 * PI * 2 + i * .3, .55 + (i % 3) * .12], s: .6 });
  return g;
}
function tree(to, x, y, z, h, s, seed, cols) {
  const g = grp({ p: [x, y, z] }, to), rnd = rng(seed);
  cyl(mat("#5b4028", { r: .9 }), .28 * s, .5 * s, h, [0, h / 2, 0], g, { seg: 10 });
  for (let i = 0; i < 6; i++) {
    const a = i * 1.1 + rnd(), r = (i ? 1.6 : 0) * s;
    M(BLOBS[i % 4], mat(cols[i % cols.length], { r: .85 }), {
      to: g, s: [(2.2 + rnd()) * s, (1.6 + rnd() * .8) * s, (2.2 + rnd()) * s], p: [Math.cos(a) * r, h + (rnd() - .2) * 1.6 * s, Math.sin(a) * r],
    });
  }
  return g;
}
function clouds(W, g, n, col, o = {}) {
  const m = mat(col, { r: 1, e: col, ei: o.ei ?? .25, fog: false }), rnd = rng(o.seed || 3), list = [];
  for (let i = 0; i < n; i++) {
    const c = grp({ p: [lerp(-280, 280, rnd()), lerp(o.y0 ?? 30, o.y1 ?? 70, rnd()), lerp(-340, -190, rnd())], s: .7 + rnd() * .8 }, g);
    const k = 4 + Math.floor(rnd() * 4);
    for (let j = 0; j < k; j++) ball(m, [7 + rnd() * 6, 3.4 + rnd() * 3, 5 + rnd() * 3], [(j - k / 2) * 7 + rnd() * 3, rnd() * 2.5 + (j % 2) * 1.6, rnd() * 4], c, { cast: false });
    c.userData.v = .5 + rnd() * .8; list.push(c);
  }
  W.tick((t, dt) => { for (const c of list) { c.position.x += c.userData.v * dt; if (c.position.x > 320) c.position.x = -320; } });
}
function stars(g, n, col = "#ffffff", size = 4.5) {
  const pos = new Float32Array(n * 3), rnd = rng(11);
  for (let i = 0; i < n; i++) pos.set([lerp(-640, 640, rnd()), lerp(30, 380, rnd()), -820], i * 3);
  const geo = new THREE.BufferGeometry(); geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  const p = new THREE.Points(geo, new THREE.PointsMaterial({ size, map: dotTex(), color: col, transparent: true, depthWrite: false, fog: false, opacity: .9 }));
  p.frustumCulled = false; g.add(p);
}
function chest(to, p, ry) {
  const g = grp({ p, r: [0, ry, 0] }, to), wood = mat("#6b3f1d", { r: .8 }), iron = mat("#3a3a44", { r: .5 }), rnd = rng(5);
  box(wood, [1.3, .6, .8], [0, .3, 0], g, { recv: true });
  for (const x of [-.45, .45]) box(iron, [.1, .62, .82], [x, .3, 0], g);
  const lid = grp({ p: [0, .6, -.4], r: [-1.15, 0, 0] }, g);
  box(wood, [1.3, .2, .8], [0, .1, .4], lid);
  for (const x of [-.45, .45]) box(iron, [.1, .22, .82], [x, .1, .4], lid);
  ball(GOLD, [.56, .24, .32], [0, .6, 0], g);
  for (let i = 0; i < 16; i++) {
    const out = i > 8;
    cyl(GOLD, .085, .085, .025, [(rnd() - .5) * (out ? 2.4 : .9), out ? .015 : .72 + rnd() * .1, out ? .55 + rnd() * .7 : (rnd() - .5) * .4], g,
      { r: [out ? 0 : rnd(), rnd(), out ? 0 : rnd()], seg: 12 });
  }
  for (const [c, x] of [["#38bdf8", -.2], ["#ef4444", .12], ["#a855f7", .3]]) ball(mat(c, { r: .15, e: c, ei: .6 }), .07, [x, .82, .12], g);
  return g;
}

const BIOMES = {};

/* ================= ЛЕТНИЙ БЕРЕГ ================= */
BIOMES.summer = (W, g) => {
  const shore = (x) => -5 + Math.sin(x * .11) * 1.6 + Math.sin(x * .29 + 1) * .6;
  const hf = (x, z) => {
    const d = z - shore(x);
    let y = d >= 5 ? 0 : d >= 0 ? -.4 * (1 - d / 5) ** 2 : Math.max(-7, -.4 + d * .14);
    y += Math.exp(-(((x + 34) / 15) ** 2 + ((z + 16) / 13) ** 2)) * (7 + fbm(x * .15, z * .15, 3, 2) * 5);
    y += Math.exp(-(((x - 36) / 10) ** 2 + ((z + 10) / 9) ** 2)) * (5 + fbm(x * .2, z * .2, 3, 5) * 4);
    y += Math.exp(-(((x + 90) / 30) ** 2 + ((z + 190) / 14) ** 2)) * 26 * (.6 + fbm(x * .05, z * .05, 3, 9));
    y += Math.exp(-(((x - 120) / 24) ** 2 + ((z + 210) / 12) ** 2)) * 20;
    if (d > 5) y += (fbm(x * .6, z * .6, 2, 1) - .5) * .06 * sstep(5, 9, d);
    return y;
  };
  g.add(makeTerrain({ w: 420, d: 260, sw: 210, sd: 130, cz: -112, hf, cf: (x, y, z, ny, c) => {
    c.set("#f3d79a").lerp(C2.set("#e2b872"), fbm(x * .4, z * .4, 3, 4));
    if (y < -.03) c.lerp(C2.set("#c79a5b"), sstep(-.03, -.4, y) * .8);
    if (y > 1) c.lerp(C2.set("#5fae4a"), sstep(1, 2.6, y));
    if (ny < .84 && y > .6) c.lerp(C2.set("#8a7a66"), sstep(.84, .62, ny));
  } }));
  W.water(g, { w: 1700, d: 720, p: [0, -.3, -340], deep: "#0a5f93", shallow: "#3fc0de", sky: "#c4e9f8", sunDir: [.45, .33, -.83],
    sunCol: "#fff3c4", shoreZ: -4.6, chop: .55 });
  clouds(W, g, 9, "#ffffff");
  const crowns = [palm(g, -9.5, 0, -1.2, 6.6, 1.3, 1), palm(g, -12.5, hf(-12.5, -5), -5, 8, -1, 2), palm(g, 11.5, 0, -1.8, 7, -1.5, 3),
    palm(g, -27, hf(-27, -13) - .3, -13, 8, 1.2, 4), palm(g, -33, hf(-33, -17) - .3, -17, 9, -1, 5), palm(g, 34, hf(34, -10) - .3, -10, 7, 1, 6)];
  W.tick((t) => crowns.forEach((c, i) => { c.rotation.z = Math.sin(t * .8 + i) * .045; c.rotation.x = Math.sin(t * .6 + i * 2) * .035; }));
  const rm = mat("#8a7a66", { r: .9 }), rm2 = mat("#6f6252", { r: .9 });
  rock(rm, [1.7, 1.2, 1.4], [10.2, .3, -3.2], g, 0); rock(rm2, [1, .7, .9], [8.6, .15, -2.3], g, 1); rock(rm, [2.6, 1.8, 2], [14, .5, -5], g, 2);
  rock(rm2, [1.4, .9, 1.1], [-13.8, .2, -1.6], g, 3); rock(rm, [.7, .45, .6], [1.5, .1, 1.2], g, 1);
  chest(g, [4.3, 0, 2.2], -.5).scale.setScalar(.8);
  for (const [x, z, c] of [[-1.6, 2.4, "#ffb4a2"], [2.2, 4.6, "#fff1e6"], [6.5, 4.2, "#ffd6a5"]]) ball(mat(c, { r: .4 }), [.13, .07, .11], [x, .04, z], g);
  const bt = grp({ p: [9, -.2, -95], s: 1.7, r: [0, .4, 0] }, g), sail = mat("#fdfdfd", { r: .8, side: 1, fog: false });
  ball(mat("#7a4a22", { r: .8 }), [2.3, .7, .8], [0, 0, 0], bt); cyl(mat("#5b3416", { r: .8 }), .06, .06, 4.2, [0, 2.3, 0], bt);
  const tri = (pts) => { const s = new THREE.Shape(); s.moveTo(pts[0], pts[1]); s.lineTo(pts[2], pts[3]); s.lineTo(pts[4], pts[5]); return new THREE.ShapeGeometry(s); };
  M(tri([.1, .7, .1, 4.2, 2.1, .7]), sail, { to: bt }); M(tri([-.1, .9, -.1, 3.6, -1.7, .9]), sail, { to: bt });
  W.tick((t) => { bt.rotation.z = Math.sin(t * .9) * .06; bt.position.y = -.2 + Math.sin(t * 1.3) * .12; bt.position.x = 9 + Math.sin(t * .05) * 30; });
  const gm = mat("#ffffff", { r: .7, fog: false }), gulls = [];
  for (let i = 0; i < 5; i++) {
    const b = grp({ p: [R(-40, 40), R(7, 13), R(-44, -20)], s: R(.28, .5) }, g);
    ball(gm, [.5, .14, .16], [0, 0, 0], b, { cast: false });
    b.userData.w = [-1, 1].map(s => { const w = grp({}, b); box(gm, [.32, .03, .95], [0, 0, s * .48], w, { cast: false }); return w; });
    b.userData.v = R(2.5, 4.5) * (i % 2 ? 1 : -1); gulls.push(b);
  }
  W.tick((t, dt) => gulls.forEach((b, i) => {
    b.position.x += b.userData.v * dt; if (Math.abs(b.position.x) > 46) b.position.x = -Math.sign(b.userData.v) * 46;
    b.position.y += Math.sin(t * .7 + i) * dt * .3;
    const f = Math.sin(t * 6 + i * 2) * .6; b.userData.w[0].rotation.x = f; b.userData.w[1].rotation.x = -f;
  }));
  return {
    sky: { top: "#1763c7", mid: "#56b0ee", bot: "#d7f1fc", sunDir: [.45, .33, -.83], sunCol: "#fff3c4" },
    light: { dir: [.45, .85, .5], col: "#fff4dc", int: 2.7 }, hemi: { sky: "#cfe9ff", ground: "#e8c98a", int: 1.15 },
    fill: { col: "#fff1dd", int: .45 }, fog: { col: "#d3eefa", near: 90, far: 950 }, exposure: 1,
  };
};

/* ================= ДЖУНГЛИ ================= */
BIOMES.jungle = (W, g) => {
  const hf = (x, z) => sstep(-5, -30, z) * fbm(x * .06, z * .06, 3, 2) * 5 + sstep(-40, -120, z) * 16 * fbm(x * .03, z * .03, 3, 6)
    + sstep(9, 30, Math.abs(x)) * fbm(x * .1, z * .1, 2, 3) * 3 + (fbm(x * .5, z * .5, 2, 1) - .5) * .08;
  g.add(makeTerrain({ w: 300, d: 200, sw: 150, sd: 100, cz: -82, hf, cf: (x, y, z, ny, c) => {
    c.set("#3f8f3a").lerp(C2.set("#2a6a2c"), fbm(x * .3, z * .3, 3, 4));
    c.lerp(C2.set("#8a6a42"), sstep(3.2, 1.2, Math.abs(x + Math.sin(z * .25) * 1.5)) * sstep(-26, -8, z) * .8);
    if (ny < .8) c.lerp(C2.set("#5a5244"), sstep(.8, .6, ny));
  } }));
  const G1 = ["#2f8f3e", "#3da84a", "#226e34"], G2 = ["#1f6a3a", "#2c8a46", "#3a9a3a"], rnd = rng(21);
  for (const [x, z, h, s] of [[-12, -3, 9, 1.5], [-8.5, -10, 8, 1.2], [12.5, -4, 10, 1.6], [9, -12, 8, 1.2], [-16, -14, 11, 1.7], [17, -15, 11, 1.6],
    [-5, -22, 9, 1.3], [6.5, -24, 9, 1.3]]) tree(g, x, hf(x, z) - .3, z, h, s, x * 3 + z, G1);
  for (let i = 0; i < 34; i++) {
    const x = lerp(-70, 70, rnd()), z = lerp(-95, -28, rnd());
    if (Math.abs(x - 2) < 12 && z > -50) continue;
    tree(g, x, hf(x, z) - .3, z, 8 + rnd() * 7, 1.3 + rnd(), i, G2);
  }
  // руины храма
  const st = mat("#8f917f", { r: .95 }), st2 = mat("#74766a", { r: .95 }), moss = mat("#4f8a3a", { r: 1 });
  const T = grp({ p: [2, hf(2, -40) - .5, -40] }, g);
  for (let i = 0; i < 5; i++) {
    box(i % 2 ? st2 : st, [16 - i * 3, 2, 16 - i * 3], [0, 1 + i * 2, 0], T, { recv: true });
    box(moss, [16.2 - i * 3, .15, 16.2 - i * 3], [0, 2.05 + i * 2, 0], T, { cast: false });
  }
  box(st2, [3, 2.6, 3], [0, 11.3, 0], T); box(mat("#1c1f18", { r: 1 }), [1.2, 1.8, .2], [0, 10.9, 1.52], T, { cast: false });
  box(st, [2.6, .5, 10], [0, 4.6, 6.5], T, { r: [.77, 0, 0] });
  for (const [x, z, h, tilt] of [[-7, -7, 4.2, 0], [7.2, -8.5, 2.4, .12], [-4.2, -15, 5, -.05], [5, -16, 5, 0]]) {
    const p = grp({ p: [x, hf(x, z), z], r: [0, 0, tilt] }, g);
    cyl(st, .55, .62, h, [0, h / 2, 0], p, { seg: 12, recv: true }); box(st2, [1.5, .35, 1.5], [0, h + .17, 0], p); box(st2, [1.6, .3, 1.6], [0, .15, 0], p);
    ball(moss, [.62, .3, .62], [0, h + .4, 0], p, { cast: false });
  }
  rock(st2, [1.2, .5, .9], [8.8, .15, -7.6], g, 2, [0, .6, .3]);
  // лианы и листья на переднем плане
  const vm = mat("#2c7a3a", { r: .8 });
  for (const [x, z, y] of [[-3.2, 5, 3.6], [-1.2, 4.5, 4.6], [2.6, 5.2, 4.3], [4.4, 4.6, 3.3], [-7, 0, 5], [7.5, -1, 5.5], [0.8, 2, 6.2]]) {
    const v = grp({ p: [x, 9, z] }, g);
    tube(vm, [[0, 0, 0], [.25, (y - 9) * .35, .1], [-.2, (y - 9) * .7, 0], [.1, y - 9, .1]], .045, [0, 0, 0], v, { seg: 12, rs: 6 });
    for (let i = 1; i < 6; i++) ball(LEAF[i % 3], [.2, .05, .1], [Math.sin(i * 2) * .22, (y - 9) * i / 6, .05], v, { r: [0, i, .5], cast: false });
    W.tick((t) => { v.rotation.z = Math.sin(t * .7 + x) * .05; v.rotation.x = Math.sin(t * .5 + x * 2) * .03; });
  }
  for (const [x, z, s] of [[6.2, 5.2, 1.5], [-9.5, 1, 1.7], [9.5, 0, 1.6], [-11.5, -6, 2], [3.5, -4.5, 1.1], [-3.5, -8, 1.3], [13, -8, 2], [1, 5.6, 1.1]])
    fern(g, x, hf(x, z), z, s, LEAF[Math.abs(Math.round(x)) % 3]);
  palm(g, -15, hf(-15, -8), -8, 8, 1.2, 7); palm(g, 15.5, hf(15.5, -9), -9, 9, -1.2, 8);
  for (const [x, z, c] of [[-2.5, 2.2, "#ff5a8a"], [2.8, 1.2, "#ffd23f"], [5.2, -2, "#ff8a3c"], [-6, -3, "#c084fc"]]) {
    cyl(LEAF[2], .025, .025, .5, [x, .25, z], g, { seg: 6 }); ball(mat(c, { r: .5, e: c, ei: .25 }), [.16, .1, .16], [x, .52, z], g);
  }
  const ray = new THREE.MeshBasicMaterial({ color: "#fff6b0", transparent: true, opacity: .075, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false });
  for (const [x, z, r] of [[-6, -12, .28], [1, -16, .2], [8, -10, .32], [-12, -22, .25]])
    M(new THREE.ConeGeometry(3.5, 34, 18, 1, true), ray, { to: g, p: [x + 4, 14, z], r: [0, 0, r], cast: false });
  const ff = new Particles({ n: 46, min: [-13, .4, -16], max: [13, 5, 7], vel: () => [R(-.25, .25), R(-.1, .1), R(-.2, .2)], sway: .55, size: .17, color: "#fde047", add: true, fog: false });
  g.add(ff.obj); W.tick((t, dt) => { ff.tick(t, dt); ff.obj.material.opacity = .65 + Math.sin(t * 3) * .3; });
  return {
    sky: { top: "#3f9a5c", mid: "#a6e09a", bot: "#e6f8c8", sunDir: [.25, .5, -.83], sunCol: "#fff6c4", glow: .7 },
    light: { dir: [.3, .9, .35], col: "#fff2c4", int: 2.3 }, hemi: { sky: "#d2f7c4", ground: "#3f6a34", int: 1 },
    fill: { col: "#f1ffe0", int: .5 }, fog: { col: "#a9d8a0", near: 16, far: 125 }, exposure: 1,
  };
};

/* ================= ЛЕДЯНЫЕ ВЕРШИНЫ ================= */
BIOMES.ice = (W, g) => {
  const hf = (x, z) => {
    const d = z + 24 + Math.sin(x * .08) * 4;
    let y = d > 4 ? 0 : d > 0 ? -.7 * (1 - d / 4) ** 2 : Math.max(-5, -.7 + d * .2);
    y += sstep(-92, -150, z) * (8 + Math.pow(fbm(x * .022, z * .022, 5, 3), 1.4) * 48);
    y += sstep(34, 70, Math.abs(x)) * sstep(-10, -50, z) * (5 + fbm(x * .04, z * .04, 4, 8) * 24);
    if (d > 4) y += fbm(x * .18, z * .18, 3, 1) * .5 * sstep(4, 10, d) * sstep(4, -6, z) + sstep(7, 16, Math.abs(x)) * fbm(x * .1, z * .1, 2, 5) * 1.4;
    return y;
  };
  g.add(makeTerrain({ w: 420, d: 260, sw: 210, sd: 130, cz: -112, hf, rough: .8, cf: (x, y, z, ny, c) => {
    c.set("#f4fbff").lerp(C2.set("#cfe6f5"), fbm(x * .2, z * .2, 3, 4) * .7);
    if (ny < .86) c.lerp(C2.set("#9cc4e0"), sstep(.86, .7, ny));
    if (ny < .62 && y > 6) c.lerp(C2.set("#51667f"), sstep(.62, .45, ny));
    if (y < -.2) c.lerp(C2.set("#8fd0e8"), sstep(-.2, -.8, y));
  } }));
  W.water(g, { w: 900, d: 400, p: [0, -.5, -170], deep: "#0b3a66", shallow: "#49a9cc", sky: "#8fd8ea", sunDir: [-.4, .35, -.85], sunCol: "#dff3ff",
    shoreZ: -23, chop: .3, speed: .6, foamAmt: .5 });
  const ice = mat("#a9e6ff", { r: .15, e: "#3aa7d6", ei: .4, op: .9, dw: true }), snow = mat("#f6fbff", { r: .8 }), rnd = rng(31);
  const floes = [];
  for (let i = 0; i < 16; i++) floes.push(M(BLOBS[i % 4], snow, { to: g, s: [2 + rnd() * 3, .28, 1.6 + rnd() * 2.4], p: [lerp(-40, 40, rnd()), -.42, lerp(-80, -30, rnd())], recv: true }));
  for (const [x, z, s] of [[-18, -52, 5], [14, -66, 7], [34, -48, 4], [-40, -75, 8]]) {
    const b = grp({ p: [x, -.6, z], s }, g);
    cone(ice, 1.2, 2.6, [0, 1.2, 0], b, { seg: 5 }); cone(ice, .8, 1.7, [.9, .7, .2], b, { seg: 5 }); cone(snow, .7, 1.2, [-.8, .5, -.2], b, { seg: 5 });
    floes.push(b);
  }
  W.tick((t) => floes.forEach((f, i) => { f.position.y = (f.scale.y > 1 ? -.6 : -.42) + Math.sin(t * .9 + i) * .05; }));
  for (const [x, z, s, n] of [[-10.5, -3, 1, 5], [11.5, -8, 1.3, 6], [-15, -10, 1.6, 5], [2.5, -12, .7, 4]]) {
    const c = grp({ p: [x, hf(x, z) - .1, z], s }, g);
    for (let i = 0; i < n; i++) cone(ice, .32 + rnd() * .25, 1.6 + rnd() * 2.2, [Math.cos(i * 2.4) * .5 * (i ? 1 : 0), .8 + rnd() * .5, Math.sin(i * 2.4) * .5], c,
      { seg: 6, r: [(rnd() - .5) * .5, rnd(), (rnd() - .5) * .5] });
  }
  const pine = (x, z, s) => {
    const p = grp({ p: [x, hf(x, z), z], s }, g), gm = mat("#1f5a3f", { r: .9 });
    cyl(mat("#4a3423", { r: .9 }), .16, .2, 1, [0, .5, 0], p, { seg: 8 });
    for (let i = 0; i < 4; i++) {
      cone(gm, 1.3 - i * .27, 1.5, [0, 1.5 + i * .85, 0], p, { seg: 10 });
      cone(snow, (1.3 - i * .27) * .72, .8, [0, 1.95 + i * .85, 0], p, { seg: 10, cast: false });
    }
  };
  for (const [x, z, s] of [[-13, -1.5, 1.5], [-16.5, -6, 1.9], [-11, -8, 1.2], [13.5, -3, 1.6], [17, -9, 2], [9.8, -12.5, 1.1], [-21, -13, 2.2], [22, -15, 2.3]]) pine(x, z, s);
  const ig = grp({ p: [6.8, 0, -7.5], r: [0, -.5, 0] }, g);
  M(new THREE.SphereGeometry(2.3, 24, 12, 0, PI * 2, 0, PI / 2), snow, { to: ig, recv: true });
  M(new THREE.CylinderGeometry(.85, .85, 1.6, 16, 1, false, 0, PI), snow, { to: ig, p: [0, 0, 2.2], r: [PI / 2, 0, PI / 2] });
  ball(mat("#17212e", { r: 1 }), [.62, .7, .1], [0, .1, 3.01], ig, { cast: false });
  const sm = grp({ p: [4.6, 0, 1.6], r: [0, -.5, 0] }, g), coal = mat("#1d1d24", { r: .6 });
  ball(snow, .55, [0, .5, 0], sm); ball(snow, .4, [0, 1.25, 0], sm); ball(snow, .28, [0, 1.82, 0], sm);
  cone(mat("#ff8a1a", { r: .5 }), .06, .3, [0, 1.82, .38], sm, { r: [PI / 2, 0, 0], seg: 8 });
  for (const s of [-1, 1]) {
    ball(coal, .04, [s * .1, 1.9, .25], sm);
    cyl(mat("#5b3a1e", { r: .9 }), .025, .025, .7, [s * .6, 1.35, 0], sm, { r: [0, 0, s * -1.1], seg: 6 });
  }
  cyl(mat("#b91c1c", { r: .7 }), .2, .26, .3, [0, 2.18, 0], sm); torus(mat("#2563eb", { r: .8 }), .27, .07, [0, 1.58, 0], sm, { r: [PI / 2, 0, 0] });
  stars(g, 320, "#eaf6ff");
  // северное сияние
  const am = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, fog: false, uniforms: { uTime: { value: 0 } },
    vertexShader: `uniform float uTime; varying vec2 vUv;
      void main(){ vUv = uv; vec3 p = position; p.z += sin(p.x * .02 + uTime * .25) * 22. + sin(p.x * .05 - uTime * .4) * 8.;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.); }`,
    fragmentShader: `uniform float uTime; varying vec2 vUv;
      void main(){ float b = .55 + .45 * sin(vUv.x * 46. + uTime * .7 + sin(vUv.x * 9. - uTime * .3) * 3.);
        float a = pow(1. - vUv.y, 1.6) * smoothstep(0., .12, vUv.y) * b * smoothstep(0., .1, vUv.x) * smoothstep(1., .9, vUv.x);
        vec3 c = mix(vec3(.15, 1., .55), vec3(.3, .55, 1.), vUv.y * 1.2 + sin(vUv.x * 6. + uTime * .2) * .25);
        gl_FragColor = vec4(c * a * .95, a); }`,
  });
  for (const [x, y, z, w, h] of [[-90, 150, -620, 760, 190], [130, 190, -700, 700, 170]]) M(new THREE.PlaneGeometry(w, h, 60, 1), am, { to: g, p: [x, y, z], cast: false });
  W.tick((t) => { am.uniforms.uTime.value = t; });
  const sn = new Particles({ n: 420, min: [-17, 0, -16], max: [17, 12, 10], vel: () => [R(-.3, .3), -R(.6, 1.5), R(-.1, .1)], sway: .45, size: .13, color: "#ffffff", opacity: .9 });
  g.add(sn.obj); W.tick((t, dt) => sn.tick(t, dt));
  return {
    sky: { top: "#040a22", mid: "#12386a", bot: "#74c2dc", sunDir: [-.42, .3, -.86], sunCol: "#eaf6ff", disc: .9982, glow: .55 },
    light: { dir: [-.4, .8, .5], col: "#d4e9ff", int: 2.1 }, hemi: { sky: "#a9d4ff", ground: "#e6f4ff", int: 1.15 },
    fill: { col: "#eaf4ff", int: .55 }, fog: { col: "#7cc0da", near: 70, far: 620 }, exposure: 1,
  };
};

/* ================= ПУСТЫНЯ ================= */
BIOMES.desert = (W, g) => {
  const hf = (x, z) => sstep(-4, -45, z) * (1 - Math.abs(2 * fbm(x * .035 + z * .012, z * .05, 3, 2) - 1)) * 10
    + sstep(9, 28, Math.abs(x)) * fbm(x * .08, z * .08, 2, 3) * 2.6 + Math.sin(x * 2.2 + Math.sin(z * .7) * 2) * .025 * sstep(1, 6, Math.abs(x + 2));
  g.add(makeTerrain({ w: 520, d: 300, sw: 240, sd: 140, cz: -132, hf, cf: (x, y, z, ny, c) => {
    c.set("#f0b262").lerp(C2.set("#ffd58a"), clamp(y * .11 + fbm(x * .3, z * .3, 2, 4) * .5, 0, 1));
    if (ny < .93) c.lerp(C2.set("#cf8440"), sstep(.93, .75, ny));
  } }));
  const py = mat("#e2a85c", { r: .95, flat: true });
  for (const [x, z, r, h] of [[-38, -150, 30, 36], [26, -185, 40, 48], [78, -140, 20, 24]]) cone(py, r, h, [x, h / 2 + 2, z], g, { seg: 4, r: [0, PI / 4 + .2, 0] });
  const mesa = mat("#b5552e", { r: .95 }), mesa2 = mat("#d9783e", { r: .95 });
  for (const [x, z, s] of [[-95, -120, 1.2], [120, -170, 1.6], [-150, -200, 2]]) {
    const m = grp({ p: [x, 0, z], s }, g);
    cyl(mesa, 11, 14, 14, [0, 7, 0], m, { seg: 9 }); cyl(mesa2, 11.3, 11.3, 2.2, [0, 12, 0], m, { seg: 9 }); cyl(mesa, 6, 8, 7, [10, 3.5, 6], m, { seg: 7 });
  }
  const cm = mat("#3f8f4f", { r: .75 });
  const cactus = (x, z, s, ry = 0) => {
    const c = grp({ p: [x, hf(x, z), z], s, r: [0, ry, 0] }, g);
    caps(cm, .34, 2.2, [0, 1.35, 0], c);
    for (const [k, y, h] of [[-1, 1.2, .9], [1, 1.7, .7]]) {
      caps(cm, .2, .5, [k * .55, y, 0], c, { r: [0, 0, PI / 2] });
      caps(cm, .2, h, [k * .85, y + h / 2 + .1, 0], c);
    }
    ball(mat("#ff7ab8", { r: .5 }), .12, [0, 2.82, 0], c);
  };
  cactus(-10.5, -3.5, 1.25); cactus(9.5, -7, 1.5, .8); cactus(14, -1.5, 1, 2); cactus(-17, -13, 1.9, 1.2); cactus(21, -17, 2.1); cactus(-4, -14, 1.1, .5);
  const rm = mat("#c98a55", { r: .95 }), rm2 = mat("#a86a3c", { r: .95 });
  rock(rm, [1.6, 1, 1.3], [7.2, .3, -2.4], g, 0); rock(rm2, [.9, .6, .8], [5.8, .2, -1.4], g, 1); rock(rm, [2.4, 1.5, 1.8], [-14, .4, -6], g, 2);
  rock(rm2, [.6, .4, .5], [-1.5, .12, 1.5], g, 3);
  const bone = mat("#f3ead6", { r: .7 }), sk = grp({ p: [4.6, 0, 2.2], r: [0, -.7, 0] }, g);
  for (let i = 0; i < 5; i++) torus(bone, .5 - i * .04, .045, [i * .32 - .2, 0, 0], sk, { arc: PI, r: [0, PI / 2, 0], seg: 14 });
  ball(bone, [.3, .26, .36], [-.85, .26, 0], sk); ball(bone, [.2, .12, .26], [-1.02, .14, 0], sk);
  for (const s of [-1, 1]) ball(mat("#2a2018", { r: 1 }), .07, [-1.05, .3, s * .15], sk, { cast: false });
  const crowns = [palm(g, 17, hf(17, -22) - .2, -22, 8, -1.2, 9), palm(g, 20.5, hf(20.5, -24) - .2, -24, 7, 1, 10), palm(g, -24, hf(-24, -26) - .2, -26, 8, 1.2, 11)];
  W.tick((t) => crowns.forEach((c, i) => { c.rotation.z = Math.sin(t * .8 + i) * .04; }));
  clouds(W, g, 4, "#fff1d6", { y0: 60, y1: 90, ei: .3 });
  const du = new Particles({ n: 70, min: [-22, .1, -14], max: [22, 3.2, 8], vel: () => [R(1.2, 3), R(-.05, .1), R(-.1, .1)], sway: .3, size: .55, color: "#f8dca6", opacity: .22 });
  g.add(du.obj); W.tick((t, dt) => du.tick(t, dt));
  return {
    sky: { top: "#2f73c0", mid: "#f6bd72", bot: "#ffe6b0", sunDir: [-.36, .2, -.91], sunCol: "#fff0c0", disc: .9972, glow: 1.5 },
    light: { dir: [-.35, .8, .5], col: "#ffe6b8", int: 2.9 }, hemi: { sky: "#ffeccb", ground: "#e0a257", int: 1.05 },
    fill: { col: "#fff0d8", int: .45 }, fog: { col: "#fbdca4", near: 70, far: 560 }, exposure: 1,
  };
};

/* ================= ВУЛКАН ================= */
BIOMES.volcano = (W, g) => {
  const river = (z) => 3 + Math.sin(z * .15) * 4;
  const hf = (x, z) => {
    const d = Math.hypot(x - 8, z + 95);
    let y = Math.min(Math.max(0, 50 - d * .95), 35 + d * .95) * (.78 + fbm(x * .07, z * .07, 3, 1) * .45);
    y += sstep(-3, -22, z) * fbm(x * .14, z * .14, 3, 4) * 2.4 + sstep(10, 30, Math.abs(x)) * fbm(x * .06, z * .06, 3, 7) * 7;
    const ch = sstep(4.6, 2.2, Math.abs(x - river(z))) * sstep(-4.5, -8, z) * sstep(-52, -40, z);
    y = lerp(y, -1.4, ch);
    y = lerp(y, -1.6, sstep(.25, .5, Math.exp(-(((x - 17) / 6) ** 2 + ((z + 15) / 5) ** 2))));
    return y + (fbm(x * .7, z * .7, 2, 2) - .5) * .12 * sstep(2, 5, Math.abs(x - river(z)));
  };
  g.add(makeTerrain({ w: 420, d: 260, sw: 210, sd: 130, cz: -112, hf, cf: (x, y, z, ny, c) => {
    c.set("#2c2426").lerp(C2.set("#43302e"), fbm(x * .3, z * .3, 3, 4));
    if (y < -.1) c.lerp(C2.set("#8a2a0c"), sstep(-.1, -.7, y));
    if (y > 30) c.lerp(C2.set("#5c1c10"), sstep(30, 44, y));
    if (ny < .8) c.lerp(C2.set("#1b1618"), sstep(.8, .6, ny) * .7);
  } }));
  W.water(g, { w: 500, d: 300, p: [0, -.55, -120], deep: "#9a1500", shallow: "#ff7a0a", sky: "#ffb347", foam: "#ffe9a0", sunDir: [0, 1, 0], sunCol: "#ffd27a",
    chop: .7, speed: .3, freq: 1.7, spec: 0, foamAmt: .9, emis: .9 });
  const lv = new THREE.MeshBasicMaterial({ color: "#ff7a1a" }), lv2 = new THREE.MeshBasicMaterial({ color: "#ffb347" });
  [1.05, 1.5, 1.95, 2.45].forEach((a, i) => {
    const pts = [];
    for (let r = 5; r <= 44; r += 4.5) {
      const aa = a + Math.sin(r * .2 + i) * .09, x = 8 + Math.cos(aa) * r, z = -95 + Math.sin(aa) * r;
      pts.push([x, hf(x, z) + .25, z]);
    }
    tube(i % 2 ? lv2 : lv, pts, 1 - i * .12, [0, 0, 0], g, { seg: 40, rs: 6, cast: false });
  });
  const top = hf(8, -95) + 4, dot = dotTex();
  const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: dot, color: "#ff6a1a", transparent: true, opacity: .85, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
  glow.position.set(8, top + 4, -95); glow.scale.setScalar(46); g.add(glow);
  const smoke = [];
  for (let i = 0; i < 16; i++) {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: dot, color: i % 3 ? "#3a2c2c" : "#5a3a30", transparent: true, depthWrite: false, fog: false }));
    s.userData.a = i / 16; g.add(s); smoke.push(s);
  }
  W.tick((t, dt) => {
    glow.material.opacity = .7 + Math.sin(t * 3.1) * .12 + Math.sin(t * 7.3) * .05;
    for (const s of smoke) {
      const a = s.userData.a = (s.userData.a + dt * .045) % 1;
      s.position.set(8 + a * 46 + Math.sin(a * 9 + t * .2) * 3, top + a * 62, -95 - a * 20);
      s.scale.setScalar(14 + a * 46); s.material.opacity = Math.sin(a * PI) * .6;
    }
  });
  const dk = mat("#1d1719", { r: .95, flat: true }), dk2 = mat("#2a2022", { r: .95, flat: true }), rnd = rng(41);
  for (const [x, z, s] of [[-11, -3, 1.3], [-14.5, -8, 2.2], [12, -5.5, 1.7], [9.2, -2, .8], [-8.5, -12, 1.2], [15.5, -22, 3], [-19, -18, 3.2], [-3.5, -17, 1.4]])
    cone(rnd() > .5 ? dk : dk2, .9 * s, 3.2 * s, [x, hf(x, z) + 1.4 * s, z], g, { seg: 5, r: [(rnd() - .5) * .3, rnd() * 3, (rnd() - .5) * .3] });
  rock(mat("#2a2022", { r: .95 }), [1.3, .7, 1], [6.5, .2, .8], g, 1); rock(mat("#1d1719", { r: .95 }), [.8, .5, .7], [-2, .15, 2.2], g, 2);
  const wd = mat("#231a1a", { r: .95 });
  for (const [x, z, s] of [[-9.8, -1.2, 1.2], [10.8, -9, 1.5], [-13, -13.5, 1.7]]) {
    const t = grp({ p: [x, hf(x, z), z], s, r: [0, x, .08] }, g);
    cyl(wd, .1, .22, 3, [0, 1.5, 0], t, { seg: 7 });
    for (const [y, a, l] of [[1.6, .9, 1.3], [2.1, -1, 1.1], [2.7, .6, .8], [2.9, -.5, .7]])
      cyl(wd, .035, .08, l, [Math.sin(a) * l * .45, y + Math.cos(a) * l * .45, 0], t, { seg: 6, r: [0, 0, -a] });
  }
  const pl = new THREE.PointLight("#ff5a1a", 90, 40, 1.6); pl.position.set(2, 1.6, -9); g.add(pl);
  const pl2 = new THREE.PointLight("#ff6a1a", 60, 30, 1.6); pl2.position.set(15, 1.5, -13); g.add(pl2);
  W.tick((t) => { pl.intensity = 90 + Math.sin(t * 5.3) * 14 + Math.sin(t * 11.7) * 8; pl2.intensity = 60 + Math.sin(t * 4.1 + 2) * 12; });
  clouds(W, g, 7, "#3a2626", { ei: .12, y0: 60, y1: 110, seed: 9 });
  stars(g, 90, "#ffd9c4", 3.5);
  const em = new Particles({ n: 150, min: [-19, 0, -28], max: [19, 11, 8], vel: () => [R(-.3, .3), R(.5, 1.7), R(-.2, .2)], sway: .7, size: .15, color: "#ffb347", add: true, fog: false });
  g.add(em.obj); W.tick((t, dt) => em.tick(t, dt));
  return {
    sky: { top: "#0a0306", mid: "#42100c", bot: "#b8400e", sunDir: [.1, .1, -1], sunCol: "#ff7a2a", disc: 2, glow: .9 },
    light: { dir: [.3, .8, .5], col: "#ffb38f", int: 1.7 }, hemi: { sky: "#ff9a6a", ground: "#3a100a", int: 1 },
    fill: { col: "#ffd9c4", int: .85 }, fog: { col: "#5a1a0c", near: 30, far: 330 }, exposure: 1.05,
  };
};

// Частицы под каждое действие. ring — кольцом, dir — струёй, rain — дождём сверху, dark — дым без свечения.
const RAINBOW = ["#ef4444", "#f59e0b", "#fde047", "#22c55e", "#38bdf8", "#a855f7"];
const FX = {
  toss: { n: 26, cols: ["#ffd23f", "#ffb300", "#fff2a8"], v: [.7, 2.7, .5], g: 3.6, size: .13, life: 1.2 },
  nod: { n: 20, cols: ["#fff27a", "#7dd3fc"], v: [.5, 1.1, .4], g: -.3, size: .1, life: 1.5 },
  laugh: { n: 36, cols: ["#7f1d1d", "#241418", "#ef4444"], v: [1.2, .9, .8], g: -.5, size: .24, life: 1.5, dark: true },
  spin: { n: 44, cols: ["#4ade80", "#bbf7d0", "#ffffff"], ring: true, v: [1.4, 1.3, 1.4], g: -.9, size: .1, life: 1.3 },
  roar: { n: 64, cols: ["#ffd23f", "#ff8a1a", "#ff3b1a"], dir: [1, .12, .25], speed: 4.6, spread: .16, g: -.6, size: .22, life: .9 },
  whirl: { n: 54, cols: RAINBOW, v: [1.6, 2.5, 1.2], g: 2.8, size: .11, life: 1.5 },
  royal: { n: 80, cols: ["#fde047", "#fff7c2", "#f59e0b"], rain: true, g: .6, size: .12, life: 1.9 },
  spook: { n: 38, cols: ["#a78bfa", "#6d28d9", "#c4b5fd"], v: [1.4, .5, 1], g: -.5, size: .26, life: 1.7 },
  flap: { n: 26, cols: ["#7dd3fc", "#e0f2fe", "#a78bfa"], v: [.9, 1.5, .6], g: -.2, size: .12, life: 1.5 },
  guard: { n: 48, cols: ["#60a5fa", "#dbeafe"], ring: true, v: [2.1, .2, 2.1], g: 0, size: .12, life: 1 },
  flip: { n: 54, cols: ["#f472b6", "#22d3ee", "#fde047", "#a855f7"], v: [1.8, 2.3, 1.2], g: 3, size: .1, life: 1.5 },
};
export const FX_NAMES = Object.keys(FX);
export const BIOME_IDS = Object.keys(BIOMES);
export { palm, chest, BLOBS };

export class World extends Stage {
  constructor(canvas, o = {}) {
    super(canvas, { fov: 40, shadowCenter: [0, 0, -3], shadowExtent: 18, ...o });
    this.o = o;
    this.camBase = new THREE.Vector3(0, 2.1, 12); this.look = new THREE.Vector3(0, 2.7, 0);
    this.biome = null; this.biomeId = null; this.btick = [];
    this.actors = new Map(); this.actor = null; this.leaving = []; this.bursts = [];
    this.anchor = new THREE.Vector3(); this.actorH = 1.6;
    this.onResize = () => this.layout(); this.layout();
    this.update = (t, dt) => this.frame(t, dt);
    this.start();
  }
  tick(f) { this.btick.push(f); }
  water(g, o) { const w = makeWater(o); g.add(w); this.btick.push(w.userData.tick); return w; }
  layout() {
    const { w, h, camera } = this;
    camera.position.copy(this.camBase); camera.lookAt(this.look); camera.updateMatrixWorld();
    const ax = this.o.actorX ?? clamp(w * .09, 110, 190), ab = this.o.actorBottom ?? clamp(h * .1, 64, 120), ah = this.o.actorH ?? clamp(h * .31, 180, 400);
    const v = new THREE.Vector3(ax / w * 2 - 1, -((h - ab) / h * 2 - 1), .5).unproject(camera).sub(camera.position).normalize();
    this.anchor.copy(camera.position).addScaledVector(v, -camera.position.y / v.y);
    const depth = this.anchor.clone().sub(camera.position).dot(camera.getWorldDirection(new THREE.Vector3()));
    this.actorH = ah * 2 * depth * Math.tan(camera.fov * PI / 360) / h;
    if (this.actor) this.place(this.actor);
  }
  place(a) {
    a.root.position.copy(this.anchor); a.scale = this.actorH / a.height;
    a.root.rotation.y = Math.atan2(this.camBase.x - this.anchor.x, this.camBase.z - this.anchor.z) * .8;
  }
  setBiome(id) {
    if (!BIOMES[id]) id = "summer";
    if (id === this.biomeId) return;
    this.biomeId = id;
    if (this.biome) {
      this.scene.remove(this.biome);
      this.biome.traverse((o) => { if (o.geometry && !o.geometry.userData.shared) o.geometry.dispose(); });
    }
    this.btick = [];
    const g = this.biome = new THREE.Group(); this.scene.add(g);
    this.setEnv(BIOMES[id](this, g));
    const st = this.canvas.style; st.transition = "none"; st.opacity = 0;
    requestAnimationFrame(() => requestAnimationFrame(() => { st.transition = "opacity .9s"; st.opacity = 1; }));
  }
  setActor(kind) {
    if (this.actor && this.actor.req === kind) return this.actor;
    if (this.actor) { this.actor.leave = .2; this.leaving.push(this.actor); }
    let a = this.actors.get(kind);
    if (!a) { a = new Actor(kind); a.req = kind; this.actors.set(kind, a); }
    this.leaving = this.leaving.filter(x => x !== a);
    this.actor = a; this.scene.add(a.root); this.place(a); a.appear();
    return a;
  }
  say(kind, sec = 3) { this.setActor(kind).say(sec); }
  react(type) { if (this.actor) this.actor.react(type); }
  // эффект частиц у персонажа: kind — имя из FX; без него — простая вспышка цвета color
  fx(kind, color = "#ffd23f") {
    if (!this.actor) return;
    const f = FX[kind] || { n: 30, cols: [color], v: [1, 2.2, .7], g: 3.2, size: .11, life: 1.1 };
    const H = this.actorH, o = this.anchor, n = f.n, pos = new Float32Array(n * 3), col = new Float32Array(n * 3), vel = [], c = new THREE.Color();
    for (let i = 0; i < n; i++) {
      const a = i / n * PI * 2;
      let p = [o.x, o.y + H * (f.dir ? .78 : .55), o.z], v;
      if (f.ring) v = [Math.cos(a) * f.v[0], f.v[1] * R(.3, 1), Math.sin(a) * f.v[2]];
      else if (f.dir) v = f.dir.map((d) => (d * f.speed + R(-1, 1) * f.spread * f.speed) * R(.45, 1));
      else if (f.rain) { p = [o.x + R(-1, 1) * H * .9, o.y + H * R(1.3, 2.1), o.z + R(-1, 1) * H * .5]; v = [R(-.1, .1), -R(.5, 1.3), R(-.1, .1)]; }
      else v = [R(-1, 1) * f.v[0], R(.35, 1) * f.v[1], R(-1, 1) * f.v[2]];
      pos.set(p, i * 3); vel.push(v.map((x) => x * H));
      c.set(f.cols[i % f.cols.length]); col.set([c.r, c.g, c.b], i * 3);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3)); geo.setAttribute("color", new THREE.BufferAttribute(col, 3));
    const pts = new THREE.Points(geo, new THREE.PointsMaterial({ size: H * f.size, map: dotTex(), vertexColors: true, transparent: true, depthWrite: false,
      blending: f.dark ? THREE.NormalBlending : THREE.AdditiveBlending, fog: false }));
    pts.frustumCulled = false; this.scene.add(pts); this.bursts.push({ pts, pos, vel, life: 1, dur: f.life, g: f.g });
  }
  burst(color) { this.fx(null, color); }
  frame(t, dt) {
    this.camera.position.set(this.camBase.x + Math.sin(t * .13) * .3, this.camBase.y + Math.sin(t * .17) * .07, this.camBase.z);
    this.camera.lookAt(this.look);
    for (const f of this.btick) f(t, dt);
    if (this.actor) this.actor.update(dt);
    for (const a of this.leaving) {
      a.leave -= dt; a.root.scale.setScalar(a.scale * Math.max(.001, a.leave / .2));
      if (a.leave <= 0) this.scene.remove(a.root);
    }
    this.leaving = this.leaving.filter(a => a.leave > 0);
    for (const b of this.bursts) {
      b.life -= dt / b.dur;
      b.vel.forEach((v, i) => { v[1] -= b.g * this.actorH * dt; for (let k = 0; k < 3; k++) b.pos[i * 3 + k] += v[k] * dt; });
      b.pts.geometry.attributes.position.needsUpdate = true; b.pts.material.opacity = Math.max(0, b.life);
      if (b.life <= 0) { this.scene.remove(b.pts); b.pts.geometry.dispose(); b.pts.material.dispose(); }
    }
    this.bursts = this.bursts.filter(b => b.life > 0);
  }
}
