import { createServer } from 'node:net';
import { REQUEST_ID_HEADER, requestIdFrom } from './app/shared/observability/request-id';
import { createHash, timingSafeEqual } from 'node:crypto';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app/app.module';
import { RequestMethod, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { useContainer } from 'class-validator';
import fastifyCookie from '@fastify/cookie';
import type { FastifyReply, FastifyRequest } from 'fastify';
import fastifyHelmet from '@fastify/helmet';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';
import { Logger } from 'nestjs-pino';
import { I18nService } from './app/i18n/i18n.service';
import { localizedValidationExceptionFactory } from './app/i18n/validation-messages';
import { DevSeederService } from './app/auth/services/dev-seeder.service';
import { isDevLikeEnvironment } from './app/config/environment';
import { httpCorsOptions, parseCorsOrigins } from './app/shared/http/cors-origins';
import { ConfiguredIoAdapter } from './app/websockets/configured-io.adapter';
import { REQUEST_RECEIVE_TIMEOUT_MS, registerMultipart } from './app/common/uploads/multipart-plugin';

import {
  FastifyAdapter,
  NestFastifyApplication,
} from '@nestjs/platform-fastify';
import { PublicApiContract } from './app/integrations/public-api/openapi.controller';
import { caseInsensitiveRoutePaths } from './app/shared/http/case-insensitive-paths';

/**
 * Mirrors Fastify's own (internal, unexported) `TrustProxyFunction` shape structurally, since
 * `fastify` does not export it for consumers to name directly.
 */
type TrustProxyFunction = (address: string, hop: number) => boolean;

/**
 * Compare two strings without leaking their common prefix through timing.
 *
 * Both sides are hashed to a fixed width first, so `timingSafeEqual` never sees buffers of
 * different lengths (it throws on those) and the comparison cost does not depend on the inputs.
 */
export function timingSafeEquals(a: string, b: string): boolean {
  // codeql[js/insufficient-password-hash] Not storage: the digests only give timingSafeEqual equal-length inputs.
  const digest = (value: string) => createHash('sha256').update(value, 'utf8').digest();
  return timingSafeEqual(digest(a), digest(b));
}

/**
 * A-1 FIX: Resolve the Fastify `trustProxy` setting from the environment.
 *
 * Without trustProxy, `request.ip` behind a reverse proxy (Render/Cloudflare/nginx) is the
 * proxy's address for EVERY request. That silently defeats: ThrottlerGuard (one shared bucket
 * for the whole platform => self-DoS and zero brute-force protection), lockout attribution,
 * impossible-travel detection, geo-location, per-session IP display, and the IP binding of the
 * pending-2FA session.
 *
 * Accepted values, mirroring Fastify's own contract:
 *   - unset  => `false` in development/test (direct socket), `1` everywhere else (one proxy hop).
 *   - "true" => trust every hop. ONLY safe when the app is unreachable except through the proxy;
 *               otherwise a client can spoof its IP by injecting X-Forwarded-For entries.
 *   - "2"    => trust N hops (use when chaining CDN + LB).
 *   - CIDR/IP list ("10.0.0.0/8,192.168.1.1") => trust only these proxies. Most precise option.
 */
export function parseTrustProxy(raw?: string): boolean | string[] | TrustProxyFunction {
  const value = raw?.trim();
  if (!value) {
    // Allow-list. Getting this wrong is not cosmetic: with `trustProxy: false` behind a proxy,
    // `request.ip` is the proxy's address for every request, which collapses the login rate limit
    // into one shared bucket, misattributes lockouts, and defeats impossible-travel detection and
    // the IP binding of the pending-2FA session. A deployment that has not set NODE_ENV correctly
    // must get the deployment default (one hop), not the development one.
    return isDevLikeEnvironment() ? false : trustHops(1);
  }
  if (value.toLowerCase() === 'true') return true;
  if (value.toLowerCase() === 'false') return false;
  if (/^\d+$/.test(value)) return trustHops(Number(value));
  return value.split(',').map((entry) => entry.trim()).filter(Boolean);
}

/**
 * "Trust N hops" as Fastify's own contract expects it: a function, not a number.
 *
 * Fastify's `trustProxy` type dropped the bare-number shorthand this codebase relied on; `hop`
 * counts outward from the immediate connecting peer (1), which is exactly what the numeric form
 * meant, so this reproduces it rather than changing the accepted `TRUST_PROXY` values.
 */
function trustHops(hops: number): TrustProxyFunction {
  return (_address, hop) => hop <= hops;
}

/**
 * A rejected promise nobody awaited must not be able to end the process.
 *
 * Node has terminated on `unhandledRejection` by default since v15, and this application had no
 * handler at all. That turned every fire-and-forget call in a controller into a remote kill
 * switch: `POST /analytical-reporting/synchronize-view` invoked its service without `await`, the
 * service re-threw after rolling back, and a dimension whose name failed validation was enough
 * for any tenant administrator to take the API down — repeatedly, at will.
 *
 * The call site is fixed (that route awaits now, and the name is validated at the DTO). This is
 * the backstop for the class rather than the instance: 96 places in this codebase open their own
 * transactions, and one of them forgetting an `await` should cost a log line and a request, not
 * the process serving every other customer.
 *
 * Deliberately NOT installed for `uncaughtException`. An exception that escaped every frame leaves
 * the process in a state nothing here can reason about, and continuing to serve from it is worse
 * than dying and being restarted. A rejected promise is different: the failure is contained in the
 * chain that produced it.
 */
function installUnhandledRejectionHandler(logger: { error: (...args: unknown[]) => void }): void {
  process.on('unhandledRejection', (reason: unknown) => {
    const error = reason instanceof Error ? reason : new Error(String(reason));
    logger.error(
      { event: 'unhandled_rejection', message: error.message, stack: error.stack },
      'Una promesa rechazada llegó sin manejador. Se registra y el proceso sigue sirviendo.',
    );
  });
}

async function bootstrap() {
  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule,
    new FastifyAdapter({
      logger: false, // controlled by pino
      bodyLimit: 10 * 1024 * 1024, // 10MB
      // Node's own bound on receiving a request, which Fastify turns off (see the constant).
      requestTimeout: REQUEST_RECEIVE_TIMEOUT_MS,
      trustProxy: parseTrustProxy(process.env['TRUST_PROXY']),
      // One id per request across replicas, taken from the caller only when it is an id (OBS-01).
      requestIdHeader: false,
      // The electronic receptor's standard paths are matched without regard to case (DGII).
      rewriteUrl: (req: { url?: string }) => caseInsensitiveRoutePaths(req.url ?? '/'),
      genReqId: (req: { headers: Record<string, string | string[] | undefined> }) => requestIdFrom(req.headers),
    }),
    {
      rawBody: true,
      bufferLogs: true,
    }
  );

  app.useLogger(app.get(Logger));
  // And returned, so the person reporting a failure can quote it and support can find it.
  app
    .getHttpAdapter()
    .getInstance()
    .addHook('onRequest', (request, reply, done) => {
      reply.header(REQUEST_ID_HEADER, request.id);
      done();
    });
  const configService = app.get(ConfigService);

  // Installed as soon as there is a logger to report through, and before anything below can
  // schedule work that might reject.
  installUnhandledRejectionHandler(app.get(Logger));

  // The security headers follow the project's allow-list, not `=== 'production'`.
  //
  // With the deny-list, a deployment whose NODE_ENV was anything other than exactly `production`
  // — including unset — served no HSTS, no `upgrade-insecure-requests`, and a CSP that admits
  // `'unsafe-inline'` in `script-src`. Those are the headers that matter most on a real origin,
  // and they were switched off by the same misconfiguration that switched on the dev secrets.
  const hardenHeaders = !isDevLikeEnvironment();

  // H17 FIX: Harden security headers.
  // Production: explicit HSTS + remove unsafe-inline from script-src.
  // Dev: keep unsafe-inline so Angular CLI dev server works without nonce plumbing.
  // styleSrc retains 'unsafe-inline' because Swagger UI injects inline styles at runtime.
  // connectSrc includes CORS_ORIGIN so Socket.IO / WebSocket connections from the frontend
  // are not blocked when the frontend runs on a different origin (H-11).
  // One rule for HTTP and for the WebSocket. `EventsGateway` used to carry its own copy, written
  // into its decorator as `http://localhost:4200`, which both blocked the real front-end in a
  // deployment and left a developer's origin on the production allow-list with `credentials: true`.
  const { http: corsOrigins, websocket: wsOrigins } = parseCorsOrigins(
    configService.get<string>('CORS_ORIGIN'),
  );

  await app.register(fastifyHelmet, {
    // HSTS: 1 year, include subdomains, preload — applied in production only.
    strictTransportSecurity: hardenHeaders
      ? { maxAge: 31536000, includeSubDomains: true, preload: true }
      : false,
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"], // needed by Swagger UI inline styles
        // Production: remove unsafe-inline from scripts; Angular must emit hashes/nonces via build config.
        scriptSrc: hardenHeaders ? ["'self'"] : ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:', 'https:'],
        // connectSrc must allow the frontend origin(s) + their ws:// counterparts for Socket.IO.
        connectSrc: ["'self'", ...corsOrigins, ...wsOrigins],
        fontSrc: ["'self'", 'https:', 'data:'],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
        ...(hardenHeaders ? { upgradeInsecureRequests: [] } : {}),
      },
    },
    crossOriginEmbedderPolicy: false,
    crossOriginResourcePolicy: { policy: 'cross-origin' },
  });

  await app.register(fastifyCookie);

  // Multipart is parsed per route, after the guards and within the route's limits (`UploadInterceptor`).
  await registerMultipart(app);

  // H-01 FIX: corsOrigins already declared at top of bootstrap — reuse it here (CWE-703)
  // A cross-origin page reads only the response headers it is allowed to: the notices of a request
  // that succeeded with a caveat, and the name the API gave a file (`httpCorsOptions`).
  app.enableCors(httpCorsOptions(corsOrigins));

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: {
        enableImplicitConversion: true,
      },
      /**
       * One error per field — chosen, not taken.
       *
       * An empty `address` on the signup form breaks three rules at once: "must be shorter than
       * 200 characters", "La dirección fiscal es obligatoria." and "must be text". Only the second
       * is true of what happened; the client joins them with commas, so the customer read a
       * contradiction on the form that takes their money. One message per field is right.
       *
       * `stopAtFirstError` was how that was done, on the stated grounds that "constraints are
       * evaluated in declaration order, and the DTOs declare presence before shape". They are not.
       * A property decorator is applied bottom-up, so `class-validator` registers them in REVERSE,
       * and the survivor was the LAST rule written — the one the DTOs deliberately put last
       * because it explains least. Against this server: a request with no `terminalId` was told
       * the field "cannot be longer than 120 characters", and the signup form with no
       * organization name, that it "must be at least 2 characters long". Both fields were absent.
       *
       * So the pipe now reports everything and `explanatoryConstraints` picks, from the value
       * rather than from the order: an absent field is reported as required, and a present one by
       * the most fundamental rule it breaks. That choice lives beside the catalogue lookups it
       * feeds, and is tested there.
       */
      /**
       * Validation failures are answered in the reader's language.
       *
       * The factory needs the catalogue, and the catalogue is a provider, so the pipe is built
       * here from the running application rather than declared as `APP_PIPE`: `useGlobalPipes`
       * with an instance is the only form that can take a dependency resolved from the injector.
       */
      exceptionFactory: localizedValidationExceptionFactory(app.get(I18nService)),
    }),
  );

  const apiPrefix = configService.get<string>('API_PREFIX', 'api/v1');
  // OAuth discovery (RFC 8414, RFC 9728) lives at the origin's root, where MCP agents look for it.
  app.setGlobalPrefix(apiPrefix, { exclude: [{ path: '.well-known/{*rest}', method: RequestMethod.GET }] });

  // The public API's contract, for integrators, in every environment (ADR-0017).
  app.get(PublicApiContract).serve(app);

  // Same allow-list as everything else that is "development only". `NODE_ENV !== 'production'`
  // published the whole API surface — every route, DTO and example — to any value that was not
  // exactly `production`.
  if (isDevLikeEnvironment()) {
    const config = new DocumentBuilder()
      .setTitle('Virtex API')
      .setDescription('Enterprise Resource Planning API')
      .setVersion('1.0')
      .addTag('Auth')
      .addBearerAuth()
      .build();
    const document = SwaggerModule.createDocument(app, config);
    SwaggerModule.setup('api/docs', app, document);

    // Basic-auth gate for Swagger in non-production environments.
    // Set SWAGGER_USER and SWAGGER_PASSWORD env vars; if password is unset, docs are inaccessible.
    const swaggerUser = configService.get<string>('SWAGGER_USER', 'admin');
    const swaggerPassword = configService.get<string>('SWAGGER_PASSWORD', '');
    const fastifyInstance = app.getHttpAdapter().getInstance();
    fastifyInstance.addHook('onRequest', async (request: FastifyRequest, reply: FastifyReply) => {
      if (!request.url?.startsWith('/api/docs')) return;
      const authHeader = request.headers.authorization;
      if (!authHeader?.startsWith('Basic ') || !swaggerPassword) {
        reply
          .header('WWW-Authenticate', 'Basic realm="Swagger Docs"')
          .status(401)
          .send('Unauthorized');
        return;
      }
      const decoded = Buffer.from(authHeader.slice(6), 'base64').toString();
      const colonIdx = decoded.indexOf(':');
      const user = decoded.slice(0, colonIdx);
      const pass = decoded.slice(colonIdx + 1);
      // Constant-time comparison. `!==` short-circuits on the first differing byte, so the reply
      // latency leaks a prefix of the expected credential one character at a time. The rest of
      // this codebase already compares secrets with `timingSafeEqual` (SessionService, TOTP); this
      // was the one place that did not.
      if (!timingSafeEquals(user, swaggerUser) || !timingSafeEquals(pass, swaggerPassword)) {
        reply
          .header('WWW-Authenticate', 'Basic realm="Swagger Docs"')
          .status(401)
          .send('Unauthorized');
      }
    });
  }

  // Lifecycle hooks run here, BEFORE anything below reads reference data.
  //
  // `LocalizationService.onModuleInit()` is what seeds `fiscal_regions`, and Nest runs init hooks
  // from `app.init()` — which `listen()` used to trigger, further down. So on a fresh database the
  // dev seeder below ran against an empty `fiscal_regions`: it resolved no region for the country,
  // `applyFiscalPackage` rejected the tenant, and the fallback produced an administrator whose
  // organization had no chart of accounts, no taxes, no ledger, no journals and no open periods —
  // a login that cannot post a debit, while a tenant created by the real signup (which resolves
  // its region at request time, long after boot) gets all of it. `listen()` reuses this
  // initialisation, so this only fixes the ordering; it does not initialise twice.
  // Socket.IO answers the same origins the HTTP API does. Registered BEFORE `app.init()`: the
  // gateways bind to whatever adapter is installed when they initialise, and registering it after
  // left every gateway on the default adapter, without these origins, while Nest warned on every
  // boot that the configured one would never be applied.
  app.useWebSocketAdapter(new ConfiguredIoAdapter(app, { http: corsOrigins, websocket: wsOrigins }));

  useContainer(app.select(AppModule), { fallbackOnErrors: true });

  // The port is checked before anything starts. `app.init()` runs every module's start-up — cron
  // schedules, queue consumers, seeders — and Nest logs «successfully started» when it ends, so a
  // second API launched against a busy port announced success, started a second set of background
  // workers, and only then failed to listen (QA A8). Asking first makes that boot fail at once, with
  // the reason, before it has done anything.
  const port = configService.get<number>('PORT', 3000);
  await assertPortAvailable(port, '0.0.0.0');

  await app.init();

  // Development convenience: seed a ready-to-use administrator so a login exists on a fresh
  // database, without registering one by hand each time.
  //
  // Two gates, and the shape of both matters.
  //
  // The environment gate is the project's allow-list (`isDevLikeEnvironment`), not the deny-list
  // `NODE_ENV !== 'production'` that used to be here. The deny-list was the same mistake
  // `auth.config.ts` documents at the top of the file: it admits every value that is not exactly
  // `production`, including an unset one — and an unset NODE_ENV used to resolve to `development`
  // in the schema, so a deployment that merely forgot the variable created an administrator whose
  // password is in this repository (CWE-798).
  //
  // The opt-in gate is affirmative. It used to be `DEV_SEED !== 'false'`, which seeds unless
  // somebody remembers to say no — the default was "create a privileged account". Now nothing is
  // created unless a human wrote `DEV_SEED=true`.
  // `DEV_SEED` is declared as a boolean in the schema, so Joi has already coerced it. Comparing
  // against the string 'true' here would never match — the hazard the DB_SSL note in
  // env.validation.ts documents.
  if (isDevLikeEnvironment() && configService.get<boolean>('DEV_SEED') === true) {
    try {
      await app.get(DevSeederService).seed();
    } catch (err) {
      console.warn('Dev seed skipped:', err instanceof Error ? err.message : err);
    }
  }

  await app.listen(port, '0.0.0.0');
  console.log(`🚀 Application is running on: ${await app.getUrl()}/${apiPrefix}`);
}

/** Fails with `EADDRINUSE` (or whatever the OS says) when the port cannot be bound right now. */
function assertPortAvailable(port: number, host: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once('error', (error: NodeJS.ErrnoException) =>
      reject(new Error(`Port ${port} is not available (${error.code ?? error.message}). Is another API running?`)),
    );
    probe.once('listening', () => probe.close(() => resolve()));
    probe.listen(port, host);
  });
}

/**
 * A boot that fails must end the process.
 *
 * `bootstrap()` was called without a handler, so a failure during start-up — the port already in
 * use, a database that refuses the connection — reached the global unhandled-rejection handler,
 * whose whole purpose is to keep a RUNNING server alive. The result was a process that had never
 * listened on its port and never would, reporting itself healthy to anything that only checks
 * that it exists. Exiting non-zero lets the supervisor (or the developer) see the failure and
 * restart it.
 */
bootstrap().catch((error: unknown) => {
  const failure = error instanceof Error ? error : new Error(String(error));
  console.error(`API failed to start: ${failure.message}`);
  if (failure.stack) console.error(failure.stack);
  process.exit(1);
});
