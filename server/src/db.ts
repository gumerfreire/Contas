import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';

export type DB = Database.Database;

export const MIGRATIONS: string[] = [
  `
  CREATE TABLE meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE members (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    name_key TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    seq INTEGER NOT NULL
  );

  CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY,
    member_id TEXT NOT NULL REFERENCES members(id),
    device_id TEXT,
    created_at TEXT NOT NULL
  );

  CREATE TABLE categories (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 0,
    archived_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    seq INTEGER NOT NULL
  );

  CREATE TABLE subcategories (
    id TEXT PRIMARY KEY,
    category_id TEXT NOT NULL REFERENCES categories(id),
    name TEXT NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 0,
    archived_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    seq INTEGER NOT NULL
  );
  CREATE INDEX idx_subcategories_category ON subcategories(category_id);

  CREATE TABLE wallets (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 0,
    archived_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    seq INTEGER NOT NULL
  );

  CREATE TABLE expenses (
    id TEXT PRIMARY KEY,
    amount_cents INTEGER NOT NULL,
    category_id TEXT NOT NULL REFERENCES categories(id),
    subcategory_id TEXT NOT NULL REFERENCES subcategories(id),
    wallet_id TEXT NOT NULL REFERENCES wallets(id),
    spent_on TEXT NOT NULL,
    note TEXT,
    created_by TEXT NOT NULL REFERENCES members(id),
    updated_by TEXT NOT NULL REFERENCES members(id),
    device_id TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted_at TEXT,
    seq INTEGER NOT NULL
  );
  CREATE INDEX idx_expenses_spent_on ON expenses(spent_on);
  CREATE INDEX idx_expenses_seq ON expenses(seq);
  CREATE INDEX idx_expenses_category ON expenses(category_id);
  CREATE INDEX idx_expenses_wallet ON expenses(wallet_id);

  CREATE INDEX idx_members_seq ON members(seq);
  CREATE INDEX idx_categories_seq ON categories(seq);
  CREATE INDEX idx_subcategories_seq ON subcategories(seq);
  CREATE INDEX idx_wallets_seq ON wallets(seq);
  `,
  `
  -- v2: wallets get an opening balance; incomes and transfers move money between wallets.
  ALTER TABLE wallets ADD COLUMN initial_balance_cents INTEGER NOT NULL DEFAULT 0;

  CREATE TABLE incomes (
    id TEXT PRIMARY KEY,
    amount_cents INTEGER NOT NULL,
    wallet_id TEXT NOT NULL REFERENCES wallets(id),
    occurred_on TEXT NOT NULL,
    note TEXT,
    created_by TEXT NOT NULL REFERENCES members(id),
    updated_by TEXT NOT NULL REFERENCES members(id),
    device_id TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted_at TEXT,
    seq INTEGER NOT NULL
  );
  CREATE INDEX idx_incomes_seq ON incomes(seq);
  CREATE INDEX idx_incomes_wallet ON incomes(wallet_id);
  CREATE INDEX idx_incomes_occurred_on ON incomes(occurred_on);

  CREATE TABLE transfers (
    id TEXT PRIMARY KEY,
    amount_cents INTEGER NOT NULL,
    from_wallet_id TEXT NOT NULL REFERENCES wallets(id),
    to_wallet_id TEXT NOT NULL REFERENCES wallets(id),
    occurred_on TEXT NOT NULL,
    note TEXT,
    created_by TEXT NOT NULL REFERENCES members(id),
    updated_by TEXT NOT NULL REFERENCES members(id),
    device_id TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted_at TEXT,
    seq INTEGER NOT NULL,
    CHECK (from_wallet_id <> to_wallet_id)
  );
  CREATE INDEX idx_transfers_seq ON transfers(seq);
  CREATE INDEX idx_transfers_from ON transfers(from_wallet_id);
  CREATE INDEX idx_transfers_to ON transfers(to_wallet_id);
  CREATE INDEX idx_transfers_occurred_on ON transfers(occurred_on);
  `,
];

/** Current SQLite file name inside DATA_DIR. */
export const DB_FILE = 'contas.db';
/** File name used by v1 deployments; adopted automatically when present. */
export const LEGACY_DB_FILE = 'cartostracker.db';

export function openDatabase(dataDir: string): DB {
  fs.mkdirSync(dataDir, { recursive: true });
  const dbPath = path.join(dataDir, DB_FILE);
  const legacyPath = path.join(dataDir, LEGACY_DB_FILE);

  // v1 deployments stored everything in cartostracker.db. Adopt that file in place (together
  // with its WAL side files) so upgrading to Contas keeps the existing household and data.
  if (!fs.existsSync(dbPath) && fs.existsSync(legacyPath)) {
    fs.renameSync(legacyPath, dbPath);
    for (const suffix of ['-wal', '-shm']) {
      if (fs.existsSync(`${legacyPath}${suffix}`)) fs.renameSync(`${legacyPath}${suffix}`, `${dbPath}${suffix}`);
    }
  }

  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  migrate(db);
  return db;
}

function migrate(db: DB): void {
  const current = db.pragma('user_version', { simple: true }) as number;
  for (let version = current; version < MIGRATIONS.length; version++) {
    const sql = MIGRATIONS[version]!;
    db.transaction(() => {
      db.exec(sql);
      db.pragma(`user_version = ${version + 1}`);
    })();
  }
}

export function getMeta(db: DB, key: string): string | undefined {
  const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(key) as { value: string } | undefined;
  return row?.value;
}

export function setMeta(db: DB, key: string, value: string): void {
  db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(
    key,
    value,
  );
}

/** Current global change sequence number (0 when nothing has been written yet). */
export function currentSeq(db: DB): number {
  const raw = getMeta(db, 'seq');
  return raw ? Number(raw) : 0;
}

/**
 * Reserves the next global change sequence number. Call inside a transaction so the
 * sequence and the row carrying it are committed atomically.
 */
export function nextSeq(db: DB): number {
  const next = currentSeq(db) + 1;
  setMeta(db, 'seq', String(next));
  return next;
}
