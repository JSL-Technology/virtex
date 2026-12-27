import * as Joi from 'joi';
import { byEnvironment, developmentOnly, given, isText, jsonObject, list, oneOf, perhaps, whole } from '../variable';

/** Extensions: who checks one before it is admitted, and how much it may use when it runs. */
export const EXTENSION_VARIABLES = {
  MARKETPLACE_SIGNING_KEYS: perhaps(
    'The keys an admitted extension is signed with and checked by before it runs: a JSON object with both, or ' +
      'MARKETPLACE_SIGNING_PRIVATE_KEY and MARKETPLACE_SIGNING_PUBLIC_KEY. Required outside development.',
    jsonObject('with the keys "private" and "public", each in PEM', isText),
    '{"private":"<pem>","public":"<pem>"}',
  ),
  MARKETPLACE_SIGNING_PRIVATE_KEY: perhaps('The private key the marketplace signs extensions with, in PEM.', Joi.string()),
  MARKETPLACE_SIGNING_PUBLIC_KEY: perhaps('The public key of MARKETPLACE_SIGNING_PRIVATE_KEY, in PEM.', Joi.string()),
  ALLOW_EPHEMERAL_PLUGIN_KEYS: given(
    'Make up the keys that sign extensions at each start when there are none. Development and test only: what it signs stops being valid at the ' +
      'next start, and elsewhere the API does not start with it.',
    developmentOnly(),
  ),
  PLUGIN_MEMORY_LIMIT_MB: given('Memory of one run of an extension, in MB.', whole(128, { min: 8, max: 2_048 })),
  PLUGIN_TIMEOUT_MS: given('How long one run of an extension may take, in milliseconds.', whole(1_000, { min: 10, max: 60_000 })),
  PLUGIN_EGRESS_ALLOWLIST: given(
    'The only hosts an extension may call, separated by commas, and only when the company allowed it to.',
    list('hosts', /^[a-z0-9.*-]+(:\d+)?$/i, 'api.virtex.io,auth.virtex.io,api.taxjar.com'),
  ),
  SONAR_HOST_URL: given('Where SonarQube answers, to analyse the code of an extension.', Joi.string().uri().default('http://localhost:9000')),
  SONAR_TOKEN: perhaps('The token of SonarQube. Unset: that step is skipped.', Joi.string()),
  PLUGIN_DAST_URL: perhaps('Where the service that tries an extension running answers.', Joi.string().uri()),
  PLUGIN_DAST_TOKEN: perhaps('The token of the dynamic scanner of extensions.', Joi.string()),
  PLUGIN_DAST_MODE: given(
    'What to do when the service that tries extensions does not answer: `required` refuses the extension, `best-effort` admits it.',
    byEnvironment(oneOf('required', 'best-effort').default('best-effort'), oneOf('required', 'best-effort').default('required')),
  ),
  OPA_BIN: given('Where the Open Policy Agent program is.', Joi.string().default('tools/opa')),
  PLUGIN_OPA_POLICY: given('The policy OPA applies to an extension before admitting it.', Joi.string().default('platform/policies/security/plugin_admission.rego')),
};
