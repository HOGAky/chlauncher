/**
 * @file migrations.test.js
 * Linear-migration behavior: legacy seed values are upgraded in place,
 * owner-customized values survive. Uses temp file DBs — user_version is
 * rewound by hand and the reopening migrate() pass applies the delta.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { openDatabase } from '../src/db.js';

function freshDb() {
  const dir = mkdtempSync(join(tmpdir(), 'chl-mig-'));
  const file = join(dir, 'test.db');
  return { dir, file };
}

/** Reopen a db file after rewinding user_version (and optional tweaks). */
function reopen(file, version, tweak) {
  let db = openDatabase(file);
  if (tweak) tweak(db);
  db.exec(`PRAGMA user_version = ${version}`);
  db.close();
  db = openDatabase(file);
  return db;
}

test('v22: legacy pro seed price 240000 migrates to 245000', () => {
  const { dir, file } = freshDb();
  try {
    const db = reopen(file, 21, (d) => {
      d.prepare("UPDATE plans SET price_minor = 240000 WHERE code = 'pro'").run();
    });
    const pro = db.prepare("SELECT price_minor FROM plans WHERE code = 'pro'").get();
    assert.equal(pro.price_minor, 245000);
    const v = db.prepare('PRAGMA user_version').get().user_version;
    assert.ok(v >= 22, `user_version advanced (${v})`);
    db.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('v22: owner-custom pro price survives the migration', () => {
  const { dir, file } = freshDb();
  try {
    const db = reopen(file, 21, (d) => {
      d.prepare("UPDATE plans SET price_minor = 199000 WHERE code = 'pro'").run();
    });
    const pro = db.prepare("SELECT price_minor FROM plans WHERE code = 'pro'").get();
    assert.equal(pro.price_minor, 199000, 'custom pricing untouched');
    db.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('fresh seed: pro is 245000 with every entitlement', () => {
  const { dir, file } = freshDb();
  try {
    const db = openDatabase(file);
    const pro = db.prepare("SELECT * FROM plans WHERE code = 'pro'").get();
    assert.equal(pro.price_minor, 245000);
    const ent = JSON.parse(pro.entitlements);
    assert.equal(ent.tts, true);
    assert.equal(ent.mc_premium_plugins, true);
    db.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
