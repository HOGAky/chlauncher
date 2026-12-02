/**
 * @file tts-proxy.test.js
 * The voice proxy (/api/tts/*) in front of the loopback Python server:
 *  - unauthenticated → 401
 *  - authenticated but no active subscription → 403 SUBSCRIPTION_REQUIRED
 *  - subscribed → transparent forward upstream, binary body verbatim
 *  - unknown paths → 404 (no open proxy)
 *  - oversized bodies → 413
 *  - upstream down → 502 SERVER_UNAVAILABLE
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { buildApp } from '../src/app.js';
import { config } from '../src/config.js';
import { updateSubscription, isoInDays } from '../src/db.js';

let app, db, upstream, upstreamPort;
let upstreamRequests = [];
const WAV_STUB = Buffer.from('RIFFstub-wav-bytes');

before(async () => {
  upstream = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      upstreamRequests.push({
        method: req.method,
        url: req.url,
        body: Buffer.concat(chunks),
      });
      if (req.url.startsWith('/health')) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ models: ['m1'], speakers: ['aidar'] }));
      } else {
        res.writeHead(200, { 'content-type': 'audio/wav' });
        res.end(WAV_STUB);
      }
    });
  });
  await new Promise((r) => upstream.listen(0, '127.0.0.1', r));
  upstreamPort = upstream.address().port;

  config.voiceUpstream = `http://127.0.0.1:${upstreamPort}`;
  ({ app, db } = await buildApp());
});
after(async () => {
  await app.close();
  upstream.close();
});

const register = async (email, { subscribed = false } = {}) => {
  const res = await app.inject({
    method: 'POST',
    url: '/api/auth/register',
    payload: { email, password: 'secret123', hwid: 'HWID-TTSPX' },
  });
  const body = res.json();
  if (subscribed) {
    const uid = db.prepare('SELECT id FROM users WHERE email = ?').get(email).id;
    updateSubscription(db, uid, 'active', isoInDays(30));
  }
  return `Bearer ${body.token}`;
};

test('requires auth + active subscription', async () => {
  const noAuth = await app.inject({ method: 'GET', url: '/api/tts/health' });
  assert.equal(noAuth.statusCode, 401);

  const noSub = await app.inject({
    method: 'GET',
    url: '/api/tts/health',
    headers: { authorization: await register('tts-nosub@x.io') },
  });
  assert.equal(noSub.statusCode, 403);
  assert.equal(noSub.json().error, 'SUBSCRIPTION_REQUIRED');
});

test('health forwards upstream and passes JSON through', async () => {
  const auth = await register('tts-health@x.io', { subscribed: true });
  const res = await app.inject({
    method: 'GET',
    url: '/api/tts/health',
    headers: { authorization: auth },
  });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.json(), { models: ['m1'], speakers: ['aidar'] });
  assert.equal(upstreamRequests.at(-1).url, '/health');
});

test('POST /tts forwards text body and returns binary wav verbatim', async () => {
  const auth = await register('tts-say@x.io', { subscribed: true });
  const res = await app.inject({
    method: 'POST',
    url: '/api/tts/tts?speaker=aidar&speed=1.02&vol=1.00',
    headers: { authorization: auth, 'content-type': 'application/x-voice-raw' },
    payload: Buffer.from('привет, стрим', 'utf8'),
  });
  assert.equal(res.statusCode, 200);
  assert.equal(res.headers['content-type'], 'audio/wav');
  assert.deepEqual(res.rawPayload, WAV_STUB);
  const seen = upstreamRequests.at(-1);
  assert.equal(seen.body.toString('utf8'), 'привет, стрим');
  assert.ok(seen.url.startsWith('/tts?speaker=aidar'));
});

test('POST /convert accepts wav within the audio cap', async () => {
  const auth = await register('tts-conv@x.io', { subscribed: true });
  const fakeWav = Buffer.alloc(200 * 1024, 1);
  const res = await app.inject({
    method: 'POST',
    url: '/api/tts/convert?model=m1&pitch=2&index_rate=0.7',
    headers: { authorization: auth, 'content-type': 'application/x-voice-raw' },
    payload: fakeWav,
  });
  assert.equal(res.statusCode, 200);
  assert.equal(upstreamRequests.at(-1).body.length, fakeWav.length);
});

test('non-whitelisted paths get 404 — no open proxy', async () => {
  const auth = await register('tts-404@x.io', { subscribed: true });
  const res = await app.inject({
    method: 'GET',
    url: '/api/tts/admin/secret',
    headers: { authorization: auth },
  });
  assert.equal(res.statusCode, 404);
});

test('oversized text body rejected with 413', async () => {
  const auth = await register('tts-big@x.io', { subscribed: true });
  const res = await app.inject({
    method: 'POST',
    url: '/api/tts/tts?speaker=aidar',
    headers: { authorization: auth, 'content-type': 'application/x-voice-raw' },
    payload: Buffer.alloc(8 * 1024, 97),
  });
  assert.equal(res.statusCode, 413);
});

test('upstream down → 502 SERVER_UNAVAILABLE', async () => {
  const auth = await register('tts-down@x.io', { subscribed: true });
  const saved = config.voiceUpstream;
  config.voiceUpstream = 'http://127.0.0.1:1';
  try {
    const res = await app.inject({
      method: 'GET',
      url: '/api/tts/health',
      headers: { authorization: auth },
    });
    assert.equal(res.statusCode, 502);
    assert.equal(res.json().error, 'SERVER_UNAVAILABLE');
  } finally {
    config.voiceUpstream = saved;
  }
});
