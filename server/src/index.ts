import fs from 'node:fs';
import path from 'node:path';
import { buildApp } from './app.js';

const moduleDir = import.meta.dirname;
const port = Number(process.env.PORT ?? 3000);
const host = process.env.HOST ?? '0.0.0.0';
const dataDir = path.resolve(process.env.DATA_DIR ?? './data');
const exportsDir = path.resolve(process.env.EXPORTS_DIR ?? './exports');

const defaultWebDist = path.resolve(moduleDir, '../../web/dist');
const webDist = process.env.WEB_DIST
  ? path.resolve(process.env.WEB_DIST)
  : fs.existsSync(path.join(defaultWebDist, 'index.html'))
    ? defaultWebDist
    : null;

const app = await buildApp({ dataDir, exportsDir, webDist, logger: true });

try {
  await app.listen({ port, host });
  app.log.info(`Cartostracker escuchando en http://${host}:${port} (web: ${webDist ?? 'solo API'})`);
} catch (error) {
  app.log.error(error);
  process.exit(1);
}

let closing = false;
const shutdown = async (signal: string): Promise<void> => {
  if (closing) return;
  closing = true;
  app.log.info(`${signal} recibido, cerrando…`);
  try {
    await app.close();
  } finally {
    process.exit(0);
  }
};
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
