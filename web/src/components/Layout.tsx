import { NavLink, Outlet, Link } from 'react-router-dom';
import { ChartColumn, House, Plus, Settings, Wallet } from 'lucide-react';
import { cx } from './ui';

const tabs = [
  { to: '/', label: 'Resumen', icon: House, end: true },
  { to: '/carteras', label: 'Carteras', icon: Wallet, end: false },
  { to: '/analisis', label: 'Análisis', icon: ChartColumn, end: false },
  { to: '/ajustes', label: 'Ajustes', icon: Settings, end: false },
];

export function AppLayout() {
  return (
    <div className="min-h-dvh">
      <main className="mx-auto w-full max-w-md px-4 pb-40 pt-5">
        <Outlet />
      </main>

      {/* Floating "new expense" button, aligned with the content column */}
      <div className="pointer-events-none fixed inset-x-0 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-30">
        <div className="mx-auto flex w-full max-w-md justify-end px-4">
          <Link
            to="/gasto/nuevo"
            aria-label="Nuevo gasto"
            className="pointer-events-auto flex h-14 w-14 items-center justify-center rounded-full bg-teal-700 text-white shadow-lg shadow-teal-900/30 transition active:scale-95 active:bg-teal-800"
          >
            <Plus size={28} strokeWidth={2.5} aria-hidden />
          </Link>
        </div>
      </div>

      <nav className="fixed inset-x-0 bottom-0 z-30 border-t border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto grid w-full max-w-md grid-cols-4 px-2 pb-[env(safe-area-inset-bottom)]">
          {tabs.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) =>
                cx(
                  'flex flex-col items-center gap-0.5 rounded-xl py-2.5 text-[11px] font-semibold transition',
                  isActive ? 'text-teal-700' : 'text-slate-500 active:text-slate-700',
                )
              }
            >
              {({ isActive }) => (
                <>
                  <Icon size={22} strokeWidth={isActive ? 2.4 : 2} aria-hidden />
                  {label}
                </>
              )}
            </NavLink>
          ))}
        </div>
      </nav>
    </div>
  );
}
