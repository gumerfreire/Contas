import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SyncRequest, SyncResponse, WireExpense } from '@contas/shared';
import {
  db,
  getMeta,
  resetLocalData,
  setMeta,
  type LocalExpense,
  type LocalMember,
} from '../db/db';
import {
  addCategory,
  addSubcategory,
  deleteExpense,
  saveExpense,
  saveIncome,
  saveTransfer,
  updateWallet,
} from '../db/repo';
import { collectDirtyChanges, getSyncState, refreshPending, resetSyncState, syncNow } from './engine';

const ANA_ID = '11111111-1111-4111-8111-111111111111';
const LUIS_ID = '22222222-2222-4222-8222-222222222222';
const CAT_ID = '33333333-3333-4333-8333-333333333333';
const SUB_ID = '44444444-4444-4444-8444-444444444444';
const WAL_ID = '55555555-5555-4555-8555-555555555555';
const WAL2_ID = '55555555-5555-4555-8555-555555555556';
const EXP_ID = '66666666-6666-4666-8666-666666666666';
const T0 = '2026-01-01T00:00:00.000Z';

function memberRow(id: string, name: string): LocalMember {
  return { id, name, nameKey: name.toLowerCase(), createdAt: T0, updatedAt: T0, _dirty: 0 };
}

function emptyResponse(overrides: Partial<SyncResponse> = {}): SyncResponse {
  return {
    cursor: 10,
    now: '2026-12-29T20:00:00.000Z',
    changes: {
      members: [],
      categories: [],
      subcategories: [],
      wallets: [],
      expenses: [],
      incomes: [],
      transfers: [],
    },
    ...overrides,
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function baseExpense(overrides: Partial<LocalExpense> = {}): LocalExpense {
  return {
    id: EXP_ID,
    amountCents: 1000,
    categoryId: CAT_ID,
    subcategoryId: SUB_ID,
    walletId: WAL_ID,
    spentOn: '2026-12-20',
    note: null,
    createdBy: ANA_ID,
    updatedBy: ANA_ID,
    deviceId: 'device-ana-0001',
    createdAt: T0,
    updatedAt: T0,
    deletedAt: null,
    _dirty: 0,
    ...overrides,
  };
}

async function seedBase(): Promise<void> {
  await db.members.bulkPut([memberRow(ANA_ID, 'Ana'), memberRow(LUIS_ID, 'Luis')]);
  await db.categories.put({
    id: CAT_ID,
    name: 'Alimentación',
    sortOrder: 0,
    archivedAt: null,
    createdAt: T0,
    updatedAt: T0,
    _dirty: 0,
  });
  await db.subcategories.put({
    id: SUB_ID,
    categoryId: CAT_ID,
    name: 'Supermercado',
    sortOrder: 0,
    archivedAt: null,
    createdAt: T0,
    updatedAt: T0,
    _dirty: 0,
  });
  await db.wallets.bulkPut([
    {
      id: WAL_ID,
      name: 'Efectivo',
      sortOrder: 0,
      archivedAt: null,
      initialBalanceCents: 0,
      createdAt: T0,
      updatedAt: T0,
      _dirty: 0,
    },
    {
      id: WAL2_ID,
      name: 'Tarjeta',
      sortOrder: 1,
      archivedAt: null,
      initialBalanceCents: 0,
      createdAt: T0,
      updatedAt: T0,
      _dirty: 0,
    },
  ]);
  await db.meta.bulkPut([
    { key: 'token', value: 'token-ana' },
    { key: 'memberId', value: ANA_ID },
    { key: 'deviceId', value: 'device-ana-0001' },
    { key: 'cursor', value: '10' },
  ]);
}

beforeEach(async () => {
  resetSyncState();
  vi.unstubAllGlobals();
  await resetLocalData();
  await seedBase();
});

afterEach(() => {
  resetSyncState();
  vi.unstubAllGlobals();
});

describe('sync engine', () => {
  it('pushes dirty rows, strips local flags, marks them clean and advances the cursor', async () => {
    const id = await saveExpense({
      amountCents: 1250,
      categoryId: CAT_ID,
      subcategoryId: SUB_ID,
      walletId: WAL_ID,
      spentOn: '2026-12-29',
      note: '  Pan  ',
    });
    expect((await db.expenses.get(id))?._dirty).toBe(1);
    expect(await getMeta('cursor')).toBe('10');

    let received: SyncRequest | null = null;
    let authHeader: string | null = null;
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      received = JSON.parse(String(init?.body)) as SyncRequest;
      authHeader = (init?.headers as Record<string, string>).Authorization ?? null;
      const local = (await db.expenses.get(id))!;
      const { _dirty: _ignored, ...wire } = local;
      return jsonResponse(
        emptyResponse({
          cursor: 12,
          changes: {
            ...emptyResponse().changes,
            expenses: [{ ...wire, note: 'Pan', updatedBy: ANA_ID }],
          },
        }),
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    expect(await syncNow()).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(authHeader).toBe('Bearer token-ana');
    expect(received).not.toBeNull();
    const body = received!;
    expect(body.cursor).toBe(10);
    expect(body.deviceId).toBe('device-ana-0001');
    expect(body.changes.expenses).toHaveLength(1);
    expect(body.changes.expenses?.[0]).not.toHaveProperty('_dirty');
    expect(body.changes.expenses?.[0]).toMatchObject({ id, amountCents: 1250, note: 'Pan' });

    const stored = await db.expenses.get(id);
    expect(stored?._dirty).toBe(0);
    expect(stored?.note).toBe('Pan');
    expect(await getMeta('cursor')).toBe('12');
    expect(await getMeta('lastSyncAt')).toBe('2026-12-29T20:00:00.000Z');

    const state = getSyncState();
    expect(state.syncing).toBe(false);
    expect(state.pending).toBe(0);
    expect(state.error).toBeNull();
    expect(state.lastSyncAt).toBe('2026-12-29T20:00:00.000Z');
  });

  it('does not overwrite a newer local edit made while the sync request was in flight', async () => {
    await db.expenses.put(baseExpense({ updatedAt: '2026-12-20T10:00:00.000Z', amountCents: 1000 }));

    let call = 0;
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      call += 1;
      if (call === 1) {
        // The user edits the same expense while the request is "on the wire".
        const current = (await db.expenses.get(EXP_ID))!;
        await saveExpense(
          {
            amountCents: 7777,
            categoryId: CAT_ID,
            subcategoryId: SUB_ID,
            walletId: WAL_ID,
            spentOn: '2026-12-20',
            note: 'editado mientras tanto',
          },
          current,
        );
        // The server returns a version that is newer than the old local copy but older than the new edit.
        const serverRow: WireExpense = {
          ...baseExpense({ amountCents: 2000, updatedAt: '2026-12-20T11:00:00.000Z' }),
          updatedBy: LUIS_ID,
          deviceId: 'device-luis-0001',
          note: 'cambio de Luis',
        };
        return jsonResponse(emptyResponse({ cursor: 11, changes: { ...emptyResponse().changes, expenses: [serverRow] } }));
      }
      const body = JSON.parse(String(init?.body)) as SyncRequest;
      expect(body.cursor).toBe(11);
      expect(body.changes.expenses?.[0]?.amountCents).toBe(7777);
      return jsonResponse(
        emptyResponse({
          cursor: 12,
          changes: { ...emptyResponse().changes, expenses: body.changes.expenses ?? [] },
        }),
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    await syncNow();
    let local = (await db.expenses.get(EXP_ID))!;
    expect(local.amountCents).toBe(7777);
    expect(local._dirty).toBe(1);
    expect(await getMeta('cursor')).toBe('11');
    expect(getSyncState().pending).toBe(1);

    // The next sync pushes the newer edit and only then the row becomes clean.
    expect(await syncNow()).toBe(true);
    local = (await db.expenses.get(EXP_ID))!;
    expect(local.amountCents).toBe(7777);
    expect(local._dirty).toBe(0);
    expect(await getMeta('cursor')).toBe('12');
    expect(getSyncState().pending).toBe(0);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('accepts the server version when the local edit is stale and clears the dirty flag', async () => {
    await db.expenses.put(
      baseExpense({ amountCents: 1000, updatedAt: '2020-01-01T00:00:00.000Z', _dirty: 1 }),
    );
    const serverRow: WireExpense = {
      ...baseExpense({
        amountCents: 9999,
        updatedAt: '2020-01-02T00:00:00.000Z',
        updatedBy: LUIS_ID,
        deviceId: 'device-luis-0001',
        note: 'versión del servidor',
      }),
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse(
          emptyResponse({
            cursor: 11,
            changes: { ...emptyResponse().changes, expenses: [serverRow] },
          }),
        ),
      ),
    );

    expect(await syncNow()).toBe(true);
    const local = (await db.expenses.get(EXP_ID))!;
    expect(local.amountCents).toBe(9999);
    expect(local.note).toBe('versión del servidor');
    expect(local.updatedBy).toBe(LUIS_ID);
    expect(local._dirty).toBe(0);
    expect(getSyncState().pending).toBe(0);
  });

  it('keeps changes queued on 401, pauses automatic retries and resumes after re-authentication', async () => {
    const id = await saveExpense({
      amountCents: 500,
      categoryId: CAT_ID,
      subcategoryId: SUB_ID,
      walletId: WAL_ID,
      spentOn: '2026-12-29',
      note: null,
    });
    const fetchMock = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) =>
        jsonResponse({ error: 'La sesión no es válida', code: 'sesion_invalida' }, 401),
    );
    vi.stubGlobal('fetch', fetchMock);

    expect(await syncNow()).toBe(false);
    expect(getSyncState().error).toBe('auth');
    expect(await refreshPending()).toBe(1);
    expect((await db.expenses.get(id))?._dirty).toBe(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Automatic attempts are skipped while the session is rejected.
    expect(await syncNow()).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    // A forced attempt (after the PIN is entered again) does reach the server.
    fetchMock.mockImplementationOnce(async (_input, init) => {
      const body = JSON.parse(String(init?.body)) as SyncRequest;
      return jsonResponse(
        emptyResponse({
          cursor: 11,
          changes: { ...emptyResponse().changes, expenses: body.changes.expenses ?? [] },
        }),
      );
    });
    expect(await syncNow({ force: true })).toBe(true);
    expect(getSyncState().error).toBeNull();
    expect(getSyncState().pending).toBe(0);
    expect(getSyncState().online).toBe(true);
    expect((await db.expenses.get(id))?._dirty).toBe(0);
  });

  it('reports offline failures without losing local changes', async () => {
    const id = await saveExpense({
      amountCents: 700,
      categoryId: CAT_ID,
      subcategoryId: SUB_ID,
      walletId: WAL_ID,
      spentOn: '2026-12-29',
      note: 'sin red',
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Failed to fetch');
      }),
    );

    expect(await syncNow()).toBe(false);
    const state = getSyncState();
    expect(state.error).toBe('offline');
    expect(state.online).toBe(false);
    expect(state.pending).toBe(1);
    expect(state.lastSyncAt).toBeNull();
    const local = await db.expenses.get(id);
    expect(local?._dirty).toBe(1);
    expect(local?.note).toBe('sin red');
  });

  it('batches offline-created catalog rows, expenses and tombstones without local flags', async () => {
    const categoryId = await addCategory('Mascotas');
    const subcategoryId = await addSubcategory(categoryId, 'Veterinario');
    const expenseId = await saveExpense({
      amountCents: 4200,
      categoryId,
      subcategoryId,
      walletId: WAL_ID,
      spentOn: '2026-12-29',
      note: 'Vacuna',
    });
    const toDeleteId = '77777777-7777-4777-8777-777777777777';
    await db.expenses.put(baseExpense({ id: toDeleteId, _dirty: 0 }));
    await deleteExpense((await db.expenses.get(toDeleteId))!);

    const changes = await collectDirtyChanges();
    expect(changes.categories).toHaveLength(1);
    expect(changes.categories?.[0]).toMatchObject({ id: categoryId, name: 'Mascotas' });
    expect(changes.categories?.[0]).not.toHaveProperty('_dirty');
    expect(changes.subcategories?.[0]).toMatchObject({ id: subcategoryId, categoryId });
    expect(changes.expenses).toHaveLength(2);

    const created = changes.expenses?.find((expense) => expense.id === expenseId);
    expect(created).toMatchObject({ amountCents: 4200, createdBy: ANA_ID, deletedAt: null });
    expect(created).not.toHaveProperty('_dirty');

    const deleted = changes.expenses?.find(
      (expense) => expense.id === '77777777-7777-4777-8777-777777777777',
    );
    expect(deleted?.deletedAt).toBeTruthy();
    expect(deleted?.deletedAt).toBe(deleted?.updatedAt);
    expect(await refreshPending()).toBe(4);
  });

  it('syncs incomes, transfers and wallet opening balances through the same outbox', async () => {
    const incomeId = await saveIncome({
      amountCents: 5000,
      walletId: WAL_ID,
      occurredOn: '2026-12-29',
      note: '  Nómina  ',
    });
    const transferId = await saveTransfer({
      amountCents: 2000,
      fromWalletId: WAL_ID,
      toWalletId: WAL2_ID,
      occurredOn: '2026-12-29',
      note: 'Ahorro',
    });
    await updateWallet(WAL_ID, 'Efectivo', 10000);

    // A transfer to the same wallet is rejected locally before reaching the outbox.
    await expect(
      saveTransfer({
        amountCents: 100,
        fromWalletId: WAL_ID,
        toWalletId: WAL_ID,
        occurredOn: '2026-12-29',
        note: null,
      }),
    ).rejects.toThrow(/distintas/);

    const changes = await collectDirtyChanges();
    expect(changes.incomes).toEqual([
      expect.objectContaining({
        id: incomeId,
        amountCents: 5000,
        walletId: WAL_ID,
        occurredOn: '2026-12-29',
        note: 'Nómina',
        createdBy: ANA_ID,
        updatedBy: ANA_ID,
        deletedAt: null,
      }),
    ]);
    expect(changes.incomes?.[0]).not.toHaveProperty('_dirty');
    expect(changes.transfers).toEqual([
      expect.objectContaining({
        id: transferId,
        amountCents: 2000,
        fromWalletId: WAL_ID,
        toWalletId: WAL2_ID,
        note: 'Ahorro',
      }),
    ]);
    expect(changes.transfers?.[0]).not.toHaveProperty('_dirty');
    expect(changes.wallets).toEqual([
      expect.objectContaining({ id: WAL_ID, name: 'Efectivo', initialBalanceCents: 10000 }),
    ]);
    expect(await refreshPending()).toBe(3);

    vi.stubGlobal(
      'fetch',
      vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body)) as SyncRequest;
        return jsonResponse(
          emptyResponse({
            cursor: 15,
            changes: {
              ...emptyResponse().changes,
              incomes: body.changes.incomes ?? [],
              transfers: body.changes.transfers ?? [],
              wallets: body.changes.wallets ?? [],
            },
          }),
        );
      }),
    );

    expect(await syncNow()).toBe(true);
    expect((await db.incomes.get(incomeId))?._dirty).toBe(0);
    expect((await db.transfers.get(transferId))?._dirty).toBe(0);
    expect((await db.wallets.get(WAL_ID))?._dirty).toBe(0);
    expect((await db.wallets.get(WAL_ID))?.initialBalanceCents).toBe(10000);
    expect(getSyncState().pending).toBe(0);
    expect(await getMeta('cursor')).toBe('15');
  });

  it('does nothing when there is no session token', async () => {
    await db.meta.delete('token');
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    expect(await syncNow()).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sends the stored cursor and treats an empty batch as a plain pull', async () => {
    await setMeta('cursor', '42');
    let received: SyncRequest | null = null;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
        received = JSON.parse(String(init?.body)) as SyncRequest;
        return jsonResponse(emptyResponse({ cursor: 42 }));
      }),
    );
    expect(await syncNow()).toBe(true);
    expect(received).not.toBeNull();
    expect(received!.cursor).toBe(42);
    expect(received!.changes).toEqual({
      expenses: [],
      incomes: [],
      transfers: [],
      categories: [],
      subcategories: [],
      wallets: [],
      members: [],
    });
    expect(await getMeta('cursor')).toBe('42');
  });
});
