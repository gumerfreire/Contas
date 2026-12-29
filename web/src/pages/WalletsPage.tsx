import { useMemo, useState, type ReactNode } from 'react';
import {
  Archive,
  ArchiveRestore,
  ArrowDown,
  ArrowUp,
  Pencil,
  Plus,
  Wallet,
} from 'lucide-react';
import { PageHeader, PromptDialog, Spinner, cx } from '../components/ui';
import { useCatalog } from '../db/hooks';
import type { LocalWallet } from '../db/db';
import {
  addWallet,
  renameWallet,
  reorderCatalog,
  setWalletArchived,
} from '../db/repo';

type PromptState =
  | { kind: 'add' }
  | { kind: 'rename'; id: string; initial: string }
  | null;

function byOrder(a: LocalWallet, b: LocalWallet): number {
  return a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'es');
}

function IconBtn({
  label,
  onClick,
  disabled,
  tone = 'default',
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  tone?: 'default' | 'warn';
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      disabled={disabled}
      className={cx(
        'rounded-lg p-1.5 transition active:bg-slate-200 disabled:opacity-25',
        tone === 'warn' ? 'text-amber-600' : 'text-slate-500',
      )}
    >
      {children}
    </button>
  );
}

export default function WalletsPage() {
  const catalog = useCatalog();
  const [showArchived, setShowArchived] = useState(false);
  const [prompt, setPrompt] = useState<PromptState>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const promptConfig = useMemo(() => {
    if (!prompt) return null;
    if (prompt.kind === 'add') {
      return { key: 'add-wallet', title: 'Nueva cartera', initialValue: '', confirmLabel: 'Añadir' };
    }
    return {
      key: `rename-wallet-${prompt.id}`,
      title: 'Renombrar cartera',
      initialValue: prompt.initial,
      confirmLabel: 'Guardar',
    };
  }, [prompt]);

  async function handlePromptSave(value: string) {
    if (!prompt) return;
    if (prompt.kind === 'add') await addWallet(value);
    else await renameWallet(prompt.id, value);
  }

  async function run(action: () => Promise<void>) {
    setActionError(null);
    try {
      await action();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'No se pudo completar la acción.');
    }
  }

  async function move(id: string, direction: -1 | 1) {
    if (!catalog) return;
    const sorted = [...catalog.wallets].sort(byOrder);
    const index = sorted.findIndex((wallet) => wallet.id === id);
    if (index < 0) return;
    let target = index + direction;
    while (target >= 0 && target < sorted.length && !showArchived && sorted[target]!.archivedAt) {
      target += direction;
    }
    if (target < 0 || target >= sorted.length) return;
    const ids = sorted.map((wallet) => wallet.id);
    const a = ids[index]!;
    ids[index] = ids[target]!;
    ids[target] = a;
    await run(() => reorderCatalog('wallets', ids));
  }

  if (!catalog) {
    return (
      <div className="flex items-center justify-center py-24 text-slate-400">
        <Spinner size={28} />
      </div>
    );
  }

  const sorted = [...catalog.wallets].sort(byOrder);
  const visible = sorted.filter((wallet) => showArchived || !wallet.archivedAt);

  return (
    <div>
      <PageHeader title="Carteras" backTo="/ajustes" />

      <p className="mb-3 text-sm leading-relaxed text-slate-500">
        Las carteras son etiquetas para saber con qué pagaste: efectivo, cuenta bancaria, tarjeta…
      </p>

      <div className="mb-3 flex items-center justify-between gap-3 rounded-2xl border border-slate-200/80 bg-white px-4 py-3 shadow-sm">
        <span className="text-sm font-medium text-slate-700">Mostrar archivadas</span>
        <button
          type="button"
          role="switch"
          aria-checked={showArchived}
          aria-label="Mostrar archivadas"
          onClick={() => setShowArchived((value) => !value)}
          className={cx(
            'relative h-6 w-11 shrink-0 rounded-full transition-colors',
            showArchived ? 'bg-teal-700' : 'bg-slate-300',
          )}
        >
          <span
            className={cx(
              'absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all',
              showArchived ? 'left-[22px]' : 'left-0.5',
            )}
          />
        </button>
      </div>

      <button
        type="button"
        onClick={() => setPrompt({ kind: 'add' })}
        className="mb-3 flex w-full items-center justify-center gap-2 rounded-2xl border border-dashed border-teal-300 bg-teal-50/60 py-3 text-sm font-semibold text-teal-700 active:bg-teal-50"
      >
        <Plus size={18} aria-hidden />
        Nueva cartera
      </button>

      {actionError && (
        <p role="alert" className="mb-3 rounded-xl bg-red-50 px-3 py-2 text-sm font-medium text-red-700">
          {actionError}
        </p>
      )}

      <div className="space-y-2">
        {visible.map((wallet, index) => (
          <div
            key={wallet.id}
            className="flex items-center gap-2 rounded-2xl border border-slate-200/80 bg-white px-3 py-2.5 shadow-sm"
          >
            <span
              className={cx(
                'flex h-8 w-8 shrink-0 items-center justify-center rounded-xl',
                wallet.archivedAt ? 'bg-slate-100 text-slate-400' : 'bg-teal-50 text-teal-700',
              )}
            >
              <Wallet size={17} aria-hidden />
            </span>
            <div className="min-w-0 flex-1">
              <p
                className={cx(
                  'truncate text-[15px] font-semibold',
                  wallet.archivedAt ? 'text-slate-400 line-through' : 'text-slate-900',
                )}
              >
                {wallet.name}
              </p>
              {wallet.archivedAt && (
                <p className="text-[11px] font-medium text-amber-600">Archivada</p>
              )}
            </div>
            <IconBtn label="Subir cartera" disabled={index === 0} onClick={() => void move(wallet.id, -1)}>
              <ArrowUp size={16} aria-hidden />
            </IconBtn>
            <IconBtn
              label="Bajar cartera"
              disabled={index === visible.length - 1}
              onClick={() => void move(wallet.id, 1)}
            >
              <ArrowDown size={16} aria-hidden />
            </IconBtn>
            <IconBtn
              label="Renombrar cartera"
              onClick={() => setPrompt({ kind: 'rename', id: wallet.id, initial: wallet.name })}
            >
              <Pencil size={16} aria-hidden />
            </IconBtn>
            <IconBtn
              label={wallet.archivedAt ? 'Restaurar cartera' : 'Archivar cartera'}
              tone={wallet.archivedAt ? 'default' : 'warn'}
              onClick={() => void run(() => setWalletArchived(wallet.id, !wallet.archivedAt))}
            >
              {wallet.archivedAt ? (
                <ArchiveRestore size={16} aria-hidden />
              ) : (
                <Archive size={16} aria-hidden />
              )}
            </IconBtn>
          </div>
        ))}

        {visible.length === 0 && (
          <p className="rounded-2xl border border-dashed border-slate-300 bg-white/70 px-4 py-8 text-center text-sm text-slate-500">
            No hay carteras que mostrar.
          </p>
        )}
      </div>

      {promptConfig && (
        <PromptDialog
          key={promptConfig.key}
          open
          title={promptConfig.title}
          label="Nombre de la cartera"
          placeholder="Bizum, Ahorros…"
          initialValue={promptConfig.initialValue}
          confirmLabel={promptConfig.confirmLabel}
          maxLength={40}
          onSave={handlePromptSave}
          onClose={() => setPrompt(null)}
        />
      )}
    </div>
  );
}
