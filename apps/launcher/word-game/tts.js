// ЛАВКА СЛОВ — нейросетевая озвучка реплик персонажей.
// Синтез идёт через лаунчер: GET /tts/render на overlay-сервере (там
// msedge-tts с Sec-MS-GEC v2 — python edge-tts на машинах пользователей нет,
// а самостоятельный websocket-протокол требует DRM-токен Microsoft).
// Лаунчер передаёт WORDGAME_TTS_URL + WORDGAME_TTS_KEY при спавне.
// Без env (standalone legacy) — реплики просто без звука.
"use strict";
const crypto = require("crypto");
const fs = require("fs");
const http = require("http");
const path = require("path");

const DIR = path.join(__dirname, "public", "tts");
if (!fs.existsSync(DIR)) fs.mkdirSync(DIR, { recursive: true });

// [голос, pitchHz, ratePct] — цепочка фолбэков: если голос недоступен, берётся следующий.
const SV = "ru-RU-SvetlanaNeural", OS = "uk-UA-OstapNeural", DM = "ru-RU-DmitryNeural";
const VOICES = {
  professor: [[DM, -10, 0], [OS, -10, 0], [SV, -15, 0]],
  gnome:     [[OS, +15, +10], [SV, +20, +10], [DM, +10, +10]],
  crow:      [[SV, +20, +10], [OS, +15, +15], [DM, 0, +10]],
  fairy:     [[SV, +35, +5], [OS, +25, +10], [DM, +15, +5]],
  pirate:    [[DM, -15, -5], [OS, -15, -5], [SV, -25, -5]],
  dragon:    [[DM, -25, -10], [OS, -25, -10], [SV, -35, -10]],
  wheel:     [[SV, +10, +5], [OS, +5, +5], [DM, 0, 0]],
  royal:     [[SV, -10, -5], [OS, -10, -5], [DM, -10, -5]],
  owl:       [[SV, -15, -10], [OS, -15, -10], [DM, -15, -10]],
  knight:    [[DM, -5, 0], [OS, -5, 0], [SV, -10, 0]],
  ghost:     [[OS, -30, -15], [SV, -30, -15], [DM, -30, -15]],
  jester:    [[OS, +20, +15], [SV, +25, +15], [DM, +15, +15]],
  default:   [[SV, 0, 0], [OS, 0, 0], [DM, 0, 0]],
};

const BASE = process.env.WORDGAME_TTS_URL || "";   // http://127.0.0.1:<port>/tts/render
const KEY = process.env.WORDGAME_TTS_KEY || "";
const queue = [];
let busy = false;
let enabled = !!(BASE && KEY);

const hash = (t, v) => crypto.createHash("md5").update(v + "|" + t).digest("hex").slice(0, 16);

// Одна синтезация через лаунчер → mp3 Buffer (или null).
function synthOnce(voice, pitchHz, ratePct, text) {
  return new Promise((resolve) => {
    if (!BASE) return resolve(null);
    const q = new URLSearchParams({
      t: KEY, voice, pitch: String(pitchHz), rate: String(ratePct), text,
    });
    const req = http.get(`${BASE}?${q}`, { timeout: 35000 }, (res) => {
      if (res.statusCode !== 200) { res.resume(); return resolve(null); }
      const chunks = [];
      res.on("data", (d) => chunks.push(d));
      res.on("end", () => {
        const buf = Buffer.concat(chunks);
        resolve(buf.length > 500 ? buf : null);
      });
      res.on("error", () => resolve(null));
    });
    req.on("timeout", () => { req.destroy(); resolve(null); });
    req.on("error", () => resolve(null));
  });
}

async function synth(text, charId) {
  const chain = VOICES[charId] || VOICES.default;
  for (const [voice, pitch, rate] of chain) {
    try {
      const buf = await synthOnce(voice, pitch, rate, text);
      if (buf) return buf;
    } catch {}
  }
  return null;
}

function speak(text, charId, done) {
  if (!enabled || !text) { done && done(null); return; }
  queue.push({ text, charId, done });
  pump();
}

function pump() {
  if (busy || !queue.length) return;
  busy = true;
  const { text, charId, done } = queue.shift();
  const key = hash(text, charId || "default");
  const file = path.join(DIR, key + ".mp3");
  if (fs.existsSync(file) && fs.statSync(file).size > 500) {
    busy = false; done && done("/tts/" + key + ".mp3"); return pump();
  }
  synth(text, charId).then((buf) => {
    if (buf) {
      try { fs.writeFileSync(file, buf); } catch {}
      busy = false; done && done("/tts/" + key + ".mp3");
    } else {
      busy = false; done && done(null);
    }
    pump();
  });
}

// разогрев: проверяем доступность синтеза при старте; недоступность не
// выключает навсегда — следующая реплика попробует снова (ленивый ретрай).
function warmup(onResult) {
  speak("Проверка голоса", "default", (f) => {
    if (onResult) onResult(!!f);
  });
}

module.exports = { speak, warmup, VOICES, synth };
