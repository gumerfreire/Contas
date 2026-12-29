import { useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Plus, TrendingDown, TrendingUp } from 'lucide-react';
import { ExpenseList } from '../components/ExpenseList';
import { MonthNav } from '../components/MonthNav';
import { SyncBadge } from '../components/SyncBadge';
import { Spinner } from '../components/ui';
import { useCatalog, useExpenses } from '../db/hooks';
import { addMonths, currentMonthKey, formatEUR, monthName } from '../lib/format';
import { sumCents } from '../lib/stats';

export default function DashboardPage() {
  const expenses = useExpenses();
  const catalog = useCatalog();
  const [month, setMonth] = useState(currentMonthKey());

  const active = useMemo(() => (expenses ?? []).filter((expense) => !expense.deletedAt), [expenses]);

  const stats = useMemo(() => {
    const monthExpenses = active.filter((expense) => expense.spentOn.startsWith(month));
    const total = sumCents(monthExpenses);
    const prevMonth = addMonths(month, -1);
    const prevTotal = sumCents(active.filter((expense) => expense.spentOn.startsWith(prevMonth)));
    return { monthExpenses, total, prevMonth, prevTotal };
  }, [active, month]);

  if (!expenses || !catalog) {
    return (
      <div className="flex items-center justify-center py-24 text-slate-400">
        <Spinner size={28} />
      </div>
    );
  }

  const { monthExpenses, total, prevMonth, prevTotal } = stats;

  let delta: ReactNode = null;
  if (prevTotal > 0) {
    const pct = ((total - prevTotal) / prevTotal) * 100;
    if (Math.abs(pct) < 0.5) {
      delta = <span>Igual que en {monthName(prevMonth)}</span>;
    } else {
      const up = pct > 0;
      const Icon = up ? TrendingUp : TrendingDown;
      delta = (
        <span className="inline-flex items-center gap-1">
          <Icon size={15} aria-hidden />
          {up ? '+' : '−'}
          {Math.abs(Math.round(pct))} % frente a {monthName(prevMonth)}
        </span>
      );
    }
  } else if (total > 0) {
    delta = <span>Sin gastos en {monthName(prevMonth)}</span>;
  } else {
    delta = <span>Sin gastos este mes</span>;
  }

  return (
    <div className="space-y-4">
      <header className="flex items-center justify-between">
        <h1 className="text-2xl font-extrabold tracking-tight text-slate-900">Resumen</h1>
      </header>

      <div className="rounded-2xl border border-slate-200/80 bg-white px-2 py-1 shadow-sm">
        <MonthNav month={month} onChange={setMonth} />
      </div>

      <section className="rounded-3xl bg-gradient-to-br from-teal-700 to-teal-600 p-5 text-white shadow-lg shadow-teal-900/10">
        <div className="flex items-start justify-between gap-3">
          <p className="text-sm font-medium text-teal-50/90">Gasto de {monthName(month)}</p>
          <SyncBadge variant="onBrand" />
        </div>
        <p className="mt-2 text-4xl font-extrabold tracking-tight tabular-nums">{formatEUR(total)}</p>
        <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-teal-50/90">
          <span className="inline-flex items-center gap-1">{delta}</span>
          <span className="text-teal-100/60">·</span>
          <span>
            {monthExpenses.length} gasto{monthExpenses.length === 1 ? '' : 's'}
          </span>
        </div>
      </section>

      {monthExpenses.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white/70 px-4 py-8 text-center">
          <p className="text-[15px] font-semibold text-slate-700">
            Aún no hay gastos en {monthName(month)}
          </p>
          <p className="mt-1 text-sm text-slate-500">
            Apunta el primero y aquí verás la lista de gastos del mes.
          </p>
          <Link
            to="/gasto/nuevo"
            className="mt-4 inline-flex items-center gap-2 rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white active:bg-teal-800"
          >
            <Plus size={18} aria-hidden />
            Añadir gasto
          </Link>
        </div>
      ) : (
        <ExpenseList month={month} expenses={monthExpenses} catalog={catalog} />
      )}
    </div>
  );
}
