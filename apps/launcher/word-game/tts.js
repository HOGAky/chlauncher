// ЛАВКА СЛОВ — нейросетевая озвучка реплик персонажей.
// edge-tts (Microsoft neural voices) генерирует mp3 в public/tts/, файл отдаётся клиентам событием "sound".
"use strict";
const { spawn } = require("child_process");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const DIR = path.join(__dirname, "public", "tts");
if (!fs.existsSync(DIR)) fs.mkdirSync(DIR, { recursive: true });

// [голос, pitch (Hz), rate (%)] — цепочка фолбэков: если голос недоступен, берётся следующий.
// Рабочие: ru-RU-SvetlanaNeural (ж), uk-UA-OstapNeural (м), ru-RU-DmitryNeural (м, бывает недоступен).
const SV = "ru-RU-SvetlanaNeural", OS = "uk-UA-OstapNeural", DM = "ru-RU-DmitryNeural";
const VOICES = {
  professor: [[DM, "-10Hz", "0%"], [OS, "-10Hz", "0%"], [SV, "-15Hz", "0%"]],
  gnome:     [[OS, "+15Hz", "+10%"], [SV, "+20Hz", "+10%"], [DM, "+10Hz", "+10%"]],
  crow:      [[SV, "+20Hz", "+10%"], [OS, "+15Hz", "+15%"], [DM, "0Hz", "+10%"]],
  fairy:     [[SV, "+35Hz", "+5%"], [OS, "+25Hz", "+10%"], [DM, "+15Hz", "+5%"]],
  pirate:    [[DM, "-15Hz", "-5%"], [OS, "-15Hz", "-5%"], [SV, "-25Hz", "-5%"]],
  dragon:    [[DM, "-25Hz", "-10%"], [OS, "-25Hz", "-10%"], [SV, "-35Hz", "-10%"]],
  wheel:     [[SV, "+10Hz", "+5%"], [OS, "+5Hz", "+5%"], [DM, "0Hz", "0%"]],
  royal:     [[SV, "-10Hz", "-5%"], [OS, "-10Hz", "-5%"], [DM, "-10Hz", "-5%"]],
  owl:       [[SV, "-15Hz", "-10%"], [OS, "-15Hz", "-10%"], [DM, "-15Hz", "-10%"]],
  knight:    [[DM, "-5Hz", "0%"], [OS, "-5Hz", "0%"], [SV, "-10Hz", "0%"]],
  ghost:     [[OS, "-30Hz", "-15%"], [SV, "-30Hz", "-15%"], [DM, "-30Hz", "-15%"]],
  jester:    [[OS, "+20Hz", "+15%"], [SV, "+25Hz", "+15%"], [DM, "+15Hz", "+15%"]],
  default:   [[SV, "0Hz", "0%"], [OS, "0Hz", "0%"], [DM, "0Hz", "0%"]],
};

const queue = [];
let busy = false;
let enabled = true;
let pythonCmd = "python"; // или "py"

const hash = (t, v) => crypto.createHash("md5").update(v + "|" + t).digest("hex").slice(0, 16);

function speak(text, charId, done) {
  if (!enabled || !text) { done && done(null); return; }
  queue.push({ text, charId, done });
  pump();
}

function pump() {
  if (busy || !queue.length) return;
  busy = true;
  const { text, charId, done } = queue.shift();
  const chain = VOICES[charId] || VOICES.default;
  const key = hash(text, charId || "default");
  const file = path.join(DIR, key + ".mp3");
  if (fs.existsSync(file) && fs.statSync(file).size > 500) {
    busy = false; done && done("/tts/" + key + ".mp3"); return pump();
  }
  const tryChain = (k) => {
    if (k >= chain.length) { busy = false; done && done(null); return pump(); }
    const [voice, pitch, rate] = chain[k];
    const args = ["-m", "edge_tts", "--voice", voice,
      "--pitch=" + pitch, "--rate=" + rate, "--text", text, "--write-media", file];
    const p = spawn(pythonCmd, args, { windowsHide: true });
    let err = "";
    p.stderr.on("data", d => err += d);
    const to = setTimeout(() => { try { p.kill(); } catch {} }, 25000);
    p.on("error", () => { clearTimeout(to); tryChain(k + 1); });
    p.on("close", (code) => {
      clearTimeout(to);
      if (code === 0 && fs.existsSync(file) && fs.statSync(file).size > 500) {
        busy = false; done && done("/tts/" + key + ".mp3"); return pump();
      }
      tryChain(k + 1);
    });
  };
  tryChain(0);
}

// разогрев: проверяем доступность edge-tts при старте
function warmup(onResult) {
  speak("Проверка голоса", "default", (f) => {
    enabled = !!f;
    if (onResult) onResult(!!f);
  });
}

module.exports = { speak, warmup, VOICES };
