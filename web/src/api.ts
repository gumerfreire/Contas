import type {
  AuthResponse,
  ChangePinRequest,
  JoinRequest,
  MeResponse,
  OkResponse,
  SetupRequest,
  StatusResponse,
  SyncRequest,
  SyncResponse,
} from '@cartostracker/shared';

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly offline: boolean;

  constructor(message: string, options: { status?: number; code?: string; offline?: boolean } = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = options.status ?? 0;
    this.code = options.code ?? 'error';
    this.offline = options.offline ?? false;
  }
}

interface RequestOptions {
  method?: string;
  body?: unknown;
  token?: string | null;
  timeoutMs?: number;
}

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? 20_000);
  let response: Response;
  try {
    response = await fetch(path, {
      method: options.method ?? 'GET',
      headers: {
        ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
      },
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: controller.signal,
      cache: 'no-store',
    });
  } catch {
    throw new ApiError('No se puede conectar con el servidor', { offline: true, code: 'sin_conexion' });
  } finally {
    clearTimeout(timeout);
  }

  let data: unknown = null;
  try {
    data = await response.json();
  } catch {
    // Non-JSON response (e.g. proxy error page): handled below.
  }

  if (!response.ok) {
    const payload = data as { error?: string; code?: string } | null;
    throw new ApiError(payload?.error ?? `Error del servidor (${response.status})`, {
      status: response.status,
      code: payload?.code ?? 'error',
    });
  }
  return data as T;
}

export const api = {
  status: () => request<StatusResponse>('/api/status', { timeoutMs: 8000 }),
  setup: (body: SetupRequest) => request<AuthResponse>('/api/setup', { method: 'POST', body }),
  join: (body: JoinRequest) => request<AuthResponse>('/api/auth/join', { method: 'POST', body }),
  logout: (token: string) => request<OkResponse>('/api/auth/logout', { method: 'POST', token }),
  me: (token: string) => request<MeResponse>('/api/me', { token }),
  changePin: (token: string, body: ChangePinRequest) =>
    request<OkResponse>('/api/household/pin', { method: 'PUT', body, token }),
  sync: (body: SyncRequest, token: string) =>
    request<SyncResponse>('/api/sync', { method: 'POST', body, token, timeoutMs: 30_000 }),
};
