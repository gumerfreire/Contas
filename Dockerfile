# syntax=docker/dockerfile:1

# ---------------------------------------------------------------------------
# 1. Build: install all workspace dependencies and compile shared, server, web
# ---------------------------------------------------------------------------
FROM node:22-bookworm-slim AS build
WORKDIR /app

COPY package.json package-lock.json ./
COPY shared/package.json ./shared/
COPY server/package.json ./server/
COPY web/package.json ./web/
# All native dependencies (better-sqlite3, sharp, rolldown/esbuild) ship prebuilt
# platform binaries as optional dependencies, so install scripts are not needed.
RUN npm ci --no-audit --no-fund --ignore-scripts

COPY shared ./shared
COPY server ./server
COPY web ./web
RUN npm run build -w @cartostracker/shared \
 && npm run build -w @cartostracker/server \
 && npm run build -w @cartostracker/web

# ---------------------------------------------------------------------------
# 2. Production dependencies: only the server workspace (+ shared)
# ---------------------------------------------------------------------------
FROM node:22-bookworm-slim AS prod-deps
WORKDIR /app

COPY package.json package-lock.json ./
COPY shared/package.json ./shared/
COPY server/package.json ./server/
COPY web/package.json ./web/
# better-sqlite3 ships prebuilt binaries for linux-x64/arm64, so no native build
# toolchain is needed as long as install scripts are skipped here.
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund \
      --workspace @cartostracker/server --include-workspace-root=false

# ---------------------------------------------------------------------------
# 3. Runtime: API + built PWA, SQLite on /app/data, CSV snapshots on /app/exports
# ---------------------------------------------------------------------------
FROM node:22-bookworm-slim AS runtime

ENV NODE_ENV=production \
    PORT=3000 \
    HOST=0.0.0.0 \
    DATA_DIR=/app/data \
    EXPORTS_DIR=/app/exports \
    WEB_DIST=/app/web/dist

WORKDIR /app

COPY --from=prod-deps /app/node_modules ./node_modules
COPY shared/package.json ./shared/package.json
COPY server/package.json ./server/package.json
COPY --from=build /app/shared/dist ./shared/dist
COPY --from=build /app/server/dist ./server/dist
COPY --from=build /app/web/dist ./web/dist

RUN mkdir -p /app/data /app/exports

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/api/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "server/dist/index.js"]
