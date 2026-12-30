import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeftRight, ChevronRight, Plus, SlidersHorizontal, Wallet } from 'lucide-react';
import { SyncBadge } from '../components/SyncBadge';
import { Spinner, cx } from '../components/ui';
import { useWalletData } from '../db/hooks';
import { formatEUR } from '../lib/format';
import { computeWalletBalances, totalActiveBalance, walletOrder } from '../lib/wallets';

const actionClass =
  'flex items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-3 py-3 text-[15px] font-semibold text-slate-800 shadow-sm transition active:scale-[0.99] active:bg-slate-100';

export default function WalletsTabPage() {
  const data = useWalletData();

  const view = useMemo(() => {
    if (!data) return null;
    const balances = computeWalletBalances(data.wallets, data.expenses, data.incomes, data.transfers);
    const active = data.wallets.filter((wallet) => !wallet.archivedAt).sort(walletOrder);
    return { active, balances, total: totalActiveBalance(data.wallets, balances) };
  }, [data]);

  if (!data || !view) {
    return (
      <div className="flex items-center justify-center py-24 text-slate-400">
        <Spinner size={28} />
      </div>
    );
  }

  const { active, balances, total } = view;

  return (
    <div className="space-y-4">
      <header className="flex items-center justify-between">
        <h1 className="text-2xl font-extrabold tracking-tight text-slate-900">Carteras</h1>
      </header>

      <section className="rounded-3xl bg-gradient-to-br from-teal-700 to-teal-600 p-5 text-white shadow-lg shadow-teal-900/10">
        <div className="flex items-start justify-between gap-3">
          <p className="text-sm font-medium text-teal-50/90">Total en carteras</p>
          <SyncBadge variant="onBrand" />
        </div>
        <p className="mt-2 text-4xl font-extrabold tracking-tight tabular-nums">{formatEUR(total)}</p>
        <p className="mt-2 text-sm text-teal-50/90">
          {active.length} cartera{active.length === 1 ? '' : 's'} activa{active.length === 1 ? '' : 's'}
        </p>
      </section>

      {/* Money in / between wallets is not an everyday action, so it gets explicit buttons
          instead of the floating "+" (which stays reserved for expenses). */}
      <div className="grid grid-cols-2 gap-2">
        <Link to="/carteras/ingreso/nuevo" className={actionClass}>
          <Plus size={18} aria-hidden />
          Añadir ingreso
        </Link>
        <Link to="/carteras/transferencia/nueva" className={actionClass}>
          <ArrowLeftRight size={18} aria-hidden />
          Transferir
        </Link>
      </div>

      {active.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white/70 px-4 py-8 text-center">
          <p className="text-[15px] font-semibold text-slate-700">No hay carteras activas</p>
          <p className="mt-1 text-sm text-slate-500">
            Crea una cartera para repartir tus gastos, ingresos y transferencias.
          </p>
          <Link
            to="/ajustes/carteras"
            className="mt-4 inline-flex items-center gap-2 rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white active:bg-teal-800"
          >
            Gestionar carteras
          </Link>
        </div>
      ) : (
        <div className="divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-sm">
          {active.map((wallet) => {
            const balance = balances.get(wallet.id)?.balanceCents ?? 0;
            return (
              <Link
                key={wallet.id}
                to={`/carteras/${wallet.id}`}
                className="flex items-center gap-3 px-4 py-3.5 transition active:bg-slate-50"
              >
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-teal-50 text-teal-700">
                  <Wallet size={20} aria-hidden />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[15px] font-semibold text-slate-900">{wallet.name}</p>
                  {wallet.initialBalanceCents !== 0 && (
                    <p className="truncate text-xs text-slate-500">
                      Saldo inicial {formatEUR(wallet.initialBalanceCents)}
                    </p>
                  )}
                </div>
                <p
                  className={cx(
                    'shrink-0 text-[17px] font-bold tabular-nums',
                    balance < 0 ? 'text-red-600' : 'text-slate-900',
                  )}
                >
                  {formatEUR(balance)}
                </p>
                <ChevronRight size={18} className="shrink-0 text-slate-300" aria-hidden />
              </Link>
            );
          })}
        </div>
      )}

      <Link
        to="/ajustes/carteras"
        className="flex items-center gap-3 rounded-2xl border border-slate-200/80 bg-white px-4 py-3 text-sm font-medium text-slate-700 shadow-sm transition active:bg-slate-50"
      >
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-600">
          <SlidersHorizontal size={16} aria-hidden />
        </span>
        <span className="min-w-0 flex-1">
          Gestionar carteras
          <span className="block text-xs font-normal text-slate-500">
            Nombre, saldo inicial, orden y archivar
          </span>
        </span>
        <ChevronRight size={18} className="shrink-0 text-slate-400" aria-hidden />
      </Link>
    </div>
  );
}
