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

const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8",
  ".mp3": "audio/mpeg", ".wav": "audio/wav", ".ogg": "audio/ogg",
  ".png": "image/png", ".jpg": "image/jpeg", ".webm": "video/webm", ".gif": "image/gif",
  ".woff2": "font/woff2", ".svg": "image/svg+xml" };

let cfg = JSON.parse(fs.readFileSync(CFG_PATH, "utf8"));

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
      case "gift": engine.handleGift(b.gift); break;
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
  // статика
  let p = u.pathname === "/" ? "/panel.html" : u.pathname;
  const file = path.join(PUB, path.normalize(p).replace(/^([/\\])+/, ""));
  if (!file.startsWith(PUB)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (e, d) => {
    if (e) { res.writeHead(404); return res.end("404"); }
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
