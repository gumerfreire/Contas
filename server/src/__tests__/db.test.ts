import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { DB_FILE, LEGACY_DB_FILE, MIGRATIONS, openDatabase } from '../db';

const dirs: string[] = [];
function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'contas-db-test-'));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe('database migrations and legacy adoption', () => {
  it('creates a fresh database at schema v2 with initial balance, incomes and transfers', () => {
    const dir = tempDir();
    const db = openDatabase(dir);
    try {
      expect(db.pragma('user_version', { simple: true })).toBe(MIGRATIONS.length);
      const version = db.pragma('user_version', { simple: true }) as number;
      expect(version).toBe(2);

      const walletColumns = (db.prepare('PRAGMA table_info(wallets)').all() as Array<{ name: string }>).map((c) => c.name);
      expect(walletColumns).toContain('initial_balance_cents');
      const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{ name: string }>).map((t) => t.name);
      expect(tables).toEqual(expect.arrayContaining(['incomes', 'transfers']));
      expect(fs.existsSync(path.join(dir, DB_FILE))).toBe(true);
    } finally {
      db.close();
    }
  });

  it('adopts a legacy cartostracker.db and upgrades it in place without losing data', () => {
    const dir = tempDir();
    // Simulate a v1 deployment: old file name, v1 schema only, existing rows.
    const legacyPath = path.join(dir, LEGACY_DB_FILE);
    const legacy = new Database(legacyPath);
    legacy.exec(MIGRATIONS[0]!);
    legacy.pragma('user_version = 1');
    const now = '2026-12-01T10:00:00.000Z';
    legacy.prepare('INSERT INTO meta (key, value) VALUES (?, ?)').run('seq', '5');
    legacy.prepare('INSERT INTO meta (key, value) VALUES (?, ?)').run('pin_hash', 'scrypt$aa$bb');
    legacy.prepare('INSERT INTO members (id, name, name_key, created_at, updated_at, seq) VALUES (?, ?, ?, ?, ?, ?)').run('m1', 'Ana', 'ana', now, now, 1);
    legacy
      .prepare("INSERT INTO wallets (id, name, sort_order, archived_at, created_at, updated_at, seq) VALUES ('w1', 'Efectivo', 0, NULL, ?, ?, 2)")
      .run(now, now);
    legacy.close();

    const db = openDatabase(dir);
    try {
      // Legacy file moved to the new name, side files handled, schema upgraded to v2.
      expect(fs.existsSync(legacyPath)).toBe(false);
      expect(fs.existsSync(path.join(dir, DB_FILE))).toBe(true);
      expect(db.pragma('user_version', { simple: true })).toBe(2);
      // Existing data survived and new columns/tables are available.
      const wallet = db.prepare('SELECT id, name, initial_balance_cents AS initialBalanceCents FROM wallets WHERE id = ?').get('w1') as
        | { id: string; name: string; initialBalanceCents: number }
        | undefined;
      expect(wallet).toEqual({ id: 'w1', name: 'Efectivo', initialBalanceCents: 0 });
      expect((db.prepare('SELECT COUNT(*) AS n FROM members').get() as { n: number }).n).toBe(1);
      expect((db.prepare('SELECT COUNT(*) AS n FROM incomes').get() as { n: number }).n).toBe(0);
      expect((db.prepare('SELECT COUNT(*) AS n FROM transfers').get() as { n: number }).n).toBe(0);
      const pin = db.prepare("SELECT value FROM meta WHERE key = 'pin_hash'").get() as { value: string };
      expect(pin.value).toBe('scrypt$aa$bb');
    } finally {
      db.close();
    }
  });

  it('keeps using contas.db when both files exist (never overwrites the new database)', () => {
    const dir = tempDir();
    const first = openDatabase(dir);
    first.prepare("INSERT INTO meta (key, value) VALUES ('marker', 'new-db')").run();
    first.close();
    // A leftover legacy file must be ignored once contas.db exists.
    fs.writeFileSync(path.join(dir, LEGACY_DB_FILE), 'not a database');

    const db = openDatabase(dir);
    try {
      const row = db.prepare("SELECT value FROM meta WHERE key = 'marker'").get() as { value: string } | undefined;
      expect(row?.value).toBe('new-db');
      expect(fs.existsSync(path.join(dir, LEGACY_DB_FILE))).toBe(true);
    } finally {
      db.close();
    }
  });
});
