/**
 * A freshly provisioned QA company, signed in over the real HTTP API — for the verifiers that must
 * prove a behaviour through the product rather than through a service.
 *
 * The application is booted as `main.ts` boots it (validation pipe, cookies, multipart, prefix), a
 * company is created through the path a paid signup takes, and its owner signs in; every call then
 * carries the session cookie and the CSRF token. Run as the application role (`DB_USERNAME=virtex_app`)
 * every write meets row-level security.
 */
import './quiet-log';
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { ValidationPipe } from '@nestjs/common';
import fastifyCookie from '@fastify/cookie';
import { DataSource } from 'typeorm';
import * as argon2 from 'argon2';

import { AppModule } from '../../../apps/backend/api/src/app/app.module';
import { registerMultipart } from '../../../apps/backend/api/src/app/common/uploads/multipart-plugin';
import { LocalizationService } from '../../../apps/backend/api/src/app/localization/services/localization.service';
import { RegistrationService } from '../../../apps/backend/api/src/app/auth/services/registration.service';
import { I18nService } from '../../../apps/backend/api/src/app/i18n/i18n.service';
import { localizedValidationExceptionFactory } from '../../../apps/backend/api/src/app/i18n/validation-messages';
import {
  PendingRegistration,
  PendingRegistrationStatus,
} from '../../../apps/backend/api/src/app/auth/entities/pending-registration.entity';
import { runAsTenantJob } from '../../../apps/backend/api/src/app/shared/tenancy/tenant-job';
import { organizationTimeZone } from '../../../apps/backend/api/src/app/shared/fiscal-clock';
import { companyDay } from './company-calendar';
import { purgeProbeAccounts } from '../probe-cleanup';
import { Test } from '@nestjs/testing';

/** A Dominican RNC with its DGII check digit (the probe needs a valid, unused one). */
function dominicanRnc(prefix: string): string {
  const weights = [7, 9, 8, 6, 5, 4, 3, 2];
  const base = prefix.padStart(8, '0').slice(0, 8);
  const sum = base.split('').reduce((acc, d, i) => acc + Number(d) * weights[i], 0);
  const remainder = sum % 11;
  const digit = remainder === 0 ? 2 : remainder === 1 ? 1 : 11 - remainder;
  return `${base}${digit}`;
}

/** An Argentine company CUIT (prefix 30) with its AFIP check digit; the seed picks the eight digits. */
function argentineCompanyCuit(seed: number): string {
  const weights = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
  for (let offset = 0; ; offset++) {
    const base = `30${String(10000000 + ((seed + offset) % 89999999)).slice(-8)}`;
    const sum = base.split('').reduce((acc, d, i) => acc + Number(d) * weights[i], 0);
    const digit = 11 - (sum % 11);
    if (digit === 10) continue; // Never issued: AFIP changes the prefix instead.
    return `${base}${digit === 11 ? 0 : digit}`;
  }
}

/** The QA owner's password: what a step-up asks the owner to type again. */
export const QA_OWNER_PASSWORD = 'QaVerificador!2026';

/** What the signup of a QA company in each market needs that differs between them. */
export const MARKET_FIXTURES: Record<
  string,
  (stamp: number) => { taxId: string; city: string; state: string; postalCode: string; fiscalProfile?: Record<string, string> }
> = {
  // The Dominican signup asks the income type every document declares (audit 2026-12-13, F-06).
  DO: (stamp) => ({
    taxId: dominicanRnc(String(13400000 + (stamp % 500000))),
    city: 'Santo Domingo',
    state: '32',
    postalCode: '10101',
    fiscalProfile: { tipoIngreso: '01' },
  }),
  AR: (stamp) => ({ taxId: argentineCompanyCuit(stamp), city: 'Buenos Aires', state: 'C', postalCode: 'C1001' }),
};

function cookiesOf(raw: string | string[] | undefined): Record<string, string> {
  const jar: Record<string, string> = {};
  for (const line of Array.isArray(raw) ? raw : raw ? [raw] : []) {
    const [pair] = line.split(';');
    const index = pair.indexOf('=');
    jar[pair.slice(0, index).trim()] = pair.slice(index + 1).trim();
  }
  return jar;
}

/** A provider the verifier replaces — an outbound transport with a recorded one, so nothing leaves the process. */
export interface ProviderOverride {
  provide: unknown;
  useValue: unknown;
}

/**
 * The application, booted as `main.ts` boots it. A boot that fails rejects, as the testing module's
 * does: Nest's default would end the process itself, before the verifier's `finally` could release
 * what it holds (a temporary folder, a connection), and the verifier's own catch then exits with 1.
 */
export async function bootApplication(overrides: ProviderOverride[] = []): Promise<NestFastifyApplication> {
  let app: NestFastifyApplication;
  if (overrides.length === 0) {
    app = await NestFactory.create<NestFastifyApplication>(AppModule, new FastifyAdapter(), { logger: ['error'], abortOnError: false });
  } else {
    let builder = Test.createTestingModule({ imports: [AppModule] });
    for (const override of overrides) builder = builder.overrideProvider(override.provide).useValue(override.useValue);
    const moduleRef = await builder.compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter(), { logger: ['error'] });
  }
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: true },
      exceptionFactory: localizedValidationExceptionFactory(app.get(I18nService)),
    }),
  );
  await app.register(fastifyCookie);
  await registerMultipart(app);
  app.setGlobalPrefix('api/v1');
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  return app;
}

export interface QaCompanySessionOptions {
  /** Seeded platform roles (`organization_id IS NULL`) to hand the owner before they sign in. */
  platformRoles?: string[];
  /**
   * The company's answers to its authority (`organizations.fiscal_profile`), in place of the ones
   * its market's signup asks for — `{}` is a company that signed up before they were asked.
   */
  fiscalProfile?: Record<string, string>;
  /** Leaves the companies of other probes as they are, instead of releasing their addresses and tax identifiers. */
  besideOthers?: boolean;
}

/** A request sent as whoever signed in, and what came back. */
export type QaCall = (method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, payload?: unknown, extraHeaders?: Record<string, string>) => Promise<{
  statusCode: number;
  body: string;
  /** The response headers, lower-cased: what the API says beside the body (`Virtex-Notices`, say). */
  headers: Record<string, string | string[] | number | undefined>;
  json<T = unknown>(): T;
}>;

export interface QaCompanySession {
  organizationId: string;
  /** The owner's address, to sign in as them somewhere else: {@link joinQaCompany}. */
  email: string;
  /** Sends a request as the company's owner. */
  call: QaCall;
  /** Reads the company's own rows, in its tenant context. */
  query<T = Record<string, string>>(sql: string, params?: unknown[]): Promise<T[]>;
  /** Whether the owner signed in (the first check every verifier makes). */
  signedIn: boolean;
  /** A calendar day as the company's books read it, `offset` days from its today (`support/company-calendar.ts`). */
  day(offset?: number): string;
}

/**
 * A company of `country` (DO unless said otherwise) on `planSlug`, provisioned through signup —
 * the market's chart, taxes and policies — with its owner signed in.
 */
export async function qaCompanySession(
  app: NestFastifyApplication,
  label: string,
  planSlug = 'pro',
  country: keyof typeof MARKET_FIXTURES = 'DO',
  options: QaCompanySessionOptions = {},
): Promise<QaCompanySession> {
  const ds = app.get(DataSource);
  // One source address per run: the login throttler is real (see `auth-http-contract.ts`).
  const stamp = Date.now();
  const remoteAddress = `127.${(stamp >> 16) & 0xff}.${(stamp >> 8) & 0xff}.${stamp & 0xff}`;
  if (!options.besideOthers) await purgeProbeAccounts(ds);

  const email = `qa-${label.toLowerCase()}-${stamp}@example.test`;
  const password = QA_OWNER_PASSWORD;
  const region = await app.get(LocalizationService).findRegionByCountryCode(country);
  if (!region) throw new Error(`No hay región fiscal ${country} sembrada.`);
  const market = MARKET_FIXTURES[country](stamp);
  const pendingRepo = ds.getRepository(PendingRegistration);
  const pending = await pendingRepo.save(
    pendingRepo.create({
      email,
      firstName: 'QA',
      lastName: label,
      phone: null,
      phoneVerified: false,
      passwordHash: await argon2.hash(password, { type: argon2.argon2id }),
      organizationName: `QA-${label.toUpperCase()} ${stamp}`,
      taxId: market.taxId,
      taxpayerKind: 'company',
      fiscalProfile: options.fiscalProfile ?? market.fiscalProfile ?? {},
      fiscalRegionId: region.id,
      industry: 'technology',
      companySize: '1-10',
      address: 'Calle QA 3',
      city: market.city,
      state: market.state,
      postalCode: market.postalCode,
      countryCode: country,
      planSlug,
      status: PendingRegistrationStatus.PENDING,
      expiresAt: new Date(Date.now() + 3_600_000),
    } as Partial<PendingRegistration>),
  );
  const owner = await app.get(RegistrationService).completePendingRegistration(pending.id, {
    customerId: `cus_qa_${stamp}`,
    subscriptionId: `sub_qa_${stamp}`,
    status: 'active',
    currentPeriodEnd: new Date(Date.now() + 30 * 24 * 3_600_000),
  });
  const organizationId = (owner as unknown as { organizationId: string }).organizationId;

  // A platform role is handed to a person in the database, by someone with access to it — never
  // through the API, which refuses to put a platform permission in any tenant role. Done before the
  // owner signs in, so the session carries it from the start.
  for (const roleName of options.platformRoles ?? []) {
    const [role] = await ds.query(`SELECT id FROM roles WHERE organization_id IS NULL AND name = $1`, [roleName]);
    if (!role) throw new Error(`No hay un rol de plataforma «${roleName}» sembrado.`);
    const [user] = await ds.query(`SELECT id FROM users WHERE email = $1`, [email]);
    await ds.query(`INSERT INTO user_roles (user_id, role_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [user.id, role.id]);
  }

  return joinQaCompany(app, { organizationId, email }, remoteAddress);
}

/** The owner of a QA company, signed in on `app`: the same person, on another replica of the API. */
export async function joinQaCompany(
  app: NestFastifyApplication,
  { organizationId, email }: Pick<QaCompanySession, 'organizationId' | 'email'>,
  remoteAddress = '127.0.0.1',
): Promise<QaCompanySession> {
  const ds = app.get(DataSource);
  const session = await signIn(app, email, QA_OWNER_PASSWORD, remoteAddress);
  const [organization] = await ds.query(`SELECT country, timezone FROM organizations WHERE id = $1`, [organizationId]);
  const timeZone = organizationTimeZone(organization);
  return {
    organizationId,
    email,
    signedIn: session.signedIn,
    day: (offset = 0) => companyDay(timeZone, offset),
    call: session.call,
    query: <T>(sql: string, params: unknown[] = []) => runAsTenantJob(ds, organizationId, () => ds.query(sql, params)) as Promise<T[]>,
  };
}

/** Signs in over the real login, and sends every later request with its cookie and CSRF token. */
async function signIn(app: NestFastifyApplication, email: string, password: string, remoteAddress: string): Promise<{ signedIn: boolean; call: QaCall }> {
  const server = app.getHttpAdapter().getInstance();
  const login = await server.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { email, password }, remoteAddress });
  // The browser's jar, kept current: a cookie the API sets later — the proof of a step-up, a
  // rotated CSRF token — travels with the next request as it would from a browser. Frozen at the
  // login, a verifier could never pass a step-up guard and so never prove what lies behind one.
  const jar = cookiesOf(login.headers['set-cookie'] as string[] | undefined);
  const cookie = () =>
    Object.entries(jar)
      .map(([name, value]) => `${name}=${value}`)
      .join('; ');
  return {
    signedIn: login.statusCode === 200,
    async call(method, url, payload, extraHeaders = {}) {
      const response = await server.inject({
        method,
        url,
        payload: payload as never,
        remoteAddress,
        headers: { cookie: cookie(), 'x-xsrf-token': jar['XSRF-TOKEN'] ?? jar['__Host-XSRF-TOKEN'], ...extraHeaders },
      });
      for (const [name, value] of Object.entries(cookiesOf(response.headers['set-cookie'] as string[] | undefined))) {
        // An emptied cookie is a deleted one.
        if (value === '') delete jar[name];
        else jar[name] = value;
      }
      return {
        statusCode: response.statusCode,
        body: response.body,
        headers: response.headers,
        json: <T>() => JSON.parse(response.body) as T,
      };
    },
  };
}

export interface QaMemberSession {
  userId: string;
  /** Whether the member signed in. */
  signedIn: boolean;
  /** Sends a request as the member. */
  call: QaCall;
}

/**
 * A member of a QA company who holds `permissions` and nothing else, signed in over the real login
 * — to prove through the product a separation of duties it enforces: who may keep a register and
 * who may dispose of what is in it, say.
 *
 * The role and the membership are written in the database, as the owner's platform roles are
 * above: through the API both take a step-up the owner's session has not made, and neither is what
 * is being verified — what the member may then do is. The address is a probe's, released with the
 * others by `purgeProbeAccounts`.
 */
export async function qaMemberSession(
  app: NestFastifyApplication,
  company: Pick<QaCompanySession, 'organizationId'>,
  label: string,
  permissions: string[],
  /** Other companies the member also belongs to, each with a role of its own — a subsidiary, say. */
  elsewhere: Array<{ organizationId: string; permissions: string[] }> = [],
): Promise<QaMemberSession> {
  const ds = app.get(DataSource);
  const stamp = Date.now();
  const remoteAddress = `127.${(stamp >> 16) & 0xff}.${(stamp >> 8) & 0xff}.${(stamp & 0xff) ^ 0x55}`;
  const email = `qa-${label.toLowerCase()}-${stamp}@example.test`;
  const password = 'QaMiembro!2026';
  const [role] = await ds.query<Array<{ id: string }>>(
    `INSERT INTO "roles" ("name", "description", "permissions", "is_system_role", "organization_id")
     VALUES ($1, $2, $3, false, $4) RETURNING "id"`,
    [`QA-${label}`, `QA: ${permissions.join(', ')}`, permissions.join(','), company.organizationId],
  );
  const [user] = await ds.query<Array<{ id: string }>>(
    `INSERT INTO "users" ("firstName", "lastName", "email", "status", "organization_id", "is_email_verified")
     VALUES ('QA', $1, $2, 'ACTIVE', $3, true) RETURNING "id"`,
    [label, email, company.organizationId],
  );
  await ds.query(`INSERT INTO "user_security" ("user_id", "password_hash") VALUES ($1, $2)`, [user.id, await argon2.hash(password, { type: argon2.argon2id })]);
  await ds.query(`INSERT INTO "user_organizations" ("user_id", "organization_id") VALUES ($1, $2)`, [user.id, company.organizationId]);
  await ds.query(`INSERT INTO "user_roles" ("user_id", "role_id") VALUES ($1, $2)`, [user.id, role.id]);
  for (const other of elsewhere) {
    const [otherRole] = await ds.query<Array<{ id: string }>>(
      `INSERT INTO "roles" ("name", "description", "permissions", "is_system_role", "organization_id")
       VALUES ($1, $2, $3, false, $4) RETURNING "id"`,
      [`QA-${label}`, `QA: ${other.permissions.join(', ')}`, other.permissions.join(','), other.organizationId],
    );
    await ds.query(`INSERT INTO "user_organizations" ("user_id", "organization_id") VALUES ($1, $2)`, [user.id, other.organizationId]);
    await ds.query(`INSERT INTO "user_roles" ("user_id", "role_id") VALUES ($1, $2)`, [user.id, otherRole.id]);
  }
  const session = await signIn(app, email, password, remoteAddress);
  return { userId: user.id, signedIn: session.signedIn, call: session.call };
}
