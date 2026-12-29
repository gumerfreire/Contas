import { useEffect, useState, useSyncExternalStore, type FormEvent, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ChevronRight,
  KeyRound,
  LogOut,
  RefreshCw,
  Smartphone,
  Tag,
  Users,
  Wallet,
} from 'lucide-react';
import { APP_VERSION } from '@cartostracker/shared';
import { ApiError, api } from '../api';
import { SyncBadge } from '../components/SyncBadge';
import { Button, Modal, SectionCard, Spinner, cx, inputClass } from '../components/ui';
import { resetLocalData } from '../db/db';
import { useCatalog, useSession, useSyncState } from '../db/hooks';
import { renameMember } from '../db/repo';
import { formatDateTime, formatRelativeTime } from '../lib/format';
import {
  getCanInstall,
  isStandalone,
  promptInstall,
  subscribeInstall,
} from '../pwa/install';
import { refreshPending, resetSyncState, syncNow } from '../sync/engine';

function InfoRow({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-1.5 text-sm">
      <span className="shrink-0 text-slate-500">{label}</span>
      <span className="min-w-0 text-right font-medium text-slate-900">{value}</span>
    </div>
  );
}

function LinkRow({ to, icon, label }: { to: string; icon: ReactNode; label: string }) {
  return (
    <Link
      to={to}
      className="-mx-2 flex items-center gap-3 rounded-xl px-2 py-2.5 text-[15px] font-medium text-slate-800 transition active:bg-slate-50"
    >
      <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-teal-50 text-teal-700">
        {icon}
      </span>
      <span className="flex-1">{label}</span>
      <ChevronRight size={18} className="text-slate-400" aria-hidden />
    </Link>
  );
}

export default function SettingsPage() {
  const session = useSession();
  const catalog = useCatalog();
  const sync = useSyncState();
  const navigate = useNavigate();
  const canInstall = useSyncExternalStore(subscribeInstall, getCanInstall, getCanInstall);
  const [standalone] = useState(() => isStandalone());

  const member = session?.member;

  /* ---------------------------------- profile --------------------------------- */
  const [name, setName] = useState('');
  const [nameMsg, setNameMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [savingName, setSavingName] = useState(false);

  useEffect(() => {
    if (member) setName(member.name);
    // Only react to the stored member changing, not to every keystroke.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [member?.id, member?.name]);

  async function handleSaveName(event: FormEvent) {
    event.preventDefault();
    if (!member || savingName) return;
    if (!name.trim()) {
      setNameMsg({ kind: 'error', text: 'El nombre es obligatorio.' });
      return;
    }
    if (name.trim() === member.name) return;
    setSavingName(true);
    setNameMsg(null);
    try {
      await renameMember(member.id, name);
      setNameMsg({ kind: 'ok', text: 'Nombre guardado. Se compartirá con el resto de dispositivos.' });
    } catch (err) {
      setNameMsg({ kind: 'error', text: err instanceof Error ? err.message : 'No se pudo guardar.' });
    } finally {
      setSavingName(false);
    }
  }

  /* ----------------------------------- install -------------------------------- */
  const [installMsg, setInstallMsg] = useState<string | null>(null);

  async function handleInstall() {
    const outcome = await promptInstall();
    if (outcome === 'accepted') {
      setInstallMsg('¡Instalada! Ya puedes abrir Cartostracker desde tu pantalla de inicio.');
    }
  }

  /* ------------------------------------- PIN ---------------------------------- */
  const [pinOpen, setPinOpen] = useState(false);
  const [currentPin, setCurrentPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [pinError, setPinError] = useState<string | null>(null);
  const [pinBusy, setPinBusy] = useState(false);
  const [pinSuccess, setPinSuccess] = useState<string | null>(null);

  function openPinModal() {
    setCurrentPin('');
    setNewPin('');
    setConfirmPin('');
    setPinError(null);
    setPinBusy(false);
    setPinSuccess(null);
    setPinOpen(true);
  }

  async function handleChangePin(event: FormEvent) {
    event.preventDefault();
    if (pinBusy || !session?.token) return;
    if (!currentPin.trim()) return setPinError('Introduce el PIN actual.');
    if (newPin.trim().length < 4) return setPinError('El PIN nuevo debe tener al menos 4 caracteres.');
    if (newPin.trim() !== confirmPin.trim()) return setPinError('Los dos PIN nuevos no coinciden.');

    setPinBusy(true);
    setPinError(null);
    try {
      await api.changePin(session.token, { currentPin: currentPin.trim(), newPin: newPin.trim() });
      setPinOpen(false);
      setPinSuccess('PIN del hogar actualizado. Los móviles ya vinculados siguen conectados.');
    } catch (err) {
      if (err instanceof ApiError) {
        setPinError(
          err.code === 'pin_incorrecto'
            ? 'El PIN actual no es correcto.'
            : err.offline
              ? 'Sin conexión con el servidor. Inténtalo cuando vuelva la conexión.'
              : err.message,
        );
      } else {
        setPinError('No se pudo cambiar el PIN.');
      }
    } finally {
      setPinBusy(false);
    }
  }

  /* ------------------------------------ logout -------------------------------- */
  const [logoutOpen, setLogoutOpen] = useState(false);
  const [logoutError, setLogoutError] = useState<string | null>(null);
  const [logoutBusy, setLogoutBusy] = useState(false);

  function openLogoutModal() {
    setLogoutError(null);
    setLogoutBusy(false);
    setLogoutOpen(true);
  }

  async function performLogout() {
    try {
      if (session?.token) await api.logout(session.token);
    } catch {
      // Best effort: the local session is removed regardless.
    }
    resetSyncState();
    await resetLocalData();
    navigate('/bienvenida', { replace: true });
  }

  async function handleLogoutSyncFirst() {
    if (logoutBusy) return;
    setLogoutBusy(true);
    setLogoutError(null);
    await syncNow();
    const left = await refreshPending();
    if (left > 0) {
      setLogoutError(
        'No se han podido sincronizar todos los cambios. Comprueba la conexión o cierra sesión de todos modos.',
      );
      setLogoutBusy(false);
      return;
    }
    await performLogout();
  }

  async function handleLogoutForce(force: boolean) {
    if (logoutBusy) return;
    setLogoutBusy(true);
    setLogoutError(null);
    if (!force) {
      const left = await refreshPending();
      if (left > 0) {
        // Changes appeared while the dialog was open: let the user decide again.
        setLogoutBusy(false);
        return;
      }
    }
    await performLogout();
  }

  if (!session || !catalog) {
    return (
      <div className="flex items-center justify-center py-24 text-slate-400">
        <Spinner size={28} />
      </div>
    );
  }

  const members = [...catalog.members].sort((a, b) => a.name.localeCompare(b.name, 'es'));
  const pending = sync.pending;

  let syncHelp: string | null = null;
  if (sync.error === 'auth') {
    syncHelp = 'Tu sesión ha caducado: vuelve a introducir el PIN del hogar para seguir sincronizando.';
  } else if (sync.error === 'offline') {
    syncHelp =
      'Sin conexión con el servidor. Puedes seguir apuntando gastos: se guardarán aquí y se enviarán solos cuando vuelva la conexión.';
  } else if (sync.error === 'server') {
    syncHelp = 'El servidor ha respondido con un error. Se reintentará automáticamente.';
  } else if (pending > 0) {
    syncHelp = 'Hay cambios guardados solo en este dispositivo. Se enviarán en cuanto sea posible.';
  }

  return (
    <div className="space-y-4">
      <header className="flex items-center justify-between">
        <h1 className="text-2xl font-extrabold tracking-tight text-slate-900">Ajustes</h1>
      </header>

      <SectionCard title="Tu perfil">
        <form onSubmit={handleSaveName} className="space-y-3">
          <label className="block">
            <span className="mb-1.5 block text-sm text-slate-600">
              Nombre con el que se guardan tus gastos en este dispositivo
            </span>
            <input
              className={inputClass}
              value={name}
              onChange={(event) => {
                setName(event.target.value);
                if (nameMsg) setNameMsg(null);
              }}
              maxLength={40}
              autoComplete="given-name"
              autoCapitalize="words"
              placeholder="Tu nombre"
            />
          </label>
          {nameMsg && (
            <p
              className={cx(
                'rounded-xl px-3 py-2 text-sm font-medium',
                nameMsg.kind === 'ok' ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-700',
              )}
            >
              {nameMsg.text}
            </p>
          )}
          <Button
            type="submit"
            variant="secondary"
            className="w-full"
            disabled={savingName || !name.trim() || name.trim() === member?.name}
          >
            {savingName ? 'Guardando…' : 'Guardar nombre'}
          </Button>
        </form>
      </SectionCard>

      <SectionCard title="Sincronización">
        <div className="mb-2">
          <SyncBadge />
        </div>
        <InfoRow
          label="Última sincronización"
          value={
            sync.lastSyncAt
              ? `${formatRelativeTime(sync.lastSyncAt)} · ${formatDateTime(sync.lastSyncAt)}`
              : 'Nunca'
          }
        />
        <InfoRow
          label="Cambios pendientes"
          value={pending === 0 ? 'Ninguno' : `${pending} sin enviar`}
        />
        {syncHelp && (
          <p className="mt-2 rounded-xl bg-amber-50 px-3 py-2 text-sm leading-relaxed text-amber-800">
            {syncHelp}
          </p>
        )}
        <Button
          variant="secondary"
          className="mt-3 w-full"
          onClick={() => void syncNow()}
          disabled={sync.syncing}
        >
          <RefreshCw size={17} className={sync.syncing ? 'animate-spin' : undefined} aria-hidden />
          {sync.syncing ? 'Sincronizando…' : 'Sincronizar ahora'}
        </Button>
      </SectionCard>

      <SectionCard title="Aplicación">
        {standalone ? (
          <p className="text-sm leading-relaxed text-slate-600">
            Cartostracker está instalada en este dispositivo y funciona sin conexión.
          </p>
        ) : (
          <>
            <p className="text-sm leading-relaxed text-slate-600">
              Instálala en tu Android para abrirla a pantalla completa y usarla sin conexión.
            </p>
            {canInstall ? (
              <Button className="mt-3 w-full" onClick={() => void handleInstall()}>
                <Smartphone size={18} aria-hidden />
                Instalar Cartostracker
              </Button>
            ) : (
              <p className="mt-2 rounded-xl bg-slate-50 px-3 py-2 text-sm leading-relaxed text-slate-600">
                En Chrome, abre el menú <span className="font-semibold">⋮</span> y elige{' '}
                <span className="font-semibold">«Instalar aplicación»</span> o{' '}
                <span className="font-semibold">«Añadir a pantalla de inicio»</span>.
              </p>
            )}
            {installMsg && (
              <p className="mt-2 rounded-xl bg-emerald-50 px-3 py-2 text-sm font-medium text-emerald-700">
                {installMsg}
              </p>
            )}
          </>
        )}
      </SectionCard>

      <SectionCard title="Hogar">
        <ul className="space-y-2">
          {members.map((item) => (
            <li key={item.id} className="flex items-center justify-between gap-3 text-[15px]">
              <span className="flex min-w-0 items-center gap-2">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-teal-50 text-sm font-bold text-teal-700">
                  {item.name.charAt(0).toLocaleUpperCase('es')}
                </span>
                <span className="truncate font-medium text-slate-800">{item.name}</span>
              </span>
              {item.id === member?.id ? (
                <span className="rounded-full bg-teal-50 px-2 py-0.5 text-xs font-semibold text-teal-700">
                  tú
                </span>
              ) : item._dirty === 1 ? (
                <span className="text-xs text-amber-600">pendiente</span>
              ) : null}
            </li>
          ))}
        </ul>
        <p className="mt-3 text-xs leading-relaxed text-slate-500">
          Los miembros se crean al entrar desde otro móvil con el PIN del hogar.
        </p>
      </SectionCard>

      <SectionCard title="Catálogo">
        <div className="divide-y divide-slate-100">
          <LinkRow
            to="/ajustes/categorias"
            icon={<Tag size={18} aria-hidden />}
            label="Categorías y subcategorías"
          />
          <LinkRow to="/ajustes/carteras" icon={<Wallet size={18} aria-hidden />} label="Carteras" />
        </div>
      </SectionCard>

      <SectionCard title="Seguridad">
        <Button variant="secondary" className="w-full" onClick={openPinModal}>
          <KeyRound size={17} aria-hidden />
          Cambiar PIN del hogar
        </Button>
        {pinSuccess && (
          <p className="mt-2 rounded-xl bg-emerald-50 px-3 py-2 text-sm font-medium text-emerald-700">
            {pinSuccess}
          </p>
        )}
        <p className="mt-2 text-xs leading-relaxed text-slate-500">
          El PIN solo se pide al vincular un móvil nuevo o si caduca la sesión de un dispositivo.
        </p>
      </SectionCard>

      <SectionCard title="Este dispositivo">
        <Button variant="danger" className="w-full" onClick={openLogoutModal}>
          <LogOut size={17} aria-hidden />
          Cerrar sesión en este dispositivo
        </Button>
        <p className="mt-2 text-xs leading-relaxed text-slate-500">
          Borra los datos guardados en este móvil. Lo que ya esté sincronizado seguirá en el
          servidor.
        </p>
      </SectionCard>

      <footer className="flex items-center justify-center gap-2 pb-2 pt-1 text-xs text-slate-400">
        <Users size={13} aria-hidden />
        Cartostracker v{APP_VERSION} · Datos en tu servidor
      </footer>

      {/* Change PIN dialog */}
      <Modal open={pinOpen} onClose={pinBusy ? () => undefined : () => setPinOpen(false)} title="Cambiar PIN del hogar" dismissible={!pinBusy}>
        <form onSubmit={handleChangePin} className="space-y-3">
          <label className="block">
            <span className="mb-1.5 block text-sm font-semibold text-slate-700">PIN actual</span>
            <input
              type="password"
              inputMode="numeric"
              autoComplete="off"
              className={inputClass}
              value={currentPin}
              onChange={(event) => setCurrentPin(event.target.value)}
            />
          </label>
          <label className="block">
            <span className="mb-1.5 block text-sm font-semibold text-slate-700">PIN nuevo</span>
            <input
              type="password"
              inputMode="numeric"
              autoComplete="off"
              className={inputClass}
              placeholder="Mínimo 4 caracteres"
              value={newPin}
              onChange={(event) => setNewPin(event.target.value)}
            />
          </label>
          <label className="block">
            <span className="mb-1.5 block text-sm font-semibold text-slate-700">Repite el PIN nuevo</span>
            <input
              type="password"
              inputMode="numeric"
              autoComplete="off"
              className={inputClass}
              value={confirmPin}
              onChange={(event) => setConfirmPin(event.target.value)}
            />
          </label>
          {pinError && (
            <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm font-medium text-red-700">
              {pinError}
            </p>
          )}
          <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
            <Button variant="secondary" onClick={() => setPinOpen(false)} disabled={pinBusy}>
              Cancelar
            </Button>
            <Button type="submit" disabled={pinBusy}>
              {pinBusy ? 'Guardando…' : 'Cambiar PIN'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Logout dialog */}
      <Modal
        open={logoutOpen}
        onClose={logoutBusy ? () => undefined : () => setLogoutOpen(false)}
        title="Cerrar sesión"
        dismissible={!logoutBusy}
      >
        <p className="text-[15px] leading-relaxed text-slate-600">
          {pending > 0
            ? `Tienes ${pending} ${pending === 1 ? 'cambio' : 'cambios'} sin sincronizar. Si cierras sesión ahora, ${pending === 1 ? 'ese cambio se perderá' : 'esos cambios se perderán'} en este dispositivo.`
            : 'Los gastos seguirán guardados en el servidor. Para volver a entrar en este móvil necesitarás tu nombre y el PIN del hogar.'}
        </p>
        {logoutError && (
          <p role="alert" className="mt-3 rounded-xl bg-red-50 px-3 py-2 text-sm font-medium text-red-700">
            {logoutError}
          </p>
        )}
        <div className="mt-5 flex flex-col gap-2">
          {pending > 0 ? (
            <>
              <Button onClick={() => void handleLogoutSyncFirst()} disabled={logoutBusy}>
                {logoutBusy ? 'Un momento…' : 'Sincronizar y cerrar sesión'}
              </Button>
              <Button variant="danger" onClick={() => void handleLogoutForce(true)} disabled={logoutBusy}>
                Cerrar sesión de todos modos
              </Button>
            </>
          ) : (
            <Button variant="danger" onClick={() => void handleLogoutForce(false)} disabled={logoutBusy}>
              {logoutBusy ? 'Un momento…' : 'Cerrar sesión'}
            </Button>
          )}
          <Button
            variant="secondary"
            onClick={() => {
              setLogoutOpen(false);
              setLogoutError(null);
            }}
            disabled={logoutBusy}
          >
            Cancelar
          </Button>
        </div>
      </Modal>
    </div>
  );
}
