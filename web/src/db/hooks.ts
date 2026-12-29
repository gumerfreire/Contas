import { useLiveQuery } from 'dexie-react-hooks';
import { useSyncExternalStore } from 'react';
import { getSyncState, subscribeSync, type SyncState } from '../sync/engine';
import {
  db,
  getMeta,
  type LocalCategory,
  type LocalMember,
  type LocalSubcategory,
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

export function useSyncState(): SyncState {
  return useSyncExternalStore(subscribeSync, getSyncState, getSyncState);
}
