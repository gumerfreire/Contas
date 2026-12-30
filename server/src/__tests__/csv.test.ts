import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AuthResponse, SyncResponse, WireExpense, WireIncome, WireTransfer } from '@contas/shared';
import { backupDatabase, buildCsv, formatAmountForCsv } from '../csv';
import { nextSeq, openDatabase } from '../db';
import {
  createTestApp,
  makeExpense,
  makeIncome,
  makeTransfer,
  pickCatalog,
  setupHousehold,
  sync,
  type Catalog,
  type TestContext,
} from './helpers';

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function iso(offsetMs = 0): string {
  return new Date(Date.now() + offsetMs).toISOString();
}

describe('CSV helpers', () => {
  it('formats amounts with a Spanish decimal comma', () => {
    expect(formatAmountForCsv(1250)).toBe('12,50');
    expect(formatAmountForCsv(7)).toBe('0,07');
    expect(formatAmountForCsv(123456)).toBe('1234,56');
  });

  it('escapes semicolons, quotes and newlines and starts with a BOM', () => {
    const csv = buildCsv([
      {
        fecha: '2026-12-29',
        categoria: 'Ocio',
        subcategoria: 'Cine',
        cartera: 'Efectivo',
        importeCents: 900,
        usuario: 'Ana',
        nota: 'Entradas; "VIP"\nsegunda línea',
        creadoPor: 'Ana',
        creadoEn: '2026-12-29T10:00:00.000Z',
        editadoPor: 'Luis',
        actualizadoEn: '2026-12-29T11:00:00.000Z',
        id: 'abc',
      },
    ]);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain(
      '2026-12-29;Ocio;Cine;Efectivo;9,00;Ana;"Entradas; ""VIP""\nsegunda línea";Ana;2026-12-29T10:00:00.000Z;Luis;2026-12-29T11:00:00.000Z;abc',
    );
    expect(csv.endsWith('\r\n')).toBe(true);
  });
});

describe('snapshots and backups written after sync', () => {
  let ctx: TestContext;
  let ana: AuthResponse;
  let snapshot: SyncResponse;
  let catalog: Catalog;

  beforeEach(async () => {
    ctx = await createTestApp(5);
    ana = await setupHousehold(ctx.app, 'Ana', '1234');
    snapshot = await sync(ctx.app, ana.token, { cursor: 0, deviceId: 'device-ana-0001' });
    catalog = pickCatalog(snapshot);
  });
  afterEach(async () => {
    await ctx.cleanup();
  });

  it('writes the full CSV, per-month CSVs and a SQLite backup', async () => {
    const t0 = iso(-10_000);
    const groceries = makeExpense(ana.member.id, catalog, {
      amountCents: 2350,
      spentOn: '2026-12-28',
      note: 'Súper; con "oferta"',
      updatedAt: t0,
    });
    const ocio = snapshot.changes.categories.find((c) => c.name === 'Ocio')!;
    const cine = snapshot.changes.subcategories.find((s) => s.categoryId === ocio.id && s.name === 'Cine y espectáculos')!;
    const tarjeta = snapshot.changes.wallets.find((w) => w.name === 'Tarjeta')!;
    const cinema = makeExpense(
      ana.member.id,
      { ...catalog, categoryId: ocio.id, subcategoryId: cine.id, walletId: tarjeta.id },
      { amountCents: 705, spentOn: '2026-11-15', updatedAt: t0 },
    );

    await sync(ctx.app, ana.token, {
      cursor: snapshot.cursor,
      deviceId: 'device-ana-0001',
      changes: { expenses: [groceries, cinema] },
    });
    await wait(60);

    const fullPath = path.join(ctx.exportsDir, 'gastos-completo.csv');
    expect(fs.existsSync(fullPath)).toBe(true);
    const full = fs.readFileSync(fullPath, 'utf8');
    expect(full.charCodeAt(0)).toBe(0xfeff);
    const lines = full.slice(1).trimEnd().split('\r\n');
    expect(lines[0]).toBe(
      'fecha;categoria;subcategoria;cartera;importe_eur;usuario;nota;creado_por;creado_en;editado_por;actualizado_en;id',
    );
    expect(lines).toHaveLength(3);
    // Ordered by date: November first.
    expect(lines[1]).toContain('2026-11-15;Ocio;Cine y espectáculos;Tarjeta;7,05;Ana;;Ana;');
    expect(lines[2]).toContain('2026-12-28;Alimentación;Supermercado;Efectivo;23,50;Ana;"Súper; con ""oferta""";');

    expect(fs.existsSync(path.join(ctx.exportsDir, 'gastos-2026-11.csv'))).toBe(true);
    expect(fs.existsSync(path.join(ctx.exportsDir, 'gastos-2026-12.csv'))).toBe(true);

    // Delete the November expense → its row disappears and the stale month file is removed.
    const deleted: WireExpense = { ...cinema, deletedAt: iso(-100), updatedAt: iso(-100) };
    await sync(ctx.app, ana.token, {
      cursor: 0,
      deviceId: 'device-ana-0001',
      changes: { expenses: [deleted] },
    });
    await wait(60);
    const afterDelete = fs.readFileSync(fullPath, 'utf8');
    expect(afterDelete).not.toContain('2026-11-15');
    expect(afterDelete).toContain('2026-12-28');
    expect(fs.existsSync(path.join(ctx.exportsDir, 'gastos-2026-11.csv'))).toBe(false);
    expect(fs.existsSync(path.join(ctx.exportsDir, 'gastos-2026-12.csv'))).toBe(true);

    // Backup: a real SQLite database for today's local date.
    const now = new Date();
    const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const backupPath = path.join(ctx.exportsDir, 'backups', `contas-${day}.db`);
    expect(fs.existsSync(backupPath)).toBe(true);
    const header = Buffer.alloc(16);
    const fd = fs.openSync(backupPath, 'r');
    fs.readSync(fd, header, 0, 16, 0);
    fs.closeSync(fd);
    expect(header.toString('utf8')).toBe('SQLite format 3\u0000');

    const backupDb = new Database(backupPath, { readonly: true });
    const tables = backupDb.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as Array<{
      name: string;
    }>;
    backupDb.close();
    expect(tables.map((t) => t.name)).toEqual(
      expect.arrayContaining(['expenses', 'incomes', 'transfers', 'members', 'categories', 'meta']),
    );
  });

  it('refreshes the daily backup atomically with the latest data', () => {
    const dir = fs.mkdtempSync(path.join(ctx.dir, 'backup-unit-'));
    const db = openDatabase(path.join(dir, 'data'));
    try {
      const insert = db.prepare(
        "INSERT INTO members (id, name, name_key, created_at, updated_at, seq) VALUES (?, ?, ?, ?, ?, ?)",
      );
      const day = new Date(2026, 11, 29, 10, 0, 0);
      insert.run('m1', 'Ana', 'ana', '2026-12-29T09:00:00.000Z', '2026-12-29T09:00:00.000Z', nextSeq(db));
      const first = backupDatabase(db, dir, day);
      expect(first.created).toBe(true);
      expect(path.basename(first.file)).toBe('contas-2026-12-29.db');

      insert.run('m2', 'Luis', 'luis', '2026-12-29T10:00:00.000Z', '2026-12-29T10:00:00.000Z', nextSeq(db));
      const second = backupDatabase(db, dir, day);
      expect(second.file).toBe(first.file);

      const copy = new Database(first.file, { readonly: true });
      const count = copy.prepare('SELECT COUNT(*) AS n FROM members').get() as { n: number };
      copy.close();
      expect(count.n).toBe(2);
      expect(fs.readdirSync(path.join(dir, 'backups'))).toEqual(['contas-2026-12-29.db']);
    } finally {
      db.close();
    }
  });

  it('writes ingresos and transferencias CSV snapshots and removes stale month files', async () => {
    const t0 = iso(-10_000);
    const nomina = makeIncome(ana.member.id, catalog, {
      amountCents: 120000,
      occurredOn: '2026-12-01',
      note: 'Nómina; diciembre',
      updatedAt: t0,
    });
    const refund = makeIncome(ana.member.id, catalog, {
      amountCents: 5000,
      walletId: catalog.secondWalletId,
      occurredOn: '2026-11-20',
      updatedAt: t0,
    });
    const savings = makeTransfer(ana.member.id, catalog, {
      amountCents: 3000,
      occurredOn: '2026-12-05',
      note: 'Ahorro',
      updatedAt: t0,
    });
    const payback = makeTransfer(ana.member.id, catalog, {
      amountCents: 1500,
      fromWalletId: catalog.secondWalletId,
      toWalletId: catalog.walletId,
      occurredOn: '2026-11-10',
      updatedAt: t0,
    });

    await sync(ctx.app, ana.token, {
      cursor: snapshot.cursor,
      deviceId: 'device-ana-0001',
      changes: { incomes: [nomina, refund], transfers: [savings, payback] },
    });
    await wait(60);

    const read = (name: string) => {
      const file = path.join(ctx.exportsDir, name);
      expect(fs.existsSync(file), name).toBe(true);
      return fs.readFileSync(file, 'utf8');
    };

    const incomeCsv = read('ingresos-completo.csv');
    expect(incomeCsv.charCodeAt(0)).toBe(0xfeff);
    const incomeLines = incomeCsv.slice(1).trimEnd().split('\r\n');
    expect(incomeLines[0]).toBe(
      'fecha;cartera;importe_eur;usuario;nota;creado_por;creado_en;editado_por;actualizado_en;id',
    );
    expect(incomeLines).toHaveLength(3);
    expect(incomeLines[1]).toContain('2026-11-20;Tarjeta;50,00;Ana;;Ana;');
    expect(incomeLines[2]).toContain('2026-12-01;Efectivo;1200,00;Ana;"Nómina; diciembre";Ana;');
    expect(read('ingresos-2026-11.csv').slice(1).trimEnd().split('\r\n')).toHaveLength(2);
    expect(read('ingresos-2026-12.csv').slice(1).trimEnd().split('\r\n')).toHaveLength(2);

    const transferCsv = read('transferencias-completo.csv');
    const transferLines = transferCsv.slice(1).trimEnd().split('\r\n');
    expect(transferLines[0]).toBe(
      'fecha;cartera_origen;cartera_destino;importe_eur;usuario;nota;creado_por;creado_en;editado_por;actualizado_en;id',
    );
    expect(transferLines).toHaveLength(3);
    expect(transferLines[1]).toContain('2026-11-10;Tarjeta;Efectivo;15,00;Ana;;Ana;');
    expect(transferLines[2]).toContain('2026-12-05;Efectivo;Tarjeta;30,00;Ana;Ahorro;Ana;');
    expect(read('transferencias-2026-12.csv').slice(1).trimEnd().split('\r\n')).toHaveLength(2);

    // Deleting the November income and transfer removes their rows and stale month files.
    const deletedIncome: WireIncome = { ...refund, deletedAt: iso(-100), updatedAt: iso(-100) };
    const deletedTransfer: WireTransfer = { ...payback, deletedAt: iso(-100), updatedAt: iso(-100) };
    await sync(ctx.app, ana.token, {
      cursor: 0,
      deviceId: 'device-ana-0001',
      changes: { incomes: [deletedIncome], transfers: [deletedTransfer] },
    });
    await wait(60);

    const incomeAfter = read('ingresos-completo.csv');
    expect(incomeAfter).not.toContain('2026-11-20');
    expect(incomeAfter).toContain('2026-12-01');
    expect(fs.existsSync(path.join(ctx.exportsDir, 'ingresos-2026-11.csv'))).toBe(false);
    expect(read('ingresos-2026-12.csv')).toContain('1200,00');

    const transferAfter = read('transferencias-completo.csv');
    expect(transferAfter).not.toContain('2026-11-10');
    expect(transferAfter).toContain('2026-12-05');
    expect(fs.existsSync(path.join(ctx.exportsDir, 'transferencias-2026-11.csv'))).toBe(false);
    expect(read('transferencias-2026-12.csv')).toContain('30,00');
  });

  it('does not rewrite snapshots for a pull-only sync', async () => {
    const fullPath = path.join(ctx.exportsDir, 'gastos-completo.csv');
    const before = fs.statSync(fullPath).mtimeMs;
    await wait(30);
    await sync(ctx.app, ana.token, { cursor: snapshot.cursor, deviceId: 'device-ana-0001' });
    await wait(60);
    expect(fs.statSync(fullPath).mtimeMs).toBe(before);
  });
});
