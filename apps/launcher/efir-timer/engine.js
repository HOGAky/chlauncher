// EFIR TIMER copy — игровой движок: таймер, триггеры, рулетки, карты, кошельки.
// Совместим со структурой marfaleyConfig из preferences.json EFIR.
"use strict";

const now = () => Date.now();

class Engine {
  constructor(cfg, emit) {
    this.cfg = cfg;
    this.emit = emit; // (type, data)
    this.s = {
      timeLeft: cfg.initialTime || 120,
      running: false,
      oppTime: cfg.initialTime || 120,
      oppRunning: false,
      freezeUntil: 0,
      reversed: false,   // разворот — переключатель без таймера (как в EFIR): живёт до повторного триггера
      // руинер — отдельный отсчёт как в EFIR: очередь + активный + пауза после сейва
      ruinerQueue: [],
      ruiner: { isActive: false, timeLeft: 0, user: { username: "", avatar: "" } },
      ruinerPausedUntil: 0,
      spinBusyUntil: 0,
      multUntil: 0, multValue: 1,
      debuffUntil: 0, debuffValue: 1,
      donors: {},          // ник -> всего монет (для топ-донатера)
      combo: 0,            // цепочка прокрутов подряд
      lastIntSec: -1,
      likeTotal: 0,
      likeProgress: 0,     // прогресс до срабатывания likeTime
      likeSpinProgress: 0, // прогресс до рулетки за лайки
      subCount: 0,
      uptimeStart: now(),
      totalAdded: 0, totalSubbed: 0,
      log: [],
    };
    this.cardSession = null; // {rouletteId, slots, byUser, until}
    this._last = now();
    this._timer = setInterval(() => this._tick(), 200);
  }

  /* ---------- helpers ---------- */
  frozen()    { return this.s.freezeUntil > now(); }
  reversed()  { return this.s.reversed; }
  ruined()    { return this.s.ruiner.isActive; }
  mult()      { return this.s.multUntil > now() ? this.s.multValue : 1; }
  debuff()    { return this.s.debuffUntil > now() ? this.s.debuffValue : 1; }
  shielded()  { return this.frozen(); }

  snapshot() {
    return {
      t: Math.max(0, this.s.timeLeft),
      oppT: Math.max(0, this.s.oppTime),
      running: this.s.running,
      frozen: this.frozen(), reversed: this.reversed(), ruined: this.ruined(),
      mult: this.mult(), debuff: this.debuff(),
      freezeLeft: Math.max(0, Math.ceil((this.s.freezeUntil - now()) / 1000)),
      multLeft: Math.max(0, Math.ceil((this.s.multUntil - now()) / 1000)),
      debuffLeft: Math.max(0, Math.ceil((this.s.debuffUntil - now()) / 1000)),
      ruiner: { isActive: this.s.ruiner.isActive, timeLeft: Math.ceil(this.s.ruiner.timeLeft),
        user: this.s.ruiner.user, queueCount: this.s.ruinerQueue.length,
        totalSavesNeeded: (this.s.ruiner.isActive ? 1 : 0) + this.s.ruinerQueue.length },
      likeTotal: this.s.likeTotal, likeProgress: this.s.likeProgress,
      likeSpinProgress: this.s.likeSpinProgress,
      subCount: this.s.subCount,
      uptimeStart: this.s.uptimeStart,
      topDonors: Object.entries(this.s.donors).sort((a,b)=>b[1]-a[1]).slice(0,10),
      styles: this.cfg.styles,
      cardSession: this.cardSession
        ? { rouletteId: this.cardSession.rouletteId, byUser: this.cardSession.byUser,
            until: this.cardSession.until, count: this.cardSession.slots.length }
        : null,
    };
  }

  _log(msg) {
    this.s.log.unshift({ at: now(), msg });
    this.s.log.length = Math.min(this.s.log.length, 200);
    this.emit("log", { msg });
  }

  _addTime(sec, who = "self") {
    if (who === "opponent" || who === "all") this.s.oppTime += sec;
    if (who === "self" || who === "all") {
      this.s.timeLeft += sec;
      sec > 0 ? (this.s.totalAdded += sec) : (this.s.totalSubbed -= sec);
      this.emit("float", { delta: sec });
    }
  }

  _float(v) { this.emit("float", { delta: v }); }

  /* ---------- основной тик ---------- */
  _tick() {
    const t = now();
    const dt = (t - this._last) / 1000;
    this._last = t;
    if (this.s.running && !this.frozen() && this.s.timeLeft > 0) {
      if (this.reversed()) this.s.timeLeft += dt;
      else this.s.timeLeft -= dt;
      if (this.s.timeLeft <= 0) { this.s.timeLeft = 0; this.s.reversed = false; this.emit("ended", {}); }
    }
    // руинер: отдельный отсчёт — по нулю крутится рулетка "ЗАРУИНЕНО!"
    if (this.s.ruiner.isActive) {
      this.s.ruiner.timeLeft -= dt;
      if (this.s.ruiner.timeLeft <= 0) {
        this.s.ruiner.isActive = false; this.s.ruiner.timeLeft = 0;
        this._fireRuinerTimeout();
      }
    }
    // следующий руинер из очереди (пауза 4с после сейва; ждём конца прокрута/карт)
    if (!this.s.ruiner.isActive && this.s.ruinerQueue.length &&
        this.s.ruinerPausedUntil <= t && !this.cardSession && this.s.spinBusyUntil <= t) {
      const next = this.s.ruinerQueue.shift();
      const dur = this.cfg.ruinerDuration || 60;
      this.s.ruiner = { isActive: true, timeLeft: dur, user: next };
      this.emit("effect", { type: "ruiner", on: true, until: t + dur * 1000, flash: true, user: next.username });
      this._log(`РУИНЕР запущен (${next.username}) — ${dur}с до прокрута`);
    }
    if (this.s.oppRunning && this.s.oppTime > 0) this.s.oppTime -= dt;
    // естественное истечение эффектов -> effect off
    this._fxPrev = this._fxPrev || {};
    const fxNow = {
      freeze: this.frozen(), reverse: this.reversed(), ruiner: this.ruined(),
      multiplier: this.s.multUntil > t, debuff: this.s.debuffUntil > t,
    };
    for (const k in fxNow) {
      if (this._fxPrev[k] && !fxNow[k]) this.emit("effect", { type: k, on: false, expired: true });
      this._fxPrev[k] = fxNow[k];
    }
    // звук последних 10 секунд
    const sec = Math.floor(this.s.timeLeft);
    if (sec !== this.s.lastIntSec) {
      this.s.lastIntSec = sec;
      const ls = this.cfg.lowTimeSound;
      if (ls && ls.enabled !== false && sec <= 10 && sec > 0 && this.s.running && !this.frozen())
        this.emit("lowtime", { t: sec });
    }
    // таймаут выбора карты
    if (this.cardSession && this.cardSession.until <= t) {
      const cs = this.cardSession;
      this.cardSession = null;
      const idx = Math.floor(Math.random() * cs.slots.length);
      this._log(`карта по таймауту: #${idx + 1}`);
      this._resolveSlot(cs.roulette, cs.slots[idx], cs.byUser, idx);
    }
    this.emit("tick", {
      t: this.s.timeLeft, oppT: this.s.oppTime, running: this.s.running,
      frozen: this.frozen(), reversed: this.reversed(), ruined: this.ruined(),
      mult: this.mult(), debuff: this.debuff(),
      likeTotal: this.s.likeTotal, likeProgress: this.s.likeProgress,
      likeSpinProgress: this.s.likeSpinProgress, subCount: this.s.subCount,
      uptimeStart: this.s.uptimeStart,
      freezeUntil: this.s.freezeUntil,
      freezeLeft: Math.max(0, Math.ceil((this.s.freezeUntil - t) / 1000)),
      multLeft: Math.max(0, Math.ceil((this.s.multUntil - t) / 1000)),
      debuffLeft: Math.max(0, Math.ceil((this.s.debuffUntil - t) / 1000)),
      ruiner: { isActive: this.s.ruiner.isActive, timeLeft: Math.ceil(this.s.ruiner.timeLeft),
        user: this.s.ruiner.user, queueCount: this.s.ruinerQueue.length,
        totalSavesNeeded: (this.s.ruiner.isActive ? 1 : 0) + this.s.ruinerQueue.length },
      cardUntil: this.cardSession ? this.cardSession.until : 0,
    });
  }

  /* ---------- эффекты ---------- */
  _effect(name, dur, extra = {}) {
    const s = this.s;
    const until = now() + dur * 1000;
    // разворот — переключатель: срабатывание включает/выключает, таймера нет
    if (name === "reverse") {
      s.reversed = !s.reversed;
      this.emit("effect", { type: "reverse", on: s.reversed, flash: s.reversed, expired: !s.reversed });
      this._log(`эффект reverse → ${s.reversed ? "ВКЛ" : "ВЫКЛ"}`);
      return;
    }
    if (name === "freeze")     { s.freezeUntil = until; }
    if (name === "unfreeze")   { s.freezeUntil = 0; this.emit("effect", { type: "freeze", on: false }); this.emit("effect", { type: "unfreeze", on: true, flash: true }); }
    if (name === "ruiner")     { return this._queueRuiner(extra.user || "зритель", extra.count || 1); }
    if (name === "save")       { return this._applySave(extra.count || 1); }
    if (name === "multiplier") { s.multUntil = until; s.multValue = extra.value || 2; }
    if (name === "debuff")     { s.debuffUntil = until; s.debuffValue = extra.value || 2; }
    if (name !== "unfreeze" && name !== "save")
      this.emit("effect", { type: name, on: true, until, flash: name === "freeze" || name === "reverse" || name === "ruiner" });
    this._log(`эффект ${name}${dur ? ` ${dur}с` : ""}`);
  }

  /* ---------- руинер (EFIR-механика: очередь -> отсчёт -> рулетка ЗАРУИНЕНО) ---------- */
  _queueRuiner(user, count = 1, avatar = "") {
    for (let i = 0; i < count; i++)
      this.s.ruinerQueue.push({ username: user || "зритель", avatar });
    this.emit("effect", { type: "ruiner_queue", on: true, count: this.s.ruinerQueue.length });
    this._log(`руинер в очередь x${count} (всего ${this.s.ruinerQueue.length + (this.s.ruiner.isActive ? 1 : 0)})`);
  }

  _applySave(count = 1) {
    let saved = 0;
    for (let i = 0; i < count; i++) {
      if (this.s.ruiner.isActive)      { this.s.ruiner.isActive = false; this.s.ruiner.timeLeft = 0; saved++; }
      else if (this.s.ruinerQueue.length) { this.s.ruinerQueue.shift(); saved++; }
    }
    if (saved) {
      this.s.ruinerPausedUntil = now() + 4000; // как в EFIR: 4с пауза очереди после сейва
      this.emit("effect", { type: "ruiner", on: false });
    }
    this.emit("effect", { type: "save", on: true, flash: true });
    this._log(saved ? `СЕЙВ x${saved} — руинер остановлен` : "СЕЙВ впустую");
    return saved;
  }

  // дотикал руинер -> служебная рулетка "+N СЕК" (N = random(ruinerMinTime..ruinerMaxTime))
  _fireRuinerTimeout() {
    const lo = this.cfg.ruinerMinTime ?? 60, hi = this.cfg.ruinerMaxTime ?? 300;
    const pal = [this.cfg.styles?.roulettePrimary || "#6366f1",
                 this.cfg.styles?.rouletteSecondary || "#f59e0b"];
    const slots = [];
    for (let i = 0; i < 15; i++) {
      const v = Math.floor(Math.random() * (hi - lo + 1)) + lo;
      slots.push({ id: "ruiner_slot_" + i, label: `+${v} СЕК`, type: "add_time",
        value: v, chance: 10, color: pal[i % 2], isEnabled: true, target: "self" });
    }
    this._log("руинер дотикал — рулетка ЗАРУИНЕНО!");
    this._spinRoulette({ id: "ruiner_timeout", name: "ЗАРУИНЕНО!", mode: "strip",
      slots, isEnabled: true }, this.s.ruiner.user?.username || "зритель");
  }

  /* ---------- подарки ---------- */
  handleGift(gift) {
    const c = this.cfg;
    const ids = (gift.ids || [gift.gift_id || gift.id]).map(String);
    const cost = gift.cost || gift.diamondCount || 0;
    const nick = gift.nickname || gift.uniqueId || "зритель";
    const match = (g) => g && g.ids && ids.some((i) => g.ids.map(String).includes(i));
    const shieldOK = !this.shielded();
    const amt = cost * (gift.count || 1);
    const avatar = gift.avatar || gift.profilePictureUrl || "";
    // иконка подарка: из события, либо из карточки подарка в конфиге/каталоге
    const iconOf = (g) => (g && g.icon) || "";
    const cfgGift = [c.giftFreeze, c.giftUnfreeze, c.giftReverse, c.giftRuiner, c.giftSave,
                     c.giftSetTime, c.giftReset, c.giftMultiplier, c.giftDebuff,
                     ...(c.penalties || []).map(p => p.gift),
                     ...(c.customGifts || []).map(g => g.gift),
                     ...(c.roulettes || []).flatMap(r => r.triggerGifts || [])]
                    .find(g => match(g));
    const giftIcon = gift.icon || gift.pictureUrl || iconOf(cfgGift) || "";
    // donationAmount: триггер срабатывает при сумме доната >= порога (без подарка)
    const amtOK = (f) => { const v = parseFloat(f); return v > 0 && amt >= v; };

    // alert-события для окон (аналог broadcastAlert в EFIR)
    const alerts = [];
    const al = (type, extra = {}) => alerts.push({
      type, username: nick, nickname: nick, avatar,
      giftName: gift.name || "", giftIcon, amount: gift.count || 1, ...extra,
    });

    // топ-донатер: считаем монеты
    if (cost > 0) {
      this.s.donors[nick] = (this.s.donors[nick] || 0) + cost * (gift.count || 1);
    }

    // БОНУС: рандомные секунды за донат (bonusMin..bonusMax)
    if (c.bonusEnabled && amt > 0 && shieldOK) {
      const lo = c.bonusMin ?? 60, hi = c.bonusMax ?? 300;
      const b = Math.round(lo + Math.random() * Math.max(0, hi - lo));
      this._addTime(b);
      al("gift", { timeAdded: b });
      this._log(`бонус +${b}с (${nick})`);
    }

    // прямые триггеры работают в обоих режимах (подарок -> эффект сразу)
    if ((match(c.giftFreeze) || amtOK(c.freezeDonationAmount)) && c.isFreezeEnabled && (shieldOK)) {
      this._effect("freeze", c.freezeDuration || 300); this._cmdSound("freeze"); al("freeze");
    }
    if ((match(c.giftUnfreeze) || amtOK(c.unfreezeDonationAmount)) && c.giftUnfreeze) { this._effect("unfreeze", 0); this._cmdSound("unfreeze"); al("unfreeze"); }
    if (match(c.giftReverse) && c.isReverseEnabled && (shieldOK || c.reverseWorksWhenShielded)) {
      this._effect("reverse"); this._cmdSound("reverse"); al("reverse_time");
    }
    if ((match(c.giftRuiner) || amtOK(c.ruinerDonationAmount)) && c.isRuinerEnabled && (shieldOK || c.ruinerWorksWhenShielded)) {
      this._queueRuiner(nick, 1, avatar); this._cmdSound("ruin"); al("ruiner");
    }
    // сейв работает только когда руинер активен/в очереди (как в EFIR)
    if ((match(c.giftSave) || amtOK(c.saveDonationAmount)) && c.giftSave && (shieldOK || c.saveWorksWhenShielded)
        && (this.s.ruiner.isActive || this.s.ruinerQueue.length)) {
      if (this._applySave(1)) { this._cmdSound("save"); al("save"); }
    }
    if ((match(c.giftSetTime) || amtOK(c.setTimeDonationAmount)) && c.isSetTimeEnabled && shieldOK) {
      this.s.timeLeft = c.setTimeValue || 300; this._cmdSound("settime");
      this.emit("set", { t: this.s.timeLeft }); al("special", { isSpecial: true });
    }
    if ((match(c.giftReset) || amtOK(c.resetDonationAmount)) && c.isResetEnabled && shieldOK) {
      this.s.timeLeft = 0; this.s.reversed = false; this._cmdSound("reset"); this.emit("set", { t: 0 }); al("special", { isSpecial: true });
    }
    if ((match(c.giftMultiplier) || amtOK(c.multiplierDonationAmount)) && c.isMultiplierGiftEnabled && shieldOK) {
      this._effect("multiplier", c.multiplierDuration || 60, { value: c.multiplierValue || 2 }); al("special", { isSpecial: true });
    }
    if ((match(c.giftDebuff) || amtOK(c.debuffDonationAmount)) && c.isDebuffGiftEnabled && shieldOK) {
      this._effect("debuff", c.debuffDuration || 60, { value: c.debuffValue || 2 }); al("special", { isSpecial: true });
    }
    // штрафы
    for (const p of c.penalties || []) {
      if (p.isEnabled && match(p.gift) && (shieldOK || p.worksWhenShielded)) {
        this._addTime(-(p.penaltyAmount || 0));
        this._cmdSound("penalty:" + p.id);
        al("gift", { timeAdded: -(p.penaltyAmount || 0) });
        this._log(`штраф -${p.penaltyAmount}с (${gift.name})`);
      }
    }
    // кастомные подарки
    for (const g of c.customGifts || []) {
      if (g.isEnabled && match(g.gift) && (shieldOK || g.worksWhenShielded)) {
        const v = (g.type === "sub" ? -1 : 1) * (g.value || 0);
        this._addTime(v); this._cmdSound("custom:" + g.id);
        al("gift", { timeAdded: v });
        this._log(`кастом ${g.type === "sub" ? "-" : "+"}${g.value}с (${gift.name})`);
      }
    }
    // дефолт: подарок без правила
    if (c.defaultGiftsEnabled && cost > 0 && shieldOK) {
      const any = this._matchedAny(ids);
      if (!any) {
        const v = (c.defaultGiftSeconds || 1) * this.mult() / this.debuff();
        this._addTime(v); al("gift", { timeAdded: v });
      }
    }
    // триггер-рулетки по подарку
    for (const r of c.roulettes || []) {
      if (!r.isEnabled || r.triggerType !== "gift") continue;
      if ((r.triggerGifts || []).some((g) => match(g))) { this.spinRoulette(r.id, nick); al("roulette"); }
    }
    // подарок под щитом (ничего не сработало) — как в EFIR
    if (!alerts.length && cost > 0 && !shieldOK) al("frozen_gift");
    for (const a of alerts) this.emit("alert", a);
    this.emit("state", this.snapshot());
  }

  _matchedAny(ids) {
    const c = this.cfg;
    const m = (g) => g && g.ids && ids.some((i) => g.ids.map(String).includes(i));
    if ([c.giftFreeze, c.giftUnfreeze, c.giftReverse, c.giftRuiner, c.giftSave,
         c.giftSetTime, c.giftReset, c.giftMultiplier, c.giftDebuff].some(m)) return true;
    if ((c.penalties || []).some((p) => m(p.gift))) return true;
    if ((c.customGifts || []).some((g) => m(g.gift))) return true;
    if ((c.roulettes || []).some((r) => (r.triggerGifts || []).some(m))) return true;
    return false;
  }

  _cmdSound(key) {
    const w = (this.cfg.walletCommands || {})[key];
    if (w && w.sound) this.emit("sound", w.sound);
  }

  /* ---------- лайки / подписки ---------- */
  handleLikes(count, nick = "лайки", avatar = "") {
    const c = this.cfg;
    this.s.likeTotal += count;
    this.emit("alert", { type: "like", username: nick, nickname: nick, avatar, amount: count });
    if (c.likesEnabled) {
      this.s.likeProgress += count;
      while (this.s.likeProgress >= (c.likeThreshold || 100)) {
        this.s.likeProgress -= c.likeThreshold || 100;
        if (!this.shielded() || c.likesWorksWhenShielded)
          this._addTime((c.likeTime || -1) * this.mult() / this.debuff());
        if (c.likesSound && c.likesSound.id) this.emit("sound", c.likesSound);
        this._cmdSound("likes");
      }
    }
    for (const r of c.roulettes || []) {
      if (!r.isEnabled || r.triggerType !== "like" || !r.likesThreshold) continue;
      this.s.likeSpinProgress += count;
      if (this.s.likeSpinProgress >= r.likesThreshold) {
        this.s.likeSpinProgress -= r.likesThreshold;
        this.spinRoulette(r.id, "лайки");
      }
    }
  }

  handleSub(nick, avatar = "") {
    const c = this.cfg;
    this.s.subCount++;
    this.emit("alert", { type: "follow", username: nick || "зритель", nickname: nick || "зритель", avatar });
    if (c.subsEnabled && (!this.shielded() || c.subsWorksWhenShielded)) {
      this._addTime((c.subTime || 5) * this.mult() / this.debuff());
      if (c.subsSound && c.subsSound.id) this.emit("sound", c.subsSound);
      this._cmdSound("subs");
    }
    this._log(`подписка: ${nick || "?"}`);
  }

  /* ---------- чат-команды (кошелёк) ---------- */
  handleCommand(nick, text, force = false) {
    const c = this.cfg;
    const m = text.trim().match(/^!(\S+)/);
    if (!m) return;
    const cmd = "!" + m[1].toLowerCase();
    // в прямом режиме команды зрителей отключены — только подарки; пульт шлёт force
    if (!force) return;
    for (const [key, w] of Object.entries(c.walletCommands || {})) {
      if (!w.command || w.command.toLowerCase() !== cmd) continue;
      if (this._walletBlockedByShield(key)) {
        this.emit("chatout", { text: `${nick}: заблокировано щитом` });
        this._log(`${nick}: ${cmd} заблокировано щитом`);
        return;
      }
      this._runWalletKey(key, nick);
      if (w.sound) this.emit("sound", w.sound);
      return;
    }
  }

  _priceOf(key) {
    const c = this.cfg;
    const g = {
      freeze: c.giftFreeze, unfreeze: c.giftUnfreeze, reverse: c.giftReverse,
      ruin: c.giftRuiner, save: c.giftSave, settime: c.giftSetTime, reset: c.giftReset,
    }[key];
    if (g && g.cost) return g.cost;
    if (key.startsWith("penalty:")) {
      const p = (c.penalties || []).find((x) => "penalty:" + x.id === key);
      return (p && p.gift && p.gift.cost) || 0;
    }
    if (key.startsWith("custom:")) {
      const p = (c.customGifts || []).find((x) => "custom:" + x.id === key);
      return (p && p.gift && p.gift.cost) || 0;
    }
    if (key.startsWith("roulette:")) {
      const r = (c.roulettes || []).find((x) => "roulette:" + x.id === key);
      return (r && r.triggerGifts && r.triggerGifts[0] && r.triggerGifts[0].cost) || 0;
    }
    return 0;
  }

  // блокирует ли щит команду кошелька (монеты не списываются)
  _walletBlockedByShield(key) {
    if (!this.shielded()) return false;
    const c = this.cfg;
    if (key === "reverse")  return !c.reverseWorksWhenShielded;
    if (key === "ruin")     return !c.ruinerWorksWhenShielded;
    if (key === "save")     return !c.saveWorksWhenShielded;
    if (key === "settime" || key === "reset") return true;
    if (key.startsWith("penalty:")) return true;
    if (key.startsWith("custom:")) {
      const g = (c.customGifts || []).find((x) => "custom:" + x.id === key);
      return g && g.type === "sub";
    }
    return false; // щит/разморозка/рулетки — разрешены
  }

  _runWalletKey(key, nick) {
    const c = this.cfg;
    if (key === "freeze")   return this._effect("freeze", c.freezeDuration || 300);
    if (key === "unfreeze") return this._effect("unfreeze", 0);
    if (key === "reverse")  return this._effect("reverse");
    if (key === "ruin")     return this._queueRuiner(nick);
    if (key === "save")     return this._applySave(1);
    if (key === "settime")  { this.s.timeLeft = c.setTimeValue || 300; return this.emit("set", { t: this.s.timeLeft }); }
    if (key === "reset")    { this.s.timeLeft = 0; this.s.reversed = false; return this.emit("set", { t: 0 }); }
    if (key.startsWith("penalty:")) {
      const p = (c.penalties || []).find((x) => "penalty:" + x.id === key);
      if (p) this._addTime(-(p.penaltyAmount || 0));
      return;
    }
    if (key.startsWith("custom:")) {
      const g = (c.customGifts || []).find((x) => "custom:" + x.id === key);
      if (g) this._addTime((g.type === "sub" ? -1 : 1) * (g.value || 0));
      return;
    }
    if (key.startsWith("roulette:")) return this.spinRoulette(key.slice(9), nick);
  }

  /* ---------- рулетки ---------- */
  _pick(slots) {
    const active = slots.filter((s) => s.isEnabled !== false);
    const total = active.reduce((a, s) => a + (s.chance || 1), 0) || 1;
    let r = Math.random() * total;
    for (const s of active) { r -= s.chance || 1; if (r <= 0) return s; }
    return active[active.length - 1];
  }

  spinRoulette(id, byUser = "пульт") {
    const r = (this.cfg.roulettes || []).find((x) => x.id === id);
    if (r) this._spinRoulette(r, byUser);
  }

  _spinRoulette(r, byUser = "пульт") {
    const slots = (r.slots || []).filter((s) => s.isEnabled !== false);
    if (!slots.length) return;
    // комбо: extra_spin увеличивает цепочку, обычный запуск начинает с 1
    if (byUser === "extra_spin") this.s.combo++; else this.s.combo = 1;
    if (this.s.combo > 1) this.emit("combo", { count: this.s.combo, roulette: r.name });
    this._log(`рулетка "${r.name}" от ${byUser}${this.s.combo > 1 ? ` (комбо x${this.s.combo})` : ""}`);

    if (r.mode === "cards") {
      // режим карт: донатер выбирает номер, иначе — автовыбор по таймауту
      this.cardSession = {
        rouletteId: r.id, roulette: r, slots,
        byUser, until: now() + (r.choiceTimeoutSeconds || 120) * 1000,
      };
      const csnd = (r.cardSound && r.cardSound.id) ? r.cardSound
                 : (r.spinSound && r.spinSound.id) ? r.spinSound : null;
      if (csnd) this.emit("sound", csnd);
      this.emit("cards", {
        roulette: { id: r.id, name: r.name, count: slots.length },
        timeout: r.choiceTimeoutSeconds || 120, byUser,
      });
      this._log(`карты: ${byUser} выбирает 1-${slots.length} (${r.choiceTimeoutSeconds || 120}с)`);
      return;
    }

    const win = this._pick(slots);
    const winIdx = slots.indexOf(win);
    const dup = [];
    const dur = 7500;
    this.s.spinBusyUntil = now() + dur + 400;
    // звук начала прокрута (барабанная дробь)
    if (r.spinSound && r.spinSound.id) this.emit("sound", r.spinSound);
    // длинная лента: повторяем слоты, победитель в конце
    this.emit("spin", {
      roulette: { id: r.id, name: r.name, mode: "strip" },
      slots: slots.map((s) => ({ label: s.label || s.type, color: s.color || "#888" })),
      winIdx, duration: dur, byUser,
    });
    setTimeout(() => this._resolveSlot(r, win, byUser, winIdx), dur + 400);
  }

  _isTopDonor(nick) {
    const d = this.s.donors;
    const top = Object.entries(d).sort((a, b) => b[1] - a[1])[0];
    return !!(top && top[0] === nick && top[1] > 0);
  }

  chooseCard(nick, num) {
    const cs = this.cardSession;
    if (!cs) return false;
    if (cs.byUser && nick && cs.byUser !== nick && cs.byUser !== "лайки" && cs.byUser !== "пульт") return false;
    const idx = num - 1;
    if (idx < 0 || idx >= cs.slots.length) return false;
    this.cardSession = null;
    this._resolveSlot(cs.roulette, cs.slots[idx], cs.byUser, idx);
    return true;
  }

  _resolveSlot(roulette, slot, byUser, winIdx) {
    const tgt = slot.target || "self";
    const v = slot.value || 0;
    this.emit("slot", {
      roulette: roulette.name, label: slot.label || slot.type,
      type: slot.type, value: v, winIdx, byUser,
      color: slot.color,
      isTop: this._isTopDonor(byUser),
      sign: ["add_time", "multiply_time", "extra_spin", "multiplier"].includes(slot.type) ? 1
           : ["sub_time", "reset_time", "divide_time", "ruiner", "debuff"].includes(slot.type) ? -1 : 0,
    });
    // звук результата: приоритет — звук слота, иначе звук выигрыша рулетки
    const snd = (slot.sound && slot.sound.id) ? slot.sound
              : (roulette.winSound && roulette.winSound.id) ? roulette.winSound : null;
    if (snd) this.emit("sound", snd);
    this._log(`слот: ${slot.label || slot.type} (${slot.type} ${v})`);
    switch (slot.type) {
      case "add_time":   this._addTime(v, tgt); break;
      case "sub_time":   this._addTime(-v, tgt); break;
      case "set_time":
        if (tgt === "opponent") this.s.oppTime = v; else this.s.timeLeft = v;
        if (tgt === "all") { this.s.timeLeft = v; this.s.oppTime = v; }
        this.emit("set", { t: this.s.timeLeft }); break;
      case "reset_time":
        if (tgt === "opponent") this.s.oppTime = 0; else { this.s.timeLeft = 0; this.s.reversed = false; }
        this.emit("set", { t: this.s.timeLeft }); break;
      case "multiply_time":
        this.s.timeLeft = Math.round(this.s.timeLeft * (slot.multiplierValue || 2));
        this.emit("set", { t: this.s.timeLeft }); break;
      case "divide_time":
        this.s.timeLeft = Math.round(this.s.timeLeft / (slot.multiplierValue || 2));
        this.emit("set", { t: this.s.timeLeft }); break;
      case "reverse_time": this._effect("reverse"); break;
      case "ruiner":       this._queueRuiner(byUser, v || 1); break;
      case "save":         this._applySave(v || 1); break;
      case "multiplier":   this._effect("multiplier", v, { value: slot.multiplierValue || 2 }); break;
      case "debuff":       this._effect("debuff", v, { value: slot.multiplierValue || 2 }); break;
      case "extra_spin": {
        const rid = slot.extraSpinRouletteId || roulette.id;
        const times = v || 1;
        for (let i = 0; i < times; i++)
          setTimeout(() => this.spinRoulette(rid, "extra_spin"), i * 8500);
        break;
      }
      case "swap_time": {
        const a = this.s.timeLeft, b = this.s.oppTime;
        this.s.timeLeft = b; this.s.oppTime = a;
        this.emit("set", { t: this.s.timeLeft });
        this._log(`обмен таймером: ${Math.round(a)} <-> ${Math.round(b)}`);
        break;
      }
      case "special": this._log("special: ничего не происходит"); break;
    }
    this.emit("state", this.snapshot());
  }

  /* ---------- управление ---------- */
  start()  { this.s.running = true; this.s.oppRunning = true; this.emit("state", this.snapshot()); }
  pause()  { this.s.running = false; this.s.oppRunning = false; this.emit("state", this.snapshot()); }
  setTime(sec) { this.s.timeLeft = sec; this.emit("set", { t: sec }); this.emit("state", this.snapshot()); }
  addTime(sec) { this._addTime(sec); this.emit("state", this.snapshot()); }

  setConfig(cfg) { this.cfg = cfg; }

  destroy() { clearInterval(this._timer); }
}

module.exports = { Engine };
