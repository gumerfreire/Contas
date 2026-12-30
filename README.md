# Contas

A small, self-hosted **household money tracker PWA**: expenses, wallets with real balances,
incomes between them and transfers. It installs on Android, keeps working with no connection at
all (including opening from the home-screen icon) and syncs automatically with your own server
when it can reach it.

Built for a Spanish-speaking household: the whole interface is in Spanish, amounts are in euros
and the default categories/wallets are Spanish and fully editable.

## Features

- **Expenses** with amount, category, subcategory (required), date, wallet, optional note, and
  the member who entered it.
- **Carteras (wallets) with balances**: each wallet has an opening balance and its current
  balance is computed locally as
  `saldo inicial + ingresos − gastos + transferencias recibidas − transferencias enviadas`.
  The **Carteras** tab shows the total and every active wallet, with two explicit actions —
  **Añadir ingreso** and **Transferir** — instead of the "+" button (which stays for expenses).
  Tapping a wallet opens its detail: balance breakdown and the list of its movements (expenses,
  incomes, transfers), each one tappable to edit or delete.
- **Incomes** (amount, wallet, date, optional note) and **transfers** (amount, origin wallet,
  destination wallet, date, optional note; the two wallets must differ). Both sync, work offline
  and use tombstones for deletions, exactly like expenses. They affect wallet balances only:
  Resumen and Análisis stay expense-only, so income/transfers never distort your spending stats.
- **Shared household ledger**: every phone sees the same data; each entry records who created
  it and who last edited it. Anyone in the household can edit or delete.
- **Offline-first**: the app shell is precached by a service worker and all data lives in
  IndexedDB, so you can open the app, browse the month's list and charts, wallets and movements,
  and add/edit/delete anything with no connection. Changes are queued and pushed automatically
  once the server is reachable (on reconnect, on app resume, every 30 s while open, and with a
  manual "Sincronizar ahora").
- **Sync**: a single `POST /api/sync` pushes the local outbox and pulls remote changes using a
  cursor. Conflicts resolve by **last write wins** per record; deletes are tombstones. If an
  edit loses, the client silently adopts the server version.
- **Resumen**: month picker, total for the selected month, comparison with the previous month,
  and the list of that month's expenses grouped by day, with full-text search, filters by
  category/wallet/member, a total for the filtered set, pending-sync markers, and tap-to-edit.
- **Análisis**, in this order: month picker; "Por categoría" donut + legend where each category
  shows its variation against the previous month (e.g. `+20 % vs noviembre`, red when spending
  grows, green when it drops); "Top subcategorías" horizontal bars for the month; "Últimos 6
  meses" bar chart ending at the selected month with its own filters (category/wallet/member,
  "Limpiar filtros" and a filtered `N gastos · total` line) that affect **only** that chart;
  and an "Exportar" card at the bottom that downloads the whole selected month as
  `gastos-YYYY-MM.csv` with the same layout as the server snapshots — generated in the browser,
  so it works offline too.
- **Navigation**: bottom bar with Resumen · Carteras · Análisis · Ajustes, plus the floating "+"
  button for a new expense. Everything is computed from the local IndexedDB data, so the whole
  app works offline.
- **Settings**: profile name, sync status, install button, members, categories/subcategories,
  wallets (name, opening balance, order, archive), change household PIN, log out of this device.
- **Readable data outside the app**: SQLite is the source of truth, and the server keeps
  `exports/gastos-*.csv`, `exports/ingresos-*.csv` and `exports/transferencias-*.csv` up to date,
  plus a daily SQLite backup.
- **Household identity**: the first phone creates the household (name + PIN). Other phones join
  with a name and the same PIN; each phone remembers its member name. A member is created
  automatically the first time a name is used.

Out of scope: budgets, recurring expenses, CSV import, receipt photos, individual
passwords/roles, multiple currencies, public internet exposure.

## Architecture

```
shared/   TypeScript types + zod schemas and helpers shared by server and web
server/   Fastify + better-sqlite3 API, static hosting of the built PWA, CSV snapshots/backups
web/      React + Vite + TypeScript PWA (Dexie/IndexedDB, React Router, Recharts, Tailwind)
e2e/      Optional Playwright end-to-end check (two browsers, offline mode, sync)
scripts/  Icon generator (sharp)
```

- **Server** – Node 22+, Fastify 5, SQLite (`better-sqlite3`, WAL mode). Tables: `members`,
  `sessions`, `categories`, `subcategories`, `wallets` (with `initial_balance_cents`),
  `expenses`, `incomes`, `transfers`, `meta`. Every syncable row carries a global `seq` used by
  the pull cursor. Schema migrations run automatically on startup (v2 added the opening balance
  and the `incomes`/`transfers` tables). The same process serves the built PWA.
- **Web** – the UI only reads from IndexedDB (via Dexie live queries), never directly from the
  network. Each local row has a `_dirty` flag; the sync engine collects dirty rows (the
  outbox), posts them together with the last cursor and merges the response. Wallet balances are
  derived from the local tables with a pure helper (`web/src/lib/wallets.ts`).
- **Auth** – the household PIN is hashed with scrypt. Joining returns an opaque session token
  (stored hashed on the server, kept on the phone). The token is cached locally so the app opens
  offline; if the server later rejects it (401), a modal asks for the PIN again while unsynced
  changes stay safe on the device. Wrong PIN attempts are rate-limited (8 per 10 minutes).

### Sync rules

1. Client sends `{ cursor, deviceId, changes: { members, categories, subcategories, wallets,
   expenses, incomes, transfers } }`.
2. The server applies changes in a single transaction, parents first (members → categories →
   wallets → subcategories → expenses → incomes → transfers), comparing `updatedAt`: a row is
   accepted only if its `updatedAt` is **strictly newer** than the stored one. Equal timestamps
   keep the server copy.
3. Every written row gets the next global `seq`. The response contains all rows with
   `seq > cursor` (including the just-accepted writes) plus the current server version of any
   row whose incoming change was rejected as stale. The new cursor is the current global `seq`.
4. Catalog rows are only archived, never hard-deleted, so offline edits keep valid references.
   The server validates referential integrity (category, subcategory belonging to that
   category, wallet on expenses/incomes, both wallets on transfers, and `from ≠ to` on
   transfers); an invalid batch rolls back as a whole.
5. Expenses, incomes and transfers track `createdBy` (session member at insert), `updatedBy`
   (session member of the last accepted write) and `deviceId`. Amounts are integer cents.

### Wallet balance rules

- Current balance = opening balance + incomes − expenses + transfers received − transfers sent.
- Opening balances may be `0` or negative (e.g. a credit card in debt); balances may be
  negative and are shown in red. Editing a wallet's opening balance adjusts the balance directly
  (it is not a movement).
- Deleted (tombstoned) movements are ignored. Archived wallets keep their movements and can be
  opened, but are hidden from the Carteras tab and excluded from the total.
- Incomes and transfers never change the Resumen/Análisis totals, which only count expenses.

## Deploying on your server

Requirements: Docker Engine with the Compose plugin, and an HTTPS entry point of your choice in
front of the container (for example Tailscale Serve). The PWA needs HTTPS with a trusted
certificate to be installable and to run offline; plain HTTP on a LAN IP is not enough.

```bash
# 1. Get the code onto the server and go into the folder
git clone <your-repo-url> contas    # or copy this folder (no build output included)
cd contas

# 2. Build the image and start the container (creates ./data and ./exports on the host)
docker compose up -d --build

# 3. Check it is alive (loopback-only port published by compose)
curl http://127.0.0.1:3010/api/health      # {"ok":true}
```

A fresh checkout contains no data: `data/` (empty SQLite database `contas.db`) and `exports/`
are created automatically on the first start, and the first phone that opens the app creates
the household ("Crea vuestro hogar"). Those folders, `node_modules`, `dist`, `.env` and the E2E
screenshots are git-ignored, so they never end up in the repository.

The compose file pins `runtime: runc` for this service. That is harmless on a standard Docker
install and needed when the daemon's default runtime is set to something unavailable (for
example `"default-runtime": "nvidia"` without `nvidia-container-runtime` installed, which fails
with `OCI runtime create failed ... executable file not found in $PATH`). Contas needs no GPU.

### Upgrading from v1 (Cartostracker)

- Deploy the new code the usual way (`git pull && docker compose up -d --build`) keeping the
  same `./data` and `./exports` volumes. The old container name was `cartostracker`; the new one
  is `contas`, and the loopback debugging port is now `127.0.0.1:3010:3000` (it was `3000`). If
  you used `tailscale serve ... http://127.0.0.1:3000`, either point it to `3010` or let
  TSDProxy publish `https://contas.<your-tailnet>.ts.net` with the labels now in the compose
  file.
- On startup the server looks for `data/contas.db` and, if it does not exist but the v1 file
  `data/cartostracker.db` does, renames it (with its `-wal`/`-shm` files) to `contas.db` and
  migrates the schema to v2. Existing wallets start with a `0,00 €` opening balance and no
  incomes/transfers; nothing is lost. You can then edit each wallet's opening balance in
  Ajustes → Carteras if you want to reflect what was in it before.
- Phones that had the old PWA installed update in place the next time they open it online: the
  icon renames to "Contas" and the local database is upgraded (Dexie v2). The internal
  browser-storage key is deliberately kept from v1 so unsynced local changes are not lost.
- In-app CSV exports from v1 (`gastos-*.csv`) keep working; server exports gain the new
  `ingresos-*` and `transferencias-*` families.

### About the Docker image

Nothing needs to be converted or mounted manually: the `Dockerfile` is a multi-stage build that
compiles `shared`, `server` and the PWA inside the image and runs as a single container serving
both the API and the static PWA. `docker compose up -d --build` builds it for you. If you prefer
plain Docker commands:

```bash
docker build -t contas:latest .

docker run -d --name contas --restart unless-stopped \
  -p 127.0.0.1:3010:3000 \
  -v "$PWD/data:/app/data" -v "$PWD/exports:/app/exports" \
  -e TZ=Europe/Madrid contas:latest
# add `--runtime runc` only if your daemon's default runtime is not runc (see the note above)
```

(The compose file also adds the TSDProxy labels and the shared `tsdproxy` network; with plain
`docker run` add
`--label tsdproxy.enable=true --label tsdproxy.name=contas --label tsdproxy.port.1=443/https:3000/http --network tsdproxy`
if you want TSDProxy to publish it.)

The only things that must persist outside the container are the two volumes: `./data` (SQLite
database) and `./exports` (CSV snapshots and backups). Everything else lives in the image.

Building on the server is fine for a personal setup. Optionally you can build the image once on
your machine and publish it to a registry (GitHub Container Registry, Docker Hub…), so the
server only pulls it: run
`docker buildx build --platform linux/amd64,linux/arm64 -t ghcr.io/<your-user>/contas:latest --push .`,
then in `docker-compose.yml` replace `build: .` with
`image: ghcr.io/<your-user>/contas:latest` (the `runtime: runc` line stays).

### Ports

- **Inside the container** the app always listens on **3000** (`PORT=3000` in the image and in
  the `tsdproxy.port.1` label). You don't need to change it to avoid clashes with other apps:
  each container has its own network namespace, so several services can listen on 3000 inside
  their containers at the same time.
- **On the host**, compose publishes it only on loopback as `127.0.0.1:3010:3000` — for local
  checks (`curl http://127.0.0.1:3010/api/health`). Only the host side (`3010`) needs to be
  unique on the machine and you can change it freely (e.g. `127.0.0.1:3100:3000`); TSDProxy
  does not use this mapping.

### HTTPS with TSDProxy (recommended)

`docker-compose.yml` already carries the TSDProxy labels and joins a shared network:

```yaml
labels:
  tsdproxy.enable: 'true'
  tsdproxy.name: 'contas'
  tsdproxy.port.1: '443/https:3000/http'
networks:
  - default
  - tsdproxy
```

With TSDProxy running, the app is published as **https://contas.<your-tailnet>.ts.net** (valid
certificate, tailnet-only). TSDProxy runs as its own container with access to the Docker socket;
it only needs a network path to Contas on port 3000:

1. **Shared network (what the compose file expects).** The first `docker compose up` creates a
   Docker network called `tsdproxy`. Attach TSDProxy to it — either add it to the TSDProxy
   compose file:

   ```yaml
   services:
     tsdproxy:
       image: almeidapaulopt/tsdproxy:2
       volumes:
         - /var/run/docker.sock:/var/run/docker.sock
         - tsdproxy-data:/data
         - ./config:/config
       ports:
         - '127.0.0.1:8080:8080'
       extra_hosts:
         - 'host.docker.internal:host-gateway'
       restart: unless-stopped
       networks:
         - default
         - tsdproxy

   networks:
     tsdproxy:
       external: true

   volumes:
     tsdproxy-data:
   ```

   or, if TSDProxy is already running: `docker network connect tsdproxy <tsdproxy-container>`.

   And in TSDProxy's `./config/tsdproxy.yaml`, make auto-detection prefer the container's
   internal IP (the key setting for a shared network):

   ```yaml
   docker:
     local:
       host: unix:///var/run/docker.sock
       targetHostname: host.docker.internal
       tryDockerInternalNetwork: true
       defaultProxyProvider: default
   ```

   TSDProxy then reaches `http://<contas-container-ip>:3000` directly; the loopback port
   `3010` is not involved.

2. **Default TSDProxy mode (host gateway), without a shared network.** TSDProxy reaches
   containers through `host.docker.internal:<published host port>`, so a loopback-only mapping
   does not work: publish the app on an interface the Docker gateway can reach (for example
   change the mapping to `'3010:3000'`) and keep `targetHostname: host.docker.internal` with
   `extra_hosts: host.docker.internal:host-gateway` on the TSDProxy container. Plain HTTP is
   then also reachable on the other host interfaces at port 3010.

Restart TSDProxy after changing its config, run `docker compose up -d` for Contas, and the new
machine should appear in the TSDProxy dashboard (authenticate it the first time, or configure
an auth key/OAuth in TSDProxy). Its address is `https://contas.<your-tailnet>.ts.net`.

### Alternative: Tailscale Serve on the host

If you prefer the host's own Tailscale client instead of TSDProxy:

```bash
tailscale serve --bg --https=443 http://127.0.0.1:3010
tailscale serve status                      # shows the https://<machine>.<tailnet>.ts.net URL
```

(The TSDProxy labels are harmless when TSDProxy is not running.)

### Installing on Android

1. Connect the phone to Tailscale (needed the first time, and whenever the phone is away from
   home) and open the app URL in Chrome (`https://contas.<your-tailnet>.ts.net` with TSDProxy, or
   `https://<machine>.<your-tailnet>.ts.net` with Tailscale Serve).
2. Install it: **Ajustes → Instalar Contas** if the button appears, or Chrome menu **⋮ →
   Instalar aplicación / Añadir a pantalla de inicio**.
3. First phone: "Crea vuestro hogar" with your name and a household PIN (4+ characters).
4. Other phones: open the URL, choose "Entrar en el hogar", enter your name and the PIN.
5. After that, open Contas from the home screen. It opens with no connection and queues
   everything until Tailscale/the server is reachable again.

### Data, exports and backups

Host folders (bind mounts):

| Host folder | Container path | Contents |
|---|---|---|
| `./data` | `/app/data` | `contas.db` (+ WAL files) — the SQLite database |
| `./exports` | `/app/exports` | CSV snapshots and SQLite backups |

- `exports/gastos-completo.csv` + `exports/gastos-YYYY-MM.csv` — live expenses (and per month).
- `exports/ingresos-completo.csv` + `exports/ingresos-YYYY-MM.csv` — live incomes.
- `exports/transferencias-completo.csv` + `exports/transferencias-YYYY-MM.csv` — live transfers.
- Snapshots are rewritten within ~1.5 s of a sync that changed data; month files with no rows
  left are removed automatically.
- `exports/backups/contas-YYYY-MM-DD.db` — consistent SQLite copy (`VACUUM INTO`) created at
  startup, refreshed hourly, one file per local day, newest 30 kept. The date uses `TZ`
  (`Europe/Madrid` by default, override with `TZ=... docker compose up -d`).

CSV format: UTF-8 with BOM, `;` separator, CRLF line endings and comma decimals, so it opens
directly in Spanish Excel/Calc/Sheets. Columns:

```
fecha;categoria;subcategoria;cartera;importe_eur;usuario;nota;creado_por;creado_en;editado_por;actualizado_en;id
2026-12-29;Alimentación;Supermercado;Efectivo;23,50;Ana;Compra semanal;Ana;2026-12-29T20:00:00.000Z;Ana;2026-12-29T20:00:00.000Z;…

fecha;cartera;importe_eur;usuario;nota;creado_por;creado_en;editado_por;actualizado_en;id
2026-12-01;Efectivo;1200,00;Ana;Nómina;Ana;2026-12-01T09:00:00.000Z;Ana;2026-12-01T09:00:00.000Z;…

fecha;cartera_origen;cartera_destino;importe_eur;usuario;nota;creado_por;creado_en;editado_por;actualizado_en;id
2026-12-05;Efectivo;Tarjeta;30,00;Ana;Ahorro;Ana;2026-12-05T10:00:00.000Z;Ana;2026-12-05T10:00:00.000Z;…
```

`creado_en` / `actualizado_en` are UTC ISO timestamps. `importe_eur` uses a decimal comma.
Deleted rows are not exported (kept as tombstones in SQLite). To restore, stop the container,
copy a backup over `data/contas.db` (removing `-wal`/`-shm` files) and start it again.

### Environment variables

| Variable | Default in the image | Purpose |
|---|---|---|
| `PORT` | `3000` | HTTP port inside the container (the target of the `tsdproxy.port.1` label) |
| `HOST` | `0.0.0.0` | Bind address inside the container |
| `DATA_DIR` | `/app/data` | SQLite location |
| `EXPORTS_DIR` | `/app/exports` | CSV snapshots and backups location |
| `WEB_DIST` | `/app/web/dist` | Built PWA served as static files (omit to run API only) |
| `TZ` | `Europe/Madrid` (compose) | Timezone for backup file names |

### Updating

```bash
git pull            # or copy the new sources
docker compose up -d --build
```

The PWA updates itself on the phone the next time it is opened online (the service worker uses
`autoUpdate` + `skipWaiting`/`clientsClaim`). Data migrations run automatically on startup.

## API overview

All endpoints are JSON under `/api`. Protected routes need `Authorization: Bearer <token>`.

| Method & path | Auth | Description |
|---|---|---|
| `GET /api/health` | – | `{ ok: true }` |
| `GET /api/status` | – | `{ configured, appName, version }` (`appName: "Contas"`) |
| `POST /api/setup` | – | Create household: `{ name, pin }` → `{ token, member }` (409 if configured) |
| `POST /api/auth/join` | – | Join/create member: `{ name, pin }` → `{ token, member }` |
| `POST /api/auth/logout` | ✓ | Revoke the token used |
| `GET /api/me` | ✓ | Current member |
| `PUT /api/household/pin` | ✓ | `{ currentPin, newPin }` |
| `POST /api/sync` | ✓ | Push + pull (see sync rules above) |

Errors are `{ error: string, code: string }` (plus `issues` for validation errors), with codes
such as `pin_incorrecto`, `demasiados_intentos`, `ya_configurado`, `sesion_invalida`,
`referencia_invalida`, `transferencia_invalida`, `validacion`.

## Local development

Requires Node 22+ (developed with Node 26) and npm.

```bash
npm install

# API + static in watch mode (http://localhost:3000, API only unless web/dist exists)
npm run dev:server

# Vite dev server with HMR and /api proxy (http://localhost:5173) — second terminal
npm run dev:web

# Production-style build + run everything from one process
npm run build
npm start
```

Useful scripts (run from the repo root):

| Script | What it does |
|---|---|
| `npm run build` | Builds shared → server → web (including the service worker) |
| `npm run typecheck` | TypeScript checks for all workspaces |
| `npm test` | Server tests (Vitest, 39 tests) + web tests (Vitest + fake-indexeddb, 29 tests) |
| `npm run test:e2e` | Builds and runs the Playwright two-phone scenario in `e2e/` |
| `npm run icons` | Regenerates PNG/SVG icons from `scripts/generate-icons.mjs` |

First-time E2E setup:

```bash
cd e2e && npm install && npx playwright install chromium && cd ..
npm run test:e2e
```

The E2E run spawns the built server on port 3199 with a throw-away data directory (override with
`E2E_PORT`) and drives two browser contexts through: household creation, joining, service-worker
precache check, offline reload, offline create/edit, reconnect auto-sync, last-write-wins
resolution, tombstone deletion, manual sync, profile rename, PIN change, expired-token re-entry,
catalog management, logout + re-join, the Resumen list filters/search, the Análisis tab (section
order, legend variation vs the previous month, filters affecting only "Últimos 6 meses",
"Limpiar filtros", and a real CSV download of the whole month while a filter is active), and
the Carteras flow (balances from expenses, adding an income, a transfer between wallets, wallet
detail with breakdown and movements, offline income sync, editing an income and deleting a
transfer on one phone and seeing it on the other, with Resumen totals unaffected). Screenshots
land in `e2e/screenshots/`. All 35 steps pass locally.

## Repository and CI

Everything needed to build and deploy is tracked in Git; `.gitignore` keeps out dependencies,
build output, runtime data and local config (see the list in "Deploying on your server").

`.github/workflows/ci.yml` runs on every push and pull request:

- **test**: `npm ci`, `npm run typecheck`, `npm test`, `npm run build`, then the Playwright
  end-to-end scenario (`e2e/`, with Chromium installed on the runner).
- **docker**: `docker build -t contas:ci .` to confirm the image still builds.

The E2E job is the slowest one; if you want faster feedback while developing you can delete it
from the workflow or gate it with `if:` conditions.

## Notes and limitations

- **Identity model**: anyone who knows the household PIN can enter under any member name. That
  is deliberate for a family app; the PIN is not a strong authentication boundary. Keep the app
  reachable only through your private network (the compose file binds it to loopback).
- **Last write wins** relies on phone clocks; a device with a significantly wrong clock can make
  edits win or lose unexpectedly. Timestamps are kept UTC ISO strings and a device's new edit is
  always at least 1 ms newer than the version it had seen.
- **Background sync while the app is fully closed** is not implemented; queued changes sync as
  soon as the app is opened again (or is already open in the background and resume/reconnect
  events fire).
- **Incomes and transfers** only affect wallet balances. Resumen and Análisis (and their CSV
  export) remain expense-only; there is no income/expense netting or budgeting yet.
- **Archiving** categories, subcategories and wallets hides them from the pickers (and archived
  wallets from the Carteras tab and total) but keeps them valid on old movements and during
  sync. Duplicate names are rejected case-insensitively.
- **Single currency** EUR, amounts stored as integer cents, max 9.999.999,99 € (opening balances
  may also be negative, down to −9.999.999,99 €).
- **Backup retention** is 30 daily files; CSV snapshots are regenerated from live data on every
  sync that changed something.
- The container runs as root so bind-mounted `./data` and `./exports` work without UID mapping.
