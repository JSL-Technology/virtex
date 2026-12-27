import * as Joi from 'joi';

/**
 * Variables that are many: one for each market, plan or currency.
 *
 * Declared by shape, so that this layer names no country and no plan, and adding one adds no line
 * here. What a value MEANS is the business of whoever reads it.
 */
export interface Family {
  readonly pattern: RegExp;
  readonly schema: Joi.Schema;
  readonly about: string;
  /** The names `.env.example` shows, with a value. */
  readonly examples: Readonly<Record<string, string>>;
}

/** Empty is how an operator turns one off without deleting the line. */
const blank = <S extends Joi.AnySchema>(schema: S): S => schema.empty('') as S;
const amount = () => blank(Joi.number().integer().min(0));

export const BILLING_FAMILIES: readonly Family[] = [
  {
    pattern: /^SAAS_PRICE_[A-Z]+_[A-Z]{3}$/,
    schema: amount(),
    about:
      'SAAS_PRICE_<PLAN>_<CURRENCY>: what a plan costs a month in one more currency, in its smallest unit (cents; for the ' +
      'currencies without decimals, the unit). It has to be the same as in the Stripe price: production does not start when ' +
      'they differ. A currency is offered once every plan has a price in it.',
    examples: { SAAS_PRICE_STARTER_MXN: '19900', SAAS_PRICE_PRO_MXN: '99900', SAAS_PRICE_ENTERPRISE_MXN: '399900' },
  },
  {
    pattern: /^SAAS_ANNUAL_[A-Z]+_[A-Z]{3}$/,
    schema: amount(),
    about: 'SAAS_ANNUAL_<PLAN>_<CURRENCY>: the same, a year.',
    examples: { SAAS_ANNUAL_PRO_USD: '49000' },
  },
  {
    pattern: /^SAAS_TRIAL_(?!DAYS$)[A-Z]+$/,
    schema: blank(Joi.number().integer().min(0).max(365)),
    about: 'SAAS_TRIAL_<PLAN>: the days of trial of one plan, when they are not SAAS_TRIAL_DAYS.',
    examples: { SAAS_TRIAL_PRO: '14' },
  },
];

export const INVOICING_FAMILIES: readonly Family[] = [
  {
    pattern: /^SIGNING_TRUSTED_CA_BUNDLE_[A-Z]{2}$/,
    schema: blank(Joi.string()),
    about:
      'SIGNING_TRUSTED_CA_BUNDLE_<CC>: the certification authorities a market accepts, the path of a PEM file or the PEM ' +
      'itself. A certificate that does not come from one of them is refused. For the Dominican Republic it is built from ' +
      'the signed list of INDOTEL (docs/operacion/almacen-ca-firma-RD.md).',
    examples: { SIGNING_TRUSTED_CA_BUNDLE_DO: '/etc/virtex/trust/do-ca-bundle.pem' },
  },
  {
    pattern: /^EINVOICE_[A-Z]{2}_ENVIRONMENT$/,
    schema: blank(Joi.string()),
    about:
      'EINVOICE_<CC>_ENVIRONMENT: the environment of the authority. In the Dominican Republic, `TesteCF`, `CerteCF` or ' +
      '`Produccion`. Each company has its own in Settings; this one rules in development and test, and elsewhere only for ' +
      'the companies that saved none and with EINVOICE_PROCESS_CREDENTIALS=allow.',
    examples: { EINVOICE_DO_ENVIRONMENT: 'CerteCF' },
  },
  {
    pattern: /^EINVOICE_[A-Z]{2}_(?:TOKEN|USERNAME|PASSWORD|SOAP_ACTION|STATUS_API_KEY)$/,
    schema: blank(Joi.string()),
    about:
      'EINVOICE_<CC>_ENDPOINT, _STATUS_ENDPOINT, _TOKEN, _USERNAME, _PASSWORD and _SOAP_ACTION: the channel of the whole ' +
      'installation, with the same condition. EINVOICE_DO_STATUS_API_KEY is the key of the DGII service that says whether ' +
      'its services are up: with it nothing is retried while they are not.',
    examples: { EINVOICE_MX_ENDPOINT: 'https://pac.example.com', EINVOICE_MX_TOKEN: '', EINVOICE_DO_STATUS_API_KEY: '' },
  },
  {
    pattern: /^EINVOICE_[A-Z]{2}_[A-Z0-9_]*(?:URL|ENDPOINT)$/,
    schema: blank(Joi.string().uri()),
    about:
      'EINVOICE_<CC>_…_URL: one address of an authority, for the day it changes and there is no new version yet. Unset: the ' +
      'published ones.',
    examples: { EINVOICE_DO_BASE_URL: '', EINVOICE_DO_RECEPTION_URL: '' },
  },
];
