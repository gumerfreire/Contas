import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import type {
  AuthResponse,
  SyncResponse,
  WireCategory,
  WireExpense,
  WireIncome,
  WireSubcategory,
  WireTransfer,
  WireWallet,
} from '@contas/shared';
import {
  createTestApp,
  makeExpense,
  makeIncome,
  makeTransfer,
  pickCatalog,
  rawSync,
  setupHousehold,
  joinHousehold,
  sync,
  type Catalog,
  type TestContext,
} from './helpers';

let ctx: TestContext;
let ana: AuthResponse;
let luis: AuthResponse;
let anaSnapshot: SyncResponse;
let luisSnapshot: SyncResponse;
let catalog: Catalog;

beforeEach(async () => {
  ctx = await createTestApp();
  ana = await setupHousehold(ctx.app, 'Ana', '1234');
  luis = await joinHousehold(ctx.app, 'Luis', '1234');
  anaSnapshot = await sync(ctx.app, ana.token, { cursor: 0, deviceId: 'device-ana-0001' });
  luisSnapshot = await sync(ctx.app, luis.token, { cursor: 0, deviceId: 'device-luis-0001' });
  catalog = pickCatalog(anaSnapshot);
});
afterEach(async () => {
  await ctx.cleanup();
});

function iso(offsetMs = 0): string {
  return new Date(Date.now() + offsetMs).toISOString();
}

describe('initial pull', () => {
  it('delivers members and the seeded Spanish catalog', () => {
    expect(anaSnapshot.changes.members.map((m) => m.name).sort()).toEqual(['Ana', 'Luis']);
    expect(anaSnapshot.changes.categories).toHaveLength(10);
    expect(anaSnapshot.changes.categories[0]?.name).toBe('Alimentación');
    expect(anaSnapshot.changes.wallets.map((w) => w.name)).toEqual(['Efectivo', 'Cuenta bancaria', 'Tarjeta']);
    expect(anaSnapshot.changes.subcategories.length).toBeGreaterThan(30);
    expect(anaSnapshot.changes.expenses).toEqual([]);
    expect(anaSnapshot.cursor).toBeGreaterThan(0);
  });

  it('returns nothing when the client is already up to date', async () => {
    const again = await sync(ctx.app, ana.token, { cursor: anaSnapshot.cursor, deviceId: 'device-ana-0001' });
    expect(again.changes.members).toEqual([]);
    expect(again.changes.categories).toEqual([]);
    expect(again.changes.subcategories).toEqual([]);
    expect(again.changes.wallets).toEqual([]);
    expect(again.changes.expenses).toEqual([]);
    expect(again.cursor).toBe(anaSnapshot.cursor);
  });
});

describe('expense sync', () => {
  it('accepts a pushed expense and returns it to the pushing client and later to others', async () => {
    const expense = makeExpense(ana.member.id, catalog, {
      amountCents: 2350,
      spentOn: '2026-12-28',
      note: '  Compra semanal  ',
      updatedBy: luis.member.id, // server must attribute the write to the session member
    });

    const pushed = await sync(ctx.app, ana.token, {
      cursor: anaSnapshot.cursor,
      deviceId: 'device-ana-0001',
      changes: { expenses: [expense] },
    });
    expect(pushed.changes.expenses).toHaveLength(1);
    const stored = pushed.changes.expenses[0]!;
    expect(stored.id).toBe(expense.id);
    expect(stored.amountCents).toBe(2350);
    expect(stored.note).toBe('Compra semanal');
    expect(stored.createdBy).toBe(ana.member.id);
    expect(stored.updatedBy).toBe(ana.member.id);
    expect(stored.deviceId).toBe('device-ana-0001');
    expect(pushed.cursor).toBeGreaterThan(anaSnapshot.cursor);

    const luisPull = await sync(ctx.app, luis.token, {
      cursor: luisSnapshot.cursor,
      deviceId: 'device-luis-0001',
    });
    expect(luisPull.changes.expenses).toEqual([stored]);

    // Ana already has it: a follow-up sync returns no expenses.
    const anaAgain = await sync(ctx.app, ana.token, { cursor: pushed.cursor, deviceId: 'device-ana-0001' });
    expect(anaAgain.changes.expenses).toEqual([]);
  });

  it('only returns rows changed since the cursor (delta pull)', async () => {
    const first = makeExpense(ana.member.id, catalog, { updatedAt: iso(-5000) });
    const firstPush = await sync(ctx.app, ana.token, {
      cursor: anaSnapshot.cursor,
      deviceId: 'device-ana-0001',
      changes: { expenses: [first] },
    });
    const luisAfterFirst = await sync(ctx.app, luis.token, {
      cursor: luisSnapshot.cursor,
      deviceId: 'device-luis-0001',
    });
    expect(luisAfterFirst.cursor).toBe(firstPush.cursor);

    const second = makeExpense(luis.member.id, catalog, { updatedAt: iso(-1000), createdBy: luis.member.id });
    const secondPush = await sync(ctx.app, luis.token, {
      cursor: luisAfterFirst.cursor,
      deviceId: 'device-luis-0001',
      changes: { expenses: [second] },
    });

    const anaPull = await sync(ctx.app, ana.token, { cursor: firstPush.cursor, deviceId: 'device-ana-0001' });
    expect(anaPull.changes.expenses.map((e) => e.id)).toEqual([second.id]);
    expect(anaPull.changes.expenses[0]?.createdBy).toBe(luis.member.id);
    expect(anaPull.cursor).toBe(secondPush.cursor);
  });

  it('resolves edits by last write wins and returns the server version to a stale writer', async () => {
    const base = makeExpense(ana.member.id, catalog, { updatedAt: iso(-10_000), note: 'original' });
    const created = await sync(ctx.app, ana.token, {
      cursor: anaSnapshot.cursor,
      deviceId: 'device-ana-0001',
      changes: { expenses: [base] },
    });
    const luisView = await sync(ctx.app, luis.token, {
      cursor: luisSnapshot.cursor,
      deviceId: 'device-luis-0001',
    });

    // Luis makes the newest edit.
    const luisEdit: WireExpense = {
      ...base,
      amountCents: 9999,
      note: 'editado por Luis',
      updatedBy: luis.member.id,
      updatedAt: iso(-1000),
    };
    const luisPush = await sync(ctx.app, luis.token, {
      cursor: luisView.cursor,
      deviceId: 'device-luis-0001',
      changes: { expenses: [luisEdit] },
    });
    expect(luisPush.changes.expenses[0]?.amountCents).toBe(9999);

    // Ana (who never saw Luis' edit) writes an older edit and is already at the latest cursor.
    const anaStale: WireExpense = {
      ...base,
      amountCents: 1111,
      note: 'editado por Ana antes',
      updatedBy: ana.member.id,
      updatedAt: iso(-5000),
    };
    const anaPush = await sync(ctx.app, ana.token, {
      cursor: luisPush.cursor,
      deviceId: 'device-ana-0001',
      changes: { expenses: [anaStale] },
    });
    // Server version comes back even though its seq is <= the cursor Ana sent.
    expect(anaPush.changes.expenses).toHaveLength(1);
    expect(anaPush.changes.expenses[0]).toMatchObject({
      id: base.id,
      amountCents: 9999,
      note: 'editado por Luis',
      updatedBy: luis.member.id,
      updatedAt: luisEdit.updatedAt,
    });

    // Ana's next sync from the new cursor is clean.
    const anaClean = await sync(ctx.app, ana.token, { cursor: anaPush.cursor, deviceId: 'device-ana-0001' });
    expect(anaClean.changes.expenses).toEqual([]);

    // A newer edit from Ana wins afterwards.
    const anaNewer: WireExpense = {
      ...anaStale,
      amountCents: 777,
      updatedAt: iso(5000),
    };
    const anaWin = await sync(ctx.app, ana.token, {
      cursor: anaClean.cursor,
      deviceId: 'device-ana-0001',
      changes: { expenses: [anaNewer] },
    });
    expect(anaWin.changes.expenses[0]).toMatchObject({ amountCents: 777, updatedBy: ana.member.id });
    expect(created.cursor).toBe(luisView.cursor);
  });

  it('keeps the server version when two edits carry the same timestamp', async () => {
    const base = makeExpense(ana.member.id, catalog, { updatedAt: iso(-4000), amountCents: 100 });
    const created = await sync(ctx.app, ana.token, {
      cursor: anaSnapshot.cursor,
      deviceId: 'device-ana-0001',
      changes: { expenses: [base] },
    });
    const luisView = await sync(ctx.app, luis.token, {
      cursor: luisSnapshot.cursor,
      deviceId: 'device-luis-0001',
    });

    const timestamp = iso(-2000);
    const first: WireExpense = { ...base, amountCents: 200, updatedAt: timestamp };
    const firstPush = await sync(ctx.app, ana.token, {
      cursor: created.cursor,
      deviceId: 'device-ana-0001',
      changes: { expenses: [first] },
    });
    expect(firstPush.changes.expenses[0]?.amountCents).toBe(200);

    // Luis never saw Ana's edit and pushes a different one with the exact same timestamp.
    const tie: WireExpense = { ...base, amountCents: 300, updatedAt: timestamp, updatedBy: luis.member.id };
    const tiePush = await sync(ctx.app, luis.token, {
      cursor: luisView.cursor,
      deviceId: 'device-luis-0001',
      changes: { expenses: [tie] },
    });
    const resolved = tiePush.changes.expenses.find((e) => e.id === base.id);
    expect(resolved?.amountCents).toBe(200);
    expect(resolved?.updatedBy).toBe(ana.member.id);
  });

  it('syncs deletes as tombstones', async () => {
    const expense = makeExpense(ana.member.id, catalog, { updatedAt: iso(-5000) });
    const created = await sync(ctx.app, ana.token, {
      cursor: anaSnapshot.cursor,
      deviceId: 'device-ana-0001',
      changes: { expenses: [expense] },
    });
    const luisView = await sync(ctx.app, luis.token, {
      cursor: luisSnapshot.cursor,
      deviceId: 'device-luis-0001',
    });

    const deletedAt = iso(-500);
    const tombstone: WireExpense = {
      ...expense,
      updatedAt: iso(-1000),
      deletedAt,
      updatedBy: luis.member.id,
    };
    const luisDelete = await sync(ctx.app, luis.token, {
      cursor: luisView.cursor,
      deviceId: 'device-luis-0001',
      changes: { expenses: [tombstone] },
    });
    expect(luisDelete.changes.expenses).toEqual([{ ...tombstone, deviceId: 'device-luis-0001' }]);

    const anaView = await sync(ctx.app, ana.token, { cursor: created.cursor, deviceId: 'device-ana-0001' });
    const anaCopy = anaView.changes.expenses.find((e) => e.id === expense.id);
    expect(anaCopy?.deletedAt).toBe(deletedAt);

    // A stale edit after the delete does not resurrect the expense.
    const staleEdit: WireExpense = { ...expense, amountCents: 4242, updatedAt: iso(-3000) };
    const stale = await sync(ctx.app, ana.token, {
      cursor: anaView.cursor,
      deviceId: 'device-ana-0001',
      changes: { expenses: [staleEdit] },
    });
    expect(stale.changes.expenses.find((e) => e.id === expense.id)).toMatchObject({
      amountCents: expense.amountCents,
      deletedAt,
    });
  });

  it('accepts offline-created catalog rows and expenses referencing them in a single batch', async () => {
    const now = iso(-1000);
    const category: WireCategory = {
      id: randomUUID(),
      name: 'Mascotas',
      sortOrder: 20,
      archivedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    const subcategory: WireSubcategory = {
      id: randomUUID(),
      categoryId: category.id,
      name: 'Veterinario',
      sortOrder: 0,
      archivedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    const wallet: WireWallet = {
      id: randomUUID(),
      name: 'Bizum',
      sortOrder: 5,
      archivedAt: null,
      initialBalanceCents: 0,
      createdAt: now,
      updatedAt: now,
    };
    const expense = makeExpense(
      luis.member.id,
      { ...catalog, categoryId: category.id, subcategoryId: subcategory.id, walletId: wallet.id },
      { updatedAt: now, createdBy: luis.member.id },
    );

    const push = await sync(ctx.app, luis.token, {
      cursor: luisSnapshot.cursor,
      deviceId: 'device-luis-0001',
      changes: { categories: [category], subcategories: [subcategory], wallets: [wallet], expenses: [expense] },
    });
    expect(push.changes.categories.find((c) => c.id === category.id)?.name).toBe('Mascotas');
    expect(push.changes.subcategories.find((s) => s.id === subcategory.id)?.name).toBe('Veterinario');
    expect(push.changes.wallets.find((w) => w.id === wallet.id)?.name).toBe('Bizum');
    expect(push.changes.expenses.find((e) => e.id === expense.id)?.amountCents).toBe(1250);

    const anaView = await sync(ctx.app, ana.token, { cursor: anaSnapshot.cursor, deviceId: 'device-ana-0001' });
    expect(anaView.changes.categories.some((c) => c.id === category.id)).toBe(true);
    expect(anaView.changes.expenses.some((e) => e.id === expense.id)).toBe(true);
  });

  it('rolls the whole batch back when a reference is invalid', async () => {
    const good = makeExpense(ana.member.id, catalog, { updatedAt: iso(-1000) });
    const bad = makeExpense(ana.member.id, catalog, {
      updatedAt: iso(-1000),
      categoryId: randomUUID(), // no existe
    });
    const res = await rawSync(ctx.app, ana.token, {
      cursor: anaSnapshot.cursor,
      deviceId: 'device-ana-0001',
      changes: { expenses: [good, bad] },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json<{ code: string }>().code).toBe('referencia_invalida');

    const check = await sync(ctx.app, luis.token, { cursor: luisSnapshot.cursor, deviceId: 'device-luis-0001' });
    expect(check.changes.expenses).toEqual([]);

    // The cursor did not move on the server, and a valid batch still works.
    const retry = await sync(ctx.app, ana.token, {
      cursor: anaSnapshot.cursor,
      deviceId: 'device-ana-0001',
      changes: { expenses: [good] },
    });
    expect(retry.changes.expenses.map((e) => e.id)).toEqual([good.id]);
  });

  it('rejects a subcategory that does not belong to the expense category', async () => {
    const otherCategory = anaSnapshot.changes.categories.find((c) => c.name === 'Ocio')!;
    const otherSub = anaSnapshot.changes.subcategories.find((s) => s.categoryId === otherCategory.id)!;
    const expense = makeExpense(ana.member.id, catalog, { subcategoryId: otherSub.id });
    const res = await rawSync(ctx.app, ana.token, {
      cursor: anaSnapshot.cursor,
      deviceId: 'device-ana-0001',
      changes: { expenses: [expense] },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json<{ code: string }>().code).toBe('referencia_invalida');
  });

  it('rejects malformed expenses', async () => {
    const badCases: Array<Partial<WireExpense>> = [
      { amountCents: -5 },
      { amountCents: 10.5 },
      { spentOn: '2026-02-30' },
      { spentOn: '29-12-2026' },
      { note: 'x'.repeat(501) },
      { updatedAt: 'ayer' },
    ];
    for (const patch of badCases) {
      const expense = makeExpense(ana.member.id, catalog, patch);
      const res = await rawSync(ctx.app, ana.token, {
        cursor: anaSnapshot.cursor,
        deviceId: 'device-ana-0001',
        changes: { expenses: [expense] },
      });
      expect(res.statusCode, JSON.stringify(patch)).toBe(400);
      expect(res.json<{ code: string }>().code).toBe('validacion');
    }
  });
});

describe('member and catalog edits', () => {
  it('syncs member renames by last write wins and rejects stale or duplicate names', async () => {
    const renamed = { ...ana.member, name: 'Ana María', nameKey: 'ana maría', updatedAt: iso(1000) };
    const anaPush = await sync(ctx.app, ana.token, {
      cursor: anaSnapshot.cursor,
      deviceId: 'device-ana-0001',
      changes: { members: [renamed] },
    });
    expect(anaPush.changes.members.find((m) => m.id === ana.member.id)?.name).toBe('Ana María');

    const luisView = await sync(ctx.app, luis.token, { cursor: luisSnapshot.cursor, deviceId: 'device-luis-0001' });
    expect(luisView.changes.members.find((m) => m.id === ana.member.id)?.name).toBe('Ana María');

    // Luis tries to rename Ana to his own name: rejected, server version returned.
    const clash = { ...ana.member, name: 'luis', nameKey: 'luis', updatedAt: iso(2000) };
    const clashPush = await sync(ctx.app, luis.token, {
      cursor: luisView.cursor,
      deviceId: 'device-luis-0001',
      changes: { members: [clash] },
    });
    expect(clashPush.changes.members.find((m) => m.id === ana.member.id)?.name).toBe('Ana María');

    // Stale rename is rejected too.
    const stale = { ...ana.member, name: 'Old Ana', nameKey: 'old ana', updatedAt: iso(-100_000) };
    const stalePush = await sync(ctx.app, ana.token, {
      cursor: clashPush.cursor,
      deviceId: 'device-ana-0001',
      changes: { members: [stale] },
    });
    expect(stalePush.changes.members.find((m) => m.id === ana.member.id)?.name).toBe('Ana María');
  });

  it('syncs catalog renames, sorting and archiving with last write wins', async () => {
    const category = anaSnapshot.changes.categories.find((c) => c.name === 'Ocio')!;
    const archived = { ...category, name: 'Ocio y tiempo libre', archivedAt: iso(1000), updatedAt: iso(1000) };
    const push = await sync(ctx.app, ana.token, {
      cursor: anaSnapshot.cursor,
      deviceId: 'device-ana-0001',
      changes: { categories: [archived] },
    });
    const stored = push.changes.categories.find((c) => c.id === category.id)!;
    expect(stored.name).toBe('Ocio y tiempo libre');
    expect(stored.archivedAt).toBe(archived.archivedAt);

    const luisView = await sync(ctx.app, luis.token, { cursor: luisSnapshot.cursor, deviceId: 'device-luis-0001' });
    expect(luisView.changes.categories.find((c) => c.id === category.id)?.archivedAt).toBe(archived.archivedAt);

    // A stale rename from Luis is rejected and the server row comes back.
    const stale = { ...category, name: 'Fiesta', updatedAt: iso(-50_000) };
    const stalePush = await sync(ctx.app, luis.token, {
      cursor: luisView.cursor,
      deviceId: 'device-luis-0001',
      changes: { categories: [stale] },
    });
    expect(stalePush.changes.categories.find((c) => c.id === category.id)?.name).toBe('Ocio y tiempo libre');

    // A newer edit from Luis is accepted.
    const fresh = { ...stored, name: 'Ocio', archivedAt: null, updatedAt: iso(5000) };
    const freshPush = await sync(ctx.app, luis.token, {
      cursor: stalePush.cursor,
      deviceId: 'device-luis-0001',
      changes: { categories: [fresh] },
    });
    expect(freshPush.changes.categories.find((c) => c.id === category.id)).toMatchObject({
      name: 'Ocio',
      archivedAt: null,
    });
  });
});

describe('wallets with opening balance, incomes and transfers (v2)', () => {
  it('initial pull includes empty incomes/transfers and zero opening balances', () => {
    expect(anaSnapshot.changes.incomes).toEqual([]);
    expect(anaSnapshot.changes.transfers).toEqual([]);
    expect(anaSnapshot.changes.wallets.every((w) => w.initialBalanceCents === 0)).toBe(true);
  });

  it('syncs wallet opening balances with last write wins', async () => {
    const efectivo = anaSnapshot.changes.wallets.find((w) => w.name === 'Efectivo')!;
    const updated: WireWallet = { ...efectivo, initialBalanceCents: -1550, updatedAt: iso(1000) };
    const push = await sync(ctx.app, ana.token, {
      cursor: anaSnapshot.cursor,
      deviceId: 'device-ana-0001',
      changes: { wallets: [updated] },
    });
    expect(push.changes.wallets.find((w) => w.id === efectivo.id)?.initialBalanceCents).toBe(-1550);

    const luisView = await sync(ctx.app, luis.token, {
      cursor: luisSnapshot.cursor,
      deviceId: 'device-luis-0001',
    });
    expect(luisView.changes.wallets.find((w) => w.id === efectivo.id)?.initialBalanceCents).toBe(-1550);

    // A stale update (older timestamp) is rejected and the server version comes back.
    const stale: WireWallet = { ...efectivo, initialBalanceCents: 9999, updatedAt: iso(-60_000) };
    const stalePush = await sync(ctx.app, luis.token, {
      cursor: luisView.cursor,
      deviceId: 'device-luis-0001',
      changes: { wallets: [stale] },
    });
    expect(stalePush.changes.wallets.find((w) => w.id === efectivo.id)?.initialBalanceCents).toBe(-1550);
  });

  it('accepts incomes and transfers from one device and returns them to others', async () => {
    const income = makeIncome(ana.member.id, catalog, {
      amountCents: 120000,
      note: '  Nómina  ',
      updatedBy: luis.member.id, // server must attribute the write to the session member
    });
    const transfer = makeTransfer(ana.member.id, catalog, { amountCents: 3000, note: 'Ahorro' });
    const push = await sync(ctx.app, ana.token, {
      cursor: anaSnapshot.cursor,
      deviceId: 'device-ana-0001',
      changes: { incomes: [income], transfers: [transfer] },
    });
    const storedIncome = push.changes.incomes[0]!;
    expect(storedIncome).toMatchObject({
      id: income.id,
      amountCents: 120000,
      walletId: catalog.walletId,
      occurredOn: '2026-12-29',
      note: 'Nómina',
      createdBy: ana.member.id,
      updatedBy: ana.member.id,
      deviceId: 'device-ana-0001',
      deletedAt: null,
    });
    const storedTransfer = push.changes.transfers[0]!;
    expect(storedTransfer).toMatchObject({
      id: transfer.id,
      amountCents: 3000,
      fromWalletId: catalog.walletId,
      toWalletId: catalog.secondWalletId,
      note: 'Ahorro',
      createdBy: ana.member.id,
      updatedBy: ana.member.id,
      deviceId: 'device-ana-0001',
    });

    const luisView = await sync(ctx.app, luis.token, {
      cursor: luisSnapshot.cursor,
      deviceId: 'device-luis-0001',
    });
    expect(luisView.changes.incomes).toEqual([storedIncome]);
    expect(luisView.changes.transfers).toEqual([storedTransfer]);
  });

  it('resolves income and transfer edits by last write wins and syncs tombstones', async () => {
    const income = makeIncome(ana.member.id, catalog, { updatedAt: iso(-9000), amountCents: 5000 });
    const transfer = makeTransfer(ana.member.id, catalog, { updatedAt: iso(-9000), amountCents: 2000 });
    await sync(ctx.app, ana.token, {
      cursor: anaSnapshot.cursor,
      deviceId: 'device-ana-0001',
      changes: { incomes: [income], transfers: [transfer] },
    });
    const luisView = await sync(ctx.app, luis.token, {
      cursor: luisSnapshot.cursor,
      deviceId: 'device-luis-0001',
    });

    // Luis edits both with the newest timestamps.
    const newerIncome: WireIncome = {
      ...income,
      amountCents: 6000,
      updatedBy: luis.member.id,
      updatedAt: iso(-1000),
    };
    const newerTransfer: WireTransfer = {
      ...transfer,
      amountCents: 2500,
      fromWalletId: catalog.secondWalletId,
      toWalletId: catalog.walletId,
      updatedBy: luis.member.id,
      updatedAt: iso(-1000),
    };
    const luisPush = await sync(ctx.app, luis.token, {
      cursor: luisView.cursor,
      deviceId: 'device-luis-0001',
      changes: { incomes: [newerIncome], transfers: [newerTransfer] },
    });
    expect(luisPush.changes.incomes.find((i) => i.id === income.id)).toMatchObject({
      amountCents: 6000,
      updatedBy: luis.member.id,
    });
    expect(luisPush.changes.transfers.find((t) => t.id === transfer.id)).toMatchObject({
      amountCents: 2500,
      fromWalletId: catalog.secondWalletId,
      toWalletId: catalog.walletId,
    });

    // Ana edits with older timestamps → rejected, server versions returned.
    const staleIncome: WireIncome = { ...income, amountCents: 1111, updatedAt: iso(-5000) };
    const staleTransfer: WireTransfer = { ...transfer, amountCents: 1111, updatedAt: iso(-5000) };
    const anaPush = await sync(ctx.app, ana.token, {
      cursor: luisPush.cursor,
      deviceId: 'device-ana-0001',
      changes: { incomes: [staleIncome], transfers: [staleTransfer] },
    });
    expect(anaPush.changes.incomes.find((i) => i.id === income.id)).toMatchObject({
      amountCents: 6000,
      updatedBy: luis.member.id,
    });
    expect(anaPush.changes.transfers.find((t) => t.id === transfer.id)).toMatchObject({
      amountCents: 2500,
      fromWalletId: catalog.secondWalletId,
      toWalletId: catalog.walletId,
    });

    // Ana deletes the income (tombstone) and edits the transfer; Luis pulls both changes.
    const deletedIncome: WireIncome = {
      ...newerIncome,
      deletedAt: iso(5000),
      updatedAt: iso(5000),
      updatedBy: ana.member.id,
    };
    const freshTransfer: WireTransfer = {
      ...newerTransfer,
      amountCents: 3500,
      updatedAt: iso(5000),
      updatedBy: ana.member.id,
    };
    const delPush = await sync(ctx.app, ana.token, {
      cursor: anaPush.cursor,
      deviceId: 'device-ana-0001',
      changes: { incomes: [deletedIncome], transfers: [freshTransfer] },
    });
    expect(delPush.changes.incomes.find((i) => i.id === income.id)?.deletedAt).toBe(deletedIncome.deletedAt);
    expect(delPush.changes.transfers.find((t) => t.id === transfer.id)?.amountCents).toBe(3500);

    const luisAgain = await sync(ctx.app, luis.token, {
      cursor: luisPush.cursor,
      deviceId: 'device-luis-0001',
    });
    expect(luisAgain.changes.incomes.find((i) => i.id === income.id)?.deletedAt).toBe(deletedIncome.deletedAt);
    expect(luisAgain.changes.transfers.find((t) => t.id === transfer.id)?.amountCents).toBe(3500);
  });

  it('rejects incomes/transfers with invalid references or identical wallets and rolls back', async () => {
    const goodIncome = makeIncome(ana.member.id, catalog, { updatedAt: iso(-1000) });
    const badIncome = makeIncome(ana.member.id, catalog, { walletId: randomUUID(), updatedAt: iso(-1000) });
    const resIncome = await rawSync(ctx.app, ana.token, {
      cursor: anaSnapshot.cursor,
      deviceId: 'device-ana-0001',
      changes: { incomes: [goodIncome, badIncome] },
    });
    expect(resIncome.statusCode).toBe(400);
    expect(resIncome.json<{ code: string }>().code).toBe('referencia_invalida');

    const sameWallet = makeTransfer(ana.member.id, catalog, {
      toWalletId: catalog.walletId,
      updatedAt: iso(-1000),
    });
    const resSame = await rawSync(ctx.app, ana.token, {
      cursor: anaSnapshot.cursor,
      deviceId: 'device-ana-0001',
      changes: { transfers: [sameWallet] },
    });
    expect(resSame.statusCode).toBe(400);
    expect(resSame.json<{ code: string }>().code).toBe('transferencia_invalida');

    const unknownWallet = makeTransfer(ana.member.id, catalog, {
      toWalletId: randomUUID(),
      updatedAt: iso(-1000),
    });
    const resUnknown = await rawSync(ctx.app, ana.token, {
      cursor: anaSnapshot.cursor,
      deviceId: 'device-ana-0001',
      changes: { transfers: [unknownWallet] },
    });
    expect(resUnknown.statusCode).toBe(400);
    expect(resUnknown.json<{ code: string }>().code).toBe('referencia_invalida');

    // Nothing from the rolled-back batches was stored.
    const luisView = await sync(ctx.app, luis.token, {
      cursor: luisSnapshot.cursor,
      deviceId: 'device-luis-0001',
    });
    expect(luisView.changes.incomes).toEqual([]);
    expect(luisView.changes.transfers).toEqual([]);
  });

  it('rejects malformed incomes and transfers', async () => {
    const badIncomes: Array<Partial<WireIncome>> = [
      { amountCents: 0 },
      { amountCents: -10 },
      { occurredOn: '2026-02-30' },
      { note: 'x'.repeat(501) },
    ];
    for (const patch of badIncomes) {
      const res = await rawSync(ctx.app, ana.token, {
        cursor: anaSnapshot.cursor,
        deviceId: 'device-ana-0001',
        changes: { incomes: [makeIncome(ana.member.id, catalog, patch)] },
      });
      expect(res.statusCode, JSON.stringify(patch)).toBe(400);
      expect(res.json<{ code: string }>().code).toBe('validacion');
    }
    const badTransfers: Array<Partial<WireTransfer>> = [
      { amountCents: 0 },
      { amountCents: 10.5 },
      { occurredOn: '29-12-2026' },
    ];
    for (const patch of badTransfers) {
      const res = await rawSync(ctx.app, ana.token, {
        cursor: anaSnapshot.cursor,
        deviceId: 'device-ana-0001',
        changes: { transfers: [makeTransfer(ana.member.id, catalog, patch)] },
      });
      expect(res.statusCode, JSON.stringify(patch)).toBe(400);
      expect(res.json<{ code: string }>().code).toBe('validacion');
    }
  });

  it('accepts an offline-created wallet, income and transfer in a single batch', async () => {
    const now = iso(-1000);
    const wallet: WireWallet = {
      id: randomUUID(),
      name: 'Ahorros',
      sortOrder: 9,
      archivedAt: null,
      initialBalanceCents: 50000,
      createdAt: now,
      updatedAt: now,
    };
    const income = makeIncome(luis.member.id, catalog, {
      walletId: wallet.id,
      amountCents: 7500,
      occurredOn: '2026-12-15',
      updatedAt: now,
    });
    const transfer = makeTransfer(luis.member.id, catalog, {
      fromWalletId: catalog.walletId,
      toWalletId: wallet.id,
      amountCents: 4000,
      occurredOn: '2026-12-16',
      updatedAt: now,
    });
    const push = await sync(ctx.app, luis.token, {
      cursor: luisSnapshot.cursor,
      deviceId: 'device-luis-0001',
      changes: { wallets: [wallet], incomes: [income], transfers: [transfer] },
    });
    expect(push.changes.wallets.find((w) => w.id === wallet.id)).toMatchObject({
      name: 'Ahorros',
      initialBalanceCents: 50000,
    });
    expect(push.changes.incomes.find((i) => i.id === income.id)).toMatchObject({
      walletId: wallet.id,
      amountCents: 7500,
    });
    expect(push.changes.transfers.find((t) => t.id === transfer.id)).toMatchObject({
      fromWalletId: catalog.walletId,
      toWalletId: wallet.id,
      amountCents: 4000,
    });

    const anaView = await sync(ctx.app, ana.token, {
      cursor: anaSnapshot.cursor,
      deviceId: 'device-ana-0001',
    });
    expect(anaView.changes.wallets.some((w) => w.id === wallet.id)).toBe(true);
    expect(anaView.changes.incomes.some((i) => i.id === income.id)).toBe(true);
    expect(anaView.changes.transfers.some((t) => t.id === transfer.id)).toBe(true);
  });
});
