# Deployment

How a Virtex environment is built from source. Everything here is executable — if a step in this
document does not work, the step is wrong, not the reader.

## What changed and why it matters

Three things used to make a reproducible deployment impossible:

- **No baseline migration.** The schema only existed where somebody had once run TypeORM's
  `synchronize`. `migration:run` against an empty database failed on the first foreign key,
  because every migration in the folder extended tables that nothing created. There is now a
  `BaselineSchema` migration generated from the entity definitions, and `npm run check:schema-drift`
  proves in CI that it stays in step with them.
- **No production frontend environment.** `environment.ts` shipped `production: false` and
  `apiUrl: 'http://localhost:3000/api/v1'`, and the production build configuration had no
  `fileReplacements`, so a production bundle pointed at the developer's own machine.
  `tools/generate-environment.mjs` now writes the real values before the build and fails loudly
  when they are missing.
- **`npm ci` did not resolve.** `dockview-angular` declares a peer dependency on Angular ≥ 21
  while the workspace is on Angular 20 (which is what `@nx/angular` 22.1.3 supports). The peer is
  pinned through `overrides` in `package.json`; the API surface actually consumed — `DockviewApi`,
  `DockviewComponent`, `DockviewGroupPanel`, `IDockviewPanel` — is stable across that range.

## Prerequisites

| Component  | Version | Notes |
| ---------- | ------- | ----- |
| Node.js    | 22      | Stated by `.nvmrc`. |
| PostgreSQL | 16      | Stated by `deploy/versions.json`. `uuid-ossp` and `pgcrypto` are created by the baseline migration. |
| Redis      | 7.0     | Stated by `deploy/versions.json`, with Amazon's equivalent. Sessions, rate limiting, plan-limit counters, job queues. |
| ClamAV     | 1.0+    | `clamd` and `freshclam`. Every file people send is scanned before it is kept (§4d). Not needed in development. |
| pgvector   | 0.5+    | Optional. Enables duplicate-product detection by photo. |
| Python     | 3.12    | Only for the AI engine container (`apps/ai-engine`). |

## 1. Configure the backend

Copy `.env.example` to `.env` and fill it in. The application validates its configuration at boot
and refuses to start when a required value is missing or looks like a placeholder — a process that
cannot authenticate securely must not accept traffic.

Generate each secret independently:

```bash
openssl rand -hex 32
```

`NODE_ENV` must be exactly `development` or `test` for the built-in development fallbacks to be
available. Every other value — including unset — is treated as a real deployment.

## 2. Run the migrations

```bash
npm run migration:run
```

Safe on an empty database and on one that predates the baseline: the baseline detects an existing
schema and adopts the migration history without touching anything.

`migration:run` first runs `migration:reconcile` (`tools/db/reconcile-migration-renames.ts`). It
rewrites the recorded identity of every migration that was renamed after it shipped, as listed in
`tools/db/migration-renames.json`, so a renamed migration is recognised as applied instead of
running twice. It is idempotent and does nothing on an empty database. If you run TypeORM directly
instead of through `npm run migration:run`, run `npm run migration:reconcile` first.

Every migration must have a unique 13-digit timestamp that matches its class name;
`npm run verify:migration-identities` enforces it in CI. To rename a migration that has shipped,
rename the file and class, then append the old and new identity to `migration-renames.json`.

To verify the migrations and entities still agree (this is what CI runs):

```bash
npm run check:schema-drift
```

## 3. Build the frontend

The production bundle needs deployment-specific values compiled into it:

```bash
export API_URL="https://api.example.com/api/v1"
export RECAPTCHA_V3_SITE_KEY="6Lc..."
export VAPID_PUBLIC_KEY="B..."        # optional; omit to disable web push

npm run build:client-web
```

`build:client-web` runs `tools/generate-environment.mjs` first. It fails the build — rather than
substituting a default — when `API_URL` or `RECAPTCHA_V3_SITE_KEY` is missing, and rejects a
non-HTTPS `API_URL`, because session cookies are issued `Secure` and a plain-HTTP API can never
hold a session.

## 4. Same-ORIGIN requirement

**The API and the web client must be served from the same origin.**

This section previously said "same site" and offered "a subdomain fronted by the same origin" as an
option. Same-site is not sufficient, and the subdomain wording was ambiguous enough to be read as
`api.example.com` alongside `app.example.com`, which does not work. Two independent reasons:

1. **Session cookies.** They are `HttpOnly; Secure; SameSite=Lax`, and a browser does not attach
   `SameSite=Lax` cookies to cross-site XHR at all.
2. **The CSRF cookie.** It is issued as `__Host-XSRF-TOKEN`, which by definition carries no
   `Domain` attribute — it is host-only. The SPA reads it from `document.cookie` on its OWN origin
   and copies it into the `X-XSRF-TOKEN` header. Served from a different host, the client cannot
   see the cookie, sends no header, and every state-changing request answers `403 Invalid CSRF
   Token`. The prefix is not optional: without it a compromised sibling subdomain could overwrite
   the cookie, which is precisely what the signed double-submit exists to prevent.

Supported topologies:

- A path prefix on the same origin: `https://app.example.com/api/v1` (recommended).
- A reverse proxy that fronts both the SPA and the API under one hostname.

Not supported: the client on one host and the API on another, whatever the shared registrable
domain. Note that the repository README describes deploying `client-web` to Render as a standalone
static site — that is a separate origin, and authentication cannot work that way.

Set `CORS_ORIGIN` and `FRONTEND_URL` to the client's origin, and `API_URL` to the API's base URL
including the version prefix.

### The point of sale on the same origin

The point of sale (`apps/pos`) is a separate bundle under the SAME origin, by default at `/pos/`
(`https://app.example.com/pos/`). That is what lets it read the CSRF cookie and send the session, and
it is also what makes one sign-in valid for both applications. Build it with
`API_URL=… RECAPTCHA_V3_SITE_KEY=… npm run build:pos` (base href `/pos/`), serve
`dist/apps/pos/browser` under `/pos/` with SPA fallback to `/pos/index.html` and the headers in
`apps/pos/public/serve.json`. If you mount it elsewhere, set `POS_URL` for the ERP build so its
*Punto de venta* link points there. See `docs/pos.md`.

## 4b. Identity-provider redirect URIs

Every OIDC provider — the built-in social ones and each customer's enterprise IdP — must have BOTH
of these registered:

- `{API_PUBLIC_URL}/auth/{provider}/callback` (or `/auth/sso/{idpId}/callback`) — sign-in.
- `{API_PUBLIC_URL}/auth/step-up/sso/callback` — **re-authentication for sensitive actions.**

The second one is new. Accounts provisioned through SSO have no local password and no TOTP secret,
so they cannot answer a password or OTP step-up challenge; they re-authenticate against their own
identity provider with `prompt=login`. Without this redirect URI registered, an SSO tenant's
administrators cannot invite users, edit them, revoke sessions, create subsidiaries, open the
billing portal or change their own email.

Set `CORS_ORIGIN` and `FRONTEND_URL` to the client's origin, and `API_URL` to the API's base URL
including the version prefix.

## 4c. Stored files

Everything people upload — attachments, supplier bills, audit evidence, the document repository,
received mail, product photos, people's photos and company logos — is kept in one S3 bucket.
Outside `development` and `test` there is no other driver: `STORAGE_DRIVER` is `s3` by default
and any other value stops the boot, because the local driver keeps files on one container's disk,
where another replica cannot read them and the next deploy deletes them.

| Variable | Required | Notes |
| --- | --- | --- |
| `AWS_S3_BUCKET_NAME` | yes | A private bucket: Block Public Access on, no policy granting public reads, no website hosting. Only the API reads it. |
| `AWS_REGION` | yes | The bucket's region. |
| `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` | no | Leave both unset on AWS: the SDK takes the credentials of the task's or the instance's role, so there is no long-lived key to store or rotate. Both or neither; one without the other stops the boot. |
| `API_PUBLIC_URL` | yes | The API's public **https** address as a browser reaches it, prefix included. Links to files are built on it. |
| `STORAGE_LINK_TTL_SECONDS` | no | How long a link to a file works at least — twice that at most. 21 600 (six hours) by default; between 300 and 43 200. |

The role needs exactly this on the bucket:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    { "Effect": "Allow", "Action": ["s3:PutObject", "s3:GetObject", "s3:DeleteObject"], "Resource": "arn:aws:s3:::BUCKET/*" },
    { "Effect": "Allow", "Action": "s3:ListBucket", "Resource": "arn:aws:s3:::BUCKET" }
  ]
}
```

`s3:ListBucket` is what lets S3 say that a key does not exist: without it a missing object reads as
"access denied". The API answers a missing object with 404 and any other failure of the store —
a permission the role lacks, S3 unreachable or throttling — with 503 `STORAGE_UNAVAILABLE` (worded
by `errors.storage_unavailable`: the file cannot be read right now, try again in a few minutes),
logged as an error, so a broken role shows up as an error rate rather than as files that seem to
have been deleted.

**Browsers never talk to the bucket.** A row in the database keeps the object's key, never a URL,
and every response that shows a file — a person's photo, a logo, a product photo — carries a link
the API signs as it answers:

```
{API_PUBLIC_URL}/storage/objects?key=<key, base64url>&expires=<unix seconds>&signature=<HMAC-SHA256>
```

- The signature uses a key derived (HKDF) from `ENCRYPTION_SECRET`. Changing that secret
  ([guide](operacion/rotacion-del-secreto-de-cifrado.md)) invalidates every link in circulation; pages
  get fresh ones on their next request.
- Links are cut on fixed windows of `STORAGE_LINK_TTL_SECONDS`, so a file keeps the same link —
  and the browser its cached copy — for a whole window.
- The route needs no session (an `<img>` carries no token): it answers 404 for a link it did not
  sign, 403 `storage.link_expired` for one of its own past its expiry, and serves raster images
  inline and anything else as a download, always with `X-Content-Type-Options: nosniff` and
  `Content-Security-Policy: default-src 'none'; sandbox`.
- A link names one object for a bounded time: treat it as a credential. The API's own access log
  writes it with `signature=[REDACTED]` (as it does an identity provider's `code` and `state`);
  keep the query strings of `/storage/objects` out of the load balancer's and the CDN's logs too.

Nothing serves a folder of uploaded files any more. Files uploaded by a development build before
this change, in the API's old `public/uploads` folder, are not moved: the API logs at start where
they are and how to keep them, and migration `StoredPicturesByKey1789930000000` turns the picture
URLs saved in the database into keys, clearing — and listing by id — any it cannot attribute.

## 4d. Malware scanning

Every file people send — through a form, or attached to a mail a mailbox receives — is judged by
ClamAV's daemon (`clamd`) before anything keeps it: after the cheap checks (size, kind, macros,
encryption) and before a picture is decoded, so a file crafted against an image decoder is judged
before the decoder reads it. A mailed attachment is judged again when its message is read, with the
signatures of that moment.

- A file clamd recognises is refused with 422 `storage.content_infected`, which names the file and
  never the signature. A mailed one is listed in the inbox as not kept, with why. The API's warning
  log names the signature and the upload's purpose.
- A file clamd cannot judge whole — it reaches one of clamd's limits first (its size, the files
  inside it, their depth, the time spent), which `AlertExceedsMax` reports as
  `Heuristics.Limits.Exceeded.<limit>` — is refused with 422 `storage.content_unscannable`: too large
  or complex to check, neither malware nor clean. The warning log names the limit.
- When clamd gives no verdict — down, slow, the file larger than it takes, or an answer that is not
  its protocol — nothing is kept and the request fails with 503 `MALWARE_SCAN_UNAVAILABLE` (worded
  by `errors.malware_scan_unavailable`: try again in a few minutes). Fail closed: a file nobody
  judged is not a clean file. A mail is then not received at all: the webhook answers 503 and keeps
  nothing, so whatever receives the company's mail must post it again (choose a receiver that
  retries on a 5xx). A received mail whose reading fails this way is retried by its queue. The e-CF
  receptor (`/fe/…`) answers 503 as well, and the issuing system has to send again, as when the API
  cannot be reached: keep clamd as available as the API.

Outside `development` and `test` the scanner is required: `MALWARE_SCANNER` is `clamav` by default
and `none` stops the boot.

| Variable | Required | Notes |
| --- | --- | --- |
| `MALWARE_SCANNER` | no | `clamav`: the default, and the only value outside development and test. `none`, development and test only (and their default): nothing is scanned, and the start-up log says so. |
| `CLAMD_HOST` | yes, unless `CLAMD_SOCKET` | Where clamd listens over TCP (`TCPSocket`). A private address: clamd has no authentication, so nothing but the API may reach it. |
| `CLAMD_PORT` | no | 3310 by default. |
| `CLAMD_SOCKET` | no | A Unix socket instead (`LocalSocket`), for clamd beside the API on the same host or pod. Wins over host and port. |
| `CLAMD_TIMEOUT_MS` | no | How long one scan may take, connection included: 30 000 by default, between 1 000 and 300 000. |

The API streams each file to clamd (`INSTREAM`): clamd needs no access to the bucket and no disk
shared with the API, and keeps nothing. Each scan is one connection and nothing else, so clamd
scales as the API does: several replicas behind one service address, each with its own signatures.

Files are judged while the request waits, not after they are kept: the largest is 25 MiB, nothing
is ever stored before its verdict, so there is no quarantine to keep and no file that can be read
before it was judged.

### clamd's configuration

`deploy/antivirus` is the image to run: ClamAV with its configuration inside (`clamd.conf` says why
each limit is what it is), freshclam beside it, and nothing else. It runs without privileges and with
its filesystem read-only, and writes only to `/var/lib/clamav` and `/tmp`. It ends when clamd ends,
so that whoever runs it starts another. CI asks it to judge the largest file the API accepts, a
malware sample and a file too large to unpack.

Put one beside each replica of the API (`CLAMD_HOST=127.0.0.1`), as `deploy/terraform/services` does:
no file travels to be judged, and there are as many as replicas. One service for all the replicas
works too, on a network only the API is in.

If you run clamd some other way, it must take the largest file the API accepts (25 MiB, a document)
and what such a file unpacks to (the API itself refuses an office document that unpacks to more than
256 MiB): use that `clamd.conf`. `StreamMaxLength` is above the largest upload (a smaller one answers
"size limit exceeded", a 503) and `AlertExceedsMax` reports a file too large to scan whole instead
of passing it as clean. One limit it does not report: of a single file packed inside another, clamd
judges the first `MaxFileSize` and says nothing of the rest (ClamAV 1.5.5, tried with 300 MB). That is
why the API refuses what unpacks to more than 256 MiB before asking clamd; do not lower `MaxFileSize`
below it.

Leave clamd's other `Alert…` options as they are: whatever it reports as found, other than a limit
reached, is refused as malware.

`freshclam` keeps the official signatures current. The API's start-up log names the engine, its
database version and where it answers, and warns when the signatures are more than three days old
or when no official database is loaded at all. With the official databases clamd takes about
1.5 GiB of memory, and twice that while a reload swaps them: give its container 3 GiB.

The image carries the signatures of the day it was built, and answers once it has loaded them, less
than a minute after it starts. Until then the API refuses files with 503 and
its start-up log says the scanner does not answer; everything else is served. `GET
/api/v1/health/ready` reports `checks.malwareScanner` (`up`, `down`, or `off` in development)
without depending on it: taking every API instance out of rotation because the scanner restarts
would turn a scanner restart into an outage of the whole product.

### What to watch

The alert rules are in `deploy/monitoring/upload-scanning-alerts.yml`, on the metrics `/metrics`
publishes:

| Signal | Means | Act |
| --- | --- | --- |
| `upload_scans_total{outcome="unavailable"}` grows | People could not send files: the scanner gave no verdict (503). | The API's error log says why: a timeout, a refused connection, or `INSTREAM size limit exceeded` (raise `StreamMaxLength`). |
| `upload_scans_total{outcome="infected"}` grows | A file was refused for what it carried. Nothing was kept. | The API's warning log names the signature and the purpose: look at who sent it. |
| `upload_scans_total{outcome="unscannable"}` grows | A file reached one of clamd's limits before it was judged whole, and was refused. It may be a legitimate file. | The API's warning log names the limit (`MaxFileSize`, `MaxScanSize`, `MaxFiles`, `MaxRecursion`, `MaxScanTime`…): raise it in `clamd.conf` if such files are expected. |
| `malware_scanner_info{scanner="none"} == 1` | An instance keeps files nobody judged. The configuration refuses it outside development; this catches a deployment whose `NODE_ENV` says otherwise. | Treat as an incident. |
| `checks.malwareScanner: "down"` in `/api/v1/health/ready` | clamd does not answer `PING`. | Restart clamd; check its memory and its log. |
| Start-up warning about the signatures | freshclam is not running, or cannot reach its mirror. | Fix freshclam: clamd recognises only what it has loaded. |

## 5. Reverse proxy

Set `TRUST_PROXY` to match the deployment:

| Value            | Meaning |
| ---------------- | ------- |
| unset            | `1` in production, `false` in development. |
| `1`, `2`, …      | Trust exactly N proxy hops. Use `2` when chaining a CDN in front of a load balancer. |
| `10.0.0.0/8,…`   | Trust only these proxies. The most precise option. |
| `true`           | Trust every hop. Only safe when the app is unreachable except through the proxy. |

Getting this wrong is not cosmetic: without it `request.ip` is the proxy's address for every
request, which collapses rate limiting into one shared bucket, misattributes account lockouts, and
defeats impossible-travel detection.

## 6. Stripe

Point a webhook endpoint at `POST {API_URL}/payment/webhook` and subscribe it to at least:

```
checkout.session.completed
customer.subscription.created
customer.subscription.updated
customer.subscription.deleted
invoice.paid
invoice.payment_failed
```

Put its signing secret in `STRIPE_WEBHOOK_SECRET`. Plans and their limits are provisioned by
migration, so no seeding flag is involved; the Stripe price ids belong in `STRIPE_PRICE_*`.

Changing plan from inside the product opens Stripe's own confirmation of a **subscription update**
(a customer-portal session with `flow_data.type = subscription_update_confirm`: the customer sees
the upcoming invoice and the proration before agreeing). It runs on the customer portal, so
configure the portal (Stripe dashboard → Settings → Billing → Customer portal) to let customers
switch between the catalogue's prices, and try a plan change in Stripe's test mode before going
live: CI runs without Stripe and does not exercise it. A company with no subscription in force is
sent to Checkout instead.

Two signals on `/metrics` deserve an alert in every environment that is not a developer's machine:

| Alert when | Meaning |
|---|---|
| `payment_provider_info{provider="simulated"} == 1` | This process grants subscriptions without charging. The configuration refuses it outside `NODE_ENV=development\|test`, so it means a deployment was started with the wrong `NODE_ENV`. |
| `increase(saas_webhook_failure_total[15m]) > 0` | Stripe deliveries are failing (`reason`: `rejected` — bad signature or payload; `unavailable` — the gateway is not configured; `failed` — the processing itself). Stripe redelivers for days, so a failure that repeats is a subscription the product is not following. |

## 6b. Official exchange rates

Each market declares who publishes the exchange rate its books and taxes take as official
(`markets/<cc>/accounting.ts`, `officialExchangeRates`) and, where the product reads it, a **feed**
(`markets/<cc>/accounting/official-rates.ts`): Colombia's TRM (`CO-TRM`, datos.gov.co), Mexico's FIX
as published in the DOF (`MX-BANXICO-FIX-DOF`, Banco de México SIE), Argentina's Communication «A»
3500 (`AR-BCRA-A3500`, BCRA), Peru's SBS selling rate (`PE-SBS-VENTA`, BCRP statistics) and Brazil's
PTAX (`BR-BCB-PTAX-VENDA`, BCB Olinda). The other markets name their publisher and their companies
enter or import the official rate, as before; every company sees which case it is in on
Masters › Exchange rates.

- **Reading a publisher is an external effect** (`reference_data`). `EXTERNAL_EFFECTS` unset is
  `all` in a real deployment; a development or CI process reads nothing and records each reading as
  skipped. The feeds' readings never leave a process that does not allow `reference_data`.
- **Mexico needs a token**: `BANXICO_SIE_TOKEN`, free from Banco de México
  (<https://www.banxico.org.mx/SieAPIRest/service/v1/token>). Without it its readings are skipped,
  naming the variable.
- **A feed starts in shadow.** Every feed's format was established from its publisher's
  documentation, not from a live response, so in shadow it reads, compares with the official rates
  on file, and writes nothing. Once its readings are right (`GET /exchange-rate-feeds/:code/runs`:
  the figures it read, and any day that differs from what is on file), a platform operator activates
  it: `PUT /exchange-rate-feeds/:code/status` `{ "status": "ACTIVE" }` — which takes the
  `platform:reference_data:manage` right of the seeded *Platform Operations* role and is recorded in
  the audit trail. Reading on demand (`POST /exchange-rate-feeds/:code/runs`, a range of up to 370
  days) takes `platform:exchange_rates:refresh`.
- **Active, it writes** each figure to `exchange_rate` as `OFFICIAL`, under its own code as the
  source, on the day it is the official rate for (Mexico's: the day after the DOF publishes it, CFF
  art. 20). A day another source already holds is left as it is and reported; a publisher's revision
  is applied and reported; a move beyond the feed's daily bound (10 %; none for Argentina) is reported
  and written only when an operator reads again with `acceptJumps`. A response the feed does not
  recognise fails the reading with the reason and writes nothing.
- **On schedule** every 30 minutes, one replica at a time, each feed is read once its day's figure is
  out in the publisher's time zone, again after a failure with a growing backoff. Two log events
  deserve an alert: `official_rate_feed_failing` (three failed readings in a row) and
  `official_rate_feed_stale` (an active feed whose newest figure is more than five days old).

Which publication is official for which purpose — books, invoices, taxes — and from which day is a
question for a local accountant in each market; the feed definitions cite the basis they follow.

## 7. AI platform

Everything here is optional: without it every screen works by hand, and the AI-assisted parts
answer 503 or stay hidden. The architecture and the reasoning behind each model are in
`docs/IA_PLAN_MAESTRO.md`.

### 7.1 API settings

| Variable                                                          | Purpose                                                                               |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `ANTHROPIC_API_KEY`                                               | Enables photo-to-product and anomaly explanations. Server-side only.                  |
| `AI_MODEL_VISION`, `AI_MODEL_NARRATIVE`, `AI_MODEL_DEEP_ANALYSIS` | Model per feature; defaults `claude-opus-5-5`, `claude-opus-5-5`, `claude-fable-5-1`. |
| `VOYAGE_API_KEY`                                                  | Image embeddings for duplicate detection (needs pgvector).                            |
| `AI_ENABLED=false`                                                | Turns every model call off without removing the key.                                  |
| `AI_OPEN_FOOD_FACTS_ENABLED=true`                                 | Looks scanned barcodes up in Open Food Facts; only the barcode is sent. Off by default. |

Every call is metered against the plan's `ai_credits` and recorded in `ai_requests` (tokens, cost,
latency, outcome — never the user's input). The plan features `ai_vision`, `ai_forecasting` and
`ai_anomalies` gate the screens.

### 7.2 Database

The `AiPlatform` migration creates the role the engine connects as, `virtex_ai_engine`, with no
BYPASSRLS: it reads the source tables and writes only the `ai_*` tables it produces. Give it a
password before migrating, the same way `virtex_app` gets one:

```bash
AI_ENGINE_DB_PASSWORD='…' npm run migration:run
```

If the database offers the `vector` extension, the migration installs it and creates
`product_embeddings`; if not, it skips that table and everything else still applies.

### 7.3 The engine

The forecasting and anomaly engine is a Python worker that consumes the `ai-engine` BullMQ queue
from the same Redis as the API. It holds no state, so it scales by running more replicas.

```bash
docker build -t virtex-ai-engine apps/ai-engine
docker run \
  -e AI_ENGINE_DB_HOST=… -e AI_ENGINE_DB_NAME=… -e AI_ENGINE_DB_PASSWORD=… \
  -e REDIS_HOST=… -e REDIS_PORT=6379 [-e REDIS_PASSWORD=… -e REDIS_TLS=true] \
  virtex-ai-engine
```

| Variable                      | Default            | Purpose                                                                                    |
| ----------------------------- | ------------------ | ------------------------------------------------------------------------------------------ |
| `AI_ENGINE_DB_USER`           | `virtex_ai_engine` | Never the application's role, never the schema owner.                                      |
| `AI_ENGINE_CONCURRENCY`       | `1`                | Tenants processed at once per replica.                                                     |
| `AI_ENGINE_MAX_SERIES`        | `20000`            | Series modelled individually per tenant; the slowest movers beyond it are averaged.        |
| `AI_ENGINE_FOUNDATION_MODELS` | `false`            | Chronos-Bolt zero-shot forecasts for new products; needs the `foundation` extra (PyTorch). |

The API queues a forecasting and an anomaly run per entitled tenant every night at 02:17 server
time, and on demand from the screens. A run that never finishes is marked failed after six hours;
the screens keep showing the last good results meanwhile.

When a run finishes, the API announces what it found — products at risk of stocking out, new
high-severity anomalies — in the notification bell of the people allowed to see them, once per run
whatever the number of API replicas. It hears the engine through BullMQ's job events; a sweep every
three hours covers any it missed.

To decide which forecasting model to trust on a tenant's own data, run the benchmark from the
engine image (read-only, as the engine role):

```bash
docker run --rm -e AI_ENGINE_DB_HOST=… -e AI_ENGINE_DB_NAME=… -e AI_ENGINE_DB_PASSWORD=… \
  virtex-ai-engine virtex-ai-benchmark --organization <uuid> --windows 3 --output /tmp/report.json
```

It compares the engine's ensemble with LightGBM (with and without holiday, price and promotion
drivers) and a seasonal-naive baseline — and Prophet and CatBoost when the image is built with the
`benchmark` extra — by WAPE, MASE, bias, P10–P90 coverage and run time.

### 7.4 Phases 2–5: what else runs, and when

All of it is gated by plan features in `saas.config` (`ai_assistant`, `ai_cashflow`,
`ai_reconciliation`, `ai_collections`, `ai_manager_reports`, `ai_agents`; off on starter) and by
permissions; every model call still goes through the gateway and its credits.

| What                                   | When                                                   | Notes                                                                                                       |
| -------------------------------------- | ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------- |
| Cash-flow projection (`CASHFLOW`)      | nightly with the other runs, 02:17                     | Starts from today's cash in the ledger; a shortfall chance ≥ 30 % is announced in the bell.                 |
| Manager's monthly report               | 1st of the month, 06:41, for the month that ended      | Written on the `ai-reports` queue by the deep-analysis model; announced to `ai_reports:view` holders.       |
| Duplicate scan (customers, suppliers, products) | Sundays 03:23                                  | No model call; runs for every plan.                                                                         |
| Replenishment agent                    | daily 07:13, only where a company turned it on         | Writes draft purchase orders (or sends them for approval within the company's limit); never to a supplier. |
| In-app help index                      | when the API starts                                    | `ai/help/articles/*.md` ship in the bundle (`help/`) and are synced into `ai_knowledge_chunks`.            |

Each scheduled job claims its slot with the scheduler lock, so any number of API replicas runs it
once. Reports are processed by the API itself (queue `ai-reports`), not by the Python engine.

Migrations added in these phases: `AiCopilot`, `VendorBillAttachments`, `AiKnowledge`, `AiCashflow`,
`ReconciliationSettings`, `Collections`, `AiDuplicateSuggestions`, `AiAgents`, `AiCharts` — all tenant tables with
forced row-level security. `AiCashflow` grants the engine role read access to the receivables,
payables and payroll sources it simulates from.
