import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import {
  APP_NAME,
  APP_VERSION,
  type AuthResponse,
  type SyncRequest,
  type SyncResponse,
  type WireExpense,
  type WireIncome,
  type WireTransfer,
} from '@contas/shared';
import { buildApp } from '../app';

export interface TestContext {
  app: FastifyInstance;
  dir: string;
  dataDir: string;
  exportsDir: string;
  cleanup: () => Promise<void>;
}

export async function createTestApp(exportDebounceMs = 5): Promise<TestContext> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'contas-test-'));
  const dataDir = path.join(dir, 'data');
  const exportsDir = path.join(dir, 'exports');
  const app = await buildApp({ dataDir, exportsDir, webDist: null, logger: false, exportDebounceMs });
  return {
    app,
    dir,
    dataDir,
    exportsDir,
    cleanup: async () => {
      await app.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

export async function setupHousehold(
  app: FastifyInstance,
  name = 'Ana',
  pin = '1234',
): Promise<AuthResponse> {
  const res = await app.inject({ method: 'POST', url: '/api/setup', payload: { name, pin } });
  if (res.statusCode !== 200) throw new Error(`setup failed: ${res.statusCode} ${res.body}`);
  return res.json<AuthResponse>();
}

export async function joinHousehold(
  app: FastifyInstance,
  name: string,
  pin = '1234',
): Promise<AuthResponse> {
  const res = await app.inject({ method: 'POST', url: '/api/auth/join', payload: { name, pin } });
  if (res.statusCode !== 200) throw new Error(`join failed: ${res.statusCode} ${res.body}`);
  return res.json<AuthResponse>();
}

export function auth(token: string): Record<string, string> {
  return { authorization: `Bearer ${token}` };
}

export async function rawSync(
  app: FastifyInstance,
  token: string,
  body: Partial<SyncRequest> & { deviceId?: string },
): Promise<LightMyRequestResponse> {
  const payload: SyncRequest = {
    cursor: body.cursor ?? 0,
    deviceId: body.deviceId ?? 'device-test-0001',
    changes: body.changes ?? {},
  };
  return app.inject({ method: 'POST', url: '/api/sync', headers: auth(token), payload });
}

export async function sync(
  app: FastifyInstance,
  token: string,
  body: Partial<SyncRequest> & { deviceId?: string },
): Promise<SyncResponse> {
  const res = await rawSync(app, token, body);
  if (res.statusCode !== 200) throw new Error(`sync failed: ${res.statusCode} ${res.body}`);
  return res.json<SyncResponse>();
}

export interface Catalog {
  categoryId: string;
  categoryName: string;
  subcategoryId: string;
  subcategoryName: string;
  walletId: string;
  walletName: string;
  /** Second preset wallet (Tarjeta), handy for transfer tests. */
  secondWalletId: string;
  secondWalletName: string;
}

export function pickCatalog(res: SyncResponse): Catalog {
  const category = res.changes.categories.find((c) => c.name === 'Alimentación');
  if (!category) throw new Error('missing preset category Alimentación');
  const subcategory = res.changes.subcategories.find(
    (s) => s.categoryId === category.id && s.name === 'Supermercado',
  );
  if (!subcategory) throw new Error('missing preset subcategory Supermercado');
  const wallet = res.changes.wallets.find((w) => w.name === 'Efectivo');
  if (!wallet) throw new Error('missing preset wallet Efectivo');
  const secondWallet = res.changes.wallets.find((w) => w.name === 'Tarjeta');
  if (!secondWallet) throw new Error('missing preset wallet Tarjeta');
  return {
    categoryId: category.id,
    categoryName: category.name,
    subcategoryId: subcategory.id,
    subcategoryName: subcategory.name,
    walletId: wallet.id,
    walletName: wallet.name,
    secondWalletId: secondWallet.id,
    secondWalletName: secondWallet.name,
  };
}

let counter = 0;
export function uid(): string {
  counter += 1;
  return `00000000-0000-4000-8000-${String(counter).padStart(12, '0')}`;
}

export function makeExpense(
  memberId: string,
  catalog: Catalog,
  overrides: Partial<WireExpense> = {},
): WireExpense {
  const now = new Date().toISOString();
  return {
    id: uid(),
    amountCents: 1250,
    categoryId: catalog.categoryId,
    subcategoryId: catalog.subcategoryId,
    walletId: catalog.walletId,
    spentOn: '2026-12-29',
    note: null,
    createdBy: memberId,
    updatedBy: memberId,
    deviceId: 'device-test-0001',
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
    ...overrides,
  };
}

export function makeIncome(
  memberId: string,
  catalog: Catalog,
  overrides: Partial<WireIncome> = {},
): WireIncome {
  const now = new Date().toISOString();
  return {
    id: uid(),
    amountCents: 5000,
    walletId: catalog.walletId,
    occurredOn: '2026-12-29',
    note: null,
    createdBy: memberId,
    updatedBy: memberId,
    deviceId: 'device-test-0001',
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
    ...overrides,
  };
}

export function makeTransfer(
  memberId: string,
  catalog: Catalog,
  overrides: Partial<WireTransfer> = {},
): WireTransfer {
  const now = new Date().toISOString();
  return {
    id: uid(),
    amountCents: 2000,
    fromWalletId: catalog.walletId,
    toWalletId: catalog.secondWalletId,
    occurredOn: '2026-12-29',
    note: null,
    createdBy: memberId,
    updatedBy: memberId,
    deviceId: 'device-test-0001',
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
    ...overrides,
  };
}

export const STATUS_FIXTURE = { appName: APP_NAME, version: APP_VERSION };
