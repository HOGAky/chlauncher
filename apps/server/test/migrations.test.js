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

test('v23: pro and expert gain ring_escape, free does not', () => {
  const { dir, file } = freshDb();
  try {
    const db = reopen(file, 22, (d) => {
      const rows = d.prepare("SELECT code, entitlements FROM plans WHERE code IN ('pro','expert')").all();
      const upd = d.prepare('UPDATE plans SET entitlements = ? WHERE code = ?');
      for (const row of rows) {
        const ent = JSON.parse(row.entitlements);
        ent.interactive_games = ent.interactive_games.filter((g) => g !== 'ring_escape');
        upd.run(JSON.stringify(ent), row.code);
      }
    });
    for (const code of ['pro', 'expert']) {
      const row = db.prepare('SELECT entitlements FROM plans WHERE code = ?').get(code);
      const ent = JSON.parse(row.entitlements);
      assert.ok(ent.interactive_games.includes('ring_escape'), `${code} unlocked ring_escape`);
    }
    const free = db.prepare("SELECT entitlements FROM plans WHERE code = 'free'").get();
    assert.ok(!JSON.parse(free.entitlements).interactive_games.includes('ring_escape'));
    db.close();

    const again = openDatabase(file);
    const pro = JSON.parse(
      again.prepare("SELECT entitlements FROM plans WHERE code = 'pro'").get().entitlements
    );
    assert.equal(
      pro.interactive_games.filter((g) => g === 'ring_escape').length,
      1,
      'second migrate pass does not duplicate the game'
    );
    again.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
