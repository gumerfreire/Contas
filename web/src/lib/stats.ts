import type { LocalExpense } from '../db/db';
import { addMonths } from './format';

export interface Slice {
  id: string;
  name: string;
  value: number;
  /** Share of the total, 0..100 */
  pct: number;
}

export function sumCents(expenses: LocalExpense[]): number {
  return expenses.reduce((total, expense) => total + expense.amountCents, 0);
}

/** Groups expenses by an arbitrary key and returns slices sorted by amount (descending). */
export function groupBy(
  expenses: LocalExpense[],
  keyOf: (expense: LocalExpense) => string,
  nameOf: (id: string) => string,
): Slice[] {
  const totals = new Map<string, number>();
  for (const expense of expenses) {
    const key = keyOf(expense);
    totals.set(key, (totals.get(key) ?? 0) + expense.amountCents);
  }
  let grandTotal = 0;
  for (const value of totals.values()) grandTotal += value;
  return [...totals.entries()]
    .map(([id, value]) => ({
      id,
      name: nameOf(id),
      value,
      pct: grandTotal > 0 ? (value / grandTotal) * 100 : 0,
    }))
    .sort((a, b) => b.value - a.value || a.name.localeCompare(b.name, 'es'));
}

export interface DonutDatum {
  name: string;
  value: number;
  color: string;
}

/** Keeps the top `maxSlices - 1` slices and groups the rest under "Otras". */
export function donutData(
  slices: Slice[],
  colorOf: (id: string) => string,
  otherColor: string,
  maxSlices = 6,
): DonutDatum[] {
  if (slices.length <= maxSlices) {
    return slices.map((slice) => ({ name: slice.name, value: slice.value, color: colorOf(slice.id) }));
  }
  const head = slices.slice(0, maxSlices - 1);
  const rest = slices.slice(maxSlices - 1);
  const restValue = rest.reduce((sum, slice) => sum + slice.value, 0);
  return [
    ...head.map((slice) => ({ name: slice.name, value: slice.value, color: colorOf(slice.id) })),
    { name: 'Otras', value: restValue, color: otherColor },
  ];
}

/** Total per month for the given month keys (missing months are 0). */
export function monthlyTotals(
  expenses: LocalExpense[],
  months: string[],
): Array<{ month: string; totalCents: number }> {
  const totals = new Map<string, number>();
  for (const expense of expenses) {
    const month = expense.spentOn.slice(0, 7);
    totals.set(month, (totals.get(month) ?? 0) + expense.amountCents);
  }
  return months.map((month) => ({ month, totalCents: totals.get(month) ?? 0 }));
}

/** The `count` months ending at `endMonth`, oldest first. */
export function lastMonths(endMonth: string, count: number): string[] {
  return Array.from({ length: count }, (_, index) => addMonths(endMonth, index - (count - 1)));
}

/**
 * Percentage change from `previous` to `current` (100 → 120 gives +20, 100 → 80 gives −20).
 * Returns null when there is nothing to compare against (previous is 0).
 */
export function variationPct(current: number, previous: number): number | null {
  if (previous === 0) return null;
  return ((current - previous) / previous) * 100;
}
