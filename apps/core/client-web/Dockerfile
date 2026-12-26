# Virtex web — the ERP (/) and the point of sale (/pos/) as static files behind nginx.
# Build from the REPOSITORY ROOT; the deployment's values are baked in at build time
# (tools/generate-environment.mjs refuses to build without the required ones):
#
#   docker build -f apps/core/client-web/Dockerfile \
#     --build-arg API_URL=https://api.example.do/api/v1 \
#     --build-arg RECAPTCHA_V3_SITE_KEY=… \
#     -t virtex-web .
#   docker run -d -p 8080:8080 virtex-web
ARG NODE_VERSION=22

FROM node:${NODE_VERSION}-bookworm-slim AS build
WORKDIR /repo
ENV PUPPETEER_SKIP_DOWNLOAD=1 HUSKY=0 NX_DAEMON=false
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY . .
ARG API_URL
ARG RECAPTCHA_V3_SITE_KEY
ARG VAPID_PUBLIC_KEY=""
ARG GOOGLE_MAPS_API_KEY=""
ARG POS_URL=/pos/
ARG ERP_URL=/
ARG APP_VERSION=""
ARG GIT_COMMIT=""
RUN node tools/generate-environment.mjs \
 && node tools/generate-environment.mjs --app=pos \
 && npx nx build client-web --configuration=production --skip-nx-cache \
 && npx nx build pos --configuration=production --skip-nx-cache

FROM nginxinc/nginx-unprivileged:1.27-alpine AS runtime
COPY apps/core/client-web/deploy/nginx.conf /etc/nginx/conf.d/default.conf
COPY apps/core/client-web/deploy/security-headers.conf /etc/nginx/snippets/security-headers.conf
COPY --from=build /repo/dist/apps/core/client-web/browser/ /usr/share/nginx/html/
COPY --from=build /repo/dist/apps/pos/browser/ /usr/share/nginx/html/pos/
EXPOSE 8080
# The only place nginx writes: the rest of the filesystem can be mounted read-only.
VOLUME ["/tmp"]
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:8080/healthz || exit 1
