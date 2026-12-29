import { Cloud, CloudOff, KeyRound, RefreshCw } from 'lucide-react';
import { useSyncState } from '../db/hooks';
import { formatRelativeTime } from '../lib/format';
import { cx } from './ui';

export function SyncBadge({
  variant = 'default',
  className,
}: {
  variant?: 'default' | 'onBrand';
  className?: string;
}) {
  const state = useSyncState();

  let Icon = Cloud;
  let label = 'Sincronizado';
  let tone = 'bg-emerald-50 text-emerald-700';
  let iconClass = '';

  if (state.error === 'auth') {
    Icon = KeyRound;
    label = 'Sesión caducada';
    tone = 'bg-amber-100 text-amber-800';
  } else if (state.syncing) {
    Icon = RefreshCw;
    label = 'Sincronizando…';
    tone = 'bg-sky-50 text-sky-700';
    iconClass = 'animate-spin';
  } else if (state.error === 'offline' || !state.online) {
    Icon = CloudOff;
    label =
      state.pending > 0
        ? `Sin conexión · ${state.pending} pendiente${state.pending === 1 ? '' : 's'}`
        : 'Sin conexión';
    tone = 'bg-amber-100 text-amber-800';
  } else if (state.pending > 0) {
    Icon = CloudOff;
    label = `${state.pending} sin sincronizar`;
    tone = 'bg-amber-100 text-amber-800';
  } else if (state.error === 'server') {
    Icon = CloudOff;
    label = 'Error al sincronizar';
    tone = 'bg-red-50 text-red-700';
  } else if (state.lastSyncAt) {
    // The compact hero badge only says "Sincronizado"; Settings/other views show the relative time.
    label =
      variant === 'onBrand'
        ? 'Sincronizado'
        : `Sincronizado ${formatRelativeTime(state.lastSyncAt)}`;
  }

  return (
    <span
      className={cx(
        'inline-flex max-w-full items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold',
        variant === 'onBrand' ? 'bg-white/15 text-white' : tone,
        className,
      )}
    >
      <Icon size={14} className={cx('shrink-0', iconClass)} aria-hidden />
      <span className="truncate">{label}</span>
    </span>
  );
}
