/**
 * @file error-coverage.test.js
 * Static scan: every machine error code emitted anywhere in src/ must
 * have a human message in ERROR_MESSAGES — otherwise the client shows the
 * generic "непредвиденная ошибка" fallback. Runs over source text (no
 * imports needed) so it stays fast and dependency-free.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..', 'src');

function* jsFiles(dir) {
  for (const entry of readdirSync(dir)) {
    const p = join(dir, entry);
    if (statSync(p).isDirectory()) yield* jsFiles(p);
    else if (entry.endsWith('.js')) yield p;
  }
}

const EMITTED = /error:\s*'([A-Z][A-Z0-9_]+)'/g;

test('every emitted error code has a human message', async () => {
  const { ERROR_MESSAGES } = await import('../src/errors.js');
  const codes = new Set();
  for (const file of jsFiles(SRC)) {
    const text = readFileSync(file, 'utf8');
    for (const m of text.matchAll(EMITTED)) codes.add(m[1]);
  }
  assert.ok(codes.size > 50, `scan sanity: expected many codes, got ${codes.size}`);
  const missing = [...codes].filter((c) => !(c in ERROR_MESSAGES)).sort();
  assert.deepEqual(
    missing,
    [],
    `error codes without a human message: ${missing.join(', ')}`
  );
});

test('password policy message matches the actual policy', async () => {
  const { ERROR_MESSAGES } = await import('../src/errors.js');
  const auth = readFileSync(join(SRC, 'auth.js'), 'utf8');
  const m = auth.match(/password\.length\s*<\s*(\d+)/);
  assert.ok(m, 'password length policy found in auth.js');
  assert.ok(
    ERROR_MESSAGES.PASSWORD_TOO_SHORT.includes(`минимум ${m[1]} символов`),
    `message "${ERROR_MESSAGES.PASSWORD_TOO_SHORT}" should mention the real minimum (${m[1]})`
  );
});
