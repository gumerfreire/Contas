import { ChevronLeft, ChevronRight } from 'lucide-react';
import { addMonths, currentMonthKey, monthTitle } from '../lib/format';

export function MonthNav({
  month,
  onChange,
  allowFuture = false,
}: {
  month: string;
  onChange: (month: string) => void;
  allowFuture?: boolean;
}) {
  const canGoNext = allowFuture || month < currentMonthKey();
  return (
    <div className="flex items-center justify-between gap-1">
      <button
        type="button"
        onClick={() => onChange(addMonths(month, -1))}
        aria-label="Mes anterior"
        className="rounded-full p-2 text-slate-600 active:bg-slate-200"
      >
        <ChevronLeft size={20} aria-hidden />
      </button>
      <span className="text-[15px] font-bold text-slate-900">{monthTitle(month)}</span>
      <button
        type="button"
        onClick={() => onChange(addMonths(month, 1))}
        disabled={!canGoNext}
        aria-label="Mes siguiente"
        className="rounded-full p-2 text-slate-600 active:bg-slate-200 disabled:opacity-25"
      >
        <ChevronRight size={20} aria-hidden />
      </button>
    </div>
  );
}
