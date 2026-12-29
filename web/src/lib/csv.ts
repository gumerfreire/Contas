import type {
  LocalCategory,
  LocalExpense,
  LocalMember,
  LocalSubcategory,
  LocalWallet,
} from '../db/db';

/** Same columns and order as the server's exports/gastos-YYYY-MM.csv snapshots. */
export const CSV_HEADER = [
  'fecha',
  'categoria',
  'subcategoria',
  'cartera',
  'importe_eur',
  'usuario',
  'nota',
  'creado_por',
  'creado_en',
  'editado_por',
  'actualizado_en',
  'id',
] as const;

export interface CsvCatalog {
  categories: LocalCategory[];
  subcategories: LocalSubcategory[];
  wallets: LocalWallet[];
  members: LocalMember[];
}

function csvEscape(value: string): string {
  if (/[;"\r\n]/.test(value)) return `"${value.replace(/"/g, '""')}"`;
  return value;
}

/** Spanish-friendly amount: 1234,50 (comma decimal, no thousands separator). */
export function formatAmountForCsv(cents: number): string {
  return (cents / 100).toFixed(2).replace('.', ',');
}

/**
 * Builds the CSV for a set of expenses (already narrowed to the month/filters the user
 * is looking at) in the same layout the server writes to exports/gastos-YYYY-MM.csv:
 * UTF-8 BOM so Excel detects the encoding, ';' separator, CRLF line endings, comma
 * decimals, and rows ordered by date, then creation time.
 */
export function buildMonthCsv(expenses: LocalExpense[], catalog: CsvCatalog): string {
  const categoryNames = new Map(catalog.categories.map((category) => [category.id, category.name]));
  const subcategoryNames = new Map(
    catalog.subcategories.map((subcategory) => [subcategory.id, subcategory.name]),
  );
  const walletNames = new Map(catalog.wallets.map((wallet) => [wallet.id, wallet.name]));
  const memberNames = new Map(catalog.members.map((member) => [member.id, member.name]));

  const sorted = [...expenses].sort(
    (a, b) =>
      a.spentOn.localeCompare(b.spentOn) ||
      a.createdAt.localeCompare(b.createdAt) ||
      a.id.localeCompare(b.id),
  );

  const lines = [CSV_HEADER.join(';')];
  for (const expense of sorted) {
    const creator = memberNames.get(expense.createdBy) ?? '';
    const editor = memberNames.get(expense.updatedBy) ?? creator;
    const cells = [
      expense.spentOn,
      categoryNames.get(expense.categoryId) ?? 'Sin categoría',
      subcategoryNames.get(expense.subcategoryId) ?? 'Sin subcategoría',
      walletNames.get(expense.walletId) ?? 'Sin cartera',
      formatAmountForCsv(expense.amountCents),
      creator,
      expense.note ?? '',
      creator,
      expense.createdAt,
      editor,
      expense.updatedAt,
      expense.id,
    ];
    lines.push(cells.map(csvEscape).join(';'));
  }
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

/** gastos-2026-12.csv — the same name the server uses for its monthly snapshots. */
export function monthCsvFileName(monthKey: string): string {
  return `gastos-${monthKey}.csv`;
}
