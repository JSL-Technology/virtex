import * as Joi from 'joi';
import { AI_VARIABLES } from './variables/ai.variables';
import { BILLING_VARIABLES } from './variables/billing.variables';
import { DATABASE_VARIABLES, REDIS_VARIABLES } from './variables/database.variables';
import { SEED_VARIABLES } from './variables/development.variables';
import { EXTENSION_VARIABLES } from './variables/extensions.variables';
import { BILLING_FAMILIES, INVOICING_FAMILIES, type Family } from './variables/families';
import { FILE_VARIABLES } from './variables/files.variables';
import { INVOICING_VARIABLES } from './variables/invoicing.variables';
import { MAIL_VARIABLES } from './variables/mail.variables';
import { PROCESS_VARIABLES } from './variables/process.variables';
import { IDENTITY_VARIABLES, SECRET_VARIABLES, SESSION_VARIABLES } from './variables/sign-in.variables';
import type { Variable } from './variable';

/** Everything a deployment can set. A variable that is not here does not exist (`verify:env-schema`). */
export const VARIABLES = {
  ...PROCESS_VARIABLES,
  ...DATABASE_VARIABLES,
  ...REDIS_VARIABLES,
  ...SECRET_VARIABLES,
  ...SESSION_VARIABLES,
  ...IDENTITY_VARIABLES,
  ...MAIL_VARIABLES,
  ...FILE_VARIABLES,
  ...BILLING_VARIABLES,
  ...INVOICING_VARIABLES,
  ...AI_VARIABLES,
  ...EXTENSION_VARIABLES,
  ...SEED_VARIABLES,
};

export type VariableName = keyof typeof VARIABLES;
type ValueOf<V> = V extends Variable<infer T> ? T : never;
/** Every variable, already converted and with its default. */
export type EnvironmentValues = { readonly [K in VariableName]: ValueOf<(typeof VARIABLES)[K]> };

/** The variables whose value is a text. */
export type TextVariableName = { [K in VariableName]: string extends EnvironmentValues[K] ? K : never }[VariableName];

export const FAMILIES: readonly Family[] = [...BILLING_FAMILIES, ...INVOICING_FAMILIES];
/** The names of a family: one for each market, plan or currency. */
export type TextFamilyName = `EINVOICE_${string}_${string}` | `SIGNING_TRUSTED_CA_BUNDLE_${string}`;
export type NumberFamilyName = `SAAS_PRICE_${string}_${string}` | `SAAS_ANNUAL_${string}_${string}` | `SAAS_TRIAL_${string}`;

/** Whether the API reads this name: one of its own, or of a family. */
export const isDeclared = (name: string): boolean => Object.hasOwn(VARIABLES, name) || FAMILIES.some(({ pattern }) => pattern.test(name));

/** The sections of `.env.example`, in its order. */
export const SECTIONS: readonly { title: string; about?: string; variables: Readonly<Record<string, Variable>>; families?: readonly Family[] }[] = [
  { title: 'The process', variables: PROCESS_VARIABLES },
  { title: 'PostgreSQL', variables: DATABASE_VARIABLES },
  { title: 'Redis', variables: REDIS_VARIABLES },
  { title: 'Secrets', about: 'In development each one has a value of its own. Everywhere else the API does not start without them.', variables: SECRET_VARIABLES },
  { title: 'Sessions and sign-in', about: 'Durations take s, m, h, d and w, together or apart: 1h30m.', variables: SESSION_VARIABLES },
  { title: 'Identity providers and SMS', about: 'The identity provider of a company is configured by the company, in Settings, and not here.', variables: IDENTITY_VARIABLES },
  { title: 'Mail and notices', variables: MAIL_VARIABLES },
  { title: 'Files', variables: FILE_VARIABLES },
  { title: 'Subscriptions', variables: BILLING_VARIABLES, families: BILLING_FAMILIES },
  { title: 'Electronic invoicing and exchange rates', variables: INVOICING_VARIABLES, families: INVOICING_FAMILIES },
  { title: 'Artificial intelligence', variables: AI_VARIABLES },
  { title: 'Extensions', variables: EXTENSION_VARIABLES },
  { title: 'Development account', variables: SEED_VARIABLES },
];

/**
 * Names that are no longer read, and what took their place. The start says so when one is still
 * set: a name nobody reads is otherwise a setting that silently stopped working.
 */
export const RETIRED: Readonly<Record<string, string>> = {
  JWT_2FA_TEMP_SECRET: 'the step before the second factor is kept on the server, not in a token',
  JWT_EXPIRATION_TIME: 'JWT_ACCESS_EXPIRATION says how long an access token lasts',
  PAC_TIMEOUT_MS: 'EINVOICE_TIMEOUT_MS covers every authority and agent',
  PLUGIN_CPU_PERCENTAGE: 'it limited nothing',
  BASE_CURRENCY: 'each company has its own currency',
  SAAS_SUPPORTED_CURRENCIES: 'a currency is offered once every plan has a price in it (SAAS_PRICE_<PLAN>_<CURRENCY>)',
  NEXT_PUBLIC_RECAPTCHA_V3_SITE_KEY: 'the site key belongs to the web client, which is built with it',
};

/** What decides whether the process starts, built from the declarations. */
const environmentSchema: Joi.ObjectSchema<EnvironmentValues> = FAMILIES.reduce(
  (schema, { pattern, schema: value }) => schema.pattern(pattern, value),
  Joi.object<EnvironmentValues>(Object.fromEntries(Object.entries(VARIABLES).map(([name, { schema }]) => [name, schema]))),
);

/**
 * What a process is given, checked against the declarations: every variable converted and with its
 * default, and what is wrong with the ones that are.
 *
 * A line left empty (`NAME=`) is one nobody wrote a value on, so the variable is not set. Decided
 * here, before any rule looks: each kind of value used to say on its own what an empty one meant, and
 * a switch said it was not valid, so a copied `.env.example` could stop the start.
 */
export function readVariables(source: Readonly<Record<string, string | undefined>>): Joi.ValidationResult<EnvironmentValues> {
  const declared: Readonly<Record<string, Variable>> = VARIABLES;
  const written = Object.entries(source).filter(([name, value]) => value?.trim() || (value !== undefined && Object.hasOwn(declared, name) && declared[name].emptyIsAValue));
  return environmentSchema.validate(Object.fromEntries(written), {
    abortEarly: false,
    allowUnknown: true,
    // Joi's own sentence quotes what was given, and the id of a key is where its key gets pasted.
    messages: { 'string.pattern.base': '{{#label}} does not have the form {{#regex}}' },
  });
}

/** Every secret that gets a generated development value. Exported so that the tests can sweep them. */
export const CRYPTOGRAPHIC_SECRETS = [
  'JWT_SECRET',
  'JWT_REFRESH_SECRET',
  'JWT_PREVERIFY_SECRET',
  'CSRF_SECRET',
  'ENCRYPTION_SECRET',
  'AUTH_SALT',
  'JWT_SOCIAL_REGISTER_SECRET',
  'JWT_STEP_UP_SECRET',
  'OAUTH_STATE_SECRET',
] as const satisfies readonly VariableName[];
