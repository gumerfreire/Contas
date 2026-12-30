// End-to-end check for Contas.
//
// Spawns the built server with a throw-away data directory and drives two browser
// contexts ("two phones") through: household creation, joining with PIN, offline
// reload from the service-worker cache, offline create/edit, reconnect auto-sync,
// last-write-wins conflict resolution, tombstone deletes, profile rename and
// catalog management.
//
// Prerequisites:
//   npm install && npm run build          (from the repository root)
//   cd e2e && npm install && npx playwright install chromium
// Run:
//   npm run test:e2e                      (from the repository root)
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.E2E_PORT ?? 3199);
const BASE = `http://localhost:${PORT}`;
const RUN_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'contas-e2e-'));
const SHOTS = path.join(ROOT, 'e2e', 'screenshots');
fs.mkdirSync(SHOTS, { recursive: true });

for (const required of ['server/dist/index.js', 'web/dist/index.html']) {
  if (!fs.existsSync(path.join(ROOT, required))) {
    console.error(`Missing ${required}. Run "npm run build" in the repository root first.`);
    process.exit(1);
  }
}

const server = spawn('node', ['--enable-source-maps', 'dist/index.js'], {
  cwd: path.join(ROOT, 'server'),
  env: {
    ...process.env,
    PORT: String(PORT),
    HOST: '127.0.0.1',
    DATA_DIR: `${RUN_DIR}/data`,
    EXPORTS_DIR: `${RUN_DIR}/exports`,
    WEB_DIST: path.join(ROOT, 'web', 'dist'),
  },
  stdio: ['ignore', 'ignore', 'pipe'],
});
server.stderr.on('data', (d) => process.stderr.write(`[server] ${d}`));

async function waitHealth() {
  for (let i = 0; i < 60; i++) {
    try {
      const res = await fetch(`${BASE}/api/health`);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('server did not start');
}

// Month labels derived from the real current date so the run is not tied to December.
const now = new Date();
const monthLongName = (date) => date.toLocaleDateString('es-ES', { month: 'long' });
const monthShortLabel = (date) =>
  `${date.toLocaleDateString('es-ES', { month: 'short' }).replace(/\.$/, '')} ${String(date.getFullYear()).slice(2)}`;
const CUR_MONTH_NAME = monthLongName(now);
const PREV_MONTH_DATE = new Date(now.getFullYear(), now.getMonth() - 1, 1);
const PREV_MONTH_NAME = monthLongName(PREV_MONTH_DATE);
const CUR_MONTH_SHORT = monthShortLabel(now);
const PREV_MONTH_DAY_ISO = `${PREV_MONTH_DATE.getFullYear()}-${String(PREV_MONTH_DATE.getMonth() + 1).padStart(2, '0')}-15`;
const CUR_MONTH_KEY = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;

const results = [];
function step(name, ok, extra = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? ` — ${extra}` : ''}`);
}

/** Clicks something that triggers a download and returns the suggested file name + contents. */
async function readDownload(page, trigger) {
  const [download] = await Promise.all([page.waitForEvent('download'), trigger()]);
  const filePath = await download.path();
  return { name: download.suggestedFilename(), content: fs.readFileSync(filePath, 'utf8') };
}

const browser = await chromium.launch();
const problems = [];
let pageA;
let pageB;

try {
  await waitHealth();
  const newCtx = () =>
    browser.newContext({
      viewport: { width: 390, height: 844 },
      locale: 'es-ES',
      timezoneId: 'Europe/Madrid',
      isMobile: true,
      hasTouch: true,
      deviceScaleFactor: 2,
    });
  const ctxA = await newCtx();
  const ctxB = await newCtx();

  const hook = (page, tag) => {
    page.on('pageerror', (e) => problems.push(`${tag} pageerror: ${e.message}`));
    page.on('console', (m) => {
      if (m.type() !== 'error') return;
      const text = m.text();
      if (/Failed to load resource|ERR_INTERNET_DISCONNECTED|ERR_FAILED|NetworkError|load failed/i.test(text)) return;
      problems.push(`${tag} console.error: ${text}`);
    });
  };

  /* ------------------------------- Phone A: create household ------------------------------ */
  pageA = await ctxA.newPage();
  hook(pageA, 'A');
  await pageA.goto(BASE);
  await pageA.getByRole('heading', { name: 'Crea vuestro hogar' }).waitFor({ timeout: 10000 });
  await pageA.getByRole('heading', { name: 'Contas', level: 1 }).waitFor({ timeout: 5000 });
  const onboardingTitle = await pageA.title();
  await pageA.screenshot({ path: `${SHOTS}/01-onboarding.png` });
  step(
    'A: onboarding shows the app renamed to "Contas" with "Crea vuestro hogar" on a fresh server',
    onboardingTitle === 'Contas',
    `title: ${onboardingTitle}`,
  );

  await pageA.getByLabel('Tu nombre').fill('Ana');
  await pageA.getByLabel('PIN del hogar').fill('1234');
  await pageA.getByLabel('Repite el PIN').fill('1234');
  await pageA.getByRole('button', { name: 'Crear hogar' }).click();
  await pageA.getByRole('heading', { name: 'Resumen', level: 1 }).waitFor({ timeout: 10000 });
  await pageA.getByText(/Sin gastos este mes/).first().waitFor({ timeout: 5000 });
  step('A: household created and dashboard shown', true);

  const swState = await pageA.evaluate(async () => {
    const reg = await Promise.race([
      navigator.serviceWorker.ready,
      new Promise((_, reject) => setTimeout(() => reject(new Error('sw timeout')), 10000)),
    ]);
    for (let i = 0; i < 60 && !navigator.serviceWorker.controller; i++) {
      await new Promise((r) => setTimeout(r, 100));
    }
    const keys = await caches.keys();
    return { active: Boolean(reg.active), controlled: Boolean(navigator.serviceWorker.controller), caches: keys };
  });
  step(
    'A: service worker active, page controlled, precache populated',
    swState.active && swState.controlled && swState.caches.length > 0,
    JSON.stringify(swState),
  );

  /* ------------------------- Create first expense (online) + sync ------------------------- */
  await pageA.getByRole('link', { name: 'Nuevo gasto' }).click();
  await pageA.getByRole('heading', { name: 'Nuevo gasto' }).waitFor();
  await pageA.getByLabel('Importe').fill('23,50');
  await pageA.getByRole('button', { name: 'Alimentación', exact: true }).click();
  await pageA.getByRole('button', { name: 'Supermercado', exact: true }).click();
  await pageA.getByRole('button', { name: 'Efectivo', exact: true }).click();
  await pageA.getByLabel('Nota (opcional)').fill('Compra semanal');
  await pageA.screenshot({ path: `${SHOTS}/02-form.png` });
  await pageA.getByRole('button', { name: 'Guardar gasto' }).click();
  await pageA.getByRole('heading', { name: 'Resumen', level: 1 }).waitFor({ timeout: 8000 });
  await pageA.getByText(/23,50\s*€/).first().waitFor({ timeout: 5000 });
  await pageA.getByText(/Sincronizado/).first().waitFor({ timeout: 10000 });
  // Resumen now holds only the total and the month expense list (no charts).
  await pageA.getByText(`Gastos de ${CUR_MONTH_NAME}`).waitFor({ timeout: 5000 });
  await pageA.getByRole('link', { name: /Compra semanal/ }).waitFor({ timeout: 5000 });
  const chartOnResumen = await pageA.getByText('Por categoría').count();
  const removedSections = await pageA.getByText(/Por miembro|Por cartera|Últimos 6 meses/).count();
  const tabNames = (await pageA.locator('nav a').allTextContents()).map((t) => t.trim());
  const tabsInOrder = tabNames.join('|') === 'Resumen|Carteras|Análisis|Ajustes';
  step(
    'A: Resumen has total + month list only (no charts); tabs are Resumen · Carteras · Análisis · Ajustes',
    chartOnResumen === 0 && removedSections === 0 && tabsInOrder,
    `chart/removed sections on Resumen: ${chartOnResumen}/${removedSections}; tabs: ${tabNames.join(' · ')}`,
  );

  // CSV snapshot should exist on the server shortly after the sync.
  let csvExists = false;
  for (let i = 0; i < 30; i++) {
    const csvPath = `${RUN_DIR}/exports/gastos-completo.csv`;
    if (fs.existsSync(csvPath) && fs.readFileSync(csvPath, 'utf8').includes('23,50')) {
      csvExists = true;
      break;
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  step('Server: CSV snapshot contains the synced expense', csvExists);
  await pageA.screenshot({ path: `${SHOTS}/03-resumen.png`, fullPage: true });

  /* -------------------------------- Análisis (first look) -------------------------------- */
  await pageA.getByRole('link', { name: 'Análisis' }).click();
  await pageA.getByRole('heading', { name: 'Análisis', level: 1 }).waitFor({ timeout: 8000 });
  await pageA.getByText(/1 gasto\s*·\s*23,50\s*€ en los últimos 6 meses/).waitFor({ timeout: 5000 });
  const donutCardA = pageA.locator('section', { hasText: 'Por categoría' }).first();
  await donutCardA.getByText('Alimentación', { exact: true }).waitFor({ timeout: 5000 });
  await donutCardA.getByText(new RegExp(`Sin gastos en ${PREV_MONTH_NAME}`)).first().waitFor({ timeout: 5000 });
  const topCardA = pageA.locator('section', { hasText: 'Top subcategorías' }).first();
  await topCardA.getByText('Supermercado', { exact: true }).waitFor({ timeout: 5000 });
  const trendCardA = pageA.locator('section', { hasText: 'Últimos 6 meses' }).first();
  await trendCardA.getByText(CUR_MONTH_SHORT, { exact: true }).first().waitFor({ timeout: 5000 });
  await pageA.screenshot({ path: `${SHOTS}/03b-analisis.png`, fullPage: true });

  // Order: month selector → Por categoría → Top subcategorías → Últimos 6 meses (filters live inside it) → Exportar.
  const exportCardA = pageA.locator('section', { hasText: 'Exportar' }).last();
  const [donutBox, topBox, trendBox, exportBox, filterBox] = await Promise.all([
    donutCardA.boundingBox(),
    topCardA.boundingBox(),
    trendCardA.boundingBox(),
    exportCardA.boundingBox(),
    trendCardA.getByLabel('Filtrar por cartera').boundingBox(),
  ]);
  const orderOk = Boolean(
    donutBox &&
      topBox &&
      trendBox &&
      exportBox &&
      filterBox &&
      donutBox.y < topBox.y &&
      topBox.y + topBox.height <= trendBox.y + 1 &&
      filterBox.y >= trendBox.y &&
      filterBox.y < exportBox.y &&
      trendBox.y + trendBox.height <= exportBox.y + 1,
  );
  const filtersOnlyInTrend =
    (await donutCardA.getByLabel('Filtrar por cartera').count()) === 0 &&
    (await topCardA.getByLabel('Filtrar por cartera').count()) === 0;
  step(
    'A: Análisis order is month → Por categoría → Top subcategorías → Últimos 6 meses (filters inside) → Exportar',
    orderOk && filtersOnlyInTrend,
    `y: donut ${Math.round(donutBox?.y ?? -1)}, top ${Math.round(topBox?.y ?? -1)}, trend ${Math.round(trendBox?.y ?? -1)}, export ${Math.round(exportBox?.y ?? -1)}`,
  );
  // Back to Resumen for the offline part of the scenario.
  await pageA.getByRole('link', { name: 'Resumen' }).click();
  await pageA.getByRole('heading', { name: 'Resumen', level: 1 }).waitFor({ timeout: 8000 });

  /* ------------------------------ Phone B: join household ------------------------------- */
  pageB = await ctxB.newPage();
  hook(pageB, 'B');
  await pageB.goto(BASE);
  await pageB.getByRole('heading', { name: 'Entrar en el hogar' }).waitFor({ timeout: 10000 });
  await pageB.getByLabel('Tu nombre').fill('Luis');
  await pageB.getByLabel('PIN del hogar').fill('1234');
  await pageB.getByRole('button', { name: 'Entrar' }).click();
  await pageB.getByRole('heading', { name: 'Resumen', level: 1 }).waitFor({ timeout: 10000 });
  await pageB.getByText(/23,50\s*€/).first().waitFor({ timeout: 8000 });
  await pageB.getByRole('link', { name: /Compra semanal/ }).waitFor({ timeout: 8000 });
  await pageB.getByText('Supermercado').first().waitFor();
  await pageB.screenshot({ path: `${SHOTS}/04-resumen-B.png`, fullPage: true });
  step('B: joined with name + PIN and sees the shared expense in the Resumen list (23,50 €)', true);

  /* --------------------------- Phone B checks the old tab is gone ------------------------- */
  const oldTabOnB = await pageB.getByRole('link', { name: 'Historial' }).count();
  await pageB.goto(`${BASE}/historial`);
  await pageB.getByRole('heading', { name: 'Resumen', level: 1 }).waitFor({ timeout: 8000 });
  step('Navigation: no Historial tab; /historial falls back to Resumen', oldTabOnB === 0);

  /* ----------------------------- Phone A: go offline, reload ---------------------------- */
  await ctxA.setOffline(true);
  await pageA.reload();
  await pageA.getByRole('heading', { name: 'Resumen', level: 1 }).waitFor({ timeout: 15000 });
  await pageA.getByText(/23,50\s*€/).first().waitFor({ timeout: 8000 });
  await pageA.getByRole('link', { name: /Compra semanal/ }).waitFor({ timeout: 8000 });
  await pageA.getByText(/Sin conexión/).first().waitFor({ timeout: 10000 });
  step('A offline: app shell opens from cache and shows cached data + offline badge', true);

  // Offline expense
  await pageA.getByRole('link', { name: 'Nuevo gasto' }).click();
  await pageA.getByRole('heading', { name: 'Nuevo gasto' }).waitFor();
  await pageA.getByLabel('Importe').fill('10');
  await pageA.getByRole('button', { name: 'Ocio', exact: true }).click();
  await pageA.getByRole('button', { name: 'Cine y espectáculos', exact: true }).click();
  await pageA.getByRole('button', { name: 'Tarjeta', exact: true }).click();
  await pageA.getByLabel('Nota (opcional)').fill('Cine');
  await pageA.getByRole('button', { name: 'Guardar gasto' }).click();
  await pageA.getByRole('heading', { name: 'Resumen', level: 1 }).waitFor({ timeout: 8000 });
  await pageA.getByText(/33,50\s*€/).first().waitFor({ timeout: 5000 });
  await pageA.getByText(/Sin conexión · 1 pendiente/).first().waitFor({ timeout: 5000 });
  await pageA.getByRole('link', { name: /Cine y espectáculos/ }).waitFor({ timeout: 5000 });
  step('A offline: expense added without connection (total 33,50 €, 1 pending, listed in Resumen)', true);

  // Offline edit of the shared expense (older edit → must lose against B's later edit)
  await pageA.getByRole('link', { name: /Compra semanal/ }).click();
  await pageA.getByRole('heading', { name: 'Editar gasto' }).waitFor();
  await pageA.getByLabel('Importe').fill('25,00');
  await pageA.getByLabel('Nota (opcional)').fill('Compra semanal (corregida)');
  await pageA.getByRole('button', { name: 'Guardar cambios' }).click();
  await pageA.getByRole('heading', { name: 'Resumen', level: 1 }).waitFor({ timeout: 8000 });
  await pageA.getByText(/35,00\s*€/).first().waitFor({ timeout: 5000 });
  await pageA.getByText(/Sin conexión · 2 pendientes/).first().waitFor({ timeout: 5000 });
  await pageA.getByText('Pendiente', { exact: true }).first().waitFor({ timeout: 5000 });
  const pendingRows = await pageA.getByText('Pendiente', { exact: true }).count();
  await pageA.screenshot({ path: `${SHOTS}/05-resumen-offline-pending.png`, fullPage: true });
  step('A offline: edited the shared expense (local total 35,00 €, 2 pending rows)', pendingRows === 2, `pending rows: ${pendingRows}`);

  /* ----------------------- Phone B (online): add + edit the same expense ------------------ */
  await pageB.getByRole('link', { name: 'Nuevo gasto' }).click();
  await pageB.getByLabel('Importe').fill('7,25');
  await pageB.getByRole('button', { name: 'Transporte', exact: true }).click();
  await pageB.getByRole('button', { name: 'Taxis', exact: true }).click();
  await pageB.getByRole('button', { name: 'Efectivo', exact: true }).click();
  await pageB.getByLabel('Nota (opcional)').fill('Taxi a casa');
  await pageB.getByRole('button', { name: 'Guardar gasto' }).click();
  await pageB.getByRole('heading', { name: 'Resumen', level: 1 }).waitFor({ timeout: 8000 });
  await pageB.getByText(/30,75\s*€/).first().waitFor({ timeout: 5000 });
  await pageB.getByRole('link', { name: /Taxi a casa/ }).waitFor({ timeout: 5000 });

  await pageB.getByRole('link', { name: /Compra semanal/ }).click();
  await pageB.getByRole('heading', { name: 'Editar gasto' }).waitFor();
  await pageB.getByLabel('Importe').fill('24,00');
  await pageB.getByRole('button', { name: 'Guardar cambios' }).click();
  await pageB.getByRole('heading', { name: 'Resumen', level: 1 }).waitFor({ timeout: 8000 });
  await pageB.getByText(/31,25\s*€/).first().waitFor({ timeout: 5000 });
  await pageB.getByText(/Sincronizado/).first().waitFor({ timeout: 10000 });
  step('B online: added Taxi (7,25 €) and edited the shared expense to 24,00 € (total 31,25 €)', true);

  /* ------------------------------- Phone A: back online ---------------------------------- */
  await pageA.getByText(/35,00\s*€/).first().waitFor({ timeout: 5000 });
  await ctxA.setOffline(false);
  // Auto-sync should trigger on reconnect without any manual action.
  await pageA.getByText(/41,25\s*€/).first().waitFor({ timeout: 15000 });
  await pageA.getByText(/Sincronizado/).first().waitFor({ timeout: 10000 });
  step('A reconnect: auto-synced without user action, stale edit lost → total 41,25 €', true);

  await pageA.getByRole('link', { name: /Taxi a casa/ }).waitFor({ timeout: 5000 });
  await pageA.getByRole('link', { name: /Cine y espectáculos/ }).waitFor({ timeout: 5000 });
  await pageA.getByText('24,00 €', { exact: true }).first().waitFor({ timeout: 5000 });
  const editedNoteGone = (await pageA.getByText(/corregida/).count()) === 0;
  step('A: Resumen list converged (24,00 € shared expense with B\'s note, Cine, Taxis)', editedNoteGone);
  await pageA.screenshot({ path: `${SHOTS}/06-resumen-after-sync.png`, fullPage: true });

  /* -------------------- Phone B pulls A's synced expense via manual sync ------------------ */
  await pageB.getByRole('link', { name: 'Ajustes' }).click();
  await pageB.getByRole('button', { name: 'Sincronizar ahora' }).click();
  await pageB.getByText(/Sincronizado/).first().waitFor({ timeout: 10000 });
  await pageB.getByRole('link', { name: 'Resumen' }).click();
  await pageB.getByText(/41,25\s*€/).first().waitFor({ timeout: 5000 });
  await pageB.getByRole('link', { name: /Cine y espectáculos/ }).waitFor({ timeout: 5000 });
  step('B: manual sync pulls A\'s offline expense → total 41,25 € and list on both phones', true);

  /* ------------------------- Delete on B, propagate to A (offline delete) ---------------- */
  await pageB.getByRole('link', { name: /Taxi a casa/ }).click();
  await pageB.getByRole('heading', { name: 'Editar gasto' }).waitFor();
  await pageB.getByRole('button', { name: 'Eliminar gasto' }).click();
  await pageB.getByRole('dialog').getByRole('button', { name: 'Eliminar', exact: true }).click();
  await pageB.getByRole('heading', { name: 'Resumen', level: 1 }).waitFor({ timeout: 8000 });
  await pageB.getByText(/34,00\s*€/).first().waitFor({ timeout: 5000 });
  await pageB.getByText(/Sincronizado/).first().waitFor({ timeout: 10000 });
  const taxiGoneOnB = (await pageB.getByRole('link', { name: /Taxi a casa/ }).count()) === 0;
  step('B: deleted the Taxi expense → total 34,00 € and the row is gone', taxiGoneOnB);

  await pageA.getByRole('link', { name: 'Ajustes' }).click();
  await pageA.getByRole('button', { name: 'Sincronizar ahora' }).click();
  await pageA.getByText(/Sincronizado/).first().waitFor({ timeout: 10000 });
  await pageA.screenshot({ path: `${SHOTS}/08-settings.png`, fullPage: true });
  await pageA.getByRole('link', { name: 'Resumen' }).click();
  await pageA.getByText(/34,00\s*€/).first().waitFor({ timeout: 5000 });
  const taxiGoneOnA = (await pageA.getByRole('link', { name: /Taxi a casa/ }).count()) === 0;
  await pageA.getByRole('link', { name: /Compra semanal/ }).waitFor({ timeout: 5000 });
  step('A: deletion synced (tombstone removed the Taxi expense from the Resumen list)', taxiGoneOnA);

  /* --------------------------- Resumen list: search + filters ---------------------------- */
  await pageA.getByLabel('Filtrar por categoría').selectOption({ label: 'Transporte' });
  await pageA.getByText('No hay gastos que coincidan con los filtros').waitFor({ timeout: 5000 });
  await pageA.getByRole('button', { name: 'Limpiar filtros' }).click();
  await pageA.getByRole('link', { name: /Compra semanal/ }).waitFor({ timeout: 5000 });
  await pageA.getByLabel('Buscar gastos').fill('cine');
  await pageA.getByText('1 gasto', { exact: true }).waitFor({ timeout: 5000 });
  const superHidden = (await pageA.getByRole('link', { name: /Compra semanal/ }).count()) === 0;
  await pageA.getByLabel('Buscar gastos').fill('');
  await pageA.getByText('2 gastos').first().waitFor({ timeout: 5000 });
  await pageA.getByRole('link', { name: /Compra semanal/ }).waitFor({ timeout: 5000 });
  step('Resumen list: category filter, "Limpiar filtros" and text search work', superHidden);

  /* --------------------- Análisis: variation vs previous month + filters ----------------- */
  await pageA.getByRole('link', { name: 'Análisis' }).click();
  await pageA.getByRole('heading', { name: 'Análisis', level: 1 }).waitFor({ timeout: 8000 });
  // Two expenses this month: Supermercado 24,00 € (Alimentación · Efectivo) and Cine 10,00 € (Ocio · Tarjeta).
  await pageA.getByText(/2 gastos\s*·\s*34,00\s*€ en los últimos 6 meses/).waitFor({ timeout: 5000 });
  const donutBefore = pageA.locator('section', { hasText: 'Por categoría' }).first();
  await donutBefore.getByText('Alimentación', { exact: true }).waitFor({ timeout: 5000 });
  await donutBefore.getByText('Ocio', { exact: true }).waitFor({ timeout: 5000 });
  await donutBefore.getByText(new RegExp(`Sin gastos en ${PREV_MONTH_NAME}`)).first().waitFor({ timeout: 5000 });

  // Add an expense dated last month in the same category so the variation can be computed.
  await pageA.getByRole('link', { name: 'Nuevo gasto' }).click();
  await pageA.getByRole('heading', { name: 'Nuevo gasto' }).waitFor();
  await pageA.getByLabel('Importe').fill('20');
  await pageA.getByRole('button', { name: 'Alimentación', exact: true }).click();
  await pageA.getByRole('button', { name: 'Supermercado', exact: true }).click();
  await pageA.getByRole('button', { name: 'Efectivo', exact: true }).click();
  await pageA.locator('#spentOn').fill(PREV_MONTH_DAY_ISO);
  await pageA.screenshot({ path: `${SHOTS}/04a-form-previous-month.png`, fullPage: true });
  await pageA.getByRole('button', { name: 'Guardar gasto' }).click();
  // Saving from Análisis returns to Análisis; the previous-month expense joins the 6-month window.
  await pageA.getByRole('heading', { name: 'Análisis', level: 1 }).waitFor({ timeout: 8000 });
  await pageA.getByText(/3 gastos\s*·\s*54,00\s*€ en los últimos 6 meses/).waitFor({ timeout: 5000 });
  const donutAfter = pageA.locator('section', { hasText: 'Por categoría' }).first();
  await donutAfter.getByText(/\+20 % vs /).first().waitFor({ timeout: 8000 });
  const variationText = ((await donutAfter.getByText(/\+20 % vs /).first().textContent()) ?? '').trim();
  await pageA.screenshot({ path: `${SHOTS}/04a-analisis-variation.png`, fullPage: true });
  step(
    'Análisis: legend shows variation vs last month (Alimentación 24,00 € vs 20,00 € → +20 %)',
    variationText === `+20 % vs ${PREV_MONTH_NAME}`,
    variationText,
  );

  // Filters live inside "Últimos 6 meses" and affect only that chart (and its summary line).
  await pageA.getByLabel('Filtrar por cartera').selectOption({ label: 'Tarjeta' });
  await pageA.getByText(/1 gasto\s*·\s*10,00\s*€ en los últimos 6 meses/).waitFor({ timeout: 5000 });
  const donutFiltered = pageA.locator('section', { hasText: 'Por categoría' }).first();
  const donutStillWholeMonth =
    (await donutFiltered.getByText('Alimentación', { exact: true }).count()) > 0 &&
    (await donutFiltered.getByText('Ocio', { exact: true }).count()) > 0 &&
    (await donutFiltered.getByText(/\+20 % vs /).count()) > 0;
  const topFiltered = pageA.locator('section', { hasText: 'Top subcategorías' }).first();
  const topStillWholeMonth =
    (await topFiltered.getByText('Supermercado', { exact: true }).count()) > 0 &&
    (await topFiltered.getByText('Cine y espectáculos', { exact: true }).count()) > 0;
  await pageA.screenshot({ path: `${SHOTS}/04b-analisis-filtered.png`, fullPage: true });

  // The CSV export ignores the filter as well: whole month, plain file name, both rows.
  const whileFilteredCsv = await readDownload(pageA, () =>
    pageA.getByRole('button', { name: `Exportar CSV de ${CUR_MONTH_NAME}` }).click(),
  );
  const whileFilteredLines = whileFilteredCsv.content.slice(1).trimEnd().split('\r\n');
  const exportIgnoresFilters =
    whileFilteredCsv.name === `gastos-${CUR_MONTH_KEY}.csv` &&
    whileFilteredLines.length === 3 &&
    whileFilteredLines
      .slice(1)
      .some((row) => row.includes(';Alimentación;Supermercado;Efectivo;24,00;Ana;Compra semanal;Ana;')) &&
    whileFilteredLines
      .slice(1)
      .some((row) => row.includes(';Ocio;Cine y espectáculos;Tarjeta;10,00;Ana;Cine;'));

  // Clearing filters restores the unfiltered 6-month summary and hides the clear button.
  await pageA.getByRole('button', { name: 'Limpiar filtros' }).click();
  await pageA.getByText(/3 gastos\s*·\s*54,00\s*€ en los últimos 6 meses/).waitFor({ timeout: 5000 });
  const clearGone = (await pageA.getByRole('button', { name: 'Limpiar filtros' }).count()) === 0;
  step(
    'Análisis: filters only affect "Últimos 6 meses"; Por categoría, Top subcategorías and CSV export stay whole-month',
    donutStillWholeMonth && topStillWholeMonth && exportIgnoresFilters && clearGone,
    `donut whole-month: ${donutStillWholeMonth}; top whole-month: ${topStillWholeMonth}; export unfiltered: ${exportIgnoresFilters}; clear hidden: ${clearGone}`,
  );

  // Exporting (no filters now) downloads the whole selected month, excluding the previous-month expense.
  const exportButton = pageA.getByRole('button', { name: `Exportar CSV de ${CUR_MONTH_NAME}` });
  await exportButton.scrollIntoViewIfNeeded();
  const monthCsv = await readDownload(pageA, () => exportButton.click());
  const monthLines = monthCsv.content.slice(1).trimEnd().split('\r\n');
  const monthRows = monthLines.slice(1);
  const monthCsvOk =
    monthCsv.name === `gastos-${CUR_MONTH_KEY}.csv` &&
    monthCsv.content.charCodeAt(0) === 0xfeff &&
    monthLines[0].startsWith('fecha;categoria;subcategoria;cartera;importe_eur;usuario;nota;') &&
    monthRows.length === 2 &&
    monthRows.some((row) => row.includes(';Ocio;Cine y espectáculos;Tarjeta;10,00;Ana;Cine;')) &&
    monthRows.some(
      (row) =>
        row.includes(';Alimentación;Supermercado;Efectivo;24,00;Ana;Compra semanal;Ana;') &&
        row.includes(';Luis;'),
    ) &&
    !monthCsv.content.includes(';20,00;');
  await pageA.getByText(`Archivo generado: gastos-${CUR_MONTH_KEY}.csv`).waitFor({ timeout: 5000 });
  const exportCard = pageA.locator('section', { hasText: 'Exportar' }).last();
  await exportCard.scrollIntoViewIfNeeded();
  await pageA.screenshot({ path: `${SHOTS}/04c-analisis-export.png` });
  step(
    'Análisis: export button downloads the whole selected month as gastos-YYYY-MM.csv',
    monthCsvOk,
    `${monthCsv.name} (${monthRows.length} rows)`,
  );

  /* --------------------------- Contas v2: Carteras (wallets) ----------------------------- */
  await pageA.getByRole('navigation').getByRole('link', { name: 'Carteras' }).click();
  await pageA.getByRole('heading', { name: 'Carteras', level: 1 }).waitFor({ timeout: 8000 });
  const carterasTotal = pageA.locator('section', { hasText: 'Total en carteras' }).first();
  // Expenses already recorded: Efectivo 24,00 + 20,00 (previous month) = −44,00 €; Tarjeta −10,00 €; Cuenta bancaria 0,00 €.
  await carterasTotal.getByText(/-54,00\s*€/).waitFor({ timeout: 5000 });
  await pageA.getByRole('link', { name: /Efectivo\s+-44,00\s*€/ }).waitFor({ timeout: 5000 });
  await pageA.getByRole('link', { name: /Cuenta bancaria\s+0,00\s*€/ }).waitFor({ timeout: 5000 });
  await pageA.getByRole('link', { name: /Tarjeta\s+-10,00\s*€/ }).waitFor({ timeout: 5000 });
  await pageA.screenshot({ path: `${SHOTS}/05-carteras.png`, fullPage: true });
  step('Carteras: list shows wallet balances from expenses (Efectivo −44,00 €, Tarjeta −10,00 €, total −54,00 €)', true);

  // Income 200,00 € into Efectivo via the explicit "Añadir ingreso" button (not the + FAB).
  await pageA.getByRole('link', { name: 'Añadir ingreso' }).click();
  await pageA.getByRole('heading', { name: 'Nuevo ingreso', level: 1 }).waitFor({ timeout: 8000 });
  await pageA.getByLabel('Importe').fill('200');
  await pageA.getByRole('button', { name: 'Efectivo', exact: true }).click();
  await pageA.getByLabel('Nota (opcional)').fill('Nómina');
  await pageA.screenshot({ path: `${SHOTS}/05b-nuevo-ingreso.png`, fullPage: true });
  await pageA.getByRole('button', { name: 'Guardar ingreso' }).click();
  await pageA.getByRole('heading', { name: 'Carteras', level: 1 }).waitFor({ timeout: 8000 });
  await carterasTotal.getByText(/146,00\s*€/).waitFor({ timeout: 5000 });
  await pageA.getByRole('link', { name: /Efectivo\s+156,00\s*€/ }).waitFor({ timeout: 5000 });
  step('A: income 200,00 € (Nómina) added to Efectivo → Efectivo 156,00 €, total 146,00 €', true);

  // Transfer 30,00 € from Efectivo to Tarjeta: total unchanged, expense statistics unchanged.
  await pageA.getByRole('link', { name: 'Transferir' }).click();
  await pageA.getByRole('heading', { name: 'Nueva transferencia', level: 1 }).waitFor({ timeout: 8000 });
  await pageA.getByLabel('Importe').fill('30');
  const originGroup = pageA.getByRole('group', { name: 'Cartera de origen' });
  const destinationGroup = pageA.getByRole('group', { name: 'Cartera de destino' });
  await originGroup.getByRole('button', { name: 'Efectivo', exact: true }).click();
  const originOfferedAsDestination = await destinationGroup
    .getByRole('button', { name: 'Efectivo', exact: true })
    .count();
  await destinationGroup.getByRole('button', { name: 'Tarjeta', exact: true }).click();
  await pageA.getByLabel('Nota (opcional)').fill('Ahorro');
  // Wait for the chip state to be rendered before taking the screenshot.
  await destinationGroup.locator('button[aria-pressed="true"]', { hasText: 'Tarjeta' }).waitFor({ timeout: 3000 });
  await pageA.waitForTimeout(250); // let the chip colour transition finish before the screenshot
  await pageA.screenshot({ path: `${SHOTS}/05c-nueva-transferencia.png`, fullPage: true });
  await pageA.getByRole('button', { name: 'Guardar transferencia' }).click();
  await pageA.getByRole('heading', { name: 'Carteras', level: 1 }).waitFor({ timeout: 8000 });
  await carterasTotal.getByText(/146,00\s*€/).waitFor({ timeout: 5000 });
  await pageA.getByRole('link', { name: /Efectivo\s+126,00\s*€/ }).waitFor({ timeout: 5000 });
  await pageA.getByRole('link', { name: /Tarjeta\s+20,00\s*€/ }).waitFor({ timeout: 5000 });
  // The income and the transfer are queued and pushed like any other change.
  await carterasTotal.getByText(/sin sincronizar/).waitFor({ timeout: 4000 }).catch(() => undefined);
  await carterasTotal.getByText(/Sincronizado/).waitFor({ timeout: 10000 });
  await pageA.getByRole('link', { name: 'Resumen' }).click();
  await pageA.getByRole('heading', { name: 'Resumen', level: 1 }).waitFor({ timeout: 8000 });
  await pageA.getByText(/34,00\s*€/).first().waitFor({ timeout: 5000 });
  const incomeInResumen = await pageA.getByText(/Nómina|Regalo|Ahorro/).count();
  await pageA.getByRole('navigation').getByRole('link', { name: 'Carteras' }).click();
  await pageA.getByRole('heading', { name: 'Carteras', level: 1 }).waitFor({ timeout: 8000 });
  await pageA.screenshot({ path: `${SHOTS}/05d-carteras-tras-transferencia.png`, fullPage: true });
  step(
    'A: transfer 30,00 € Efectivo → Tarjeta (Efectivo 126,00 €, Tarjeta 20,00 €, total 146,00 €; Resumen still 34,00 €)',
    originOfferedAsDestination === 0 && incomeInResumen === 0,
    `origin offered as destination: ${originOfferedAsDestination}; income/transfer leaked into Resumen: ${incomeInResumen}`,
  );

  // Wallet detail: balance breakdown + movements list.
  await pageA.getByRole('link', { name: /Efectivo\s+126,00\s*€/ }).click();
  await pageA.getByRole('heading', { name: 'Efectivo', level: 1 }).waitFor({ timeout: 8000 });
  await pageA.getByText('Saldo actual').first().waitFor({ timeout: 5000 });
  await pageA.getByText(/\+200,00\s*€/).first().waitFor({ timeout: 5000 });
  await pageA.getByText(/−44,00\s*€/).first().waitFor({ timeout: 5000 });
  await pageA.getByText(/−30,00\s*€/).first().waitFor({ timeout: 5000 });
  await pageA.getByRole('link', { name: /Nómina/ }).waitFor({ timeout: 5000 });
  await pageA.getByRole('link', { name: /Transferencia a Tarjeta/ }).waitFor({ timeout: 5000 });
  await pageA.getByRole('link', { name: /Supermercado/ }).first().waitFor({ timeout: 5000 });
  await pageA.screenshot({ path: `${SHOTS}/05e-cartera-detalle.png`, fullPage: true });
  step(
    'Carteras: Efectivo detail shows the breakdown (+200,00 ingresos, −44,00 gastos, −30,00 transferencias) and its movements',
    true,
  );

  // Phone B pulls the income and transfer with a manual sync.
  await pageB.getByRole('link', { name: 'Ajustes' }).click();
  await pageB.getByRole('button', { name: 'Sincronizar ahora' }).click();
  await pageB.getByText(/Sincronizado/).first().waitFor({ timeout: 10000 });
  await pageB.getByRole('navigation').getByRole('link', { name: 'Carteras' }).click();
  await pageB.getByRole('heading', { name: 'Carteras', level: 1 }).waitFor({ timeout: 8000 });
  const carterasTotalB = pageB.locator('section', { hasText: 'Total en carteras' }).first();
  await carterasTotalB.getByText(/146,00\s*€/).waitFor({ timeout: 8000 });
  await pageB.getByRole('link', { name: /Efectivo\s+126,00\s*€/ }).waitFor({ timeout: 5000 });
  await pageB.getByRole('link', { name: /Tarjeta\s+20,00\s*€/ }).waitFor({ timeout: 5000 });
  step('B: manual sync brings income + transfer → same wallet balances (total 146,00 €)', true);

  // Offline income on A, then reconnect and auto-sync to B.
  await pageA.getByRole('link', { name: 'Volver' }).click();
  await pageA.getByRole('heading', { name: 'Carteras', level: 1 }).waitFor({ timeout: 8000 });
  await ctxA.setOffline(true);
  await pageA.getByRole('link', { name: 'Añadir ingreso' }).click();
  await pageA.getByRole('heading', { name: 'Nuevo ingreso', level: 1 }).waitFor({ timeout: 8000 });
  await pageA.getByLabel('Importe').fill('15');
  await pageA.getByRole('button', { name: 'Efectivo', exact: true }).click();
  await pageA.getByLabel('Nota (opcional)').fill('Regalo');
  await pageA.getByRole('button', { name: 'Guardar ingreso' }).click();
  await pageA.getByRole('heading', { name: 'Carteras', level: 1 }).waitFor({ timeout: 8000 });
  await carterasTotal.getByText(/161,00\s*€/).waitFor({ timeout: 5000 });
  await pageA.getByRole('link', { name: /Efectivo\s+141,00\s*€/ }).waitFor({ timeout: 5000 });
  await carterasTotal.getByText(/Sin conexión · 1 pendiente/).waitFor({ timeout: 8000 });
  await pageA.screenshot({ path: `${SHOTS}/05f-carteras-offline.png`, fullPage: true });
  step('A offline: income 15,00 € (Regalo) added offline → Efectivo 141,00 €, total 161,00 €, 1 pending', true);

  await ctxA.setOffline(false);
  await carterasTotal.getByText(/Sincronizado/).waitFor({ timeout: 15000 });
  await pageB.getByRole('link', { name: 'Ajustes' }).click();
  await pageB.getByRole('button', { name: 'Sincronizar ahora' }).click();
  await pageB.getByText(/Sincronizado/).first().waitFor({ timeout: 10000 });
  await pageB.getByRole('navigation').getByRole('link', { name: 'Carteras' }).click();
  await pageB.getByRole('heading', { name: 'Carteras', level: 1 }).waitFor({ timeout: 8000 });
  await carterasTotalB.getByText(/161,00\s*€/).waitFor({ timeout: 8000 });
  step('A reconnect auto-syncs the offline income; B pulls it → total 161,00 €', true);

  // Edit the income (15,00 → 20,00 €) and delete the transfer from the wallet detail.
  await pageA.getByRole('link', { name: /Efectivo\s+141,00\s*€/ }).click();
  await pageA.getByRole('heading', { name: 'Efectivo', level: 1 }).waitFor({ timeout: 8000 });
  await pageA.getByRole('link', { name: /Regalo/ }).click();
  await pageA.getByRole('heading', { name: 'Editar ingreso', level: 1 }).waitFor({ timeout: 8000 });
  await pageA.getByLabel('Importe').fill('20');
  await pageA.getByRole('button', { name: 'Guardar cambios' }).click();
  await pageA.getByRole('heading', { name: 'Efectivo', level: 1 }).waitFor({ timeout: 8000 });
  await pageA.getByText(/146,00\s*€/).first().waitFor({ timeout: 5000 });

  await pageA.getByRole('link', { name: /Transferencia a Tarjeta/ }).click();
  await pageA.getByRole('heading', { name: 'Editar transferencia', level: 1 }).waitFor({ timeout: 8000 });
  await pageA.getByRole('button', { name: 'Eliminar transferencia' }).click();
  await pageA
    .getByRole('dialog', { name: 'Eliminar transferencia' })
    .getByRole('button', { name: 'Eliminar', exact: true })
    .click();
  await pageA.getByRole('heading', { name: 'Efectivo', level: 1 }).waitFor({ timeout: 8000 });
  await pageA.getByText(/176,00\s*€/).first().waitFor({ timeout: 5000 });
  const transferGoneOnA = (await pageA.getByRole('link', { name: /Transferencia a Tarjeta/ }).count()) === 0;
  await pageA.getByRole('link', { name: 'Volver' }).click();
  await pageA.getByRole('heading', { name: 'Carteras', level: 1 }).waitFor({ timeout: 8000 });
  await carterasTotal.getByText(/166,00\s*€/).waitFor({ timeout: 5000 });
  await pageA.getByRole('link', { name: /Tarjeta\s+-10,00\s*€/ }).waitFor({ timeout: 5000 });
  // Wait until the edit and the deletion have been pushed before phone B syncs.
  await carterasTotal.getByText(/sin sincronizar/).waitFor({ timeout: 4000 }).catch(() => undefined);
  await carterasTotal.getByText(/Sincronizado/).waitFor({ timeout: 12000 });
  await pageA.screenshot({ path: `${SHOTS}/05g-carteras-final.png`, fullPage: true });
  step(
    'A: income edited 15,00 → 20,00 € and transfer deleted → Efectivo 176,00 €, Tarjeta −10,00 €, total 166,00 €',
    transferGoneOnA,
  );

  // Phone B pulls the edit and the deletion.
  await pageB.getByRole('link', { name: 'Ajustes' }).click();
  await pageB.getByRole('button', { name: 'Sincronizar ahora' }).click();
  await pageB.getByText(/Sincronizado/).first().waitFor({ timeout: 10000 });
  await pageB.getByRole('navigation').getByRole('link', { name: 'Carteras' }).click();
  await pageB.getByRole('heading', { name: 'Carteras', level: 1 }).waitFor({ timeout: 8000 });
  await carterasTotalB.getByText(/166,00\s*€/).waitFor({ timeout: 8000 });
  await pageB.getByRole('link', { name: /Efectivo\s+176,00\s*€/ }).waitFor({ timeout: 5000 });
  await pageB.getByRole('link', { name: /Tarjeta\s+-10,00\s*€/ }).waitFor({ timeout: 5000 });
  step(
    'B: pulls the edited income and the deleted transfer → Efectivo 176,00 €, Tarjeta −10,00 €, total 166,00 €',
    true,
  );

  /* --------------------------------- Profile rename syncs -------------------------------- */
  await pageA.getByRole('link', { name: 'Ajustes' }).click();
  const profileInput = pageA.getByLabel(/Nombre con el que se guardan tus gastos/);
  await profileInput.fill('Ana María');
  await pageA.getByRole('button', { name: 'Guardar nombre' }).click();
  await pageA.getByText(/Nombre guardado/).first().waitFor({ timeout: 5000 });
  await pageA.getByText(/Sincronizado/).first().waitFor({ timeout: 10000 });
  await pageA.screenshot({ path: `${SHOTS}/09-settings-profile.png`, fullPage: true });

  await pageB.getByRole('link', { name: 'Ajustes' }).click();
  await pageB.getByRole('button', { name: 'Sincronizar ahora' }).click();
  await pageB.getByText('Ana María').first().waitFor({ timeout: 10000 });
  step('Profile rename on A propagates to B', true);

  /* --------------------------------- Change household PIN --------------------------------- */
  await pageA.getByRole('button', { name: 'Cambiar PIN del hogar' }).click();
  const pinDialog = pageA.getByRole('dialog', { name: 'Cambiar PIN del hogar' });
  const pinInputs = pinDialog.locator('input');
  await pinInputs.nth(0).fill('1234');
  await pinInputs.nth(1).fill('5678');
  await pinInputs.nth(2).fill('5678');
  await pinDialog.getByRole('button', { name: 'Cambiar PIN', exact: true }).click();
  await pageA.getByText(/PIN del hogar actualizado/).first().waitFor({ timeout: 8000 });
  await pinDialog.waitFor({ state: 'detached' });
  step('Settings: household PIN changed from 1234 to 5678', true);

  /* ------------------------- Expired session → PIN re-entry modal ------------------------- */
  const tokenA = await pageA.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const request = indexedDB.open('cartostracker');
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const idb = request.result;
          const get = idb.transaction('meta', 'readonly').objectStore('meta').get('token');
          get.onsuccess = () => {
            resolve(get.result?.value ?? null);
            idb.close();
          };
          get.onerror = () => reject(get.error);
        };
      }),
  );
  const logoutRes = await fetch(`${BASE}/api/auth/logout`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${tokenA}` },
  });
  await pageA.getByRole('button', { name: 'Sincronizar ahora' }).click();
  const reauthDialog = pageA.getByRole('dialog', { name: 'Vuelve a introducir el PIN' });
  await reauthDialog.waitFor({ timeout: 10000 });
  await pageA.screenshot({ path: `${SHOTS}/09b-reauth.png` });
  await reauthDialog.getByPlaceholder('PIN del hogar').fill('5678');
  await reauthDialog.getByRole('button', { name: 'Reconectar' }).click();
  await reauthDialog.waitFor({ state: 'detached', timeout: 10000 });
  await pageA.getByText(/Sincronizado/).first().waitFor({ timeout: 10000 });
  await pageA.getByText('Ninguno').first().waitFor({ timeout: 5000 });
  step(
    'Expired token: sync shows the PIN modal, the new PIN reconnects and sync resumes',
    logoutRes.ok,
  );

  /* -------------------------------- Catalog management UI -------------------------------- */
  await pageA.getByRole('link', { name: /Categorías y subcategorías/ }).click();
  await pageA.getByRole('heading', { name: 'Categorías' }).waitFor();
  await pageA.screenshot({ path: `${SHOTS}/10-categories.png`, fullPage: true });
  await pageA.getByRole('button', { name: 'Nueva categoría' }).click();
  await pageA.getByPlaceholder('Mascotas, Viajes…').fill('Mascotas');
  await pageA.getByRole('dialog').getByRole('button', { name: 'Añadir' }).click();
  await pageA.getByText('Mascotas').first().waitFor({ timeout: 5000 });
  // add a subcategory inside the new category card (last card)
  const newCard = pageA.locator('div.overflow-hidden', { hasText: 'Mascotas' }).last();
  await newCard.getByRole('button', { name: 'Añadir subcategoría' }).click();
  await pageA.getByPlaceholder('Veterinario, Gasolina…').fill('Veterinario');
  await pageA.getByRole('dialog').getByRole('button', { name: 'Añadir' }).click();
  await newCard.getByText('Veterinario').waitFor({ timeout: 5000 });
  await pageA.waitForTimeout(300);

  await pageA.goto(`${BASE}/gasto/nuevo`);
  await pageA.getByRole('heading', { name: 'Nuevo gasto' }).waitFor();
  await pageA.getByRole('button', { name: 'Mascotas', exact: true }).click();
  await pageA.getByRole('button', { name: 'Veterinario', exact: true }).click();
  await pageA.getByLabel('Importe').fill('15');
  await pageA.getByRole('button', { name: 'Guardar gasto' }).click();
  await pageA.getByText(/Sincronizado/).first().waitFor({ timeout: 10000 });

  await pageB.getByRole('link', { name: 'Resumen' }).click();
  await pageB.getByRole('link', { name: 'Ajustes' }).click();
  await pageB.getByRole('button', { name: 'Sincronizar ahora' }).click();
  await pageB.getByText(/Sincronizado/).first().waitFor({ timeout: 10000 });
  await pageB.getByRole('link', { name: 'Resumen' }).click();
  await pageB.getByText(/49,00\s*€/).first().waitFor({ timeout: 5000 });
  await pageB.getByRole('link', { name: /Veterinario/ }).waitFor({ timeout: 5000 });
  step('Catalog: new category + subcategory created offline-capable on A sync to B and accept an expense (49,00 €)', true);

  await pageB.screenshot({ path: `${SHOTS}/11-resumen-B-final.png`, fullPage: true });

  /* --------------------------- Logout on B, then join again ------------------------------ */
  await pageB.getByRole('link', { name: 'Ajustes' }).click();
  await pageB.getByRole('button', { name: 'Cerrar sesión en este dispositivo' }).click();
  const logoutDialog = pageB.getByRole('dialog', { name: 'Cerrar sesión' });
  await logoutDialog.getByRole('button', { name: 'Cerrar sesión', exact: true }).click();
  await pageB.getByRole('heading', { name: 'Entrar en el hogar' }).waitFor({ timeout: 10000 });
  await pageB.getByLabel('Tu nombre').fill('Luis');
  await pageB.getByLabel('PIN del hogar').fill('5678');
  await pageB.getByRole('button', { name: 'Entrar', exact: true }).click();
  await pageB.getByRole('heading', { name: 'Resumen', level: 1 }).waitFor({ timeout: 10000 });
  await pageB.getByText(/49,00\s*€/).first().waitFor({ timeout: 8000 });
  await pageB.getByRole('link', { name: /Veterinario/ }).waitFor({ timeout: 8000 });
  step('B: logout wipes local data, re-joining with the new PIN restores the shared ledger (49,00 €)', true);
} catch (error) {
  console.error('E2E FAILURE:', error);
  results.push({ name: 'exception', ok: false });
  try {
    if (pageA) await pageA.screenshot({ path: `${SHOTS}/99-failure-A.png`, fullPage: true });
    if (pageB) await pageB.screenshot({ path: `${SHOTS}/99-failure-B.png`, fullPage: true });
  } catch {
    // ignore screenshot errors
  }
} finally {
  await browser.close();
  server.kill('SIGTERM');
}

if (problems.length > 0) {
  console.log('\nBrowser problems detected:');
  for (const p of problems) console.log('  -', p);
}
const failed = results.filter((r) => !r.ok);
console.log(
  `\n${results.length - failed.length}/${results.length} steps passed; ${problems.length} browser problem(s)`,
);
console.log(`Screenshots: ${SHOTS}`);
console.log(`Server data/logs: ${RUN_DIR}`);
process.exit(failed.length === 0 && problems.length === 0 ? 0 : 1);
