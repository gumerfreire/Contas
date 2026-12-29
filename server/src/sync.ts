import type {
  SyncRequest,
  SyncResponse,
  WireCategory,
  WireExpense,
  WireMember,
  WireSubcategory,
  WireWallet,
} from '@cartostracker/shared';
import { nameKey } from '@cartostracker/shared';
import { currentSeq, nextSeq, type DB } from './db.js';
import { ApiError } from './errors.js';

type Table = 'members' | 'categories' | 'subcategories' | 'wallets' | 'expenses';

const TABLES: Table[] = ['members', 'categories', 'subcategories', 'wallets', 'expenses'];

const COLUMNS: Record<Table, string> = {
  members: 'id, name, name_key AS nameKey, created_at AS createdAt, updated_at AS updatedAt, seq',
  categories:
    'id, name, sort_order AS sortOrder, archived_at AS archivedAt, created_at AS createdAt, updated_at AS updatedAt, seq',
  subcategories:
    'id, category_id AS categoryId, name, sort_order AS sortOrder, archived_at AS archivedAt, created_at AS createdAt, updated_at AS updatedAt, seq',
  wallets:
    'id, name, sort_order AS sortOrder, archived_at AS archivedAt, created_at AS createdAt, updated_at AS updatedAt, seq',
  expenses:
    'id, amount_cents AS amountCents, category_id AS categoryId, subcategory_id AS subcategoryId, wallet_id AS walletId, spent_on AS spentOn, note, created_by AS createdBy, updated_by AS updatedBy, device_id AS deviceId, created_at AS createdAt, updated_at AS updatedAt, deleted_at AS deletedAt, seq',
};

interface SeqRow {
  id: string;
  seq: number;
}

type MemberRow = WireMember & { seq: number };
type CategoryRow = WireCategory & { seq: number };
type SubcategoryRow = WireSubcategory & { seq: number };
type ExpenseRow = WireExpense & { seq: number };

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

function sameExpense(existing: ExpenseRow, incoming: WireExpense, note: string | null): boolean {
  return (
    existing.amountCents === incoming.amountCents &&
    existing.categoryId === incoming.categoryId &&
    existing.subcategoryId === incoming.subcategoryId &&
    existing.walletId === incoming.walletId &&
    existing.spentOn === incoming.spentOn &&
    (existing.note ?? null) === note &&
    existing.deletedAt === incoming.deletedAt
  );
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

    /* --------------------------------- categories / wallets ---------------------------- */
    const lwwFlatCatalog = (
      table: 'categories' | 'wallets',
      rows: Array<WireCategory | WireWallet>,
    ): void => {
      const select = db.prepare(`SELECT ${COLUMNS[table]} FROM ${table} WHERE id = ?`);
      const insert = db.prepare(
        `INSERT INTO ${table} (id, name, sort_order, archived_at, created_at, updated_at, seq) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      );
      const update = db.prepare(
        `UPDATE ${table} SET name = ?, sort_order = ?, archived_at = ?, updated_at = ?, seq = ? WHERE id = ?`,
      );
      for (const incoming of rows) {
        const existing = select.get(incoming.id) as CategoryRow | undefined;
        const trimmed = incoming.name.trim();
        if (!existing) {
          insert.run(
            incoming.id,
            trimmed,
            incoming.sortOrder,
            incoming.archivedAt,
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
            incoming.updatedAt,
            nextSeq(db),
            incoming.id,
          );
          mutated = true;
        } else if (
          trimmed !== existing.name ||
          incoming.sortOrder !== existing.sortOrder ||
          incoming.archivedAt !== existing.archivedAt
        ) {
          reject(table, incoming.id);
        }
      }
    };

    lwwFlatCatalog('categories', req.changes.categories ?? []);
    lwwFlatCatalog('wallets', req.changes.wallets ?? []);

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
            throw new ApiError(
              400,
              `La subcategoría «${trimmed}» referencia una categoría inexistente`,
              'referencia_invalida',
            );
          }
          insert.run(
            incoming.id,
            incoming.categoryId,
            trimmed,
            incoming.sortOrder,
            incoming.archivedAt,
            incoming.createdAt,
            incoming.updatedAt,
            nextSeq(db),
          );
          mutated = true;
        } else if (incoming.updatedAt > existing.updatedAt) {
          if (incoming.categoryId !== existing.categoryId && !categoryExists.get(incoming.categoryId)) {
            throw new ApiError(
              400,
              `La subcategoría «${trimmed}» referencia una categoría inexistente`,
              'referencia_invalida',
            );
          }
          update.run(
            incoming.categoryId,
            trimmed,
            incoming.sortOrder,
            incoming.archivedAt,
            incoming.updatedAt,
            nextSeq(db),
            incoming.id,
          );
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
      const walletExists = db.prepare('SELECT id FROM wallets WHERE id = ?');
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
        const subcategory = subcategoryRow.get(incoming.subcategoryId) as
          | { id: string; categoryId: string }
          | undefined;
        const valid =
          Boolean(categoryExists.get(incoming.categoryId)) &&
          Boolean(subcategory) &&
          subcategory?.categoryId === incoming.categoryId &&
          Boolean(walletExists.get(incoming.walletId));
        if (!valid) {
          throw new ApiError(
            400,
            'El gasto referencia una categoría, subcategoría o cartera inexistente',
            'referencia_invalida',
          );
        }
      };

      for (const incoming of req.changes.expenses ?? []) {
        const existing = select.get(incoming.id) as ExpenseRow | undefined;
        const note = normalizeNote(incoming.note);
        if (!existing) {
          assertReferences(incoming);
          insert.run(
            incoming.id,
            incoming.amountCents,
            incoming.categoryId,
            incoming.subcategoryId,
            incoming.walletId,
            incoming.spentOn,
            note,
            sessionMemberId,
            sessionMemberId,
            req.deviceId,
            incoming.createdAt,
            incoming.updatedAt,
            incoming.deletedAt,
            nextSeq(db),
          );
          mutated = true;
        } else if (incoming.updatedAt > existing.updatedAt) {
          assertReferences(incoming);
          update.run(
            incoming.amountCents,
            incoming.categoryId,
            incoming.subcategoryId,
            incoming.walletId,
            incoming.spentOn,
            note,
            sessionMemberId,
            req.deviceId,
            incoming.updatedAt,
            incoming.deletedAt,
            nextSeq(db),
            incoming.id,
          );
          mutated = true;
        } else if (!sameExpense(existing, incoming, note)) {
          reject('expenses', incoming.id);
        }
      }
    }

    /* --------------------------------- pull + reconcile -------------------------------- */
    const cursor = currentSeq(db);
    const response: SyncResponse = {
      cursor,
      now: new Date().toISOString(),
      changes: { members: [], categories: [], subcategories: [], wallets: [], expenses: [] },
    };

    for (const table of TABLES) {
      const pulled = db
        .prepare(`SELECT ${COLUMNS[table]} FROM ${table} WHERE seq > ? ORDER BY seq`)
        .all(req.cursor) as SeqRow[];
      const merged = new Map<string, SeqRow>();
      for (const row of pulled) merged.set(row.id, row);
      for (const id of rejected.get(table) ?? []) {
        if (merged.has(id)) continue;
        const row = db.prepare(`SELECT ${COLUMNS[table]} FROM ${table} WHERE id = ?`).get(id) as
          | SeqRow
          | undefined;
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
