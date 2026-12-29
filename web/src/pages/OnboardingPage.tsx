import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { RefreshCw, Wallet } from 'lucide-react';
import { ApiError, api } from '../api';
import { Button, Spinner, inputClass } from '../components/ui';
import { storeSession } from '../db/repo';
import { syncNow } from '../sync/engine';

type Mode = 'checking' | 'create' | 'join' | 'unreachable';

function describeAuthError(err: unknown): string {
  if (err instanceof ApiError) {
    switch (err.code) {
      case 'pin_incorrecto':
        return 'PIN incorrecto. Inténtalo de nuevo.';
      case 'demasiados_intentos':
        return 'Demasiados intentos fallidos. Espera unos minutos e inténtalo de nuevo.';
      case 'ya_configurado':
        return 'El hogar ya está configurado. Entra con tu nombre y el PIN.';
      case 'sin_conexion':
        return 'No se puede conectar con el servidor. Comprueba la conexión e inténtalo de nuevo.';
      default:
        return err.message;
    }
  }
  return 'Ha ocurrido un error. Inténtalo de nuevo.';
}

export default function OnboardingPage() {
  const [mode, setMode] = useState<Mode>('checking');
  const [name, setName] = useState('');
  const [pin, setPin] = useState('');
  const [pin2, setPin2] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const checkServer = useCallback(async () => {
    setMode('checking');
    setError(null);
    try {
      const status = await api.status();
      setMode(status.configured ? 'join' : 'create');
    } catch {
      setMode('unreachable');
    }
  }, []);

  useEffect(() => {
    void checkServer();
  }, [checkServer]);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const trimmedName = name.trim();
    const trimmedPin = pin.trim();
    if (!trimmedName) {
      setError('Escribe tu nombre.');
      return;
    }
    if (trimmedPin.length < 4) {
      setError('El PIN debe tener al menos 4 caracteres.');
      return;
    }
    if (mode === 'create' && trimmedPin !== pin2.trim()) {
      setError('Los dos PIN no coinciden.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const auth =
        mode === 'create'
          ? await api.setup({ name: trimmedName, pin: trimmedPin })
          : await api.join({ name: trimmedName, pin: trimmedPin });
      await storeSession(auth);
      // The session guard switches to the app now; sync runs in the background.
      void syncNow();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'ya_configurado') {
        setMode('join');
        setPin('');
        setPin2('');
      }
      setError(describeAuthError(err));
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-dvh flex-col items-center justify-center bg-gradient-to-b from-teal-50 via-slate-50 to-slate-50 px-5 py-10">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex flex-col items-center text-center">
          <div className="flex h-16 w-16 items-center justify-center rounded-3xl bg-teal-700 text-white shadow-lg shadow-teal-900/20">
            <Wallet size={34} aria-hidden />
          </div>
          <h1 className="mt-4 text-2xl font-extrabold tracking-tight text-slate-900">Cartostracker</h1>
          <p className="mt-1 text-sm text-slate-500">Gastos compartidos del hogar</p>
        </div>

        <div className="rounded-3xl border border-slate-200/80 bg-white p-5 shadow-sm">
          {mode === 'checking' && (
            <div className="flex flex-col items-center gap-3 py-8 text-slate-500">
              <Spinner size={26} />
              <p className="text-sm">Comprobando el servidor…</p>
            </div>
          )}

          {mode === 'unreachable' && (
            <div className="text-center">
              <h2 className="text-lg font-bold text-slate-900">Sin conexión con el servidor</h2>
              <p className="mt-2 text-sm leading-relaxed text-slate-600">
                La primera vez que abres la app necesita contactar con tu servidor. Comprueba que
                Tailscale está conectado en este dispositivo y vuelve a intentarlo.
              </p>
              <Button className="mt-5 w-full" onClick={() => void checkServer()}>
                <RefreshCw size={18} aria-hidden />
                Reintentar
              </Button>
            </div>
          )}

          {(mode === 'create' || mode === 'join') && (
            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <h2 className="text-lg font-bold text-slate-900">
                  {mode === 'create' ? 'Crea vuestro hogar' : 'Entrar en el hogar'}
                </h2>
                <p className="mt-1 text-sm leading-relaxed text-slate-600">
                  {mode === 'create'
                    ? 'Este es el primer dispositivo. Elige tu nombre y un PIN que compartiréis en casa para entrar desde otros móviles.'
                    : 'Escribe tu nombre y el PIN del hogar. Si es tu primera vez se creará tu perfil; si ya entrabas desde otro móvil, usa el mismo nombre.'}
                </p>
              </div>

              <label className="block">
                <span className="mb-1.5 block text-sm font-semibold text-slate-700">Tu nombre</span>
                <input
                  className={inputClass}
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  placeholder="Ana, Luis…"
                  maxLength={40}
                  autoComplete="given-name"
                  autoCapitalize="words"
                  enterKeyHint="next"
                />
              </label>

              <label className="block">
                <span className="mb-1.5 block text-sm font-semibold text-slate-700">
                  {mode === 'create' ? 'PIN del hogar' : 'PIN del hogar'}
                </span>
                <input
                  type="password"
                  inputMode="numeric"
                  className={inputClass}
                  value={pin}
                  onChange={(event) => setPin(event.target.value)}
                  placeholder={mode === 'create' ? 'Mínimo 4 caracteres' : 'El PIN que os habéis compartido'}
                  autoComplete="off"
                  enterKeyHint={mode === 'create' ? 'next' : 'go'}
                />
              </label>

              {mode === 'create' && (
                <label className="block">
                  <span className="mb-1.5 block text-sm font-semibold text-slate-700">
                    Repite el PIN
                  </span>
                  <input
                    type="password"
                    inputMode="numeric"
                    className={inputClass}
                    value={pin2}
                    onChange={(event) => setPin2(event.target.value)}
                    placeholder="Otra vez el mismo PIN"
                    autoComplete="off"
                    enterKeyHint="go"
                  />
                </label>
              )}

              {error && (
                <p className="rounded-xl bg-red-50 px-3 py-2 text-sm font-medium text-red-700" role="alert">
                  {error}
                </p>
              )}

              <Button type="submit" className="w-full" disabled={busy}>
                {busy ? 'Conectando…' : mode === 'create' ? 'Crear hogar' : 'Entrar'}
              </Button>

              <p className="text-center text-xs leading-relaxed text-slate-500">
                {mode === 'create'
                  ? 'Podréis añadir más miembros desde otros móviles con el mismo PIN.'
                  : 'Solo la primera vez hace falta conexión: después la app funciona sin servidor.'}
              </p>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
