// ЛАВКА СЛОВ — локальный сервер: статика + SSE + API.
// Поток (чат/подарки) приходит извне: лаунчер шлёт события в POST /api/action (см. INTEGRATION.md).
"use strict";
const http = require("http");
const fs = require("fs");
const path = require("path");
const { Engine } = require("./engine");
const tts = require("./tts");

const ROOT = __dirname;
const PUB = path.join(ROOT, "public");
const CFG_PATH = path.join(ROOT, "config.json");
const PORT = +process.env.PORT || 8742;
// Метка инстанса — лаунчер сверяет заголовок при пробе готовности, чтобы
// чужой listener на порту не фальсифицировал readiness (паттерн efir).
const INSTANCE = process.env.WORDGAME_INSTANCE || "";
// Ключ мутирующих эндпоинтов: движок слушает все интерфейсы ради пульта
// по LAN — без ключа любой в сети (или CSRF-страница) управлял бы игрой.
// Пустой env (standalone-запуск) = legacy-режим без ключа.
const TOKEN = process.env.WORDGAME_TOKEN || "";

// Фоновые ошибки не должны ронять сервер игры
process.on("uncaughtException", (e) => console.log("uncaught:", e.message));
process.on("unhandledRejection", (e) => console.log("unhandled:", (e && e.message) || e));

const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8",
  ".mp3": "audio/mpeg", ".wav": "audio/wav", ".ogg": "audio/ogg",
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webm": "video/webm",
  ".gif": "image/gif", ".woff2": "font/woff2", ".svg": "image/svg+xml", ".webp": "image/webp" };

let cfg = JSON.parse(fs.readFileSync(CFG_PATH, "utf8"));

/* ---------- SSE ---------- */
const clients = new Set();
function emit(type, data) {
  const line = `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of clients) { try { res.write(line); } catch {} }
}
// Фирменные реплики RechAI (настоящие нейроголоса): у персонажа играет его подписная фраза.
const TTS_SIG = {
  pirate: "/tts/rechai/pirate.wav",     // Джеймс — хриплый (Gemini)
  fairy: "/tts/rechai/fairy.wav",       // Лея — молодой (Gemini)
  dragon: "/tts/rechai/dragon.wav",     // Филипп — бархатный (SpeechKit)
  crow: "/tts/rechai/crow.wav",         // Арабелла — загадочный (Gemini)
  professor: "/tts/rechai/professor.wav", // Спадс — мудрый (Gemini)
  jester: "/tts/rechai/jester.wav",     // Лиам — энергичный (Gemini)
  royal: "/tts/rechai/royal.wav",       // Джессика — ElevenLabs V4
  knight: "/tts/rechai/knight.wav",     // Бенджамин — тёплый низкий (Gemini)
};
const engine = new Engine(cfg, (type, data) => {
  emit(type, data);
  // нейросетевая озвучка реплик: генерируем mp3 и шлём как звук всем клиентам
  if (type === "say" && (cfg.ttsMode || "edge") === "edge" && cfg.ttsEnabled !== false && data.text) {
    if (TTS_SIG[data.charId])
      emit("sound", { file: TTS_SIG[data.charId], tts: true, title: data.name || "голос" });
    else
      tts.speak(data.text, data.charId, (file) => {
        if (file) emit("sound", { file, tts: true, title: data.name || "голос" });
      });
  }
});
tts.warmup(ok => console.log("TTS (edge-tts):", ok ? "нейроголоса готовы" : "недоступен — реплики без звука"));

/* ---------- прогресс/рейтинг → stats.json ---------- */
const STATS_PATH = path.join(ROOT, "stats.json");
let stats = {};
try { stats = JSON.parse(fs.readFileSync(STATS_PATH, "utf8")); } catch {}
engine.loadStats(stats);
// восстановленная позиция: перезагружаем слово (конструктор грузил pack0/word0).
// Если слово уже пройдено (падение между победой и переходом) — шаг вперёд.
engine.loadWord(true);
{
  const pack = (cfg.packs || [])[engine.s.packIndex];
  if (pack && (engine.progress[pack.id] || []).includes(engine.s.wordIndex)) engine.nextWord();
}
engine.profile(); // переименует старый «Стример» на реальное имя + подтянет аватарку из cfg
const saveStats = () => fs.writeFileSync(STATS_PATH, JSON.stringify(engine.statsData(), null, 2));
engine.onSave = saveStats;

/* ---------- API ---------- */
function readBody(req) {
  return new Promise((res) => {
    let b = "";
    let overflow = false;
    req.on("data", (d) => {
      b += d;
      if (b.length > 2 * 1024 * 1024 && !overflow) { overflow = true; req.destroy(); res({}); }
    });
    req.on("end", () => { if (overflow) return; try { res(JSON.parse(b || "{}")); } catch { res({}); } });
  });
}

// Ключ мутирующих эндпоинтов: query ?key= (страницы дописывают сами —
// инжект ниже) или заголовок x-key. GET и SSE открыты — они read-only.
function keyOk(req) {
  if (!TOKEN) return true;
  const u = new URL(req.url, "http://x");
  return u.searchParams.get("key") === TOKEN || req.headers["x-key"] === TOKEN;
}

// Подключение к стриму вынесено в лаунчер — здесь только приём событий через /api/action
let ttk = { on: false, nick: "", err: "управляется лаунчером", external: true };
let giftLib = [];
try { giftLib = JSON.parse(fs.readFileSync(path.join(PUB, "gifts-lib.json"), "utf8")); } catch {}
let giftCatalog = [];
try { giftCatalog = require(path.join(PUB, "gifts.js")).GIFTS || []; } catch {}

const api = {
  "GET /api/state": () => ({ ok: true, state: engine.snapshot(), cfg }),
  "GET /api/config": () => ({ ok: true, cfg }),
  "GET /api/gifts": () => {
    // библиотека иконок (public/gifts-lib.json) + каталог с id (gifts.js и живой каталог комнаты)
    const key = (n, c) => String(n || "").trim().toLowerCase() + "|" + (+c || 0);
    const map = new Map();
    for (const g of giftLib) map.set(key(g.name, g.coins), { id: "", name: g.name, cost: +g.coins || 0, icon: "/img/" + g.image });
    for (const g of giftCatalog) {
      const e = map.get(key(g.name, g.cost));
      if (e) { if (!e.id) e.id = String(g.id); }
      else map.set(key(g.name, g.cost), { id: String(g.id), name: g.name || "", cost: +g.cost || 0, icon: g.icon || "" });
    }
    return { ok: true, gifts: [...map.values()].sort((a, b) => a.cost - b.cost || a.name.localeCompare(b.name)) };
  },
  "GET /api/sounds": () => ({
    ok: true,
    files: fs.readdirSync(path.join(PUB, "sounds")).filter((f) => /\.(mp3|wav|ogg)$/i.test(f)),
  }),
  "GET /api/log": () => ({ ok: true, log: engine.log }),
  "GET /api/ttk": () => ({ ok: true, ...ttk }),
  "GET /hook/donate": (req) => { // вебхук: ?amount=100&nick=Имя — под капкан донат-алертов
    const u = new URL(req.url, "http://x");
    const n = engine.donate(+u.searchParams.get("amount") || 0, u.searchParams.get("nick") || "донат");
    return { ok: true, hints: n };
  },
  "GET /api/rating": () => ({
    ok: true, profiles: engine.profiles, progress: engine.progress,
    packs: (cfg.packs || []).map(p => ({ id: p.id, name: p.name, icon: p.icon, biome: p.biome, count: p.words.length })),
  }),
  "POST /api/config": async (req) => {
    if (!keyOk(req)) return { ok: false, err: "bad_key" };
    const body = await readBody(req);
    if (!body.cfg) return { ok: false, err: "no cfg" };
    cfg = body.cfg;
    fs.writeFileSync(CFG_PATH, JSON.stringify(cfg, null, 2));
    engine.setConfig(cfg);
    emit("config", {});
    emit("state", engine.snapshot());
    return { ok: true };
  },
  "POST /api/action": async (req) => {
    if (!keyOk(req)) return { ok: false, err: "bad_key" };
    const b = await readBody(req);
    const nick = b.nick || "пульт";
    switch (b.type) {
      case "letter": engine.guessLetter(nick, String(b.letter || "").toUpperCase(), b.avatar || ""); break;
      case "guess": engine.guessWord(nick, b.text || "", b.avatar || ""); break;
      case "chat": engine.handleChat(nick, b.text || "", b.avatar || ""); break;
      case "next": engine.nextWord(); break;
      case "prev": engine.prevWord(); break;
      case "pack": engine.setPack(+b.index || 0, b.mode); break;
      case "mode": engine.setMode(b.mode); break;
      case "stage": return { ok: engine.setStage(+b.pack, +b.biome) };
      case "menu": emit("menu", { open: b.open !== false }); break;
      case "hint_use": engine.useAuthorHint(nick); break;
      case "hint_grant": engine.grantHints(+b.count || 1, "пульт"); break;
      case "donate": engine.donate(+b.amount || 0, nick); break;
      case "action": engine.runAction(b.charId, nick); break;
      case "pirate": engine._queuePirate(nick, +b.count || 1); break;
      case "save": engine._applySave(nick); break;
      case "change_word": engine.changeWord(nick); break;
      case "gift": engine.handleGift(b.gift); break;
      case "reset_points": engine.resetPoints(); break;
      case "say": engine._say(b.charId, b.text || ""); break;
      case "ttk_connect": case "ttk_disconnect": break; // потоком управляет лаунчер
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
      ...(INSTANCE ? { "x-wordgame-instance": INSTANCE } : {}) });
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
  let p = u.pathname === "/" ? "/panel.html" : u.pathname;
  const file = path.join(PUB, path.normalize(p).replace(/^([/\\])+/, ""));
  if (!file.startsWith(PUB)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (e, d) => {
    if (e) { res.writeHead(404); return res.end("404"); }
    // Страницы ходят в /api/* относительными fetch — дописываем key из
    // query страницы одной точкой, не трогая разметку виджетов/панелей.
    if (TOKEN && path.extname(file) === ".html") {
      const inj = '<script>(function(){var k=new URLSearchParams(location.search).get("key");if(!k)return;' +
        'var f=window.fetch;window.fetch=function(u,o){if(typeof u==="string"&&u.indexOf("/api/")===0&&u.indexOf("key=")===-1)' +
        'u=u+(u.indexOf("?")===-1?"?":"&")+"key="+encodeURIComponent(k);return f.call(this,u,o)};})();</script>';
      const txt = d.toString("utf8");
      const at = txt.indexOf("<head>");
      if (at !== -1) d = Buffer.from(txt.slice(0, at + 6) + inj + txt.slice(at + 6), "utf8");
    }
    res.writeHead(200, { "content-type": MIME[path.extname(file)] || "application/octet-stream" });
    res.end(d);
  });
});

server.listen(PORT, () => console.log(`ЛАВКА СЛОВ: http://localhost:${PORT}`));

/* ---------- Поток стрима ---------- */
// Подключение к TikTok живёт в лаунчере. Игра получает события через POST /api/action:
//   {"type":"chat","nick":"user","text":"сообщение","avatar":"url"}
//   {"type":"gift","gift":{"nickname":"user","giftName":"Rose","cost":1,"count":5,"avatar":"url","icon":"url","gift_id":"5655"}}
// Формат подарка для handleGift — см. INTEGRATION.md.
