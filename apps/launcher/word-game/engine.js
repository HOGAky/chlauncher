// ЛАВКА СЛОВ — игровой движок: уровни, буквы, угадывание, персонажи, пираты.
"use strict";

const now = () => Date.now();
const ALPHABET = "АБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯ".split("");
// Сложность растёт с каждым биомом: free — подаренные буквы, traps — ловушки, ruin — множитель времени до кражи,
// boss — множитель HP босса, mult — множитель очков, hintDelay — сколько секунд подсказка скрыта в начале слова.
const DIFF = [
  { name: "Лёгкий", free: 0, traps: 1, ruin: 1, boss: 1, mult: 1, hintDelay: 0 },
  { name: "Средний", free: 0, traps: 1, ruin: .9, boss: 1.25, mult: 1.5, hintDelay: 0 },
  { name: "Сложный", free: 0, traps: 2, ruin: .75, boss: 1.5, mult: 2, hintDelay: 10 },
  { name: "Эксперт", free: 0, traps: 2, ruin: .6, boss: 2, mult: 3, hintDelay: 20 },
  { name: "Легенда", free: 0, traps: 3, ruin: .5, boss: 2.5, mult: 4, hintDelay: 40 },
];

// действия «стороны зла»: пират, прятки подсказки, смена слова
const EVIL_ACTIONS = new Set(["hide_random", "curse", "change_word"]);

class Engine {
  constructor(cfg, emit) {
    this.cfg = cfg;
    this.emit = emit;
    this.s = {
      packIndex: 0, wordIndex: 0,
      word: "", hint: "", revealed: [], revealedBy: {}, stolen: [],
      solved: false, solving: false,
      pirate: { active: false, timeLeft: 0, user: "" },
      pirateQueue: [], piratePausedUntil: 0,
      points: {}, lastGuessers: [],
      wordNumber: 1,
      boss: null, traps: [], combos: {},
      hintBalance: 0, saveBalance: 0,
      mode: "global",
      // статистика сторон: кто сколько подарков/монет за добро и зло
      sideStats: { good: {}, evil: {} },
    };
    this.recentGifts = []; // последние подарки для виджета-флипа
    // прогресс: {packId: [wordIndex,...]} + рейтинг стримеров
    this.progress = {};
    this.profiles = {};
    this.onSave = null;
    this.log = [];
    this._tick = setInterval(() => this.tick(), 1000);
    this.loadWord(true); // тихо: реплика ведущего в пустоту ни до кого не доходит
  }

  profile() {
    const name = (this.cfg.streamerName || this.cfg.username || "Стример").trim() || "Стример";
    // старый профиль-заглушка «Стример» переезжает на реальное имя
    if (name !== "Стример" && this.profiles["Стример"]) {
      const old = this.profiles["Стример"], cur = this.profiles[name] || (this.profiles[name] = { name, solvedTotal: 0, packs: {}, hintsUsed: 0, donations: 0 });
      cur.solvedTotal += old.solvedTotal || 0; cur.hintsUsed += old.hintsUsed || 0; cur.donations += old.donations || 0;
      for (const [p, n] of Object.entries(old.packs || {})) cur.packs[p] = (cur.packs[p] || 0) + n;
      cur.avatar = cur.avatar || old.avatar;
      delete this.profiles["Стример"];
      this._save();
    }
    if (!this.profiles[name]) this.profiles[name] = { name, solvedTotal: 0, packs: {}, hintsUsed: 0, donations: 0 };
    const pr = this.profiles[name];
    if (this.cfg.streamerAvatar && pr.avatar !== this.cfg.streamerAvatar) { pr.avatar = this.cfg.streamerAvatar; this._save(); }
    return pr;
  }

  // аватарка стримера подхватывается из событий лаунчера (когда ник совпадает с именем профиля)
  _learnAvatar(nick, avatar) {
    const name = (this.cfg.streamerName || this.cfg.username || "").trim();
    if (!name || !avatar || nick !== name) return;
    const pr = this.profiles[name];
    if (pr && !pr.avatar) { pr.avatar = avatar; this._save(); }
  }

  _markSolved() {
    const pack = this._pack(); if (!pack) return;
    const id = pack.id || String(this.s.packIndex);
    const set = this.progress[id] || (this.progress[id] = []);
    if (!set.includes(this.s.wordIndex)) {
      set.push(this.s.wordIndex);
      const pr = this.profile();
      pr.solvedTotal++;
      pr.packs[id] = (pr.packs[id] || 0) + 1;
      // очки стримера для рейтинга: за каждое впервые пройденное слово, с множителем сложности
      const d = this._diff(), pts = Math.round((this.cfg.pointsPerWord || 100) * d.mult);
      pr.points = (pr.points || 0) + pts;
      pr.packPts = pr.packPts || {}; pr.packPts[id] = (pr.packPts[id] || 0) + pts;
      pr.best = Math.max(pr.best || 0, d.level + 1);
      this._save();
    }
  }
  _save() { if (this.onSave) try { this.onSave(); } catch {} }

  statsData() {
    return { progress: this.progress, profiles: this.profiles,
      hintBalance: this.s.hintBalance, saveBalance: this.s.saveBalance, mode: this.s.mode,
      // позиция прохождения: без неё рестарт лаунчера возвращал игру к
      // первому слову первого пака — «прогресс не сохраняется».
      packIndex: this.s.packIndex, wordIndex: this.s.wordIndex, wordNumber: this.s.wordNumber,
      sideStats: this.s.sideStats, recentGifts: this.recentGifts.slice(-50) };
  }
  loadStats(st = {}) {
    this.progress = st.progress || {};
    this.profiles = st.profiles || {};
    this.s.hintBalance = st.hintBalance || 0;
    this.s.saveBalance = st.saveBalance || 0;
    if (st.mode) this.s.mode = st.mode;
    if (Number.isInteger(st.packIndex) && st.packIndex >= 0 && st.packIndex < (this.cfg.packs || []).length)
      this.s.packIndex = st.packIndex;
    const wlen = (this._pack() || {}).words?.length || 0;
    if (Number.isInteger(st.wordIndex) && st.wordIndex >= 0 && st.wordIndex < Math.max(1, wlen))
      this.s.wordIndex = st.wordIndex;
    if (Number.isInteger(st.wordNumber) && st.wordNumber > 0) this.s.wordNumber = st.wordNumber;
    if (st.sideStats) this.s.sideStats = st.sideStats;
    if (st.recentGifts) this.recentGifts = st.recentGifts;
  }

  setConfig(cfg) { this.cfg = cfg; }

  _log(msg) {
    this.log.unshift({ t: new Date().toLocaleTimeString("ru-RU"), msg });
    if (this.log.length > 80) this.log.length = 80;
    this.emit("log", { msg });
  }

  _sound(file, extra = {}) { this.emit("sound", { file, ...extra }); }

  _say(charId, text) {
    const ch = (this.cfg.characters || []).find(c => c.id === charId);
    if (!ch) return;
    this.emit("say", { charId, icon: ch.icon, image: ch.image || "",
      name: ch.name, color: ch.color, text });
  }
  // кто сейчас отвечает за действие: действия можно переназначать в панели, поэтому ищем по действию, а не по id
  _actor(action, fallback) {
    const ch = (this.cfg.characters || []).find(c => c.enabled !== false && c.action === action);
    return ch ? ch.id : fallback;
  }
  _line(ch, key) {
    const ls = (ch.lines && ch.lines[key]) || [];
    return ls.length ? ls[Math.floor(Math.random() * ls.length)] : "";
  }

  /* ---------- слова ---------- */
  _pack() { return (this.cfg.packs || [])[this.s.packIndex] || null; }
  _entry() { const p = this._pack(); return p && p.words[this.s.wordIndex] || null; }

  loadWord(quiet = false) {
    const e = this._entry();
    if (!e) { this.s.word = ""; this.s.revealed = []; return; }
    const w = (e.word || "").toUpperCase();
    this.s.word = w;
    this.s.hint = e.hint || "";
    this.s.revealed = w.split("").map(ch => !/[А-ЯЁA-Z]/i.test(ch));
    this.s.revealedBy = {};
    this.s.stolen = w.split("").map(() => false);
    this.s.lastGuessers = []; // буквы прошлого слова не висят на экране
    this.s.solved = false;
    this.s.combos = {};
    // сложность биома: подаренные буквы, ловушки, задержка подсказки, HP босса
    const D = this._diff();
    const free = this.cfg.freeStartLetters ?? D.free; // подаренные буквы: по умолчанию 0 — только угадывание в чате
    let hidden = w.split("").map((_, i) => i).filter(i => !this.s.revealed[i]);
    if (free > 0 && hidden.length >= 5) for (const i of hidden.slice().sort(() => Math.random() - .5).slice(0, free))
      w.split("").forEach((ch, j) => { if (ch === w[i]) this.s.revealed[j] = true; });
    hidden = hidden.filter(i => !this.s.revealed[i]);
    this.s.traps = (this.cfg.trapEnabled && hidden.length > 2)
      ? hidden.slice().sort(() => Math.random() - .5).slice(0, Math.min(D.traps, hidden.length - 2)) : [];
    this.s.hintHiddenUntil = D.hintDelay ? now() + D.hintDelay * 1000 : 0;
    this.s.hintHiddenBy = "diff";
    // босс-уровень: каждый N-й — HP = буквы * bossHpPerLetter * сложность
    const every = this.cfg.bossEvery || 5;
    const bossLvl = every > 0 && (this.s.wordIndex + 1) % every === 0;
    const hp = Math.round(hidden.length * (this.cfg.bossHpPerLetter || 20) * D.boss);
    this.s.boss = bossLvl ? { hp, maxHp: hp } : null;
    this.emit("state", this.snapshot());
    const prof = (this.cfg.characters || []).find(c => c.role === "host");
    if (prof && !quiet) {
      const line = (this._line(prof, "start") || "Новая загадка! Тема: {theme}")
        .replace("{theme}", (this._pack() || {}).theme || "");
      this._say(prof.id, line);
    }
    this._log(`слово ${this.s.wordNumber}: ${w.replace(/[А-ЯЁA-Z]/gi, "*")} (${(this._pack() || {}).theme})`);
  }

  /* ---------- биомы-этапы: слова категории делятся поровну между биомами ---------- */
  _stages(pack) {
    const n = Math.max(1, (this.cfg.biomes || []).length), W = (pack.words || []).length;
    const done = new Set(this.progress[pack.id] || []), out = [];
    for (let k = 0; k < n; k++) {
      const from = Math.floor(k * W / n), to = Math.floor((k + 1) * W / n);
      let d = 0; for (let i = from; i < to; i++) if (done.has(i)) d++;
      const prev = out[k - 1];
      out.push({ index: k, from, to, total: to - from, done: d, open: !prev || (prev.open && prev.done >= prev.total) });
    }
    return out;
  }
  _diff() {
    const pack = this._pack();
    if (this.cfg.difficultyEnabled === false || !pack || !(pack.words || []).length)
      return { name: "", level: 0, free: 0, traps: 1, ruin: 1, boss: 1, mult: 1, hintDelay: 0 };
    const st = this._stages(pack), k = this._stageOf(pack, this.s.wordIndex).index;
    const level = Math.min(DIFF.length - 1, Math.round(k * (DIFF.length - 1) / Math.max(1, st.length - 1)));
    return { ...DIFF[level], level };
  }
  _stageOf(pack, wi) {
    const st = this._stages(pack);
    return st.find(s => wi >= s.from && wi < s.to) || st[st.length - 1];
  }
  // выбор открытого биома в категории — игра встаёт на первое непройденное слово этого биома
  setStage(pi, bi) {
    const pack = (this.cfg.packs || [])[pi]; if (!pack) return false;
    const st = this._stages(pack)[bi]; if (!st || !st.open || !st.total) return false;
    const done = new Set(this.progress[pack.id] || []);
    let wi = st.from; while (wi < st.to && done.has(wi)) wi++;
    if (wi >= st.to) wi = st.from;
    clearTimeout(this._nextT);
    this.s.mode = "category"; this.s.packIndex = pi; this.s.wordIndex = wi;
    this.s.pirateQueue = []; this.s.pirate = { active: false, timeLeft: 0, user: "" };
    this.loadWord(); this._save();
    return true;
  }

  nextWord() {
    const pack = this._pack(); if (!pack) return;
    if (this.s.mode === "category") {
      const st = this._stageOf(pack, this.s.wordIndex), last = st.index >= this._stages(pack).length - 1;
      let ni = this.s.wordIndex + 1;
      this.s.wordNumber++;
      if (ni >= st.to) { // край биома: дальше пускаем, только когда пройдены все его слова
        const done = new Set(this.progress[pack.id] || []);
        let left = -1; for (let i = st.from; i < st.to; i++) if (!done.has(i)) { left = i; break; }
        if (left >= 0) ni = left;
        else if (last || ni >= pack.words.length) { ni = 0; this.emit("packDone", { packId: pack.id, name: pack.name }); }
        else this.emit("biomeDone", { index: st.index, next: st.index + 1 });
      }
      this.s.wordIndex = ni; this.loadWord();
      this._save();
      return;
    }
    this.s.wordIndex++;
    this.s.wordNumber++;
    if (this.s.wordIndex >= pack.words.length) {
      this.s.wordIndex = 0;
      if (this.s.mode === "global")
        this.s.packIndex = (this.s.packIndex + 1) % this.cfg.packs.length;
      else this.emit("packDone", { packId: pack.id, name: pack.name });
    }
    this.loadWord();
    this._save();
  }
  prevWord() {
    const pack = this._pack(); if (!pack) return;
    if (this.s.wordIndex > 0) this.s.wordIndex--; else {
      this.s.packIndex = (this.s.packIndex - 1 + this.cfg.packs.length) % this.cfg.packs.length;
      this.s.wordIndex = (this._pack().words.length || 1) - 1;
    }
    this.s.wordNumber = Math.max(1, this.s.wordNumber - 1);
    this.loadWord();
  }
  setPack(i, mode) {
    if (i >= 0 && i < this.cfg.packs.length) {
      this.s.packIndex = i; this.s.wordIndex = 0;
      if (mode) this.s.mode = mode;
      this.loadWord();
    }
  }
  setMode(m) { this.s.mode = m === "category" ? "category" : "global"; }

  /* ---------- буквы ---------- */
  _revealIndices(indices, by) {
    const opened = [];
    for (const i of indices) {
      if (!this.s.revealed[i]) { this.s.revealed[i] = true; this.s.revealedBy[i] = by; opened.push(i); }
    }
    if (opened.length) {
      this.emit("reveal", { indices: opened, letter: this.s.word[opened[0]], by });
      this._checkWin(by);
      this.emit("state", this.snapshot());
    }
    return opened;
  }

  guessLetter(nick, letter, avatar = "") {
    if (this.s.solved) return;
    letter = (letter || "").toUpperCase();
    if (!ALPHABET.includes(letter) && !/[A-Z]/.test(letter)) return;
    const s = this.s;
    // уже открыта — игнор с короткой репликой (все позиции этой буквы)
    if (s.word.split("").every((ch, i) => ch !== letter || s.revealed[i])) {
      this._log(`${nick}: буква ${letter} уже открыта`); return;
    }
    const hit = [];
    s.word.split("").forEach((ch, i) => { if (ch === letter) hit.push(i); });
    if (hit.length) {
      // ловушка?
      if (hit.some(i => (s.traps || []).includes(i))) {
        const pen = this.cfg.trapPenalty || 25;
        this._addPoints(nick, -pen, avatar);
        this.emit("trap", { nick, letter, indices: hit, penalty: pen });
        this._log(`${nick} наступил на ловушку ${letter} (-${pen})`);
        s.traps = s.traps.filter(i => !hit.includes(i));
      }
      // комбо-серия
      const win_ = (this.cfg.comboWindowSec || 45) * 1000;
      const cb = s.combos[nick] || { count: 0, t: 0 };
      cb.count = (now() - cb.t < win_) ? cb.count + 1 : 1;
      cb.t = now(); s.combos[nick] = cb;
      const mult = Math.min(cb.count, this.cfg.comboMaxMult || 5);
      const pts = Math.round((this.cfg.pointsPerLetter || 10) * hit.length * mult * this._diff().mult);
      this._addPoints(nick, pts, avatar);
      if (cb.count >= 2)
        this.emit("combo", { nick, streak: cb.count, mult, letter });
      s.lastGuessers.unshift({ nick, letter, avatar, t: now(), mult });
      if (s.lastGuessers.length > 8) s.lastGuessers.length = 8;
      this._revealIndices(hit, nick);
      this._bossDamage(hit.length);
      this._sound("win_chime.mp3");
      this._log(`${nick} угадал букву ${letter} (+${pts}${mult > 1 ? " x" + mult : ""})`);
    } else {
      delete s.combos[nick];
      this._log(`${nick}: буква ${letter} — мимо`);
      this.emit("miss", { nick, letter });
    }
  }

  buyHint(nick, avatar = "") {
    const cost = this.cfg.hintCost || 50;
    const p = this.s.points[nick];
    if (!p || p.pts < cost) {
      this._log(`${nick}: не хватает очков на подсказку (${cost})`);
      return;
    }
    p.pts -= cost;
    const idx = this._randomUnrevealed(1);
    if (!idx.length) return;
    this._say(this._actor("hint", "crow"), `${nick} купил подсказку!`);
    this._revealIndices(idx, nick);
    this._sound("win_chime.mp3");
    this._log(`${nick} купил подсказку за ${cost}`);
  }

  guessWord(nick, text, avatar = "") {
    if (this.s.solved) return;
    const guess = (text || "").toUpperCase().replace(/\s+/g, "");
    if (!guess || guess !== this.s.word.replace(/\s+/g, "")) {
      if (guess) this._log(`${nick}: «${text}» — не то слово`);
      return;
    }
    this._addPoints(nick, this._wordBonus(), avatar);
    this._revealIndices(this.s.word.split("").map((_, i) => i), nick);
    this._win(nick);
  }

  _wordBonus() {
    const unrev = this.s.revealed.filter(r => !r).length;
    return Math.round(((this.cfg.pointsPerWord || 100) + unrev * (this.cfg.pointsPerUnrevealed || 5)) * this._diff().mult);
  }

  _checkWin(by) {
    if (!this.s.solved && this.s.revealed.every(Boolean)) this._win(by);
  }

  _bossDamage(lettersHit) {
    if (!this.s.boss) return;
    const dmg = lettersHit * (this.cfg.bossHpPerLetter || 20);
    this.s.boss.hp = Math.max(0, this.s.boss.hp - dmg);
    this.emit("bossHp", { hp: this.s.boss.hp, maxHp: this.s.boss.maxHp });
  }

  _win(by) {
    if (this.s.solved) return;
    this.s.solved = true;
    if (this.s.boss) {
      this.s.boss.hp = 0;
      this.emit("bossDown", { by });
      this._log(`БОСС повержен (${by || "—"})`);
    }
    if (by) this._addPoints(by, this._wordBonus());
    this._markSolved();
    this._sound("fanfare.mp3");
    this.emit("win", { word: this.s.word, by, boss: !!this.s.boss,
      packId: (this._pack() || {}).id, wordIndex: this.s.wordIndex });
    const prof = (this.cfg.characters || []).find(c => c.role === "host");
    if (prof) this._say(prof.id, this._line(prof, "win") || "Слово разгадано!");
    this._log(`ПОБЕДА: ${this.s.word} (${by || "система"})`);
    this.emit("state", this.snapshot());
    const d = (this.cfg.autoNextDelaySec ?? 8) * 1000;
    clearTimeout(this._nextT);
    if (d > 0) this._nextT = setTimeout(() => this.nextWord(), d);
  }

  _addPoints(nick, pts, avatar = "") {
    if (!nick) return;
    const p = this.s.points[nick] || { pts: 0, avatar };
    p.pts += pts; if (avatar) p.avatar = avatar;
    this.s.points[nick] = p;
  }
  resetPoints() { this.s.points = {}; this.emit("state", this.snapshot()); }

  /* ---------- персонажи / подарки ---------- */
  _matchGift(char, gift) {
    if (!char || !char.gift || !gift) return false;
    // сначала по id подарка, иначе по названию (+ цене, если известна) — для подарков из библиотеки без id
    const cg = char.gift, low = (s) => String(s || "").trim().toLowerCase();
    const a = (gift.ids || [gift.gift_id]).filter(Boolean).map(String), b = (cg.ids || [cg.gift_id]).filter(Boolean).map(String);
    if (a.length && b.some(i => a.includes(i))) return true;
    return !!low(cg.name) && low(cg.name) === low(gift.name) && (!+cg.cost || !+gift.cost || +cg.cost === +gift.cost);
  }

  // учёт подарка в статистике сторон + лента для виджета-флипа
  _recordGift(nick, avatar, gift, side, ch) {
    const rec = { nick, avatar, giftName: gift.name || "", icon: gift.icon || "",
      cost: +gift.cost || 0, count: +gift.count || 1, side, charId: ch?.id || "", t: now() };
    this.recentGifts.push(rec);
    // Обрезка СТАРЫХ записей: length=N отбрасывает новые — после 60
    // подарков лента виджетов замерзала бы навсегда.
    if (this.recentGifts.length > 60) this.recentGifts.splice(0, this.recentGifts.length - 60);
    const tab = this.s.sideStats[side] || (this.s.sideStats[side] = {});
    const st = tab[nick] || (tab[nick] = { n: 0, coins: 0, avatar });
    st.n += rec.count; st.coins += rec.cost * rec.count;
    if (avatar && (avatar.includes("x-signature") || !st.avatar || !st.avatar.includes("x-signature"))) st.avatar = avatar;
    this.emit("giftFeed", { rec, sideStats: this.s.sideStats });
    this._save();
  }

  handleGift(gift = {}) {
    const nick = gift.nickname || gift.uniqueId || "зритель";
    const avatar = gift.avatar || "";
    this._learnAvatar(nick, avatar);
    const chars = (this.cfg.characters || []).filter(c => c.enabled && c.gift);
    const ch = chars.find(c => this._matchGift(c, gift));
    const side = ch && EVIL_ACTIONS.has(ch.action) ? "evil" : "good";
    this._recordGift(nick, avatar, gift, side, ch || null);
    if (!ch) {
      // подарок без привязки — просто очки за щедрость
      const pts = (gift.cost || 0) * (gift.count || 1);
      if (pts > 0) this._addPoints(nick, Math.min(pts, 500), avatar);
      this.emit("alert", { type: "gift", username: nick, nickname: nick, avatar,
        giftName: gift.name || "", giftIcon: gift.icon || "", amount: gift.count || 1,
        result: `+${Math.min(pts, 500)} очков` });
      return;
    }
    this.runAction(ch.id, nick, avatar, gift);
  }

  runAction(charId, nick = "пульт", avatar = "", gift = null) {
    const ch = (this.cfg.characters || []).find(c => c.id === charId);
    if (!ch || !ch.enabled) return;
    const al = (result) => this.emit("alert", {
      type: ch.action, username: nick, nickname: nick, avatar,
      giftName: gift?.name || ch.name,
      giftIcon: gift?.icon || ch.gift?.icon || "",
      amount: gift?.count || 1, charId: ch.id, charIcon: ch.icon, charName: ch.name,
      color: ch.color, result });
    const line = this._line(ch, "act");

    switch (ch.action) {
      case "reveal_random": {
        const n = ch.param || 1;
        const idx = this._randomUnrevealed(n);
        if (!idx.length) { al("нечего открывать"); break; }
        if (line) this._say(ch.id, line);
        this._revealIndices(idx, nick);
        this._sound("win_chime.mp3");
        al(`открыл ${idx.length} букв`);
        break;
      }
      case "hint": {
        const text = this.s.hint || "Подсказки нет";
        this._say(ch.id, (line ? line + " " : "") + text);
        al("подсказка");
        break;
      }
      case "hide_random": {
        this._queuePirate(nick, 1, avatar, ch.id);
        al("АТАКА ПИРАТА!");
        break;
      }
      case "save": {
        const hadPirate = this.s.pirate.active || this.s.pirateQueue.length;
        this._applySave(nick, true); // своё оповещение с персонажем шлём ниже — без дубля
        if (line) this._say(ch.id, line);
        al(hadPirate ? "СЕЙВ!" : `сейв в запас (всего ${this.s.saveBalance})`);
        break;
      }
      case "reveal_half": {
        const un = this.s.word.split("").map((_, i) => i).filter(i => !this.s.revealed[i]);
        const half = un.sort(() => Math.random() - .5).slice(0, Math.ceil(un.length / 2));
        if (line) this._say(ch.id, line);
        this._revealIndices(half, nick);
        this._sound("fanfare.mp3");
        al(`полслова открыто!`);
        break;
      }
      case "roulette_letter": {
        const letters = ALPHABET.slice().sort(() => Math.random() - .5).slice(0, 18);
        const result = letters[Math.floor(Math.random() * letters.length)];
        if (line) this._say(ch.id, line);
        this.emit("roulette", { letters, result, by: nick, charIcon: ch.icon });
        this._sound("wheel.mp3");
        setTimeout(() => {
          const hit = this.s.word.split("").map((c, i) => c === result && !this.s.revealed[i] ? i : -1).filter(i => i >= 0);
          if (hit.length) { this._revealIndices(hit, nick); this._sound("win_chime.mp3"); }
          else this._log(`колесо: ${result} — мимо`);
        }, 3500);
        al(`буква ${result}`);
        break;
      }
      case "reveal_word": {
        if (line) this._say(ch.id, line);
        this._revealIndices(this.s.word.split("").map((_, i) => i), nick);
        al("ВСЁ СЛОВО!");
        break;
      }
      case "grant_hint": { // +N подсказок на баланс автора
        if (line) this._say(ch.id, line);
        this.grantHints(ch.param || 1, ch.name);
        al(`+${ch.param || 1} подсказка на баланс`);
        break;
      }
      case "grant_save": { // +N сейвов в запас
        const n = ch.param || 1;
        if (line) this._say(ch.id, line);
        this.s.saveBalance += n;
        al(`+${n} сейв в запас (всего ${this.s.saveBalance})`);
        this.emit("state", this.snapshot());
        this._save();
        break;
      }
      case "change_word": { // смена слова: новое слово, прогресс стёрт
        this.changeWord(nick, true);
        if (line) this._say(ch.id, line);
        al("слово сменено!");
        break;
      }
      case "curse": { // скрыть подсказку на время
        this.s.hintHiddenUntil = now() + (ch.param || 30) * 1000; this.s.hintHiddenBy = "curse";
        if (line) this._say(ch.id, line);
        this.emit("state", this.snapshot());
        al("подсказка скрыта");
        break;
      }
      default: al("…");
    }
  }

  _randomUnrevealed(n) {
    const un = this.s.word.split("").map((_, i) => i).filter(i => !this.s.revealed[i]);
    return un.sort(() => Math.random() - .5).slice(0, n);
  }

  /* ---------- пират (механика руинера) ---------- */
  _queuePirate(user, count = 1, avatar = "", charId = "") {
    charId = charId || this._actor("hide_random", "pirate"); // кто именно напал — он и будет говорить
    for (let i = 0; i < count; i++) this.s.pirateQueue.push({ user, avatar, charId });
    this.emit("pirate", { queue: this.s.pirateQueue.length });
    this._log(`пират в очереди (${user}), всего ${this.s.pirateQueue.length}`);
    this._startPirateIfIdle();
  }

  _startPirateIfIdle() {
    const s = this.s;
    if (s.pirate.active || !s.pirateQueue.length || s.piratePausedUntil > now()) return;
    const next = s.pirateQueue.shift();
    // запасной сейв срабатывает автоматически
    if (s.saveBalance > 0) {
      s.saveBalance--;
      this.emit("pirate", { active: false, saved: true, by: "запас сейвов", queue: s.pirateQueue.length });
      this.emit("ruinEnd", { stolen: false, saved: true, auto: true, by: "запас" });
      this.emit("state", this.snapshot());
      this._log(`запасной сейв отбил пирата (${next.user}), осталось ${s.saveBalance}`);
      return;
    }
    s.pirate = { active: true, timeLeft: Math.max(8, Math.round((this.cfg.ruinDuration || 60) * this._diff().ruin)),
      user: next.user, avatar: next.avatar, charId: next.charId };
    this._sound("drumroll.mp3");
    this.emit("pirate", { active: true, ruin: true, timeLeft: s.pirate.timeLeft, user: next.user });
    this.emit("state", this.snapshot());
    const pirate = (this.cfg.characters || []).find(c => c.id === (next.charId || "pirate"));
    if (pirate) this._say(pirate.id, this._line(pirate, "act") || "Йо-хо-хо! Отдайте букву!");
    this._log(`руина началась (${next.user}), ${s.pirate.timeLeft}с до кражи`);
  }

  _applySave(nick, quiet = false) {
    const s = this.s;
    if (s.pirate.active) {
      s.pirate = { active: false, timeLeft: 0, user: "" };
      s.piratePausedUntil = now() + (this.cfg.savePauseSec || 4) * 1000;
      this._sound("win_chime.mp3");
      this.emit("pirate", { active: false, saved: true, by: nick });
      this.emit("ruinEnd", { stolen: false, saved: true, by: nick });
      this.emit("state", this.snapshot());
      this._log(`сейв! пират отбит (${nick})`);
      return true;
    }
    if (s.pirateQueue.length) {
      s.pirateQueue.shift();
      s.piratePausedUntil = now() + (this.cfg.savePauseSec || 4) * 1000;
      this.emit("pirate", { active: false, saved: true, by: nick, queue: s.pirateQueue.length });
      this._log(`сейв вынул пирата из очереди (${nick})`);
      return true;
    }
    // пират не активен — сейв уходит в запас
    s.saveBalance++;
    if (!quiet) this.emit("alert", { type: "save", username: nick, nickname: nick,
      result: `сейв в запас! всего ${s.saveBalance}` });
    this.emit("state", this.snapshot());
    this._log(`сейв в запас (${nick}), всего ${s.saveBalance}`);
    this._save();
    return true;
  }

  /* ---------- смена слова ---------- */
  changeWord(by = "", quiet = false) {
    const pack = this._pack(); if (!pack || pack.words.length < 2) return false;
    // в режиме категории слово меняется только внутри текущего биома (сначала на ещё не пройденное)
    let pool = pack.words.map((_, k) => k).filter(k => k !== this.s.wordIndex);
    if (this.s.mode === "category") {
      const st = this._stageOf(pack, this.s.wordIndex), done = new Set(this.progress[pack.id] || []);
      pool = pool.filter(k => k >= st.from && k < st.to);
      const fresh = pool.filter(k => !done.has(k));
      if (fresh.length) pool = fresh;
    }
    if (!pool.length) return false;
    const i = pool[Math.floor(Math.random() * pool.length)];
    this.s.wordIndex = i;
    this.s.pirateQueue = [];
    this.s.pirate = { active: false, timeLeft: 0, user: "" };
    this.loadWord();
    if (!quiet) this.emit("alert", { type: "change_word", username: by, nickname: by,
      result: "слово сменено!" });
    this._sound("cards_deal.mp3");
    this._log(`слово сменено (${by || "система"})`);
    return true;
  }

  _pirateSteal() {
    const s = this.s;
    // сколько букв украсть: шансы из конфига {1:70,2:15,3:10,4:5}
    const ch = this.cfg.pirateStealChances || { 1: 70, 2: 15, 3: 10, 4: 5 };
    const total = Object.values(ch).reduce((a, b) => a + b, 0) || 1;
    let roll = Math.random() * total, want = 1;
    for (const k of Object.keys(ch).map(Number).sort((a, b) => a - b)) {
      roll -= ch[k]; if (roll <= 0) { want = k; break; }
      want = k;
    }
    // жертвы выбираются в момент кражи — ворует 100% хотя бы одну букву
    const avail = Object.keys(s.revealedBy).map(Number).filter(i => s.revealed[i] && !s.stolen[i]);
    if (!avail.length) {
      // открытых нет — уносит скрытую букву навсегда (плитка-флаг, угадывать не нужно)
      const pool = s.word.split("").map((_, i) => i).filter(i => !s.revealed[i]);
      if (!pool.length) { this._startPirateIfIdle(); return; }
      const i = pool[Math.floor(Math.random() * pool.length)];
      s.stolen[i] = true; s.revealed[i] = true;
      if (s.boss) { s.boss.hp = Math.min(s.boss.maxHp, s.boss.hp + (this.cfg.bossHpPerLetter || 20));
        this.emit("bossHp", { hp: s.boss.hp, maxHp: s.boss.maxHp }); }
      this.emit("ruinEnd", { stolen: true, indices: [i], count: 1, permanent: true });
      this.emit("hide", { indices: [i] });
      this._say(s.pirate.charId || "pirate", "Ха-ха! Буква уплыла со мной в трюм — навсегда!");
      this._sound("cards_deal.mp3");
      this._log("пират украл скрытую букву навсегда — какую, не показываем");
      this.emit("state", this.snapshot());
      this._checkWin("pirate");
      return;
    }
    const n = Math.min(want, avail.length);
    const idx = avail.sort(() => Math.random() - .5).slice(0, n);
    for (const i of idx) {
      s.revealed[i] = false;
      delete s.revealedBy[i];
      // пират лечит босса за каждую украденную
      if (s.boss) {
        s.boss.hp = Math.min(s.boss.maxHp, s.boss.hp + (this.cfg.bossHpPerLetter || 20));
      }
    }
    if (s.boss) this.emit("bossHp", { hp: s.boss.hp, maxHp: s.boss.maxHp });
    // какая именно буква украдена — не раскрываем никому
    this.emit("ruinEnd", { stolen: true, indices: idx, count: n });
    this.emit("hide", { indices: idx });
    this._say(s.pirate.charId || "pirate", n === 1
      ? "Ха-ха! Одна буква теперь МОЯ!"
      : `ХА-ХА! Целых ${n} буквы мои!`);
    this._sound("cards_deal.mp3");
    this._log(`пират украл ${n} букв(ы) — какие, не показываем`);
    this.emit("state", this.snapshot());
  }

  /* ---------- подсказки автора ---------- */
  grantHints(n, src = "") {
    n = Math.max(1, Math.floor(n || 0));
    this.s.hintBalance += n;
    this.emit("hints", { balance: this.s.hintBalance, delta: n, src });
    this._log(`+${n} подсказка(и) на баланс (${src || "система"}), всего ${this.s.hintBalance}`);
    this.emit("state", this.snapshot());
  }

  useAuthorHint(nick = "автор") {
    const s = this.s;
    if (s.hintBalance <= 0) { this._log("баланс подсказок пуст"); return false; }
    const idx = this._randomUnrevealed(1);
    if (!idx.length) { this._log("все буквы открыты — подсказка не нужна"); return false; }
    s.hintBalance--;
    this.profile().hintsUsed++;
    this._save();
    this._say(this._actor("hint", "crow"), `${nick} использует подсказку!`);
    this._revealIndices(idx, nick);
    this._sound("win_chime.mp3");
    this.emit("hints", { balance: s.hintBalance, delta: -1 });
    this._log(`подсказка использована (${nick}), осталось ${s.hintBalance}`);
    return true;
  }

  donate(amount, nick = "донат") {
    const rate = this.cfg.donateHintRate || 100;
    const n = Math.floor((+amount || 0) / rate);
    this.profile().donations += +amount || 0;
    this._save();
    this.emit("alert", { type: "donate", username: nick, nickname: nick,
      result: `донат ${amount}₽ → +${n} подсказок` });
    if (n > 0) this.grantHints(n, `донат ${amount}₽`);
    else this._log(`донат ${amount}₽ — меньше цены подсказки (${rate}₽)`);
    return n;
  }

  /* ---------- тик ---------- */
  tick() {
    const s = this.s;
    const hh = s.hintHiddenUntil > now(); // подсказка снова видна — обновляем экран
    if (this._hh && !hh) this.emit("state", this.snapshot());
    this._hh = hh;
    if (s.pirate.active) {
      s.pirate.timeLeft--;
      if (s.pirate.timeLeft <= 0) {
        s.pirate.active = false;
        this.emit("pirate", { active: false, expired: true });
        this._pirateSteal();
        this._startPirateIfIdle();
      } else {
        this.emit("pirateTick", { timeLeft: s.pirate.timeLeft,
          user: s.pirate.user, queue: s.pirateQueue.length });
      }
    } else this._startPirateIfIdle();
  }

  /* ---------- чат ---------- */
  handleChat(nick, text, avatar = "") {
    if (!this.cfg.chatGuessingEnabled) return;
    nick = nick || "зритель";
    this._learnAvatar(nick, avatar);
    text = (text || "").trim();
    if (!text) return;
    const prefix = (this.cfg.wordGuessPrefix || "!слово").toLowerCase();
    if (text.toLowerCase().startsWith(prefix)) {
      this.guessWord(nick, text.slice(prefix.length), avatar);
      return;
    }
    // магазин подсказок за очки
    if (/^!подсказка\b|^!hint\b/i.test(text)) { this.buyHint(nick, avatar); return; }
    const clean = text.toUpperCase().replace(/[^А-ЯЁA-Z\s]/g, "").replace(/\s+/g, " ").trim();
    const noSpace = clean.replace(/\s/g, "");
    // ровно ОДНА буква («к», «К!», «к 😀») — угадывание буквы
    if (/^[А-ЯЁA-Z]$/.test(clean)) { this.guessLetter(nick, clean, avatar); return; }
    // одно слово («картон») — всегда угадывание слова;
    // фраза — только если длина совпадает со словом (иначе обычная болтовня)
    if (/^[А-ЯЁA-Z]{2,}$/.test(noSpace) &&
        (clean.indexOf(" ") < 0 || noSpace.length === this.s.word.replace(/\s/g, "").length))
      this.guessWord(nick, clean, avatar);
  }

  biome() {
    const pack = this._pack() || {};
    // в режиме категории биом определяется этапом (по номеру слова), в глобальном — полем pack.biome
    let biomeIdx = (this.cfg.biomes || []).findIndex(b => b.id === pack.biome);
    if (this.s.mode === "category" && (this.cfg.biomes || []).length && (pack.words || []).length)
      biomeIdx = this._stageOf(pack, this.s.wordIndex).index;
    const b = (this.cfg.biomes || [])[biomeIdx] || null;
    return b ? { ...b, index: biomeIdx, total: (this.cfg.biomes || []).length } : null;
  }

  snapshot() {
    const s = this.s;
    const pack = this._pack() || {};
    const st = s.mode === "category" && (pack.words || []).length ? this._stageOf(pack, s.wordIndex) : null;
    return {
      map: (this.cfg.packs || []).map((p, i) => ({ index: i, id: p.id, name: p.name, theme: p.theme, icon: p.icon, stages: this._stages(p) })),
      pack: { id: pack.id, name: pack.name, theme: pack.theme, icon: pack.icon,
        index: s.packIndex, total: (this.cfg.packs || []).length,
        biome: pack.biome || null },
      biome: this.biome(),
      wordIndex: s.wordIndex, wordsInPack: st ? st.total : (pack.words || []).length,
      level: (this.cfg.packs || []).slice(0, s.packIndex)
        .reduce((n, p) => n + (p.words || []).length, 0) + s.wordIndex + 1,
      totalLevels: (this.cfg.packs || []).reduce((n, p) => n + (p.words || []).length, 0),
      wordNumber: s.wordNumber,
      letters: s.word.split("").map((ch, i) => ({
        ch: s.revealed[i] && !s.stolen[i] ? ch : null, revealed: !!s.revealed[i],
        stolen: !!s.stolen[i],
        by: s.revealedBy[i] || null })),
      hint: s.hintHiddenUntil > now() ? "" : s.hint,
      hintHidden: s.hintHiddenUntil > now(), hintHiddenBy: s.hintHiddenBy || "curse",
      difficulty: (d => ({ level: d.level, name: d.name, mult: d.mult }))(this._diff()),
      solved: s.solved,
      mode: s.mode, packLevel: st ? s.wordIndex - st.from + 1 : s.wordIndex + 1,
      hintBalance: s.hintBalance, saveBalance: s.saveBalance,
      progress: this.progress,
      pirate: { active: s.pirate.active, timeLeft: s.pirate.timeLeft,
        user: s.pirate.user, avatar: s.pirate.avatar, queue: s.pirateQueue.length,
        ruin: s.pirate.active },
      boss: s.boss ? { hp: s.boss.hp, maxHp: s.boss.maxHp } : null,
      hintCost: this.cfg.hintCost || 50,
      top: Object.entries(s.points).sort((a, b) => b[1].pts - a[1].pts)
        .slice(0, 10).map(([nick, p]) => ({ nick, pts: p.pts, avatar: p.avatar })),
      lastGuessers: s.lastGuessers,
      sideStats: s.sideStats,
      recentGifts: this.recentGifts.slice(-30),
      giftActions: (this.cfg.characters || []).filter(c => c.enabled !== false && c.gift)
        .map(c => ({ charId: c.id, charName: c.name, charIcon: c.icon, color: c.color,
          action: c.action, evil: EVIL_ACTIONS.has(c.action),
          gift: { name: c.gift.name || "", cost: +c.gift.cost || 0, icon: c.gift.icon || "" } })),
    };
  }
}

module.exports = { Engine };
