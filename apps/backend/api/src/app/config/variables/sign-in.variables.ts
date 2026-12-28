import * as Joi from 'joi';
import { byEnvironment, chosen, developmentDefault, duration, flag, given, isText, jsonObject, list, perhaps, secret, whole } from '../variable';

/** The keys. Each one has its own use, so that one that leaks opens one door. */
export const SECRET_VARIABLES = {
  JWT_SECRET: given('Signs the short-lived tokens of the sign-in. Every secret here is different from the rest: `openssl rand -hex 32`.', secret('JWT_SECRET')),
  JWT_REFRESH_SECRET: given('Signs the token that renews a session.', secret('JWT_REFRESH_SECRET')),
  JWT_PREVERIFY_SECRET: given('Signs that somebody verified their e-mail or telephone while signing up.', secret('JWT_PREVERIFY_SECRET')),
  JWT_SOCIAL_REGISTER_SECRET: given('Signs a sign-up that began with Google or Microsoft.', secret('JWT_SOCIAL_REGISTER_SECRET')),
  JWT_STEP_UP_SECRET: given('Signs that somebody has just given their password again.', secret('JWT_STEP_UP_SECRET')),
  CSRF_SECRET: given('Signs the token that proves a request came from our own pages.', secret('CSRF_SECRET')),
  OAUTH_STATE_SECRET: given('Encrypts the cookie of a sign-in with an identity provider while it lasts.', secret('OAUTH_STATE_SECRET')),
  ENCRYPTION_SECRET: given(
    'Encrypts what is stored encrypted: the second factors, the credentials of each identity provider, identity ' +
      'documents and bank accounts. Losing it loses them. To change it, the one before goes in ENCRYPTION_SECRET_PREVIOUS.',
    secret('ENCRYPTION_SECRET'),
  ),
  ENCRYPTION_SECRET_PREVIOUS: perhaps(
    'The one before, while ENCRYPTION_SECRET is being changed. It only decrypts. Every night what it sealed is sealed again ' +
      'with the new one, and the log says when this one is no longer needed; `npm run ops:reseal` does it at once.',
    chosen(32, 'Remove it or set the real previous value'),
  ),
  AUTH_SALT: given('The salt the encryption keys are derived with, 16 characters at least. It is never changed: nothing stored could be read.', secret('AUTH_SALT', 16)),
  RS_PRIVATE_KEY: perhaps(
    'The private key access tokens are signed with, in PEM; the line breaks may be written `\\n`. Required in production; ' +
      'in development one is made up at each start. `openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -out private.pem`.',
    Joi.when('NODE_ENV', { is: 'production', then: Joi.string().required(), otherwise: Joi.string() }) as Joi.AnySchema<string>,
  ),
  RS_PUBLIC_KEY: perhaps(
    'The public half of RS_PRIVATE_KEY: `openssl rsa -in private.pem -pubout -out public.pem`.',
    Joi.when('NODE_ENV', { is: 'production', then: Joi.string().required(), otherwise: Joi.string() }) as Joi.AnySchema<string>,
  ),
  RS_KEY_ID: given('The name of RS_PRIVATE_KEY. It changes when the key does.', Joi.string().default('key-1')),
  RS_RETIRED_PUBLIC_KEYS: perhaps(
    'The public halves of the keys before RS_PRIVATE_KEY, a JSON object by name: they still verify and sign nothing. Take each ' +
      'one out once the longest access token it signed is over.',
    jsonObject('from key name to its public PEM', isText),
    '{"key-0":"-----BEGIN PUBLIC KEY-----\\n…\\n-----END PUBLIC KEY-----"}',
  ),
};

/** How long a session lives and how signing in is protected. Every duration takes `s`, `m`, `h`, `d` and `w`: `1h30m`. */
export const SESSION_VARIABLES = {
  JWT_ACCESS_EXPIRATION: given('How long an access token lasts, and the cookie that carries it. The session renews it on its own.', duration('15m')),
  JWT_REFRESH_EXPIRATION: given('How long a session can be renewed when the person did not ask to be remembered.', duration('7d')),
  JWT_REFRESH_REMEMBER_ME_EXPIRATION: given('How long a session lasts without being used when the person asked to be remembered.', duration('30d')),
  JWT_RESET_PASSWORD_EXPIRATION: given('How long the link to choose a new password works.', duration('15m')),
  JWT_STEP_UP_EXPIRATION: given('How long having given the password again counts, for the actions that ask for it.', duration('10m')),
  AUTH_IMPERSONATION_DURATION: given('How long a support person may act as somebody else before it ends on its own.', duration('30m')),
  AUTH_SESSION_ABSOLUTE_MAX: given('The longest a remembered session may live, counted from when it was opened, however much it is used.', duration('30d')),
  AUTH_SESSION_IDLE_TIMEOUT: given('How long a remembered session may go unused before it is over.', duration('14d')),
  AUTH_SESSION_ABSOLUTE_MAX_STANDARD: given('The longest a session that is not remembered may live: a working day.', duration('12h')),
  AUTH_SESSION_IDLE_TIMEOUT_STANDARD: given('How long a session that is not remembered may go unused: the closed tab, the laptop that went to sleep.', duration('30m')),
  AUTH_SESSION_CLIENT_IDLE_TIMEOUT: given(
    'After how long without activity the web client signs out a session that is not remembered, warning first. Shorter ' +
      'than AUTH_SESSION_IDLE_TIMEOUT_STANDARD: the client sees what the person does, the server only the renewals.',
    duration('15m'),
  ),
  AUTH_REFRESH_GRACE_PERIOD: given(
    'How long a session token just replaced is still taken, in milliseconds: two tabs that renew at once. Never one ' +
      'revoked by signing out.',
    whole(2_000, { min: 0, max: 60_000 }),
  ),
  AUTH_TOKEN_HASH_REQUIRED_AFTER: given(
    'From when every session must have its token kept as a hash. Only older ones may lack it.',
    Joi.string().isoDate().default('2026-09-21T00:00:00.000Z'),
  ),
  AUTH_PENDING_REGISTRATION_TTL: given('How long a sign-up that went to pay may take to come back, and the cookie that ties it to its browser.', duration('24h')),
  AUTH_CACHE_TTL: given('How long who a person is and what they may do is kept in the cache.', duration('15m')),
  AUTH_CACHE_RETRY_DELAY: given('How long the cache is left alone after it failed, in milliseconds.', whole(30_000, { min: 0 })),

  AUTH_THROTTLE_LIMIT: given('Attempts to sign in, sign up or recover a password from one address.', whole(5, { min: 1 })),
  AUTH_THROTTLE_TTL: given('The time AUTH_THROTTLE_LIMIT counts over, in milliseconds.', whole(60_000, { min: 1_000 })),
  THROTTLE_LIMIT: given('Requests of one person in one company, or of one address without a session.', whole(600, { min: 1 })),
  THROTTLE_TTL: given('The time THROTTLE_LIMIT counts over, in milliseconds. Not in seconds: `60` would be no limit at all.', whole(60_000, { min: 1_000 })),
  AUTH_MAX_FAILED_ATTEMPTS: given('Wrong passwords in a row before the account is locked for a while.', whole(5, { min: 1, max: 100 })),
  AUTH_LOCKOUT_DURATION: given('How long an account stays locked after too many wrong passwords.', duration('15m')),
  AUTH_SIMULATED_DELAY_MS: given('How long signing in takes at least, in milliseconds, so that it does not say which accounts exist.', whole(500, { min: 0, max: 10_000 })),
  AUTH_DUMMY_PASSWORD_HASH: given(
    'The hash checked when there is no such account, so that it takes as long. It is no secret.',
    Joi.string().default('$argon2id$v=19$m=65536,t=3,p=4$nQX58JdpAHj04FlImXHVGg$KqRBXlHTOlTtTorAd6friuDAvPPmpa+0E7cDUf/5p9I'),
  ),
  AUTH_PASSWORD_BREACH_CHECK: given(
    'Refuse a password found in known leaks (Have I Been Pwned). Only the first five characters of its hash leave the ' +
      'server, and when the service does not answer the password is taken.',
    flag(true),
  ),
  AUTH_PASSWORD_BREACH_TIMEOUT_MS: given('How long Have I Been Pwned may take to answer, in milliseconds.', whole(2_000, { min: 100, max: 30_000 })),
  AUTH_ARGON2_MEMORY_COST: given('The memory Argon2id takes to hash a password, in KiB.', whole(65_536, { min: 7_168 })),
  AUTH_ARGON2_TIME_COST: given('How many passes Argon2 makes over a password.', whole(3, { min: 1, max: 20 })),
  AUTH_ARGON2_PARALLELISM: given('How many lanes Argon2 works in.', whole(4, { min: 1, max: 16 })),
  AUTH_MFA_CODE_EXPIRATION: given('How long a code sent by e-mail or SMS works, in milliseconds.', whole(300_000, { min: 30_000, max: 3_600_000 })),
  AUTH_TOTP_WINDOW: given('Codes of the authenticator app taken before and after the current one, for clocks that disagree. Each is taken once.', whole(1, { min: 0, max: 10 })),
  AUTH_TOTP_STEP_SECONDS: given('How long a code of the authenticator app lasts, in seconds. The apps expect 30.', whole(30, { min: 15, max: 300 })),
  AUTH_IMPOSSIBLE_TRAVEL_MAX_SPEED: given('How fast somebody can travel, in km/h. A sign-in from farther than that allows is told to the person.', whole(1_500, { min: 1 })),
  AUTH_IMPOSSIBLE_TRAVEL_MIN_DISTANCE: given('How many kilometres apart two sign-ins must be before their speed is looked at.', whole(100, { min: 0 })),

  WEBAUTHN_RP_ID: given(
    'The domain passkeys belong to, without `https://`. A passkey made for one domain does not work in another.',
    developmentDefault('localhost', Joi.string().hostname()),
  ),
  RECAPTCHA_DISABLED: given(
    'Turn the bot check off, as in development, where no key can satisfy it.',
    byEnvironment(flag(true), flag(false)),
  ),
  RECAPTCHA_V3_SECRET_KEY: perhaps(
    'The secret key of reCAPTCHA v3. Required while the check is on.',
    Joi.when('RECAPTCHA_DISABLED', { is: true, then: Joi.string(), otherwise: Joi.string().required() }) as Joi.AnySchema<string>,
  ),
};

/** Signing in with somebody else's account, and the messages with a code. */
export const IDENTITY_VARIABLES = {
  GOOGLE_CLIENT_ID: perhaps('Sign in with Google: https://console.cloud.google.com/apis/credentials. Unset: it is not offered.', Joi.string()),
  GOOGLE_CLIENT_SECRET: perhaps('The secret of GOOGLE_CLIENT_ID.', Joi.string()),
  GOOGLE_CALLBACK_URL: perhaps('The address registered there, exactly.', Joi.string().uri(), 'http://localhost:3000/api/v1/auth/google/callback'),
  MICROSOFT_CLIENT_ID: perhaps(
    'Sign in with Microsoft: https://entra.microsoft.com, App registrations. Add `email` and `xms_edov` as optional ' +
      'claims of the ID token: without `xms_edov` nothing says that the address belongs to the person, and a Microsoft ' +
      'account can never be linked to an existing one.',
    Joi.string(),
  ),
  MICROSOFT_CLIENT_SECRET: perhaps('The secret of MICROSOFT_CLIENT_ID.', Joi.string()),
  MICROSOFT_CALLBACK_URL: perhaps('The address registered there, exactly.', Joi.string().uri(), 'http://localhost:3000/api/v1/auth/microsoft/callback'),
  MICROSOFT_TENANT: given(
    'Whose Microsoft accounts may enter: `common` (work and personal), `organizations` (work), `consumers` (personal) or the identifier of one company.',
    Joi.string().default('common'),
  ),
  TWILIO_ACCOUNT_SID: perhaps('The Twilio account that sends codes by SMS. Unset: in development they are written to a folder.', Joi.string()),
  TWILIO_AUTH_TOKEN: perhaps('The token of TWILIO_ACCOUNT_SID.', Joi.string()),
  TWILIO_PHONE_NUMBER: perhaps('The number the messages are sent from.', Joi.string(), '+18095550100'),
  // US, Canada, Dominican Republic, Puerto Rico (1); Mexico, Colombia, Chile, Peru, Panama, Costa Rica, Argentina,
  // Brazil, Ecuador, Uruguay, Paraguay, Bolivia, Guatemala, El Salvador, Honduras, Nicaragua and Venezuela.
  SMS_ALLOWED_COUNTRY_CODES: given(
    'The calling codes a message may go to, separated by commas, as many digits as needed: `1` is all of North America ' +
      'and `1809` only one area. Unset: the markets the product sells in.',
    list('calling codes', /^\d{1,7}$/, '1,52,57,56,51,507,506,54,55,593,598,595,591,502,503,504,505,58'),
  ),
  SMS_GLOBAL_DAILY_LIMIT: given('SMS a day for the whole platform: far above normal, far below a surprising bill.', whole(2_000, { min: 1 })),
  SMS_OUTBOX_DIR: given('Where development writes the SMS it does not send.', Joi.string().default('tmp/sms-outbox')),
};
