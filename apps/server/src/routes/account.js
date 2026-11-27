/**
 * @file routes/account.js
 * Authenticated account routes: profile fetch and HWID reset.
 *
 * HWID reset is rate-limited to once per 7 days — this is the anti
 * account-sharing control: a streamer may move to a new PC, but cannot
 * hop the same subscription across many machines.
 */

import {
  findUserById,
  setUserHwid,
  markHwidReset,
  recordDeviceEvent,
  setUserPassword,
  bumpTokenVersion,
  nowIso,
} from '../db.js';
import { isUsableHwid, hwidHash, ipHash } from '../hwid.js';
import { hashPassword, verifyPassword, passwordPolicyError, signToken } from '../auth.js';
import { refreshSubscription, subscriptionView } from '../subscriptions.js';

const HWID_RESET_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * @param {import('fastify').FastifyInstance} app
 * @param {{db: import('node:sqlite').DatabaseSync, authenticate: Function}} opts
 */
export default async function accountRoutes(app, { db, authenticate }) {
  app.addHook('preHandler', authenticate);

  /**
   * GET /api/account/me — current profile + live subscription status.
   */
  app.get('/me', async (request) => {
    const user = findUserById(db, request.auth.userId);
    const subscription = refreshSubscription(db, user.id);
    return {
      user: {
        id: user.id,
        email: user.email,
        // Raw HWIDs never leave the server — the stored value is an HMAC
        // and the UI only needs "is a device bound".
        hwid_bound: !!user.hwid,
        hwid_last_reset: user.hwid_last_reset,
        created_at: user.created_at,
      },
      subscription: subscriptionView(subscription),
    };
  });

  /**
   * POST /api/account/reset-hwid
   * Body: {hwid?} — if provided, binds that device immediately; otherwise
   * the binding is cleared and the next login re-binds automatically.
   * Allowed at most once per 7 days → 403 HWID_RESET_COOLDOWN otherwise.
   */
  app.post('/reset-hwid', async (request, reply) => {
    const user = findUserById(db, request.auth.userId);
    if (user.hwid_last_reset) {
      const elapsed = Date.now() - new Date(user.hwid_last_reset).getTime();
      if (elapsed < HWID_RESET_COOLDOWN_MS) {
        recordDeviceEvent(
          db, user.id, 'reset_requested', null, ipHash(request.ip)
        );
        return reply.code(403).send({
          error: 'HWID_RESET_COOLDOWN',
          retry_after_ms: HWID_RESET_COOLDOWN_MS - elapsed,
        });
      }
    }
    const { hwid } = request.body || {};
    if (hwid != null && !isUsableHwid(hwid)) {
      return reply.code(400).send({ error: 'HWID_UNAVAILABLE' });
    }
    const hash = hwid ? hwidHash(hwid) : null;
    setUserHwid(db, user.id, hash);
    markHwidReset(db, user.id);
    recordDeviceEvent(db, user.id, 'reset', hash, ipHash(request.ip));
    return { ok: true, hwid_bound: !!hash, reset_at: nowIso() };
  });

  /**
   * POST /api/account/change-password
   * Body: {current_password, new_password} — verifies the current
   * password, enforces the password policy on the new one, then bumps
   * token_version so every other session dies with the old credential.
   * Rate-limited like login: an online brute-force path otherwise exists
   * for any leaked JWT.
   */
  app.post(
    '/change-password',
    { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const { current_password, new_password } = request.body || {};
      const user = findUserById(db, request.auth.userId);
      if (!verifyPassword(current_password || '', user.password_hash)) {
        return reply.code(401).send({ error: 'INVALID_CREDENTIALS' });
      }
      const pwErr = passwordPolicyError(new_password);
      if (pwErr) {
        return reply.code(400).send({ error: pwErr });
      }
      setUserPassword(db, user.id, hashPassword(new_password));
      // Old-password sessions must die too — the response carries a fresh
      // token so the caller's own session survives the bump.
      bumpTokenVersion(db, user.id);
      const fresh = findUserById(db, user.id);
      recordDeviceEvent(db, user.id, 'password_changed', null, ipHash(request.ip));
      return { ok: true, token: signToken(fresh) };
    }
  );
}
