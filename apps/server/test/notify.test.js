/**
 * @file notify.test.js
 * Owner notifications (TG_ALERT_*) on billing events + grant-by-email.
 * The Bot API is faked by a local HTTP server via TG_API_BASE.
 */

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';

process.env.TRIBUTE_API_KEY = 'trb-test-key';
process.env.TRIBUTE_BOT_URL = 'https://t.me/testbind_bot?start=';
process.env.TG_BIND_SECRET = 'bind-test-secret';
process.env.TRIBUTE_PRODUCT_LINKS = JSON.stringify({ pro: 'https://t.me/tribute?startapp=pro' });
process.env.TRIBUTE_PLAN_MAP = JSON.stringify({ '1644': 'pro' });
process.env.TG_ALERT_TOKEN = 'alert-token';
process.env.TG_ALERT_CHAT_ID = '999111';

const KEY = process.env.TRIBUTE_API_KEY;
const SECRET = process.env.TG_BIND_SECRET;
const BOT = { 'x-bot-secret': SECRET };

let app;
let db;
let tgServer;
let tgPort;
const received = [];

function webhook(body, sig) {
  const raw = JSON.stringify(body);
  const signature =
    sig ?? crypto.createHmac('sha256', KEY).update(raw).digest('hex');
  return app.inject({
    method: 'POST',
    url: '/api/billing/tribute/webhook',
    headers: { 'content-type': 'application/json', 'trbt-signature': signature },
    payload: body,
  });
}

const subEvent = (name, over = {}) => ({
  name,
  created_at: new Date().toISOString(),
  sent_at: new Date().toISOString(),
  payload: {
    subscription_name: 'chlauncher Pro',
    subscription_id: 1644,
    period_id: 1547,
    period: 'monthly',
    price: 245000,
    amount: 220000,
    currency: 'rub',
    telegram_user_id: 555000111,
    telegram_username: 'tester',
    expires_at: new Date(Date.now() + 30 * 86400000).toISOString(),
    ...over,
  },
});

async function register(email) {
  const res = await app.inject({
    method: 'POST',
    url: '/api/auth/register',
    payload: { email, password: 'secret123', hwid: `HW-${email}` },
  });
  return res.json();
}

async function bindUser(token, tgId) {
  const link = await app.inject({
    method: 'POST',
    url: '/api/tg/link-code',
    headers: { authorization: `Bearer ${token}` },
    payload: {},
  });
  const { code } = link.json();
  const res = await app.inject({
    method: 'POST',
    url: '/api/tg/bind',
    headers: { 'content-type': 'application/json', ...BOT },
    payload: { code, telegram_user_id: tgId, telegram_username: 'tester' },
  });
  assert.equal(res.statusCode, 200, res.body);
}

/** Notifications are fire-and-forget — give the fetch a tick to land. */
const flush = () => new Promise((r) => setTimeout(r, 250));

before(async () => {
  tgServer = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      received.push({ url: req.url, body: JSON.parse(body || '{}') });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{"ok":true}');
    });
  });
  await new Promise((r) => tgServer.listen(0, '127.0.0.1', r));
  tgPort = tgServer.address().port;
  process.env.TG_API_BASE = `http://127.0.0.1:${tgPort}`;

  const { buildApp } = await import('../src/app.js');
  ({ app, db } = await buildApp({ databasePath: ':memory:' }));
});

after(async () => {
  tgServer?.close();
});

test('paid webhook notifies the owner with plan, price and account', async () => {
  const u = await register('pay1@test.dev');
  await bindUser(u.token, 555000111);
  received.length = 0;

  const res = await webhook(subEvent('new_subscription'));
  assert.equal(res.statusCode, 200);
  await flush();

  assert.equal(received.length, 1, 'exactly one notification');
  const msg = received[0];
  assert.ok(msg.url.includes('/botalert-token/sendMessage'), msg.url);
  assert.equal(msg.body.chat_id, '999111');
  assert.match(msg.body.text, /Новая оплата/);
  assert.match(msg.body.text, /pro · monthly/);
  assert.match(msg.body.text, /2450₽/);
  assert.match(msg.body.text, /pay1@test\.dev/);
  assert.match(msg.body.text, /555000111/);
});

test('cancellation notifies the owner', async () => {
  received.length = 0;
  const res = await webhook(subEvent('cancelled_subscription'));
  assert.equal(res.statusCode, 200);
  await flush();
  assert.equal(received.length, 1);
  assert.match(received[0].body.text, /Отмена автопродления/);
});

test('unmapped product events do not notify', async () => {
  received.length = 0;
  await webhook(subEvent('new_subscription', { subscription_id: 999999 }));
  await flush();
  assert.equal(received.length, 0);
});

test('grant by email credits days without a tg binding', async () => {
  const u = await register('grantmail@test.dev');
  const before = db
    .prepare('SELECT user_id FROM tg_bindings')
    .all()
    .map((r) => r.user_id);
  assert.ok(!before.includes(u.user?.id), 'no binding expected');

  const res = await app.inject({
    method: 'POST',
    url: '/api/tg/grant',
    headers: { 'content-type': 'application/json', ...BOT },
    payload: { email: 'GrantMail@test.dev', days: 14 },
  });
  assert.equal(res.statusCode, 200, res.body);
  const sub = res.json().subscription;
  assert.equal(sub.status, 'active');
  assert.ok(sub.days_left >= 13 && sub.days_left <= 14, `days_left=${sub.days_left}`);
});

test('grant by email: unknown email → USER_NOT_FOUND, invalid payload rejected', async () => {
  const missing = await app.inject({
    method: 'POST',
    url: '/api/tg/grant',
    headers: { 'content-type': 'application/json', ...BOT },
    payload: { email: 'nobody@test.dev', days: 14 },
  });
  assert.equal(missing.statusCode, 404);
  assert.equal(missing.json().error, 'USER_NOT_FOUND');

  const bad = await app.inject({
    method: 'POST',
    url: '/api/tg/grant',
    headers: { 'content-type': 'application/json', ...BOT },
    payload: { email: 'not-an-email', days: 14 },
  });
  assert.equal(bad.statusCode, 400);
});

test('grant by email requires the bot secret', async () => {
  const res = await app.inject({
    method: 'POST',
    url: '/api/tg/grant',
    headers: { 'content-type': 'application/json' },
    payload: { email: 'grantmail@test.dev', days: 14 },
  });
  assert.equal(res.statusCode, 401);
});
