import * as Joi from 'joi';
import { isCountryCode, isPlainName } from '@virtex/shared/formats';
import { byEnvironment, chosen, converted, developmentOnly, devSecret, formatted, given, isText, jsonObject, oneOf, perhaps, whole } from '../variable';

/** `none`, or the codes of the countries. */
const countries = (written: string): readonly string[] => {
  const codes = written.split(',').map((code) => code.trim().toUpperCase()).filter(Boolean);
  if (codes.join() === 'NONE') return [];
  if (!codes.every(isCountryCode)) throw new Error('takes country codes separated by commas (`DO,MX`), or `none`');
  return codes;
};

/** A retired key: its secret, or where AWS KMS keeps it. */
const isRetiredKey = (value: unknown): value is string | { readonly kms: string } =>
  isText(value) || (typeof value === 'object' && value !== null && isText((value as { kms?: unknown }).kms));

/**
 * The name of a key, which travels inside an envelope whose parts are separated by `:`. The ring it is read into
 * (`signing-keyring.ts`) asks the same.
 */
export const isSigningKeyId = (value: unknown): value is string => isPlainName(value, 40);

const keyId = (byDefault: string) => formatted(isSigningKeyId, 'letters, digits, - and _, 40 at most', byDefault);

/** Electronic invoicing, the same names in every market. What each market adds is a family (`families.ts`). */
export const INVOICING_VARIABLES = {
  SIGNING_CERT_ENCRYPTION_KEY: perhaps(
    'Encrypts the certificates companies sign their documents with, 16 characters at least. Without it, or without a ' +
      'KMS key, no electronic document can be issued.',
    byEnvironment(Joi.string().min(16).default(devSecret('SIGNING_CERT_ENCRYPTION_KEY')), chosen(16)),
  ),
  SIGNING_CERT_ENCRYPTION_KEY_ID: given(
    'The name of SIGNING_CERT_ENCRYPTION_KEY. Each certificate says which key closed it: never change a name already used ' +
      '(docs/operacion/rotacion-clave-certificados-firma.md).',
    keyId('local-1'),
  ),
  SIGNING_CERT_KMS_KEY: perhaps('A key of AWS KMS, by its ARN or alias. When set it closes everything new, and SIGNING_CERT_ENCRYPTION_KEY only opens what it closed.', Joi.string()),
  SIGNING_CERT_KMS_KEY_ID: given('The name of SIGNING_CERT_KMS_KEY, written with what it closes.', keyId('kms-1')),
  SIGNING_CERT_KMS_REGION: perhaps('The region of SIGNING_CERT_KMS_KEY, when it is not AWS_REGION.', Joi.string()),
  SIGNING_CERT_RETIRED_KEYS: perhaps(
    'Encryption keys of certificates that only open, until the nightly rotation has closed everything with the new one: a JSON object by name.',
    jsonObject('from key id to its secret or to {"kms": "<arn>"}', isRetiredKey),
    '{"local-0":"the-previous-key"}',
  ),
  SIGNING_CERT_CACHE_TTL_SECONDS: given('How long a signing certificate already open stays in memory, in seconds. 0: not at all.', whole(900, { min: 0, max: 86_400 })),
  SIGNING_TRUST_STORES_REQUIRED: given(
    'The markets whose certification authorities (SIGNING_TRUSTED_CA_BUNDLE_<CC>) this process must have before it ' +
      'starts: country codes separated by commas, or `none`.',
    byEnvironment(converted(countries, 'none'), converted(countries, 'DO')),
  ),
  SIGNING_ALLOW_TEST_CERTIFICATES: given(
    'Take certificates signed by themselves (tools/fixtures/signing-certificates), to try the whole flow without an ' +
      'authority. Development and test only: elsewhere the API does not start with it.',
    developmentOnly(),
  ),
  EINVOICE_TIMEOUT_MS: given('How long a tax authority, or its authorised agent, may take to answer, in milliseconds.', whole(45_000, { min: 1_000, max: 300_000 })),
  EINVOICE_PROCESS_CREDENTIALS: perhaps(
    'Let the variables of a market (EINVOICE_<CC>_…) speak for the companies that saved no channel of their own. Only for the ' +
      'installation of a single company: with several, each one has its own in Settings.',
    oneOf('allow'),
    'allow',
  ),
  FISCAL_RECONCILE_CONCURRENCY: given('Companies whose pending documents are looked after at once, each on its own connection.', whole(4, { min: 1, max: 16 })),
  FISCAL_RECOVERY_PER_PASS: given(
    'Once an authority is back, owed documents sent per company and market in each pass: a steady pace, not all of them in a burst.',
    whole(200, { min: 1, max: 2_000 }),
  ),
  RECEPTOR_GLOBAL_LIMIT_PER_MINUTE: given(
    'Requests a minute to the public addresses that receive the documents of other issuers, for all companies together, per process.',
    whole(600, { min: 10, max: 100_000 }),
  ),
  XE_API_ID: perhaps('Exchange rates of XE (https://currencydata.xe.com): the account. Unset: each company enters its own. Its free trial gives invented rates, and they are never stored.', Joi.string()),
  XE_API_KEY: perhaps('The key of XE_API_ID. Required with it.', Joi.string().when('XE_API_ID', { is: Joi.exist(), then: Joi.required() })),
  XE_API_BASE_URL: given('Where the XE exchange-rate service answers.', Joi.string().uri().default('https://xecdapi.xe.com/v1')),
  BANXICO_SIE_TOKEN: perhaps(
    'The token of the Banco de México, for the official Mexican rate: https://www.banxico.org.mx/SieAPIRest/service/v1/token. ' +
      'Unset: Mexican companies enter it themselves.',
    Joi.string(),
  ),
};
