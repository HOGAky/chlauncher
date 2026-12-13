// ЛАВКА СЛОВ — 3D-карта приключений: острова-биомы в море, туман над закрытыми, кораблик у текущего.
import { THREE, rng, mat, M, ball, box, cyl, cone, caps, torus, lathe, grp, dotTex, makeWater, Stage } from "/3d/kit.js";
import { palm, chest, BLOBS } from "/3d/world.js";

const PI = Math.PI;
const SAND = { summer: "#f0d28e", jungle: "#c9b77a", ice: "#eaf6ff", desert: "#f0b262", volcano: "#3a2c2c" };
const GOLD = mat("#ffd23f", { r: .3, e: "#ffb300", ei: .9 });

const TOP = {
  summer(g) {
    ball(mat("#5fae4a", { r: .9 }), [2.6, .8, 2.3], [.2, .7, -.4], g, { recv: true });
    [[-1.6, .6, 1, 1.1], [1.4, -1, -1.2, 1.3], [.2, 1.2, .8, .9]].forEach(([x, z, l, s], i) => palm(grp({ p: [x, .9, z], s: .36 * s }, g), 0, 0, 0, 6, l * 1.2, i + 1));
    chest(g, [-.5, .85, 2.3], .3).scale.setScalar(.7);
    cyl(mat("#ffffff", { r: .5 }), .04, .04, 1.3, [2.3, 1.3, 1.4], g); cone(mat("#ef4444", { r: .6 }), .9, .45, [2.3, 2.1, 1.4], g, { seg: 10 });
  },
  jungle(g) {
    const cols = ["#1f6a3a", "#2c8a46", "#3a9a3a", "#237a3a"], rnd = rng(3);
    ball(mat("#3f8f3a", { r: .9 }), [3.4, .9, 3.2], [0, .6, 0], g, { recv: true });
    for (let i = 0; i < 11; i++) {
      const a = i * 2.4, r = .6 + rnd() * 2.3, x = Math.cos(a) * r, z = Math.sin(a) * r - .3, h = 1.2 + rnd() * 1.2;
      cyl(mat("#5b4028", { r: .9 }), .1, .16, h, [x, 1 + h / 2, z], g, { seg: 6 });
      M(BLOBS[i % 4], mat(cols[i % 4], { r: .85 }), { to: g, s: [.9 + rnd() * .5, .7 + rnd() * .4, .9 + rnd() * .5], p: [x, 1.2 + h, z] });
    }
    const st = mat("#8f917f", { r: .95 });
    for (let i = 0; i < 3; i++) box(st, [1.5 - i * .4, .35, 1.5 - i * .4], [.3, 1.5 + i * .35, 2.3], g);
  },
  ice(g) {
    const snow = mat("#f6fbff", { r: .8 }), ice = mat("#a9e6ff", { r: .15, e: "#3aa7d6", ei: .4 }), rk = mat("#7d93ad", { r: .9, flat: true });
    ball(snow, [3.6, .7, 3.3], [0, .55, 0], g, { recv: true });
    for (const [x, z, r, h] of [[-.8, -1, 1.6, 3.6], [1.2, -.4, 1.3, 2.8], [-2, .6, 1, 1.9]]) {
      cone(rk, r, h, [x, .9 + h / 2, z], g, { seg: 6 }); cone(snow, r * .56, h * .5, [x, .9 + h * .76, z], g, { seg: 6, cast: false });
    }
    for (const [x, z, h] of [[2.3, 1.4, 1.4], [2.8, .8, 1], [1.9, 1.9, .8]]) cone(ice, .3, h, [x, .9 + h / 2, z], g, { seg: 5 });
    M(new THREE.SphereGeometry(.7, 16, 8, 0, PI * 2, 0, PI / 2), snow, { to: g, p: [-.6, 1, 2.1] });
    ball(mat("#17212e", { r: 1 }), [.22, .26, .06], [-.6, 1.12, 2.78], g, { cast: false });
  },
  desert(g) {
    const cm = mat("#3f8f4f", { r: .75 }), py = mat("#e2a85c", { r: .95, flat: true });
    ball(mat("#f0b262", { r: .95 }), [3.6, .7, 3.3], [0, .5, 0], g, { recv: true }); ball(mat("#ffd58a", { r: .95 }), [1.6, .5, 1.2], [-1.8, .95, 1.2], g);
    cone(py, 2, 2.4, [.6, 2.2, -.6], g, { seg: 4, r: [0, PI / 4 + .3, 0] }); cone(py, 1.1, 1.3, [-1.6, 1.7, -1.4], g, { seg: 4, r: [0, PI / 4, 0] });
    for (const [x, z] of [[2.3, 1.5], [-.4, 2.3]]) {
      caps(cm, .14, .7, [x, 1.45, z], g); caps(cm, .08, .25, [x + .25, 1.5, z], g, { r: [0, 0, PI / 2] }); caps(cm, .08, .3, [x + .38, 1.7, z], g);
    }
  },
  volcano(g, ticks) {
    const dk = mat("#2c2426", { r: .95, flat: true }), lv = new THREE.MeshBasicMaterial({ color: "#ff8a1a" });
    ball(mat("#33292a", { r: .95 }), [3.6, .7, 3.3], [0, .5, 0], g, { recv: true });
    cyl(dk, .9, 3, 3.4, [0, 2.5, -.2], g, { seg: 9 }); cyl(lv, .8, .8, .1, [0, 4.18, -.2], g, { cast: false });
    for (const a of [.3, 1.5, 2.6, 4.2]) box(lv, [.24, 3.5, .08], [0, 2.5, 1.98], grp({ p: [0, 0, -.2], r: [0, a, 0] }, g), { r: [-.553, 0, 0], cast: false });
    for (const [x, z, h] of [[2.5, 1.5, 1.2], [-2.6, 1, 1], [1.2, 2.5, .8]]) cone(dk, .35, h, [x, .9 + h / 2, z], g, { seg: 5 });
    const sm = [];
    for (let i = 0; i < 6; i++) {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: dotTex(), color: "#4a3a3a", transparent: true, depthWrite: false }));
      s.userData.a = i / 6; g.add(s); sm.push(s);
    }
    ticks.push((t, dt) => { for (const s of sm) {
      const a = s.userData.a = (s.userData.a + dt * .12) % 1;
      s.position.set(a * 2.2, 4.4 + a * 4.5, -.2); s.scale.setScalar(1.2 + a * 3); s.material.opacity = Math.sin(a * PI) * .7;
    } });
  },
};

export class Map3D extends Stage {
  constructor(canvas, o = {}) {
    super(canvas, { fov: 38, shadowExtent: 36, ...o });
    this.setEnv({
      sky: { top: "#1763c7", mid: "#56b0ee", bot: "#d7f1fc", sunDir: [.3, .2, -.93], sunCol: "#fff3c4" },
      light: { dir: [.5, .9, .35], col: "#fff4dc", int: 2.7 }, hemi: { sky: "#cfe9ff", ground: "#7fb4d6", int: 1.1 },
      fill: { int: .3 }, fog: { col: "#bfe3f5", near: 90, far: 420 },
    });
    const w = makeWater({ w: 900, d: 900, deep: "#0a4f86", shallow: "#2aa3cf", sky: "#c4e9f8", sunDir: [.5, .9, .35], sunCol: "#fff3c4", chop: .5, freq: 1.6, foamAmt: .2 });
    this.scene.add(w); this.tickers.add(w.userData.tick);
    this.isles = []; this.dots = []; this.ticks = []; this.idx = -2; this.key = "";
    this.ship = this.makeShip(); this.shipTo = new THREE.Vector3(0, 0, 9);
    this.onResize = () => this.fit(); this.fit();
    this.update = (t, dt) => this.frame(t, dt);
    this.start();
  }
  fit() {
    const d = Math.max(46, 29 / (Math.tan(19 * PI / 180) * this.camera.aspect));
    this.camera.position.set(0, d * .62, d * .78); this.camera.lookAt(0, 0, -1.5); this.camera.updateMatrixWorld();
  }
  makeShip() {
    const s = grp({ s: .85 }, this.scene), sail = mat("#fdfdfd", { r: .8 });
    ball(mat("#7a4a22", { r: .8 }), [1.9, .6, .7], [0, .25, 0], s); box(mat("#a8703a", { r: .8 }), [2.6, .08, .95], [0, .6, 0], s);
    cyl(mat("#5b3416", { r: .8 }), .07, .07, 3.4, [0, 2.2, 0], s);
    box(sail, [.08, 1.3, 1.7], [.22, 2.9, 0], s); box(sail, [.08, 1, 1.4], [.22, 1.6, 0], s);
    box(mat("#15121c", { r: .6 }), [.5, .3, .04], [-.27, 3.95, 0], s);
    return s;
  }
  setBiomes(bgs) {
    const key = bgs.join();
    if (key === this.key) return;
    this.key = key; this.skey = undefined;
    for (const i of this.isles) this.scene.remove(i.g);
    for (const d of this.dots) this.scene.remove(d);
    this.isles = []; this.dots = []; this.ticks = [];
    const n = bgs.length, step = Math.min(11, 46 / Math.max(1, n - 1));
    bgs.forEach((bg, i) => {
      const x = (i - (n - 1) / 2) * step, z = i % 2 ? 3.5 : -4.5, g = grp({ p: [x, 0, z] }, this.scene);
      lathe(mat(SAND[bg] || SAND.summer, { r: .95, side: 1 }), [[0, .95], [2.6, .85], [3.9, .5], [4.7, .05], [5, -.6]], [0, 0, 0], g, { recv: true });
      const foam = torus(mat("#ffffff", { r: 1, op: .55 }), 4.95, .16, [0, .04, 0], g, { r: [PI / 2, 0, 0], cast: false });
      const top = grp({}, g); (TOP[bg] || TOP.summer)(top, this.ticks);
      const fog = grp({}, g), fm = mat("#eef4fa", { r: 1, op: .94, dw: true, e: "#dfe9f2", ei: .35 }), rnd = rng(i + 1);
      for (let k = 0; k < 10; k++) { const a = k * 2.4, r = k ? 1.2 + rnd() * 2.6 : 0; ball(fm, 1.7 + rnd() * .9, [Math.cos(a) * r, 1.6 + rnd() * 1.8, Math.sin(a) * r], fog, { cast: false }); }
      const marker = cone(GOLD, .55, 1.1, [0, 7, 0], g, { r: [PI, 0, 0], seg: 4, cast: false });
      const flag = grp({ p: [3.7, .4, 1.6] }, g);
      cyl(mat("#f1f5f9", { r: .5 }), .05, .05, 2, [0, 1, 0], flag); box(mat("#22c55e", { r: .6, e: "#22c55e", ei: .3 }), [.9, .55, .05], [.47, 1.7, 0], flag);
      this.isles.push({ g, x, z, top, fog, foam, marker, flag });
    });
    const dm = mat("#ffffff", { r: 1, op: .75 });
    for (let i = 0; i < n - 1; i++) {
      const a = this.isles[i], b = this.isles[i + 1];
      for (let k = 1; k < 9; k++) {
        const t = k / 9, d = ball(dm, [.2, .05, .2], [a.x + (b.x - a.x) * t, .06, a.z + (b.z - a.z) * t + Math.sin(t * PI) * (i % 2 ? -2.5 : 2.5) + 5 * (1 - Math.abs(t - .5) * 2) * 0], this.scene, { cast: false });
        const dx = Math.hypot(d.position.x - a.x, d.position.z - a.z), dy = Math.hypot(d.position.x - b.x, d.position.z - b.z);
        d.visible = dx > 5.4 && dy > 5.4; d.userData.seg = i; this.dots.push(d);
      }
    }
  }
  // st[i]: "lock" — в тумане, "open" — виден, "done" — с флажком; cur — остров с маркером и корабликом
  setStages(st, cur) {
    const key = st.join() + "|" + cur;
    if (key === this.skey) return;
    this.skey = key;
    this.isles.forEach((s, i) => {
      const v = st[i] || "open";
      s.top.visible = v !== "lock"; s.fog.visible = v === "lock"; s.marker.visible = i === cur; s.flag.visible = v === "done";
    });
    const gold = mat("#ffd23f", { r: .6, e: "#ffb300", ei: .6 }), white = mat("#ffffff", { r: 1, op: .75 });
    for (const d of this.dots) { const v = st[d.userData.seg + 1]; d.material = v && v !== "lock" ? gold : white; }
    const c = this.isles[cur];
    this.ship.visible = !!c;
    if (c) { this.shipTo.set(c.x + 4.6, 0, c.z + 3.6); if (!this.shipSeen) this.ship.position.copy(this.shipTo); this.shipSeen = true; }
  }
  // номер острова под курсором (или -1)
  pick(px, py) {
    const r = this.canvas.getBoundingClientRect(), v = new THREE.Vector3(); let best = -1, bd = 1e9;
    this.isles.forEach((s, i) => {
      v.set(s.x, 1, s.z).project(this.camera); const x = (v.x + 1) / 2 * r.width + r.left, y = (1 - v.y) / 2 * r.height + r.top;
      v.set(s.x + 5, 1, s.z).project(this.camera); const rad = Math.abs((v.x + 1) / 2 * r.width + r.left - x);
      const d = Math.hypot(px - x, (py - y) * 1.5);
      if (d < rad && d < bd) { bd = d; best = i; }
    });
    return best;
  }
  screen(i) {
    const s = this.isles[i]; if (!s) return [0, 0];
    const v = new THREE.Vector3(s.x, 0, s.z + 5.9).project(this.camera);
    return [(v.x + 1) / 2 * this.w, (1 - v.y) / 2 * this.h];
  }
  frame(t, dt) {
    const sh = this.ship, d = this.shipTo.clone().sub(sh.position); d.y = 0;
    const L = d.length();
    if (L > .05) { sh.position.addScaledVector(d, Math.min(1, 7 * dt / L)); sh.rotation.y = Math.atan2(-d.z, d.x); }
    sh.position.y = .05 + Math.sin(t * 1.6) * .08; sh.rotation.z = Math.sin(t * 1.1) * .06;
    this.isles.forEach((s, i) => {
      s.foam.scale.setScalar(1 + Math.sin(t * 1.2 + i) * .025); s.foam.material.opacity = .45 + Math.sin(t * 1.2 + i) * .15;
      s.marker.position.y = 7 + Math.sin(t * 3) * .4; s.marker.rotation.y = t * 2;
      if (s.fog.visible) s.fog.children.forEach((b, k) => { b.position.y += Math.sin(t * .7 + k * 1.3 + i) * dt * .12; });
    });
    for (const f of this.ticks) f(t, dt);
    if (this.onFrame) this.onFrame();
  }
}