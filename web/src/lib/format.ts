import { LIMITS } from '@contas/shared';

const eurFormatter = new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' });

/** 2350 → "23,50 €" */
export function formatEUR(cents: number): string {
  return eurFormatter.format(cents / 100);
}

/** 2350 → "23,50" (for prefilling the amount input; negatives keep their minus sign) */
export function formatAmountInput(cents: number): string {
  return (cents / 100).toFixed(2).replace('.', ',');
}

/** 2350 → "+23,50 €", -2350 → "−23,50 €", 0 → "0,00 €" (signed display for balances and movements). */
export function formatSignedEUR(cents: number): string {
  if (cents === 0) return formatEUR(0);
  return `${cents > 0 ? '+' : '−'}${formatEUR(Math.abs(cents))}`;
}

interface ParsedAmount {
  sign: 1 | -1;
  magnitudeCents: number;
}

/** Parses an optional sign plus a Spanish/plain decimal amount into sign and integer cents. */
function parseAmountMagnitude(raw: string): ParsedAmount | null {
  let value = raw.trim().replace(/[\s€]/g, '');
  if (!value) return null;

  let sign: 1 | -1 = 1;
  if (value.startsWith('-') || value.startsWith('−')) {
    sign = -1;
    value = value.slice(1);
  } else if (value.startsWith('+')) {
    value = value.slice(1);
  }
  if (!value || /[+\-−]/.test(value)) return null;

  const lastComma = value.lastIndexOf(',');
  const lastDot = value.lastIndexOf('.');
  if (lastComma !== -1 && lastDot !== -1) {
    const decimalSep = lastComma > lastDot ? ',' : '.';
    const thousandSep = decimalSep === ',' ? '.' : ',';
    value = value.split(thousandSep).join('').replace(decimalSep, '.');
  } else if (lastComma !== -1) {
    value = value.replace(/,/g, '.');
  }

  if (!/^\d+(\.\d{1,2})?$/.test(value)) return null;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return null;
  const magnitudeCents = Math.round(parsed * 100);
  if (magnitudeCents > LIMITS.amountMaxCents) return null;
  return { sign, magnitudeCents };
}

/**
 * Parses a user-typed amount ("12,50", "12.50", "1.234,56", "12") into integer cents.
 * Returns null for anything that is not a positive amount with at most two decimals.
 */
export function parseAmountToCents(raw: string): number | null {
  const parsed = parseAmountMagnitude(raw);
  if (!parsed || parsed.sign === -1 || parsed.magnitudeCents <= 0) return null;
  return parsed.magnitudeCents;
}

/**
 * Parses a signed amount for wallet opening balances: allows 0 and negatives
 * ("0", "-50,00", "1.234,56"). Returns null for malformed input.
 */
export function parseSignedAmountToCents(raw: string): number | null {
  const parsed = parseAmountMagnitude(raw);
  if (!parsed) return null;
  if (parsed.magnitudeCents === 0) return 0;
  return parsed.sign * parsed.magnitudeCents;
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

/** Local calendar date as YYYY-MM-DD (never UTC-shifted). */
export function toLocalISO(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

export function todayISO(): string {
  return toLocalISO(new Date());
}

export function yesterdayISO(): string {
  const d = new Date();
  d.setDate(d.getDate() - 1);
  return toLocalISO(d);
}

export function parseISODate(iso: string): Date {
  const [year, month, day] = iso.split('-').map(Number);
  return new Date(year ?? 1970, (month ?? 1) - 1, day ?? 1);
}

export function currentMonthKey(): string {
  return todayISO().slice(0, 7);
}

export function monthKeyOf(dateISO: string): string {
  return dateISO.slice(0, 7);
}

/** "2026-12" + (-1) → "2026-11" */
export function addMonths(monthKey: string, delta: number): string {
  const [year, month] = monthKey.split('-').map(Number);
  const d = new Date(year ?? 1970, (month ?? 1) - 1 + delta, 1);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`;
}

function capitalize(text: string): string {
  return text.charAt(0).toLocaleUpperCase('es') + text.slice(1);
}

/** "2026-12" → "diciembre" */
export function monthName(monthKey: string, style: 'long' | 'short' = 'long'): string {
  const [year, month] = monthKey.split('-').map(Number);
  const d = new Date(year ?? 1970, (month ?? 1) - 1, 1);
  return d.toLocaleDateString('es-ES', { month: style }).replace(/\.$/, '');
}

/** "2026-12" → "Diciembre 2026" */
export function monthTitle(monthKey: string): string {
  const year = monthKey.slice(0, 4);
  return `${capitalize(monthName(monthKey))} ${year}`;
}

/** "2026-12" → "dic 26" (chart axes) */
export function monthShort(monthKey: string): string {
  return `${monthName(monthKey, 'short')} ${monthKey.slice(2, 4)}`;
}

/** "2026-12-29" → "Hoy" / "Ayer" / "Lun, 28 dic" (with year when not the current one). */
export function formatDayLabel(dateISO: string): string {
  const today = todayISO();
  if (dateISO === today) return 'Hoy';
  if (dateISO === yesterdayISO()) return 'Ayer';
  const d = parseISODate(dateISO);
  const sameYear = d.getFullYear() === new Date().getFullYear();
  const label = d.toLocaleDateString('es-ES', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    ...(sameYear ? {} : { year: 'numeric' }),
  });
  return capitalize(label.replace(/\./g, ''));
}

/** "2026-12-29" → "lunes, 29 de diciembre de 2026" */
export function formatDateLong(dateISO: string): string {
  return parseISODate(dateISO).toLocaleDateString('es-ES', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

/** "2026-12-29T20:05:00.000Z" → "hace 2 min" */
export function formatRelativeTime(isoTimestamp: string, nowMs: number = Date.now()): string {
  const then = Date.parse(isoTimestamp);
  if (Number.isNaN(then)) return '';
  const diff = Math.max(0, nowMs - then);
  if (diff < 45_000) return 'hace un momento';
  const minutes = Math.round(diff / 60_000);
  if (minutes < 60) return `hace ${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `hace ${hours} h`;
  const days = Math.round(hours / 24);
  return days === 1 ? 'hace 1 día' : `hace ${days} días`;
}

/** Full local date-time for sync details: "29/12/2026, 21:05". */
export function formatDateTime(isoTimestamp: string): string {
  const d = new Date(isoTimestamp);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('es-ES', { dateStyle: 'short', timeStyle: 'short' });
}
