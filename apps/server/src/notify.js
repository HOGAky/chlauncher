/**
 * @file notify.js — owner notifications over the Telegram Bot API.
 * Fire-and-forget: billing paths must never block or fail because a
 * notification couldn't be delivered, so every error is swallowed into
 * the log. Disabled unless TG_ALERT_TOKEN + TG_ALERT_CHAT_ID are set.
 */
import { config } from './config.js';

/**
 * Sends an HTML message to the owner's chat. Best-effort, never throws.
 * @param {string} text HTML body (parse_mode=HTML)
 * @param {{warn?: Function}} [log] optional fastify-style logger
 */
export async function notifyOwner(text, log) {
  if (!config.tgAlertToken || !config.tgAlertChatId) return;
  try {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 5000);
    const res = await fetch(
      `${config.tgApiBase}/bot${config.tgAlertToken}/sendMessage`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          chat_id: config.tgAlertChatId,
          text,
          parse_mode: 'HTML',
          disable_web_page_preview: true,
        }),
        signal: ctl.signal,
      }
    ).finally(() => clearTimeout(timer));
    if (!res.ok) {
      log?.warn?.({ status: res.status }, 'owner notification failed');
    }
  } catch (err) {
    log?.warn?.({ err: String(err) }, 'owner notification error');
  }
}

/** Escapes user-controlled text for HTML parse_mode. */
export function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}
