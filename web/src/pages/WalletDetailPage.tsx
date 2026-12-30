import { useMemo } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  ArrowDownLeft,
  ArrowDownToLine,
  ArrowUpRight,
  CloudOff,
  Receipt,
} from 'lucide-react';
import { PageHeader, SectionCard, Spinner, cx } from '../components/ui';
import { db } from '../db/db';
import {
  formatDateLong,
  formatDayLabel,
  formatEUR,
  formatSignedEUR,
  todayISO,
} from '../lib/format';
import { computeWalletBalances } from '../lib/wallets';

type EntryKind = 'expense' | 'income' | 'transfer-in' | 'transfer-out';

interface Entry {
  key: string;
  date: string;
  createdAt: string;
  kind: EntryKind;
  title: string;
  meta: string;
  note: string | null;
  signedCents: number;
  href: string;
  dirty: boolean;
}

const ENTRY_ICON: Record<EntryKind, { Icon: typeof Receipt; className: string }> = {
  expense: { Icon: Receipt, className: 'bg-amber-50 text-amber-700' },
  income: { Icon: ArrowDownToLine, className: 'bg-emerald-50 text-emerald-700' },
  'transfer-in': { Icon: ArrowDownLeft, className: 'bg-sky-50 text-sky-700' },
  'transfer-out': { Icon: ArrowUpRight, className: 'bg-sky-50 text-sky-700' },
};

function BreakdownRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="text-slate-500">{label}</dt>
      <dd className="font-semibold tabular-nums text-slate-900">{value}</dd>
    </div>
  );
}

export default function WalletDetailPage() {
  const { id } = useParams<{ id: string }>();

  const data = useLiveQuery(async () => {
    const [wallets, expenses, incomes, transfers, categories, subcategories, members] =
      await Promise.all([
        db.wallets.toArray(),
        db.expenses.toArray(),
        db.incomes.toArray(),
        db.transfers.toArray(),
        db.categories.toArray(),
        db.subcategories.toArray(),
        db.members.toArray(),
      ]);
    return { wallets, expenses, incomes, transfers, categories, subcategories, members };
  }, []);

  const view = useMemo(() => {
    if (!data || !id) return null;
    const wallet = data.wallets.find((item) => item.id === id) ?? null;
    if (!wallet) return { wallet: null } as const;

    const balances = computeWalletBalances(data.wallets, data.expenses, data.incomes, data.transfers);
    const balance = balances.get(wallet.id);
    if (!balance) return { wallet: null } as const;

    const categoryNames = new Map(data.categories.map((c) => [c.id, c.name]));
    const subcategoryNames = new Map(data.subcategories.map((s) => [s.id, s.name]));
    const memberNames = new Map(data.members.map((m) => [m.id, m.name]));
    const walletNames = new Map(data.wallets.map((w) => [w.id, w.name]));
    const memberName = (memberId: string): string => memberNames.get(memberId) ?? 'Desconocido';

    const entries: Entry[] = [];
    for (const expense of data.expenses) {
      if (expense.deletedAt || expense.walletId !== wallet.id) continue;
      entries.push({
        key: `expense-${expense.id}`,
        date: expense.spentOn,
        createdAt: expense.createdAt,
        kind: 'expense',
        title: subcategoryNames.get(expense.subcategoryId) ?? 'Sin subcategoría',
        meta: `${categoryNames.get(expense.categoryId) ?? 'Sin categoría'} · ${memberName(expense.createdBy)}`,
        note: expense.note,
        signedCents: -expense.amountCents,
        href: `/gasto/${expense.id}`,
        dirty: expense._dirty === 1,
      });
    }
    for (const income of data.incomes) {
      if (income.deletedAt || income.walletId !== wallet.id) continue;
      entries.push({
        key: `income-${income.id}`,
        date: income.occurredOn,
        createdAt: income.createdAt,
        kind: 'income',
        title: 'Ingreso',
        meta: memberName(income.createdBy),
        note: income.note,
        signedCents: income.amountCents,
        href: `/carteras/ingreso/${income.id}`,
        dirty: income._dirty === 1,
      });
    }
    for (const transfer of data.transfers) {
      if (transfer.deletedAt) continue;
      const isIncoming = transfer.toWalletId === wallet.id;
      const isOutgoing = transfer.fromWalletId === wallet.id;
      if (!isIncoming && !isOutgoing) continue;
      entries.push({
        key: `transfer-${transfer.id}`,
        date: transfer.occurredOn,
        createdAt: transfer.createdAt,
        kind: isIncoming ? 'transfer-in' : 'transfer-out',
        title: isIncoming
          ? `Transferencia de ${walletNames.get(transfer.fromWalletId) ?? 'otra cartera'}`
          : `Transferencia a ${walletNames.get(transfer.toWalletId) ?? 'otra cartera'}`,
        meta: memberName(transfer.createdBy),
        note: transfer.note,
        signedCents: isIncoming ? transfer.amountCents : -transfer.amountCents,
        href: `/carteras/transferencia/${transfer.id}`,
        dirty: transfer._dirty === 1,
      });
    }
    entries.sort(
      (a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt),
    );

    const groups: Array<{ date: string; items: Entry[] }> = [];
    for (const entry of entries) {
      const last = groups[groups.length - 1];
      if (last && last.date === entry.date) last.items.push(entry);
      else groups.push({ date: entry.date, items: [entry] });
    }
    return { wallet, balance, entries, groups } as const;
  }, [data, id]);

  if (!data || !view) {
    return (
      <div className="flex items-center justify-center py-24 text-slate-400">
        <Spinner size={28} />
      </div>
    );
  }

  if (!view.wallet) {
    return (
      <div>
        <PageHeader title="Cartera no encontrada" backTo="/carteras" />
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white/70 px-4 py-10 text-center">
          <p className="text-[15px] font-semibold text-slate-700">Esta cartera no existe</p>
          <p className="mt-1 text-sm text-slate-500">
            Puede que se haya eliminado en este u otro dispositivo.
          </p>
          <Link
            to="/carteras"
            className="mt-4 inline-flex items-center gap-2 rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white active:bg-teal-800"
          >
            Volver a carteras
          </Link>
        </div>
      </div>
    );
  }

  const { wallet, balance, entries, groups } = view;

  return (
    <div className="space-y-4">
      <PageHeader title={wallet.archivedAt ? `${wallet.name} (archivada)` : wallet.name} backTo="/carteras" />

      <section className="rounded-3xl bg-gradient-to-br from-teal-700 to-teal-600 p-5 text-white shadow-lg shadow-teal-900/10">
        <p className="text-sm font-medium text-teal-50/90">Saldo actual</p>
        <p className="mt-2 text-4xl font-extrabold tracking-tight tabular-nums">
          {formatEUR(balance.balanceCents)}
        </p>
        {wallet.archivedAt && (
          <p className="mt-2 text-xs text-teal-50/80">
            Cartera archivada: no aparece en la pestaña Carteras ni suma en el total.
          </p>
        )}
      </section>

      <SectionCard title="Desglose">
        <dl className="space-y-1.5 text-sm">
          <BreakdownRow label="Saldo inicial" value={formatEUR(balance.initialCents)} />
          <BreakdownRow label="Ingresos" value={formatSignedEUR(balance.incomeCents)} />
          <BreakdownRow label="Gastos" value={formatSignedEUR(-balance.expenseCents)} />
          <BreakdownRow
            label="Transferencias recibidas"
            value={formatSignedEUR(balance.transfersInCents)}
          />
          <BreakdownRow
            label="Transferencias enviadas"
            value={formatSignedEUR(-balance.transfersOutCents)}
          />
        </dl>
        <div className="mt-2 flex items-center justify-between border-t border-slate-100 pt-2.5 text-[15px]">
          <span className="font-bold text-slate-900">Saldo actual</span>
          <span
            className={cx(
              'font-extrabold tabular-nums',
              balance.balanceCents < 0 ? 'text-red-600' : 'text-slate-900',
            )}
          >
            {formatEUR(balance.balanceCents)}
          </span>
        </div>
      </SectionCard>

      <div className="space-y-3">
        <h2 className="px-1 text-xs font-bold uppercase tracking-wider text-slate-500">
          Movimientos
        </h2>

        {entries.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-white/70 px-4 py-8 text-center">
            <p className="text-[15px] font-semibold text-slate-700">Sin movimientos todavía</p>
            <p className="mt-1 text-sm text-slate-500">
              Aquí verás los gastos, ingresos y transferencias de esta cartera.
            </p>
          </div>
        ) : (
          groups.map((group) => (
            <section key={group.date}>
              <h3
                className="mb-1.5 px-1 text-xs font-bold uppercase tracking-wider text-slate-500"
                title={formatDateLong(group.date)}
              >
                {group.date === todayISO() ? 'Hoy' : formatDayLabel(group.date)}
              </h3>
              <div className="divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-sm">
                {group.items.map((entry) => {
                  const { Icon, className } = ENTRY_ICON[entry.kind];
                  return (
                    <Link
                      key={entry.key}
                      to={entry.href}
                      className="flex items-center gap-3 px-4 py-3 transition active:bg-slate-50"
                    >
                      <span
                        className={cx(
                          'flex h-9 w-9 shrink-0 items-center justify-center rounded-full',
                          className,
                        )}
                      >
                        <Icon size={17} aria-hidden />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[15px] font-semibold text-slate-900">
                          {entry.title}
                        </p>
                        <p className="truncate text-xs text-slate-500">{entry.meta}</p>
                        {entry.note && (
                          <p className="truncate text-xs italic text-slate-500">“{entry.note}”</p>
                        )}
                      </div>
                      <div className="shrink-0 text-right">
                        <p
                          className={cx(
                            'text-[15px] font-bold tabular-nums',
                            entry.signedCents > 0 ? 'text-emerald-600' : 'text-slate-900',
                          )}
                        >
                          {formatSignedEUR(entry.signedCents)}
                        </p>
                        {entry.dirty && (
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
          ))
        )}
      </div>
    </div>
  );
}
