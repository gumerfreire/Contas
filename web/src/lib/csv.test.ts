import { describe, expect, it } from 'vitest';
import type { LocalExpense } from '../db/db';
import { CSV_HEADER, buildMonthCsv, formatAmountForCsv, monthCsvFileName, type CsvCatalog } from './csv';

const T0 = '2026-12-01T09:00:00.000Z';

const catalog: CsvCatalog = {
  categories: [
    {
      id: 'cat-food',
      name: 'Alimentación',
      sortOrder: 0,
      archivedAt: null,
      createdAt: T0,
      updatedAt: T0,
      _dirty: 0,
    },
    {
      id: 'cat-leisure',
      name: 'Ocio',
      sortOrder: 1,
      archivedAt: null,
      createdAt: T0,
      updatedAt: T0,
      _dirty: 0,
    },
  ],
  subcategories: [
    {
      id: 'sub-market',
      categoryId: 'cat-food',
      name: 'Supermercado',
      sortOrder: 0,
      archivedAt: null,
      createdAt: T0,
      updatedAt: T0,
      _dirty: 0,
    },
    {
      id: 'sub-cinema',
      categoryId: 'cat-leisure',
      name: 'Cine y espectáculos',
      sortOrder: 0,
      archivedAt: null,
      createdAt: T0,
      updatedAt: T0,
      _dirty: 0,
    },
  ],
  wallets: [
    { id: 'wal-cash', name: 'Efectivo', sortOrder: 0, archivedAt: null, initialBalanceCents: 0, createdAt: T0, updatedAt: T0, _dirty: 0 },
    { id: 'wal-card', name: 'Tarjeta', sortOrder: 1, archivedAt: null, initialBalanceCents: 0, createdAt: T0, updatedAt: T0, _dirty: 0 },
  ],
  members: [
    { id: 'ana', name: 'Ana', nameKey: 'ana', createdAt: T0, updatedAt: T0, _dirty: 0 },
    { id: 'luis', name: 'Luis', nameKey: 'luis', createdAt: T0, updatedAt: T0, _dirty: 0 },
  ],
};

function expense(partial: Partial<LocalExpense>): LocalExpense {
  return {
    id: '00000000-0000-4000-8000-000000000001',
    amountCents: 2350,
    categoryId: 'cat-food',
    subcategoryId: 'sub-market',
    walletId: 'wal-cash',
    spentOn: '2026-12-10',
    note: null,
    createdBy: 'ana',
    updatedBy: 'ana',
    deviceId: 'device-1',
    createdAt: '2026-12-10T10:00:00.000Z',
    updatedAt: '2026-12-10T10:00:00.000Z',
    deletedAt: null,
    _dirty: 0,
    ...partial,
  };
}

describe('month CSV export', () => {
  it('formats amounts with a Spanish decimal comma', () => {
    expect(formatAmountForCsv(1250)).toBe('12,50');
    expect(formatAmountForCsv(7)).toBe('0,07');
    expect(formatAmountForCsv(123456)).toBe('1234,56');
  });

  it('names files after the month', () => {
    expect(monthCsvFileName('2026-12')).toBe('gastos-2026-12.csv');
    expect(monthCsvFileName('2026-01')).toBe('gastos-2026-01.csv');
  });

  it('builds a BOM + semicolon CSV ordered by date, with names resolved and edits attributed', () => {
    const cinema = expense({
      id: 'exp-cinema',
      amountCents: 1000,
      categoryId: 'cat-leisure',
      subcategoryId: 'sub-cinema',
      walletId: 'wal-card',
      spentOn: '2026-12-20',
      note: 'Cine',
      createdAt: '2026-12-20T18:00:00.000Z',
      updatedAt: '2026-12-20T18:00:00.000Z',
    });
    const groceries = expense({
      id: 'exp-groceries',
      amountCents: 2400,
      spentOn: '2026-12-05',
      note: 'Compra; con "oferta"\ny pan',
      createdBy: 'ana',
      updatedBy: 'luis',
      createdAt: '2026-12-05T10:00:00.000Z',
      updatedAt: '2026-12-06T11:30:00.000Z',
    });

    const csv = buildMonthCsv([cinema, groceries], catalog);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv.endsWith('\r\n')).toBe(true);

    const lines = csv.slice(1).trimEnd().split('\r\n');
    expect(lines).toHaveLength(3);
    expect(lines[0]).toBe(CSV_HEADER.join(';'));
    // Earlier date first, even though it was passed second.
    expect(lines[1]).toBe(
      '2026-12-05;Alimentación;Supermercado;Efectivo;24,00;Ana;"Compra; con ""oferta""\ny pan";Ana;2026-12-05T10:00:00.000Z;Luis;2026-12-06T11:30:00.000Z;exp-groceries',
    );
    expect(lines[2]).toBe(
      '2026-12-20;Ocio;Cine y espectáculos;Tarjeta;10,00;Ana;Cine;Ana;2026-12-20T18:00:00.000Z;Ana;2026-12-20T18:00:00.000Z;exp-cinema',
    );
  });

  it('produces only the header for an empty selection and falls back for unknown catalog ids', () => {
    expect(buildMonthCsv([], catalog)).toBe(`\uFEFF${CSV_HEADER.join(';')}\r\n`);

    const csv = buildMonthCsv(
      [
        expense({
          categoryId: 'missing-cat',
          subcategoryId: 'missing-sub',
          walletId: 'missing-wallet',
          createdBy: 'ghost',
          updatedBy: 'ghost',
          note: null,
          spentOn: '2026-12-01',
        }),
      ],
      catalog,
    );
    const row = csv.slice(1).trimEnd().split('\r\n')[1]!;
    expect(row.startsWith('2026-12-01;Sin categoría;Sin subcategoría;Sin cartera;23,50;;')).toBe(true);
  });
});
