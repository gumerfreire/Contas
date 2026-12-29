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

interface RawExportRow {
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

const HEADER = [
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

const MONTH_FILE_RE = /^gastos-(\d{4}-\d{2})\.csv$/;
const BACKUP_FILE_RE = /^cartostracker-(\d{4}-\d{2}-\d{2})\.db$/;
const MAX_BACKUPS = 30;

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

export function buildCsv(rows: ExportRow[]): string {
  const lines = [HEADER.join(';')];
  for (const row of rows) {
    const cells = [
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
    ];
    lines.push(cells.map(csvEscape).join(';'));
  }
  // UTF-8 BOM so Excel recognises the encoding, CRLF line endings.
  return `\uFEFF${lines.join('\r\n')}\r\n`;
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
    .all() as RawExportRow[];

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

export interface SnapshotResult {
  totalRows: number;
  months: string[];
  files: string[];
}

/**
 * Rewrites `gastos-completo.csv` and one `gastos-YYYY-MM.csv` per month in `exportsDir`.
 * Month files whose month no longer has expenses are removed.
 */
export function writeSnapshots(db: DB, exportsDir: string): SnapshotResult {
  fs.mkdirSync(exportsDir, { recursive: true });
  const rows = loadExportRows(db);

  const files: string[] = [];
  writeFileAtomic(path.join(exportsDir, 'gastos-completo.csv'), buildCsv(rows));
  files.push('gastos-completo.csv');

  const byMonth = new Map<string, ExportRow[]>();
  for (const row of rows) {
    const month = row.fecha.slice(0, 7);
    const list = byMonth.get(month);
    if (list) list.push(row);
    else byMonth.set(month, [row]);
  }

  for (const [month, monthRows] of [...byMonth.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const fileName = `gastos-${month}.csv`;
    writeFileAtomic(path.join(exportsDir, fileName), buildCsv(monthRows));
    files.push(fileName);
  }

  for (const entry of fs.readdirSync(exportsDir)) {
    const match = MONTH_FILE_RE.exec(entry);
    if (match && !byMonth.has(match[1] ?? '')) {
      fs.rmSync(path.join(exportsDir, entry), { force: true });
    }
  }

  return { totalRows: rows.length, months: [...byMonth.keys()].sort(), files };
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
  const fileName = `cartostracker-${localDayString(date)}.db`;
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
