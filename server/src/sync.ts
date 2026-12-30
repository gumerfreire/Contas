import type {
  SyncRequest,
  SyncResponse,
  WireCategory,
  WireExpense,
  WireIncome,
  WireMember,
  WireSubcategory,
  WireTransfer,
  WireWallet,
} from '@contas/shared';
import { nameKey } from '@contas/shared';
import { currentSeq, nextSeq, type DB } from './db.js';
import { ApiError } from './errors.js';

type Table = 'members' | 'categories' | 'subcategories' | 'wallets' | 'expenses' | 'incomes' | 'transfers';

const TABLES: Table[] = [
  'members',
  'categories',
  'subcategories',
  'wallets',
  'expenses',
  'incomes',
  'transfers',
];

/** Columns of the movement tables that are shared by expenses, incomes and transfers. */
const MOVEMENT_AUDIT =
  'note, created_by AS createdBy, updated_by AS updatedBy, device_id AS deviceId, created_at AS createdAt, updated_at AS updatedAt, deleted_at AS deletedAt, seq';

const COLUMNS: Record<Table, string> = {
  members: 'id, name, name_key AS nameKey, created_at AS createdAt, updated_at AS updatedAt, seq',
  categories:
    'id, name, sort_order AS sortOrder, archived_at AS archivedAt, created_at AS createdAt, updated_at AS updatedAt, seq',
  subcategories:
    'id, category_id AS categoryId, name, sort_order AS sortOrder, archived_at AS archivedAt, created_at AS createdAt, updated_at AS updatedAt, seq',
  wallets:
    'id, name, sort_order AS sortOrder, archived_at AS archivedAt, initial_balance_cents AS initialBalanceCents, created_at AS createdAt, updated_at AS updatedAt, seq',
  expenses:
    'id, amount_cents AS amountCents, category_id AS categoryId, subcategory_id AS subcategoryId, wallet_id AS walletId, spent_on AS spentOn, ' +
    MOVEMENT_AUDIT,
  incomes: 'id, amount_cents AS amountCents, wallet_id AS walletId, occurred_on AS occurredOn, ' + MOVEMENT_AUDIT,
  transfers:
    'id, amount_cents AS amountCents, from_wallet_id AS fromWalletId, to_wallet_id AS toWalletId, occurred_on AS occurredOn, ' +
    MOVEMENT_AUDIT,
};

interface SeqRow {
  id: string;
  seq: number;
}

type MemberRow = WireMember & { seq: number };
type CategoryRow = WireCategory & { seq: number };
type SubcategoryRow = WireSubcategory & { seq: number };
type WalletRow = WireWallet & { seq: number };
type ExpenseRow = WireExpense & { seq: number };
type IncomeRow = WireIncome & { seq: number };
type TransferRow = WireTransfer & { seq: number };

export interface ApplySyncResult {
  response: SyncResponse;
  /** True when at least one server row was inserted or updated (used to refresh CSV snapshots). */
  mutated: boolean;
}

function normalizeNote(note: string | null): string | null {
  if (note === null) return null;
  const trimmed = note.trim();
  return trimmed.length > 0 ? trimmed : null;
}

interface MovementLike {
  amountCents: number;
  note: string | null;
  deletedAt: string | null;
}

/** Compares the fields shared by expenses, incomes and transfers plus any table-specific keys. */
function sameMovement(
  existing: MovementLike,
  incoming: MovementLike,
  note: string | null,
  extraKeys: string[] = [],
): boolean {
  if (
    existing.amountCents !== incoming.amountCents ||
    (existing.note ?? null) !== note ||
    existing.deletedAt !== incoming.deletedAt
  ) {
    return false;
  }
  const existingRecord = existing as unknown as Record<string, unknown>;
  const incomingRecord = incoming as unknown as Record<string, unknown>;
  for (const key of extraKeys) {
    if (existingRecord[key] !== incomingRecord[key]) return false;
  }
  return true;
}

function sameExpense(existing: ExpenseRow, incoming: WireExpense, note: string | null): boolean {
  return sameMovement(existing, incoming, note, ['categoryId', 'subcategoryId', 'walletId', 'spentOn']);
}

function sameIncome(existing: IncomeRow, incoming: WireIncome, note: string | null): boolean {
  return sameMovement(existing, incoming, note, ['walletId']);
}

function sameTransfer(existing: TransferRow, incoming: WireTransfer, note: string | null): boolean {
  return sameMovement(existing, incoming, note, ['fromWalletId', 'toWalletId']);
}

/**
 * Applies a sync batch with last-write-wins per row (higher `updatedAt` wins; equal timestamps
 * keep the server version) and returns every row the client is missing.
 *
 * Returned rows = all rows with `seq > cursor` (accepted writes included) plus the current
 * server version of any row whose incoming change was rejected as stale.
 */
export function applySync(db: DB, sessionMemberId: string, req: SyncRequest): ApplySyncResult {
  return db.transaction((): ApplySyncResult => {
    let mutated = false;
    const rejected = new Map<Table, Set<string>>();
    const reject = (table: Table, id: string): void => {
      let set = rejected.get(table);
      if (!set) {
        set = new Set();
        rejected.set(table, set);
      }
      set.add(id);
    };

    const walletExists = db.prepare('SELECT id FROM wallets WHERE id = ?');

    /* ------------------------------ members (rename only) ------------------------------ */
    const selectMember = db.prepare(`SELECT ${COLUMNS.members} FROM members WHERE id = ?`);
    const updateMember = db.prepare('UPDATE members SET name = ?, name_key = ?, updated_at = ?, seq = ? WHERE id = ?');
    for (const incoming of req.changes.members ?? []) {
      const existing = selectMember.get(incoming.id) as MemberRow | undefined;
      if (!existing) continue;
      const trimmed = incoming.name.trim();
      const key = nameKey(trimmed);
      if (incoming.updatedAt > existing.updatedAt) {
        if (key !== existing.nameKey) {
          const clash = db.prepare('SELECT id FROM members WHERE name_key = ? AND id <> ?').get(key, incoming.id);
          if (clash) {
            reject('members', incoming.id);
            continue;
          }
        }
        updateMember.run(trimmed, key, incoming.updatedAt, nextSeq(db), incoming.id);
        mutated = true;
      } else if (trimmed !== existing.name || key !== existing.nameKey) {
        reject('members', incoming.id);
      }
    }

    /* ------------------------------------ categories ----------------------------------- */
    {
      const select = db.prepare(`SELECT ${COLUMNS.categories} FROM categories WHERE id = ?`);
      const insert = db.prepare(
        'INSERT INTO categories (id, name, sort_order, archived_at, created_at, updated_at, seq) VALUES (?, ?, ?, ?, ?, ?, ?)',
      );
      const update = db.prepare(
        'UPDATE categories SET name = ?, sort_order = ?, archived_at = ?, updated_at = ?, seq = ? WHERE id = ?',
      );
      for (const incoming of req.changes.categories ?? []) {
        const existing = select.get(incoming.id) as CategoryRow | undefined;
        const trimmed = incoming.name.trim();
        if (!existing) {
          insert.run(incoming.id, trimmed, incoming.sortOrder, incoming.archivedAt, incoming.createdAt, incoming.updatedAt, nextSeq(db));
          mutated = true;
        } else if (incoming.updatedAt > existing.updatedAt) {
          update.run(trimmed, incoming.sortOrder, incoming.archivedAt, incoming.updatedAt, nextSeq(db), incoming.id);
          mutated = true;
        } else if (
          trimmed !== existing.name ||
          incoming.sortOrder !== existing.sortOrder ||
          incoming.archivedAt !== existing.archivedAt
        ) {
          reject('categories', incoming.id);
        }
      }
    }

    /* ------------------------------------- wallets ------------------------------------- */
    {
      const select = db.prepare(`SELECT ${COLUMNS.wallets} FROM wallets WHERE id = ?`);
      const insert = db.prepare(
        'INSERT INTO wallets (id, name, sort_order, archived_at, initial_balance_cents, created_at, updated_at, seq) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      );
      const update = db.prepare(
        'UPDATE wallets SET name = ?, sort_order = ?, archived_at = ?, initial_balance_cents = ?, updated_at = ?, seq = ? WHERE id = ?',
      );
      for (const incoming of req.changes.wallets ?? []) {
        const existing = select.get(incoming.id) as WalletRow | undefined;
        const trimmed = incoming.name.trim();
        if (!existing) {
          insert.run(
            incoming.id,
            trimmed,
            incoming.sortOrder,
            incoming.archivedAt,
            incoming.initialBalanceCents,
            incoming.createdAt,
            incoming.updatedAt,
            nextSeq(db),
          );
          mutated = true;
        } else if (incoming.updatedAt > existing.updatedAt) {
          update.run(
            trimmed,
            incoming.sortOrder,
            incoming.archivedAt,
            incoming.initialBalanceCents,
            incoming.updatedAt,
            nextSeq(db),
            incoming.id,
          );
          mutated = true;
        } else if (
          trimmed !== existing.name ||
          incoming.sortOrder !== existing.sortOrder ||
          incoming.archivedAt !== existing.archivedAt ||
          incoming.initialBalanceCents !== existing.initialBalanceCents
        ) {
          reject('wallets', incoming.id);
        }
      }
    }

    /* ------------------------------------ subcategories -------------------------------- */
    {
      const select = db.prepare(`SELECT ${COLUMNS.subcategories} FROM subcategories WHERE id = ?`);
      const categoryExists = db.prepare('SELECT id FROM categories WHERE id = ?');
      const insert = db.prepare(
        'INSERT INTO subcategories (id, category_id, name, sort_order, archived_at, created_at, updated_at, seq) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      );
      const update = db.prepare(
        'UPDATE subcategories SET category_id = ?, name = ?, sort_order = ?, archived_at = ?, updated_at = ?, seq = ? WHERE id = ?',
      );
      for (const incoming of req.changes.subcategories ?? []) {
        const existing = select.get(incoming.id) as SubcategoryRow | undefined;
        const trimmed = incoming.name.trim();
        if (!existing) {
          if (!categoryExists.get(incoming.categoryId)) {
            throw new ApiError(400, `La subcategoría «${trimmed}» referencia una categoría inexistente`, 'referencia_invalida');
          }
          insert.run(incoming.id, incoming.categoryId, trimmed, incoming.sortOrder, incoming.archivedAt, incoming.createdAt, incoming.updatedAt, nextSeq(db));
          mutated = true;
        } else if (incoming.updatedAt > existing.updatedAt) {
          if (incoming.categoryId !== existing.categoryId && !categoryExists.get(incoming.categoryId)) {
            throw new ApiError(400, `La subcategoría «${trimmed}» referencia una categoría inexistente`, 'referencia_invalida');
          }
          update.run(incoming.categoryId, trimmed, incoming.sortOrder, incoming.archivedAt, incoming.updatedAt, nextSeq(db), incoming.id);
          mutated = true;
        } else if (
          trimmed !== existing.name ||
          incoming.categoryId !== existing.categoryId ||
          incoming.sortOrder !== existing.sortOrder ||
          incoming.archivedAt !== existing.archivedAt
        ) {
          reject('subcategories', incoming.id);
        }
      }
    }

    /* -------------------------------------- expenses ----------------------------------- */
    {
      const select = db.prepare(`SELECT ${COLUMNS.expenses} FROM expenses WHERE id = ?`);
      const categoryExists = db.prepare('SELECT id FROM categories WHERE id = ?');
      const subcategoryRow = db.prepare('SELECT id, category_id AS categoryId FROM subcategories WHERE id = ?');
      const insert = db.prepare(
        `INSERT INTO expenses (id, amount_cents, category_id, subcategory_id, wallet_id, spent_on, note, created_by, updated_by, device_id, created_at, updated_at, deleted_at, seq)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      const update = db.prepare(
        `UPDATE expenses SET amount_cents = ?, category_id = ?, subcategory_id = ?, wallet_id = ?, spent_on = ?, note = ?, updated_by = ?, device_id = ?, updated_at = ?, deleted_at = ?, seq = ?
         WHERE id = ?`,
      );

      const assertReferences = (incoming: WireExpense): void => {
        const subcategory = subcategoryRow.get(incoming.subcategoryId) as { id: string; categoryId: string } | undefined;
        const valid =
          Boolean(categoryExists.get(incoming.categoryId)) &&
          Boolean(subcategory) &&
          subcategory?.categoryId === incoming.categoryId &&
          Boolean(walletExists.get(incoming.walletId));
        if (!valid) {
          throw new ApiError(400, 'El gasto referencia una categoría, subcategoría o cartera inexistente', 'referencia_invalida');
        }
      };

      for (const incoming of req.changes.expenses ?? []) {
        const existing = select.get(incoming.id) as ExpenseRow | undefined;
        const note = normalizeNote(incoming.note);
        if (!existing) {
          assertReferences(incoming);
          insert.run(incoming.id, incoming.amountCents, incoming.categoryId, incoming.subcategoryId, incoming.walletId, incoming.spentOn, note, sessionMemberId, sessionMemberId, req.deviceId, incoming.createdAt, incoming.updatedAt, incoming.deletedAt, nextSeq(db));
          mutated = true;
        } else if (incoming.updatedAt > existing.updatedAt) {
          assertReferences(incoming);
          update.run(incoming.amountCents, incoming.categoryId, incoming.subcategoryId, incoming.walletId, incoming.spentOn, note, sessionMemberId, req.deviceId, incoming.updatedAt, incoming.deletedAt, nextSeq(db), incoming.id);
          mutated = true;
        } else if (!sameExpense(existing, incoming, note)) {
          reject('expenses', incoming.id);
        }
      }
    }

    /* -------------------------------------- incomes ------------------------------------ */
    {
      const select = db.prepare(`SELECT ${COLUMNS.incomes} FROM incomes WHERE id = ?`);
      const insert = db.prepare(
        `INSERT INTO incomes (id, amount_cents, wallet_id, occurred_on, note, created_by, updated_by, device_id, created_at, updated_at, deleted_at, seq)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      const update = db.prepare(
        `UPDATE incomes SET amount_cents = ?, wallet_id = ?, occurred_on = ?, note = ?, updated_by = ?, device_id = ?, updated_at = ?, deleted_at = ?, seq = ?
         WHERE id = ?`,
      );
      const assertWallet = (walletId: string): void => {
        if (!walletExists.get(walletId)) {
          throw new ApiError(400, 'El ingreso referencia una cartera inexistente', 'referencia_invalida');
        }
      };

      for (const incoming of req.changes.incomes ?? []) {
        const existing = select.get(incoming.id) as IncomeRow | undefined;
        const note = normalizeNote(incoming.note);
        if (!existing) {
          assertWallet(incoming.walletId);
          insert.run(incoming.id, incoming.amountCents, incoming.walletId, incoming.occurredOn, note, sessionMemberId, sessionMemberId, req.deviceId, incoming.createdAt, incoming.updatedAt, incoming.deletedAt, nextSeq(db));
          mutated = true;
        } else if (incoming.updatedAt > existing.updatedAt) {
          assertWallet(incoming.walletId);
          update.run(incoming.amountCents, incoming.walletId, incoming.occurredOn, note, sessionMemberId, req.deviceId, incoming.updatedAt, incoming.deletedAt, nextSeq(db), incoming.id);
          mutated = true;
        } else if (!sameIncome(existing, incoming, note)) {
          reject('incomes', incoming.id);
        }
      }
    }

    /* ------------------------------------- transfers ----------------------------------- */
    {
      const select = db.prepare(`SELECT ${COLUMNS.transfers} FROM transfers WHERE id = ?`);
      const insert = db.prepare(
        `INSERT INTO transfers (id, amount_cents, from_wallet_id, to_wallet_id, occurred_on, note, created_by, updated_by, device_id, created_at, updated_at, deleted_at, seq)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      const update = db.prepare(
        `UPDATE transfers SET amount_cents = ?, from_wallet_id = ?, to_wallet_id = ?, occurred_on = ?, note = ?, updated_by = ?, device_id = ?, updated_at = ?, deleted_at = ?, seq = ?
         WHERE id = ?`,
      );
      const assertWallets = (fromWalletId: string, toWalletId: string): void => {
        if (fromWalletId === toWalletId) {
          throw new ApiError(400, 'La cartera de origen y la de destino deben ser distintas', 'transferencia_invalida');
        }
        if (!walletExists.get(fromWalletId) || !walletExists.get(toWalletId)) {
          throw new ApiError(400, 'La transferencia referencia una cartera inexistente', 'referencia_invalida');
        }
      };

      for (const incoming of req.changes.transfers ?? []) {
        const existing = select.get(incoming.id) as TransferRow | undefined;
        const note = normalizeNote(incoming.note);
        if (!existing) {
          assertWallets(incoming.fromWalletId, incoming.toWalletId);
          insert.run(incoming.id, incoming.amountCents, incoming.fromWalletId, incoming.toWalletId, incoming.occurredOn, note, sessionMemberId, sessionMemberId, req.deviceId, incoming.createdAt, incoming.updatedAt, incoming.deletedAt, nextSeq(db));
          mutated = true;
        } else if (incoming.updatedAt > existing.updatedAt) {
          assertWallets(incoming.fromWalletId, incoming.toWalletId);
          update.run(incoming.amountCents, incoming.fromWalletId, incoming.toWalletId, incoming.occurredOn, note, sessionMemberId, req.deviceId, incoming.updatedAt, incoming.deletedAt, nextSeq(db), incoming.id);
          mutated = true;
        } else if (!sameTransfer(existing, incoming, note)) {
          reject('transfers', incoming.id);
        }
      }
    }

    /* --------------------------------- pull + reconcile -------------------------------- */
    const cursor = currentSeq(db);
    const response: SyncResponse = {
      cursor,
      now: new Date().toISOString(),
      changes: {
        members: [],
        categories: [],
        subcategories: [],
        wallets: [],
        expenses: [],
        incomes: [],
        transfers: [],
      },
    };

    for (const table of TABLES) {
      const pulled = db
        .prepare(`SELECT ${COLUMNS[table]} FROM ${table} WHERE seq > ? ORDER BY seq`)
        .all(req.cursor) as SeqRow[];
      const merged = new Map<string, SeqRow>();
      for (const row of pulled) merged.set(row.id, row);
      for (const id of rejected.get(table) ?? []) {
        if (merged.has(id)) continue;
        const row = db.prepare(`SELECT ${COLUMNS[table]} FROM ${table} WHERE id = ?`).get(id) as SeqRow | undefined;
        if (row) merged.set(row.id, row);
      }
      const rows = [...merged.values()]
        .sort((a, b) => a.seq - b.seq)
        .map((row) => {
          const { seq: _seq, ...wire } = row;
          return wire;
        });
      (response.changes as unknown as Record<Table, unknown[]>)[table] = rows;
    }

    return { response, mutated };
  })();
}
