import Dexie, { type Table } from 'dexie';
import type {
  WireCategory,
  WireExpense,
  WireIncome,
  WireMember,
  WireSubcategory,
  WireTransfer,
  WireWallet,
} from '@contas/shared';

/**
 * Local mirror of the server tables. `_dirty: 1` marks a row with local changes that still
 * have to be pushed; the sync engine clears the flag once the server has the same version.
 */
export interface LocalExpense extends WireExpense {
  _dirty: 0 | 1;
}
export interface LocalIncome extends WireIncome {
  _dirty: 0 | 1;
}
export interface LocalTransfer extends WireTransfer {
  _dirty: 0 | 1;
}
export interface LocalCategory extends WireCategory {
  _dirty: 0 | 1;
}
export interface LocalSubcategory extends WireSubcategory {
  _dirty: 0 | 1;
}
export interface LocalWallet extends WireWallet {
  _dirty: 0 | 1;
}
export interface LocalMember extends WireMember {
  _dirty: 0 | 1;
}
export interface MetaRow {
  key: string;
  value: string;
}

export type CatalogRow = LocalCategory | LocalSubcategory | LocalWallet;

/**
 * On-device IndexedDB name. It is intentionally kept as 'cartostracker' from v1 so phones that
 * installed the PWA keep their local data when the app updates to Contas (the name is internal
 * and not visible to users).
 */
export const DB_NAME = 'cartostracker';

export class CartoDB extends Dexie {
  expenses!: Table<LocalExpense, string>;
  incomes!: Table<LocalIncome, string>;
  transfers!: Table<LocalTransfer, string>;
  categories!: Table<LocalCategory, string>;
  subcategories!: Table<LocalSubcategory, string>;
  wallets!: Table<LocalWallet, string>;
  members!: Table<LocalMember, string>;
  meta!: Table<MetaRow, string>;

  constructor(name: string = DB_NAME) {
    super(name);
    this.version(1).stores({
      expenses: 'id, spentOn, categoryId, walletId, createdBy, _dirty, updatedAt',
      categories: 'id, _dirty',
      subcategories: 'id, categoryId, _dirty',
      wallets: 'id, _dirty',
      members: 'id, nameKey, _dirty',
      meta: 'key',
    });
    // v2 (Contas): wallets get an opening balance; incomes and transfers are new synced tables.
    this.version(2)
      .stores({
        expenses: 'id, spentOn, categoryId, walletId, createdBy, _dirty, updatedAt',
        categories: 'id, _dirty',
        subcategories: 'id, categoryId, _dirty',
        wallets: 'id, _dirty',
        members: 'id, nameKey, _dirty',
        incomes: 'id, occurredOn, walletId, _dirty, updatedAt',
        transfers: 'id, occurredOn, fromWalletId, toWalletId, _dirty, updatedAt',
        meta: 'key',
      })
      .upgrade(async (tx) => {
        // Existing wallets start with a 0,00 € opening balance.
        await tx
          .table('wallets')
          .toCollection()
          .modify((wallet: { initialBalanceCents?: number }) => {
            if (typeof wallet.initialBalanceCents !== 'number') wallet.initialBalanceCents = 0;
          });
      });
  }
}

export const db = new CartoDB();

export function createId(): string {
  return crypto.randomUUID();
}

export async function getMeta(key: string): Promise<string | null> {
  const row = await db.meta.get(key);
  return row?.value ?? null;
}

export async function setMeta(key: string, value: string): Promise<void> {
  await db.meta.put({ key, value });
}

export async function getDeviceId(): Promise<string> {
  let id = await getMeta('deviceId');
  if (!id) {
    id = createId();
    await setMeta('deviceId', id);
  }
  return id;
}

/** Removes everything stored on this device (used when logging out). */
export async function resetLocalData(): Promise<void> {
  await db.transaction('rw', db.tables, async () => {
    for (const table of db.tables) {
      await table.clear();
    }
  });
}

/**
 * Timestamp for a new local edit: strictly newer than the previous version of the row,
 * so a device clock running slightly behind never makes a new edit lose against itself.
 */
export function nextTimestamp(previousUpdatedAt?: string | null): string {
  const now = Date.now();
  const previous = previousUpdatedAt ? Date.parse(previousUpdatedAt) : 0;
  return new Date(Math.max(now, Number.isFinite(previous) ? previous + 1 : 0)).toISOString();
}
