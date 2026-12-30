import { describe, expect, it } from 'vitest';
import {
  addMonths,
  currentMonthKey,
  formatAmountInput,
  formatEUR,
  formatRelativeTime,
  formatSignedEUR,
  monthName,
  monthShort,
  monthTitle,
  parseAmountToCents,
  parseSignedAmountToCents,
  todayISO,
} from './format';

describe('parseAmountToCents', () => {
  it('accepts Spanish and plain decimal formats', () => {
    expect(parseAmountToCents('12,50')).toBe(1250);
    expect(parseAmountToCents('12.50')).toBe(1250);
    expect(parseAmountToCents('12')).toBe(1200);
    expect(parseAmountToCents('0,99')).toBe(99);
    expect(parseAmountToCents(' 7 € ')).toBe(700);
    expect(parseAmountToCents('1.234,56')).toBe(123456);
    expect(parseAmountToCents('1,234.56')).toBe(123456);
    expect(parseAmountToCents('23,5')).toBe(2350);
  });

  it('rejects zero, negative, malformed and too-large amounts', () => {
    expect(parseAmountToCents('')).toBeNull();
    expect(parseAmountToCents('0')).toBeNull();
    expect(parseAmountToCents('-5')).toBeNull();
    expect(parseAmountToCents('abc')).toBeNull();
    expect(parseAmountToCents('12,345')).toBeNull();
    expect(parseAmountToCents('1,2,3')).toBeNull();
    expect(parseAmountToCents('10000000')).toBeNull(); // above 9.999.999,99 €
  });
});

describe('parseSignedAmountToCents', () => {
  it('accepts zero and negative opening balances as well as positive amounts', () => {
    expect(parseSignedAmountToCents('0')).toBe(0);
    expect(parseSignedAmountToCents('0,00')).toBe(0);
    expect(parseSignedAmountToCents('-0')).toBe(0);
    expect(parseSignedAmountToCents('-50,00')).toBe(-5000);
    expect(parseSignedAmountToCents('-50')).toBe(-5000);
    expect(parseSignedAmountToCents('−12,5')).toBe(-1250); // typographic minus
    expect(parseSignedAmountToCents('+12,5')).toBe(1250);
    expect(parseSignedAmountToCents('1.234,56')).toBe(123456);
    expect(parseSignedAmountToCents(' 150 € ')).toBe(15000);
  });

  it('rejects malformed signed amounts', () => {
    expect(parseSignedAmountToCents('')).toBeNull();
    expect(parseSignedAmountToCents('-')).toBeNull();
    expect(parseSignedAmountToCents('abc')).toBeNull();
    expect(parseSignedAmountToCents('12-3')).toBeNull();
    expect(parseSignedAmountToCents('--5')).toBeNull();
    expect(parseSignedAmountToCents('12,345')).toBeNull();
    expect(parseSignedAmountToCents('10000000')).toBeNull();
  });
});

describe('formatting', () => {
  it('formats euros and input values in Spanish style', () => {
    expect(formatEUR(2350).replace(/\u00a0/g, ' ')).toBe('23,50 €');
    expect(formatAmountInput(2350)).toBe('23,50');
    expect(formatAmountInput(5)).toBe('0,05');
    expect(formatAmountInput(-5000)).toBe('-50,00');
    expect(formatSignedEUR(2350).replace(/\u00a0/g, ' ')).toBe('+23,50 €');
    expect(formatSignedEUR(-2350).replace(/\u00a0/g, ' ')).toBe('−23,50 €');
    expect(formatSignedEUR(0).replace(/\u00a0/g, ' ')).toBe('0,00 €');
  });

  it('handles month keys without UTC shifts', () => {
    expect(addMonths('2026-01', -1)).toBe('2025-12');
    expect(addMonths('2026-12', 1)).toBe('2027-01');
    expect(addMonths('2026-03', -13)).toBe('2025-02');
    expect(monthName('2026-12')).toBe('diciembre');
    expect(monthTitle('2026-01')).toBe('Enero 2026');
    expect(monthShort('2026-12')).toBe('dic 26');
  });

  it('formats relative time from a fixed reference', () => {
    const now = Date.parse('2026-12-29T20:00:00.000Z');
    expect(formatRelativeTime('2026-12-29T19:59:50.000Z', now)).toBe('hace un momento');
    expect(formatRelativeTime('2026-12-29T19:55:00.000Z', now)).toBe('hace 5 min');
    expect(formatRelativeTime('2026-12-29T18:00:00.000Z', now)).toBe('hace 2 h');
    expect(formatRelativeTime('2026-12-28T20:00:00.000Z', now)).toBe('hace 1 día');
    expect(formatRelativeTime('2026-12-25T20:00:00.000Z', now)).toBe('hace 4 días');
    expect(formatRelativeTime('no-es-fecha', now)).toBe('');
  });

  it('produces local ISO dates and month keys', () => {
    expect(todayISO()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(currentMonthKey()).toBe(todayISO().slice(0, 7));
  });
});
