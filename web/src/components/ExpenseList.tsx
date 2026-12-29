import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { CloudOff, Search, X } from 'lucide-react';
import type { LocalExpense } from '../db/db';
import type { CatalogData } from '../db/hooks';
import { colorForId } from '../lib/colors';
import {
  formatDateLong,
  formatDayLabel,
  formatEUR,
  monthName,
  todayISO,
} from '../lib/format';
import { FilterSelect } from './FilterSelect';
import { cx, inputClass } from './ui';

/**
 * The month's expenses, grouped by day, with search and category/wallet/member filters.
 * Shown on the Resumen page below the category chart; tapping a row opens the expense.
 */
export function ExpenseList({
  month,
  expenses,
  catalog,
}: {
  /** Month key (YYYY-MM) the list belongs to, used for the heading. */
  month: string;
  /** Live (non-deleted) expenses of that month. */
  expenses: LocalExpense[];
  catalog: CatalogData;
}) {
  const [search, setSearch] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [walletId, setWalletId] = useState('');
  const [memberId, setMemberId] = useState('');

  const maps = useMemo(
    () => ({
      categories: new Map(catalog.categories.map((c) => [c.id, c.name])),
      subcategories: new Map(catalog.subcategories.map((s) => [s.id, s.name])),
      wallets: new Map(catalog.wallets.map((w) => [w.id, w.name])),
      members: new Map(catalog.members.map((m) => [m.id, m.name])),
    }),
    [catalog],
  );

  const hasFilters = search.trim() !== '' || categoryId !== '' || walletId !== '' || memberId !== '';

  const filtered = useMemo(() => {
    const query = search.trim().toLocaleLowerCase('es');
    return expenses
      .filter((expense) => {
        if (categoryId && expense.categoryId !== categoryId) return false;
        if (walletId && expense.walletId !== walletId) return false;
        if (memberId && expense.createdBy !== memberId) return false;
        if (query) {
          const haystack = [
            expense.note ?? '',
            maps.categories.get(expense.categoryId) ?? '',
            maps.subcategories.get(expense.subcategoryId) ?? '',
            maps.wallets.get(expense.walletId) ?? '',
            maps.members.get(expense.createdBy) ?? '',
          ]
            .join(' ')
            .toLocaleLowerCase('es');
          if (!haystack.includes(query)) return false;
        }
        return true;
      })
      .sort(
        (a, b) => b.spentOn.localeCompare(a.spentOn) || b.createdAt.localeCompare(a.createdAt),
      );
  }, [categoryId, expenses, maps, memberId, search, walletId]);

  const groups = useMemo(() => {
    const result: Array<{ date: string; items: LocalExpense[] }> = [];
    for (const expense of filtered) {
      const last = result[result.length - 1];
      if (last && last.date === expense.spentOn) last.items.push(expense);
      else result.push({ date: expense.spentOn, items: [expense] });
    }
    return result;
  }, [filtered]);

  const filteredTotal = filtered.reduce((sum, expense) => sum + expense.amountCents, 0);

  function clearFilters() {
    setSearch('');
    setCategoryId('');
    setWalletId('');
    setMemberId('');
  }

  // Active catalog items, plus the selected one if it was archived meanwhile so the
  // select never shows a value that is not in its option list.
  const categoryOptions = catalog.categories
    .filter((category) => !category.archivedAt || category.id === categoryId)
    .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'es'));
  const walletOptions = catalog.wallets
    .filter((wallet) => !wallet.archivedAt || wallet.id === walletId)
    .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'es'));
  const memberOptions = [...catalog.members].sort((a, b) => a.name.localeCompare(b.name, 'es'));

  return (
    <div className="space-y-3">
      <h2 className="px-1 text-xs font-bold uppercase tracking-wider text-slate-500">
        Gastos de {monthName(month)}
      </h2>

      <div className="space-y-3 rounded-2xl border border-slate-200/80 bg-white p-3 shadow-sm">
        <div className="relative">
          <Search
            size={18}
            aria-hidden
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
          />
          <input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Buscar por nota, categoría, cartera…"
            aria-label="Buscar gastos"
            className={cx(inputClass, 'py-2.5 pl-10 text-[15px]')}
          />
        </div>

        <div className="flex gap-2">
          <FilterSelect label="Filtrar por categoría" value={categoryId} onChange={setCategoryId}>
            <option value="">Categoría</option>
            {categoryOptions.map((category) => (
              <option key={category.id} value={category.id}>
                {category.name}
                {category.archivedAt ? ' (archivada)' : ''}
              </option>
            ))}
          </FilterSelect>
          <FilterSelect label="Filtrar por cartera" value={walletId} onChange={setWalletId}>
            <option value="">Cartera</option>
            {walletOptions.map((wallet) => (
              <option key={wallet.id} value={wallet.id}>
                {wallet.name}
                {wallet.archivedAt ? ' (archivada)' : ''}
              </option>
            ))}
          </FilterSelect>
          <FilterSelect label="Filtrar por miembro" value={memberId} onChange={setMemberId}>
            <option value="">Miembro</option>
            {memberOptions.map((member) => (
              <option key={member.id} value={member.id}>
                {member.name}
              </option>
            ))}
          </FilterSelect>
        </div>
      </div>

      <div className="flex items-center justify-between px-1 text-sm">
        <span className="text-slate-500">
          {filtered.length} gasto{filtered.length === 1 ? '' : 's'}
        </span>
        <span className="font-bold tabular-nums text-slate-900">{formatEUR(filteredTotal)}</span>
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white/70 px-4 py-8 text-center">
          <p className="text-[15px] font-semibold text-slate-700">
            No hay gastos que coincidan con los filtros
          </p>
          {hasFilters && (
            <button
              type="button"
              onClick={clearFilters}
              className="mt-3 inline-flex items-center gap-1.5 rounded-xl bg-slate-100 px-3 py-2 text-sm font-semibold text-slate-700 active:bg-slate-200"
            >
              <X size={16} aria-hidden />
              Limpiar filtros
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          {groups.map((group) => (
            <section key={group.date}>
              <h3
                className="mb-1.5 px-1 text-xs font-bold uppercase tracking-wider text-slate-500"
                title={formatDateLong(group.date)}
              >
                {group.date === todayISO() ? 'Hoy' : formatDayLabel(group.date)}
              </h3>
              <div className="divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-sm">
                {group.items.map((expense) => {
                  const color = colorForId(expense.categoryId);
                  const categoryName = maps.categories.get(expense.categoryId) ?? 'Sin categoría';
                  const subcategoryName =
                    maps.subcategories.get(expense.subcategoryId) ?? 'Sin subcategoría';
                  const walletName = maps.wallets.get(expense.walletId) ?? 'Sin cartera';
                  const memberName = maps.members.get(expense.createdBy) ?? 'Desconocido';
                  return (
                    <Link
                      key={expense.id}
                      to={`/gasto/${expense.id}`}
                      className="flex items-center gap-3 px-4 py-3 transition active:bg-slate-50"
                    >
                      <span
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full"
                        style={{ backgroundColor: `${color}1f` }}
                      >
                        <span
                          className="h-2.5 w-2.5 rounded-full"
                          style={{ backgroundColor: color }}
                        />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[15px] font-semibold text-slate-900">
                          {subcategoryName}
                        </p>
                        <p className="truncate text-xs text-slate-500">
                          {categoryName} · {walletName} · {memberName}
                        </p>
                        {expense.note && (
                          <p className="truncate text-xs italic text-slate-500">“{expense.note}”</p>
                        )}
                      </div>
                      <div className="shrink-0 text-right">
                        <p className="text-[15px] font-bold tabular-nums text-slate-900">
                          {formatEUR(expense.amountCents)}
                        </p>
                        {expense._dirty === 1 && (
                          <p className="flex items-center justify-end gap-1 text-[11px] font-medium text-amber-600">
                            <CloudOff size={11} aria-hidden />
                            Pendiente
                          </p>
                        )}
                      </div>
                    </Link>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
