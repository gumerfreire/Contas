import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import fastifyStatic from '@fastify/static';
import { ZodError } from 'zod';
import {
  APP_NAME,
  APP_VERSION,
  changePinRequestSchema,
  joinRequestSchema,
  nameKey,
  setupRequestSchema,
  syncRequestSchema,
  type AuthResponse,
  type MeResponse,
  type OkResponse,
  type StatusResponse,
  type SyncResponse,
  type WireMember,
} from '@cartostracker/shared';
import { getMeta, nextSeq, openDatabase, setMeta, type DB } from './db.js';
import { ApiError } from './errors.js';
import { generateToken, hashPin, hashToken, PinAttemptLimiter, verifyPin } from './auth.js';
import { applySync } from './sync.js';
import { seedPresets } from './presets.js';
import { backupDatabase, writeSnapshots } from './csv.js';

export interface AppOptions {
  dataDir: string;
  exportsDir: string;
  /** Directory with the built PWA (index.html + assets). Null disables static serving (API only). */
  webDist?: string | null;
  logger?: boolean;
  /** Debounce before CSV snapshots are rewritten after a sync that changed data. */
  exportDebounceMs?: number;
}

const MEMBER_COLS = 'id, name, name_key AS nameKey, created_at AS createdAt, updated_at AS updatedAt';

interface ExportsScheduler {
  scheduleSnapshots(): void;
  stop(): void;
}

function startExportsScheduler(
  db: DB,
  exportsDir: string,
  debounceMs: number,
  logError: (message: string, error: unknown) => void,
): ExportsScheduler {
  let timer: NodeJS.Timeout | null = null;

  const runSnapshots = (): void => {
    try {
      writeSnapshots(db, exportsDir);
    } catch (error) {
      logError('No se pudieron escribir las instantáneas CSV', error);
    }
  };
  const runBackup = (): void => {
    try {
      backupDatabase(db, exportsDir);
    } catch (error) {
      logError('No se pudo crear la copia de seguridad de SQLite', error);
    }
  };

  runSnapshots();
  runBackup();
  const hourly = setInterval(runBackup, 60 * 60 * 1000);
  hourly.unref();

  return {
    scheduleSnapshots() {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        runSnapshots();
      }, debounceMs);
      timer.unref();
    },
    stop() {
      if (timer) {
        clearTimeout(timer);
        timer = null;
        runSnapshots();
      }
      clearInterval(hourly);
    },
  };
}

export async function buildApp(opts: AppOptions): Promise<FastifyInstance> {
  const db = openDatabase(opts.dataDir);
  fs.mkdirSync(opts.exportsDir, { recursive: true });

  const app = Fastify({ logger: opts.logger ?? false, bodyLimit: 5 * 1024 * 1024 });
  const limiter = new PinAttemptLimiter();
  const scheduler = startExportsScheduler(db, opts.exportsDir, opts.exportDebounceMs ?? 1500, (message, error) => {
    app.log.error({ err: error }, message);
  });

  const getMember = (id: string): WireMember | undefined =>
    db.prepare(`SELECT ${MEMBER_COLS} FROM members WHERE id = ?`).get(id) as WireMember | undefined;

  const createSession = (memberId: string, deviceId: string | null = null): string => {
    const token = generateToken();
    db.prepare('INSERT INTO sessions (token_hash, member_id, device_id, created_at) VALUES (?, ?, ?, ?)').run(
      hashToken(token),
      memberId,
      deviceId,
      new Date().toISOString(),
    );
    return token;
  };

  const authenticate = (req: FastifyRequest): { memberId: string; tokenHash: string } => {
    const header = req.headers.authorization;
    if (!header || !header.startsWith('Bearer ')) {
      throw new ApiError(401, 'No autenticado', 'no_autenticado');
    }
    const token = header.slice('Bearer '.length).trim();
    if (!token) throw new ApiError(401, 'No autenticado', 'no_autenticado');
    const tokenHash = hashToken(token);
    const row = db
      .prepare(
        `SELECT s.token_hash AS tokenHash, s.member_id AS memberId
         FROM sessions s JOIN members m ON m.id = s.member_id
         WHERE s.token_hash = ?`,
      )
      .get(tokenHash) as { tokenHash: string; memberId: string } | undefined;
    if (!row) throw new ApiError(401, 'La sesión no es válida. Vuelve a introducir el PIN.', 'sesion_invalida');
    return row;
  };

  /* ------------------------------------ error handling ------------------------------- */

  app.setErrorHandler((error, req, reply) => {
    if (error instanceof ApiError) {
      return reply.code(error.statusCode).send({ error: error.message, code: error.code });
    }
    if (error instanceof ZodError) {
      const first = error.issues[0];
      const field = first && first.path.length > 0 ? `${String(first.path[0])}: ` : '';
      return reply.code(400).send({
        error: `Datos inválidos. ${field}${first?.message ?? ''}`.trim(),
        code: 'validacion',
        issues: error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
      });
    }
    const statusCode = (error as { statusCode?: number }).statusCode;
    if (typeof statusCode === 'number' && statusCode >= 400 && statusCode < 500) {
      return reply.code(statusCode).send({
        error: statusCode === 413 ? 'La petición es demasiado grande' : 'Petición inválida',
        code: 'peticion_invalida',
      });
    }
    req.log.error({ err: error }, 'Error no controlado');
    return reply.code(500).send({ error: 'Error interno del servidor', code: 'error_interno' });
  });

  /* ---------------------------------------- routes ----------------------------------- */

  app.get('/api/health', async (): Promise<OkResponse> => ({ ok: true }));

  app.get('/api/status', async (): Promise<StatusResponse> => ({
    configured: Boolean(getMeta(db, 'pin_hash')),
    appName: APP_NAME,
    version: APP_VERSION,
  }));

  app.post('/api/setup', async (req): Promise<AuthResponse> => {
    const body = setupRequestSchema.parse(req.body);
    return db.transaction((): AuthResponse => {
      if (getMeta(db, 'pin_hash')) {
        throw new ApiError(409, 'El hogar ya está configurado. Entra con tu nombre y el PIN.', 'ya_configurado');
      }
      const now = new Date().toISOString();
      const name = body.name.trim();
      const memberId = randomUUID();
      setMeta(db, 'pin_hash', hashPin(body.pin));
      setMeta(db, 'household_created_at', now);
      db.prepare(
        'INSERT INTO members (id, name, name_key, created_at, updated_at, seq) VALUES (?, ?, ?, ?, ?, ?)',
      ).run(memberId, name, nameKey(name), now, now, nextSeq(db));
      seedPresets(db, now);
      const token = createSession(memberId);
      return { token, member: getMember(memberId)! };
    })();
  });

  app.post('/api/auth/join', async (req): Promise<AuthResponse> => {
    if (limiter.isBlocked()) {
      throw new ApiError(
        429,
        'Demasiados intentos fallidos. Espera unos minutos e inténtalo de nuevo.',
        'demasiados_intentos',
      );
    }
    const body = joinRequestSchema.parse(req.body);
    const stored = getMeta(db, 'pin_hash');
    if (!stored) throw new ApiError(409, 'El hogar todavía no está configurado.', 'no_configurado');
    if (!verifyPin(body.pin, stored)) {
      limiter.recordFailure();
      throw new ApiError(401, 'PIN incorrecto', 'pin_incorrecto');
    }
    limiter.reset();
    return db.transaction((): AuthResponse => {
      const name = body.name.trim();
      const key = nameKey(name);
      let member = db.prepare(`SELECT ${MEMBER_COLS} FROM members WHERE name_key = ?`).get(key) as
        | WireMember
        | undefined;
      if (!member) {
        const now = new Date().toISOString();
        const memberId = randomUUID();
        db.prepare(
          'INSERT INTO members (id, name, name_key, created_at, updated_at, seq) VALUES (?, ?, ?, ?, ?, ?)',
        ).run(memberId, name, key, now, now, nextSeq(db));
        member = getMember(memberId)!;
      }
      const token = createSession(member.id);
      return { token, member };
    })();
  });

  app.post('/api/auth/logout', async (req): Promise<OkResponse> => {
    const session = authenticate(req);
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(session.tokenHash);
    return { ok: true };
  });

  app.get('/api/me', async (req): Promise<MeResponse> => {
    const session = authenticate(req);
    const member = getMember(session.memberId);
    if (!member) throw new ApiError(401, 'La sesión no es válida', 'sesion_invalida');
    return { member };
  });

  app.put('/api/household/pin', async (req): Promise<OkResponse> => {
    authenticate(req);
    const body = changePinRequestSchema.parse(req.body);
    const stored = getMeta(db, 'pin_hash');
    if (!stored) throw new ApiError(409, 'El hogar todavía no está configurado.', 'no_configurado');
    if (!verifyPin(body.currentPin, stored)) {
      throw new ApiError(400, 'El PIN actual no es correcto', 'pin_incorrecto');
    }
    setMeta(db, 'pin_hash', hashPin(body.newPin));
    return { ok: true };
  });

  app.post('/api/sync', async (req): Promise<SyncResponse> => {
    const session = authenticate(req);
    const body = syncRequestSchema.parse(req.body);
    const { response, mutated } = applySync(db, session.memberId, body);
    if (mutated) scheduler.scheduleSnapshots();
    return response;
  });

  /* ----------------------------------- static PWA ------------------------------------ */

  const webDist =
    opts.webDist && fs.existsSync(path.join(opts.webDist, 'index.html')) ? path.resolve(opts.webDist) : null;

  if (webDist) {
    const root = webDist;
    await app.register(fastifyStatic, {
      root,
      prefix: '/',
      wildcard: false,
      index: false,
      setHeaders(res, filePath) {
        if (filePath.includes(`${path.sep}assets${path.sep}`)) {
          res.header('Cache-Control', 'public, max-age=31536000, immutable');
        } else if (/\.(?:png|svg|ico)$/.test(filePath)) {
          res.header('Cache-Control', 'public, max-age=86400');
        } else {
          res.header('Cache-Control', 'no-cache');
        }
      },
    });
  }

  app.setNotFoundHandler((req, reply) => {
    const pathname = req.url.split('?')[0] ?? '';
    const isPageRequest =
      (req.method === 'GET' || req.method === 'HEAD') &&
      webDist !== null &&
      !pathname.startsWith('/api') &&
      !pathname.startsWith('/.') &&
      path.extname(pathname) === '';
    if (isPageRequest) {
      return reply.header('Cache-Control', 'no-cache').sendFile('index.html');
    }
    return reply.code(404).send({ error: 'No encontrado', code: 'no_encontrado' });
  });

  app.addHook('onClose', async () => {
    scheduler.stop();
    db.close();
  });

  return app;
}
