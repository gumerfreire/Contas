import { useEffect, useMemo, useState } from 'react';
import {
  ArrowDownRight,
  ArrowUpRight,
  Download,
  Minus,
  RotateCcw,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
} from 'recharts';
import { FilterSelect } from '../components/FilterSelect';
import { MonthNav } from '../components/MonthNav';
import { Button, SectionCard, Spinner, cx } from '../components/ui';
import type { LocalExpense } from '../db/db';
import { useCatalog, useExpenses } from '../db/hooks';
import { OTHER_COLOR, colorForId } from '../lib/colors';
import { buildMonthCsv, monthCsvFileName } from '../lib/csv';
import {
  addMonths,
  currentMonthKey,
  formatEUR,
  monthName,
  monthShort,
} from '../lib/format';
import {
  donutData,
  groupBy,
  lastMonths,
  monthlyTotals,
  sumCents,
  variationPct,
  type Slice,
} from '../lib/stats';

const LEGEND_LIMIT = 6;

interface LegendRow {
  id: string;
  name: string;
  value: number;
  pct: number;
  color: string;
  /** Same category total in the previous month. */
  prevValue: number;
}

/**
 * Builds the legend rows for the donut: the six biggest categories plus an "Otras"
 * row grouping the rest when there are more. Each row carries its previous-month total
 * for the variation indicator.
 */
function buildLegend(
  byCategory: Slice[],
  previousMonthExpenses: LocalExpense[],
): LegendRow[] {
  const prevTotals = new Map<string, number>();
  for (const expense of previousMonthExpenses) {
    prevTotals.set(expense.categoryId, (prevTotals.get(expense.categoryId) ?? 0) + expense.amountCents);
  }
  const toRow = (slice: Slice): LegendRow => ({
    id: slice.id,
    name: slice.name,
    value: slice.value,
    pct: slice.pct,
    color: colorForId(slice.id),
    prevValue: prevTotals.get(slice.id) ?? 0,
  });

  const rows = byCategory.slice(0, LEGEND_LIMIT).map(toRow);
  const restSlices = byCategory.slice(LEGEND_LIMIT);
  if (restSlices.length === 0) return rows;

  const restValue = restSlices.reduce((sum, slice) => sum + slice.value, 0);
  const restPrev = restSlices.reduce((sum, slice) => sum + (prevTotals.get(slice.id) ?? 0), 0);
  const total = byCategory.reduce((sum, slice) => sum + slice.value, 0);
  rows.push({
    id: '__rest__',
    name: `Otras (${restSlices.length} categorías)`,
    value: restValue,
    pct: total > 0 ? (restValue / total) * 100 : 0,
    color: OTHER_COLOR,
    prevValue: restPrev,
  });
  return rows;
}

function Variation({
  current,
  previous,
  prevMonthLabel,
}: {
  current: number;
  previous: number;
  prevMonthLabel: string;
}) {
  if (previous === 0) {
    return <span className="text-slate-400">Sin gastos en {prevMonthLabel}</span>;
  }
  const pct = variationPct(current, previous);
  if (pct === null) return null;
  if (Math.abs(pct) < 0.5) {
    return (
      <span className="inline-flex items-center gap-1 text-slate-500">
        <Minus size={12} aria-hidden />
        Igual que en {prevMonthLabel}
      </span>
    );
  }
  const up = pct > 0;
  const Icon = up ? ArrowUpRight : ArrowDownRight;
  return (
    <span
      className={cx(
        'inline-flex items-center gap-0.5 font-semibold',
        // Spending more than last month is flagged red; spending less is good (green).
        up ? 'text-red-600' : 'text-emerald-600',
      )}
    >
      <Icon size={13} aria-hidden />
      {up ? '+' : '−'}
      {Math.abs(Math.round(pct))} % vs {prevMonthLabel}
    </span>
  );
}

/** Filters that apply only to the "Últimos 6 meses" chart. */
function matchesFilters(
  expense: LocalExpense,
  filters: { categoryId: string; walletId: string; memberId: string },
): boolean {
  if (filters.categoryId && expense.categoryId !== filters.categoryId) return false;
  if (filters.walletId && expense.walletId !== filters.walletId) return false;
  if (filters.memberId && expense.createdBy !== filters.memberId) return false;
  return true;
}

export default function AnalysisPage() {
  const expenses = useExpenses();
  const catalog = useCatalog();
  const [month, setMonth] = useState(currentMonthKey());
  const [categoryId, setCategoryId] = useState('');
  const [walletId, setWalletId] = useState('');
  const [memberId, setMemberId] = useState('');
  const [exportedFile, setExportedFile] = useState<string | null>(null);

  // The "generated file" hint refers to a specific month.
  useEffect(() => {
    setExportedFile(null);
  }, [month]);

  const active = useMemo(() => (expenses ?? []).filter((expense) => !expense.deletedAt), [expenses]);

  const maps = useMemo(
    () => ({
      categories: new Map((catalog?.categories ?? []).map((c) => [c.id, c.name])),
      subcategories: new Map(
        (catalog?.subcategories ?? []).map((s) => [s.id, { name: s.name, categoryId: s.categoryId }]),
      ),
    }),
    [catalog],
  );

  const hasFilters = categoryId !== '' || walletId !== '' || memberId !== '';

  const view = useMemo(() => {
    // Everything about the selected month ignores the filters.
    const monthExpenses = active.filter((expense) => expense.spentOn.startsWith(month));
    const prevMonth = addMonths(month, -1);
    const prevExpenses = active.filter((expense) => expense.spentOn.startsWith(prevMonth));
    const total = sumCents(monthExpenses);

    const byCategory = groupBy(
      monthExpenses,
      (expense) => expense.categoryId,
      (id) => maps.categories.get(id) ?? 'Sin categoría',
    );
    const legendRows = buildLegend(byCategory, prevExpenses);

    const topSubcategories = groupBy(
      monthExpenses,
      (expense) => expense.subcategoryId,
      (id) => maps.subcategories.get(id)?.name ?? 'Sin subcategoría',
    )
      .slice(0, 6)
      .map((slice) => {
        const parentCategoryId = maps.subcategories.get(slice.id)?.categoryId ?? '';
        return {
          ...slice,
          categoryName: maps.categories.get(parentCategoryId) ?? 'Sin categoría',
          color: colorForId(parentCategoryId),
        };
      });

    // The 6-month chart is the only part of the page narrowed by the filters.
    const filtered = active.filter((expense) =>
      matchesFilters(expense, { categoryId, walletId, memberId }),
    );
    const months = lastMonths(month, 6);
    const trend = monthlyTotals(filtered, months).map((point) => ({
      label: monthShort(point.month),
      total: point.totalCents / 100,
      month: point.month,
    }));
    const trendExpenses = filtered.filter((expense) => months.includes(expense.spentOn.slice(0, 7)));

    return {
      monthExpenses,
      total,
      prevMonth,
      donut: donutData(byCategory, colorForId, OTHER_COLOR),
      legendRows,
      topSubcategories,
      trend,
      trendHasData: trend.some((point) => point.total > 0),
      trendCount: trendExpenses.length,
      trendTotal: sumCents(trendExpenses),
    };
  }, [active, categoryId, maps, memberId, month, walletId]);

  if (!expenses || !catalog) {
    return (
      <div className="flex items-center justify-center py-24 text-slate-400">
        <Spinner size={28} />
      </div>
    );
  }

  // Active catalog items, plus the selected one if it was archived meanwhile.
  const categoryOptions = [...catalog.categories]
    .filter((category) => !category.archivedAt || category.id === categoryId)
    .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'es'));
  const walletOptions = [...catalog.wallets]
    .filter((wallet) => !wallet.archivedAt || wallet.id === walletId)
    .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'es'));
  const memberOptions = [...catalog.members].sort((a, b) => a.name.localeCompare(b.name, 'es'));

  const prevMonthLabel = monthName(view.prevMonth);
  const hasMonthData = view.monthExpenses.length > 0;

  function clearFilters() {
    setCategoryId('');
    setWalletId('');
    setMemberId('');
  }

  /** Downloads the whole selected month (the filters only affect the 6-month chart). */
  const handleExport = (): void => {
    const fileName = monthCsvFileName(month);
    const blob = new Blob([buildMonthCsv(view.monthExpenses, catalog)], {
      type: 'text/csv;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 2000);
    setExportedFile(fileName);
  };

  return (
    <div className="space-y-4">
      <header className="flex items-center justify-between">
        <h1 className="text-2xl font-extrabold tracking-tight text-slate-900">Análisis</h1>
      </header>

      <div className="rounded-2xl border border-slate-200/80 bg-white px-2 py-1 shadow-sm">
        <MonthNav month={month} onChange={setMonth} />
      </div>

      {hasMonthData ? (
        <>
          <SectionCard title="Por categoría">
            <div className="relative mx-auto h-56 w-full max-w-[260px]">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={view.donut}
                    dataKey="value"
                    nameKey="name"
                    innerRadius="64%"
                    outerRadius="94%"
                    paddingAngle={2}
                    stroke="none"
                    isAnimationActive={false}
                  >
                    {view.donut.map((entry) => (
                      <Cell key={entry.name} fill={entry.color} />
                    ))}
                  </Pie>
                  <Tooltip formatter={(value) => formatEUR(Number(value))} />
                </PieChart>
              </ResponsiveContainer>
              <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Total
                </span>
                <span className="text-lg font-extrabold tabular-nums text-slate-900">
                  {formatEUR(view.total)}
                </span>
              </div>
            </div>

            <ul className="mt-3 space-y-2.5">
              {view.legendRows.map((row) => (
                <li key={row.id} className="flex items-start gap-2.5 text-sm">
                  <span
                    className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full"
                    style={{ backgroundColor: row.color }}
                  />
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium text-slate-700">{row.name}</p>
                    <p className="text-[11px] leading-4">
                      <Variation
                        current={row.value}
                        previous={row.prevValue}
                        prevMonthLabel={prevMonthLabel}
                      />
                    </p>
                  </div>
                  <span className="mt-0.5 shrink-0 text-xs tabular-nums text-slate-400">
                    {Math.round(row.pct)} %
                  </span>
                  <span className="mt-0.5 w-20 shrink-0 text-right font-semibold tabular-nums text-slate-900">
                    {formatEUR(row.value)}
                  </span>
                </li>
              ))}
            </ul>
          </SectionCard>

          <SectionCard title="Top subcategorías">
            <ul className="space-y-3.5">
              {view.topSubcategories.map((item) => (
                <li key={item.id}>
                  <div className="mb-1 flex items-end justify-between gap-3">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-slate-800">{item.name}</p>
                      <p className="truncate text-[11px] text-slate-400">{item.categoryName}</p>
                    </div>
                    <div className="shrink-0 text-right leading-tight">
                      <p className="text-sm font-bold tabular-nums text-slate-900">
                        {formatEUR(item.value)}
                      </p>
                      <p className="text-[11px] tabular-nums text-slate-400">
                        {Math.round(item.pct)} %
                      </p>
                    </div>
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-slate-100">
                    <div
                      className="h-full rounded-full"
                      style={{
                        width: `${Math.max(item.pct, 3)}%`,
                        backgroundColor: item.color,
                      }}
                    />
                  </div>
                </li>
              ))}
            </ul>
          </SectionCard>
        </>
      ) : (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white/70 px-4 py-8 text-center">
          <p className="text-[15px] font-semibold text-slate-700">
            No hay gastos en {monthName(month)}
          </p>
          <p className="mt-1 text-sm text-slate-500">
            Apunta algún gasto en este mes y aquí verás el desglose por categoría y las
            principales subcategorías.
          </p>
        </div>
      )}

      <SectionCard title="Últimos 6 meses">
        <div className="space-y-3">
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

          <div className="flex items-center justify-between gap-2 px-1 text-sm">
            <span className="min-w-0 truncate text-slate-500">
              {view.trendCount} gasto{view.trendCount === 1 ? '' : 's'} ·{' '}
              <span className="font-semibold text-slate-800">{formatEUR(view.trendTotal)}</span> en
              los últimos 6 meses
            </span>
            {hasFilters && (
              <button
                type="button"
                onClick={clearFilters}
                className="inline-flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-teal-700 active:bg-teal-50"
              >
                <RotateCcw size={13} aria-hidden />
                Limpiar filtros
              </button>
            )}
          </div>

          {view.trendHasData ? (
            <div className="h-48 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={view.trend} margin={{ top: 8, right: 0, left: 0, bottom: 0 }}>
                  <XAxis
                    dataKey="label"
                    tickLine={false}
                    axisLine={false}
                    tick={{ fontSize: 11, fill: '#64748b' }}
                  />
                  <Tooltip
                    cursor={{ fill: 'rgba(15, 118, 110, 0.06)' }}
                    formatter={(value) => formatEUR(Math.round(Number(value) * 100))}
                  />
                  <Bar dataKey="total" name="Gasto" radius={[6, 6, 0, 0]} isAnimationActive={false}>
                    {view.trend.map((point) => (
                      <Cell
                        key={point.month}
                        fill={point.month === month ? '#0f766e' : '#99f6e4'}
                      />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <p className="py-6 text-center text-sm text-slate-500">
              Sin gastos en los últimos 6 meses{hasFilters ? ' con estos filtros' : ''}.
            </p>
          )}
        </div>
      </SectionCard>

      <SectionCard title="Exportar">
        <p className="text-sm leading-relaxed text-slate-600">
          {hasMonthData ? (
            <>
              Descarga un archivo CSV con{' '}
              {view.monthExpenses.length === 1
                ? 'el gasto'
                : `los ${view.monthExpenses.length} gastos`}{' '}
              de {monthName(month)}, listo para abrir en Excel, Calc o Google Sheets.
            </>
          ) : (
            <>No hay gastos que exportar en {monthName(month)}.</>
          )}
        </p>
        <Button className="mt-3 w-full" onClick={handleExport} disabled={!hasMonthData}>
          <Download size={18} aria-hidden />
          Exportar CSV de {monthName(month)}
        </Button>
        {exportedFile && (
          <p className="mt-2 text-xs font-medium text-emerald-700" role="status">
            Archivo generado: {exportedFile}
          </p>
        )}
      </SectionCard>
    </div>
  );
}
