/**
 * @file apps/launcher/tg-admin-bot/index.js
 * chlauncher Telegram ADMIN bot — a private control panel for the owner.
 * Separate bot token from the public bind-bot; only the configured
 * ADMIN_TG_ID gets any response — everyone else is silently ignored.
 *
 * Zero-dependency long-poll bot: runs next to the API server on the same
 * VPS, no public webhook endpoint needed.
 *
 * Commands (admin only):
 *   /subs [page]          — bound Telegram ids: role + subscription state
 *   /status <tg_id>       — one subscriber in detail
 *   /grant <tg_id> <days> [plan] — credit subscription days by TG id
 *   /revoke <tg_id>       — expire the subscription immediately
 *   /role <tg_id> <role>  — user | publisher | admin
 *   /cmd [-t sec] <shell> — run a shell command on the host, reply
 *                         with exit code + stdout/stderr tail
 *   /check                — health check: API readiness, memory, disk,
 *                         load, bind-bot process — warns land in the log
 *   /devin <task>         — start a Devin session; its replies are
 *                         forwarded here (/dv <text> answers, /devinstop)
 *   /whoami               — your Telegram user id
 *
 * Env: TG_ADMIN_BOT_TOKEN, TG_BIND_SECRET (shared with the server),
 *      SERVER_URL (default http://127.0.0.1:8787), ADMIN_TG_ID (required),
 *      ADMIN_CMD_CWD (default: repo root), ADMIN_CMD_TIMEOUT_MS
 *      (default 60000, /cmd -t overrides per call, cap 600000),
 *      CHECK_INTERVAL_MIN (periodic silent /check — alerts the chat
 *      only when a probe starts/stops failing; 0 = off, default 15),
 *      DEVIN_API_KEY + DEVIN_ORG_ID (optional — enable /devin),
 *      DEVIN_REPOS, DEVIN_MAX_ACU, DEVIN_POLL_SEC.
 */

import { exec, execSync } from 'node:child_process';
import dns from 'node:dns';
import fs from 'node:fs';

// VPS has no working IPv6 route while api.telegram.org publishes AAAA
// records — prefer IPv4 so a wonky v6 attempt never enters the race.
dns.setDefaultResultOrder('ipv4first');
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const BOT_DIR = path.dirname(fileURLToPath(import.meta.url));

// Hydrate from ./.env when present — real env vars still win (systemd
// EnvironmentFile / pm2 env), matching the server and bind-bot.
try {
  process.loadEnvFile(path.join(BOT_DIR, '.env'));
} catch {
  /* no .env — rely on real environment */
}

// File log — every console line also lands in bot.log (rotated at ~1 MB
// into bot.log.1). The cmd window dies with the terminal; the file is
// what survives on the VPS and locally for post-mortem checks.
const LOGFILE = path.join(BOT_DIR, 'bot.log');
try {
  if (fs.statSync(LOGFILE).size > 1024 * 1024) fs.renameSync(LOGFILE, LOGFILE + '.1');
} catch { /* absent or locked — fine */ }
for (const m of ['log', 'warn', 'error']) {
  const orig = console[m].bind(console);
  console[m] = (...a) => {
    orig(...a);
    try {
      fs.appendFileSync(
        LOGFILE,
        `[${new Date().toISOString()}] ${m} ` +
          a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ') +
          '\n'
      );
    } catch { /* disk full — console still works */ }
  };
}

// getUpdates cursor persisted across restarts — without it Telegram
// replays up to ~24 h of unacked updates and stale commands re-execute.
const OFFSET_FILE = path.join(BOT_DIR, '.tg-offset');
const loadOffset = () => {
  try {
    const v = Number(fs.readFileSync(OFFSET_FILE, 'utf8').trim());
    return Number.isInteger(v) && v >= 0 ? v : null;
  } catch {
    return null;
  }
};
const saveOffset = (v) => {
  try { fs.writeFileSync(OFFSET_FILE, String(v)); } catch { /* read-only dir */ }
};

/** Milliseconds to wait after a poll error — honors Telegram retry_after, backs off with jitter otherwise. */
function retryDelay(err, fails) {
  const m = /retry_after["'\s:]+(\d+)/.exec(err?.message || '');
  const base = m ? Number(m[1]) * 1000 : Math.min(30_000, 5000 * fails);
  return base + Math.floor(Math.random() * base * 0.3);
}

const TOKEN = process.env.TG_ADMIN_BOT_TOKEN;
const SECRET = process.env.TG_BIND_SECRET;
const SERVER = (process.env.SERVER_URL || 'http://127.0.0.1:8787').replace(/\/+$/, '');
const ADMIN_ID = Number(process.env.ADMIN_TG_ID);

if (!TOKEN || !SECRET || !Number.isInteger(ADMIN_ID)) {
  console.error('[tg-admin] TG_ADMIN_BOT_TOKEN, TG_BIND_SECRET and ADMIN_TG_ID are required');
  process.exit(1);
}

const API = `https://api.telegram.org/bot${TOKEN}`;
const PAGE = 15;

// /cmd defaults: run from the repo root (…/apps/launcher/tg-admin-bot →
// repo root is ../../.. — /opt/chlauncher on the VPS), 60 s ceiling.
const CMD_CWD = process.env.ADMIN_CMD_CWD || path.resolve(BOT_DIR, '..', '..', '..');
const CMD_TIMEOUT_MS = Number(process.env.ADMIN_CMD_TIMEOUT_MS) || 60_000;
const CMD_MAX_TIMEOUT_MS = 600_000;
// Telegram message cap is 4096; the wrapper eats a bit — keep the tail.
const CMD_OUT_LIMIT = 3600;
// Periodic health check — same probes as /check, silent while healthy,
// pings the chat on transitions (something broke / recovered).
const CHECK_INTERVAL_MS = Math.max(0, Number(process.env.CHECK_INTERVAL_MIN ?? 15)) * 60_000;

async function tgCall(method, body, timeoutMs = 15_000) {
  const res = await fetch(`${API}/${method}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    // No default fetch timeout exists — a hung connection would freeze
    // the poll loop silently ("bot went AFK"). getUpdates long-polls
    // 25 s server-side, so callers pass a larger budget there.
    signal: AbortSignal.timeout(timeoutMs),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.ok) {
    throw new Error(`telegram ${method} failed: ${res.status} ${JSON.stringify(data)}`);
  }
  return data.result;
}

const send = (chatId, text) =>
  tgCall('sendMessage', { chat_id: chatId, text, parse_mode: 'HTML' }).catch((e) =>
    console.error('[tg-admin] sendMessage:', e.message)
  );

/** Signed request to the server's bot-only surface (x-bot-secret). */
async function api(method, path, body) {
  const res = await fetch(`${SERVER}${path}`, {
    method,
    headers: {
      'content-type': 'application/json',
      'x-bot-secret': SECRET,
    },
    // Every POST carries the admin's Telegram id so server-side
    // admin_audit rows name who ran the action.
    body:
      body == null
        ? undefined
        : JSON.stringify({ actor_telegram_user_id: ADMIN_ID, ...body }),
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

const esc = (s) =>
  String(s ?? '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));

function subLine(s) {
  if (!s || s.status !== 'active') return 'нет активной подписки';
  const until = s.current_period_end
    ? new Date(s.current_period_end).toLocaleDateString('ru-RU')
    : '—';
  return `<b>${esc(s.plan_code)}</b> до ${until} (${s.days_left} дн)`;
}

const HELP =
  '<b>chlauncher admin</b>\n\n' +
  '/subs [стр] — список привязанных TG id (роль + подписка)\n' +
  '/status &lt;tg_id&gt; — карточка подписчика\n' +
  '/grant &lt;tg_id&gt; &lt;дни&gt; [план] — начислить подписку\n' +
  '/grantmail &lt;email&gt; &lt;дни&gt; [план] — то же по email (без TG)\n' +
  '/restart &lt;chlauncher-server|tgbot|tgadmin&gt; — рестарт сервиса\n' +
  '/revoke &lt;tg_id&gt; — отключить подписку\n' +
  '/role &lt;tg_id&gt; &lt;user|publisher|admin&gt; — выдать роль\n' +
  '/resetpass &lt;tg_id&gt; — выдать временный пароль\n' +
  '/audit [n] — последние действия (аудит-журнал)\n' +
  '/cleanup [all|db|tmp|logs|apt|core] — очистка мусора на сервере\n' +
  '/disk — что занимает место (df + топ каталогов)\n' +
  '/check — проверка здоровья (API, память, диск, bind-бот)\n' +
  '/cmd [-t сек] &lt;команда&gt; — выполнить shell-команду на хосте\n' +
  '    <i>вывод: exit-код + хвост stdout/stderr; ' +
  'длинное — через -t или nohup … &amp;</i>\n' +
  '/devin &lt;задача&gt; — поставить задачу Devin (ответы придут сюда)\n' +
  '/dv &lt;текст&gt; — ответить текущей сессии Devin · /devinstop — остановить\n' +
  '/whoami — мой Telegram ID';

// ---------------------------------------------------------------- commands

async function subs(chatId, pageArg) {
  const page = Math.max(1, Number(pageArg) || 1);
  const { status, data } = await api(
    'GET',
    `/api/tg/admin/subscribers?limit=${PAGE}&offset=${(page - 1) * PAGE}`
  );
  if (status !== 200) {
    return send(chatId, `Ошибка сервера (${data.error || status}).`);
  }
  if (!data.subscribers.length) {
    return send(
      chatId,
      page === 1 ? 'Нет привязанных Telegram аккаунтов.' : `Страница ${page} пуста (всего ${data.total}).`
    );
  }
  const lines = data.subscribers.map((r) => {
    const name = r.telegram_username ? `@${esc(r.telegram_username)}` : '—';
    return (
      `• <code>${r.telegram_user_id}</code> ${name} — ${esc(r.role)} — ` +
      subLine(r.subscription)
    );
  });
  const pages = Math.ceil(data.total / PAGE);
  const footer =
    pages > 1 ? `\n\nСтр. ${page}/${pages} — /subs ${Math.min(page + 1, pages)}` : '';
  return send(chatId, `Подписчики (${data.total}):\n${lines.join('\n')}${footer}`);
}

async function statusOf(chatId, tgId) {
  const { status, data } = await api(
    'GET',
    `/api/tg/bind-status?telegram_user_id=${tgId}`
  );
  if (status !== 200) {
    return send(chatId, `Ошибка сервера (${data.error || status}).`);
  }
  if (!data.bound) {
    return send(chatId, `TG id <code>${tgId}</code> не привязан ни к одному аккаунту.`);
  }
  const sub = data.subscription;
  return send(
    chatId,
    `TG <code>${tgId}</code>\n` +
      `Аккаунт: ${esc(data.email_masked)}\n` +
      `Подписка: ${subLine(sub)}` +
      (sub?.auto_renew ? ' (автопродление)' : '') +
      (data.payment_url ? `\nСсылка оплаты: <a href="${data.payment_url}">открыть</a>` : '')
  );
}

async function grant(chatId, tgId, days, plan) {
  const { status, data } = await api('POST', '/api/tg/grant', {
    telegram_user_id: tgId,
    days,
    ...(plan ? { plan_code: plan } : {}),
  });
  if (status !== 200) {
    const msg =
      data.error === 'NOT_BOUND'
        ? `TG id <code>${tgId}</code> не привязан к аккаунту.`
        : `Ошибка (${data.error || status}).`;
    return send(chatId, msg);
  }
  return send(
    chatId,
    `+${days} дн начислено TG <code>${tgId}</code>.\nПодписка: ${subLine(data.subscription)}`
  );
}

async function grantMail(chatId, email, days, plan) {
  const { status, data } = await api('POST', '/api/tg/grant', {
    email,
    days,
    ...(plan ? { plan_code: plan } : {}),
  });
  if (status !== 200) {
    const msg =
      data.error === 'USER_NOT_FOUND'
        ? `Аккаунт <code>${esc(email)}</code> не найден.`
        : data.error === 'UNKNOWN_PLAN'
          ? `Неизвестный план. Есть: free, pro.`
          : `Ошибка (${data.error || status}).`;
    return send(chatId, msg);
  }
  return send(
    chatId,
    `+${days} дн начислено <code>${esc(email)}</code>.\nПодписка: ${subLine(data.subscription)}`
  );
}

/** Whitelisted service restart — needs the sudoers rule from tools/vps/install.sh. */
const RESTARTABLE = ['chlauncher-server', 'chlauncher-tgbot', 'chlauncher-tgadmin'];

async function restartUnit(chatId, unit) {
  if (!RESTARTABLE.includes(unit)) {
    return send(
      chatId,
      `Использование: <code>/restart &lt;unit&gt;</code>\nДоступно: ${RESTARTABLE.join(', ')}`
    );
  }
  console.log(`[tg-admin] /restart: ${unit}`);
  try {
    execSync(`sudo -n systemctl restart ${unit}`, { timeout: 30_000, stdio: 'pipe' });
    return send(chatId, `✓ <code>${unit}</code> перезапущен. /check — проверить здоровье.`);
  } catch (e) {
    const err = (e.stderr || '').toString().trim();
    const hint = err.includes('sudo')
      ? '\n\nНет sudoers-правила — см. tools/vps/install.sh (блок tgadmin-restart).'
      : '';
    return send(chatId, `✗ Рестарт не удался: <code>${esc(err || e.message)}</code>${hint}`);
  }
}

async function revoke(chatId, tgId) {
  const { status, data } = await api('POST', '/api/tg/admin/revoke', {
    telegram_user_id: tgId,
  });
  if (status !== 200) {
    const msg =
      data.error === 'NOT_BOUND'
        ? `TG id <code>${tgId}</code> не привязан к аккаунту.`
        : `Ошибка (${data.error || status}).`;
    return send(chatId, msg);
  }
  return send(chatId, `Подписка TG <code>${tgId}</code> отключена (expired, автопродление выкл).`);
}

async function setRole(chatId, tgId, role) {
  const { status, data } = await api('POST', '/api/tg/admin/set-role', {
    telegram_user_id: tgId,
    role,
  });
  if (status !== 200) {
    const msg =
      data.error === 'NOT_BOUND'
        ? `TG id <code>${tgId}</code> не привязан к аккаунту.`
        : data.error === 'INVALID_ROLE'
          ? 'Роль должна быть user, publisher или admin.'
          : `Ошибка (${data.error || status}).`;
    return send(chatId, msg);
  }
  const names = {
    user: 'пользователь',
    publisher: 'разработчик (публикация игр)',
    admin: 'администратор',
  };
  return send(chatId, `TG <code>${tgId}</code> теперь: <b>${names[role] || role}</b>.`);
}

/** /resetpass <tg_id> — выдать временный пароль привязанному аккаунту. */
async function resetPass(chatId, tgId) {
  const { status, data } = await api('POST', '/api/tg/reset-password', {
    telegram_user_id: tgId,
  });
  if (status !== 200) {
    const msg =
      data.error === 'NOT_BOUND'
        ? `TG id <code>${tgId}</code> не привязан к аккаунту.`
        : `Ошибка (${data.error || status}).`;
    return send(chatId, msg);
  }
  return send(
    chatId,
    `Пароль сброшен для TG <code>${tgId}</code>. Временный пароль (один раз):\n\n` +
      `<code>${data.temporary_password}</code>\n\n` +
      `Передайте пользователю — все его сессии завершены.`
  );
}

/** /audit [n] — последние n записей аудит-журнала (default 15). */
async function auditLog(chatId, countArg) {
  const n = Math.min(Math.max(Number(countArg) || 15, 1), 50);
  const { status, data } = await api('GET', `/api/tg/admin/audit?limit=${n}`);
  if (status !== 200) {
    return send(chatId, `Ошибка сервера (${data.error || status}).`);
  }
  if (!data.entries.length) {
    return send(chatId, 'Аудит-журнал пуст.');
  }
  const lines = data.entries.map((e) => {
    const ts = new Date(e.created_at).toLocaleString('ru-RU');
    return `• <code>${esc(ts)}</code> ${esc(e.actor)} → <b>${esc(e.action)}</b> ${esc(e.target)}`;
  });
  return send(chatId, `<b>Аудит (${data.entries.length}):</b>\n${lines.join('\n')}`);
}

/**
 * Env for /cmd children minus anything credential-shaped — the output
 * comes back into Telegram, so `env`/`printenv`/`set` must not leak
 * bot tokens or server secrets into the chat.
 */
function cmdEnv() {
  const env = { ...process.env };
  for (const k of Object.keys(env)) {
    if (/TOKEN|SECRET|PASSWORD|PRIVATE_KEY|API_KEY/i.test(k)) delete env[k];
  }
  return env;
}

/** Runs `command` in the host shell and reports exit + output tail. */
function runCmd(chatId, raw) {
  // Optional leading "-t <seconds>" overrides the timeout per call.
  let timeout = CMD_TIMEOUT_MS;
  let command = raw;
  const t = raw.match(/^-t\s+(\d+)\s+/);
  if (t) {
    timeout = Math.min(Math.max(Number(t[1]) * 1000, 1000), CMD_MAX_TIMEOUT_MS);
    command = raw.slice(t[0].length);
  }
  if (!command) {
    return send(
      chatId,
      'Использование: <code>/cmd [-t сек] &lt;команда&gt;</code>\n' +
        `Пример: <code>/cmd journalctl -u chlauncher-server -n 20 --no-pager</code>`
    );
  }
  // Audit trail — every shell command lands in journalctl.
  console.log(`[tg-admin] /cmd: ${command}`);
  const started = Date.now();
  exec(
    command,
    {
      cwd: CMD_CWD,
      env: cmdEnv(),
      timeout,
      killSignal: 'SIGKILL',
      maxBuffer: 1024 * 1024,
      windowsHide: true,
    },
    (err, stdout, stderr) => {
      const secs = ((Date.now() - started) / 1000).toFixed(1);
      let head;
      if (err?.killed) {
        head = `⏱ убит по таймауту ${Math.round(timeout / 1000)}с`;
      } else if (err) {
        head = `✗ exit ${err.code ?? '?'}${err.signal ? ` (signal ${err.signal})` : ''}`;
      } else {
        head = '✓ exit 0';
      }
      let out = `${stdout || ''}${stderr ? `${stdout ? '\n' : ''}[stderr]\n${stderr}` : ''}`;
      out = out.trimEnd();
      if (!out) out = '(нет вывода)';
      else if (out.length > CMD_OUT_LIMIT) {
        out = `… (обрезано ${out.length - CMD_OUT_LIMIT} симв.)\n` + out.slice(-CMD_OUT_LIMIT);
      }
      send(chatId, `${head} · ${secs}с\n<pre>${esc(out)}</pre>`);
    }
  );
}

/**
 * /deploy — pull origin/main and redeploy the stack via tools/vps/deploy.sh
 * (whitelisted in sudoers). This is the VPN-independent deploy path:
 * Telegram reaches the bot even when port 22 is filtered upstream.
 */
async function deployNow(chatId) {
  console.log('[tg-admin] /deploy');
  await send(chatId, '🚀 Деплой запущен — pull + restart, ~1–3 мин…');
  exec(
    'sudo -n /opt/chlauncher/tools/vps/deploy.sh',
    { timeout: 480_000, killSignal: 'SIGKILL', maxBuffer: 1024 * 1024 },
    (err, stdout, stderr) => {
      let out = `${stdout || ''}${stderr ? `\n[stderr]\n${stderr}` : ''}`.trim();
      if (!out) out = '(нет вывода)';
      if (out.length > CMD_OUT_LIMIT) out = `…(обрезано)\n` + out.slice(-CMD_OUT_LIMIT);
      const head = err
        ? `✗ exit ${err.code ?? '?'}${err.killed ? ' (таймаут)' : ''}`
        : '✓ Деплой завершён';
      const hint =
        err && /sudo/i.test(String(stderr))
          ? '\n\nНет sudoers-правила на deploy.sh — обнови tools/vps/install.sh.'
          : '';
      send(chatId, `${head}\n<pre>${esc(out)}</pre>${hint}`);
    }
  );
}

/**
 * /cleanup [all|db|tmp|logs|apt|core] — junk cleanup on the host.
 * The script lives in tools/vps/chlauncher-cleanup.sh; root-only sections
 * (journald vacuum, apt cache) go through the narrow sudoers rule — the
 * bot itself never runs as root.
 */
const CLEANUP_SCRIPT = '/opt/chlauncher/tools/vps/chlauncher-cleanup.sh';
const CLEANUP_SECTIONS = ['all', 'db', 'tmp', 'logs', 'apt', 'core'];

async function cleanup(chatId, sectionArg) {
  const section = String(sectionArg || 'all').toLowerCase();
  if (!CLEANUP_SECTIONS.includes(section)) {
    return send(
      chatId,
      'Использование: <code>/cleanup [секция]</code>\n' +
        'Секции: <code>all</code> (по умолчанию), <code>db</code> — SQLite WAL + optimize, ' +
        '<code>tmp</code> — старые .part/.tmp загрузки, <code>logs</code> — journald старше 14 дн, ' +
        '<code>apt</code> — кэш пакетов, <code>core</code> — core-дампы.'
    );
  }
  console.log(`[tg-admin] /cleanup: ${section}`);
  await send(chatId, `🧹 Очистка (<code>${section}</code>) запущена…`);
  exec(
    `sudo -n ${CLEANUP_SCRIPT} ${section}`,
    { timeout: 300_000, killSignal: 'SIGKILL', maxBuffer: 1024 * 1024 },
    (err, stdout, stderr) => {
      let out = `${stdout || ''}${stderr ? `\n[stderr]\n${stderr}` : ''}`.trim();
      if (!out) out = '(нет вывода)';
      if (out.length > CMD_OUT_LIMIT) out = `…(обрезано)\n` + out.slice(-CMD_OUT_LIMIT);
      const head = err
        ? `✗ exit ${err.code ?? '?'}${err.killed ? ' (таймаут)' : ''}`
        : '✓ Очистка завершена';
      const hint =
        err && /sudo/i.test(String(stderr))
          ? '\n\nНет sudoers-правила для cleanup — переустанови через tools/vps/install.sh.'
          : '';
      send(chatId, `${head}\n<pre>${esc(out)}</pre>${hint}`);
    }
  );
}

/** /disk — что реально занимает место: df + топ каталогов. */
async function diskReport(chatId) {
  console.log('[tg-admin] /disk');
  const cmd =
    'df -h / ; echo --- ; ' +
    'du -xsh /opt/chlauncher/apps/server/static /opt/chlauncher/apps/server/data ' +
    '/var/log/journal /var/cache/apt /tmp 2>/dev/null | sort -rh ; echo --- ; ' +
    'du -xsh /opt/chlauncher/apps/server/static/* 2>/dev/null | sort -rh | head -8';
  exec(cmd, { timeout: 60_000, maxBuffer: 1024 * 1024 }, (err, stdout, stderr) => {
    let out = `${stdout || ''}${stderr ? `\n[stderr]\n${stderr}` : ''}`.trim();
    if (!out) out = '(нет вывода)';
    if (out.length > CMD_OUT_LIMIT) out = `…(обрезано)\n` + out.slice(-CMD_OUT_LIMIT);
    send(chatId, `${err ? `✗ exit ${err.code ?? '?'}` : '💽 <b>Диск</b>'}\n<pre>${esc(out)}</pre>`);
  });
}

// ---------------------------------------------------------------- health

const GB = (b) => (b / 1073741824).toFixed(1);

/** API server readiness — db + static dir probes live behind /api/ready. */
async function probeApi() {
  try {
    const res = await fetch(`${SERVER}/api/ready`, {
      signal: AbortSignal.timeout(5000),
    });
    const data = await res.json().catch(() => ({}));
    if (res.status !== 200) {
      return { ok: 'warn', line: `API: отвечает, но не ready (${res.status})` };
    }
    const bad = Object.entries(data.checks || {}).filter(([, v]) => v !== 'ok');
    if (bad.length) {
      return { ok: 'fail', line: `API: ready=200, но ${bad.map(([k]) => k).join('/')} в fail` };
    }
    return { ok: 'ok', line: `API: жив — ${Object.keys(data.checks || {}).join(', ')} ok` };
  } catch (e) {
    const why = e.cause?.code || e.message || 'unreachable';
    return { ok: 'fail', line: `API: недоступен (${why})` };
  }
}

function probeMem() {
  const pctFree = (os.freemem() / os.totalmem()) * 100;
  const line = `Память: ${GB(os.freemem())} ГБ свободно из ${GB(os.totalmem())} (${pctFree.toFixed(0)}%)`;
  return { ok: pctFree < 10 ? 'warn' : 'ok', line };
}

function probeDisk() {
  try {
    const s = fs.statfsSync(CMD_CWD);
    const total = s.blocks * s.bsize;
    const free = s.bavail * s.bsize;
    const pctFree = (free / total) * 100;
    const line = `Диск ${CMD_CWD}: ${GB(free)} ГБ свободно из ${GB(total)} (${pctFree.toFixed(0)}%)`;
    return { ok: pctFree < 10 ? 'warn' : 'ok', line };
  } catch {
    return { ok: 'warn', line: 'Диск: statfs недоступен на этой ОС — проверьте вручную' };
  }
}

function probeLoad() {
  const [l1] = os.loadavg();
  if (l1 === 0 && os.platform() === 'win32') return null; // meaningless on Windows
  const cores = os.cpus().length;
  const line = `Load: ${os.loadavg().map((n) => n.toFixed(2)).join(' ')} (${cores} ядер)`;
  return { ok: l1 > cores * 2 ? 'warn' : 'ok', line };
}

/** Is the bind-bot (tg-bot) process alive? Best-effort, cross-platform. */
function probeBindBot() {
  // Primary: bot.pid written by tg-bot on start — reliable regardless of
  // how the process was launched (cwd-relative `node index.js` command
  // lines don't contain the path we'd grep for).
  try {
    const pidFile = path.resolve(BOT_DIR, '..', 'tg-bot', 'bot.pid');
    const pid = Number(fs.readFileSync(pidFile, 'utf8').trim());
    if (pid > 0) {
      process.kill(pid, 0); // throws ESRCH when dead, EPERM means alive
      return { ok: 'ok', line: `Bind-бот: жив (pid ${pid})` };
    }
  } catch (e) {
    if (e && e.code === 'ESRCH') {
      return { ok: 'warn', line: 'Bind-бот: процесс мёртв (устаревший bot.pid)' };
    }
    if (e && e.code === 'EPERM') {
      return { ok: 'ok', line: 'Bind-бот: жив (pid файл, EPERM)' };
    }
    // ENOENT etc. — fall through to the command-line search.
  }
  try {
    if (process.platform === 'win32') {
      const ps =
        "Get-CimInstance Win32_Process -Filter \"name='node.exe'\" " +
        "| Where-Object { $_.CommandLine -match 'tg-bot' } " +
        '| Select-Object -First 1 -ExpandProperty ProcessId';
      const b64 = Buffer.from(ps, 'utf16le').toString('base64');
      const out = execSync(`powershell -NoProfile -EncodedCommand ${b64}`, {
        timeout: 15_000,
      })
        .toString()
        .trim();
      if (out) return { ok: 'ok', line: `Bind-бот: жив (pid ${out})` };
      return { ok: 'warn', line: 'Bind-бот: процесс node tg-bot не найден' };
    }
    const out = execSync('pgrep -f "tg-bot/index.js"', { timeout: 5000 })
      .toString()
      .trim();
    if (out) return { ok: 'ok', line: `Bind-бот: жив (pid ${out.split('\n')[0]})` };
    return { ok: 'warn', line: 'Bind-бот: процесс не найден' };
  } catch {
    return { ok: 'warn', line: 'Bind-бот: процесс не найден (или проверка недоступна)' };
  }
}

function probeSelf() {
  const up = Math.floor(process.uptime() / 60);
  return {
    ok: 'ok',
    line: `Админ-бот: аптайм ${Math.floor(up / 60)}ч ${up % 60}мин`,
  };
}

/** Runs every probe; non-ok lines are warned into the service log. */
async function runHealth() {
  const results = [
    await probeApi(),
    probeMem(),
    probeDisk(),
    probeLoad(),
    probeBindBot(),
    probeSelf(),
  ].filter(Boolean);
  for (const r of results) {
    if (r.ok !== 'ok') console.warn(`[tg-admin] health: ${r.line}`);
  }
  return results;
}

const HEALTH_ICONS = { ok: '✓', warn: '⚠️', fail: '✗' };

function healthText(results) {
  const lines = results.map((r) => `${HEALTH_ICONS[r.ok]} ${r.line}`);
  const warns = results.filter((r) => r.ok === 'warn').length;
  const fails = results.filter((r) => r.ok === 'fail').length;
  const verdict = fails
    ? `✗ критических: ${fails}`
    : warns
      ? `⚠️ предупреждений: ${warns}`
      : 'всё в порядке';
  return `<b>Чек здоровья</b>\n\n${lines.join('\n')}\n\nИтог: ${verdict}`;
}

// ---------------------------------------------------------------- devin

// Devin API (https://docs.devin.ai/api-reference): /devin starts an AI
// agent session in the org; its replies are polled and forwarded here.
// One "current" session at a time, persisted so a restart resumes it.
const DEVIN_API = (process.env.DEVIN_API_URL || 'https://api.devin.ai').replace(/\/+$/, '');
const DEVIN_KEY = process.env.DEVIN_API_KEY || '';
const DEVIN_ORG = process.env.DEVIN_ORG_ID || '';
const DEVIN_MAX_ACU = Number(process.env.DEVIN_MAX_ACU) || 0;
const DEVIN_REPOS = (process.env.DEVIN_REPOS || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);
const DEVIN_POLL_MS = Math.max(5, Number(process.env.DEVIN_POLL_SEC) || 15) * 1000;
const DEVIN_STATE_FILE = path.join(BOT_DIR, '.devin-session');
const DEVIN_STOPPED = new Set(['exit', 'error', 'suspended']);
const DEVIN_CHUNK = 3500;

/** Current session: { id, url, seen } — seen = Devin messages already forwarded. */
let devin = (() => {
  try {
    const s = JSON.parse(fs.readFileSync(DEVIN_STATE_FILE, 'utf8'));
    return s && typeof s.id === 'string' ? s : null;
  } catch {
    return null;
  }
})();
const saveDevin = () => {
  try {
    if (devin) fs.writeFileSync(DEVIN_STATE_FILE, JSON.stringify(devin));
    else fs.rmSync(DEVIN_STATE_FILE, { force: true });
  } catch { /* read-only dir */ }
};

async function devinCall(method, p, body) {
  const res = await fetch(`${DEVIN_API}/v3/organizations/${encodeURIComponent(DEVIN_ORG)}${p}`, {
    method,
    headers: { authorization: `Bearer ${DEVIN_KEY}`, 'content-type': 'application/json' },
    body: body == null ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const why = typeof data.detail === 'string' ? data.detail : data.title || res.statusText;
    throw new Error(`Devin API ${res.status}: ${why}`);
  }
  return data;
}

/** All Devin-authored messages of a session, chronological. */
async function devinMessages(id) {
  const out = [];
  let after = null;
  for (let i = 0; i < 50; i += 1) {
    const q = new URLSearchParams({ first: '100' });
    if (after) q.set('after', after);
    const page = await devinCall('GET', `/sessions/${encodeURIComponent(id)}/messages?${q}`);
    for (const m of page.items || []) if (m.source === 'devin') out.push(m);
    if (!page.has_next_page || !page.end_cursor) break;
    after = page.end_cursor;
  }
  return out;
}

/** Sends plain text in Telegram-sized chunks (head is pre-escaped HTML); throws on failure. */
async function sendLong(chatId, head, text) {
  // Code points, not UTF-16 units — a split surrogate pair makes Telegram reject the chunk.
  const body = Array.from(String(text || '').trim() || '(пусто)');
  for (let i = 0; i < body.length; i += DEVIN_CHUNK) {
    const chunk = body.slice(i, i + DEVIN_CHUNK).join('');
    await tgCall('sendMessage', {
      chat_id: chatId,
      text: (i === 0 ? head : '') + esc(chunk),
      parse_mode: 'HTML',
    });
  }
}

let devinTimer = null;
let devinBusy = false;

function devinWatch() {
  if (devinTimer || !devin) return;
  devinTimer = setInterval(devinTick, DEVIN_POLL_MS);
  devinTimer.unref?.();
}

function devinUnwatch() {
  clearInterval(devinTimer);
  devinTimer = null;
}

async function devinTick() {
  if (!devin || devinBusy) return;
  devinBusy = true;
  const cur = devin;
  try {
    // Status first: messages fetched after a stop are then complete.
    const s = await devinCall('GET', `/sessions/${encodeURIComponent(cur.id)}`);
    const msgs = await devinMessages(cur.id);
    if (devin !== cur) return;
    // Advance the cursor per delivered message: a failed send is retried next tick.
    try {
      for (const m of msgs.slice(cur.seen)) {
        await sendLong(ADMIN_ID, '🤖 <b>Devin:</b>\n', m.message);
        cur.seen += 1;
      }
    } finally {
      saveDevin();
    }
    if (DEVIN_STOPPED.has(s.status)) {
      devinUnwatch();
      const acu = Number(s.acus_consumed || 0).toFixed(2);
      const line =
        s.status === 'suspended'
          ? '💤 Сессия Devin уснула — <code>/dv &lt;текст&gt;</code> разбудит её.'
          : s.status === 'error'
            ? '✗ Сессия Devin упала с ошибкой.'
            : '✓ Сессия Devin завершена.';
      await send(ADMIN_ID, `${line}\nACU: ${acu}\n${esc(cur.url)}`);
    }
  } catch (e) {
    console.warn('[tg-admin] devin poll:', e.message);
  } finally {
    devinBusy = false;
  }
}

const DEVIN_USAGE =
  '<b>Devin</b>\n' +
  '/devin &lt;задача&gt; — новая сессия, ответы придут сюда\n' +
  '/devin — статус текущей сессии\n' +
  '/dv &lt;текст&gt; — ответить текущей сессии\n' +
  '/devinstop — остановить текущую сессию';

async function devinStart(chatId, prompt) {
  if (!DEVIN_KEY || !DEVIN_ORG) {
    return send(chatId, 'Devin не настроен: нужны DEVIN_API_KEY и DEVIN_ORG_ID в .env.');
  }
  if (!prompt) {
    if (!devin) return send(chatId, `Нет активной сессии.\n\n${DEVIN_USAGE}`);
    try {
      const s = await devinCall('GET', `/sessions/${encodeURIComponent(devin.id)}`);
      const detail = s.status_detail ? ` (${esc(s.status_detail)})` : '';
      return send(
        chatId,
        `<b>${esc(s.title || devin.id)}</b>\nСтатус: ${esc(s.status)}${detail}\n` +
          `ACU: ${Number(s.acus_consumed || 0).toFixed(2)}\n${esc(devin.url)}`
      );
    } catch (e) {
      return send(chatId, `Ошибка: ${esc(e.message)}`);
    }
  }
  console.log(`[tg-admin] /devin: ${prompt.slice(0, 200)}`);
  try {
    const body = { prompt, tags: ['tg-admin'] };
    if (DEVIN_REPOS.length) body.repos = DEVIN_REPOS;
    if (DEVIN_MAX_ACU > 0) body.max_acu_limit = DEVIN_MAX_ACU;
    const s = await devinCall('POST', '/sessions', body);
    devinUnwatch();
    devin = { id: s.session_id, url: s.url, seen: 0 };
    saveDevin();
    devinWatch();
    return send(
      chatId,
      `🚀 Сессия Devin создана\n${esc(s.url)}\n\n` +
        'Ответы будут приходить сюда. <code>/dv &lt;текст&gt;</code> — ответить, ' +
        '/devinstop — остановить.'
    );
  } catch (e) {
    return send(chatId, `✗ Не удалось создать сессию: ${esc(e.message)}`);
  }
}

async function devinReply(chatId, message) {
  if (!devin) return send(chatId, `Нет активной сессии.\n\n${DEVIN_USAGE}`);
  if (!message) return send(chatId, 'Использование: <code>/dv &lt;текст&gt;</code>');
  try {
    await devinCall('POST', `/sessions/${encodeURIComponent(devin.id)}/messages`, { message });
    devinWatch();
    return send(chatId, '✉️ Отправлено Devin.');
  } catch (e) {
    return send(chatId, `✗ Не отправлено: ${esc(e.message)}`);
  }
}

async function devinStop(chatId) {
  if (!devin) return send(chatId, 'Нет активной сессии.');
  const cur = devin;
  const forget = () => {
    if (devin !== cur) return;
    devinUnwatch();
    devin = null;
    saveDevin();
  };
  try {
    await devinCall('DELETE', `/sessions/${encodeURIComponent(cur.id)}`);
    forget();
    return send(chatId, `⏹ Сессия остановлена.\n${esc(cur.url)}`);
  } catch (e) {
    // Already finished sessions can't be terminated — just detach them.
    const s = await devinCall('GET', `/sessions/${encodeURIComponent(cur.id)}`).catch(() => null);
    if (s && (s.status === 'exit' || s.status === 'error')) {
      forget();
      return send(chatId, `⏹ Сессия уже завершена.\n${esc(cur.url)}`);
    }
    return send(
      chatId,
      `✗ Не удалось остановить: ${esc(e.message)}\nПовтори /devinstop или останови в вебе: ${esc(cur.url)}`
    );
  }
}

// ---------------------------------------------------------------- dispatch

async function handleMessage(msg) {
  const chatId = msg.chat?.id;
  const text = (msg.text || '').trim();
  if (!chatId || !msg.from) return;

  // Admin-only surface: anyone else is ignored completely.
  if (msg.from.id !== ADMIN_ID) return;

  const [cmd, ...args] = text.split(/\s+/);
  const base = cmd.toLowerCase().replace(/@\S+$/, '');

  switch (base) {
    case '/start':
    case '/help':
      return send(chatId, HELP);
    case '/whoami':
      return send(chatId, `Ваш Telegram ID: <code>${msg.from.id}</code>`);
    case '/subs':
      return subs(chatId, args[0]);
    case '/status': {
      const tgId = Number(args[0]);
      if (!Number.isInteger(tgId)) {
        return send(chatId, 'Использование: <code>/status &lt;tg_id&gt;</code>');
      }
      return statusOf(chatId, tgId);
    }
    case '/grant': {
      const tgId = Number(args[0]);
      const days = Number(args[1]);
      const plan = args[2] ? String(args[2]) : undefined;
      if (!Number.isInteger(tgId) || !Number.isInteger(days) || days < 1 || days > 3660) {
        return send(
          chatId,
          'Использование: <code>/grant &lt;tg_id&gt; &lt;дни&gt; [план]</code>'
        );
      }
      return grant(chatId, tgId, days, plan);
    }
    case '/grantmail': {
      const email = String(args[0] || '');
      const days = Number(args[1]);
      const plan = args[2] ? String(args[2]) : undefined;
      if (!email.includes('@') || !Number.isInteger(days) || days < 1 || days > 3660) {
        return send(
          chatId,
          'Использование: <code>/grantmail &lt;email&gt; &lt;дни&gt; [план]</code>\n' +
            'Для аккаунтов без привязанного Telegram.'
        );
      }
      return grantMail(chatId, email, days, plan);
    }
    case '/restart':
      return restartUnit(chatId, String(args[0] || ''));
    case '/revoke': {
      const tgId = Number(args[0]);
      if (!Number.isInteger(tgId)) {
        return send(chatId, 'Использование: <code>/revoke &lt;tg_id&gt;</code>');
      }
      return revoke(chatId, tgId);
    }
    case '/role': {
      const tgId = Number(args[0]);
      const role = String(args[1] || '').toLowerCase();
      if (!Number.isInteger(tgId) || !['user', 'publisher', 'admin'].includes(role)) {
        return send(
          chatId,
          'Использование: <code>/role &lt;tg_id&gt; &lt;user|publisher|admin&gt;</code>'
        );
      }
      return setRole(chatId, tgId, role);
    }
    case '/resetpass': {
      const tgId = Number(args[0]);
      if (!Number.isInteger(tgId)) {
        return send(chatId, 'Использование: <code>/resetpass &lt;tg_id&gt;</code>');
      }
      return resetPass(chatId, tgId);
    }
    case '/audit':
      return auditLog(chatId, args[0]);
    case '/cleanup':
      return cleanup(chatId, args[0]);
    case '/deploy':
      return deployNow(chatId);
    case '/disk':
      return diskReport(chatId);
    case '/check': {
      const results = await runHealth();
      return send(chatId, healthText(results));
    }
    case '/devin':
      return devinStart(chatId, text.slice(cmd.length).trim());
    case '/dv':
      return devinReply(chatId, text.slice(cmd.length).trim());
    case '/devinstop':
      return devinStop(chatId);
    case '/cmd': {
      // The shell line is the raw remainder — never tokenized.
      return runCmd(chatId, text.slice(cmd.length).trim());
    }
    default:
      return send(chatId, HELP);
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  // Drop any webhook a previous setup may have left — we poll.
  await tgCall('deleteWebhook', { drop_pending_updates: false }).catch(() => {});
  // Menu button ("/") — registered from code so it survives token
  // changes and never drifts from the dispatcher.
  await tgCall('setMyCommands', {
    commands: [
      { command: 'check', description: 'Чек здоровья: API, память, диск, bind-бот' },
      { command: 'cmd', description: 'Shell на хосте: /cmd [-t сек] <команда>' },
      { command: 'subs', description: 'Привязанные TG id — роль + подписка' },
      { command: 'status', description: 'Карточка подписчика: /status <tg_id>' },
      { command: 'grant', description: 'Дни подписки: /grant <tg_id> <дни> [план]' },
      { command: 'grantmail', description: 'Дни по email: /grantmail <email> <дни> [план]' },
      { command: 'restart', description: 'Рестарт сервиса: /restart <unit>' },
      { command: 'revoke', description: 'Отключить подписку: /revoke <tg_id>' },
      { command: 'role', description: 'Роль: /role <tg_id> <user|publisher|admin>' },
      { command: 'resetpass', description: 'Временный пароль: /resetpass <tg_id>' },
      { command: 'audit', description: 'Аудит-журнал: /audit [n]' },
      { command: 'cleanup', description: 'Очистка сервера: /cleanup [all|db|tmp|logs|apt|core]' },
      { command: 'deploy', description: 'Деплой origin/main на сервер' },
      { command: 'disk', description: 'Что занимает место на диске' },
      { command: 'devin', description: 'Задача для Devin: /devin <задача>' },
      { command: 'dv', description: 'Ответить сессии Devin: /dv <текст>' },
      { command: 'devinstop', description: 'Остановить сессию Devin' },
      { command: 'whoami', description: 'Мой Telegram ID' },
      { command: 'help', description: 'Справка по командам' },
    ],
  }).catch((e) => console.warn('[tg-admin] setMyCommands:', e.message));
  // Startup retries forever: Telegram rate-limits (429) and flaky
  // networks must not kill the service — a long outage ends with the
  // bot back online, not with a dead process.
  let me = null;
  for (let i = 0; !me; i += 1) {
    try {
      me = await tgCall('getMe', {});
    } catch (e) {
      const wait = Math.min(30_000, 5000 * (i + 1));
      console.error(`[tg-admin] getMe attempt ${i + 1} failed: ${e.message} — retry in ${wait / 1000}s`);
      await sleep(wait);
    }
  }
  console.log(
    `[tg-admin] running as @${me.username} — admin ${ADMIN_ID}, server ${SERVER}`
  );

  // Periodic health monitor: probes run silently; the chat is pinged
  // only on transitions — something degraded, or it recovered.
  if (CHECK_INTERVAL_MS > 0) {
    let lastBad = '';
    setInterval(() => {
      runHealth()
        .then((results) => {
          const bad = results
            .filter((r) => r.ok !== 'ok')
            .map((r) => r.line)
            .sort()
            .join('\n');
          if (bad && bad !== lastBad) {
            send(ADMIN_ID, healthText(results));
          } else if (!bad && lastBad) {
            send(ADMIN_ID, '✓ Чек здоровья: всё восстановилось.');
          }
          lastBad = bad;
        })
        .catch((e) => console.warn('[tg-admin] health loop:', e.message));
    }, CHECK_INTERVAL_MS).unref();
  }

  // Resume forwarding a Devin session that was live before a restart.
  if (devin && DEVIN_KEY && DEVIN_ORG) devinWatch();

  // Resume the persisted cursor; on first run seed it by skipping the
  // pending backlog (offset=-1 returns just the latest update id).
  let offset = loadOffset();
  if (offset == null) {
    try {
      const seed = await tgCall('getUpdates', { offset: -1, timeout: 0 }, 15_000);
      offset = seed.length ? seed[seed.length - 1].update_id + 1 : 0;
    } catch {
      offset = 0;
    }
    saveOffset(offset);
  }

  let fails = 0;
  for (;;) {
    try {
      const updates = await tgCall('getUpdates', { offset, timeout: 25 }, 40_000);
      fails = 0;
      for (const u of updates) {
        offset = Math.max(offset, u.update_id + 1);
        await handleMessage(u.message || {}).catch((e) =>
          console.error('[tg-admin] message:', e.message)
        );
      }
      if (updates.length) saveOffset(offset);
    } catch (e) {
      fails += 1;
      const wait = retryDelay(e, fails);
      const cause = e.cause ? ` (${e.cause.code || e.cause.message || e.cause})` : '';
      console.error(`[tg-admin] poll: ${e.message}${cause} — retry in ${Math.round(wait / 1000)}s`);
      await sleep(wait);
    }
  }
}

main().catch((e) => {
  console.error('[tg-admin] fatal:', e.message);
  process.exit(1);
});
