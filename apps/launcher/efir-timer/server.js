// EFIR TIMER copy — локальный сервер: статика + SSE + API + TikTok LIVE.
"use strict";
const http = require("http");
const fs = require("fs");
const path = require("path");
const { Engine } = require("./engine");

const ROOT = __dirname;
const PUB = path.join(ROOT, "public");
const CFG_PATH = path.join(ROOT, "config.json");
const PORT = process.env.EFIR_PORT ? +process.env.EFIR_PORT : 8741;
// Ключ мутирующих эндпоинтов: без него любой в LAN (или вредоносная
// страница в браузере стримера через CSRF) мог бы управлять таймером.
// В standalone-режиме без ключа — обратная совместимость, проверка off.
const KEY = process.env.EFIR_TOKEN || "";
function keyOk(req, u) {
  if (!KEY) return true;
  return u.searchParams.get("key") === KEY || req.headers["x-efir-key"] === KEY;
}

const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8",
  ".mp3": "audio/mpeg", ".wav": "audio/wav", ".ogg": "audio/ogg",
  ".png": "image/png", ".jpg": "image/jpeg", ".webm": "video/webm", ".gif": "image/gif",
  ".webp": "image/webp", ".woff2": "font/woff2", ".svg": "image/svg+xml" };

/* ---------- локализация иконок подарков ----------
 * tiktokcdn.com/flaticon недоступны у части СНГ-пользователей — внешние
 * URL иконок в конфиге/каталоге заменяем на локальные webp из каталога
 * лаунчера (EFIR_GIFTS_JSON/EFIR_GIFTS_DIR выставляет efir_node.rs).
 * Матчинг по имени подарка (регистронезависимо). */
const GIFTS_DIR = process.env.EFIR_GIFTS_DIR || "";
const giftIconByName = new Map();
try {
  const cat = JSON.parse(fs.readFileSync(process.env.EFIR_GIFTS_JSON || "", "utf8"));
  for (const g of cat) {
    if (g && g.name && g.image) {
      giftIconByName.set(String(g.name).trim().toLowerCase(), "/gifticons/" + path.basename(g.image));
    }
  }
  if (giftIconByName.size) console.log(`Иконки подарков: локальный каталог (${giftIconByName.size} шт.)`);
} catch {}
function localIcon(name) { return giftIconByName.get(String(name || "").trim().toLowerCase()) || ""; }
function localizeIcon(obj) {
  if (!obj || typeof obj !== "object") return;
  if (typeof obj.icon === "string" && /^https?:\/\//.test(obj.icon)) {
    const loc = localIcon(obj.name);
    if (loc) obj.icon = loc;
  }
}
function localizeDeep(v) {
  if (!v || typeof v !== "object") return;
  if (Array.isArray(v)) { v.forEach(localizeDeep); return; }
  localizeIcon(v);
  for (const k of Object.keys(v)) localizeDeep(v[k]);
}

/* ---------- наследование конфига ----------
 * config.default.json — заводские дефолты из бандла (обновляются с приложением),
 * config.json — конфиг пользователя (тюнинг стримера не трогаем никогда).
 * Deep-fill: ключи, которых нет у пользователя, наследуются из дефолтов
 * рекурсивно — новые фичи/поля доезжают до всех с обновлениями, а
 * существующие значения пользователя неизменны. Массивы не мерджатся —
 * они целиком пользовательские. */
function deepFill(user, defs) {
  if (!user || typeof user !== "object" || Array.isArray(user)) return user;
  if (!defs || typeof defs !== "object" || Array.isArray(defs)) return user;
  for (const k of Object.keys(defs)) {
    if (!(k in user)) {
      try { user[k] = JSON.parse(JSON.stringify(defs[k])); } catch { user[k] = defs[k]; }
    } else {
      deepFill(user[k], defs[k]);
    }
  }
  return user;
}
let cfg = JSON.parse(fs.readFileSync(CFG_PATH, "utf8"));
try {
  const defs = JSON.parse(fs.readFileSync(path.join(ROOT, "config.default.json"), "utf8"));
  deepFill(cfg, defs);
} catch {}
localizeDeep(cfg);

/* ---------- SSE ---------- */
const clients = new Set();
function emit(type, data) {
  const line = `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of clients) { try { res.write(line); } catch {} }
}
const engine = new Engine(cfg, emit);

/* ---------- API ---------- */
function readBody(req) {
  return new Promise((res) => {
    let b = ""; req.on("data", (d) => (b += d)); req.on("end", () => { try { res(JSON.parse(b || "{}")); } catch { res({}); } });
  });
}

// каталог подарков: статика + всё, что придёт из TikTok-комнаты
let giftCatalog = [];
try { giftCatalog = require(path.join(PUB, "gifts.js")).GIFTS || []; } catch {}
giftCatalog.forEach(localizeIcon);

const api = {
  "GET /api/state": () => ({ ok: true, state: engine.snapshot(), cfg }),
  "GET /api/gifts": () => {
    const map = new Map();
    for (const g of giftCatalog) map.set(String(g.id), g);
    const add = (g) => g && g.gift_id && !map.has(String(g.gift_id)) &&
      map.set(String(g.gift_id), { id: String(g.gift_id), name: g.name || "", cost: g.cost || 0, icon: g.icon || "" });
    for (const k of ["giftFreeze","giftUnfreeze","giftReverse","giftRuiner","giftSave",
      "giftSetTime","giftReset","giftMultiplier","giftDebuff"]) add(cfg[k]);
    (cfg.penalties || []).forEach((p) => add(p.gift));
    (cfg.customGifts || []).forEach((g) => add(g.gift));
    (cfg.roulettes || []).forEach((r) => (r.triggerGifts || []).forEach(add));
    return { ok: true, gifts: [...map.values()].sort((a, b) => a.cost - b.cost) };
  },
  "GET /api/config": () => ({ ok: true, cfg }),
  "GET /api/sounds": () => ({
    ok: true,
    files: fs.readdirSync(path.join(PUB, "sounds")).filter((f) => /\.(mp3|wav|ogg)$/i.test(f)),
  }),
  "GET /api/log": () => ({ ok: true, log: engine.s.log }),
  "POST /api/config": async (req) => {
    const body = await readBody(req);
    if (!body.cfg) return { ok: false, err: "no cfg" };
    cfg = body.cfg;
    localizeDeep(cfg);
    fs.writeFileSync(CFG_PATH, JSON.stringify(cfg, null, 2));
    engine.setConfig(cfg);
    emit("config", {});
    return { ok: true };
  },
  "POST /api/action": async (req) => {
    const b = await readBody(req);
    const nick = b.nick || "пульт";
    switch (b.type) {
      case "start": engine.start(); break;
      case "pause": engine.pause(); break;
      case "set_time": engine.setTime(+b.sec || 0); break;
      case "add_time": engine.addTime(+b.sec || 0); break;
      case "command": engine.handleCommand(nick, b.cmd || "", !!b.force); break;
      case "spin": engine.spinRoulette(b.id, nick); break;
      case "card": engine.chooseCard(b.nick, +b.num); break;
      case "gift": {
        // иконка из локального каталога, если событие пришло без неё или с внешним URL
        if (b.gift && typeof b.gift === "object") {
          const g = b.gift;
          if (!g.icon || /^https?:\/\//.test(g.icon)) {
            const loc = localIcon(g.name) || localIcon((giftCatalog.find((x) => String(x.id) === String(g.gift_id)) || {}).name);
            if (loc) g.icon = loc;
          }
        }
        engine.handleGift(b.gift); break;
      }
      case "like": engine.handleLikes(+b.count || 1); break;
      case "sub": engine.handleSub(b.nick || "тест"); break;
      case "effect": engine._effect(b.name, +b.dur || 60, { value: +b.value || 2 }); break;
      case "sound": emit("sound", b.sound || {}); break;
      default: return { ok: false, err: "unknown" };
    }
    return { ok: true };
  },
};

/* ---------- HTTP ---------- */
const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, "http://x");
  const key = `${req.method} ${u.pathname}`;
  if (api[key]) {
    if (req.method === "POST" && !keyOk(req, u)) {
      res.writeHead(403, { "content-type": "application/json; charset=utf-8" });
      return res.end(JSON.stringify({ ok: false, err: "key required" }));
    }
    const out = await api[key](req);
    res.writeHead(200, { "content-type": "application/json; charset=utf-8", "access-control-allow-origin": "*",
      "x-efir-instance": process.env.EFIR_INSTANCE || "" });
    return res.end(JSON.stringify(out));
  }
  if (u.pathname === "/events") {
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache",
      connection: "keep-alive", "access-control-allow-origin": "*" });
    res.write("retry: 1000\n\n");
    clients.add(res);
    res.write(`event: state\ndata: ${JSON.stringify(engine.snapshot())}\n\n`);
    req.on("close", () => clients.delete(res));
    return;
  }
  // локальные иконки подарков из каталога лаунчера
  if (u.pathname.startsWith("/gifticons/")) {
    if (!GIFTS_DIR) { res.writeHead(404); return res.end("404"); }
    const dir = path.resolve(GIFTS_DIR);
    let rel = u.pathname.slice(11);
    try { rel = decodeURIComponent(rel); } catch {}
    const file = path.resolve(dir, rel.replace(/^([/\\])+/, ""));
    if (file !== dir && !file.startsWith(dir + path.sep)) { res.writeHead(403); return res.end(); }
    fs.readFile(file, (e, d) => {
      if (e) { res.writeHead(404); return res.end("404"); }
      res.writeHead(200, { "content-type": MIME[path.extname(file)] || "application/octet-stream",
        "cache-control": "public, max-age=86400" });
      res.end(d);
    });
    return;
  }
  // статика
  let p = u.pathname === "/" ? "/panel.html" : u.pathname;
  const file = path.join(PUB, path.normalize(p).replace(/^([/\\])+/, ""));
  if (!file.startsWith(PUB)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (e, d) => {
    if (e) { res.writeHead(404); return res.end("404"); }
    // gifts.js отдаём с переписанными на локальные иконками URL (в файле — CDN tiktok)
    if (giftIconByName.size && path.basename(file) === "gifts.js") {
      const txt = d.toString("utf8").split("\n").map((line) => {
        const m = line.match(/name:"([^"]+)"/);
        if (!m || !/icon:"https?:\/\//.test(line)) return line;
        const loc = localIcon(m[1]);
        return loc ? line.replace(/icon:"https?:\/\/[^"]*"/, `icon:"${loc}"`) : line;
      }).join("\n");
      res.writeHead(200, { "content-type": MIME[".js"] });
      return res.end(txt);
    }
    res.writeHead(200, { "content-type": MIME[path.extname(file)] || "application/octet-stream" });
    res.end(d);
  });
});

server.on("error", (e) => {
  console.error(`EFIR TIMER: не удалось слушать порт ${PORT}: ${e.code || e.message}`);
  process.exit(1);
});
server.listen(PORT, () => console.log(`EFIR TIMER copy: http://localhost:${PORT}`));

/* ---------- TikTok LIVE ---------- */
function connectTikTok() {
  const nick = (cfg.username || "").trim().replace(/^@/, "");
  if (!nick) { console.log("TikTok: username не задан — офлайн-режим (симуляция с пульта)"); return; }
  let TikTok;
  try { ({ TikTokLiveConnection } = require("tiktok-live-connector")); } catch {
    console.log("TikTok: пакет tiktok-live-connector не установлен — офлайн-режим"); return;
  }
  const conn = new TikTokLiveConnection(nick);
  conn.connect().then((st) => {
    console.log(`TikTok: подключено к @${nick} (room ${st.roomId})`);
    emit("ttk", { on: true, nick });
    // полный каталог подарков комнаты
    conn.fetchAvailableGifts?.().then((list) => {
      const map = new Map(giftCatalog.map((g) => [String(g.id), g]));
      for (const g of list || []) {
        const id = String(g.id || g.giftId || "");
        if (id) map.set(id, {
          id, name: g.name || g.giftName || id,
          cost: g.diamondCount || g.cost || g.diamond_count || 0,
          icon: g.icon?.url || g.icon || g.image?.url || "",
        });
      }
      giftCatalog = [...map.values()];
      console.log(`TikTok: каталог подарков — ${giftCatalog.length}`);
    }).catch(() => {});
  }).catch((e) => console.log("TikTok: ошибка подключения —", e.message));

  conn.on("chat", (d) => {
    engine.handleCommand(d.uniqueId, d.comment || "");
    const cs = engine.cardSession;
    if (cs && /^\d{1,2}$/.test((d.comment || "").trim()))
      engine.chooseCard(d.uniqueId, parseInt(d.comment.trim(), 10));
  });
  conn.on("gift", (d) => {
    if (d.repeatEnd === false && d.giftType === 1) return; // ждём конца стрика
    engine.handleGift({
      gift_id: String(d.giftId), ids: [String(d.giftId)],
      name: d.giftName || d.describe || String(d.giftId),
      cost: d.diamondCount || 0, count: d.repeatCount || 1,
      nickname: d.uniqueId, updated_at: "",
      avatar: d.profilePictureUrl || "",
      icon: d.icon?.url || d.icon || d.pictureUrl || "",
    });
  });
  conn.on("like", (d) => engine.handleLikes(d.likeCount || 1, d.uniqueId, d.profilePictureUrl || ""));
  conn.on("subscribe", (d) => engine.handleSub(d.uniqueId, d.profilePictureUrl || ""));
  conn.on("social", (d) => { if (/follow|share/i.test(d.displayType || "")) engine._log(d.displayType); });
  conn.on("disconnected", () => emit("ttk", { on: false }));
}
let TikTokLiveConnection;
if (process.env.EFIR_STANDALONE === "1") connectTikTok();
else console.log("TikTok: встроенный режим — события приходят из лаунчера");
