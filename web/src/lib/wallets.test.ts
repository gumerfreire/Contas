import { describe, expect, it } from 'vitest';
import type { LocalExpense, LocalIncome, LocalTransfer, LocalWallet } from '../db/db';
import { computeWalletBalances, totalActiveBalance } from './wallets';

const T0 = '2026-12-01T09:00:00.000Z';

function wallet(id: string, name: string, initialBalanceCents: number, archivedAt: string | null = null): LocalWallet {
  return { id, name, sortOrder: 0, archivedAt, initialBalanceCents, createdAt: T0, updatedAt: T0, _dirty: 0 };
}

function movement<T extends { deletedAt: string | null }>(partial: Omit<T, 'deletedAt'> & { deletedAt?: string | null }): T {
  return { deletedAt: null, ...partial } as T;
}

function expense(walletId: string, amountCents: number, deletedAt: string | null = null): LocalExpense {
  return movement<LocalExpense>({
    id: crypto.randomUUID(),
    amountCents,
    categoryId: 'cat',
    subcategoryId: 'sub',
    walletId,
    spentOn: '2026-12-10',
    note: null,
    createdBy: 'ana',
    updatedBy: 'ana',
    deviceId: 'device-1',
    createdAt: T0,
    updatedAt: T0,
    deletedAt,
    _dirty: 0,
  });
}

function income(walletId: string, amountCents: number, deletedAt: string | null = null): LocalIncome {
  return movement<LocalIncome>({
    id: crypto.randomUUID(),
    amountCents,
    walletId,
    occurredOn: '2026-12-01',
    note: null,
    createdBy: 'ana',
    updatedBy: 'ana',
    deviceId: 'device-1',
    createdAt: T0,
    updatedAt: T0,
    deletedAt,
    _dirty: 0,
  });
}

function transfer(fromWalletId: string, toWalletId: string, amountCents: number, deletedAt: string | null = null): LocalTransfer {
  return movement<LocalTransfer>({
    id: crypto.randomUUID(),
    amountCents,
    fromWalletId,
    toWalletId,
    occurredOn: '2026-12-05',
    note: null,
    createdBy: 'ana',
    updatedBy: 'ana',
    deviceId: 'device-1',
    createdAt: T0,
    updatedAt: T0,
    deletedAt,
    _dirty: 0,
  });
}

describe('wallet balances', () => {
  const wallets = [wallet('w1', 'Efectivo', 10000), wallet('w2', 'Tarjeta', 0), wallet('w3', 'Ahorros', 5000, '2026-11-01T00:00:00.000Z')];
  const expenses = [expense('w1', 2350), expense('w1', 500, '2026-12-11T00:00:00.000Z'), expense('w2', 1000), expense('ghost', 999)];
  const incomes = [income('w1', 50000), income('w3', 2000), income('w1', 999, '2026-12-02T00:00:00.000Z')];
  const transfers = [
    transfer('w1', 'w2', 3000),
    transfer('w2', 'w1', 100, '2026-12-06T00:00:00.000Z'),
    transfer('w2', 'w3', 500),
  ];

  it('computes opening balance + incomes − expenses + transfers in − transfers out', () => {
    const balances = computeWalletBalances(wallets, expenses, incomes, transfers);
    expect(balances.get('w1')).toEqual({
      walletId: 'w1',
      initialCents: 10000,
      expenseCents: 2350,
      incomeCents: 50000,
      transfersInCents: 0,
      transfersOutCents: 3000,
      balanceCents: 54650,
    });
    expect(balances.get('w2')).toEqual({
      walletId: 'w2',
      initialCents: 0,
      expenseCents: 1000,
      incomeCents: 0,
      transfersInCents: 3000,
      transfersOutCents: 500,
      balanceCents: 1500,
    });
    expect(balances.get('w3')?.balanceCents).toBe(7500);
  });

  it('ignores deleted movements and movements of unknown wallets', () => {
    const openOnly = computeWalletBalances(wallets, [], [], []);
    expect(openOnly.get('w1')?.balanceCents).toBe(10000);
    const withDeleted = computeWalletBalances(wallets, expenses, incomes, transfers);
    expect(withDeleted.size).toBe(3);
    // A deleted transfer affects neither side.
    const deletedTransfer = computeWalletBalances(wallets, [], [], [transfer('w1', 'w2', 4000, '2026-12-07T00:00:00.000Z')]);
    expect(deletedTransfer.get('w1')?.balanceCents).toBe(10000);
    expect(deletedTransfer.get('w2')?.balanceCents).toBe(0);
  });

  it('totals only the non-archived wallets', () => {
    const balances = computeWalletBalances(wallets, expenses, incomes, transfers);
    expect(totalActiveBalance(wallets, balances)).toBe(54650 + 1500);
  });

  it('allows negative balances', () => {
    const balances = computeWalletBalances([wallet('w1', 'Tarjeta', 0)], [expense('w1', 4500)], [], []);
    expect(balances.get('w1')?.balanceCents).toBe(-4500);
  });
});
