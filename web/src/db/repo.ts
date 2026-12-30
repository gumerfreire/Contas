import { LIMITS, nameKey, type AuthResponse } from '@contas/shared';
import { refreshPending, scheduleSync } from '../sync/engine';
import {
  createId,
  db,
  getDeviceId,
  getMeta,
  nextTimestamp,
  setMeta,
  type CatalogRow,
  type LocalExpense,
  type LocalIncome,
  type LocalTransfer,
} from './db';

export interface ExpenseDraft {
  amountCents: number;
  categoryId: string;
  subcategoryId: string;
  walletId: string;
  spentOn: string;
  note: string | null;
}

function afterMutation(): void {
  void refreshPending().catch(() => undefined);
  scheduleSync();
}

function assertValidName(rawName: string): string {
  const name = rawName.trim().replace(/\s+/g, ' ');
  if (!name) throw new Error('El nombre es obligatorio.');
  if (name.length > 40) throw new Error('El nombre no puede superar 40 caracteres.');
  return name;
}

function assertUniqueName(rows: Array<{ id: string; name: string }>, name: string, currentId: string | null, message: string): void {
  const key = nameKey(name);
  if (rows.some((row) => row.id !== currentId && nameKey(row.name) === key)) {
    throw new Error(message);
  }
}

/** Creates or updates an expense locally and marks it for sync. Returns the expense id. */
export async function saveExpense(draft: ExpenseDraft, existing?: LocalExpense): Promise<string> {
  const memberId = await getMeta('memberId');
  if (!memberId) throw new Error('No hay ninguna sesión activa en este dispositivo.');
  const deviceId = await getDeviceId();
  const note = draft.note?.trim() ? draft.note.trim() : null;
  const updatedAt = nextTimestamp(existing?.updatedAt);

  let id: string;
  if (existing) {
    id = existing.id;
    await db.expenses.put({
      ...existing,
      ...draft,
      note,
      updatedBy: memberId,
      deviceId,
      updatedAt,
      _dirty: 1,
    });
  } else {
    id = createId();
    await db.expenses.put({
      id,
      ...draft,
      note,
      createdBy: memberId,
      updatedBy: memberId,
      deviceId,
      createdAt: updatedAt,
      updatedAt,
      deletedAt: null,
      _dirty: 1,
    });
  }

  await Promise.all([
    setMeta('lastCategoryId', draft.categoryId),
    setMeta('lastSubcategoryId', draft.subcategoryId),
    setMeta('lastWalletId', draft.walletId),
  ]);
  afterMutation();
  return id;
}

/** Marks an expense as deleted (tombstone) so the deletion propagates to every device. */
export async function deleteExpense(existing: LocalExpense): Promise<void> {
  const memberId = await getMeta('memberId');
  if (!memberId) throw new Error('No hay ninguna sesión activa en este dispositivo.');
  const updatedAt = nextTimestamp(existing.updatedAt);
  await db.expenses.put({
    ...existing,
    deletedAt: updatedAt,
    updatedAt,
    updatedBy: memberId,
    _dirty: 1,
  });
  afterMutation();
}

/* -------------------------- incomes and transfers --------------------------- */

export interface IncomeDraft {
  amountCents: number;
  walletId: string;
  occurredOn: string;
  note: string | null;
}

/** Creates or updates an income (money added to a wallet) and marks it for sync. */
export async function saveIncome(draft: IncomeDraft, existing?: LocalIncome): Promise<string> {
  const memberId = await getMeta('memberId');
  if (!memberId) throw new Error('No hay ninguna sesión activa en este dispositivo.');
  const deviceId = await getDeviceId();
  const note = draft.note?.trim() ? draft.note.trim() : null;
  const updatedAt = nextTimestamp(existing?.updatedAt);

  let id: string;
  if (existing) {
    id = existing.id;
    await db.incomes.put({
      ...existing,
      ...draft,
      note,
      updatedBy: memberId,
      deviceId,
      updatedAt,
      _dirty: 1,
    });
  } else {
    id = createId();
    await db.incomes.put({
      id,
      ...draft,
      note,
      createdBy: memberId,
      updatedBy: memberId,
      deviceId,
      createdAt: updatedAt,
      updatedAt,
      deletedAt: null,
      _dirty: 1,
    });
  }
  await setMeta('lastWalletId', draft.walletId);
  afterMutation();
  return id;
}

/** Marks an income as deleted (tombstone) so the wallet balance is corrected everywhere. */
export async function deleteIncome(existing: LocalIncome): Promise<void> {
  const memberId = await getMeta('memberId');
  if (!memberId) throw new Error('No hay ninguna sesión activa en este dispositivo.');
  const updatedAt = nextTimestamp(existing.updatedAt);
  await db.incomes.put({
    ...existing,
    deletedAt: updatedAt,
    updatedAt,
    updatedBy: memberId,
    _dirty: 1,
  });
  afterMutation();
}

export interface TransferDraft {
  amountCents: number;
  fromWalletId: string;
  toWalletId: string;
  occurredOn: string;
  note: string | null;
}

/** Creates or updates a transfer between two different wallets and marks it for sync. */
export async function saveTransfer(draft: TransferDraft, existing?: LocalTransfer): Promise<string> {
  if (draft.fromWalletId === draft.toWalletId) {
    throw new Error('Las carteras de origen y destino deben ser distintas.');
  }
  const memberId = await getMeta('memberId');
  if (!memberId) throw new Error('No hay ninguna sesión activa en este dispositivo.');
  const deviceId = await getDeviceId();
  const note = draft.note?.trim() ? draft.note.trim() : null;
  const updatedAt = nextTimestamp(existing?.updatedAt);

  let id: string;
  if (existing) {
    id = existing.id;
    await db.transfers.put({
      ...existing,
      ...draft,
      note,
      updatedBy: memberId,
      deviceId,
      updatedAt,
      _dirty: 1,
    });
  } else {
    id = createId();
    await db.transfers.put({
      id,
      ...draft,
      note,
      createdBy: memberId,
      updatedBy: memberId,
      deviceId,
      createdAt: updatedAt,
      updatedAt,
      deletedAt: null,
      _dirty: 1,
    });
  }
  afterMutation();
  return id;
}

/** Marks a transfer as deleted (tombstone) so both wallet balances are corrected everywhere. */
export async function deleteTransfer(existing: LocalTransfer): Promise<void> {
  const memberId = await getMeta('memberId');
  if (!memberId) throw new Error('No hay ninguna sesión activa en este dispositivo.');
  const updatedAt = nextTimestamp(existing.updatedAt);
  await db.transfers.put({
    ...existing,
    deletedAt: updatedAt,
    updatedAt,
    updatedBy: memberId,
    _dirty: 1,
  });
  afterMutation();
}

/* ------------------------------- members ---------------------------------- */

export async function renameMember(memberId: string, rawName: string): Promise<void> {
  const row = await db.members.get(memberId);
  if (!row) throw new Error('No se ha encontrado tu perfil en este dispositivo.');
  const name = assertValidName(rawName);
  const key = nameKey(name);
  const members = await db.members.toArray();
  if (members.some((member) => member.id !== memberId && member.nameKey === key)) {
    throw new Error('Ya existe otro miembro con ese nombre.');
  }
  await db.members.put({
    ...row,
    name,
    nameKey: key,
    updatedAt: nextTimestamp(row.updatedAt),
    _dirty: 1,
  });
  afterMutation();
}

/** Saves the session after a successful setup/join/reauth. */
export async function storeSession(auth: AuthResponse): Promise<void> {
  await db.transaction('rw', [db.meta, db.members], async () => {
    await db.meta.put({ key: 'token', value: auth.token });
    await db.meta.put({ key: 'memberId', value: auth.member.id });
    const local = await db.members.get(auth.member.id);
    const keepLocal = local && local._dirty === 1 && local.updatedAt > auth.member.updatedAt;
    if (!keepLocal) {
      await db.members.put({ ...auth.member, _dirty: 0 });
    }
  });
}

/* -------------------------------- categories ------------------------------- */

export async function addCategory(rawName: string): Promise<string> {
  const name = assertValidName(rawName);
  const rows = await db.categories.toArray();
  assertUniqueName(rows, name, null, 'Ya existe una categoría con ese nombre.');
  const now = new Date().toISOString();
  const id = createId();
  await db.categories.put({
    id,
    name,
    sortOrder: rows.reduce((max, row) => Math.max(max, row.sortOrder), -1) + 1,
    archivedAt: null,
    createdAt: now,
    updatedAt: now,
    _dirty: 1,
  });
  afterMutation();
  return id;
}

export async function renameCategory(id: string, rawName: string): Promise<void> {
  const row = await db.categories.get(id);
  if (!row) throw new Error('La categoría no existe.');
  const name = assertValidName(rawName);
  assertUniqueName(await db.categories.toArray(), name, id, 'Ya existe una categoría con ese nombre.');
  await db.categories.put({ ...row, name, updatedAt: nextTimestamp(row.updatedAt), _dirty: 1 });
  afterMutation();
}

export async function setCategoryArchived(id: string, archived: boolean): Promise<void> {
  const row = await db.categories.get(id);
  if (!row) throw new Error('La categoría no existe.');
  const now = nextTimestamp(row.updatedAt);
  await db.categories.put({ ...row, archivedAt: archived ? now : null, updatedAt: now, _dirty: 1 });
  afterMutation();
}

/* ------------------------------- subcategories ----------------------------- */

export async function addSubcategory(categoryId: string, rawName: string): Promise<string> {
  const category = await db.categories.get(categoryId);
  if (!category) throw new Error('La categoría no existe.');
  const name = assertValidName(rawName);
  const siblings = await db.subcategories.where('categoryId').equals(categoryId).toArray();
  assertUniqueName(siblings, name, null, 'Ya existe una subcategoría con ese nombre en esta categoría.');
  const now = new Date().toISOString();
  const id = createId();
  await db.subcategories.put({
    id,
    categoryId,
    name,
    sortOrder: siblings.reduce((max, row) => Math.max(max, row.sortOrder), -1) + 1,
    archivedAt: null,
    createdAt: now,
    updatedAt: now,
    _dirty: 1,
  });
  afterMutation();
  return id;
}

export async function renameSubcategory(id: string, rawName: string): Promise<void> {
  const row = await db.subcategories.get(id);
  if (!row) throw new Error('La subcategoría no existe.');
  const name = assertValidName(rawName);
  const siblings = await db.subcategories.where('categoryId').equals(row.categoryId).toArray();
  assertUniqueName(siblings, name, id, 'Ya existe una subcategoría con ese nombre en esta categoría.');
  await db.subcategories.put({ ...row, name, updatedAt: nextTimestamp(row.updatedAt), _dirty: 1 });
  afterMutation();
}

export async function setSubcategoryArchived(id: string, archived: boolean): Promise<void> {
  const row = await db.subcategories.get(id);
  if (!row) throw new Error('La subcategoría no existe.');
  const now = nextTimestamp(row.updatedAt);
  await db.subcategories.put({ ...row, archivedAt: archived ? now : null, updatedAt: now, _dirty: 1 });
  afterMutation();
}

/* ---------------------------------- wallets -------------------------------- */

function assertValidInitialBalance(cents: number): void {
  if (!Number.isInteger(cents) || Math.abs(cents) > LIMITS.amountMaxCents) {
    throw new Error('El saldo inicial no es válido.');
  }
}

/** Creates a wallet with an optional opening balance (may be 0 or negative). */
export async function addWallet(rawName: string, initialBalanceCents = 0): Promise<string> {
  const name = assertValidName(rawName);
  assertValidInitialBalance(initialBalanceCents);
  const rows = await db.wallets.toArray();
  assertUniqueName(rows, name, null, 'Ya existe una cartera con ese nombre.');
  const now = new Date().toISOString();
  const id = createId();
  await db.wallets.put({
    id,
    name,
    sortOrder: rows.reduce((max, row) => Math.max(max, row.sortOrder), -1) + 1,
    archivedAt: null,
    initialBalanceCents,
    createdAt: now,
    updatedAt: now,
    _dirty: 1,
  });
  afterMutation();
  return id;
}

/** Renames a wallet and/or changes its opening balance. */
export async function updateWallet(id: string, rawName: string, initialBalanceCents: number): Promise<void> {
  const row = await db.wallets.get(id);
  if (!row) throw new Error('La cartera no existe.');
  const name = assertValidName(rawName);
  assertValidInitialBalance(initialBalanceCents);
  assertUniqueName(await db.wallets.toArray(), name, id, 'Ya existe una cartera con ese nombre.');
  await db.wallets.put({
    ...row,
    name,
    initialBalanceCents,
    updatedAt: nextTimestamp(row.updatedAt),
    _dirty: 1,
  });
  afterMutation();
}

export async function setWalletArchived(id: string, archived: boolean): Promise<void> {
  const row = await db.wallets.get(id);
  if (!row) throw new Error('La cartera no existe.');
  const now = nextTimestamp(row.updatedAt);
  await db.wallets.put({ ...row, archivedAt: archived ? now : null, updatedAt: now, _dirty: 1 });
  afterMutation();
}

/* ---------------------------------- ordering ------------------------------- */

type CatalogTableName = 'categories' | 'subcategories' | 'wallets';

/** Assigns sortOrder 0..n-1 following `orderedIds`, marking changed rows for sync. */
export async function reorderCatalog(tableName: CatalogTableName, orderedIds: string[]): Promise<void> {
  await db.transaction('rw', db.table(tableName), async () => {
    for (let index = 0; index < orderedIds.length; index++) {
      const id = orderedIds[index]!;
      const row = (await db.table(tableName).get(id)) as CatalogRow | undefined;
      if (!row || row.sortOrder === index) continue;
      await db.table(tableName).put({
        ...row,
        sortOrder: index,
        updatedAt: nextTimestamp(row.updatedAt),
        _dirty: 1,
      });
    }
  });
  afterMutation();
}
