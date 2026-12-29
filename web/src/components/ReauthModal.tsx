import { useEffect, useState, type FormEvent } from 'react';
import { ApiError, api } from '../api';
import { useSession, useSyncState } from '../db/hooks';
import { storeSession } from '../db/repo';
import { clearAuthErrorAndSync } from '../sync/engine';
import { Button, Modal, inputClass } from './ui';

/**
 * Shown when the server rejects the cached token (401). Until the PIN is entered again the
 * app keeps working offline with local data; pending changes stay queued on the device.
 */
export function ReauthModal() {
  const session = useSession();
  const sync = useSyncState();
  const open = Boolean(session?.token) && sync.error === 'auth';
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setPin('');
      setError(null);
      setBusy(false);
    }
  }, [open]);

  if (!open) return null;

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const name = session?.member?.name;
    if (!name) {
      setError('No se ha encontrado tu perfil en este dispositivo.');
      return;
    }
    if (pin.trim().length < 4) {
      setError('Introduce el PIN del hogar.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const auth = await api.join({ name, pin: pin.trim() });
      await storeSession(auth);
      clearAuthErrorAndSync();
    } catch (err) {
      if (err instanceof ApiError) {
        setError(
          err.code === 'pin_incorrecto'
            ? 'PIN incorrecto.'
            : err.offline
              ? 'Sin conexión con el servidor. Inténtalo cuando vuelva la conexión.'
              : err.message,
        );
      } else {
        setError('No se pudo reconectar. Inténtalo de nuevo.');
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={() => undefined} title="Vuelve a introducir el PIN" dismissible={false}>
      <p className="text-sm leading-relaxed text-slate-600">
        Tu sesión ha caducado. Escribe el PIN del hogar para seguir sincronizando. Tus cambios
        pendientes siguen guardados en este dispositivo.
      </p>
      <form onSubmit={handleSubmit} className="mt-4 space-y-3">
        <input
          type="password"
          inputMode="numeric"
          autoComplete="off"
          className={inputClass}
          placeholder="PIN del hogar"
          value={pin}
          onChange={(event) => setPin(event.target.value)}
          autoFocus
        />
        {error && <p className="text-sm font-medium text-red-600">{error}</p>}
        <Button type="submit" className="w-full" disabled={busy}>
          {busy ? 'Comprobando…' : 'Reconectar'}
        </Button>
      </form>
    </Modal>
  );
}
