import fs from 'node:fs';
import path from 'node:path';
import type { DB } from './db.js';

export interface ExportRow {
  fecha: string;
  categoria: string;
  subcategoria: string;
  cartera: string;
  importeCents: number;
  usuario: string;
  nota: string;
  creadoPor: string;
  creadoEn: string;
  editadoPor: string;
  actualizadoEn: string;
  id: string;
}

export interface IncomeExportRow {
  fecha: string;
  cartera: string;
  importeCents: number;
  usuario: string;
  nota: string;
  creadoPor: string;
  creadoEn: string;
  editadoPor: string;
  actualizadoEn: string;
  id: string;
}

export interface TransferExportRow {
  fecha: string;
  carteraOrigen: string;
  carteraDestino: string;
  importeCents: number;
  usuario: string;
  nota: string;
  creadoPor: string;
  creadoEn: string;
  editadoPor: string;
  actualizadoEn: string;
  id: string;
}

interface RawExpenseExportRow {
  id: string;
  spentOn: string;
  amountCents: number;
  note: string | null;
  createdAt: string;
  updatedAt: string;
  categoryName: string;
  subcategoryName: string;
  walletName: string;
  createdByName: string;
  updatedByName: string;
}

interface RawIncomeExportRow {
  id: string;
  occurredOn: string;
  amountCents: number;
  note: string | null;
  createdAt: string;
  updatedAt: string;
  walletName: string;
  createdByName: string;
  updatedByName: string;
}

interface RawTransferExportRow {
  id: string;
  occurredOn: string;
  amountCents: number;
  note: string | null;
  createdAt: string;
  updatedAt: string;
  fromWalletName: string;
  toWalletName: string;
  createdByName: string;
  updatedByName: string;
}

const EXPENSE_HEADER = [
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
];

const INCOME_HEADER = [
  'fecha',
  'cartera',
  'importe_eur',
  'usuario',
  'nota',
  'creado_por',
  'creado_en',
  'editado_por',
  'actualizado_en',
  'id',
];

const TRANSFER_HEADER = [
  'fecha',
  'cartera_origen',
  'cartera_destino',
  'importe_eur',
  'usuario',
  'nota',
  'creado_por',
  'creado_en',
  'editado_por',
  'actualizado_en',
  'id',
];

const BACKUP_FILE_RE = /^contas-(\d{4}-\d{2}-\d{2})\.db$/;
const MAX_BACKUPS = 30;

function monthFileRe(prefix: string): RegExp {
  return new RegExp(`^${prefix}-(\\d{4}-\\d{2})\\.csv$`);
}

function csvEscape(value: string): string {
  if (/[;"\r\n]/.test(value)) return `"${value.replace(/"/g, '""')}"`;
  return value;
}

/** Spanish-friendly amount: 1234,50 (comma decimal, no thousands separator). */
export function formatAmountForCsv(cents: number): string {
  return (cents / 100).toFixed(2).replace('.', ',');
}

function writeFileAtomic(filePath: string, content: string): void {
  const tmpPath = `${filePath}.tmp`;
  fs.writeFileSync(tmpPath, content, 'utf8');
  fs.renameSync(tmpPath, filePath);
}

function joinCsv(header: string[], rows: string[][]): string {
  const lines = [header.join(';')];
  for (const cells of rows) lines.push(cells.map(csvEscape).join(';'));
  // UTF-8 BOM so Excel recognises the encoding, CRLF line endings.
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

export function buildCsv(rows: ExportRow[]): string {
  return joinCsv(
    EXPENSE_HEADER,
    rows.map((row) => [
      row.fecha,
      row.categoria,
      row.subcategoria,
      row.cartera,
      formatAmountForCsv(row.importeCents),
      row.usuario,
      row.nota,
      row.creadoPor,
      row.creadoEn,
      row.editadoPor,
      row.actualizadoEn,
      row.id,
    ]),
  );
}

export function buildIncomeCsv(rows: IncomeExportRow[]): string {
  return joinCsv(
    INCOME_HEADER,
    rows.map((row) => [
      row.fecha,
      row.cartera,
      formatAmountForCsv(row.importeCents),
      row.usuario,
      row.nota,
      row.creadoPor,
      row.creadoEn,
      row.editadoPor,
      row.actualizadoEn,
      row.id,
    ]),
  );
}

export function buildTransferCsv(rows: TransferExportRow[]): string {
  return joinCsv(
    TRANSFER_HEADER,
    rows.map((row) => [
      row.fecha,
      row.carteraOrigen,
      row.carteraDestino,
      formatAmountForCsv(row.importeCents),
      row.usuario,
      row.nota,
      row.creadoPor,
      row.creadoEn,
      row.editadoPor,
      row.actualizadoEn,
      row.id,
    ]),
  );
}

/** All live (non-deleted) expenses with human-readable names, ordered by date. */
export function loadExportRows(db: DB): ExportRow[] {
  const raw = db
    .prepare(
      `SELECT e.id AS id,
              e.spent_on AS spentOn,
              e.amount_cents AS amountCents,
              e.note AS note,
              e.created_at AS createdAt,
              e.updated_at AS updatedAt,
              c.name AS categoryName,
              s.name AS subcategoryName,
              w.name AS walletName,
              cm.name AS createdByName,
              um.name AS updatedByName
       FROM expenses e
       JOIN categories c ON c.id = e.category_id
       JOIN subcategories s ON s.id = e.subcategory_id
       JOIN wallets w ON w.id = e.wallet_id
       JOIN members cm ON cm.id = e.created_by
       JOIN members um ON um.id = e.updated_by
       WHERE e.deleted_at IS NULL
       ORDER BY e.spent_on ASC, e.created_at ASC, e.id ASC`,
    )
    .all() as RawExpenseExportRow[];

  return raw.map((row) => ({
    fecha: row.spentOn,
    categoria: row.categoryName,
    subcategoria: row.subcategoryName,
    cartera: row.walletName,
    importeCents: row.amountCents,
    usuario: row.createdByName,
    nota: row.note ?? '',
    creadoPor: row.createdByName,
    creadoEn: row.createdAt,
    editadoPor: row.updatedByName,
    actualizadoEn: row.updatedAt,
    id: row.id,
  }));
}

/** All live (non-deleted) incomes with human-readable names, ordered by date. */
export function loadIncomeExportRows(db: DB): IncomeExportRow[] {
  const raw = db
    .prepare(
      `SELECT i.id AS id,
              i.occurred_on AS occurredOn,
              i.amount_cents AS amountCents,
              i.note AS note,
              i.created_at AS createdAt,
              i.updated_at AS updatedAt,
              w.name AS walletName,
              cm.name AS createdByName,
              um.name AS updatedByName
       FROM incomes i
       JOIN wallets w ON w.id = i.wallet_id
       JOIN members cm ON cm.id = i.created_by
       JOIN members um ON um.id = i.updated_by
       WHERE i.deleted_at IS NULL
       ORDER BY i.occurred_on ASC, i.created_at ASC, i.id ASC`,
    )
    .all() as RawIncomeExportRow[];

  return raw.map((row) => ({
    fecha: row.occurredOn,
    cartera: row.walletName,
    importeCents: row.amountCents,
    usuario: row.createdByName,
    nota: row.note ?? '',
    creadoPor: row.createdByName,
    creadoEn: row.createdAt,
    editadoPor: row.updatedByName,
    actualizadoEn: row.updatedAt,
    id: row.id,
  }));
}

/** All live (non-deleted) transfers with human-readable wallet names, ordered by date. */
export function loadTransferExportRows(db: DB): TransferExportRow[] {
  const raw = db
    .prepare(
      `SELECT t.id AS id,
              t.occurred_on AS occurredOn,
              t.amount_cents AS amountCents,
              t.note AS note,
              t.created_at AS createdAt,
              t.updated_at AS updatedAt,
              fw.name AS fromWalletName,
              tw.name AS toWalletName,
              cm.name AS createdByName,
              um.name AS updatedByName
       FROM transfers t
       JOIN wallets fw ON fw.id = t.from_wallet_id
       JOIN wallets tw ON tw.id = t.to_wallet_id
       JOIN members cm ON cm.id = t.created_by
       JOIN members um ON um.id = t.updated_by
       WHERE t.deleted_at IS NULL
       ORDER BY t.occurred_on ASC, t.created_at ASC, t.id ASC`,
    )
    .all() as RawTransferExportRow[];

  return raw.map((row) => ({
    fecha: row.occurredOn,
    carteraOrigen: row.fromWalletName,
    carteraDestino: row.toWalletName,
    importeCents: row.amountCents,
    usuario: row.createdByName,
    nota: row.note ?? '',
    creadoPor: row.createdByName,
    creadoEn: row.createdAt,
    editadoPor: row.updatedByName,
    actualizadoEn: row.updatedAt,
    id: row.id,
  }));
}

interface FamilyResult {
  totalRows: number;
  months: string[];
  files: string[];
}

/**
 * Writes `<prefix>-completo.csv` and one `<prefix>-YYYY-MM.csv` per month, and removes month
 * files whose month no longer has any rows.
 */
function writeFamily<T extends { fecha: string }>(
  exportsDir: string,
  prefix: string,
  rows: T[],
  build: (rows: T[]) => string,
): FamilyResult {
  const files: string[] = [];
  const fullName = `${prefix}-completo.csv`;
  writeFileAtomic(path.join(exportsDir, fullName), build(rows));
  files.push(fullName);

  const byMonth = new Map<string, T[]>();
  for (const row of rows) {
    const month = row.fecha.slice(0, 7);
    const list = byMonth.get(month);
    if (list) list.push(row);
    else byMonth.set(month, [row]);
  }

  for (const [month, monthRows] of [...byMonth.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const fileName = `${prefix}-${month}.csv`;
    writeFileAtomic(path.join(exportsDir, fileName), build(monthRows));
    files.push(fileName);
  }

  const pattern = monthFileRe(prefix);
  for (const entry of fs.readdirSync(exportsDir)) {
    const match = pattern.exec(entry);
    if (match && !byMonth.has(match[1] ?? '')) {
      fs.rmSync(path.join(exportsDir, entry), { force: true });
    }
  }

  return { totalRows: rows.length, months: [...byMonth.keys()].sort(), files };
}

export interface SnapshotResult {
  /** Live expenses written. */
  totalRows: number;
  /** Months that have expenses. */
  months: string[];
  files: string[];
  incomes: number;
  transfers: number;
}

/**
 * Rewrites the readable CSV snapshots in `exportsDir`:
 *  - gastos-completo.csv + gastos-YYYY-MM.csv
 *  - ingresos-completo.csv + ingresos-YYYY-MM.csv
 *  - transferencias-completo.csv + transferencias-YYYY-MM.csv
 */
export function writeSnapshots(db: DB, exportsDir: string): SnapshotResult {
  fs.mkdirSync(exportsDir, { recursive: true });

  const expenses = writeFamily(exportsDir, 'gastos', loadExportRows(db), buildCsv);
  const incomes = writeFamily(exportsDir, 'ingresos', loadIncomeExportRows(db), buildIncomeCsv);
  const transfers = writeFamily(
    exportsDir,
    'transferencias',
    loadTransferExportRows(db),
    buildTransferCsv,
  );

  return {
    totalRows: expenses.totalRows,
    months: expenses.months,
    files: [...expenses.files, ...incomes.files, ...transfers.files],
    incomes: incomes.totalRows,
    transfers: transfers.totalRows,
  };
}

function localDayString(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export interface BackupResult {
  created: boolean;
  file: string;
}

/**
 * Writes a consistent SQLite copy for today (local date) into `exportsDir/backups/`,
 * using `VACUUM INTO`. Re-running on the same day refreshes today's copy atomically.
 * Keeps the newest 30 daily files.
 */
export function backupDatabase(db: DB, exportsDir: string, date: Date = new Date()): BackupResult {
  const backupsDir = path.join(exportsDir, 'backups');
  fs.mkdirSync(backupsDir, { recursive: true });
  const fileName = `contas-${localDayString(date)}.db`;
  const target = path.join(backupsDir, fileName);

  const tmp = `${target}.tmp`;
  fs.rmSync(tmp, { force: true });
  db.prepare('VACUUM INTO ?').run(tmp);
  fs.renameSync(tmp, target);

  const backups = fs
    .readdirSync(backupsDir)
    .filter((entry) => BACKUP_FILE_RE.test(entry))
    .sort()
    .reverse();
  for (const stale of backups.slice(MAX_BACKUPS)) {
    fs.rmSync(path.join(backupsDir, stale), { force: true });
  }

  return { created: true, file: target };
}
