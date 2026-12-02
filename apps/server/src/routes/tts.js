/**
 * @file routes/tts.js
 * Subscription-gated proxy for the self-hosted voice server (silero TTS +
 * RVC character conversion, tools/rvc-server) running on 127.0.0.1:7865.
 *
 * Why: the Python voice stack (PyTorch + models, 3-4 GB) is far too heavy
 * to install on every streamer's machine, so it lives next to the API and
 * launchers call it through here with their JWT. The upstream service
 * itself binds loopback only — this proxy is the sole public surface.
 *
 * Contract (mirrors the voice server verbatim):
 *   GET  /api/tts/health   → { models, speakers, ... }   (auth + sub)
 *   POST /api/tts/tts      → text body in, WAV out       (auth + sub)
 *   POST /api/tts/convert  → WAV body in, WAV out        (auth + sub)
 *
 * The launcher prefers its local voice server when one is running and
 * falls back here, so proxy traffic is the common case, not the only one.
 */

import { config } from '../config.js';
import { hasActiveSubscription } from '../subscriptions.js';

const PREFIX = '/api/tts';
const PROXY_WINDOW_MS = 60 * 1000;
// Silero synthesis is seconds; RVC conversion of a long phrase on CPU can
// approach a minute. Must stay under the launcher's 180s client timeout.
const PROXY_TIMEOUT_MS = 150 * 1000;
// Per-user cap: a busy stream rarely exceeds ~10 spoken phrases/min, and
// every synthesis burns real CPU on a shared box.
const MAX_PER_MIN = config.voiceMaxPerMin;
// /tts input is UTF-8 text (a phrase, not a book); /convert input is a
// mono WAV of that phrase (~50 KB/sec of audio). Caps are generous.
const MAX_TEXT_BYTES = 4 * 1024;
const MAX_AUDIO_BYTES = 15 * 1024 * 1024;

/** Only these upstream paths exist — everything else is a plain 404. */
const ALLOWED_PATH = /^\/(health|tts|convert)(\?|$)/;

/** Response headers not copied back (hop-by-hop; Fastify recomputes). */
const SKIP_RESP_HEADERS = new Set([
  'connection',
  'keep-alive',
  'transfer-encoding',
  'content-length',
  'content-encoding',
]);

/**
 * Read the raw request body when Fastify left it unparsed (the launcher
 * posts octet-stream / no-content-type bytes). Returns null when the
 * stream was already consumed by a parser.
 * @param {import('fastify').FastifyRequest} request
 * @param {number} cap
 */
async function readRawBody(request, cap) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request.raw) {
    size += chunk.length;
    if (size > cap) return { overflow: true, buf: null };
    chunks.push(chunk);
  }
  return { overflow: false, buf: Buffer.concat(chunks) };
}

/**
 * @param {import('fastify').FastifyInstance} app
 * @param {{db: import('node:sqlite').DatabaseSync, authenticate: Function}} opts
 */
export default async function ttsRoutes(app, { db, authenticate }) {
  const hits = new Map(); // userId → {count, resetAt}
  const sweep = setInterval(() => {
    const now = Date.now();
    for (const [k, e] of hits) if (e.resetAt <= now) hits.delete(k);
  }, 10 * 60 * 1000);
  sweep.unref();
  app.addHook('onClose', async () => clearInterval(sweep));

  const throttled = (userId) => {
    const e = hits.get(userId);
    const now = Date.now();
    if (!e || e.resetAt <= now) {
      hits.set(userId, { count: 1, resetAt: now + PROXY_WINDOW_MS });
      return 0;
    }
    e.count += 1;
    return e.count > MAX_PER_MIN ? e.resetAt - now : 0;
  };

  app.route({
    method: ['GET', 'POST'],
    url: '/*',
    preHandler: authenticate,
    bodyLimit: MAX_AUDIO_BYTES,
    handler: async (request, reply) => {
      // CPU on the shared box is the real cost — same gate as the rest
      // of the TTS surface (free plan has `tts: false` in entitlements).
      if (!hasActiveSubscription(db, request.auth.userId)) {
        return reply.code(403).send({ error: 'SUBSCRIPTION_REQUIRED' });
      }
      const retryIn = throttled(request.auth.userId);
      if (retryIn > 0) {
        return reply.code(429).send({
          error: 'TOO_MANY_ATTEMPTS',
          retry_after_ms: retryIn,
        });
      }

      const rest = (request.raw.url || '').slice(PREFIX.length);
      if (!ALLOWED_PATH.test(rest)) {
        return reply.code(404).send({ error: 'NOT_FOUND' });
      }
      const upstream = `${config.voiceUpstream}${rest}`;

      // Body: either the octet-stream parser buffered it, or it is still
      // sitting in the raw stream (no content-type). Text cap for /tts,
      // audio cap for /convert.
      let body = null;
      if (request.method === 'POST') {
        const cap = rest.startsWith('/tts') ? MAX_TEXT_BYTES : MAX_AUDIO_BYTES;
        if (Buffer.isBuffer(request.body)) {
          if (request.body.length > cap) {
            return reply.code(413).send({ error: 'PAYLOAD_TOO_LARGE' });
          }
          body = request.body;
        } else {
          const { overflow, buf } = await readRawBody(request, cap);
          if (overflow) {
            return reply.code(413).send({ error: 'PAYLOAD_TOO_LARGE' });
          }
          body = buf;
        }
        if (!body || body.length === 0) {
          return reply.code(400).send({ error: 'BAD_REQUEST' });
        }
      }

      /** @type {RequestInit} */
      const init = {
        method: request.method,
        redirect: 'manual',
        signal: AbortSignal.timeout(PROXY_TIMEOUT_MS),
      };
      if (body) init.body = body;

      let res;
      try {
        res = await fetch(upstream, init);
      } catch (err) {
        request.log.warn({ err }, 'voice upstream request failed');
        return reply
          .code(502)
          .send({ error: 'SERVER_UNAVAILABLE', retryable: true });
      }

      reply.code(res.status);
      for (const [k, v] of res.headers) {
        if (!SKIP_RESP_HEADERS.has(k.toLowerCase())) reply.header(k, v);
      }
      return reply.send(Buffer.from(await res.arrayBuffer()));
    },
  });
}
