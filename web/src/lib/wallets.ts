import type { LocalExpense, LocalIncome, LocalTransfer, LocalWallet } from '../db/db';

export interface WalletBalance {
  walletId: string;
  initialCents: number;
  expenseCents: number;
  incomeCents: number;
  transfersInCents: number;
  transfersOutCents: number;
  /** opening balance + incomes − expenses + transfers in − transfers out */
  balanceCents: number;
}

/**
 * Computes the balance of every given wallet. Deleted movements (tombstones) are ignored and
 * movements pointing at unknown wallets are skipped.
 */
export function computeWalletBalances(
  wallets: LocalWallet[],
  expenses: LocalExpense[],
  incomes: LocalIncome[],
  transfers: LocalTransfer[],
): Map<string, WalletBalance> {
  const balances = new Map<string, WalletBalance>();
  for (const wallet of wallets) {
    const initialCents = wallet.initialBalanceCents ?? 0;
    balances.set(wallet.id, {
      walletId: wallet.id,
      initialCents,
      expenseCents: 0,
      incomeCents: 0,
      transfersInCents: 0,
      transfersOutCents: 0,
      balanceCents: initialCents,
    });
  }

  for (const expense of expenses) {
    if (expense.deletedAt) continue;
    const balance = balances.get(expense.walletId);
    if (balance) balance.expenseCents += expense.amountCents;
  }
  for (const income of incomes) {
    if (income.deletedAt) continue;
    const balance = balances.get(income.walletId);
    if (balance) balance.incomeCents += income.amountCents;
  }
  for (const transfer of transfers) {
    if (transfer.deletedAt) continue;
    const from = balances.get(transfer.fromWalletId);
    if (from) from.transfersOutCents += transfer.amountCents;
    const to = balances.get(transfer.toWalletId);
    if (to) to.transfersInCents += transfer.amountCents;
  }

  for (const balance of balances.values()) {
    balance.balanceCents =
      balance.initialCents +
      balance.incomeCents -
      balance.expenseCents +
      balance.transfersInCents -
      balance.transfersOutCents;
  }
  return balances;
}

/** Sum of the balances of the non-archived wallets. */
export function totalActiveBalance(
  wallets: LocalWallet[],
  balances: Map<string, WalletBalance>,
): number {
  let total = 0;
  for (const wallet of wallets) {
    if (wallet.archivedAt) continue;
    total += balances.get(wallet.id)?.balanceCents ?? 0;
  }
  return total;
}

export function walletOrder(
  a: { sortOrder: number; name: string },
  b: { sortOrder: number; name: string },
): number {
  return a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'es');
}
