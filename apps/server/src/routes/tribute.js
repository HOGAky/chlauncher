/**
 * @file tribute.js
 * Tribute (Telegram) billing provider.
 *
 * Flow:
 *  1. Launcher calls POST /api/tg/link-code → deep-link
 *     `TRIBUTE_BOT_URL<code>` — the user opens it in Telegram.
 *  2. Our bind-bot (apps/launcher/tg-bot) receives /start <code> and calls
 *     POST /api/tg/bind with the shared TG_BIND_SECRET → the account is
 *     linked to `telegram_user_id` — the only stable identity Tribute
 *     webhooks carry.
 *  3. The user pays via the Tribute product link; Tribute POSTs a signed
 *     event to POST /api/billing/tribute/webhook
 *     (`trbt-signature` = HMAC-SHA256 of the raw body with the API key).
 *     `new_subscription`/`renewed_subscription` grant the mapped plan
 *     period; `cancelled_subscription` stops auto-renew and caps the
 *     paid-through date at the provider's `expires_at`.
 *
 * Every signed event is journaled in `billing_events` first. Events that
 * arrive before the Telegram account is bound stay unmatched and replay
 * automatically on bind — paying first and binding later works.
 *
 * Idempotency: ledger rows use `(provider='tribute', external_id=
 * trb:<subscription_id>:<expires_at>)` so Tribute's ~24h retry bursts
 * never double-grant days.
 */

import crypto from 'node:crypto';
import { config } from '../config.js';
import { nowIso } from '../db.js';
import {
  findPlan,
  findSubscription,
  updateSubscription,
  setUserPassword,
  bumpTokenVersion,
  writeAudit,
} from '../db.js';
import {
  activateOrExtend,
  recordPayment,
  refreshSubscription,
  subscriptionView,
} from '../subscriptions.js';
import { hashPassword, generateTempPassword } from '../auth.js';
import { withTx } from '../db.js';
import { notifyOwner, esc } from '../notify.js';

/**
 * Owner notification for billing events — fire-and-forget, deliberately
 * outside the transaction so a slow Telegram API never holds the write
 * lock. No-op unless TG_ALERT_TOKEN/TG_ALERT_CHAT_ID are configured.
 */
function notifyPayment(db, log, { userId, tgId, headline, payload, planCode }) {
  try {
    const email =
      db.prepare('SELECT email FROM users WHERE id = ?').get(userId)?.email || '?';
    const bits = [planCode, payload?.period].filter(Boolean).join(' · ');
    const price =
      payload?.price != null ? ` — ${Math.round(payload.price / 100)}₽` : '';
    const until = payload?.expires_at
      ? `\nОплачено до: ${esc(new Date(payload.expires_at).toLocaleDateString('ru-RU'))}`
      : '';
    const text =
      `${headline}${bits ? ` — <b>${esc(bits)}</b>` : ''}${price}\n` +
      `Аккаунт: ${esc(email)}\nTG id: <code>${tgId ?? '—'}</code>${until}`;
    void notifyOwner(text, log);
  } catch (err) {
    log?.warn?.({ err: String(err) }, 'notifyPayment failed');
  }
}

/** Per-route rate cap for bot-shared-secret endpoints (60 req/min/IP). */
const BOT_RL = { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } };

const LINK_CODE_TTL_MIN = 30;
const LINK_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** Days granted per Tribute billing period. */
const PERIOD_DAYS = { monthly: 30, quarterly: 90, yearly: 365 };

function generateCode(len = 8) {
  const bytes = crypto.randomBytes(len);
  let out = '';
  for (const b of bytes) out += LINK_CODE_ALPHABET[b % LINK_CODE_ALPHABET.length];
  return out;
}

/** timingSafeEqual that survives length mismatches. */
function safeEqual(a, b) {
  const ba = Buffer.from(String(a), 'utf8');
  const bb = Buffer.from(String(b), 'utf8');
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

/**
 * Builds an admin_audit entry for a Telegram-bot action. `actorTg` is the
 * admin's Telegram id (sent by the bot); when that id is bound to an
 * account it resolves to actor_id, otherwise the row still names the
 * actor via actor_label.
 */
function tgAudit(db, actorTg, action, targetTg, meta = {}) {
  const actorId = Number.isInteger(actorTg)
    ? db
        .prepare('SELECT user_id FROM tg_bindings WHERE telegram_user_id = ?')
        .get(actorTg)?.user_id ?? null
    : null;
  return {
    actorId,
    actorLabel: Number.isInteger(actorTg) ? `tg:${actorTg}` : 'tg:bot',
    action,
    target: `tg:${targetTg}`,
    meta,
  };
}

/**
 * Whether a Tribute subscription_id is ours to act on. The webhook URL
 * is account-wide, so events arrive for every product on the Tribute
 * account — a non-empty TRIBUTE_PLAN_MAP is an allowlist; an empty one
 * keeps the legacy "everything maps to the caller's plan" behaviour.
 */
function subscriptionMapped(subscriptionId) {
  const map = config.tributePlanMap;
  if (!map || Object.keys(map).length === 0) return true;
  return subscriptionId != null && map[String(subscriptionId)] != null;
}

/** Resolves our plan_code for a Tribute subscription_id. */
function planForSubscription(db, tributeSubId, fallbackUserId) {
  const mapped = config.tributePlanMap[String(tributeSubId)];
  if (mapped && findPlan(db, mapped)) return mapped;
  const sub = fallbackUserId != null ? findSubscription(db, fallbackUserId) : null;
  return sub?.plan_code || 'pro';
}

/** Journals a webhook event; returns the row id. */
function logEvent(db, { event, externalId, telegramUserId, matchedUserId, applied, payload }) {
  return db
    .prepare(
      `INSERT INTO billing_events
         (provider, event, external_id, telegram_user_id, matched_user_id, applied, payload, created_at)
       VALUES ('tribute', ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      event,
      externalId,
      telegramUserId ?? null,
      matchedUserId ?? null,
      applied ? 1 : 0,
      JSON.stringify(payload ?? {}),
      nowIso()
    ).lastInsertRowid;
}

/**
 * Applies a paid-period event to `userId`: ledger row + subscription
 * extension. Dedupes on external_id so retries are no-ops.
 */
function applyPaidEvent(db, { userId, subscriptionId, period, expiresAt, planCode }) {
  const externalId = `trb:${subscriptionId}:${expiresAt}`;
  const days = PERIOD_DAYS[period] || 30;
  // Ledger row + grant atomically — a crash between them must not leave
  // a paid payment without its days (P0.4).
  return withTx(db, () => {
    const info = db
      .prepare(
        `INSERT OR IGNORE INTO payments
           (user_id, provider, external_id, days, status, plan_code, created_at)
         VALUES (?, 'tribute', ?, ?, 'succeeded', ?, ?)`
      )
      .run(userId, externalId, days, planCode, nowIso());
    if (info.changes === 0) return false; // already applied
    activateOrExtend(db, userId, days, planCode);
    return true;
  });
}

/**
 * Applies a cancellation to `userId`: auto-renew off, and the
 * paid-through date is capped at the provider's expires_at (covers
 * chargeback-style early termination; a later expires_at never
 * shortens an existing paid period).
 */
function applyCancelEvent(db, userId, expiresAt) {
  const sub = refreshSubscription(db, userId);
  if (!sub) return;
  const cappedEnd =
    expiresAt && expiresAt < sub.current_period_end
      ? expiresAt
      : sub.current_period_end;
  db.prepare(
    'UPDATE subscriptions SET auto_renew = 0, current_period_end = ? WHERE user_id = ?'
  ).run(cappedEnd, userId);
}

/**
 * Replays unmatched billing_events for a freshly bound telegram id.
 * @returns {number} how many events were applied
 */
function replayUnmatched(db, telegramUserId, userId) {
  const rows = db
    .prepare(
      `SELECT * FROM billing_events
       WHERE telegram_user_id = ? AND applied = 0 AND matched_user_id IS NULL
       ORDER BY id`
    )
    .all(telegramUserId);
  let applied = 0;
  const mark = db.prepare(
    'UPDATE billing_events SET applied = 1, matched_user_id = ? WHERE id = ?'
  );
  for (const ev of rows) {
    const p = JSON.parse(ev.payload || '{}');
    let ok = false;
    if (!subscriptionMapped(p.subscription_id)) {
      mark.run(userId, ev.id); // foreign product — consume, never grant
      continue;
    }
    if (ev.event === 'new_subscription' || ev.event === 'renewed_subscription') {
      ok = applyPaidEvent(db, {
        userId,
        subscriptionId: p.subscription_id,
        period: p.period,
        expiresAt: p.expires_at,
        planCode: planForSubscription(db, p.subscription_id, userId),
      });
    } else if (ev.event === 'cancelled_subscription') {
      applyCancelEvent(db, userId, p.expires_at);
      ok = true;
    }
    if (ok) applied += 1;
    mark.run(userId, ev.id);
  }
  return applied;
}

/**
 * @param {import('fastify').FastifyInstance} app
 * @param {{db: import('node:sqlite').DatabaseSync, authenticate: Function}} opts
 */
export default async function tributeRoutes(app, { db, authenticate }) {
  /**
   * POST /api/billing/tribute/webhook — PUBLIC. Signed by Tribute with
   * `trbt-signature` (HMAC-SHA256 of the raw body, keyed by the API key).
   * The raw body is stashed on request.raw.rawBody by the JSON parser in
   * app.js — signature check runs BEFORE trusting parsed fields.
   */
  app.post('/tribute/webhook', {
    config: { rateLimit: { max: 120, timeWindow: '1 minute' } },
  }, async (request, reply) => {
    if (!config.tributeApiKey) {
      return reply.code(501).send({ error: 'PROVIDER_NOT_CONFIGURED' });
    }
    const raw = request.raw.rawBody;
    const sig = request.headers['trbt-signature'] || '';
    if (!raw || !sig) {
      return reply.code(401).send({ error: 'INVALID_SIGNATURE' });
    }
    const expected = crypto
      .createHmac('sha256', config.tributeApiKey)
      .update(raw)
      .digest('hex');
    if (!safeEqual(expected, sig)) {
      return reply.code(401).send({ error: 'INVALID_SIGNATURE' });
    }

    const { name, payload } = request.body || {};
    if (!name || !payload || typeof payload !== 'object') {
      return reply.code(400).send({ error: 'INVALID_PAYLOAD' });
    }

    const tgId = payload.telegram_user_id ?? null;
    const subscriptionId = payload.subscription_id ?? null;
    const expiresAt =
      typeof payload.expires_at === 'string' ? payload.expires_at : null;
    const externalId =
      subscriptionId != null && expiresAt ? `trb:${subscriptionId}:${expiresAt}` : null;

    const binding = tgId != null
      ? db.prepare('SELECT user_id FROM tg_bindings WHERE telegram_user_id = ?').get(tgId)
      : null;
    const userId = binding?.user_id ?? null;

    if (
      name === 'new_subscription' ||
      name === 'renewed_subscription'
    ) {
      if (!subscriptionId || !expiresAt || tgId == null) {
        return reply.code(400).send({ error: 'INVALID_PAYLOAD' });
      }
      if (userId == null) {
        // Paid before binding — journal and replay on /api/tg/bind.
        logEvent(db, {
          event: name, externalId, telegramUserId: tgId,
          matchedUserId: null, applied: false, payload,
        });
        request.log.warn({ tgId, subscriptionId }, 'tribute event for unbound telegram user');
        return { ok: true };
      }
      const known = subscriptionMapped(subscriptionId);
      const planCode = known ? planForSubscription(db, subscriptionId, userId) : null;
      const applied = known
        ? withTx(db, () => {
            const ok = applyPaidEvent(db, {
              userId, subscriptionId, period: payload.period, expiresAt, planCode,
            });
            db.prepare(
              'UPDATE subscriptions SET auto_renew = 1 WHERE user_id = ?'
            ).run(userId);
            return ok;
          })
        : false;
      logEvent(db, {
        event: name, externalId, telegramUserId: tgId,
        matchedUserId: userId, applied, payload,
      });
      if (applied) {
        notifyPayment(db, request.log, {
          userId, tgId, planCode,
          headline: name === 'new_subscription' ? '💰 Новая оплата' : '💰 Продление',
          payload,
        });
      }
    } else if (name === 'cancelled_subscription') {
      if (!subscriptionMapped(subscriptionId)) {
        // A shop/other-product cancel must not cap our paid period.
        logEvent(db, {
          event: name, externalId, telegramUserId: tgId,
          matchedUserId: userId, applied: false, payload,
        });
        return { ok: true };
      }
      if (userId == null) {
        logEvent(db, {
          event: name, externalId, telegramUserId: tgId,
          matchedUserId: null, applied: false, payload,
        });
        return { ok: true };
      }
      withTx(db, () => {
        applyCancelEvent(db, userId, expiresAt);
        logEvent(db, {
          event: name, externalId, telegramUserId: tgId,
          matchedUserId: userId, applied: true, payload,
        });
      });
      notifyPayment(db, request.log, {
        userId, tgId, planCode: null,
        headline: '⛔ Отмена автопродления',
        payload,
      });
    } else {
      // Donations, physical orders, digital products — not our surface.
      // Acknowledge so Tribute stops retrying.
      request.log.info({ name }, 'ignoring tribute event');
    }
    return { ok: true };
  });

  /** GET /api/billing/providers — which payment rails are configured. */
  app.get('/providers', { preHandler: authenticate }, async () => ({
    yookassa: !!(config.yookassaShopId && config.yookassaSecretKey),
    tribute: !!(config.tributeApiKey && config.tributeBotUrl),
    tribute_links: config.tributeProductLinks,
    tribute_periods: config.tributePeriods,
  }));
}

/**
 * Telegram binding surface — mounted at /api/tg.
 * @param {import('fastify').FastifyInstance} app
 * @param {{db: import('node:sqlite').DatabaseSync, authenticate: Function}} opts
 */
export async function tgRoutes(app, { db, authenticate }) {
  /**
   * POST /api/tg/link-code — {plan_code?} → one-shot deep-link code for
   * the bind-bot. Launcher opens `bot_url` in the system browser.
   */
  app.post('/link-code', {
    preHandler: authenticate,
    config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
  }, async (request, reply) => {
    if (!config.tributeBotUrl || !config.tgBindSecret) {
      return reply.code(501).send({ error: 'PROVIDER_NOT_CONFIGURED' });
    }
    const planCode = request.body?.plan_code
      ? String(request.body.plan_code)
      : null;
    if (planCode && !findPlan(db, planCode)) {
      return reply.code(400).send({ error: 'UNKNOWN_PLAN' });
    }
    const code = generateCode();
    const expiresAt = new Date(
      Date.now() + LINK_CODE_TTL_MIN * 60_000
    ).toISOString();
    db.prepare(
      `INSERT INTO billing_link_codes (code, user_id, plan_code, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?)`
    ).run(code, request.auth.userId, planCode, expiresAt, nowIso());
    return {
      code,
      bot_url: `${config.tributeBotUrl}${code}`,
      expires_at: expiresAt,
    };
  });

  /**
   * POST /api/tg/bind — called by OUR bind-bot, not end users. Header
   * `x-bot-secret` must equal TG_BIND_SECRET. Body:
   * {code, telegram_user_id, telegram_username}. Consumes the code,
   * upserts the binding, replays unmatched webhook events and returns
   * the product link the bot should show next.
   */
  app.post('/bind', BOT_RL, async (request, reply) => {
    if (!config.tgBindSecret) {
      return reply.code(501).send({ error: 'PROVIDER_NOT_CONFIGURED' });
    }
    if (!safeEqual(request.headers['x-bot-secret'] || '', config.tgBindSecret)) {
      return reply.code(401).send({ error: 'INVALID_SECRET' });
    }
    const { code, telegram_user_id: tgId, telegram_username: tgName } =
      request.body || {};
    if (!code || !Number.isInteger(tgId)) {
      return reply.code(400).send({ error: 'INVALID_PAYLOAD' });
    }
    const row = db
      .prepare('SELECT * FROM billing_link_codes WHERE code = ?')
      .get(String(code));
    if (!row || row.used || row.expires_at <= nowIso()) {
      return reply.code(410).send({ error: 'CODE_INVALID' });
    }
    // Consume + rebind + replay as one transaction — a crash mid-bind
    // must not burn the code without a binding.
    const applied = withTx(db, () => {
      db.prepare('UPDATE billing_link_codes SET used = 1 WHERE code = ?').run(code);
      // Rebind semantics: the latest code wins — the Telegram id moves to
      // the new account, and any previous binding on this account drops.
      db.prepare('DELETE FROM tg_bindings WHERE telegram_user_id = ? OR user_id = ?').run(
        tgId,
        row.user_id
      );
      db.prepare(
        `INSERT INTO tg_bindings (user_id, telegram_user_id, telegram_username, bound_at)
         VALUES (?, ?, ?, ?)`
      ).run(row.user_id, tgId, String(tgName || ''), nowIso());
      return replayUnmatched(db, tgId, row.user_id);
    });
    if (applied > 0) {
      const email =
        db.prepare('SELECT email FROM users WHERE id = ?').get(row.user_id)?.email || '?';
      void notifyOwner(
        `🔗 Привязка TG — применено отложенных платёжных событий: <b>${applied}</b>\n` +
          `Аккаунт: ${esc(email)}\nTG id: <code>${tgId}</code>`,
        request.log
      );
    }
    const planCode = row.plan_code || 'pro';
    return {
      ok: true,
      applied_events: applied,
      plan_code: planCode,
      product_url: config.tributeProductLinks[planCode] || null,
      subscription: subscriptionView(refreshSubscription(db, row.user_id)),
    };
  });

  /**
   * POST /api/tg/login-claim — bot-side half of "sign in with Telegram".
   * The launcher generated a tg_login_codes row via
   * POST /api/auth/telegram-start; the user pressed
   * `t.me/<bot>?start=login_<code>`; the bot claims it here with the
   * sender's Telegram id. The next /telegram-status poll consumes the
   * code and issues the session. Same shared-secret auth as /bind.
   */
  app.post('/login-claim', BOT_RL, async (request, reply) => {
    if (!config.tgBindSecret) {
      return reply.code(501).send({ error: 'PROVIDER_NOT_CONFIGURED' });
    }
    if (!safeEqual(request.headers['x-bot-secret'] || '', config.tgBindSecret)) {
      return reply.code(401).send({ error: 'INVALID_SECRET' });
    }
    const { code, telegram_user_id: tgId, telegram_username: tgName } =
      request.body || {};
    if (!code || !Number.isInteger(tgId)) {
      return reply.code(400).send({ error: 'INVALID_PAYLOAD' });
    }
    const raw = String(code);
    const codeValue = raw.startsWith('login_') ? raw.slice(6) : raw;
    const row = db
      .prepare('SELECT * FROM tg_login_codes WHERE code = ?')
      .get(codeValue);
    if (!row || row.consumed || row.expires_at <= nowIso() || row.telegram_user_id != null) {
      return reply.code(410).send({ error: 'CODE_INVALID' });
    }
    db.prepare(
      `UPDATE tg_login_codes SET telegram_user_id = ?, telegram_username = ?
       WHERE code = ? AND telegram_user_id IS NULL`
    ).run(tgId, String(tgName || ''), codeValue);
    return { ok: true };
  });

  /**
   * GET /api/tg/bind-status?telegram_user_id=… — bot-side lookup for
   * `/status` replies. Same shared-secret auth as /bind.
   */
  app.get('/bind-status', BOT_RL, async (request, reply) => {
    if (!config.tgBindSecret) {
      return reply.code(501).send({ error: 'PROVIDER_NOT_CONFIGURED' });
    }
    if (!safeEqual(request.headers['x-bot-secret'] || '', config.tgBindSecret)) {
      return reply.code(401).send({ error: 'INVALID_SECRET' });
    }
    const tgId = Number(request.query?.telegram_user_id);
    const binding = Number.isInteger(tgId)
      ? db.prepare('SELECT * FROM tg_bindings WHERE telegram_user_id = ?').get(tgId)
      : null;
    if (!binding) return { bound: false };
    const user = db
      .prepare('SELECT email FROM users WHERE id = ?')
      .get(binding.user_id);
    const [local, domain = ''] = (user?.email || '?').split('@');
    const masked =
      local.length <= 2 ? `${local[0] || '?'}…@${domain}` : `${local.slice(0, 2)}…@${domain}`;
    const sub = refreshSubscription(db, binding.user_id);
    const planCode = sub?.plan_code || 'pro';
    const links = config.tributeProductLinks || {};
    return {
      bound: true,
      email_masked: masked,
      subscription: subscriptionView(sub),
      payment_url: links[planCode] || links.pro || null,
    };
  });

  /**
   * POST /api/tg/grant — bot-side owner action: credit days to the
   * account bound to a Telegram id — or directly by `email` for
   * accounts without a TG binding (manual gifts/compensation).
   * Same shared-secret auth as /bind; the bot itself gates the command
   * by OWNER_TG_IDS.
   * Body: {telegram_user_id | email, days, plan_code?} → updated subscription.
   */
  app.post('/grant', BOT_RL, async (request, reply) => {
    if (!config.tgBindSecret) {
      return reply.code(501).send({ error: 'PROVIDER_NOT_CONFIGURED' });
    }
    if (!safeEqual(request.headers['x-bot-secret'] || '', config.tgBindSecret)) {
      return reply.code(401).send({ error: 'INVALID_SECRET' });
    }
    const {
      telegram_user_id: tgId,
      email,
      days,
      plan_code: planCode,
      actor_telegram_user_id: actorTg,
    } = request.body || {};
    const nDays = Number(days);
    const byEmail = typeof email === 'string' && email.includes('@');
    if ((!Number.isInteger(tgId) && !byEmail) || !Number.isInteger(nDays) || nDays < 1 || nDays > 3660) {
      return reply.code(400).send({ error: 'INVALID_PAYLOAD' });
    }
    if (planCode && !findPlan(db, String(planCode))) {
      return reply.code(400).send({ error: 'UNKNOWN_PLAN' });
    }
    let targetUserId = null;
    if (byEmail) {
      const u = db
        .prepare('SELECT id FROM users WHERE email = ? COLLATE NOCASE')
        .get(String(email).trim());
      if (!u) {
        return reply.code(404).send({ error: 'USER_NOT_FOUND' });
      }
      targetUserId = u.id;
    } else {
      const binding = db
        .prepare('SELECT user_id FROM tg_bindings WHERE telegram_user_id = ?')
        .get(tgId);
      if (!binding) {
        return reply.code(404).send({ error: 'NOT_BOUND' });
      }
      targetUserId = binding.user_id;
    }
    const { subscription } = recordPayment(db, {
      userId: targetUserId,
      provider: 'tg_admin',
      externalId: null,
      days: nDays,
      planCode: planCode || null,
    });
    writeAudit(db, tgAudit(db, actorTg, 'tg_grant', byEmail ? email : tgId, {
      days: nDays,
      plan_code: planCode || 'pro',
      target_user_id: targetUserId,
    }));
    request.log.info({ tgId, days: nDays }, 'subscription granted via tg bot');
    return { ok: true, subscription: subscriptionView(subscription) };
  });

  /**
   * POST /api/tg/admin/revoke — bot-side owner action: expire the bound
   * account's subscription immediately (chargeback/refund/manual off —
   * the paid days are simply cut). Same shared-secret auth as /bind.
   */
  app.post('/admin/revoke', BOT_RL, async (request, reply) => {
    if (!config.tgBindSecret) {
      return reply.code(501).send({ error: 'PROVIDER_NOT_CONFIGURED' });
    }
    if (!safeEqual(request.headers['x-bot-secret'] || '', config.tgBindSecret)) {
      return reply.code(401).send({ error: 'INVALID_SECRET' });
    }
    const tgId = Number(request.body?.telegram_user_id);
    const actorTg = Number(request.body?.actor_telegram_user_id) || null;
    if (!Number.isInteger(tgId)) {
      return reply.code(400).send({ error: 'INVALID_PAYLOAD' });
    }
    const binding = db
      .prepare('SELECT user_id FROM tg_bindings WHERE telegram_user_id = ?')
      .get(tgId);
    if (!binding) {
      return reply.code(404).send({ error: 'NOT_BOUND' });
    }
    db.prepare(
      `UPDATE subscriptions
         SET status = 'expired', current_period_end = ?, auto_renew = 0
       WHERE user_id = ?`
    ).run(nowIso(), binding.user_id);
    writeAudit(db, tgAudit(db, actorTg, 'tg_revoke', tgId, {
      target_user_id: binding.user_id,
    }));
    request.log.info({ tgId }, 'subscription revoked via tg bot');
    return {
      ok: true,
      subscription: subscriptionView(refreshSubscription(db, binding.user_id)),
    };
  });

  /**
   * POST /api/tg/admin/set-role — bot-side owner action: set the bound
   * account's role {user|publisher|admin} — e.g. publisher can release
   * games to the catalog. Same shared-secret auth as /bind.
   */
  app.post('/admin/set-role', BOT_RL, async (request, reply) => {
    if (!config.tgBindSecret) {
      return reply.code(501).send({ error: 'PROVIDER_NOT_CONFIGURED' });
    }
    if (!safeEqual(request.headers['x-bot-secret'] || '', config.tgBindSecret)) {
      return reply.code(401).send({ error: 'INVALID_SECRET' });
    }
    const tgId = Number(request.body?.telegram_user_id);
    const actorTg = Number(request.body?.actor_telegram_user_id) || null;
    const role = String(request.body?.role || '');
    if (!Number.isInteger(tgId)) {
      return reply.code(400).send({ error: 'INVALID_PAYLOAD' });
    }
    if (!['user', 'publisher', 'admin'].includes(role)) {
      return reply.code(400).send({ error: 'INVALID_ROLE' });
    }
    const binding = db
      .prepare('SELECT user_id FROM tg_bindings WHERE telegram_user_id = ?')
      .get(tgId);
    if (!binding) {
      return reply.code(404).send({ error: 'NOT_BOUND' });
    }
    db.prepare('UPDATE users SET role = ? WHERE id = ?').run(role, binding.user_id);
    writeAudit(db, tgAudit(db, actorTg, 'tg_set_role', tgId, {
      role,
      target_user_id: binding.user_id,
    }));
    request.log.info({ tgId, role }, 'role set via tg bot');
    return { ok: true, role };
  });

  /**
   * GET /api/tg/admin/subscribers?limit=&offset= — bot-side owner view:
   * every bound Telegram id with role + subscription state. Same
   * shared-secret auth as /bind.
   */
  app.get('/admin/subscribers', BOT_RL, async (request, reply) => {
    if (!config.tgBindSecret) {
      return reply.code(501).send({ error: 'PROVIDER_NOT_CONFIGURED' });
    }
    if (!safeEqual(request.headers['x-bot-secret'] || '', config.tgBindSecret)) {
      return reply.code(401).send({ error: 'INVALID_SECRET' });
    }
    const limit = Math.min(Number(request.query?.limit) || 50, 200);
    const offset = Math.max(Number(request.query?.offset) || 0, 0);
    const rows = db
      .prepare(
        `SELECT b.telegram_user_id, b.telegram_username, b.bound_at,
                u.id AS user_id, u.role, u.email,
                s.status AS sub_status, s.plan_code, s.current_period_end, s.auto_renew
           FROM tg_bindings b
           JOIN users u ON u.id = b.user_id
           LEFT JOIN subscriptions s ON s.user_id = u.id
          ORDER BY b.bound_at DESC
          LIMIT ? OFFSET ?`
      )
      .all(limit, offset);
    const total = db
      .prepare('SELECT COUNT(*) AS c FROM tg_bindings')
      .get().c;
    return {
      total,
      subscribers: rows.map((r) => {
        const active =
          r.sub_status === 'active' &&
          (!r.current_period_end || r.current_period_end > nowIso());
        return {
          telegram_user_id: r.telegram_user_id,
          telegram_username: r.telegram_username,
          bound_at: r.bound_at,
          user_id: r.user_id,
          role: r.role,
          subscription: {
            status: active ? 'active' : 'expired',
            plan_code: r.plan_code || 'pro',
            current_period_end: r.current_period_end,
            auto_renew: !!r.auto_renew,
            days_left: active
              ? Math.max(
                  0,
                  Math.ceil((new Date(r.current_period_end) - Date.now()) / 86400000)
                )
              : 0,
          },
        };
      }),
    };
  });

  /**
   * POST /api/tg/reset-password — bot-side recovery: sets a random
   * temporary password on the account bound to `telegram_user_id` and
   * returns it ONCE (the bot shows it to the user; nothing is stored
   * readable). All existing sessions die via token_version bump.
   * Recovery path for tg_- and tt_- accounts that have no usable password.
   */
  app.post('/reset-password', BOT_RL, async (request, reply) => {
    if (!config.tgBindSecret) {
      return reply.code(501).send({ error: 'PROVIDER_NOT_CONFIGURED' });
    }
    if (!safeEqual(request.headers['x-bot-secret'] || '', config.tgBindSecret)) {
      return reply.code(401).send({ error: 'INVALID_SECRET' });
    }
    const tgId = Number(request.body?.telegram_user_id);
    const actorTg = Number(request.body?.actor_telegram_user_id) || null;
    if (!Number.isInteger(tgId)) {
      return reply.code(400).send({ error: 'INVALID_PAYLOAD' });
    }
    const binding = db
      .prepare('SELECT user_id FROM tg_bindings WHERE telegram_user_id = ?')
      .get(tgId);
    if (!binding) {
      return reply.code(404).send({ error: 'NOT_BOUND' });
    }
    const tempPassword = generateTempPassword();
    setUserPassword(db, binding.user_id, hashPassword(tempPassword));
    bumpTokenVersion(db, binding.user_id);
    writeAudit(db, tgAudit(db, actorTg ?? tgId, 'tg_password_reset', tgId, {
      target_user_id: binding.user_id,
    }));
    request.log.info({ tgId }, 'password reset via tg bot');
    return { ok: true, temporary_password: tempPassword };
  });

  /**
   * GET /api/tg/admin/audit?limit= — bot-side owner view of the audit
   * journal (last N entries, newest first). Same shared-secret auth.
   */
  app.get('/admin/audit', BOT_RL, async (request, reply) => {
    if (!config.tgBindSecret) {
      return reply.code(501).send({ error: 'PROVIDER_NOT_CONFIGURED' });
    }
    if (!safeEqual(request.headers['x-bot-secret'] || '', config.tgBindSecret)) {
      return reply.code(401).send({ error: 'INVALID_SECRET' });
    }
    const limit = Math.min(Number(request.query?.limit) || 20, 100);
    const rows = db
      .prepare(
        `SELECT a.action, a.target, a.actor_label, a.created_at, u.email AS actor_email
           FROM admin_audit a
           LEFT JOIN users u ON u.id = a.actor_id
          ORDER BY a.id DESC
          LIMIT ?`
      )
      .all(limit);
    return {
      entries: rows.map((r) => ({
        action: r.action,
        target: r.target,
        actor: r.actor_email || r.actor_label || 'system',
        created_at: r.created_at,
      })),
    };
  });

  /** GET /api/tg/status — the caller's own binding (launcher UI). */
  app.get('/status', { preHandler: authenticate }, async (request) => {
    const binding = db
      .prepare('SELECT * FROM tg_bindings WHERE user_id = ?')
      .get(request.auth.userId);
    return {
      bound: !!binding,
      telegram_username: binding?.telegram_username || null,
      bound_at: binding?.bound_at || null,
    };
  });

  /** POST /api/tg/unbind — detach the caller's Telegram account. */
  app.post('/unbind', { preHandler: authenticate }, async (request) => {
    db.prepare('DELETE FROM tg_bindings WHERE user_id = ?').run(request.auth.userId);
    return { ok: true };
  });
}
