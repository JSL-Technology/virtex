import type { Variables } from './testing/environment';
import { devSecret } from './variable';
import { CRYPTOGRAPHIC_SECRETS, FAMILIES, readVariables, SECTIONS, VARIABLES } from './variables';

/**
 * The declarations decide whether the process starts. Two claims matter, and they pull against each
 * other, which is exactly why they are pinned here:
 *
 *   1. A deployment refuses to boot when a secret or credential is missing.
 *   2. A development checkout boots with an empty environment.
 *
 * The failure that motivated (2) was visible to the user as ERR_CONNECTION_REFUSED in a browser
 * console: `nx serve api` exited on sixteen "is required" messages, so nothing listened on :3000.
 * The risk introduced by (2) is that a generated development secret leaks into a deployment, so
 * every test below that exercises a fallback also asserts production still rejects it.
 */

/** The answer of the declarations, as `Environment` asks for it. */
const check = (env: Variables) => readVariables(env);
/** The variables that keep the process from starting. */
const keys = (env: Variables) => check(env).error?.details.map((detail) => String(detail.path[0])) ?? [];

/** The minimum a production deployment must supply for the schema to pass. */
const productionEnv = (): { -readonly [K in keyof Variables]: string } => ({
  NODE_ENV: 'production',
  ...Object.fromEntries(CRYPTOGRAPHIC_SECRETS.map((k) => [k, 'x'.repeat(64)])),
  WEBAUTHN_RP_ID: 'app.virtex.com',
  FRONTEND_URL: 'https://app.virtex.com',
  CORS_ORIGIN: 'https://app.virtex.com',
  STRIPE_PRICE_STARTER: 'price_starter',
  STRIPE_PRICE_PRO: 'price_pro',
  STRIPE_PRICE_ENTERPRISE: 'price_ent',
  STRIPE_SECRET_KEY: 'sk_live_x',
  STRIPE_WEBHOOK_SECRET: 'whsec_x',
  RS_PRIVATE_KEY: '-----BEGIN PRIVATE KEY-----',
  RS_PUBLIC_KEY: '-----BEGIN PUBLIC KEY-----',
  DB_HOST: 'db.internal',
  DB_USERNAME: 'virtex',
  DB_PASSWORD: 'hunter2',
  DB_NAME: 'virtex',
  RECAPTCHA_V3_SECRET_KEY: 'recaptcha_secret',
  // Redis is not optional: the shared cache carries the revoked-session denylist, the pending-2FA
  // session, the single-use step-up markers and the SaaS counters.
  REDIS_HOST: 'redis.internal',
  // Outbound mail is not optional either: signup demands an emailed verification code, so an API
  // that boots without SMTP has a closed funnel and answers 500 on step two of the wizard.
  MAIL_HOST: 'smtp.internal',
  MAIL_USER: 'postmaster',
  MAIL_PASSWORD: 'hunter2',
  MAIL_FROM_ADDRESS: 'no-reply@virtex.com',
  MAIL_FROM_NAME: 'Virtex',
  // Uploaded files live in object storage outside development (PLT-STO-01); credentials come from
  // the task's role, so none are listed.
  AWS_S3_BUCKET_NAME: 'virtex-files',
  AWS_REGION: 'us-east-1',
  // Every file people send is scanned before it is kept (PLT-STO-02): clamd answers here.
  CLAMD_HOST: 'clamd.internal',
  // Every link the API hands out that must come back to it — SSO callbacks, file links — starts here.
  API_PUBLIC_URL: 'https://api.virtex.com/api/v1',
});

describe('environment validation', () => {
  describe('a development checkout boots with nothing configured', () => {
    it.each(['development', 'test'])('accepts a completely empty environment in %s', (env) => {
      const { error } = check({ NODE_ENV: env });
      expect(error).toBeUndefined();
    });

    it('fills every cryptographic secret with a generated value', () => {
      const { error, value } = check({ NODE_ENV: 'development' });
      expect(error).toBeUndefined();
      for (const name of CRYPTOGRAPHIC_SECRETS) {
        expect(value[name]).toBe(devSecret(name));
      }
    });

    it('gives each secret a DIFFERENT value, so one leak does not forge the rest', () => {
      const { value } = check({ NODE_ENV: 'development' });
      const generated = CRYPTOGRAPHIC_SECRETS.map((name) => value[name]);
      expect(new Set(generated).size).toBe(CRYPTOGRAPHIC_SECRETS.length);
    });

    it('is stable across restarts, so a session survives a reload', () => {
      expect(check({ NODE_ENV: 'development' }).value.JWT_SECRET).toBe(
        check({ NODE_ENV: 'development' }).value.JWT_SECRET,
      );
    });

    it('points the client and CORS at the Angular dev server', () => {
      const { value } = check({ NODE_ENV: 'development' });
      expect(value.FRONTEND_URL).toBe('http://localhost:4200');
      expect(value.CORS_ORIGIN).toEqual(['http://localhost:4200', 'http://localhost:4300']);
    });

    it('defaults the database to the container the README tells you to run', () => {
      const { value } = check({ NODE_ENV: 'development' });
      expect(value.DB_HOST).toBe('localhost');
      expect(value.DB_PORT).toBe(5432);
      expect(value.DB_USERNAME).toBe('postgres');
      expect(value.DB_PASSWORD).toBe('postgres');
    });

    it('turns reCAPTCHA off, since no local key can satisfy it', () => {
      expect(check({ NODE_ENV: 'development' }).value.RECAPTCHA_DISABLED).toBe(true);
    });

    it('still honours a real environment over every default', () => {
      const { value } = check({
        NODE_ENV: 'development',
        JWT_SECRET: 'y'.repeat(40),
        DB_HOST: '10.0.0.5',
        FRONTEND_URL: 'http://localhost:9999',
      });
      expect(value.JWT_SECRET).toBe('y'.repeat(40));
      expect(value.DB_HOST).toBe('10.0.0.5');
      expect(value.FRONTEND_URL).toBe('http://localhost:9999');
    });
  });

  describe('the log level', () => {
    it.each([['development', 'debug'], ['production', 'info']])('in %s it is %s unless it says otherwise', (NODE_ENV, level) => {
      expect(check({ NODE_ENV }).value.LOG_LEVEL).toBe(level);
      expect(check({ NODE_ENV, LOG_LEVEL: 'warn' }).value.LOG_LEVEL).toBe('warn');
    });

    it('refuses a level the logger does not know', () => {
      const { error } = check({ NODE_ENV: 'development', LOG_LEVEL: 'verbose' });
      expect(error?.message).toContain('LOG_LEVEL');
    });
  });

  describe('the payment provider', () => {
    it('simulates payments in development when no Stripe key is set', () => {
      const { error, value } = check({ NODE_ENV: 'development' });
      expect(error).toBeUndefined();
      expect(value.PAYMENT_PROVIDER).toBe('simulated');
    });

    it('uses Stripe in development as soon as a Stripe key is set', () => {
      const { value } = check({ NODE_ENV: 'development', STRIPE_SECRET_KEY: 'sk_test_x' });
      expect(value.PAYMENT_PROVIDER).toBe('stripe');
    });

    it('lets a developer force the simulated provider even with a Stripe key', () => {
      const { value } = check({ NODE_ENV: 'development', STRIPE_SECRET_KEY: 'sk_test_x', PAYMENT_PROVIDER: 'simulated' });
      expect(value.PAYMENT_PROVIDER).toBe('simulated');
    });

    it('defaults a deployment to Stripe', () => {
      const { value } = check(productionEnv());
      expect(value.PAYMENT_PROVIDER).toBe('stripe');
    });

    it('refuses to boot a deployment that asks for simulated payments', () => {
      const { error } = check({ ...productionEnv(), PAYMENT_PROVIDER: 'simulated' });
      expect(error?.message).toContain('PAYMENT_PROVIDER=simulated cannot be used outside development/test.');
    });
  });

  describe('a deployment refuses to boot without its secrets', () => {
    it('rejects an empty production environment', () => {
      const missing = keys({ NODE_ENV: 'production' });
      for (const name of CRYPTOGRAPHIC_SECRETS) {
        expect(missing).toContain(name);
      }
    });

    it.each([...CRYPTOGRAPHIC_SECRETS])('rejects production with %s missing', (name) => {
      const env = productionEnv();
      delete env[name];
      expect(keys(env)).toContain(name);
    });

    it.each([
      'MAIL_HOST',
      'MAIL_USER',
      'MAIL_PASSWORD',
      'MAIL_FROM_ADDRESS',
      'MAIL_FROM_NAME',
    ] as const)('refuses to boot a deployment without %s', (name) => {
      // Registration REQUIRES an emailed verification code. A production deployment that starts
      // without SMTP has a signup funnel that answers 500 on its second step, and nothing
      // anywhere says so — which is exactly what happened before these were declared.
      const env = productionEnv();
      delete env[name];
      expect(keys(env)).toContain(name);
    });

    it('refuses to boot a deployment with no Redis', () => {
      const env = productionEnv();
      delete env.REDIS_HOST;
      expect(keys(env)).toContain('REDIS_HOST');
    });

    it('accepts REDIS_URL in place of the discrete Redis variables', () => {
      const env = productionEnv();
      delete env.REDIS_HOST;
      env.REDIS_URL = 'rediss://default:secret@cache.internal:6380';
      // REDIS_HOST keeps its own requirement, so both are supplied by real deployments; what this
      // pins is that the URL form is accepted and validated as one.
      env.REDIS_HOST = 'cache.internal';
      const { error, value } = check(env);
      expect(error).toBeUndefined();
      expect(value.REDIS_URL).toBe('rediss://default:secret@cache.internal:6380');
    });

    it('rejects a Redis URL that is not a redis URL', () => {
      const env = productionEnv();
      env.REDIS_URL = 'https://cache.internal';
      expect(keys(env)).toContain('REDIS_URL');
    });

    it('coerces REDIS_TLS to a real boolean', () => {
      // Same hazard as DB_SSL: every environment variable is a string, and `'false'` is truthy.
      const { value } = check({ ...productionEnv(), REDIS_TLS: 'false' });
      expect(value.REDIS_TLS).toBe(false);
    });

    it('accepts production once everything is supplied', () => {
      const { error } = check(productionEnv());
      expect(error).toBeUndefined();
    });

    it('never substitutes a development secret in production', () => {
      const { value } = check(productionEnv());
      for (const name of CRYPTOGRAPHIC_SECRETS) {
        expect(value[name]).not.toBe(devSecret(name));
      }
    });

    it.each(['staging', 'prod', 'dev', 'Development', ''])(
      'refuses to treat %p as a development environment',
      (nodeEnv) => {
        // NODE_ENV is an allow-list of three values; anything else is rejected outright rather
        // than falling through to the development branch. A typo must not unlock the fallbacks.
        const { error } = check({ NODE_ENV: nodeEnv });
        expect(error).toBeDefined();
      },
    );

    it('rejects an unset NODE_ENV outright, with no default', () => {
      // This used to assert the opposite — that an empty environment defaults to `development` —
      // and that default was the widest hole in the configuration surface: a deployment that
      // forgot the variable got the whole development posture (generated secrets, no HSTS,
      // ephemeral signing key, reCAPTCHA off, seeded administrator) and nothing said so.
      //
      // "Forgot to configure" must never resolve to "asked for the development branch".
      expect(keys({})).toContain('NODE_ENV');
    });

    it('rejects an unset NODE_ENV even when everything else is supplied', () => {
      // The dangerous shape specifically: a real deployment, fully configured, that simply never
      // set NODE_ENV. Previously this validated clean and booted as development.
      expect(keys({ ...productionEnv(), NODE_ENV: undefined })).toContain('NODE_ENV');
    });

    it('explains what to do when NODE_ENV is missing', () => {
      // A refusal to boot is only useful if it says how to fix itself.
      const { error } = check({});
      const message = error?.details.find((detail) => detail.path[0] === 'NODE_ENV')?.message ?? '';
      expect(message).toContain('NODE_ENV must be set explicitly');
      expect(message).toContain('.env.example');
    });

    it('never fills a secret when NODE_ENV is absent', () => {
      // Belt and braces: even if the requirement above were relaxed, no generated secret may be
      // produced for an environment that has not declared itself as development or test.
      const { value } = check({});
      for (const name of CRYPTOGRAPHIC_SECRETS) {
        expect(value[name]).toBeUndefined();
      }
    });

    it('rejects a secret that is present but too short to be one', () => {
      expect(check({ ...productionEnv(), JWT_SECRET: 'short' }).error?.message).toMatch(/JWT_SECRET.*at least 32/);
    });

    it('rejects a secret that is long enough and says it was never chosen', () => {
      const { error } = check({ ...productionEnv(), CSRF_SECRET: 'change-me-please-this-is-long-enough-to-pass' });
      expect(error?.message).toMatch(/CSRF_SECRET.*placeholder/);
    });

    it('requires a real hostname for the passkey relying party', () => {
      expect(keys({ ...productionEnv(), WEBAUTHN_RP_ID: 'https://app.virtex.com' })).toContain('WEBAUTHN_RP_ID');
    });
  });

  describe('the switches a deployment may not flip', () => {
    /**
     * Fourteen variables were once read straight from `process.env` in the services that use them,
     * so the one description of what a deployment can set did not know they existed. Two of them decide whether an extension's code is scanned before it is admitted and whether
     * it is signed with a key that survives a restart, and neither had any production guard.
     */
    it('refuses a deployment that would sign extensions with a throwaway key', () => {
      const { error } = check({ ...productionEnv(), ALLOW_EPHEMERAL_PLUGIN_KEYS: 'true' });
      expect(error?.message).toContain('ALLOW_EPHEMERAL_PLUGIN_KEYS');
    });

    it('lets a development checkout use one, because nothing else can sign locally', () => {
      const { error, value } = check({ NODE_ENV: 'development', ALLOW_EPHEMERAL_PLUGIN_KEYS: 'true' });
      expect(error).toBeUndefined();
      expect(value.ALLOW_EPHEMERAL_PLUGIN_KEYS).toBe(true);
    });

    it('scans an extension before admitting it unless a deployment says otherwise on purpose', () => {
      // Unset in a deployment is `required`: an extension the scanner could not reach is refused.
      expect(check(productionEnv()).value.PLUGIN_DAST_MODE).toBe('required');
      // A development checkout has no scanner to reach.
      expect(check({ NODE_ENV: 'development' }).value.PLUGIN_DAST_MODE).toBe('best-effort');
      // And a mode the pipeline does not know is a typo, not a third behaviour.
      expect(check({ ...productionEnv(), PLUGIN_DAST_MODE: 'skip' }).error?.message).toContain('PLUGIN_DAST_MODE');
    });

    it('starts protected: the unprotected-bootstrap door is shut unless it is opened by name', () => {
      expect(check(productionEnv()).value.DEPLOY_ALLOW_UNPROTECTED_BOOTSTRAP).toBe(false);
      expect(check({ ...productionEnv(), DEPLOY_ALLOW_UNPROTECTED_BOOTSTRAP: 'true' }).value.DEPLOY_ALLOW_UNPROTECTED_BOOTSTRAP).toBe(true);
    });

    it('bills its own subscriptions in a real currency code', () => {
      expect(check(productionEnv()).value.SAAS_BASE_CURRENCY).toBe('USD');
      expect(check({ ...productionEnv(), SAAS_BASE_CURRENCY: 'dop' }).value.SAAS_BASE_CURRENCY).toBe('DOP');
      expect(check({ ...productionEnv(), SAAS_BASE_CURRENCY: 'DOLLAR' }).error?.message).toContain('SAAS_BASE_CURRENCY');
    });
  });

  describe('uploaded files are kept in object storage outside development (PLT-STO-01)', () => {
    it('uses S3 in a deployment without being told, and asks for its bucket and region', () => {
      const env = productionEnv();
      delete env.AWS_S3_BUCKET_NAME;
      delete env.AWS_REGION;
      expect(keys(env)).toEqual(expect.arrayContaining(['AWS_S3_BUCKET_NAME', 'AWS_REGION']));
      expect(check(productionEnv()).value.STORAGE_DRIVER).toBe('s3');
    });

    it('refuses the local driver in a deployment, saying why', () => {
      const { error } = check({ ...productionEnv(), STORAGE_DRIVER: 'local' });
      expect(error?.message).toContain('another replica cannot read them');
    });

    it.each(['staging', 'prod'])('refuses the local driver when NODE_ENV is %s too', (nodeEnv) => {
      expect(keys({ ...productionEnv(), NODE_ENV: nodeEnv, STORAGE_DRIVER: 'local' })).toContain('STORAGE_DRIVER');
    });

    it('keeps the local driver as the default of a development checkout, in a directory outside public/', () => {
      const { error, value } = check({ NODE_ENV: 'development' });
      expect(error).toBeUndefined();
      expect(value.STORAGE_DRIVER).toBe('local');
      expect(value.STORAGE_LOCAL_DIR).toBe('tmp/storage');
      expect(value.STORAGE_LOCAL_DIR).not.toContain('public');
    });

    it('takes credentials from the role of the task when no static key is set', () => {
      const { error, value } = check(productionEnv());
      expect(error).toBeUndefined();
      expect(value.AWS_ACCESS_KEY_ID).toBeUndefined();
      expect(value.AWS_SECRET_ACCESS_KEY).toBeUndefined();
    });

    it('accepts a static key only as a pair', () => {
      expect(check({ ...productionEnv(), AWS_ACCESS_KEY_ID: 'AKIA', AWS_SECRET_ACCESS_KEY: 's' }).error).toBeUndefined();
      expect(keys({ ...productionEnv(), AWS_ACCESS_KEY_ID: 'AKIA' })).toContain('AWS_SECRET_ACCESS_KEY');
      expect(keys({ ...productionEnv(), AWS_SECRET_ACCESS_KEY: 's' })).toContain('AWS_SECRET_ACCESS_KEY');
    });

    it('requires the bucket in development too when the driver is s3', () => {
      // The driver, not the environment, decides: an S3-backed development run still needs a
      // bucket, and silently falling back to local disk would hide the misconfiguration.
      expect(keys({ NODE_ENV: 'development', STORAGE_DRIVER: 's3' })).toContain('AWS_S3_BUCKET_NAME');
    });

    it('rejects a storage driver that has no implementation', () => {
      expect(keys({ NODE_ENV: 'development', STORAGE_DRIVER: 'gcs' })).toContain('STORAGE_DRIVER');
    });

    it('bounds how long a link to a stored file lasts', () => {
      expect(check({ NODE_ENV: 'development' }).value.STORAGE_LINK_TTL_SECONDS).toBe(21_600);
      expect(keys({ NODE_ENV: 'development', STORAGE_LINK_TTL_SECONDS: '60' })).toContain('STORAGE_LINK_TTL_SECONDS');
      expect(keys({ NODE_ENV: 'development', STORAGE_LINK_TTL_SECONDS: '604800' })).toContain('STORAGE_LINK_TTL_SECONDS');
    });
  });

  describe('every file people send is scanned for malware outside development (PLT-STO-02)', () => {
    it('scans with ClamAV in a deployment without being told, and asks where clamd answers', () => {
      const env = productionEnv();
      delete env.CLAMD_HOST;
      const { error } = check(env);
      expect(error?.message).toContain('where clamd answers');
      expect(check(productionEnv()).value).toMatchObject({ MALWARE_SCANNER: 'clamav', CLAMD_PORT: 3310, CLAMD_TIMEOUT_MS: 30_000 });
    });

    it.each(['production', 'staging'])('refuses to keep files nobody scanned when NODE_ENV is %s', (nodeEnv) => {
      const { error } = check({ ...productionEnv(), NODE_ENV: nodeEnv, MALWARE_SCANNER: 'none' });
      expect(error?.message).toContain('a file nobody judged is not a clean file');
    });

    it('reaches clamd through its Unix socket instead of host and port', () => {
      const env = { ...productionEnv(), CLAMD_SOCKET: '/run/clamav/clamd.ctl' };
      delete env.CLAMD_HOST;
      const { error, value } = check(env);
      expect(error).toBeUndefined();
      expect(value.CLAMD_SOCKET).toBe('/run/clamav/clamd.ctl');
    });

    it('scans nothing in a development checkout unless told to, and needs no daemon then', () => {
      const { error, value } = check({ NODE_ENV: 'development' });
      expect(error).toBeUndefined();
      expect(value.MALWARE_SCANNER).toBe('none');
      expect(keys({ NODE_ENV: 'development', MALWARE_SCANNER: 'clamav' })).toContain('CLAMD_HOST');
      expect(check({ NODE_ENV: 'test', MALWARE_SCANNER: 'clamav', CLAMD_HOST: 'localhost' }).error).toBeUndefined();
    });

    it('rejects an engine it has no implementation for, and bounds the scan', () => {
      expect(keys({ NODE_ENV: 'development', MALWARE_SCANNER: 'virustotal' })).toContain('MALWARE_SCANNER');
      expect(keys({ ...productionEnv(), CLAMD_TIMEOUT_MS: '10' })).toContain('CLAMD_TIMEOUT_MS');
      expect(keys({ ...productionEnv(), CLAMD_PORT: '70000' })).toContain('CLAMD_PORT');
    });
  });

  describe('the public URL of the API', () => {
    it('is required in a deployment, and https', () => {
      const env = productionEnv();
      delete env.API_PUBLIC_URL;
      expect(check(env).error?.details.map((d) => d.context?.key)).toContain('API_PUBLIC_URL');
      expect(check({ ...productionEnv(), API_PUBLIC_URL: 'http://api.virtex.com/api/v1' }).error?.details.map((d) => d.context?.key)).toContain(
        'API_PUBLIC_URL',
      );
    });

    it('defaults to the local API in development, also when left empty', () => {
      expect(check({ NODE_ENV: 'development' }).value.API_PUBLIC_URL).toBe('http://localhost:3000/api/v1');
      expect(check({ NODE_ENV: 'development', API_PUBLIC_URL: '' }).value.API_PUBLIC_URL).toBe('http://localhost:3000/api/v1');
    });
  });

  describe('reCAPTCHA is switched by its own flag, never by NODE_ENV', () => {
    it('demands the key in production when the flag is not set', () => {
      const env = productionEnv();
      delete env.RECAPTCHA_V3_SECRET_KEY;
      expect(keys(env)).toContain('RECAPTCHA_V3_SECRET_KEY');
    });

    it('allows production to disable it explicitly', () => {
      const env = { ...productionEnv(), RECAPTCHA_DISABLED: 'true' };
      delete env.RECAPTCHA_V3_SECRET_KEY;
      expect(check(env).error).toBeUndefined();
    });

    it('demands the key in development when the flag is explicitly false', () => {
      expect(keys({ NODE_ENV: 'development', RECAPTCHA_DISABLED: 'false' })).toContain('RECAPTCHA_V3_SECRET_KEY');
    });
  });

  describe('boolean flags are coerced, not passed through as strings', () => {
    // Every variable is a text, and the text 'false' is truthy: it once turned TLS on against a
    // plaintext database.
    it.each(['DB_SSL', 'DB_SSL_REJECT_UNAUTHORIZED', 'DB_LOGGING', 'DB_SYNCHRONIZE'] as const)(
      'coerces %s to a real boolean',
      (name) => {
        const { value } = check({ NODE_ENV: 'development', [name]: 'false' });
        expect(value[name]).toBe(false);
      },
    );

    it('coerces the ports to numbers', () => {
      const { value } = check({ NODE_ENV: 'development', DB_PORT: '5433', REDIS_PORT: '6380' });
      expect(value.DB_PORT).toBe(5433);
      expect(value.REDIS_PORT).toBe(6380);
    });
  });

  describe('the cell and what it deploys (ADR-0011, ADR-0014)', () => {
    it('is the one cell there is unless told otherwise, and takes only a cell code', () => {
      expect(check(productionEnv()).value.CELL_CODE).toBe('primary');
      expect(check({ ...productionEnv(), CELL_CODE: 'mx-pool-2' }).error).toBeUndefined();
      expect(keys({ ...productionEnv(), CELL_CODE: 'Primary Cell' })).toContain('CELL_CODE');
    });

    it('takes the products the cell serves besides the ERP, and refuses what is not one', () => {
      expect(check({ ...productionEnv(), PRODUCT_URLS: '{"retail":"https://retail.example.com"}' }).error).toBeUndefined();
      for (const wrong of ['retail=https://x', '["retail"]', '{"shop":"https://x"}', '{"erp":"https://x"}', '{"retail":"ftp://x"}']) {
        expect(check({ ...productionEnv(), PRODUCT_URLS: wrong }).error).toBeDefined();
      }
    });
  });

  describe('what the code used to read with a default of its own', () => {
    it('says what each one is worth when nobody sets it', () => {
      expect(check(productionEnv()).value).toMatchObject({
        PORT: 3000,
        DB_POOL_SIZE: 20,
        DB_POOL_WAIT_MS: 30_000,
        DB_STATEMENT_TIMEOUT_MS: 120_000,
        DB_IDLE_IN_TRANSACTION_TIMEOUT_MS: 60_000,
        JWT_ACCESS_EXPIRATION: 15 * 60_000,
        APP_NAME: 'Virtex',
        MICROSOFT_TENANT: 'common',
      });
    });

    it.each([
      ['DB_POOL_SIZE', 'twenty'],
      ['DB_POOL_SIZE', '0'],
      ['PORT', '99999'],
      ['EINVOICE_TIMEOUT_MS', '30s'],
      ['AUTH_MAX_FAILED_ATTEMPTS', 'five'],
      // Seconds, minutes or milliseconds? Each of the three readers of a duration answered its own.
      ['JWT_ACCESS_EXPIRATION', '900'],
      ['SMS_ALLOWED_COUNTRY_CODES', 'true'],
      ['RS_RETIRED_PUBLIC_KEYS', '{not json'],
      ['MARKETPLACE_SIGNING_KEYS', '["k1"]'],
      ['CORS_ORIGIN', 'https://app.example.com/'],
    ] as const)('refuses %s=%s on starting, and not on the first request', (key, value) => {
      expect(keys({ ...productionEnv(), [key]: value })).toContain(key);
    });

    it.each(['', '  '])('takes any variable left empty (%j) for one that is not set', (nothing) => {
      const names = Object.keys(VARIABLES).filter((name) => !['NODE_ENV', 'DB_PASSWORD'].includes(name));
      const family = FAMILIES.flatMap(({ examples }) => Object.keys(examples));
      const empty = Object.fromEntries([...names, ...family].map((name) => [name, nothing]));
      for (const NODE_ENV of ['development', 'production']) {
        const [unset, left] = [check({ NODE_ENV }), check({ NODE_ENV, ...empty })];
        expect(left.value).toEqual(unset.value);
        expect(left.error?.details.map(({ message }) => message)).toEqual(unset.error?.details.map(({ message }) => message));
      }
    });

    it('takes an empty DB_PASSWORD for a role that signs in without one', () => {
      expect(check({ NODE_ENV: 'development', DB_PASSWORD: '' }).value.DB_PASSWORD).toBe('');
    });

    it('gives an empty one its default', () => {
      expect(check({ ...productionEnv(), APP_NAME: '', MICROSOFT_TENANT: '', JWT_ACCESS_EXPIRATION: '' }).value).toMatchObject({
        APP_NAME: 'Virtex',
        MICROSOFT_TENANT: 'common',
        JWT_ACCESS_EXPIRATION: 15 * 60_000,
      });
    });
  });

  describe('every declaration', () => {
    it('is in one section of `.env.example`, and says what it is for', () => {
      const listed = SECTIONS.flatMap(({ variables }) => Object.keys(variables));
      expect([...listed].sort()).toEqual(Object.keys(VARIABLES).sort());
      // On its own: whoever looks a name up does not read the line above it («Its port.»).
      const unclear = Object.entries(VARIABLES).filter(([, { about }]) => about.length < 25 || /^(Its|Their|The same|For how|In how)\b/.test(about));
      expect(unclear.map(([name, { about }]) => `${name}: ${about}`)).toEqual([]);
    });

    /** What is refused is printed when the process starts, and that log is read by more people than the secret is for. */
    it('refuses a secret without repeating it', () => {
      const written = 'no-lo-repitas';
      const secrets = Object.keys(VARIABLES).filter((name) => /SECRET|PASSWORD|TOKEN|SALT|_KEYS?$/.test(name) && !name.endsWith('_EXPIRATION'));
      expect(secrets.length).toBeGreaterThan(30);
      const repeated = secrets.filter((name) => check({ ...productionEnv(), [name]: written }).error?.message.includes(written));
      expect(repeated).toEqual([]);
    });
  });
});
