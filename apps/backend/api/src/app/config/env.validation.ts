import * as Joi from 'joi';
import * as crypto from 'crypto';
import { parseExternalEffects } from './external-effects';
import { parseProductUrls } from './product-deployments';
import { MALWARE_SCANNER_ENGINES } from '../common/uploads/scanning/malware-scanner';

/**
 * Startup validation for the process environment.
 *
 * Lives in its own file rather than inside `app.module.ts` because the rule it encodes is
 * security-critical and therefore has to be testable on its own: a deployment must refuse to
 * start when a secret is missing, and a developer must be able to start without inventing one.
 * Those two claims are pinned in `env.validation.spec.ts`.
 */

/**
 * The two environments that are allowed to fall back to generated values.
 *
 * `.required()` is load-bearing and is not about NODE_ENV being mandatory (it is, separately,
 * below). `Joi.when(key, { is })` matches when the key's value SATISFIES the `is` schema, and a
 * Joi schema accepts `undefined` unless told otherwise — so `Joi.valid('development', 'test')`
 * alone matched an ABSENT NODE_ENV, and every helper built on it therefore took the development
 * branch: generated secrets, localhost database credentials, reCAPTCHA off.
 *
 * That made "the operator forgot to set NODE_ENV" indistinguishable from "the operator asked for
 * development", in a way that survived even a required NODE_ENV — because with
 * `abortEarly: false` Joi still evaluates and defaults every other key while collecting the error.
 *
 * With `.required()` on the `is` schema, an absent NODE_ENV matches nothing and every branch falls
 * to `otherwise`, which is the strict one.
 */
const DEV_LIKE = Joi.string().valid('development', 'test').required();

/** Third-party credentials: mandatory in a deployment, absent-and-degraded in development. */
const optionalInDev = () =>
  Joi.when('NODE_ENV', {
    is: DEV_LIKE,
    then: Joi.string().optional(),
    otherwise: Joi.string().required(),
  });

/** A value that is required in a deployment and has a working local default in development. */
const devDefault = (value: string, base: Joi.StringSchema = Joi.string()) =>
  Joi.when('NODE_ENV', {
    is: DEV_LIKE,
    then: base.default(value),
    otherwise: base.required(),
  });

/** Credentials that only matter when the S3 storage driver is selected. */
const requiredForS3 = () =>
  Joi.when('STORAGE_DRIVER', {
    is: 's3',
    then: Joi.string().required(),
    otherwise: Joi.string().optional(),
  });

/**
 * A cryptographic secret: mandatory in a deployment, auto-filled for local development.
 *
 * The secrets have always been required unconditionally, which is right for a deployment and made
 * the application impossible to run locally: `nx serve api` refused to start with a wall of
 * sixteen "is required" messages, and a developer who only wanted to work on the login screen had
 * to invent JWT secrets, an encryption key, Stripe price ids, a Stripe secret key, a webhook
 * secret and an S3 bucket before seeing a single request served. The visible symptom is the one a
 * browser console reports: every call to :3000 answers ERR_CONNECTION_REFUSED, because nothing is
 * listening.
 *
 * The fallback is derived from the variable's own name, so it is stable across restarts (sessions
 * survive a reload), different for every secret (one leaked value does not forge the others), and
 * public knowledge — it is in this file — so it is worthless anywhere real. It is reachable ONLY
 * when NODE_ENV is exactly `development` or `test`; every other value, including unset, `staging`
 * and `prod`, still fails fast. That is the same allow-list `auth.config.ts` enforces one layer
 * down; this applies it early enough for the process to actually reach that code.
 */
export const devSecret = (name: string): string =>
  crypto.createHash('sha256').update(`virtex-dev-only:${name}`).digest('hex');

/**
 * Placeholder values that indicate a secret was shipped rather than chosen.
 *
 * The same list `auth.config.ts` applies to the secrets it resolves itself. It lives in both
 * places on purpose — this one runs at boot for ALL nine secrets, including the five that never
 * pass through `requireSecret` (`JWT_SECRET`, `JWT_REFRESH_SECRET`, `ENCRYPTION_SECRET`,
 * `AUTH_SALT`, `JWT_SOCIAL_REGISTER_SECRET`) — and `env.validation.spec.ts` pins that the two
 * lists agree.
 */
export const INSECURE_SECRET_PATTERNS: readonly RegExp[] = [
  /change[_-]?me/i,
  /^default/i,
  /dev[_-]only/i,
  /insecure/i,
  /placeholder/i,
  /^(secret|password|changeit)$/i,
];

/** Reject a placeholder secret in a real deployment, by value rather than by length alone. */
const rejectPlaceholders = (value: string, helpers: Joi.CustomHelpers) => {
  const offending = INSECURE_SECRET_PATTERNS.find((pattern) => pattern.test(value));
  return offending ? helpers.error('string.placeholderSecret') : value;
};

const secret = (name: string, min = 32) =>
  Joi.when('NODE_ENV', {
    is: DEV_LIKE,
    then: Joi.string().min(min).default(devSecret(name)),
    // Outside development the value must be present, long enough, AND not a recognisable
    // placeholder. Length alone accepted `change-me-change-me-change-me-32` — thirty-two
    // characters of nothing.
    otherwise: Joi.string()
      .min(min)
      .custom(rejectPlaceholders)
      .required()
      .messages({
        'string.placeholderSecret':
          '{{#label}} looks like a placeholder rather than a secret. Generate a random value ' +
          '(e.g. `openssl rand -hex 32`).',
      }),
  });

/** Every secret that gets a generated development value. Exported so the spec can sweep them. */
export const CRYPTOGRAPHIC_SECRETS = [
  'JWT_SECRET',
  'JWT_REFRESH_SECRET',
  'JWT_2FA_TEMP_SECRET',
  'JWT_PREVERIFY_SECRET',
  'CSRF_SECRET',
  'ENCRYPTION_SECRET',
  'AUTH_SALT',
  'JWT_SOCIAL_REGISTER_SECRET',
  'JWT_STEP_UP_SECRET',
  'OAUTH_STATE_SECRET',
] as const;

export const envValidation = Joi.object({
  /**
   * Declared explicitly, always. There is no default.
   *
   * There used to be one — `development` — and it was the single widest hole in the configuration
   * surface, because it turned "the operator forgot" into "the operator asked for the development
   * posture". An empty environment validated clean and became a development boot: the nine
   * cryptographic secrets below were filled with values derived from a string in this file, HSTS
   * was off, the CSP admitted `unsafe-inline`, the signing key was ephemeral, reCAPTCHA was
   * disabled, `trustProxy` was false and the seeder created an administrator with a password that
   * is also in this repository. A Dockerfile missing one `ENV NODE_ENV=production` line got all of
   * that, silently.
   *
   * It also made this schema contradict `auth.config.ts`, which states the rule both files claim to
   * implement: "Every other value — including unset — is treated as a real deployment and fails
   * fast." Unset now fails fast here too, which is what makes that sentence true.
   *
   * The cost is one line in `.env` for a local checkout, and the error says so.
   */
  NODE_ENV: Joi.string()
    .valid('development', 'test', 'production')
    .required()
    .messages({
      'any.required':
        'NODE_ENV must be set explicitly to "development", "test" or "production". ' +
        'There is no default: an unset value used to mean "development", which silently unlocked ' +
        'development secrets and a seeded administrator account. For a local checkout, copy ' +
        '.env.example to .env (it sets NODE_ENV=development).',
      'any.only':
        'NODE_ENV must be exactly "development", "test" or "production" (got "{{#value}}"). ' +
        'A value such as "staging" or "prod" is rejected rather than falling through to the ' +
        'development branch.',
    }),

  // ── Exchange rates (XE Currency Data API) ─────────────────────────────────
  //
  // Both credentials or neither: a deployment with only one of them is a deployment whose daily
  // refresh fails every night with an authentication error nobody reads, and whose books quietly
  // have no rates.
  XE_API_ID: Joi.string().allow('').optional(),
  XE_API_KEY: Joi.string().allow('').optional().when('XE_API_ID', {
    is: Joi.string().min(1).required(),
    then: Joi.string().min(1).required(),
  }),
  XE_API_BASE_URL: Joi.string().uri().default('https://xecdapi.xe.com/v1'),

  // Banco de México's SIE API token, which Mexico's official-rate feed sends in `Bmx-Token`
  // (markets/mx/accounting/official-rates.ts; FINB-03). Free, issued per requester by Banxico.
  // Without it the feed records each reading as skipped, naming this variable, and Mexican companies
  // enter the DOF rate themselves, as they did before.
  BANXICO_SIE_TOKEN: Joi.string().allow('').optional(),

  /**
   * The AI platform. Every key is optional: without `ANTHROPIC_API_KEY` the features that need a
   * language model answer 503 and the forms they assist work exactly as before, and without
   * `VOYAGE_API_KEY` duplicates are found by barcode and name rather than by image. Nothing else
   * in the product depends on either.
   *
   * The model names are configuration, not code, so moving a feature to a newer model is a deploy
   * setting. The defaults are the models the AI architecture document chose (docs/IA_PLAN_MAESTRO.md).
   */
  AI_ENABLED: Joi.boolean().default(true),
  ANTHROPIC_API_KEY: Joi.string().allow('').optional(),
  /**
   * Receiving mail (supplier bills and customer orders by e-mail). Both optional: without them the
   * addresses are not shown and the webhook refuses every request. The domain is the one the mail
   * receiver accepts for (`bills+<token>@<domain>`); the secret signs what it posts.
   */
  INBOUND_MAIL_DOMAIN: Joi.string().hostname().allow('').optional(),
  INBOUND_MAIL_WEBHOOK_SECRET: Joi.string().min(32).allow('').optional(),
  /**
   * Where the API is reached from outside, with its prefix: `https://api.example.com/api/v1`.
   *
   * Everything the API hands out that must come back to it is built from this: the SSO and step-up
   * redirect URIs registered at each identity provider (docs/DEPLOYMENT.md), the OAuth issuer and
   * resource of the MCP endpoint (which take its origin), and the signed links to stored files that
   * a browser fetches (`StorageLinks`).
   *
   * It was optional, and each reader supplied its own fallback: the SSO services
   * `http://localhost:3000/api/v1` — so a deployment that forgot it registered localhost callbacks
   * with its identity providers — and the MCP endpoint the request's own host. Outside development it
   * is now required, and https: a link to a stored file is a credential for that file for as long
   * as it lasts, and it must not travel in the clear.
   */
  API_PUBLIC_URL: Joi.when('NODE_ENV', {
    is: DEV_LIKE,
    then: Joi.string().empty('').uri({ scheme: ['https', 'http'] }).default('http://localhost:3000/api/v1'),
    otherwise: Joi.string().uri({ scheme: ['https'] }).required(),
  }),
  AI_MODEL_VISION: Joi.string().default('claude-opus-5-5'),
  AI_MODEL_NARRATIVE: Joi.string().default('claude-opus-5-5'),
  AI_MODEL_DEEP_ANALYSIS: Joi.string().default('claude-fable-5-1'),
  /**
   * The copilot's own model, and the one for short classification tasks (mapping a file's columns,
   * choosing between two bank matches). They default to the models those features used before, so
   * a deployment changes nothing until it chooses to; the evaluation suite (tools/ai-evals) is what
   * shows whether a smaller model is good enough for them.
   */
  AI_MODEL_COPILOT: Joi.string().default(Joi.ref('AI_MODEL_VISION')),
  AI_MODEL_LIGHT: Joi.string().default(Joi.ref('AI_MODEL_NARRATIVE')),
  /**
   * What a company may spend on language models per month, in US dollars, when it has not set its
   * own budget (Administration › AI), and the most it may set. A budget is money, not credits: the
   * top plan's credits are unlimited, and a runaway loop must still stop somewhere.
   */
  AI_DEFAULT_MONTHLY_BUDGET_USD: Joi.number().min(0).default(200),
  AI_MAX_MONTHLY_BUDGET_USD: Joi.number().min(0).default(10_000),
  AI_REQUEST_TIMEOUT_MS: Joi.number().integer().min(5_000).max(600_000).default(90_000),
  VOYAGE_API_KEY: Joi.string().allow('').optional(),
  VOYAGE_MULTIMODAL_MODEL: Joi.string().default('voyage-multimodal-3'),
  /**
   * Look a scanned or photographed barcode up in Open Food Facts (public, free, food and drink)
   * when it is not already in the tenant's catalogue. Off by default: it sends the barcode — and
   * only the barcode — to a third party, which is a decision for whoever runs the deployment.
   */
  AI_OPEN_FOOD_FACTS_ENABLED: Joi.boolean().default(false),
  AI_OPEN_FOOD_FACTS_URL: Joi.string().uri().default('https://world.openfoodfacts.org'),

  // H-01 FIX: All cryptographic secrets required at startup — fail fast before any module
  // initializes. Development gets a generated, deployment-unusable value; see `secret` above.
  JWT_SECRET: secret('JWT_SECRET'),
  JWT_REFRESH_SECRET: secret('JWT_REFRESH_SECRET'),
  JWT_2FA_TEMP_SECRET: secret('JWT_2FA_TEMP_SECRET'),
  JWT_PREVERIFY_SECRET: secret('JWT_PREVERIFY_SECRET'),
  CSRF_SECRET: secret('CSRF_SECRET'),
  ENCRYPTION_SECRET: secret('ENCRYPTION_SECRET'),
  AUTH_SALT: secret('AUTH_SALT', 16),

  /**
   * The outgoing encryption secret during a rotation. Decrypt-only: {@link CryptoUtil} writes with
   * `ENCRYPTION_SECRET` and keeps this one in the ring so data re-encrypts itself as it is
   * touched. Drop it once the longest-lived ciphertext has been rewritten.
   *
   * Optional everywhere, and never a placeholder when present.
   */
  ENCRYPTION_SECRET_PREVIOUS: Joi.string()
    .min(32)
    .custom(rejectPlaceholders)
    .optional()
    .messages({
      'string.placeholderSecret':
        '{{#label}} looks like a placeholder rather than a secret. Remove it or set the real ' +
        'previous value.',
    }),

  // Used with `getOrThrow` at runtime but absent from this schema, so the application started
  // happily and then failed on the first social sign-up with a 500 that named no cause.
  JWT_SOCIAL_REGISTER_SECRET: secret('JWT_SOCIAL_REGISTER_SECRET'),
  JWT_STEP_UP_SECRET: secret('JWT_STEP_UP_SECRET'),

  /**
   * Keys the OAuth/SSO handshake cookie. Declared here because `OauthStateService` reads it with
   * `get` and used to fall back to `ENCRYPTION_SECRET` when it was absent — which silently undid
   * the key separation the service exists to provide, on every deployment that had not set it.
   */
  OAUTH_STATE_SECRET: secret('OAUTH_STATE_SECRET'),

  /**
   * The development seeder. Declared here so its contract is visible and validated rather than
   * being three undeclared strings read straight from the environment.
   *
   * `DEV_SEED` is affirmative and only meaningful in development/test: `main.ts` requires the
   * literal `'true'`, so the default is to create nothing. `DEV_SEED_PASSWORD` has NO default —
   * when it is absent the seeder generates one per boot and prints it once, which is how the
   * committed `dev12345` stopped being a credential in this repository.
   */
  DEV_SEED: Joi.when('NODE_ENV', {
    is: DEV_LIKE,
    then: Joi.boolean().default(false),
    otherwise: Joi.boolean().valid(false).default(false).messages({
      'any.only': 'DEV_SEED cannot be enabled outside development/test.',
    }),
  }),
  // `tlds: false`: the documented default is `dev@virtex.local`, and `.local` is not a public TLD,
  // so the strict check refused to boot with the very address the README tells you to use (QA M-16).
  DEV_SEED_EMAIL: Joi.string().email({ tlds: false }).optional(),
  DEV_SEED_PASSWORD: Joi.string().min(12).optional(),
  DEV_SEED_ORG: Joi.string().optional(),
  DEV_SEED_COUNTRY: Joi.string().length(2).uppercase().optional(),

  // Passkeys are bound to the relying-party id. It defaulted to 'localhost', which does not match
  // any production origin, so every WebAuthn operation failed the origin check — silently, since
  // the browser simply refuses. Required wherever a real origin exists.
  WEBAUTHN_RP_ID: devDefault('localhost', Joi.string().hostname()),

  // Where the client lives. Every emailed link and OAuth redirect is built from it. Defaulted to
  // the Angular dev server in development so a local run needs no configuration at all. It is also
  // where this cell serves the ERP (`config/product-deployments.ts`).
  FRONTEND_URL: devDefault('http://localhost:4200', Joi.string().uri()),
  // The cell this deployment is (ADR-0011): its code in `control_plane.cells`, checked at boot.
  // There is one cell today.
  CELL_CODE: Joi.string().pattern(/^[a-z0-9][a-z0-9-]*$/).default('primary'),
  // The products this cell serves besides the ERP, and where: a JSON object from product code to
  // address, e.g. {"retail":"https://retail.example.com"}. Unset, it serves only the ERP.
  PRODUCT_URLS: Joi.string().optional().custom((value: string | undefined) => {
    parseProductUrls(value); // throws with the reason
    return value;
  }),
  // Comma-separated. In development: the ERP (4200) and the point of sale (4300), each its own app.
  CORS_ORIGIN: devDefault('http://localhost:4200,http://localhost:4300'),
  API_PREFIX: Joi.string().optional().default('api/v1'),

  // Stripe price ids, one per plan. Without them the plans exist but cannot be subscribed to, and
  // signup fails at the last step with "this plan is not available" — which is the correct local
  // behaviour, and a much better one than refusing to start the whole API.
  STRIPE_PRICE_STARTER: optionalInDev(),
  STRIPE_PRICE_PRO: optionalInDev(),
  STRIPE_PRICE_ENTERPRISE: optionalInDev(),

  // Outbound SMS fraud controls. Both have safe defaults; naming them here documents that they
  // exist and are meant to be tuned per market.
  SMS_ALLOWED_COUNTRY_CODES: Joi.string().optional(),
  SMS_GLOBAL_DAILY_LIMIT: Joi.number().integer().positive().optional(),

  // Electronic invoicing — the same variables in every market.
  // AES-256-GCM key that encrypts signing certificates at rest, whichever authority issued them.
  // Mandatory to issue an electronic document — the certificate vault refuses to operate without
  // it — but optional in a deployment so tenants in a market with no regime, or that do not use
  // one, can boot without configuring it. In development it gets the same stable generated value
  // as every other local secret: without one a developer could not load a certificate, and so
  // could not issue a single electronic document.
  SIGNING_CERT_ENCRYPTION_KEY: Joi.when('NODE_ENV', {
    is: DEV_LIKE,
    then: Joi.string().min(16).default(devSecret('SIGNING_CERT_ENCRYPTION_KEY')),
    otherwise: Joi.string().min(16).optional(),
  }),
  // The signing keyring (audit 2026-12-13, A-06; `einvoicing/services/signing-keyring.ts`). Each
  // stored envelope names the key that sealed it, so these ids must stay stable once used. The ring
  // as a whole (unique ids, an active key behind the retired ones) is checked when the vault starts:
  // a misconfigured ring stops the boot.
  // The id of SIGNING_CERT_ENCRYPTION_KEY; `local-1` when unset.
  SIGNING_CERT_ENCRYPTION_KEY_ID: Joi.string().pattern(/^[A-Za-z0-9_-]{1,40}$/).optional(),
  // An AWS KMS key (ARN or alias). When set it seals everything new — one data key per record — and
  // SIGNING_CERT_ENCRYPTION_KEY only opens what it sealed before.
  SIGNING_CERT_KMS_KEY: Joi.string().min(1).optional(),
  // The id of SIGNING_CERT_KMS_KEY; `kms-1` when unset.
  SIGNING_CERT_KMS_KEY_ID: Joi.string().pattern(/^[A-Za-z0-9_-]{1,40}$/).optional(),
  // The KMS key's region, when it is not AWS_REGION.
  SIGNING_CERT_KMS_REGION: Joi.string().optional(),
  // Retired keys, decrypt-only, until the nightly rotation has re-sealed what they sealed: a JSON
  // object from key id to its secret, or to {"kms": "<arn>"}.
  SIGNING_CERT_RETIRED_KEYS: Joi.string()
    .optional()
    .custom((value: string) => {
      const parsed: unknown = JSON.parse(value);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('must be a JSON object');
      return value;
    })
    .messages({ 'any.custom': 'SIGNING_CERT_RETIRED_KEYS must be a JSON object from key id to its secret, or to an object with a "kms" key ARN.' }),
  // Companies the fiscal outbox reconciler and the counterparty delivery work on at once, each on
  // its own connection (audit 2026-12-13, A-03). Keep it well under the database pool.
  FISCAL_RECONCILE_CONCURRENCY: Joi.number().integer().min(1).max(16).default(4),
  // Documents owed from an outage sent per company and market in one pass once the authority is
  // back: a sustained pace, not the backlog in a burst (R-09; services/contingency-recovery.ts).
  FISCAL_RECOVERY_PER_PASS: Joi.number().integer().min(1).max(2000).default(200),
  // Bearer token the metrics scraper presents at GET /metrics. Unset: the route answers 404.
  METRICS_TOKEN: Joi.string().min(24).optional(),
  // What this process is, published as `virtex_build_info`. The release bakes both into the image
  // (.github/workflows/release.yml, apps/backend/api/Dockerfile): a deployment does not set them.
  APP_VERSION: Joi.string().max(64).allow('').default(''),
  GIT_COMMIT: Joi.string().max(64).allow('').default(''),
  // How long a decrypted signing certificate stays in memory (certificate-vault.service.ts). 0 turns
  // the cache off; at most a day, so a key rotation is never waited on for longer.
  SIGNING_CERT_CACHE_TTL_SECONDS: Joi.number().integer().min(0).max(86400).default(900),
  // Receptor endpoints: requests per minute across ALL companies, per process, on top of the
  // per-route limits. The public receptor is unauthenticated by default (DGII makes it optional).
  RECEPTOR_GLOBAL_LIMIT_PER_MINUTE: Joi.number().integer().min(10).max(100000).default(600),
  // Accept a SELF-SIGNED signing certificate (the fixtures in tools/fixtures/signing-certificates)
  // so the electronic-document flow can be exercised locally. Only a development or test process
  // may set it: in any other environment a deployment that carried it would sign documents no
  // authority can trust, so it fails validation rather than being ignored.
  SIGNING_ALLOW_TEST_CERTIFICATES: Joi.when('NODE_ENV', {
    is: DEV_LIKE,
    then: Joi.boolean().truthy('true').falsy('false').default(false),
    otherwise: Joi.boolean().truthy('true').falsy('false').valid(false).default(false),
  }),
  // Markets whose signing trust store (`SIGNING_TRUSTED_CA_BUNDLE_<CC>`) a production process must
  // have before it starts (audit 2026-12-12, N-05): a comma-separated list of country codes, or
  // `none` for a cell that serves none of them. Unset: `DO` in production, nothing elsewhere. Built
  // with tools/trust/build-ca-bundle.mjs from the authority's Trusted List.
  SIGNING_TRUST_STORES_REQUIRED: Joi.string()
    .uppercase()
    .pattern(/^(NONE|[A-Z]{2}(,[A-Z]{2})*)$/)
    .optional(),
  // Which outbound effects this process may cause (config/external-effects.ts): `all`, `none`, or a
  // comma-separated list of kinds. Unset: `all` in a real deployment, `none` when development-like.
  // A real deployment may NOT be configured with `none`: one that silently stops transmitting fiscal
  // documents is worse than one that refuses to start.
  EXTERNAL_EFFECTS: Joi.when('NODE_ENV', {
    is: DEV_LIKE,
    then: Joi.string().lowercase().pattern(/^[a-z_]+(,[a-z_]+)*$/).optional(),
    otherwise: Joi.string().lowercase().pattern(/^[a-z_]+(,[a-z_]+)*$/).invalid('none').optional().messages({
      'any.invalid': 'EXTERNAL_EFFECTS cannot be "none" outside development and test',
    }),
  }).custom((value: string | undefined) => {
    if (value !== undefined) parseExternalEffects(value, false); // throws on an unknown kind
    return value;
  }),
  // Whether this deployment may configure a fiscal channel process-wide at all. A SaaS may not:
  // each tenant's channel is its own (`fiscal_regime_settings`). Set to `allow`, a single-tenant
  // deployment's `EINVOICE_<CC>_*` variables are read for tenants that saved no settings.
  EINVOICE_PROCESS_CREDENTIALS: Joi.string().valid('allow').optional(),
  // API key of the DGII's «FE Estatus Servicios API» (statusecf.dgii.gov.do), granted by the DGII on
  // request. With it, the outbox does not retry while the DGII reports its services down (L-11).
  // A secret: set it in the deployment's secret store, never in a committed file.
  EINVOICE_DO_STATUS_API_KEY: Joi.string().min(8).optional(),
  // How long a regime's transport waits for its authority, in milliseconds. Not a channel: it
  // applies in every process.
  EINVOICE_TIMEOUT_MS: Joi.number().integer().positive().optional(),

  // ── Extensions: admission pipeline and marketplace signing ────────────────
  //
  // Declared here, like everything else a deployment can set. They were read straight from
  // `process.env` in the services that use them, so the schema — the one description of what a
  // deployment's inputs are — did not know they existed: a misspelt name was silent, the defaults
  // lived in four different files, and two of them are switches that decide whether code is
  // scanned and whether an extension is signed with a key that survives a restart.
  //
  // Static and dynamic analysis of an extension's code before it is admitted. Without a URL the
  // step is skipped, which is why the MODE matters: `required` (the default outside development)
  // refuses an extension the scanner could not reach, `best-effort` admits it.
  SONAR_HOST_URL: Joi.string().uri().optional(),
  SONAR_TOKEN: Joi.string().allow('').optional(),
  PLUGIN_DAST_URL: Joi.string().uri().allow('').optional(),
  PLUGIN_DAST_TOKEN: Joi.string().allow('').optional(),
  PLUGIN_DAST_MODE: Joi.when('NODE_ENV', {
    is: DEV_LIKE,
    then: Joi.string().valid('required', 'best-effort').default('best-effort'),
    // A deployment may still say `best-effort` on purpose; what it may not do is end up there by
    // leaving the variable unset.
    otherwise: Joi.string().valid('required', 'best-effort').default('required'),
  }),
  // The policy engine the admission pipeline evaluates its rules with.
  OPA_BIN: Joi.string().optional(),
  PLUGIN_OPA_POLICY: Joi.string().optional(),
  // The keys the marketplace signs an admitted extension with, and the sandbox verifies before
  // running it. MANDATORY outside development: `signing-key.provider.ts` refuses to start without
  // them, because an unsigned extension running in the sandbox is arbitrary code in the tenant's
  // process. Either the bundle, or the pair.
  MARKETPLACE_SIGNING_KEYS: Joi.string().optional(),
  MARKETPLACE_SIGNING_PRIVATE_KEY: Joi.string().optional(),
  MARKETPLACE_SIGNING_PUBLIC_KEY: Joi.string().optional(),
  // Generate a throwaway signing pair at boot. Development and test only, and refused elsewhere:
  // an extension signed with it stops verifying at the next restart, so a deployment that carried
  // this would admit extensions nothing could check afterwards.
  ALLOW_EPHEMERAL_PLUGIN_KEYS: Joi.when('NODE_ENV', {
    is: DEV_LIKE,
    then: Joi.boolean().truthy('true').falsy('false').default(false),
    otherwise: Joi.boolean().truthy('true').falsy('false').valid(false).default(false),
  }),

  // ── The process itself ────────────────────────────────────────────────────
  PORT: Joi.number().port().default(3000),
  // The proxies in front, whose word on the client's address is taken (`shared/http/trust-proxy.ts`):
  // how many, or which. No default here: without it, it depends on the environment.
  TRUST_PROXY: Joi.string().allow('').optional(),
  // What the product is called in its emails, authenticator apps and passkeys.
  APP_NAME: Joi.string().empty('').default('Virtex'),
  CACHE_TTL: Joi.number().integer().min(0).default(600_000),
  // Who may read the API's documentation outside production. Without a password, nobody.
  SWAGGER_USER: Joi.string().empty('').default('admin'),
  SWAGGER_PASSWORD: Joi.string().allow('').default(''),
  // The plan of the companies the development seed creates.
  DEV_SEED_PLAN: Joi.string().optional(),
  // The directory of Microsoft accounts that may sign in: `common`, `organizations`, or one company's.
  MICROSOFT_TENANT: Joi.string().empty('').default('common'),
  PAC_TIMEOUT_MS: Joi.number().integer().positive().default(30_000),

  // ── Operational doors ─────────────────────────────────────────────────────
  //
  // Start with NO row-level isolation policies in the database. The first deployment, before the
  // migrations have run, is a legitimate case and this is how it is allowed: deliberately, by
  // name, rather than as the default behaviour — a database without isolation is indistinguishable
  // from a correct one from inside, and nobody finds out until somebody sees another company's
  // data (`shared/tenancy/tenant-isolation.check.ts`).
  DEPLOY_ALLOW_UNPROTECTED_BOOTSTRAP: Joi.boolean().truthy('true').falsy('false').default(false),
  // Where the development SMS provider writes the messages it does not send.
  SMS_OUTBOX_DIR: Joi.string().optional(),
  // The currency the platform bills its own subscriptions in — the product's, not a tenant's.
  SAAS_BASE_CURRENCY: Joi.string().uppercase().length(3).default('USD'),

  // RS256 keys: required in production, optional in development (ephemeral key is generated).
  RS_PRIVATE_KEY: Joi.when('NODE_ENV', { is: 'production', then: Joi.string().required(), otherwise: Joi.string().optional() }),
  RS_PUBLIC_KEY: Joi.when('NODE_ENV', { is: 'production', then: Joi.string().required(), otherwise: Joi.string().optional() }),
  RS_KEY_ID: Joi.string().optional().default('key-1'),
  // The public halves of the keys before this one, as JSON by key id, while tokens they signed last.
  RS_RETIRED_PUBLIC_KEYS: Joi.string().allow('').optional(),
  // With its unit: a bare number would be milliseconds, and nobody would stay signed in.
  JWT_EXPIRATION_TIME: Joi.string().pattern(/^\d+[smhd]$/, 'a number and s, m, h or d').default('1h'),

  // Database. The development defaults match the `docker run postgres:16` command in the README
  // exactly, so a checkout plus that one container is a working environment with no .env at all.
  DB_HOST: devDefault('localhost'),
  // How long a process that was asked to end may take to finish what it has in hand. Below the time
  // the platform waits before it kills it.
  SHUTDOWN_WAIT_MS: Joi.number().integer().min(0).max(600_000).default(100_000),
  DB_PORT: Joi.number().port().default(5432),
  // Connections of each replica, how long a request waits for one, and how long a statement and an
  // idle transaction may hold it. All the replicas together must fit in PostgreSQL's `max_connections`.
  DB_POOL_SIZE: Joi.number().integer().min(2).max(500).default(20),
  DB_POOL_WAIT_MS: Joi.number().integer().min(0).default(30_000),
  DB_STATEMENT_TIMEOUT_MS: Joi.number().integer().min(0).default(120_000),
  DB_IDLE_IN_TRANSACTION_TIMEOUT_MS: Joi.number().integer().min(0).default(60_000),
  DB_USERNAME: devDefault('postgres'),
  DB_PASSWORD: devDefault('postgres', Joi.string().allow('')),
  DB_NAME: devDefault('erp'),
  DB_SYNCHRONIZE: Joi.boolean().default(false),

  // Declared so Joi COERCES them to real booleans.
  //
  // `ConfigService.get<boolean>(key, false)` returns whatever is in the environment, and every
  // environment variable is a string: `'false'` is truthy. `DB_SSL=false` therefore turned TLS ON
  // and the application failed to connect with `DEPTH_ZERO_SELF_SIGNED_CERT` against a database
  // that speaks plaintext — the opposite of what the setting says. The type parameter on `get` is
  // an assertion, not a conversion; only the validation schema converts. Every boolean flag the
  // application reads is declared here for that reason.
  DB_SSL: Joi.boolean().default(false),
  DB_SSL_REJECT_UNAUTHORIZED: Joi.boolean().default(true),
  // The path of a PEM file, or the PEM itself (`shared/utils/pem-source.ts`).
  DB_SSL_CA: Joi.string().optional(),
  DB_LOGGING: Joi.boolean().default(false),

  /**
   * Redis. Not optional: the shared cache carries the revoked-session denylist, the pending-2FA
   * session, the single-use step-up markers, the re-authentication attempt budget, the cached
   * principal and the SaaS usage counters. Every one of those degrades into a per-process
   * approximation without it, silently.
   *
   * `REDIS_URL` is what every managed provider hands out and takes precedence when set; the
   * discrete variables remain for local development. Credentials and TLS are declared here
   * because nothing read them before — `CacheModule`, `QueuesModule` and the throttler each built
   * a host-and-port connection, so no managed Redis (which all require AUTH, most require TLS)
   * could be used at all.
   */
  REDIS_URL: Joi.string().uri({ scheme: ['redis', 'rediss'] }).optional(),
  REDIS_HOST: devDefault('localhost'),
  REDIS_PORT: Joi.number().port().default(6379),
  REDIS_USERNAME: Joi.string().optional(),
  REDIS_PASSWORD: Joi.string().optional(),
  // Declared so Joi coerces it; see the DB_SSL note above for why a bare string flag is a hazard.
  REDIS_TLS: Joi.boolean().default(false),
  REDIS_NAMESPACE: Joi.string().default('virtex'),

  /**
   * Rate limiting (one configuration, AppModule). Counted per person per company when signed in,
   * per client address otherwise. TTL is in MILLISECONDS — the previous `.env.example` said
   * `THROTTLE_TTL=60`, which under @nestjs/throttler 6 is a 60 ms window, i.e. no limit at all. The
   * minimum below refuses that mistake at boot instead of shipping it.
   */
  THROTTLE_TTL: Joi.number().integer().min(1000).default(60_000),
  /** What the log keeps. `debug` in development and `info` in a deployment, unless it says otherwise. */
  LOG_LEVEL: Joi.string()
    .valid('fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent')
    .when('NODE_ENV', { is: DEV_LIKE, then: Joi.string().default('debug'), otherwise: Joi.string().default('info') }),
  THROTTLE_LIMIT: Joi.number().integer().min(1).default(600),
  AUTH_THROTTLE_TTL: Joi.number().integer().min(1000).default(60_000),
  AUTH_THROTTLE_LIMIT: Joi.number().integer().min(1).default(5),

  /**
   * Outbound mail. Required in a deployment, and this is not a nicety.
   *
   * Signup demands an emailed verification code before it will accept a registration, so an API
   * that starts without SMTP has a closed funnel and answers 500 on the second step of the
   * wizard. None of these variables were declared here at all, so a production deployment booted
   * cleanly into exactly that state with nothing to indicate it — while the README claimed
   * "los correos transaccionales fallan al enviarse y se registra el error; el flujo no se rompe".
   */
  MAIL_HOST: optionalInDev(),
  MAIL_PORT: Joi.number().port().default(587),
  MAIL_USER: optionalInDev(),
  MAIL_PASSWORD: optionalInDev(),
  MAIL_FROM_ADDRESS: Joi.when('NODE_ENV', {
    is: DEV_LIKE,
    // The product is Virtex: the sender read «no-reply@virtex.local» to every recipient (CG-30).
    then: Joi.string().email().default('no-reply@virtex.local'),
    otherwise: Joi.string().email().required(),
  }),
  MAIL_FROM_NAME: devDefault('Virtex'),
  /**
   * Where customers write for help, shown on the public Contact page and in the legal texts
   * (QA C-08). Optional: without it the page offers the sending address, which is the one inbox
   * every deployment is already required to have.
   */
  SUPPORT_EMAIL: Joi.string().email().allow('').optional(),
  /** Implicit TLS (port 465). Port 587 upgrades with STARTTLS and must leave this false. */
  MAIL_SECURE: Joi.boolean().default(false),
  // Development only: where messages go when no SMTP server is configured (see mail/dev-outbox.ts).
  MAIL_OUTBOX_DIR: Joi.string().optional(),

  // H-04 FIX: reCAPTCHA controlled by explicit flag, not NODE_ENV.
  // (crypto secrets are already validated above — do not redeclare them here)
  //
  // Off by default in development, on everywhere else: a bot check that cannot be satisfied
  // locally is the difference between a registration form a developer can exercise and one that
  // rejects every submission. It is never inferred from NODE_ENV at the point of use — the flag
  // is the single switch, and in a deployment leaving it unset demands the real key.
  RECAPTCHA_DISABLED: Joi.when('NODE_ENV', {
    is: DEV_LIKE,
    then: Joi.boolean().default(true),
    otherwise: Joi.boolean().default(false),
  }),
  RECAPTCHA_V3_SECRET_KEY: Joi.when('RECAPTCHA_DISABLED', {
    is: true,
    then: Joi.string().optional(),
    otherwise: Joi.string().required(),
  }),

  // Web push. Optional as a group: all three or none. The service used to call
  // `webpush.setVapidDetails` unconditionally, which throws on a missing key — from a constructor,
  // so a missing VAPID key stopped the whole application from booting. `VAPID_SUBJECT` must be a
  // real contact address (`mailto:` or an https URL): push services use it to reach the operator,
  // and it was hardcoded to `mailto:youremail@example.com`.
  VAPID_PUBLIC_KEY: Joi.string().optional(),
  VAPID_PRIVATE_KEY: Joi.string().optional(),
  VAPID_SUBJECT: Joi.string()
    .pattern(/^(mailto:.+@.+\..+|https:\/\/.+)$/)
    .optional(),

  /**
   * Where the files people upload are kept: attachments, supplier bills, audit evidence, the
   * document repository, received mail, photos and logos.
   *
   * `local` writes them to this process's own disk and exists for development and tests. It used to
   * be the default everywhere, production included (PLT-STO-01): a deployment with two replicas, or
   * one container recreated by a deploy, lost or could not find what had been uploaded, without an
   * error until somebody asked for the file. Outside development the only driver is `s3`, and it is
   * the default there, so the bucket and region below are what a deployment must supply.
   */
  STORAGE_DRIVER: Joi.when('NODE_ENV', {
    is: DEV_LIKE,
    then: Joi.string().valid('local', 's3').default('local'),
    otherwise: Joi.string().valid('s3').default('s3').messages({
      'any.only':
        'STORAGE_DRIVER must be "s3" outside development and test (got "{{#value}}"). The local driver keeps ' +
        "uploaded files on one container's disk: another replica cannot read them and a redeploy deletes them.",
    }),
  }),
  /**
   * The local driver's directory, relative to the working directory unless absolute. Outside the
   * source tree's `public/` folder on purpose (PLT-STO-04): nothing serves it, and every file in it
   * is reached through `StorageService`, the API's checks and a signed link.
   */
  STORAGE_LOCAL_DIR: Joi.string().default('tmp/storage'),
  /**
   * How long a link to a stored file works, at least: twice as long at most, because links are cut
   * on fixed windows so that the same file keeps the same link (and the browser's cached copy) for a
   * whole window. Six hours by default; between five minutes and twelve hours.
   */
  STORAGE_LINK_TTL_SECONDS: Joi.number().integer().min(300).max(43_200).default(21_600),
  AWS_S3_BUCKET_NAME: requiredForS3(),
  AWS_REGION: requiredForS3(),
  /**
   * Static S3 keys, as a pair or not at all. Without them the SDK's own chain supplies credentials —
   * the role of the task or the instance, or a web identity — which is what a deployment on AWS
   * should use: nothing long-lived to store, leak or rotate by hand. They used to be required, so
   * the only way to run on S3 was with a permanent access key in the environment.
   */
  AWS_ACCESS_KEY_ID: Joi.string().optional(),
  AWS_SECRET_ACCESS_KEY: Joi.when('AWS_ACCESS_KEY_ID', {
    is: Joi.exist(),
    then: Joi.string().required(),
    otherwise: Joi.forbidden().messages({
      'any.unknown': 'AWS_SECRET_ACCESS_KEY is set without AWS_ACCESS_KEY_ID: set both, or neither to use the role of the task.',
    }),
  }),

  /**
   * Every file people send is scanned for malware before anything keeps it (audit 2026-11-07,
   * PLT-STO-02; `common/uploads/scanning`). `clamav` is ClamAV's daemon, reached at `CLAMD_SOCKET`
   * or at `CLAMD_HOST`:`CLAMD_PORT`; `none` scans nothing and exists for development and tests.
   * Outside them `clamav` is the only value, and the default: a file nobody judged is never kept,
   * so a deployment says where clamd answers, and every upload is refused (503) while it does not.
   */
  MALWARE_SCANNER: Joi.when('NODE_ENV', {
    is: DEV_LIKE,
    then: Joi.string().valid(...MALWARE_SCANNER_ENGINES).default('none'),
    otherwise: Joi.string().valid('clamav').default('clamav').messages({
      'any.only':
        'MALWARE_SCANNER must be "clamav" outside development and test (got "{{#value}}"): every file people ' +
        'send is scanned before it is kept, and a file nobody judged is not a clean file.',
    }),
  }),
  /** clamd's Unix socket (`LocalSocket` in clamd.conf). When set, it is used instead of host and port. */
  CLAMD_SOCKET: Joi.string().empty('').optional(),
  /** clamd's address (`TCPAddr`); required with `clamav` unless `CLAMD_SOCKET` is set. */
  CLAMD_HOST: Joi.string()
    .empty('')
    .hostname()
    .when('MALWARE_SCANNER', {
      is: 'clamav',
      then: Joi.when('CLAMD_SOCKET', { is: Joi.exist(), then: Joi.optional(), otherwise: Joi.required() }),
      otherwise: Joi.optional(),
    })
    .messages({
      'any.required': 'CLAMD_HOST is required with MALWARE_SCANNER=clamav (or CLAMD_SOCKET): it is where clamd answers.',
    }),
  /** clamd's port (`TCPSocket`). */
  CLAMD_PORT: Joi.number().port().default(3310),
  /**
   * How long one file's scan may take, whole — connect, send, verdict — before it counts as no
   * verdict and the file is refused with 503. Thirty seconds by default: far more than one file takes
   * on a daemon that is answering, and far less than a person waits for an upload.
   */
  CLAMD_TIMEOUT_MS: Joi.number().integer().min(1_000).max(300_000).default(30_000),

  // Billing. `stripeProvider` returns null without a key and `ensureStripe()` answers 503, so a
  // local run works with billing disabled instead of not running at all.
  // Which processor backs subscriptions. `simulated` completes checkouts without charging so the
  // signup and billing flows can be used on a machine with no Stripe account; it is the default
  // there when no Stripe key is set. Outside development/test only `stripe` is accepted.
  PAYMENT_PROVIDER: Joi.when('NODE_ENV', {
    is: DEV_LIKE,
    then: Joi.string()
      .valid('stripe', 'simulated')
      .when('STRIPE_SECRET_KEY', { is: Joi.exist(), then: Joi.any().default('stripe'), otherwise: Joi.any().default('simulated') }),
    otherwise: Joi.string().valid('stripe').default('stripe').messages({
      'any.only': 'PAYMENT_PROVIDER=simulated cannot be used outside development/test.',
    }),
  }),
  STRIPE_SECRET_KEY: optionalInDev(),
  STRIPE_WEBHOOK_SECRET: optionalInDev(),

  // Stripe Tax. Computing tax needs the Stripe ACCOUNT to have a registered origin (head office)
  // address and Stripe Tax activated — setup a local run does not have, so `automatic_tax` fails
  // the whole checkout with "You must have a valid head office address…". Off by default in
  // development, on everywhere else, exactly like RECAPTCHA_DISABLED: an external dependency that
  // cannot be satisfied locally must not close the signup funnel for a developer, and must stay on
  // where it matters. When on, the registration checkout enables `automatic_tax`,
  // `tax_id_collection` and mandatory billing-address collection; when off they are omitted and the
  // session is created without any tax treatment. Declared as a boolean so Joi coerces it (see the
  // DB_SSL note above: a bare `'false'` string is truthy).
  STRIPE_TAX_ENABLED: Joi.when('NODE_ENV', {
    is: DEV_LIKE,
    then: Joi.boolean().default(false),
    otherwise: Joi.boolean().default(true),
  }),
})
  /**
   * Every market's electronic-invoicing channel, by shape rather than by name.
   *
   * `EINVOICE_<CC>_…` is the one spelling a deployment configures a market with, so nineteen
   * markets need no nineteen blocks here and this file names no country. A URL is checked as a
   * URL; what a value MEANS is the regime's own business, and its adapter says so — the Dominican
   * environment used to be `DGII_ECF_ENVIRONMENT` with its three authority-specific values listed
   * here, which is how the core came to know one authority's vocabulary.
   *
   * `allow('')` because a variable left empty in a `.env` is how an operator turns an override
   * off; the regimes read a blank as unset.
   */
  .pattern(/^EINVOICE_[A-Z]{2}_[A-Z0-9_]*(?:URL|ENDPOINT)$/, Joi.string().uri().allow(''))
  .pattern(/^EINVOICE_[A-Z]{2}_(?:TOKEN|USERNAME|PASSWORD|SOAP_ACTION|ENVIRONMENT)$/, Joi.string().allow(''));
