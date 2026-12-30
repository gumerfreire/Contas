import type { ReactNode } from 'react';
import { cx } from './ui';

/** Selectable chip used by the expense, income and transfer forms. */
export function Chip({
  selected,
  onClick,
  children,
}: {
  selected: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={selected}
      className={cx(
        'rounded-xl border px-3 py-2 text-sm font-semibold transition active:scale-[0.97]',
        selected
          ? 'border-teal-700 bg-teal-700 text-white shadow-sm'
          : 'border-slate-200 bg-slate-50 text-slate-700 active:bg-slate-100',
      )}
    >
      {children}
    </button>
  );
}

/** Small pill-style button for date shortcuts (Hoy / Ayer). */
export function smallChipClass(selected: boolean): string {
  return cx(
    'rounded-lg px-2.5 py-1 text-xs font-semibold transition',
    selected ? 'bg-teal-700 text-white' : 'bg-slate-100 text-slate-600 active:bg-slate-200',
  );
}

export function byOrder(a: { sortOrder: number; name: string }, b: { sortOrder: number; name: string }): number {
  return a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'es');
}
