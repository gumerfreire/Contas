import { useState, type FormEvent } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { ArrowLeft, Trash2 } from 'lucide-react';
import { LIMITS } from '@contas/shared';
import { Chip, byOrder, smallChipClass } from '../components/Chip';
import { Button, ConfirmDialog, Spinner, cx, inputClass } from '../components/ui';
import {
  db,
  getMeta,
  type LocalMember,
  type LocalTransfer,
  type LocalWallet,
} from '../db/db';
import { deleteTransfer, saveTransfer } from '../db/repo';
import {
  formatAmountInput,
  parseAmountToCents,
  todayISO,
  yesterdayISO,
} from '../lib/format';

interface TransferFormData {
  wallets: LocalWallet[];
  members: LocalMember[];
  lastWalletId: string | null;
  transfer: LocalTransfer | null;
}

const sectionClass = 'rounded-2xl border border-slate-200/80 bg-white p-4 shadow-sm';
const sectionTitleClass = 'text-xs font-bold uppercase tracking-wider text-slate-500';

export default function TransferFormPage() {
  const { id } = useParams<{ id: string }>();
  const data = useLiveQuery(async (): Promise<TransferFormData> => {
    const [wallets, members, lastWalletId, transfer] = await Promise.all([
      db.wallets.toArray(),
      db.members.toArray(),
      getMeta('lastWalletId'),
      id ? db.transfers.get(id) : Promise.resolve(undefined),
    ]);
    return { wallets, members, lastWalletId, transfer: transfer ?? null };
  }, [id]);

  if (data === undefined) {
    return (
      <div className="flex min-h-dvh items-center justify-center text-slate-400">
        <Spinner size={28} />
      </div>
    );
  }

  if (id && (!data.transfer || data.transfer.deletedAt)) {
    return <TransferGone />;
  }

  return <TransferForm key={id ?? 'new'} data={data} existing={data.transfer ?? undefined} />;
}

function TransferGone() {
  const navigate = useNavigate();
  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-md flex-col px-4 pb-6 pt-5">
      <header className="mb-4 flex items-center gap-2">
        <button
          type="button"
          onClick={() => navigate('/carteras')}
          aria-label="Volver"
          className="-ml-2 rounded-full p-2 text-slate-700 active:bg-slate-200"
        >
          <ArrowLeft size={22} aria-hidden />
        </button>
        <h1 className="text-xl font-bold text-slate-900">Transferencia no disponible</h1>
      </header>
      <div className="rounded-2xl border border-dashed border-slate-300 bg-white/70 px-4 py-10 text-center">
        <p className="text-[15px] font-semibold text-slate-700">Esta transferencia ya no existe</p>
        <p className="mt-1 text-sm text-slate-500">
          Puede que se haya eliminado en este u otro dispositivo.
        </p>
        <Button className="mt-4" onClick={() => navigate('/carteras')}>
          Ir a carteras
        </Button>
      </div>
    </div>
  );
}

function TransferForm({ data, existing }: { data: TransferFormData; existing?: LocalTransfer }) {
  const navigate = useNavigate();
  const location = useLocation();
  const isEdit = Boolean(existing);

  const sortedWallets = [...data.wallets].sort(byOrder);
  const activeWallets = sortedWallets.filter((wallet) => !wallet.archivedAt);

  const [initial] = useState(() => {
    if (existing) {
      return { fromId: existing.fromWalletId, toId: existing.toWalletId };
    }
    const lastWalletId = data.lastWalletId;
    const fromId =
      lastWalletId && activeWallets.some((wallet) => wallet.id === lastWalletId)
        ? lastWalletId
        : (activeWallets[0]?.id ?? '');
    const toId = activeWallets.find((wallet) => wallet.id !== fromId)?.id ?? '';
    return { fromId, toId };
  });

  const [amount, setAmount] = useState(existing ? formatAmountInput(existing.amountCents) : '');
  const [occurredOn, setOccurredOn] = useState(existing?.occurredOn ?? todayISO());
  const [note, setNote] = useState(existing?.note ?? '');
  const [fromId, setFromId] = useState(initial.fromId);
  const [toId, setToId] = useState(initial.toId);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  // Active wallets for each side, keeping the wallet already used in an existing transfer
  // selectable even if it was archived later.
  const fromOptions = sortedWallets.filter(
    (wallet) => !wallet.archivedAt || wallet.id === existing?.fromWalletId,
  );
  const toOptions = sortedWallets.filter(
    (wallet) =>
      wallet.id !== fromId && (!wallet.archivedAt || wallet.id === existing?.toWalletId),
  );

  const creatorName = existing
    ? data.members.find((member) => member.id === existing.createdBy)?.name
    : undefined;
  const editorName = existing
    ? data.members.find((member) => member.id === existing.updatedBy)?.name
    : undefined;

  function goBack() {
    if (location.key === 'default') navigate('/carteras');
    else navigate(-1);
  }

  function selectFrom(nextId: string) {
    if (nextId === fromId) return;
    setFromId(nextId);
    // The destination cannot be the same wallet as the origin.
    if (toId === nextId) setToId('');
    if (error) setError(null);
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;

    const cents = parseAmountToCents(amount);
    if (cents === null) {
      setError('Introduce un importe válido mayor que 0, por ejemplo 12,50.');
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(occurredOn)) {
      setError('Elige una fecha válida.');
      return;
    }
    if (!fromId) {
      setError('Elige la cartera de origen.');
      return;
    }
    if (!toId) {
      setError('Elige la cartera de destino.');
      return;
    }
    if (fromId === toId) {
      setError('Las carteras de origen y destino deben ser distintas.');
      return;
    }

    setBusy(true);
    setError(null);
    try {
      await saveTransfer(
        {
          amountCents: cents,
          fromWalletId: fromId,
          toWalletId: toId,
          occurredOn,
          note: note.trim() ? note.trim() : null,
        },
        existing,
      );
      goBack();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo guardar la transferencia.');
      setBusy(false);
    }
  }

  async function handleDelete() {
    if (!existing || deleting) return;
    setDeleting(true);
    try {
      await deleteTransfer(existing);
      setConfirmDelete(false);
      goBack();
    } catch (err) {
      setDeleting(false);
      setConfirmDelete(false);
      setError(err instanceof Error ? err.message : 'No se pudo eliminar la transferencia.');
    }
  }

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-md flex-col px-4 pb-6 pt-5">
      <header className="mb-4 flex items-center gap-2">
        <button
          type="button"
          onClick={goBack}
          aria-label="Volver"
          className="-ml-2 rounded-full p-2 text-slate-700 active:bg-slate-200"
        >
          <ArrowLeft size={22} aria-hidden />
        </button>
        <h1 className="flex-1 text-xl font-bold tracking-tight text-slate-900">
          {isEdit ? 'Editar transferencia' : 'Nueva transferencia'}
        </h1>
        {isEdit && (
          <button
            type="button"
            onClick={() => setConfirmDelete(true)}
            aria-label="Eliminar transferencia"
            className="rounded-full p-2 text-red-600 active:bg-red-50"
          >
            <Trash2 size={20} aria-hidden />
          </button>
        )}
      </header>

      <form onSubmit={handleSubmit} noValidate className="flex flex-1 flex-col gap-3.5">
        <section className={sectionClass}>
          <label htmlFor="amount" className={sectionTitleClass}>
            Importe
          </label>
          <div className="mt-1 flex items-center gap-2">
            <input
              id="amount"
              value={amount}
              onChange={(event) => {
                setAmount(event.target.value);
                if (error) setError(null);
              }}
              inputMode="decimal"
              autoComplete="off"
              placeholder="0,00"
              maxLength={14}
              autoFocus={!isEdit}
              className="min-w-0 flex-1 bg-transparent text-4xl font-extrabold tracking-tight text-slate-900 placeholder:text-slate-300 focus:outline-none"
            />
            <span className="text-3xl font-bold text-slate-400" aria-hidden>
              €
            </span>
          </div>
        </section>

        <section className={sectionClass}>
          <span className={sectionTitleClass}>Desde</span>
          <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label="Cartera de origen">
            {fromOptions.map((wallet) => (
              <Chip
                key={wallet.id}
                selected={fromId === wallet.id}
                onClick={() => selectFrom(wallet.id)}
              >
                {wallet.name}
                {wallet.archivedAt ? ' (archivada)' : ''}
              </Chip>
            ))}
          </div>
          {fromOptions.length === 0 && (
            <p className="mt-2 text-sm text-slate-500">
              No hay carteras activas. Crea al menos dos en Ajustes → Carteras.
            </p>
          )}
        </section>

        <section className={sectionClass}>
          <span className={sectionTitleClass}>Hacia</span>
          {!fromId ? (
            <p className="mt-2 text-sm text-slate-500">Elige primero la cartera de origen.</p>
          ) : toOptions.length === 0 ? (
            <p className="mt-2 text-sm text-slate-500">
              Necesitas otra cartera distinta para transferir. Créala en Ajustes → Carteras.
            </p>
          ) : (
            <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label="Cartera de destino">
              {toOptions.map((wallet) => (
                <Chip
                  key={wallet.id}
                  selected={toId === wallet.id}
                  onClick={() => {
                    setToId(wallet.id);
                    if (error) setError(null);
                  }}
                >
                  {wallet.name}
                  {wallet.archivedAt ? ' (archivada)' : ''}
                </Chip>
              ))}
            </div>
          )}
        </section>

        <section className={sectionClass}>
          <div className="flex items-center justify-between gap-3">
            <label htmlFor="occurredOn" className={sectionTitleClass}>
              Fecha
            </label>
            <div className="flex gap-1.5">
              <button
                type="button"
                onClick={() => setOccurredOn(todayISO())}
                className={smallChipClass(occurredOn === todayISO())}
              >
                Hoy
              </button>
              <button
                type="button"
                onClick={() => setOccurredOn(yesterdayISO())}
                className={smallChipClass(occurredOn === yesterdayISO())}
              >
                Ayer
              </button>
            </div>
          </div>
          <input
            id="occurredOn"
            type="date"
            value={occurredOn}
            onChange={(event) => setOccurredOn(event.target.value)}
            className={cx(inputClass, 'mt-2 appearance-none')}
          />
        </section>

        <section className={sectionClass}>
          <label htmlFor="note" className={sectionTitleClass}>
            Nota (opcional)
          </label>
          <textarea
            id="note"
            value={note}
            onChange={(event) => setNote(event.target.value)}
            rows={2}
            maxLength={LIMITS.noteMax}
            placeholder="Ahorro del mes, devolución de un préstamo…"
            className={cx(inputClass, 'mt-2 resize-none')}
          />
        </section>

        {isEdit && existing && (
          <p className="px-1 text-xs leading-relaxed text-slate-500">
            Creada por {creatorName ?? '—'}
            {editorName && editorName !== creatorName ? ` · Última edición de ${editorName}` : ''}
          </p>
        )}

        <div className="sticky bottom-0 z-10 -mx-4 mt-auto border-t border-slate-200/70 bg-slate-50/95 px-4 pb-6 pt-3 backdrop-blur">
          {error && (
            <p
              role="alert"
              className="mb-2 rounded-xl bg-red-50 px-3 py-2 text-sm font-medium text-red-700"
            >
              {error}
            </p>
          )}
          <Button type="submit" className="w-full" disabled={busy}>
            {busy ? 'Guardando…' : isEdit ? 'Guardar cambios' : 'Guardar transferencia'}
          </Button>
        </div>
      </form>

      <ConfirmDialog
        open={confirmDelete}
        title="Eliminar transferencia"
        message="¿Seguro que quieres eliminar esta transferencia? El saldo de las dos carteras se ajustará y la eliminación se sincronizará con el resto de dispositivos."
        confirmLabel="Eliminar"
        danger
        busy={deleting}
        onConfirm={() => void handleDelete()}
        onClose={() => setConfirmDelete(false)}
      />
    </div>
  );
}
