# Virtex API — NestJS on Node 22. Build from the REPOSITORY ROOT:
#
#   docker build -f apps/backend/api/Dockerfile -t virtex-api .                     the API
#   docker build -f apps/backend/api/Dockerfile --target migrate -t virtex-migrate .  its migrations
#
#   docker run --rm --env-file .env.prod virtex-migrate        (once per release, before the API)
#   docker run -d -p 3000:3000 --env-file .env.prod virtex-api
#
# The migrations run from source with ts-node, exactly as `npm run db:deploy` does in CI
# (migration:reconcile first), so the image that migrates production is the one CI proved against an
# empty database. After them it gives the roles the API and the engine enter with their passwords
# (`db:role-passwords`, from APP_DB_PASSWORD and AI_ENGINE_DB_PASSWORD). The API image carries only the bundle and the production
# dependencies of the root lockfile, runs as an unprivileged user and renders PDFs with the distribution's Chromium.
ARG NODE_VERSION=22

FROM node:${NODE_VERSION}-bookworm-slim AS deps
WORKDIR /repo
# Puppeteer uses the system Chromium of the runtime stage; no browser download at install time.
ENV PUPPETEER_SKIP_DOWNLOAD=1 \
    HUSKY=0 \
    NX_DAEMON=false
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund \
 && npm rebuild argon2 sharp

FROM deps AS build
COPY . .
RUN npx nx build api --configuration=production --skip-nx-cache

# ── production dependencies: the ROOT lockfile, with its overrides ──────────────────────────────
# Not the package.json webpack generates: it copies the root's overrides without their context
# (`$axios`, nested peers) and npm refuses it (EOVERRIDE, ERESOLVE). Installed from the root lock,
# the runtime carries exactly the versions CI tested.
FROM node:${NODE_VERSION}-bookworm-slim AS prod-deps
WORKDIR /repo
ENV PUPPETEER_SKIP_DOWNLOAD=1 HUSKY=0
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund \
 && npm rebuild argon2 sharp \
 && npm cache clean --force

# ── migrations: the source tree and its toolchain ────────────────────────────────────────────────
FROM deps AS migrate
COPY . .
USER node
CMD ["npm", "run", "db:deploy"]

# ── runtime ──────────────────────────────────────────────────────────────────────────────────────
FROM node:${NODE_VERSION}-bookworm-slim AS runtime
ENV NODE_ENV=production \
    PUPPETEER_SKIP_DOWNLOAD=1 \
    PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium \
    XDG_CONFIG_HOME=/tmp/.config \
    XDG_CACHE_HOME=/tmp/.cache \
    PORT=3000
# XDG_*: where Chromium keeps its own. Without a place to write, its crash handler does not start, and
# whether the browser outlives that is a race: the same image printed on one machine and not on another.
# Chromium for the printed documents (invoice-renderer.service.ts); fonts so they print in Spanish.
RUN apt-get update \
 && apt-get install -y --no-install-recommends chromium fonts-liberation fonts-dejavu-core ca-certificates tini \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=prod-deps /repo/node_modules ./node_modules
COPY --from=build /repo/dist/apps/backend/api/ ./
# Last, so that a new version does not rebuild the layers above it.
ARG APP_VERSION=""
ARG GIT_COMMIT=""
ENV APP_VERSION=${APP_VERSION} GIT_COMMIT=${GIT_COMMIT}
USER node
# The only place it writes (Chromium's profile, uploads in transit): the rest of the filesystem can be
# mounted read-only. As a volume, so that a platform that mounts an empty one keeps its permissions.
VOLUME ["/tmp"]
EXPOSE 3000
# Liveness only: readiness (database, Redis) is the orchestrator's probe of /health/ready.
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/'+(process.env.API_PREFIX||'api/v1')+'/health/live').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "main.js"]
