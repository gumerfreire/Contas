import { useLiveQuery } from 'dexie-react-hooks';
import { useSyncExternalStore } from 'react';
import { getSyncState, subscribeSync, type SyncState } from '../sync/engine';
import {
  db,
  getMeta,
  type LocalCategory,
  type LocalExpense,
  type LocalIncome,
  type LocalMember,
  type LocalSubcategory,
  type LocalTransfer,
  type LocalWallet,
} from './db';

export interface SessionData {
  token: string | null;
  memberId: string | null;
  member: LocalMember | undefined;
}

/** Reactive session: undefined while loading, then the cached token/member. Works offline. */
export function useSession(): SessionData | undefined {
  return useLiveQuery(async () => {
    const [token, memberId] = await Promise.all([getMeta('token'), getMeta('memberId')]);
    const member = memberId ? await db.members.get(memberId) : undefined;
    return { token, memberId, member };
  }, []);
}

export interface CatalogData {
  categories: LocalCategory[];
  subcategories: LocalSubcategory[];
  wallets: LocalWallet[];
  members: LocalMember[];
}

export function useCatalog(): CatalogData | undefined {
  return useLiveQuery(async (): Promise<CatalogData> => {
    const [categories, subcategories, wallets, members] = await Promise.all([
      db.categories.toArray(),
      db.subcategories.toArray(),
      db.wallets.toArray(),
      db.members.toArray(),
    ]);
    return { categories, subcategories, wallets, members };
  }, []);
}

export function useExpenses() {
  return useLiveQuery(() => db.expenses.toArray(), []);
}

export function useIncomes() {
  return useLiveQuery(() => db.incomes.toArray(), []);
}

export function useTransfers() {
  return useLiveQuery(() => db.transfers.toArray(), []);
}

export interface WalletData {
  wallets: LocalWallet[];
  expenses: LocalExpense[];
  incomes: LocalIncome[];
  transfers: LocalTransfer[];
}

/** Everything needed to compute wallet balances and movements. */
export function useWalletData(): WalletData | undefined {
  return useLiveQuery(async (): Promise<WalletData> => {
    const [wallets, expenses, incomes, transfers] = await Promise.all([
      db.wallets.toArray(),
      db.expenses.toArray(),
      db.incomes.toArray(),
      db.transfers.toArray(),
    ]);
    return { wallets, expenses, incomes, transfers };
  }, []);
}

export function useSyncState(): SyncState {
  return useSyncExternalStore(subscribeSync, getSyncState, getSyncState);
}
