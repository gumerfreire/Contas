import type { SyncChanges, SyncRequest, SyncResponse } from '@contas/shared';
import type { Table } from 'dexie';
import { ApiError, api } from '../api';
import { db, getDeviceId, getMeta } from '../db/db';

export type SyncErrorKind = 'auth' | 'offline' | 'server';

export interface SyncState {
  syncing: boolean;
  /** Number of local rows with changes not yet accepted by the server. */
  pending: number;
  lastSyncAt: string | null;
  error: SyncErrorKind | null;
  /** Last known connectivity (navigator.onLine / last fetch outcome). */
  online: boolean;
}

let state: SyncState = {
  syncing: false,
  pending: 0,
  lastSyncAt: null,
  error: null,
  online: typeof navigator === 'undefined' ? true : navigator.onLine,
};

const listeners = new Set<() => void>();

export function getSyncState(): SyncState {
  return state;
}

export function subscribeSync(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function setState(patch: Partial<SyncState>): void {
  state = { ...state, ...patch };
  for (const listener of listeners) listener();
}

let running = false;
let rerun = false;
let scheduled: ReturnType<typeof setTimeout> | null = null;
let intervalId: ReturnType<typeof setInterval> | null = null;
let initialized = false;

/** Queue a sync shortly after a local change (debounced so quick successive edits batch together). */
export function scheduleSync(delayMs = 700): void {
  if (scheduled) clearTimeout(scheduled);
  scheduled = setTimeout(() => {
    scheduled = null;
    void syncNow();
  }, delayMs);
}

/** Recomputes the pending-changes counter from IndexedDB and publishes it. */
export async function refreshPending(): Promise<number> {
  const counts = await Promise.all([
    db.expenses.where('_dirty').equals(1).count(),
    db.incomes.where('_dirty').equals(1).count(),
    db.transfers.where('_dirty').equals(1).count(),
    db.categories.where('_dirty').equals(1).count(),
    db.subcategories.where('_dirty').equals(1).count(),
    db.wallets.where('_dirty').equals(1).count(),
    db.members.where('_dirty').equals(1).count(),
  ]);
  const pending = counts.reduce((sum, count) => sum + count, 0);
  if (state.pending !== pending) setState({ pending });
  return pending;
}

function stripDirty<T extends { _dirty: 0 | 1 }>(row: T): Omit<T, '_dirty'> {
  const { _dirty: _ignored, ...wire } = row;
  return wire;
}

export async function collectDirtyChanges(): Promise<SyncChanges> {
  const [expenses, incomes, transfers, categories, subcategories, wallets, members] = await Promise.all([
    db.expenses.where('_dirty').equals(1).toArray(),
    db.incomes.where('_dirty').equals(1).toArray(),
    db.transfers.where('_dirty').equals(1).toArray(),
    db.categories.where('_dirty').equals(1).toArray(),
    db.subcategories.where('_dirty').equals(1).toArray(),
    db.wallets.where('_dirty').equals(1).toArray(),
    db.members.where('_dirty').equals(1).toArray(),
  ]);
  return {
    expenses: expenses.map(stripDirty),
    incomes: incomes.map(stripDirty),
    transfers: transfers.map(stripDirty),
    categories: categories.map(stripDirty),
    subcategories: subcategories.map(stripDirty),
    wallets: wallets.map(stripDirty),
    members: members.map(stripDirty),
  };
}

async function mergeTable<T extends { id: string; updatedAt: string; _dirty: 0 | 1 }>(
  table: Table<T, string>,
  rows: Array<Omit<T, '_dirty'>>,
): Promise<void> {
  for (const row of rows) {
    const local = await table.get(row.id);
    // A local edit made while the request was in flight is newer than what the server returned:
    // keep it dirty; it will be pushed by the next sync.
    if (local && local._dirty === 1 && local.updatedAt > row.updatedAt) continue;
    await table.put({ ...row, _dirty: 0 } as T);
  }
}

/**
 * Applies a server sync response: server rows overwrite local copies unless the local copy
 * holds a strictly newer unsynced edit. Also advances the cursor and last-sync time.
 */
export async function applySyncResponse(response: SyncResponse): Promise<void> {
  await db.transaction(
    'rw',
    [
      db.members,
      db.categories,
      db.subcategories,
      db.wallets,
      db.expenses,
      db.incomes,
      db.transfers,
      db.meta,
    ],
    async () => {
      await mergeTable(db.members, response.changes.members);
      await mergeTable(db.categories, response.changes.categories);
      await mergeTable(db.subcategories, response.changes.subcategories);
      await mergeTable(db.wallets, response.changes.wallets);
      await mergeTable(db.expenses, response.changes.expenses);
      await mergeTable(db.incomes, response.changes.incomes);
      await mergeTable(db.transfers, response.changes.transfers);
      await db.meta.put({ key: 'cursor', value: String(response.cursor) });
      await db.meta.put({ key: 'lastSyncAt', value: response.now });
    },
  );
}

/**
 * Pushes pending local changes and pulls remote ones in a single request.
 * Never throws: failures are reflected in the sync state (`error`).
 * Returns true when the sync completed successfully.
 */
export async function syncNow(options: { force?: boolean } = {}): Promise<boolean> {
  if (running) {
    rerun = true;
    return false;
  }
  const token = await getMeta('token');
  if (!token) return false;
  if (state.error === 'auth' && !options.force) return false;

  running = true;
  setState({ syncing: true });
  let ok = false;
  try {
    const cursorRaw = await getMeta('cursor');
    const parsedCursor = cursorRaw ? Number(cursorRaw) : 0;
    const changes = await collectDirtyChanges();
    const body: SyncRequest = {
      cursor: Number.isFinite(parsedCursor) && parsedCursor > 0 ? parsedCursor : 0,
      deviceId: await getDeviceId(),
      changes,
    };
    const response = await api.sync(body, token);
    await applySyncResponse(response);
    setState({ error: null, lastSyncAt: response.now, online: true });
    ok = true;
  } catch (error) {
    if (error instanceof ApiError) {
      if (error.offline) setState({ error: 'offline', online: false });
      else if (error.status === 401) setState({ error: 'auth', online: true });
      else setState({ error: 'server', online: true });
    } else {
      console.error('[sync] error inesperado', error);
      setState({ error: 'server' });
    }
  } finally {
    running = false;
    await refreshPending().catch(() => undefined);
    setState({ syncing: false });
    if (rerun) {
      rerun = false;
      scheduleSync(150);
    }
  }
  return ok;
}

/** Called after the PIN has been accepted again: clears the auth error and forces a sync. */
export function clearAuthErrorAndSync(): void {
  setState({ error: null });
  void syncNow({ force: true });
}

export function resetSyncState(): void {
  if (scheduled) {
    clearTimeout(scheduled);
    scheduled = null;
  }
  rerun = false;
  setState({ syncing: false, pending: 0, lastSyncAt: null, error: null });
}

/** Registers connectivity/resume listeners and runs the first sync. Call once on startup. */
export function initSync(): void {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;

  void getMeta('lastSyncAt').then((value) => {
    if (value) setState({ lastSyncAt: value });
  });
  void refreshPending().catch(() => undefined);

  window.addEventListener('online', () => {
    setState({ online: true });
    void syncNow();
  });
  window.addEventListener('offline', () => {
    setState({ online: false });
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      void refreshPending().catch(() => undefined);
      void syncNow();
    }
  });
  if (intervalId) clearInterval(intervalId);
  intervalId = setInterval(() => {
    if (document.visibilityState === 'visible' && navigator.onLine) void syncNow();
  }, 30_000);

  void syncNow();
}
