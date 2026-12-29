import { useMemo, useState, type ReactNode } from 'react';
import {
  Archive,
  ArchiveRestore,
  ArrowDown,
  ArrowUp,
  Pencil,
  Plus,
} from 'lucide-react';
import { PageHeader, PromptDialog, Spinner, cx } from '../components/ui';
import { useCatalog } from '../db/hooks';
import type { LocalCategory, LocalSubcategory } from '../db/db';
import {
  addCategory,
  addSubcategory,
  renameCategory,
  renameSubcategory,
  reorderCatalog,
  setCategoryArchived,
  setSubcategoryArchived,
} from '../db/repo';
import { colorForId } from '../lib/colors';

type Orderable = { id: string; sortOrder: number; name: string };

type PromptState =
  | { kind: 'addCategory' }
  | { kind: 'renameCategory'; id: string; initial: string }
  | { kind: 'addSubcategory'; categoryId: string; categoryName: string }
  | { kind: 'renameSubcategory'; id: string; initial: string }
  | null;

function byOrder(a: Orderable, b: Orderable): number {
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

/**
 * Moves `id` by `direction` positions among the items for which `isVisible` is true,
 * swapping with the nearest visible neighbour, and persists the new order.
 */
async function moveAmongVisible<T extends Orderable>(
  all: T[],
  id: string,
  direction: -1 | 1,
  isVisible: (item: T) => boolean,
  table: 'categories' | 'subcategories' | 'wallets',
): Promise<void> {
  const sorted = [...all].sort(byOrder);
  const index = sorted.findIndex((item) => item.id === id);
  if (index < 0) return;
  let target = index + direction;
  while (target >= 0 && target < sorted.length && !isVisible(sorted[target]!)) {
    target += direction;
  }
  if (target < 0 || target >= sorted.length) return;
  const ids = sorted.map((item) => item.id);
  const a = ids[index]!;
  const b = ids[target]!;
  ids[index] = b;
  ids[target] = a;
  await reorderCatalog(table, ids);
}

export default function CategoriesPage() {
  const catalog = useCatalog();
  const [showArchived, setShowArchived] = useState(false);
  const [prompt, setPrompt] = useState<PromptState>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const promptConfig = useMemo(() => {
    if (!prompt) return null;
    switch (prompt.kind) {
      case 'addCategory':
        return {
          key: 'add-category',
          title: 'Nueva categoría',
          label: 'Nombre de la categoría',
          placeholder: 'Mascotas, Viajes…',
          initialValue: '',
          confirmLabel: 'Añadir',
        };
      case 'renameCategory':
        return {
          key: `rename-category-${prompt.id}`,
          title: 'Renombrar categoría',
          label: 'Nombre de la categoría',
          initialValue: prompt.initial,
          confirmLabel: 'Guardar',
        };
      case 'addSubcategory':
        return {
          key: `add-sub-${prompt.categoryId}`,
          title: 'Nueva subcategoría',
          label: `Subcategoría de «${prompt.categoryName}»`,
          placeholder: 'Veterinario, Gasolina…',
          initialValue: '',
          confirmLabel: 'Añadir',
        };
      case 'renameSubcategory':
        return {
          key: `rename-sub-${prompt.id}`,
          title: 'Renombrar subcategoría',
          label: 'Nombre de la subcategoría',
          initialValue: prompt.initial,
          confirmLabel: 'Guardar',
        };
    }
  }, [prompt]);

  async function handlePromptSave(value: string) {
    if (!prompt) return;
    switch (prompt.kind) {
      case 'addCategory':
        await addCategory(value);
        break;
      case 'renameCategory':
        await renameCategory(prompt.id, value);
        break;
      case 'addSubcategory':
        await addSubcategory(prompt.categoryId, value);
        break;
      case 'renameSubcategory':
        await renameSubcategory(prompt.id, value);
        break;
    }
  }

  async function run(action: () => Promise<void>) {
    setActionError(null);
    try {
      await action();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'No se pudo completar la acción.');
    }
  }

  if (!catalog) {
    return (
      <div className="flex items-center justify-center py-24 text-slate-400">
        <Spinner size={28} />
      </div>
    );
  }

  const sortedCategories = [...catalog.categories].sort(byOrder);
  const categoryVisible = (category: LocalCategory) => showArchived || !category.archivedAt;
  const visibleCategories = sortedCategories.filter(categoryVisible);
  const subVisible = (subcategory: LocalSubcategory) => showArchived || !subcategory.archivedAt;

  return (
    <div>
      <PageHeader title="Categorías" backTo="/ajustes" />

      <p className="mb-3 text-sm leading-relaxed text-slate-500">
        Las categorías archivadas dejan de aparecer al apuntar gastos, pero se conservan en los
        gastos ya apuntados. Puedes restaurarlas cuando quieras.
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
        onClick={() => setPrompt({ kind: 'addCategory' })}
        className="mb-3 flex w-full items-center justify-center gap-2 rounded-2xl border border-dashed border-teal-300 bg-teal-50/60 py-3 text-sm font-semibold text-teal-700 active:bg-teal-50"
      >
        <Plus size={18} aria-hidden />
        Nueva categoría
      </button>

      {actionError && (
        <p role="alert" className="mb-3 rounded-xl bg-red-50 px-3 py-2 text-sm font-medium text-red-700">
          {actionError}
        </p>
      )}

      <div className="space-y-3">
        {visibleCategories.map((category, categoryIndex) => {
          const color = colorForId(category.id);
          const subsAll = catalog.subcategories
            .filter((subcategory) => subcategory.categoryId === category.id)
            .sort(byOrder);
          const subsVisible = subsAll.filter(subVisible);
          const isFirstCategory = categoryIndex === 0;
          const isLastCategory = categoryIndex === visibleCategories.length - 1;

          return (
            <div
              key={category.id}
              className="overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-sm"
            >
              <div className="flex items-center gap-2 px-3 py-2.5">
                <span
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full"
                  style={{ backgroundColor: `${color}1f` }}
                >
                  <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: color }} />
                </span>
                <div className="min-w-0 flex-1">
                  <p
                    className={cx(
                      'truncate text-[15px] font-semibold',
                      category.archivedAt ? 'text-slate-400 line-through' : 'text-slate-900',
                    )}
                  >
                    {category.name}
                  </p>
                  {category.archivedAt && (
                    <p className="text-[11px] font-medium text-amber-600">Archivada</p>
                  )}
                </div>
                <IconBtn
                  label="Subir categoría"
                  disabled={isFirstCategory}
                  onClick={() =>
                    void run(() =>
                      moveAmongVisible(sortedCategories, category.id, -1, categoryVisible, 'categories'),
                    )
                  }
                >
                  <ArrowUp size={16} aria-hidden />
                </IconBtn>
                <IconBtn
                  label="Bajar categoría"
                  disabled={isLastCategory}
                  onClick={() =>
                    void run(() =>
                      moveAmongVisible(sortedCategories, category.id, 1, categoryVisible, 'categories'),
                    )
                  }
                >
                  <ArrowDown size={16} aria-hidden />
                </IconBtn>
                <IconBtn
                  label="Renombrar categoría"
                  onClick={() =>
                    setPrompt({ kind: 'renameCategory', id: category.id, initial: category.name })
                  }
                >
                  <Pencil size={16} aria-hidden />
                </IconBtn>
                <IconBtn
                  label={category.archivedAt ? 'Restaurar categoría' : 'Archivar categoría'}
                  tone={category.archivedAt ? 'default' : 'warn'}
                  onClick={() =>
                    void run(() => setCategoryArchived(category.id, !category.archivedAt))
                  }
                >
                  {category.archivedAt ? (
                    <ArchiveRestore size={16} aria-hidden />
                  ) : (
                    <Archive size={16} aria-hidden />
                  )}
                </IconBtn>
              </div>

              <div className="border-t border-slate-100 bg-slate-50/70 px-3 pb-2 pt-1.5">
                <ul>
                  {subsVisible.map((subcategory, subIndex) => (
                    <li key={subcategory.id} className="flex items-center gap-1 py-0.5">
                      <span
                        className={cx(
                          'min-w-0 flex-1 truncate pl-2 text-sm',
                          subcategory.archivedAt ? 'text-slate-400' : 'text-slate-700',
                        )}
                      >
                        <span className={subcategory.archivedAt ? 'line-through' : undefined}>
                          {subcategory.name}
                        </span>
                        {subcategory.archivedAt && (
                          <span className="ml-1.5 text-[11px] font-medium text-amber-600">
                            archivada
                          </span>
                        )}
                      </span>
                      <IconBtn
                        label="Subir subcategoría"
                        disabled={subIndex === 0}
                        onClick={() =>
                          void run(() =>
                            moveAmongVisible(subsAll, subcategory.id, -1, subVisible, 'subcategories'),
                          )
                        }
                      >
                        <ArrowUp size={15} aria-hidden />
                      </IconBtn>
                      <IconBtn
                        label="Bajar subcategoría"
                        disabled={subIndex === subsVisible.length - 1}
                        onClick={() =>
                          void run(() =>
                            moveAmongVisible(subsAll, subcategory.id, 1, subVisible, 'subcategories'),
                          )
                        }
                      >
                        <ArrowDown size={15} aria-hidden />
                      </IconBtn>
                      <IconBtn
                        label="Renombrar subcategoría"
                        onClick={() =>
                          setPrompt({
                            kind: 'renameSubcategory',
                            id: subcategory.id,
                            initial: subcategory.name,
                          })
                        }
                      >
                        <Pencil size={15} aria-hidden />
                      </IconBtn>
                      <IconBtn
                        label={
                          subcategory.archivedAt ? 'Restaurar subcategoría' : 'Archivar subcategoría'
                        }
                        tone={subcategory.archivedAt ? 'default' : 'warn'}
                        onClick={() =>
                          void run(() => setSubcategoryArchived(subcategory.id, !subcategory.archivedAt))
                        }
                      >
                        {subcategory.archivedAt ? (
                          <ArchiveRestore size={15} aria-hidden />
                        ) : (
                          <Archive size={15} aria-hidden />
                        )}
                      </IconBtn>
                    </li>
                  ))}
                  {subsVisible.length === 0 && (
                    <li className="py-1 pl-2 text-xs text-slate-400">Sin subcategorías.</li>
                  )}
                </ul>
                <button
                  type="button"
                  onClick={() =>
                    setPrompt({
                      kind: 'addSubcategory',
                      categoryId: category.id,
                      categoryName: category.name,
                    })
                  }
                  className="mt-1 inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-sm font-semibold text-teal-700 active:bg-teal-50"
                >
                  <Plus size={16} aria-hidden />
                  Añadir subcategoría
                </button>
              </div>
            </div>
          );
        })}

        {visibleCategories.length === 0 && (
          <p className="rounded-2xl border border-dashed border-slate-300 bg-white/70 px-4 py-8 text-center text-sm text-slate-500">
            No hay categorías que mostrar.
          </p>
        )}
      </div>

      {promptConfig && (
        <PromptDialog
          key={promptConfig.key}
          open
          title={promptConfig.title}
          label={promptConfig.label}
          placeholder={promptConfig.placeholder}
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
