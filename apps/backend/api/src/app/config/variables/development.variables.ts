import { developmentOnly, given, perhaps, text } from '../variable';

/** The account a development checkout starts with. */
export const SEED_VARIABLES = {
  DEV_SEED: given('Create, once, an administrator ready to sign in. Development and test only.', developmentOnly('DEV_SEED cannot be enabled outside development/test.'), 'true'),
  // `tlds: false`: `.local` is no public domain, and the strict check refused the documented address (QA M-16).
  DEV_SEED_EMAIL: given('The e-mail the development account signs in with.', text().email({ tlds: false }).default('dev@virtex.local')),
  DEV_SEED_PASSWORD: perhaps('The password of the development account, 12 characters at least. Unset: one is made up and written once in the log.', text().min(12)),
  DEV_SEED_ORG: given('The company of the development account.', text().default('Virtex Dev')),
  DEV_SEED_COUNTRY: given('The country of DEV_SEED_ORG, in two letters.', text().length(2).uppercase().default('DO')),
  DEV_SEED_PLAN: given('The plan of DEV_SEED_ORG.', text().default('enterprise')),
};
