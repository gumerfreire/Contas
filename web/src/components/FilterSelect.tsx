import type { ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import { cx } from './ui';

/** Compact select used by the filter bars in Resumen and Análisis. */
export function FilterSelect({
  value,
  onChange,
  children,
  label,
}: {
  value: string;
  onChange: (value: string) => void;
  children: ReactNode;
  label: string;
}) {
  return (
    <div className="relative min-w-0 flex-1">
      <select
        aria-label={label}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className={cx(
          'w-full appearance-none truncate rounded-xl border border-slate-300 bg-white py-2 pl-2.5 pr-7 text-[13px] focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20',
          value === '' ? 'text-slate-500' : 'text-slate-900',
        )}
      >
        {children}
      </select>
      <ChevronDown
        size={16}
        aria-hidden
        className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-slate-400"
      />
    </div>
  );
}
