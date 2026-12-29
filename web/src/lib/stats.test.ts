import { describe, expect, it } from 'vitest';
import type { LocalExpense } from '../db/db';
import { donutData, groupBy, lastMonths, monthlyTotals, sumCents, variationPct } from './stats';

function expense(partial: Partial<LocalExpense>): LocalExpense {
  return {
    id: crypto.randomUUID(),
    amountCents: 1000,
    categoryId: 'cat-a',
    subcategoryId: 'sub-a',
    walletId: 'wal-a',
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

describe('stats helpers', () => {
  it('groups by key, sorts by amount and computes percentages', () => {
    const expenses = [
      expense({ categoryId: 'cat-a', amountCents: 1000 }),
      expense({ categoryId: 'cat-b', amountCents: 3000 }),
      expense({ categoryId: 'cat-a', amountCents: 2000 }),
    ];
    const slices = groupBy(expenses, (e) => e.categoryId, (id) => (id === 'cat-a' ? 'Alimentación' : 'Ocio'));
    expect(slices).toEqual([
      { id: 'cat-a', name: 'Alimentación', value: 3000, pct: 50 },
      { id: 'cat-b', name: 'Ocio', value: 3000, pct: 50 },
    ]);
    expect(sumCents(expenses)).toBe(6000);
    expect(groupBy([], () => 'none', (id) => id)).toEqual([]);
  });

  it('groups the smallest slices into "Otras" for the donut', () => {
    const slices = Array.from({ length: 8 }, (_, index) => ({
      id: `cat-${index}`,
      name: `Categoría ${index}`,
      value: (8 - index) * 100,
      pct: 0,
    }));
    const donut = donutData(slices, (id) => `#${id}`, '#999');
    expect(donut).toHaveLength(6);
    expect(donut.slice(0, 5).map((d) => d.name)).toEqual([
      'Categoría 0',
      'Categoría 1',
      'Categoría 2',
      'Categoría 3',
      'Categoría 4',
    ]);
    expect(donut[5]).toEqual({ name: 'Otras', value: 300 + 200 + 100, color: '#999' });

    const small = donutData(slices.slice(0, 3), (id) => `#${id}`, '#999');
    expect(small).toHaveLength(3);
    expect(small[0]?.color).toBe('#cat-0');
  });

  it('computes monthly totals for the 6-month chart with zeros for empty months', () => {
    const expenses = [
      expense({ spentOn: '2026-10-02', amountCents: 500 }),
      expense({ spentOn: '2026-12-01', amountCents: 700 }),
      expense({ spentOn: '2026-12-15', amountCents: 300 }),
    ];
    expect(lastMonths('2026-12', 4)).toEqual(['2026-09', '2026-10', '2026-11', '2026-12']);
    expect(lastMonths('2026-02', 6)).toEqual(['2025-09', '2025-10', '2025-11', '2025-12', '2026-01', '2026-02']);
    expect(monthlyTotals(expenses, ['2026-09', '2026-10', '2026-11', '2026-12'])).toEqual([
      { month: '2026-09', totalCents: 0 },
      { month: '2026-10', totalCents: 500 },
      { month: '2026-11', totalCents: 0 },
      { month: '2026-12', totalCents: 1000 },
    ]);
  });

  it('computes variation percentages against the previous value', () => {
    expect(variationPct(120, 100)).toBeCloseTo(20);
    expect(variationPct(80, 100)).toBeCloseTo(-20);
    expect(variationPct(50, 0)).toBeNull();
    expect(variationPct(0, 0)).toBeNull();
    expect(variationPct(0, 50)).toBeCloseTo(-100);
    expect(variationPct(100, 100)).toBe(0);
  });
});
