import { useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { ArrowLeft, Trash2 } from 'lucide-react';
import { LIMITS } from '@cartostracker/shared';
import { Button, ConfirmDialog, Spinner, cx, inputClass } from '../components/ui';
import {
  db,
  getMeta,
  type LocalCategory,
  type LocalExpense,
  type LocalMember,
  type LocalSubcategory,
  type LocalWallet,
} from '../db/db';
import { deleteExpense, saveExpense } from '../db/repo';
import {
  formatAmountInput,
  parseAmountToCents,
  todayISO,
  yesterdayISO,
} from '../lib/format';

interface FormData {
  categories: LocalCategory[];
  subcategories: LocalSubcategory[];
  wallets: LocalWallet[];
  members: LocalMember[];
  expense: LocalExpense | null;
  lastCategoryId: string | null;
  lastSubcategoryId: string | null;
  lastWalletId: string | null;
}

const sectionClass = 'rounded-2xl border border-slate-200/80 bg-white p-4 shadow-sm';
const sectionTitleClass = 'text-xs font-bold uppercase tracking-wider text-slate-500';

function Chip({
  selected,
  onClick,
  children,
}: {
  selected: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={selected}
      className={cx(
        'rounded-xl border px-3 py-2 text-sm font-semibold transition active:scale-[0.97]',
        selected
          ? 'border-teal-700 bg-teal-700 text-white shadow-sm'
          : 'border-slate-200 bg-slate-50 text-slate-700 active:bg-slate-100',
      )}
    >
      {children}
    </button>
  );
}

function smallChipClass(selected: boolean): string {
  return cx(
    'rounded-lg px-2.5 py-1 text-xs font-semibold transition',
    selected ? 'bg-teal-700 text-white' : 'bg-slate-100 text-slate-600 active:bg-slate-200',
  );
}

function byOrder(a: { sortOrder: number; name: string }, b: { sortOrder: number; name: string }): number {
  return a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'es');
}

export default function ExpenseFormPage() {
  const { id } = useParams<{ id: string }>();
  const data = useLiveQuery(async (): Promise<FormData> => {
    const [categories, subcategories, wallets, members, lastCategoryId, lastSubcategoryId, lastWalletId, expense] =
      await Promise.all([
        db.categories.toArray(),
        db.subcategories.toArray(),
        db.wallets.toArray(),
        db.members.toArray(),
        getMeta('lastCategoryId'),
        getMeta('lastSubcategoryId'),
        getMeta('lastWalletId'),
        id ? db.expenses.get(id) : Promise.resolve(undefined),
      ]);
    return {
      categories,
      subcategories,
      wallets,
      members,
      expense: expense ?? null,
      lastCategoryId,
      lastSubcategoryId,
      lastWalletId,
    };
  }, [id]);

  if (data === undefined) {
    return (
      <div className="flex min-h-dvh items-center justify-center text-slate-400">
        <Spinner size={28} />
      </div>
    );
  }

  if (id && (!data.expense || data.expense.deletedAt)) {
    return <ExpenseGone />;
  }

  return <ExpenseForm key={id ?? 'new'} data={data} existing={data.expense ?? undefined} />;
}

function ExpenseGone() {
  const navigate = useNavigate();
  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-md flex-col px-4 pb-6 pt-5">
      <header className="mb-4 flex items-center gap-2">
        <button
          type="button"
          onClick={() => navigate('/')}
          aria-label="Volver"
          className="-ml-2 rounded-full p-2 text-slate-700 active:bg-slate-200"
        >
          <ArrowLeft size={22} aria-hidden />
        </button>
        <h1 className="text-xl font-bold text-slate-900">Gasto no disponible</h1>
      </header>
      <div className="rounded-2xl border border-dashed border-slate-300 bg-white/70 px-4 py-10 text-center">
        <p className="text-[15px] font-semibold text-slate-700">Este gasto ya no existe</p>
        <p className="mt-1 text-sm text-slate-500">
          Puede que se haya eliminado en este u otro dispositivo.
        </p>
        <Button className="mt-4" onClick={() => navigate('/')}>
          Ir al resumen
        </Button>
      </div>
    </div>
  );
}

function ExpenseForm({ data, existing }: { data: FormData; existing?: LocalExpense }) {
  const navigate = useNavigate();
  const location = useLocation();
  const isEdit = Boolean(existing);

  const sortedCategories = useMemo(
    () => [...data.categories].sort(byOrder),
    [data.categories],
  );
  const sortedWallets = useMemo(() => [...data.wallets].sort(byOrder), [data.wallets]);

  const [initial] = useState(() => {
    if (existing) {
      return {
        categoryId: existing.categoryId,
        subcategoryId: existing.subcategoryId,
        walletId: existing.walletId,
      };
    }
    const lastCategoryId = data.lastCategoryId;
    const categoryId =
      lastCategoryId &&
      sortedCategories.some((category) => category.id === lastCategoryId && !category.archivedAt)
        ? lastCategoryId
        : '';
    const subcategoryId =
      categoryId &&
      data.lastSubcategoryId &&
      data.subcategories.some(
        (subcategory) =>
          subcategory.id === data.lastSubcategoryId &&
          subcategory.categoryId === categoryId &&
          !subcategory.archivedAt,
      )
        ? data.lastSubcategoryId
        : '';
    const walletId =
      data.lastWalletId &&
      sortedWallets.some((wallet) => wallet.id === data.lastWalletId && !wallet.archivedAt)
        ? data.lastWalletId
        : (sortedWallets.find((wallet) => !wallet.archivedAt)?.id ?? '');
    return { categoryId, subcategoryId, walletId };
  });

  const [amount, setAmount] = useState(existing ? formatAmountInput(existing.amountCents) : '');
  const [spentOn, setSpentOn] = useState(existing?.spentOn ?? todayISO());
  const [note, setNote] = useState(existing?.note ?? '');
  const [categoryId, setCategoryId] = useState(initial.categoryId);
  const [subcategoryId, setSubcategoryId] = useState(initial.subcategoryId);
  const [walletId, setWalletId] = useState(initial.walletId);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const visibleCategories = sortedCategories.filter(
    (category) => !category.archivedAt || category.id === existing?.categoryId,
  );
  const visibleSubcategories = useMemo(
    () =>
      data.subcategories
        .filter(
          (subcategory) =>
            subcategory.categoryId === categoryId &&
            (!subcategory.archivedAt || subcategory.id === existing?.subcategoryId),
        )
        .sort(byOrder),
    [categoryId, data.subcategories, existing?.subcategoryId],
  );
  const visibleWallets = sortedWallets.filter(
    (wallet) => !wallet.archivedAt || wallet.id === existing?.walletId,
  );

  const creatorName = existing
    ? data.members.find((member) => member.id === existing.createdBy)?.name
    : undefined;
  const editorName = existing
    ? data.members.find((member) => member.id === existing.updatedBy)?.name
    : undefined;

  function goBack() {
    if (location.key === 'default') navigate('/');
    else navigate(-1);
  }

  function selectCategory(nextId: string) {
    if (nextId === categoryId) return;
    setCategoryId(nextId);
    setSubcategoryId('');
    setError(null);
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;

    const cents = parseAmountToCents(amount);
    if (cents === null) {
      setError('Introduce un importe válido mayor que 0, por ejemplo 12,50.');
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(spentOn)) {
      setError('Elige una fecha válida.');
      return;
    }
    if (!categoryId) {
      setError('Elige una categoría.');
      return;
    }
    if (!subcategoryId) {
      setError('Elige una subcategoría.');
      return;
    }
    const subcategory = data.subcategories.find((item) => item.id === subcategoryId);
    if (!subcategory || subcategory.categoryId !== categoryId) {
      setError('Elige una subcategoría de la categoría seleccionada.');
      return;
    }
    if (!walletId) {
      setError('Elige una cartera.');
      return;
    }

    setBusy(true);
    setError(null);
    try {
      await saveExpense(
        {
          amountCents: cents,
          categoryId,
          subcategoryId,
          walletId,
          spentOn,
          note: note.trim() ? note.trim() : null,
        },
        existing,
      );
      goBack();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo guardar el gasto.');
      setBusy(false);
    }
  }

  async function handleDelete() {
    if (!existing || deleting) return;
    setDeleting(true);
    try {
      await deleteExpense(existing);
      setConfirmDelete(false);
      goBack();
    } catch (err) {
      setDeleting(false);
      setConfirmDelete(false);
      setError(err instanceof Error ? err.message : 'No se pudo eliminar el gasto.');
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
          {isEdit ? 'Editar gasto' : 'Nuevo gasto'}
        </h1>
        {isEdit && (
          <button
            type="button"
            onClick={() => setConfirmDelete(true)}
            aria-label="Eliminar gasto"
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
          <div className="flex items-center justify-between gap-3">
            <label htmlFor="spentOn" className={sectionTitleClass}>
              Fecha
            </label>
            <div className="flex gap-1.5">
              <button
                type="button"
                onClick={() => setSpentOn(todayISO())}
                className={smallChipClass(spentOn === todayISO())}
              >
                Hoy
              </button>
              <button
                type="button"
                onClick={() => setSpentOn(yesterdayISO())}
                className={smallChipClass(spentOn === yesterdayISO())}
              >
                Ayer
              </button>
            </div>
          </div>
          <input
            id="spentOn"
            type="date"
            value={spentOn}
            onChange={(event) => setSpentOn(event.target.value)}
            className={cx(inputClass, 'mt-2 appearance-none')}
          />
        </section>

        <section className={sectionClass}>
          <span className={sectionTitleClass}>Categoría</span>
          <div className="mt-2 flex flex-wrap gap-2">
            {visibleCategories.map((category) => (
              <Chip
                key={category.id}
                selected={categoryId === category.id}
                onClick={() => selectCategory(category.id)}
              >
                {category.name}
                {category.archivedAt ? ' (archivada)' : ''}
              </Chip>
            ))}
          </div>
          {visibleCategories.length === 0 && (
            <p className="mt-2 text-sm text-slate-500">
              No hay categorías activas. Crea una en Ajustes → Categorías.
            </p>
          )}
        </section>

        <section className={sectionClass}>
          <span className={sectionTitleClass}>Subcategoría</span>
          {!categoryId ? (
            <p className="mt-2 text-sm text-slate-500">Elige primero una categoría.</p>
          ) : visibleSubcategories.length === 0 ? (
            <p className="mt-2 text-sm text-slate-500">
              Esta categoría no tiene subcategorías activas. Añade una en Ajustes → Categorías.
            </p>
          ) : (
            <div className="mt-2 flex flex-wrap gap-2">
              {visibleSubcategories.map((subcategory) => (
                <Chip
                  key={subcategory.id}
                  selected={subcategoryId === subcategory.id}
                  onClick={() => {
                    setSubcategoryId(subcategory.id);
                    if (error) setError(null);
                  }}
                >
                  {subcategory.name}
                  {subcategory.archivedAt ? ' (archivada)' : ''}
                </Chip>
              ))}
            </div>
          )}
        </section>

        <section className={sectionClass}>
          <span className={sectionTitleClass}>Cartera</span>
          <div className="mt-2 flex flex-wrap gap-2">
            {visibleWallets.map((wallet) => (
              <Chip
                key={wallet.id}
                selected={walletId === wallet.id}
                onClick={() => {
                  setWalletId(wallet.id);
                  if (error) setError(null);
                }}
              >
                {wallet.name}
                {wallet.archivedAt ? ' (archivada)' : ''}
              </Chip>
            ))}
          </div>
          {visibleWallets.length === 0 && (
            <p className="mt-2 text-sm text-slate-500">
              No hay carteras activas. Crea una en Ajustes → Carteras.
            </p>
          )}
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
            placeholder="Cena con amigos, regalo para…"
            className={cx(inputClass, 'mt-2 resize-none')}
          />
        </section>

        {isEdit && existing && (
          <p className="px-1 text-xs leading-relaxed text-slate-500">
            Creado por {creatorName ?? '—'}
            {editorName && editorName !== creatorName ? ` · Última edición de ${editorName}` : ''}
            {existing.updatedBy !== existing.createdBy && !editorName ? ' · Editado' : ''}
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
            {busy ? 'Guardando…' : isEdit ? 'Guardar cambios' : 'Guardar gasto'}
          </Button>
        </div>
      </form>

      <ConfirmDialog
        open={confirmDelete}
        title="Eliminar gasto"
        message="¿Seguro que quieres eliminar este gasto? La eliminación se sincronizará con el resto de dispositivos."
        confirmLabel="Eliminar"
        danger
        busy={deleting}
        onConfirm={() => void handleDelete()}
        onClose={() => setConfirmDelete(false)}
      />
    </div>
  );
}
