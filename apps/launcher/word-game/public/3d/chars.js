// ЛАВКА СЛОВ — 3D-персонажи из примитивов + процедурная анимация (покой, моргание, речь, жесты).
import { THREE, R, clamp, mat, M, ball, box, cyl, cone, caps, torus, lathe, tube, grp, bend, stripeTex, pieTex } from "/3d/kit.js";

const PI = Math.PI;
const WHITE = mat("#ffffff", { r: .25 }), BLACK = mat("#15121c", { r: .3 });
const GLINT = mat("#ffffff", { e: "#ffffff", ei: .8 });
const GOLD = mat("#ffc233", { r: .3, e: "#a86400", ei: .35 });
const NC = { cast: false };

function eye(to, x, y, z, r, iris = "#5b3a1e") {
  const g = grp({ p: [x, y, z] }, to);
  ball(WHITE, [r, r * 1.08, r * .8], [0, 0, 0], g, NC);
  ball(mat(iris, { r: .3 }), [r * .56, r * .56, r * .3], [0, 0, r * .6], g, NC);
  ball(BLACK, [r * .3, r * .3, r * .2], [0, 0, r * .78], g, NC);
  ball(GLINT, [r * .14, r * .14, r * .08], [r * .2, r * .22, r * .9], g, NC);
  return g;
}
function mouth(to, x, y, z, w, o = {}) {
  const g = grp({ p: [x, y, z] }, to), inn = grp({}, g);
  ball(mat("#5a1020", { r: .6 }), [w, w * .7, w * .3], [0, -w * .35, 0], inn, NC);
  ball(mat("#ff6f8f", { r: .5 }), [w * .6, w * .3, w * .2], [0, -w * .7, w * .12], inn, NC);
  if (o.teeth !== false) box(WHITE, [w * 1.25, w * .24, w * .16], [0, -w * .1, w * .22], g, NC);
  torus(mat(o.lip || "#8a3b3b", { r: .5 }), w * 1.02, w * .09, [0, 0, w * .1], g, { arc: PI, r: [0, 0, PI], cast: false });
  return (v) => { inn.scale.y = .12 + v * .88; };
}

/* ================= человечки ================= */
function humanoid(p) {
  const root = grp(), body = grp({}, root);
  const skin = mat(p.skin || "#f2b98f", { r: .55 }), cloth = mat(p.cloth, { r: .7 });
  const torsoMat = p.torsoMap ? mat("#ffffff", { r: .7, map: p.torsoMap }) : cloth;
  for (const s of [-1, 1]) {
    if (!p.robe) caps(mat(p.pants || "#3b3355", { r: .7 }), .12, .22, [s * .17, .32, 0], body);
    ball(mat(p.shoe || "#3a2a20", { r: .5 }), [.16, .11, .25], [s * .18, .1, .07], body);
  }
  if (p.robe) lathe(cloth, [[0, 1.22], [.26, 1.2], [.38, 1.02], [.44, .7], [.52, .34], [.62, .06], [.58, .03], [0, .03]], [0, 0, 0], body);
  else ball(torsoMat, [.45, .47, .4], [0, .8, 0], body);
  const arms = [];
  for (const s of [-1, 1]) {
    const a = grp({ p: [s * .4, 1.08, 0], r: [0, 0, s * .32] }, body);
    caps(mat(p.sleeve || p.cloth, { r: .7 }), .105, .3, [0, -.2, 0], a);
    ball(skin, .125, [0, -.47, 0], a);
    a.userData.rz = s * .32; arms.push(a);
  }
  const head = grp({ p: [0, 1.45, .02] }, body);
  ball(skin, [.44, .42, .42], [0, 0, 0], head);
  for (const s of [-1, 1]) ball(skin, [.09, .13, .07], [s * .43, -.02, 0], head);
  ball(mat(p.nose || "#e89a78", { r: .45 }), p.noseS || [.11, .1, .12], [0, -.05, .42], head);
  for (const s of [-1, 1]) ball(mat("#ff8f8f", { r: .7, op: .45 }), [.09, .06, .03], [s * .27, -.1, .33], head, NC);
  const eyes = [];
  if (p.eyeL !== false) eyes.push(eye(head, -.16, .08, .33, .115, p.iris));
  eyes.push(eye(head, .16, .08, .33, .115, p.iris));
  const browM = mat(p.brow || p.hair || "#5a4030", { r: .8 });
  for (const s of [-1, 1]) caps(browM, p.browR || .028, .13, [s * .16, .25, .37], head, { r: [0, 0, PI / 2 + s * (p.browTilt ?? -.2)], cast: false });
  const setMouth = mouth(head, 0, p.mouthY ?? -.2, p.mouthZ ?? .37, p.mouthW || .13, { lip: p.lip });
  const rig = { root, body, head, eyes, mouth: setMouth, armL: arms[0], armR: arms[1] };
  if (p.extra) p.extra(rig, skin);
  return rig;
}
const beard = (head, m, s = [.38, .48, .28], p = [0, -.46, .18]) => {
  ball(m, s, p, head);
  for (const k of [-1, 1]) {
    ball(m, [.15, .26, .2], [k * .36, -.2, .06], head);
    ball(m, [.17, .075, .09], [k * .13, -.13, .43], head, { r: [0, 0, k * -.35] });
  }
};

const BUILD = {
  wizard: () => humanoid({
    cloth: "#6d3fd6", robe: true, hair: "#f4f4f8", brow: "#f4f4f8", browR: .04, iris: "#3b82f6", mouthZ: .45, mouthY: -.25, mouthW: .1,
    extra: (g) => {
      const w = mat("#f4f4f8", { r: .8 }), hm = mat("#5b34c9", { r: .7, side: 1 });
      beard(g.head, w, [.36, .56, .27], [0, -.52, .19]);
      ball(w, [.46, .3, .44], [0, .04, -.1], g.head);
      const hat = grp({ p: [0, .27, -.02], r: [-.14, 0, 0] }, g.head);
      const h = lathe(hm, [[.68, 0], [.66, .04], [.4, .07], [.36, .2], [.27, .5], [.15, .85], [.04, 1.1], [0, 1.12]], [0, 0, 0], hat);
      bend(h.geometry, 0, -.2);
      torus(GOLD, .385, .035, [0, .13, 0], hat, { r: [PI / 2, 0, 0] });
      for (const [x, y, z] of [[.12, .45, .25], [-.16, .3, .31], [.0, .72, .06]]) ball(GOLD, [.05, .05, .02], [x, y, z], hat, NC);
      for (const s of [-1, 1]) torus(GOLD, .135, .016, [s * .16, .08, .45], g.head, NC);
      box(GOLD, [.06, .02, .02], [0, .09, .46], g.head, NC);
      torus(GOLD, .455, .035, [0, .62, 0], g.body, { r: [PI / 2, 0, 0] });
      cyl(mat("#8a5a2b", { r: .7 }), .03, .036, 1.5, [0, -.2, .15], g.armR);
      g.orb = ball(mat("#8ff0ff", { r: .2, e: "#38d6ff", ei: 1.8 }), .13, [0, .6, .15], g.armR);
      g.tick = (dt, T) => { g.orb.scale.setScalar(.13 * (1 + Math.sin(T * 3) * .1)); };
    },
  }),
  gnome: () => humanoid({
    cloth: "#2f8f4e", pants: "#6b4a2b", shoe: "#3a2418", nose: "#e88f6f", noseS: [.17, .15, .18], hair: "#ffffff", iris: "#2f6fe0",
    mouthZ: .45, mouthY: -.26, mouthW: .1, browR: .04,
    extra: (g) => {
      const w = mat("#fbfbff", { r: .8 });
      beard(g.head, w, [.4, .48, .29], [0, -.46, .18]);
      const h = lathe(mat("#d92b2b", { r: .7, side: 1 }), [[.47, 0], [.45, .1], [.32, .5], [.15, .95], [0, 1.3]], [0, .16, -.02], g.head, { r: [-.1, 0, 0] });
      bend(h.geometry, .1, -.12);
      torus(mat("#3a2418", { r: .6 }), .44, .05, [0, .62, 0], g.body, { r: [PI / 2, 0, 0] });
      box(GOLD, [.15, .13, .05], [0, .62, .39], g.body);
      cyl(GOLD, .14, .14, .04, [0, -.5, .15], g.armR, { r: [PI / 2, 0, 0] });
      ball(mat("#8a6a3a", { r: .8 }), [.2, .24, .2], [0, -.66, .04], g.armL);
      ball(GOLD, [.1, .05, .1], [0, -.45, .04], g.armL);
    },
  }),
  pirate: () => humanoid({
    skin: "#e8a57c", cloth: "#e9e6df", torsoMap: stripeTex("#f4f1ea", "#22212b", 9), pants: "#2b2a33", shoe: "#1d1b22",
    nose: "#e58f73", noseS: [.17, .15, .19], hair: "#9a9aa3", brow: "#7d7d86", browR: .045, browTilt: -.35, iris: "#6fbf2f",
    eyeL: false, mouthZ: .46, mouthY: -.25, mouthW: .16,
    extra: (g) => {
      const b = mat("#9a9aa3", { r: .8 }), hm = mat("#3a2a22", { r: .7, side: 1 });
      beard(g.head, b, [.37, .33, .27], [0, -.36, .19]);
      ball(BLACK, [.13, .13, .05], [-.16, .08, .41], g.head, NC);
      torus(BLACK, .435, .016, [0, .1, 0], g.head, { r: [PI / 2, .25, 0], cast: false });
      torus(GOLD, .07, .018, [.47, -.17, 0], g.head);
      const hat = grp({ p: [0, .33, -.03], r: [-.2, 0, 0] }, g.head);
      ball(hm, [.4, .36, .37], [0, .14, 0], hat);
      lathe(hm, [[0, 0], [.42, 0], [.56, .05], [.64, .2], [.62, .3]], [0, 0, 0], hat, { s: [1, 1, .8] });
      torus(GOLD, .63, .022, [0, .27, 0], hat, { r: [PI / 2, 0, 0], s: [1, .8, 1] });
      ball(WHITE, [.09, .09, .05], [0, .3, .33], hat, NC);
      for (const s of [-1, 1]) ball(BLACK, .022, [s * .035, .31, .38], hat, NC);
      torus(mat("#1d1b22", { r: .5 }), .42, .035, [0, .6, 0], g.body, { r: [PI / 2, 0, 0], s: [1, .9, 1] });
      box(GOLD, [.15, .13, .05], [0, .6, .4], g.body);
      cyl(mat("#c9ced6", { r: .3 }), .09, .11, .1, [0, -.5, 0], g.armL);
      torus(mat("#c9ced6", { r: .25 }), .09, .026, [0, -.66, 0], g.armL, { arc: PI * 1.4, r: [0, PI / 2, 2.2] });
      cyl(GOLD, .13, .13, .035, [0, -.5, .15], g.armR, { r: [PI / 2, 0, 0] });
    },
  }),
  fairy: () => {
    const g = humanoid({
      skin: "#ffd9bd", cloth: "#34c96a", robe: true, hair: "#ff9a3c", brow: "#c96a1a", iris: "#8b5cf6", lip: "#e0507a", mouthW: .09,
      extra: (g) => {
        const h = mat("#ff9a3c", { r: .6 });
        ball(h, [.47, .42, .46], [0, .07, -.07], g.head);
        ball(h, .19, [0, .5, -.12], g.head);
        for (let i = 0; i < 5; i++) ball(mat(i % 2 ? "#ff7ab8" : "#fff27a", { r: .5 }), .06, [Math.sin(i - 2) * .3, .4, .22 * Math.cos((i - 2) * .6)], g.head);
        const wm = mat("#c8f6ff", { r: .2, op: .6, e: "#8fe9ff", ei: .6, side: 1 });
        g.wings = [];
        for (const s of [-1, 1]) {
          const w = grp({ p: [s * .1, 1.1, -.3], r: [0, s * .5, 0] }, g.body);
          ball(wm, [.3, .52, .02], [s * .34, .3, 0], w, { r: [0, 0, s * -.5], cast: false });
          ball(wm, [.22, .34, .02], [s * .28, -.2, 0], w, { r: [0, 0, s * .6], cast: false });
          w.userData.ry = s * .5; w.userData.s = s; g.wings.push(w);
        }
        cyl(mat("#fff7d6", { r: .4 }), .018, .018, .6, [0, -.3, .16], g.armR);
        g.star = ball(mat("#fff27a", { e: "#ffd23f", ei: 1.6 }), .09, [0, .04, .16], g.armR, NC);
        torus(GOLD, .445, .03, [0, .66, 0], g.body, { r: [PI / 2, 0, 0] });
      },
    });
    g.hover = .28;
    g.tick = (dt, T) => { g.star.scale.setScalar(.09 * (1 + Math.sin(T * 5) * .2)); };
    return g;
  },
  queen: () => humanoid({
    skin: "#ffd9bd", cloth: "#b3134f", robe: true, hair: "#3a2018", brow: "#3a2018", iris: "#1f9d6b", lip: "#d1123f", mouthW: .09,
    extra: (g) => {
      const h = mat("#3a2018", { r: .5 });
      ball(h, [.47, .42, .46], [0, .07, -.07], g.head);
      ball(h, [.3, .3, .26], [0, .1, -.38], g.head);
      const cr = grp({ p: [0, .4, -.02] }, g.head);
      cyl(GOLD, .27, .23, .16, [0, .08, 0], cr);
      for (let i = 0; i < 7; i++) {
        const a = i / 7 * PI * 2;
        cone(GOLD, .055, .16, [Math.sin(a) * .26, .23, Math.cos(a) * .26], cr, { seg: 8 });
        ball(mat(i % 2 ? "#ef4444" : "#38bdf8", { r: .2, e: i % 2 ? "#ef4444" : "#38bdf8", ei: .5 }), .035, [Math.sin(a) * .26, .33, Math.cos(a) * .26], cr, NC);
      }
      ball(mat("#8a0f3a", { r: .8 }), [.22, .12, .22], [0, .14, 0], cr);
      torus(GOLD, .3, .035, [0, 1.16, 0], g.body, { r: [PI / 2, 0, 0] });
      torus(GOLD, .6, .04, [0, .09, 0], g.body, { r: [PI / 2, 0, 0] });
      ball(mat("#38bdf8", { r: .2, e: "#38bdf8", ei: .5 }), .06, [0, 1.1, .3], g.body, NC);
      lathe(mat("#7a0c36", { r: .8, side: 1 }), [[.3, 1.2], [.5, .9], [.66, .4], [.78, .04]], [0, 0, -.06], g.body, { s: [1, 1, .9] });
      cyl(GOLD, .022, .022, .8, [0, -.25, .15], g.armR);
      ball(mat("#fde047", { r: .2, e: "#fde047", ei: .9 }), .09, [0, .2, .15], g.armR, NC);
    },
  }),
};

/* ================= птицы ================= */
function bird(p) {
  const root = grp(), body = grp({}, root);
  const fat = p.fat || 1, tall = p.tall || 1, by = p.by ?? .78, hr = p.hr || .36;
  const gl = p.glow ? { e: p.glow, ei: .55 } : {};
  const col = mat(p.col, { r: .6, ...gl }), hc = mat(p.headCol || p.col, { r: .6, ...gl });
  ball(col, [.48 * fat, .56 * tall, .46 * fat], [0, by, 0], body);
  ball(mat(p.belly, { r: .7, ...gl }), [.36 * fat, .44 * tall, .3 * fat], [0, by - .04, .2 * fat], body);
  const legM = mat(p.leg || "#f59e0b", { r: .5 });
  for (const s of [-1, 1]) {
    if (!p.noLegs) cyl(legM, .035, .035, .3, [s * .17, .17, 0], body);
    ball(legM, [.13, .045, .19], [s * .17, .045, .1], body);
  }
  const tl = p.tailLen || .4, tc = p.tailCols || [p.wing || p.col];
  const tail = grp({ p: [0, by - .25 * tall, -.38 * fat], r: [p.tailUp ?? 1.25, 0, 0] }, body);
  for (let i = -1; i <= 1; i++)
    ball(mat(tc[(i + 1) % tc.length], { r: .6, ...gl }), [.09, tl, .03], [i * .1, -tl * .8, 0], tail, { r: [0, 0, i * .25] });
  const wings = [];
  for (const s of [-1, 1]) {
    const w = grp({ p: [s * .39 * fat, by + .2 * tall, 0], r: [0, 0, s * .15] }, body);
    ball(mat(p.wing || p.col, { r: .6, ...gl }), [.1, .4 * tall, .28], [s * .03, -.32 * tall, -.03], w);
    if (p.wingTip) ball(mat(p.wingTip, { r: .6, ...gl }), [.085, .2 * tall, .22], [s * .06, -.56 * tall, -.05], w);
    w.userData.rz = s * .15; w.userData.s = s; wings.push(w);
  }
  if (p.neck) cyl(hc, .13, .17, p.neck + .3, [0, by + .5 * tall + p.neck / 2, .04], body);
  const head = grp({ p: [0, by + .56 * tall + hr * .55 + (p.neck || 0), .06] }, body);
  ball(hc, hr, [0, 0, 0], head);
  const eyes = [-1, 1].map(s => eye(head, s * hr * .45, hr * .18, hr * .78, hr * .3, p.iris || "#3a2410"));
  const bk = grp({ p: [0, -hr * .15, hr * .88] }, head), bm = mat(p.beak || "#f5a623", { r: .4 });
  const up = grp({}, bk), low = grp({ p: [0, -.03, 0] }, bk), L = p.beakLen || .3, bw = p.beakW || .11;
  if (p.hook) {
    ball(bm, [bw, bw * 1.1, L * .7], [0, .02, L * .45], up);
    ball(mat(p.beakTip || p.beak, { r: .4 }), [bw * .55, bw * .9, bw * .6], [0, -bw * .7, L * .95], up);
  } else {
    cone(bm, bw, L, [0, .02, L / 2], up, { r: [PI / 2, 0, 0], s: [1, 1, .7] });
    if (p.beakTip) ball(mat(p.beakTip, { r: .4 }), bw * .3, [0, .0, L * .86], up);
  }
  cone(bm, bw * .8, L * .8, [0, -.02, L * .4], low, { r: [PI / 2, 0, 0], s: [1, 1, .45] });
  const rig = { root, body, head, eyes, wings, tail, mouth: (v) => { low.rotation.x = v * .5; up.rotation.x = -v * .12; } };
  if (p.extra) p.extra(rig);
  return rig;
}
const flame = (to, p, s, c = "#ffd23f") => cone(mat(c, { r: .4, e: c, ei: 1.2 }), s * .35, s, p, to, { seg: 8, cast: false });

Object.assign(BUILD, {
  crow: () => bird({
    col: "#262633", belly: "#3a3a52", wing: "#1b1b25", beak: "#3d3d48", leg: "#55556a", iris: "#f5c518", beakLen: .34,
    extra: (g) => {
      const hat = grp({ p: [0, .3, 0], r: [-.1, 0, .12] }, g.head), hm = mat("#7c3aed", { r: .7, side: 1 });
      bend(lathe(hm, [[.34, 0], [.32, .03], [.18, .06], [.14, .25], [.05, .5], [0, .56]], [0, 0, 0], hat).geometry, .3, 0);
      torus(GOLD, .19, .025, [0, .08, 0], hat, { r: [PI / 2, 0, 0] });
      torus(mat("#e9d5ff", { r: .3 }), .27, .04, [0, 1.2, .05], g.body, { r: [PI / 2 - .2, 0, 0] });
    },
  }),
  seagull: () => bird({
    col: "#f6f7f9", belly: "#ffffff", wing: "#9aa7b5", wingTip: "#2b2f38", beak: "#f7b500", beakTip: "#e23b2e", beakLen: .38,
    leg: "#f59e0b", tailCols: ["#2b2f38", "#f6f7f9", "#2b2f38"],
    extra: (g) => {
      const c = grp({ p: [0, .3, 0], r: [-.1, 0, -.15] }, g.head);
      cyl(WHITE, .2, .24, .12, [0, .04, 0], c);
      cyl(mat("#1d4ed8", { r: .5 }), .245, .245, .04, [0, 0, 0], c);
    },
  }),
  parrot: () => bird({
    col: "#e02424", belly: "#ffd23f", wing: "#1d6fe0", wingTip: "#18a558", beak: "#f1e3c6", beakTip: "#3b3b3b", hook: true, beakLen: .24, beakW: .13,
    leg: "#8a8a93", tailLen: .62, tailCols: ["#1d6fe0", "#e02424", "#ffd23f"], iris: "#1b1b1b",
    extra: (g) => {
      for (const s of [-1, 1]) ball(WHITE, [.14, .15, .05], [s * .17, .06, .27], g.head, NC);
      for (let i = -1; i <= 1; i++) ball(mat(i ? "#ffd23f" : "#18a558", { r: .6 }), [.05, .2, .08], [i * .08, .38, -.05], g.head, { r: [-.5, 0, i * -.3] });
    },
  }),
  penguin: () => bird({
    col: "#20222e", belly: "#ffffff", wing: "#20222e", beak: "#f59e0b", beakLen: .2, fat: 1.08, tall: 1.12, by: .68, hr: .38, noLegs: true,
    tailLen: .16, iris: "#1b1b1b",
    extra: (g) => {
      for (const s of [-1, 1]) ball(WHITE, [.17, .2, .08], [s * .17, .02, .28], g.head, NC);
      torus(mat("#ef4444", { r: .8 }), .33, .07, [0, 1.22, .03], g.body, { r: [PI / 2, 0, 0] });
      box(mat("#ef4444", { r: .8 }), [.12, .34, .06], [.22, 1.05, .34], g.body, { r: [0, 0, -.2] });
    },
  }),
  vulture: () => bird({
    col: "#4a3b33", belly: "#6b584c", wing: "#2f241d", headCol: "#e9a3a0", neck: .2, hr: .29, beak: "#d9c9a3", beakTip: "#3b3b3b", hook: true,
    beakLen: .3, leg: "#c9b78f", iris: "#d92b2b", tall: 1.05,
    extra: (g) => {
      for (let i = 0; i < 9; i++) { const a = i / 9 * PI * 2; ball(mat("#f3efe6", { r: .9 }), .12, [Math.sin(a) * .22, 1.36, Math.cos(a) * .2 + .03], g.body); }
      for (const s of [-1, 1]) caps(mat("#3a2a22", { r: .8 }), .025, .1, [s * .13, .17, .25], g.head, { r: [0, 0, PI / 2 + s * -.45], cast: false });
    },
  }),
  phoenix: () => {
    const g = bird({
      col: "#ff6a1a", belly: "#ffd23f", wing: "#ff3b1a", wingTip: "#ffd23f", glow: "#ff3a00", beak: "#ffe08a", hook: true, beakLen: .24,
      leg: "#ffb347", tailLen: .7, tailUp: 1.2, tailCols: ["#ffd23f", "#ff8a1a", "#ff3b1a"], iris: "#7a1a00",
      extra: (g) => {
        g.fl = [];
        for (let i = -1; i <= 1; i++) g.fl.push(flame(g.head, [i * .1, .42 - Math.abs(i) * .06, -.04], .34 - Math.abs(i) * .08, i ? "#ff8a1a" : "#ffd23f"));
        for (let i = -2; i <= 2; i++) { const f = flame(g.tail, [i * .12, -1.3, 0], .5, i % 2 ? "#ff3b1a" : "#ffd23f"); f.rotation.x = PI; g.fl.push(f); }
      },
    });
    g.hover = .12;
    g.tick = (dt, T) => g.fl.forEach((f, i) => { f.scale.y = 1 + Math.sin(T * 9 + i * 1.7) * .22; });
    return g;
  },
});

/* ================= дракон ================= */
BUILD.dragon = () => {
  const root = grp(), body = grp({}, root);
  const c = mat("#d7263d", { r: .5 }), c2 = mat("#9c1730", { r: .55 }), bel = mat("#ffd27a", { r: .6 }), horn = mat("#fff1cf", { r: .4 });
  ball(c, [.58, .64, .54], [0, .74, 0], body);
  ball(bel, [.42, .5, .34], [0, .68, .26], body);
  for (const s of [-1, 1]) {
    ball(c, [.24, .2, .32], [s * .36, .2, .12], body);
    for (let i = -1; i <= 1; i++) cone(horn, .04, .1, [s * .36 + i * .09, .1, .43], body, { r: [PI / 2, 0, 0], seg: 8 });
  }
  const arms = [];
  for (const s of [-1, 1]) {
    const a = grp({ p: [s * .5, 1.02, .12], r: [0, 0, s * .5] }, body);
    caps(c, .1, .22, [0, -.16, 0], a); ball(c, .12, [0, -.36, 0], a);
    a.userData.rz = s * .5; arms.push(a);
  }
  const tail = grp({ p: [0, .35, -.4] }, body);
  tube(c, [[0, 0, 0], [.25, -.12, -.4], [.7, -.1, -.55], [1.0, .1, -.35]], .11, [0, 0, 0], tail);
  cone(c2, .17, .32, [1.09, .2, -.27], tail, { r: [0, 0, -1.0], seg: 4 });
  const sh = new THREE.Shape();
  sh.moveTo(0, 0); sh.lineTo(.2, .55); sh.lineTo(.9, .7); sh.quadraticCurveTo(.7, .45, .72, .2);
  sh.quadraticCurveTo(.5, .3, .42, .02); sh.quadraticCurveTo(.25, .12, 0, -.15);
  const wg = new THREE.ShapeGeometry(sh), wm = mat("#ff8a5c", { r: .6, side: 1 }), wings = [];
  for (const s of [-1, 1]) {
    const w = grp({ p: [s * .3, 1.12, -.36], r: [0, s * -.35, 0] }, body);
    M(wg, wm, { to: w, s: [s * 1.15, 1.15, 1] });
    caps(c2, .035, .55, [s * .12, .32, 0], w, { r: [0, 0, s * -.35] });
    w.userData.ry = s * -.35; w.userData.s = -s; wings.push(w);
  }
  for (let i = 0; i < 5; i++) { const a = .5 + i * .3; cone(c2, .07, .2, [0, .74 + Math.cos(a) * .68, -Math.sin(a) * .56], body, { r: [-a, 0, 0], seg: 4 }); }
  const head = grp({ p: [0, 1.55, .12] }, body);
  ball(c, [.44, .38, .4], [0, 0, 0], head);
  ball(c, [.3, .19, .3], [0, -.06, .36], head);
  for (const s of [-1, 1]) {
    ball(BLACK, [.03, .02, .03], [s * .1, .04, .63], head, NC);
    cone(horn, .075, .32, [s * .22, .4, -.1], head, { r: [-.35, 0, s * -.3], seg: 10 });
    ball(c2, [.04, .15, .13], [s * .43, .08, -.1], head, { r: [0, 0, s * -.4] });
    caps(c2, .035, .14, [s * .19, .3, .3], head, { r: [0, 0, PI / 2 + s * -.4], cast: false });
    cone(WHITE, .03, .08, [s * .14, -.26, .52], head, { r: [PI, 0, 0], seg: 6, cast: false });
  }
  const eyes = [-1, 1].map(s => eye(head, s * .19, .12, .3, .13, "#f5b301"));
  const jaw = grp({ p: [0, -.2, .16] }, head);
  ball(c, [.26, .09, .3], [0, -.03, .18], jaw);
  ball(mat("#5a1020", { r: .6 }), [.2, .04, .24], [0, .03, .18], jaw, NC);
  return { root, body, head, eyes, wings, tail, armL: arms[0], armR: arms[1], mouth: (v) => { jaw.rotation.x = v * .5; } };
};

/* ================= колесо фортуны ================= */
BUILD.wheel = () => {
  const root = grp(), body = grp({}, root), wood = mat("#8a5a2b", { r: .7 }), dark = mat("#6b4320", { r: .7 });
  box(wood, [1.2, .12, .6], [0, .06, 0], body);
  for (const s of [-1, 1]) cyl(wood, .06, .08, 1.3, [s * .3, .68, -.14], body, { r: [0, 0, s * .22] });
  const head = grp({ p: [0, 1.28, 0] }, body), w = grp({}, head);
  const tex = pieTex(["#ef4444", "#f59e0b", "#fde047", "#22c55e", "#38bdf8", "#a855f7"]);
  M(new THREE.CylinderGeometry(.82, .82, .1, 48), [dark, mat("#ffffff", { r: .5, map: tex }), dark], { r: [PI / 2, 0, 0], to: w });
  torus(GOLD, .84, .05, [0, 0, 0], w);
  const bulb = mat("#fff7c2", { r: .3, e: "#ffd23f", ei: 1.6 });
  for (let i = 0; i < 12; i++) { const a = i / 12 * PI * 2; ball(bulb, .05, [Math.cos(a) * .84, Math.sin(a) * .84, .06], w, NC); }
  ball(GOLD, [.3, .3, .14], [0, 0, .07], head);
  const eyes = [-1, 1].map(s => eye(head, s * .11, .07, .17, .075, "#7c3aed"));
  const setMouth = mouth(head, 0, -.07, .2, .08, { teeth: false, lip: "#8a4a00" });
  cone(mat("#ef4444", { r: .4 }), .09, .24, [0, .93, .1], head, { r: [PI, 0, 0], seg: 4 });
  return { root, body, head, eyes, mouth: setMouth, tick: (dt, T, a) => { w.rotation.z -= dt * (.5 + a.talk * 5 + a.armUp * 8); } };
};

/* ================= новые: сова, рыцарь, призрак, шут ================= */
BUILD.owl = () => bird({
  col: "#8a5a34", belly: "#e9cfa0", wing: "#6b4226", wingTip: "#4a2e1a", beak: "#f5a623", hook: true, beakLen: .14, beakW: .08, hr: .42, fat: 1.05,
  leg: "#f5a623", tailLen: .25, iris: "#f5b301",
  extra: (g) => {
    const f = mat("#f3e2c0", { r: .8 }), cm = mat("#2b2b4a", { r: .6 });
    for (const s of [-1, 1]) {
      ball(f, [.2, .2, .06], [s * .19, .07, .3], g.head, NC);
      cone(mat("#6b4226", { r: .7 }), .09, .26, [s * .27, .42, -.02], g.head, { r: [0, 0, s * -.35], seg: 8 });
    }
    const cap = grp({ p: [0, .42, 0], r: [-.08, 0, .1] }, g.head);
    cyl(cm, .2, .22, .1, [0, 0, 0], cap); box(cm, [.62, .04, .62], [0, .07, 0], cap); ball(GOLD, .045, [.28, .05, .28], cap, NC);
  },
});
BUILD.knight = () => humanoid({
  cloth: "#aab4c4", sleeve: "#8f9aad", pants: "#5b6577", shoe: "#3b4252", hair: "#7a4a22", iris: "#2f6fe0", mouthW: .1,
  extra: (g) => {
    const st = mat("#d3dae4", { r: .3 }), st2 = mat("#8f9aad", { r: .35 }), red = mat("#e02424", { r: .6 });
    M(new THREE.SphereGeometry(.475, 24, 14, 0, PI * 2, 0, PI * .38), st, { to: g.head, p: [0, .04, -.01] });
    torus(st2, .44, .035, [0, .21, -.01], g.head, { r: [PI / 2, 0, 0] });
    for (const s of [-1, 1]) ball(st2, [.06, .22, .2], [s * .45, -.06, -.02], g.head);
    ball(red, [.07, .2, .3], [0, .6, -.1], g.head);
    ball(GOLD, [.12, .12, .04], [0, .92, .37], g.body, NC);
    torus(st2, .43, .04, [0, .6, 0], g.body, { r: [PI / 2, 0, 0], s: [1, .9, 1] });
    cyl(mat("#2563eb", { r: .5 }), .3, .3, .06, [0, -.36, .15], g.armL, { r: [PI / 2, 0, 0] });
    ball(GOLD, [.1, .1, .05], [0, -.36, .19], g.armL, NC);
    box(st, [.06, .8, .025], [0, 0, .17], g.armR); box(GOLD, [.26, .05, .06], [0, -.42, .17], g.armR);
  },
});
BUILD.ghost = () => {
  const root = grp(), body = grp({}, root), m = mat("#f4f7ff", { r: .5, e: "#bcd0ff", ei: .35, op: .93, dw: true, side: 1 });
  lathe(m, [[0, 1.75], [.3, 1.7], [.46, 1.5], [.52, 1.2], [.5, .7], [.56, .3], [.5, .12], [.36, .2], [.2, .1], [0, .18]], [0, 0, 0], body);
  const head = grp({ p: [0, 1.3, 0] }, body);
  const eyes = [-1, 1].map(s => {
    const e = grp({ p: [s * .17, .12, .47] }, head);
    ball(BLACK, [.085, .12, .05], [0, 0, 0], e, NC); ball(GLINT, .025, [.03, .05, .04], e, NC); return e;
  });
  const mo = ball(mat("#2a2440", { r: .6 }), [.1, .04, .05], [0, -.12, .5], head, NC);
  for (const s of [-1, 1]) ball(mat("#ffb3c7", { r: .7, op: .5 }), [.08, .05, .03], [s * .31, -.02, .42], head, NC);
  const arms = [-1, 1].map(s => {
    const a = grp({ p: [s * .46, 1.05, .1], r: [0, 0, s * .9] }, body);
    ball(m, [.12, .26, .12], [0, -.2, 0], a); a.userData.rz = s * .9; return a;
  });
  return { root, body, head, eyes, armL: arms[0], armR: arms[1], hover: .3, mouth: (v) => { mo.scale.y = .03 + v * .14; } };
};
BUILD.jester = () => humanoid({
  cloth: "#d946ef", sleeve: "#22d3ee", pants: "#7c3aed", shoe: "#facc15", hair: "#3a2018", iris: "#16a34a", lip: "#e0507a", mouthW: .14,
  extra: (g) => {
    const a = mat("#d946ef", { r: .7, side: 1 }), b = mat("#22d3ee", { r: .7, side: 1 });
    ball(mat("#7c3aed", { r: .7 }), [.47, .2, .45], [0, .3, -.02], g.head);
    [-1, 1].forEach((s, i) => {
      const hg = grp({ p: [s * .2, .36, 0], r: [0, 0, s * -.7] }, g.head);
      bend(lathe(i ? a : b, [[.24, 0], [.2, .2], [.1, .5], [0, .7]], [0, 0, 0], hg).geometry, s * .5, 0);
      ball(GOLD, .07, [s * .245, .72, 0], hg);
      ball(GOLD, .05, [s * .18, .14, .33], g.body);
    });
    for (let i = 0; i < 8; i++) { const an = i / 8 * PI * 2; ball(i % 2 ? a : b, [.11, .07, .11], [Math.sin(an) * .31, 1.19, Math.cos(an) * .29], g.body); }
    ball(GOLD, .05, [0, .95, .39], g.body, NC); ball(GOLD, .05, [0, .75, .4], g.body, NC);
  },
});

export const KINDS = Object.keys(BUILD);
// Анимации действий — у каждого действия своя. run(actor, rig, p 0..1, s = sin(p·π), e = сглаженное p)
const arms = (r, k) => { if (r.armR) r.armR.rotation.z = r.armR.userData.rz + k; if (r.armL) r.armL.rotation.z = r.armL.userData.rz - k; };
const ANIM = {
  // открыть букву — бросок монеты вверх
  toss: { dur: 1.1, run(a, r, p, s) {
    r.body.position.y += s * .22; r.body.rotation.z = -Math.sin(p * PI * 2) * .1; a.wb = s;
    if (r.armR) { r.armR.rotation.z = r.armR.userData.rz + s * 2.5; r.armR.rotation.x = -s * .6; }
  } },
  // подсказка — наклон вперёд и кивки
  nod: { dur: 1.5, talk: true, run(a, r, p, s) {
    r.body.rotation.x = s * .2; r.head.rotation.x += Math.sin(p * PI * 5) * .28 * (1 - p); r.head.rotation.z += s * .2;
  } },
  // пират — злорадный смех
  laugh: { dur: 1.5, talk: true, run(a, r, p) {
    const k = Math.min(1, (1 - p) * 4);
    r.body.position.y += Math.abs(Math.sin(p * 26)) * .07 * k; r.head.rotation.x -= .3 * k; r.body.rotation.x = -.1 * k; arms(r, 1.3 * k); a.wb = k * .6;
  } },
  // сейв — пируэт со взлётом
  spin: { dur: 1, run(a, r, p, s, e) { r.root.rotation.y = e * PI * 2; r.root.position.y = s * .3; a.wb = s; arms(r, s * 1.6); } },
  // полслова — замах назад и рывок вперёд с рёвом
  roar: { dur: 1.6, run(a, r, p) {
    const k = p < .3 ? -p / .3 : p < .42 ? -1 + (p - .3) / .12 * 2 : 1 - (p - .42) / .58;
    r.body.rotation.x = k * .32; r.root.scale.setScalar(1 + Math.max(0, k) * .14); r.mouth(Math.max(0, k));
    r.head.rotation.x -= Math.min(0, k) * .3; a.wb = Math.abs(k);
  } },
  // рулетка — три быстрых оборота
  whirl: { dur: 1.7, run(a, r, p, s, e) { r.root.rotation.y = e * PI * 6; r.body.rotation.z = Math.sin(p * PI * 6) * .1; r.root.position.y = s * .15; } },
  // всё слово — парит в воздухе с поднятыми руками
  royal: { dur: 2, run(a, r, p, s, e) { r.root.position.y = s * .5; r.root.rotation.y = e * PI * 2; arms(r, s * 2.3); r.head.rotation.x -= s * .25; a.wb = s; } },
  // спрятать подсказку — мечется из стороны в сторону и раздувается
  spook: { dur: 1.7, talk: true, run(a, r, p, s) {
    const w = Math.sin(p * PI * 4) * (1 - p);
    r.root.position.x = w * .45; r.root.scale.setScalar(1 + s * .3); r.body.rotation.z = w * .25; arms(r, s * 1.2);
  } },
  // +подсказки — прыжки со взмахами и полный оборот головы
  flap: { dur: 1.5, run(a, r, p, s, e) { r.root.position.y = Math.abs(Math.sin(p * PI * 3)) * .28; r.head.rotation.y = e * PI * 2; a.wb = 1; } },
  // +сейвы — шаг вперёд, щит перед собой, меч вверх
  guard: { dur: 1.3, run(a, r, p, s) {
    const k = Math.min(1, s * 1.6);
    if (r.armL) { r.armL.rotation.x = -1.5 * k; r.armL.rotation.z = r.armL.userData.rz + .5 * k; }
    if (r.armR) r.armR.rotation.z = r.armR.userData.rz + 2.2 * k;
    r.root.position.z = k * .25; r.body.scale.y *= 1 - .1 * Math.max(0, Math.sin(p * PI * 2)); a.wb = k;
  } },
  // сменить слово — сальто
  flip: { dur: 1.1, run(a, r, p, s, e) {
    const th = -e * PI * 2;
    r.root.rotation.x = th; r.root.position.y = 1 - Math.cos(th) + s * .7; r.root.position.z = -Math.sin(th);
  } },
};
export const ANIM_NAMES = Object.keys(ANIM);
const easeBack = (t) => { const c = 1.70158, u = t - 1; return 1 + (c + 1) * u * u * u + c * u * u; };

export class Actor {
  constructor(kind) {
    this.kind = BUILD[kind] ? kind : "wizard";
    const r = this.rig = BUILD[this.kind]();
    this.root = new THREE.Group(); this.root.add(r.root);
    this.height = new THREE.Box3().setFromObject(r.root).max.y + (r.hover || 0);
    this.T = R(0, 10); this.nextBlink = this.T + R(1, 3); this.blink = 1;
    this.talkUntil = 0; this.talk = 0; this.mouthV = 0; this.pop = 0; this.hop = 0; this.shake = 0; this.armUp = 0; this.scale = 1; this.anim = null; this.wb = 0;
  }
  appear() { this.pop = 0; }
  say(sec = 3) { this.talkUntil = this.T + sec; }
  // win — прыжки, miss — мотает головой, имя из ANIM — анимация действия, остальное — подскок
  react(type) {
    if (type === "win") this.hop = 1.75; else if (type === "miss") this.shake = .8;
    else if (ANIM[type]) { this.anim = { f: ANIM[type], t: 0 }; if (ANIM[type].talk) this.talkUntil = Math.max(this.talkUntil, this.T + ANIM[type].dur); }
    else this.hop = .7;
  }
  update(dt) {
    const r = this.rig, T = (this.T += dt), k = (s) => Math.min(1, dt * s);
    this.pop = Math.min(1, this.pop + dt * 2.4);
    this.root.scale.setScalar(this.scale * Math.max(.001, easeBack(this.pop)));
    const talking = T < this.talkUntil;
    this.talk += ((talking ? 1 : 0) - this.talk) * k(8);
    const target = talking ? clamp(.25 + .75 * Math.abs(Math.sin(T * 10.5)) * (.6 + .4 * Math.sin(T * 3.3)), 0, 1) : 0;
    this.mouthV += (target - this.mouthV) * k(18); r.mouth(this.mouthV);
    if (T > this.nextBlink) { this.blink = 0; this.nextBlink = T + R(2, 5.5); }
    this.blink = Math.min(1, this.blink + dt * 7);
    const ey = .1 + .9 * Math.abs(this.blink * 2 - 1);
    for (const e of r.eyes) e.scale.y = ey;
    let y = r.hover ? r.hover + Math.sin(T * 2.2) * .06 : 0;
    if (this.hop > 0) { this.hop = Math.max(0, this.hop - dt); y += Math.abs(Math.sin(this.hop * 9)) * .3 * Math.min(1, this.hop * 2); }
    this.armUp += ((this.hop > 0 ? 1 : 0) - this.armUp) * k(10);
    const br = Math.sin(T * 1.9);
    r.body.position.y = y + br * .012; r.body.scale.y = 1 + br * .012; r.body.rotation.z = Math.sin(T * .8) * .02; r.body.rotation.x = 0;
    if (this.shake > 0) this.shake = Math.max(0, this.shake - dt);
    r.head.rotation.y = Math.sin(T * .55) * .14 + Math.sin(T * 24) * .3 * Math.min(1, this.shake * 2);
    r.head.rotation.z = Math.sin(T * .9) * .045;
    r.head.rotation.x = Math.sin(T * 1.15) * .03 + this.talk * Math.sin(T * 7) * .05;
    if (r.armR) {
      r.armR.rotation.z = r.armR.userData.rz + this.talk * (.9 + Math.sin(T * 4.2) * .25) + this.armUp * 2.3;
      r.armR.rotation.x = -this.talk * .5;
    }
    if (r.armL) { r.armL.rotation.z = r.armL.userData.rz - this.armUp * 2.3 - this.talk * .15 * (1 + Math.sin(T * 3.1 + 1)); r.armL.rotation.x = 0; }
    if (r.wings) for (const w of r.wings) {
      const s = w.userData.s;
      const f = (Math.sin(T * (3 + this.talk * 9 + (this.armUp + this.wb) * 10 + (r.hover ? 9 : 0))) * .5 + .5) * (.12 + this.talk * .5 + (this.armUp + this.wb) * .9 + (r.hover ? .45 : 0));
      if (w.userData.ry !== undefined) w.rotation.y = w.userData.ry + s * f * .9; else w.rotation.z = w.userData.rz + s * f;
    }
    if (r.tail) r.tail.rotation.y = Math.sin(T * 2.3) * .18;
    if (r.tick) r.tick(dt, T, this);
    r.root.rotation.set(0, 0, 0); r.root.position.set(0, 0, 0); r.root.scale.setScalar(1); this.wb = 0;
    if (this.anim) {
      const a = this.anim; a.t += dt;
      const p = Math.min(1, a.t / a.f.dur);
      a.f.run(this, r, p, Math.sin(p * PI), p * p * (3 - 2 * p));
      if (p >= 1) this.anim = null;
    }
  }
}