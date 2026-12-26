import { LEGAL_DOCUMENTS } from '@virtex/shared/types';
/**
 * Executable proof of the authentication surface, over real HTTP, against a real Postgres.
 *
 * ## Why this exists
 *
 * The two e2e projects in this workspace were the Nx scaffolding, untouched:
 * `apps/backend/api-e2e` asserted that `GET /api` returns `{ message: 'Hello API' }`, and
 * `client-web-e2e` looked for the word "Welcome". Neither route nor word exists in the product.
 * So the flow that takes a customer's money and signs them in — nineteen markets of fiscal
 * validation, a payment-first signup, cookie-only tokens, signed double-submit CSRF, refresh
 * rotation with reuse detection — had no end-to-end coverage of any kind.
 *
 * This drives the real application through Fastify's `inject`, so it exercises the whole pipeline
 * (global guards, the validation pipe, cookie serialisation, the exception filters) without
 * needing a port, a second process or a browser. It runs in CI.
 */
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { ValidationPipe } from '@nestjs/common';
import fastifyCookie from '@fastify/cookie';
import type { InjectOptions } from 'fastify';
import { DataSource } from 'typeorm';
import * as argon2 from 'argon2';

import { AppModule } from '../../apps/backend/api/src/app/app.module';
import { LocalizationService } from '../../apps/backend/api/src/app/localization/services/localization.service';
import { TenantOnboardingService } from '../../apps/backend/api/src/app/control-plane/onboarding/tenant-onboarding.service';
import { SaasService } from '../../apps/backend/api/src/app/saas/saas.service';
import { JwtService } from '@nestjs/jwt';
import { AuthConfig } from '../../apps/backend/api/src/app/auth/auth.config';
import { I18nService } from '../../apps/backend/api/src/app/i18n/i18n.service';
import { localizedValidationExceptionFactory } from '../../apps/backend/api/src/app/i18n/validation-messages';
import { purgeProbeAccounts } from './probe-cleanup';
import {
  PendingRegistration,
  PendingRegistrationStatus,
} from '../../apps/backend/api/src/app/control-plane/onboarding/entities/pending-registration.entity';

const failures: string[] = [];
const check = (label: string, ok: boolean, detail = '') => {
  console.log(`${ok ? '✓' : '✗'} ${label}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures.push(label);
};

/** Parse `Set-Cookie` into name → { value, attributes }. */
function parseCookies(raw: string | string[] | undefined): Record<
  string,
  { value: string; attrs: Record<string, string | true> }
> {
  const all = Array.isArray(raw) ? raw : raw ? [raw] : [];
  const jar: Record<string, { value: string; attrs: Record<string, string | true> }> = {};

  for (const line of all) {
    const [pair, ...rest] = line.split(';');
    const index = pair.indexOf('=');
    const name = pair.slice(0, index).trim();
    const value = pair.slice(index + 1).trim();
    const attrs: Record<string, string | true> = {};
    for (const attr of rest) {
      const eq = attr.indexOf('=');
      if (eq === -1) attrs[attr.trim().toLowerCase()] = true;
      else attrs[attr.slice(0, eq).trim().toLowerCase()] = attr.slice(eq + 1).trim();
    }
    jar[name] = { value, attrs };
  }
  return jar;
}

interface FieldError {
  property: string;
  key: string;
  params?: Record<string, unknown>;
}

const fieldErrorsOf = (body: unknown): FieldError[] => {
  const errors = (body as { fieldErrors?: unknown } | null)?.fieldErrors;
  return Array.isArray(errors) ? (errors as FieldError[]) : [];
};

const cookieHeader = (jar: Record<string, { value: string }>): string =>
  Object.entries(jar)
    .map(([name, { value }]) => `${name}=${value}`)
    .join('; ');

async function main() {
  const app = await NestFactory.create<NestFastifyApplication>(AppModule, new FastifyAdapter(), {
    logger: ['error'],
  });
  // The same pipe main.ts registers: one error per field, and unknown properties rejected.
  // Must match `main.ts` exactly: a pipe without the localized `exceptionFactory` answers with raw
  // sentences, which `I18nExceptionFilter` refuses to forward, so every validation failure arrived
  // here as a bare `errors.http_400` and the registration checks below could not see a single field.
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
  app.setGlobalPrefix('api/v1');
  await app.init();
  await app.getHttpAdapter().getInstance().ready();

  const server = app.getHttpAdapter().getInstance();

  /**
   * Every request in this run comes from one source address, and a DIFFERENT one each run.
   *
   * The login throttler is real — five attempts per address per minute — and the probe spends
   * three of them proving that a wrong password and an unknown mailbox are indistinguishable.
   * Two runs inside the same minute therefore hit the limit, and the script reported a 429 as
   * "a correct password does not sign in": a passing product failing its own verification. The
   * throttler is not disabled here, because its behaviour is part of what this proves; the probe
   * simply stops pretending that two independent runs are the same client.
   */
  const probeAddress = `127.${(Date.now() >> 16) & 0xff}.${(Date.now() >> 8) & 0xff}.${
    (Date.now() % 254) + 1
  }`;
  // `inject` is overloaded; its last signature takes nothing, so `Parameters<>` cannot name the options.
  const inject = (options: InjectOptions) => server.inject({ remoteAddress: probeAddress, ...options });
  const ds = app.get(DataSource);
  const localization = app.get(LocalizationService);
  const registration = app.get(TenantOnboardingService);
  const saas = app.get(SaasService);

  // The probe registers a real Dominican RNC, and `organizations` is uniquely indexed on
  // (tax_id, fiscal_region_id). Without this the script passes once and then fails on every run
  // after, on a machine where nothing has regressed.
  const purged = await purgeProbeAccounts(ds);
  if (purged > 0) console.log(`  · released ${purged} fiscal identity(ies) held by a previous run\n`);

  // ---------------------------------------------------------------------------------------
  // A real, paid tenant to sign in as.
  // ---------------------------------------------------------------------------------------
  const password = 'C0ntract!Probe#2026';
  const email = `http-contract-${Date.now()}@example.test`;
  const region = await localization.findRegionByCountryCode('DO');
  const plan = (await saas.getPlans())[0];

  const pendingRepo = ds.getRepository(PendingRegistration);
  const pending = await pendingRepo.save(
    pendingRepo.create({
      email,
      firstName: 'Contract',
      lastName: 'Probe',
      phone: null,
      phoneVerified: false,
      passwordHash: await argon2.hash(password, { type: argon2.argon2id }),
      organizationName: 'Contract Probe SRL',
      taxId: '130862346',
      taxpayerKind: 'company',
      fiscalProfile: {},
      fiscalRegionId: region!.id,
      industry: 'technology',
      companySize: '1-10',
      address: 'Calle Probe 1',
      city: 'Santo Domingo',
      state: '32',
      postalCode: '10101',
      countryCode: 'DO',
      planSlug: plan.slug,
      status: PendingRegistrationStatus.PENDING,
      expiresAt: new Date(Date.now() + 3_600_000),
    }),
  );
  // Unique per run: a provider subscription bills one subscription of ours.
  const providerRun = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  await registration.completePendingRegistration(pending.id, {
    customerId: `cus_contract_${providerRun}`,
    subscriptionId: `sub_contract_${providerRun}`,
    status: 'active',
    currentPeriodEnd: new Date(Date.now() + 30 * 24 * 3_600_000),
  });

  // ---------------------------------------------------------------------------------------
  // The public fiscal configuration the signup form is built from.
  // ---------------------------------------------------------------------------------------
  const countries = await inject({ method: 'GET', url: '/api/v1/localization/countries' });
  check('countries are published without authentication', countries.statusCode === 200);
  check('every supported market is offered', countries.json<unknown[]>().length >= 19);

  const usConfig = await inject({ method: 'GET', url: '/api/v1/localization/config/US' });
  const us = usConfig.json<{ individualDocument?: unknown; address: { divisions?: unknown[] } }>();
  check('a country publishes its own fiscal specification', usConfig.statusCode === 200);
  check(
    'the United States publishes the SSN/ITIN alternative to an EIN',
    Boolean(us.individualDocument),
  );
  check(
    'the United States publishes its states as coded divisions',
    (us.address.divisions ?? []).length === 52,
  );

  // ---------------------------------------------------------------------------------------
  // Signup validation — country-aware, and rejecting before any charge.
  // ---------------------------------------------------------------------------------------
  const badMexican = await inject({
    method: 'POST',
    url: '/api/v1/auth/register-checkout',
    payload: {
      organizationName: 'Prueba SA de CV',
      countryCode: 'MX',
      taxpayerKind: 'company',
      taxId: 'XAXX010101000',
      firstName: 'A',
      lastName: 'B',
      email: 'mx-probe@example.test',
      password,
      address: 'Av. Reforma 1',
      city: 'CDMX',
      state: 'CMX',
      postalCode: '06600',
      planId: plan.slug,
      // The signup form always sends the group, empty until the user fills it
      // (`register.page.ts`: `fiscalProfile ?? {}`), which is what makes the refusal name the
      // missing régimen fiscal instead of the whole absent object.
      fiscalProfile: {},
    },
  });
  // A validation failure travels as `fieldErrors`: one entry per field, naming a catalogue key and
  // its parameters (the country's label for the identifier, the missing profile field), never a
  // sentence — `localizedValidationExceptionFactory`. The checks read those entries.
  const mexicanErrors = fieldErrorsOf(badMexican.json());
  const mexicanTaxId = mexicanErrors.find((e) => e.property === 'taxId');
  check('an invalid RFC is refused', badMexican.statusCode === 400 && Boolean(mexicanTaxId));
  check(
    'the refusal names the RFC specifically',
    mexicanTaxId?.params?.['label'] === 'RFC',
    JSON.stringify(mexicanTaxId ?? mexicanErrors),
  );
  check(
    "Mexico's régimen fiscal is demanded",
    mexicanErrors.some(
      (e) => e.property === 'fiscalProfile' && JSON.stringify(e.params ?? {}).toLowerCase().includes('régimen'),
    ),
    JSON.stringify(mexicanErrors.find((e) => e.property === 'fiscalProfile') ?? ''),
  );
  check(
    'no English validator message leaks into a Spanish response',
    !mexicanErrors.some((e) => e.key === 'validation.constraints.fallback'),
    JSON.stringify(mexicanErrors.find((e) => e.key === 'validation.constraints.fallback') ?? ''),
  );

  const missingAddress = await inject({
    method: 'POST',
    url: '/api/v1/auth/register-checkout',
    payload: {
      organizationName: 'Probe',
      countryCode: 'DO',
      taxpayerKind: 'company',
      taxId: '131190316',
      firstName: 'A',
      lastName: 'B',
      email: 'do-probe@example.test',
      password,
      fiscalProfile: { tipoIngreso: '01' },
      city: 'Santo Domingo',
      state: '32',
      planId: plan.slug,
    },
  });
  const addressErrors = fieldErrorsOf(missingAddress.json()).filter((e) => e.property === 'address');
  check(
    'one empty field produces exactly one error, not three contradictory ones',
    addressErrors.length === 1 && addressErrors[0].key === 'validation.register_user.registered_address_required',
    JSON.stringify(addressErrors),
  );

  /**
   * The signup gates, driven at the service.
   *
   * Over HTTP the plan's Stripe Price is resolved first, so with billing unconfigured — the
   * documented local setup — the request never reaches these. What they pin is the ORDER, which
   * is a security decision: control of the mailbox is proven before the platform will say
   * anything about which fiscal identities it already knows.
   */
  const baseSignup = {
    organizationName: 'Otra Empresa',
    countryCode: 'DO',
    taxpayerKind: 'company',
    taxId: '130862346', // the identity registered above
    firstName: 'A',
    lastName: 'B',
    password,
    fiscalProfile: { tipoIngreso: '01' },
    address: 'Calle 2',
    city: 'Santo Domingo',
    state: '32',
    postalCode: '10101',
    // The terms are accepted in the payload itself now (QA: the checkbox was read by nobody), at
    // the edition in force. Without them the call stops at "terms not accepted" and never reaches
    // the duplicate-identity gate this probe is for.
    acceptTerms: true,
    termsVersion: LEGAL_DOCUMENTS.terms.version,
    privacyVersion: LEGAL_DOCUMENTS.privacy.version,
  };

  let emailGateEnforced = false;
  let emailGateDetail = '';
  try {
    await registration.createPendingRegistration(
      { ...baseSignup, email: `unverified-${Date.now()}@example.test` } as never,
      plan.slug,
      {
        termsVersion: LEGAL_DOCUMENTS.terms.version,
        privacyVersion: LEGAL_DOCUMENTS.privacy.version,
        acceptedAt: new Date(),
        ipAddress: null,
        userAgent: 'verify:auth-contract',
      },
    );
  } catch (e) {
    // The message KEY, not the Spanish sentence it used to carry. Server errors are raised as
    // `LocalizedException`s now and translated at the edge, so matching prose made this check
    // depend on the reader's language — it went red on the refactor while the gate itself was
    // never touched. `messageKey` is the stable identifier and is what the gate is.
    const messageKey = (e as { messageKey?: string }).messageKey ?? (e as Error).message;
    emailGateEnforced = messageKey === 'auth.email_verification_code_required';
    if (!emailGateEnforced) emailGateDetail = messageKey;
  }
  check('signup demands a verified email before anything else', emailGateEnforced, emailGateDetail);

  /**
   * A duplicate fiscal identity is refused BEFORE Stripe is called — but only once the mailbox is
   * proven, so the endpoint cannot be used as an oracle for "is this RNC already a customer".
   *
   * The pre-verified token is the same one the email magic link issues; minting it here is how
   * the check can be reached without a mailbox.
   */
  const duplicateEmail = `dup-${Date.now()}@example.test`;
  const preVerified = app.get(JwtService).sign(
    { sub: duplicateEmail, verType: 'EMAIL_VERIFY', type: 'VERIFICATION_PRE_VERIFIED' },
    { secret: AuthConfig.JWT_PREVERIFY_SECRET, expiresIn: '10m' },
  );

  let duplicateRejected = false;
  let duplicateDetail = '';
  try {
    await registration.createPendingRegistration(
      { ...baseSignup, email: duplicateEmail, emailVerificationCode: preVerified } as never,
      plan.slug,
      {
        termsVersion: LEGAL_DOCUMENTS.terms.version,
        privacyVersion: LEGAL_DOCUMENTS.privacy.version,
        acceptedAt: new Date(),
        ipAddress: null,
        userAgent: 'verify:auth-contract',
      },
    );
  } catch (e) {
    duplicateRejected = (e as { status?: number }).status === 409;
    duplicateDetail = `${(e as { status?: number }).status} ${(e as Error).message}`;
  }
  check(
    'a tax id already registered is refused BEFORE checkout, not after the charge',
    duplicateRejected,
    duplicateRejected ? '' : duplicateDetail,
  );

  // ---------------------------------------------------------------------------------------
  // Sign in.
  // ---------------------------------------------------------------------------------------
  const wrongPassword = await inject({
    method: 'POST',
    url: '/api/v1/auth/login',
    payload: { email, password: 'WrongPassword!123' },
  });
  const unknownAccount = await inject({
    method: 'POST',
    url: '/api/v1/auth/login',
    payload: { email: 'nobody-at-all@example.test', password: 'WrongPassword!123' },
  });
  /**
   * Same status, same code, same sentence — and the `timestamp` ignored.
   *
   * The two responses are generated milliseconds apart and `I18nExceptionFilter` stamps each with
   * the time it was produced, so a byte-for-byte comparison of the bodies could never be equal and
   * this check was permanently red: it was testing the clock, not the product. What must not
   * differ is anything that says whether the ACCOUNT exists, which is everything below.
   */
  const withoutTimestamp = (raw: string): string => {
    const body = JSON.parse(raw) as Record<string, unknown>;
    delete body['timestamp'];
    return JSON.stringify(body);
  };
  check(
    'an unknown address and a wrong password are indistinguishable',
    wrongPassword.statusCode === unknownAccount.statusCode &&
      withoutTimestamp(wrongPassword.body) === withoutTimestamp(unknownAccount.body),
    withoutTimestamp(wrongPassword.body) === withoutTimestamp(unknownAccount.body)
      ? ''
      : `${withoutTimestamp(wrongPassword.body)} vs ${withoutTimestamp(unknownAccount.body)}`,
  );

  const login = await inject({
    method: 'POST',
    url: '/api/v1/auth/login',
    payload: { email, password },
  });
  check('a correct password signs in', login.statusCode === 200, String(login.statusCode));

  const jar = parseCookies(login.headers['set-cookie'] as string[] | undefined);
  const access = jar['access_token'] ?? jar['__Host-access_token'];
  const refresh = jar['refresh_token'] ?? jar['__Secure-refresh_token'];
  const csrf = jar['XSRF-TOKEN'] ?? jar['__Host-XSRF-TOKEN'];

  check('the access token is delivered as a cookie', Boolean(access));
  check('the access token is httpOnly', Boolean(access?.attrs['httponly']));
  check('no token appears in the response body', !/accessToken|refreshToken/.test(login.body));
  check(
    'the refresh cookie is scoped to the refresh route only',
    String(refresh?.attrs['path']).endsWith('/auth/refresh'),
    String(refresh?.attrs['path']),
  );

  /**
   * `Max-Age` is defined in SECONDS. The whole codebase carries durations in milliseconds and
   * every call site passed them straight through, so a fifteen-minute cookie was issued with
   * `Max-Age=900000` — ten and a half days — and the refresh cookie with roughly nineteen years.
   */
  check(
    'the access cookie expires in fifteen minutes, not ten days',
    Number(access?.attrs['max-age']) === 900,
    `Max-Age=${access?.attrs['max-age']}`,
  );
  // Without "remember me" the session must end when the browser closes: a browser-session
  // cookie carries neither Max-Age nor Expires. It used to be a seven-day persistent cookie, so
  // leaving the box unticked changed nothing a person could notice.
  check(
    'without "remember me" the refresh cookie is a browser-session cookie',
    refresh?.attrs['max-age'] === undefined && refresh?.attrs['expires'] === undefined,
    `Max-Age=${refresh?.attrs['max-age']} Expires=${refresh?.attrs['expires']}`,
  );
  check(
    'without "remember me" the client is told to sign out for inactivity',
    /"persistent":false/.test(login.body) && /"inactivityTimeoutMs":\d+/.test(login.body),
    login.body.slice(0, 200),
  );

  // ---------------------------------------------------------------------------------------
  // CSRF and refresh rotation.
  // ---------------------------------------------------------------------------------------
  const refreshWithoutHeader = await inject({
    method: 'POST',
    url: '/api/v1/auth/refresh',
    headers: { cookie: cookieHeader(jar) },
  });
  check(
    'a state-changing call without the CSRF header is refused',
    refreshWithoutHeader.statusCode === 403,
    String(refreshWithoutHeader.statusCode),
  );

  const refreshed = await inject({
    method: 'POST',
    url: '/api/v1/auth/refresh',
    headers: { cookie: cookieHeader(jar), 'x-xsrf-token': csrf.value },
  });
  check('a refresh with the CSRF header succeeds', refreshed.statusCode === 200);

  const rotated = parseCookies(refreshed.headers['set-cookie'] as string[] | undefined);
  const newRefresh = rotated['refresh_token'] ?? rotated['__Secure-refresh_token'];
  check('the refresh token is rotated', newRefresh?.value !== refresh?.value);

  // ---------------------------------------------------------------------------------------
  // Authenticated surface.
  // ---------------------------------------------------------------------------------------
  const authedJar = { ...jar, ...rotated };
  // `setAuthCookies` re-issues the CSRF cookie on every rotation, so the header must carry the
  // token from the LATEST response. Sending the previous one is a genuine mismatch and the guard
  // is right to refuse it — which is itself worth pinning.
  const currentCsrf = (rotated['XSRF-TOKEN'] ?? rotated['__Host-XSRF-TOKEN'] ?? csrf).value;

  const staleCsrf = await inject({
    method: 'POST',
    url: '/api/v1/auth/logout',
    headers: { cookie: cookieHeader(authedJar), 'x-xsrf-token': csrf.value },
  });
  check(
    'a CSRF token that no longer matches the cookie is refused',
    staleCsrf.statusCode === 403,
    String(staleCsrf.statusCode),
  );
  const profile = await inject({
    method: 'GET',
    url: '/api/v1/users/profile',
    headers: { cookie: cookieHeader(authedJar) },
  });
  check('an authenticated request is served', profile.statusCode === 200);
  check(
    'the profile never carries a password hash or a TOTP secret',
    !/passwordHash|twoFactorSecret|backupCodes|invitationToken/.test(profile.body),
  );

  const anonymous = await inject({ method: 'GET', url: '/api/v1/users/profile' });
  check('an unauthenticated request is refused', anonymous.statusCode === 401);

  const sessions = await inject({
    method: 'GET',
    url: '/api/v1/auth/sessions',
    headers: { cookie: cookieHeader(authedJar) },
  });
  const sessionRows = sessions.json<Array<{ isCurrent: boolean; ipAddress: string | null }>>();
  check('the active-session list is served', sessions.statusCode === 200);
  check('the caller can tell which device they are on', sessionRows.some((s) => s.isCurrent));
  check(
    'no full IP address is exposed',
    sessionRows.every((s) => !s.ipAddress || s.ipAddress.includes('*')),
  );

  // A sensitive action needs a fresh proof of identity, not merely a live session.
  const withoutStepUp = await inject({
    method: 'POST',
    url: '/api/v1/auth/2fa/disable',
    headers: { cookie: cookieHeader(authedJar), 'x-xsrf-token': currentCsrf },
  });
  check(
    'a step-up-guarded action is refused without a step-up proof',
    withoutStepUp.statusCode === 401,
    String(withoutStepUp.statusCode),
  );

  // ---------------------------------------------------------------------------------------
  // Sign out.
  // ---------------------------------------------------------------------------------------
  const logout = await inject({
    method: 'POST',
    url: '/api/v1/auth/logout',
    headers: { cookie: cookieHeader(authedJar), 'x-xsrf-token': currentCsrf },
  });
  check('signing out succeeds', logout.statusCode === 200, String(logout.statusCode));

  const afterLogout = await inject({
    method: 'GET',
    url: '/api/v1/users/profile',
    headers: { cookie: cookieHeader(authedJar) },
  });
  // The denylist lives in the shared cache. With a per-process cache this passed locally and
  // failed in production the moment a second replica existed.
  check(
    'the access token stops working the moment the session is revoked',
    afterLogout.statusCode === 401,
    String(afterLogout.statusCode),
  );

  // ---------------------------------------------------------------------------------------
  // "Remember me", and signing out once the access token has expired.
  // ---------------------------------------------------------------------------------------
  const rememberedLogin = await inject({
    method: 'POST',
    url: '/api/v1/auth/login',
    payload: { email, password, rememberMe: true },
  });
  check('a remembered sign-in succeeds', rememberedLogin.statusCode === 200, String(rememberedLogin.statusCode));
  const rememberedJar = parseCookies(rememberedLogin.headers['set-cookie'] as string[] | undefined);
  const rememberedRefresh = rememberedJar['refresh_token'] ?? rememberedJar['__Secure-refresh_token'];
  check(
    'with "remember me" the refresh cookie lasts thirty days, in seconds',
    Number(rememberedRefresh?.attrs['max-age']) === 30 * 24 * 60 * 60,
    `Max-Age=${rememberedRefresh?.attrs['max-age']}`,
  );
  check(
    'with "remember me" the client is told not to sign out for inactivity',
    /"persistent":true/.test(rememberedLogin.body) && /"inactivityTimeoutMs":null/.test(rememberedLogin.body),
    rememberedLogin.body.slice(0, 200),
  );

  // The inactivity sign-out fires when the access token has just expired. Simulated by sending
  // everything EXCEPT the access cookie: the refresh cookie alone must be enough to end the
  // session, or the next reload renews it — the bug this pins.
  const rememberedCsrf = (rememberedJar['XSRF-TOKEN'] ?? rememberedJar['__Host-XSRF-TOKEN']).value;
  const withoutAccess = Object.fromEntries(
    Object.entries(rememberedJar).filter(([name]) => !name.includes('access_token')),
  ) as typeof rememberedJar;
  const revoke = await inject({
    method: 'POST',
    url: '/api/v1/auth/refresh/revoke',
    headers: { cookie: cookieHeader(withoutAccess), 'x-xsrf-token': rememberedCsrf },
  });
  check('signing out needs no valid access token', revoke.statusCode === 200, String(revoke.statusCode));

  const reloadAfterSignOut = await inject({
    method: 'POST',
    url: '/api/v1/auth/refresh',
    headers: { cookie: cookieHeader(withoutAccess), 'x-xsrf-token': rememberedCsrf },
  });
  check(
    'a reload after signing out cannot renew the session',
    reloadAfterSignOut.statusCode === 401,
    String(reloadAfterSignOut.statusCode),
  );

  const revokeWithoutCsrf = await inject({
    method: 'POST',
    url: '/api/v1/auth/refresh/revoke',
    headers: { cookie: cookieHeader(withoutAccess) },
  });
  check(
    'another site cannot sign a visitor out (CSRF)',
    revokeWithoutCsrf.statusCode === 403,
    String(revokeWithoutCsrf.statusCode),
  );

  console.log(
    failures.length
      ? `\nFAILURES:\n${failures.map((f) => `  - ${f}`).join('\n')}`
      : '\nTHE AUTHENTICATION SURFACE BEHAVES AS SPECIFIED',
  );
  await app.close();
  process.exit(failures.length ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
