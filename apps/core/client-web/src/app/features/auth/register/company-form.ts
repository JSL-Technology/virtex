import { FormBuilder, FormGroup, Validators } from '@angular/forms';
import { CountryConfig, FiscalFieldSpec, TaxpayerKind } from '../../../core/services/country.service';
import { fiscalFieldsFor, syncFiscalFieldControls } from '../../../shared/components/fiscal-fields';
import { applyAddressModel, structuredAddressControls } from '../../../shared/components/address-lines';

/**
 * The company half of a signup: its fiscal configuration, what it does, and the plan it pays for.
 *
 * Shared by the public signup and by «Add a company» for someone already signed in, so a company
 * is described — and validated — the same way whichever door it comes in by. The steps that render
 * these groups (`StepConfiguration`, `StepBusiness`, `StepPlan`) take a group as input and were
 * already independent of the page around them; what was not was this logic, which lived inside the
 * signup page and would have been copied.
 */

export function buildConfigurationGroup(fb: FormBuilder): FormGroup {
  return fb.group({
    // Empty until a country is loaded (the route's, the detected one, the company's): the country's
    // configuration fills it, and its currency, so nothing assumes one market meanwhile.
    country: ['', [Validators.required]],
    // Company or natural person. Nine of the nineteen markets issue a different fiscal identifier
    // to each, or encode the distinction inside one, and it also selects which régimen fiscal
    // options the SAT catalogue offers — so it has to be answered before the tax id can be
    // validated at all.
    taxpayerKind: ['company', [Validators.required]],
    taxId: ['', [Validators.required]],
    currency: ['', [Validators.required]],
    // Country-specific fiscal answers, added and removed as the country or the taxpayer kind
    // changes. Declared as an empty group rather than a fixed set, because which controls exist is
    // a property of the country.
    fiscalProfile: fb.group({}),
    // The fiscal address. Structured, because every electronic-invoicing regime in these markets
    // stamps these fields individually; the country's model adds the lines its documents state
    // apart (Brazil's número, complemento, bairro and IBGE município) and says which are required.
    address: ['', [Validators.required]],
    city: ['', [Validators.required]],
    state: ['', [Validators.required]],
    postalCode: [''],
    ...structuredAddressControls(),
  });
}

export function buildPlanGroup(fb: FormBuilder): FormGroup {
  return fb.group({
    // Empty until the catalogue loads: `StepPlan` then selects the RECOMMENDED plan (QA A-11). It
    // was hard-wired to 'starter' while the card marked «Recommended» was another one, so the
    // screen recommended one plan and pre-selected a different one.
    selectedPlanId: ['', [Validators.required]],
    // Monthly unless the customer picks otherwise, and only offered when every plan has an annual
    // Stripe Price behind it — the server refuses a period it cannot charge.
    billingPeriod: ['monthly', [Validators.required]],
    agreeToTerms: [false, [Validators.requiredTrue]],
  });
}

/**
 * Re-shape the configuration for a country.
 *
 * There is no fallback tax-id pattern: the country's own pattern applies, and when no country is
 * loaded the fields carry only `required`, which cannot pass silently.
 */
export function applyCountryConfig(configuration: FormGroup, config: CountryConfig, fb: FormBuilder): void {
  // The pattern follows the taxpayer kind, because several countries issue a different document to
  // a natural person: an EIN pattern applied to an SSN rejects a valid value.
  syncTaxIdValidator(configuration, config);

  // The address lines as the country's model has them, for the company's own address: the postal
  // code only where the country requires it (United States sales tax cannot be computed without a
  // ZIP), Brazil's número and bairro, the município by its IBGE code. Switching country empties a
  // division, a part or a locality code of the previous country, which the server would refuse.
  applyAddressModel(configuration, config.address, 'company');

  syncFiscalFields(configuration, config, fb);

  configuration.get('currency')?.setValue(config.currency, { emitEvent: false });
  configuration.get('country')?.setValue(config.countryCode, { emitEvent: false });
}

/**
 * Rebuild the country's extra fiscal controls.
 *
 * Which fields exist depends on the country AND on whether the taxpayer is a company or a natural
 * person — a Mexican persona moral picks from a different `RegimenFiscal` list than a persona
 * física. The server publishes the specs and this rebuilds the group from them, so opening a
 * market changes one list on the backend.
 *
 * Existing answers are carried over when the field survives the change, so switching taxpayer kind
 * does not silently wipe an address the user already typed.
 */
export function syncFiscalFields(
  configuration: FormGroup,
  config: { fiscalFields?: FiscalFieldSpec[] } | null,
  fb: FormBuilder,
): void {
  const group = configuration.get('fiscalProfile') as FormGroup | null;
  if (!group) return;
  const kind = configuration.get('taxpayerKind')?.value as TaxpayerKind | undefined;
  const division = (configuration.get('state')?.value as string | null | undefined) ?? null;
  syncFiscalFieldControls(group, fiscalFieldsFor(config?.fiscalFields ?? [], kind), fb, { kind, division });
}

/**
 * After the division of the address changes: an answer that is a place within the previous one (a
 * Dominican municipality) is cleared, because the server would refuse it.
 */
export function onDivisionChanged(configuration: FormGroup, config: CountryConfig | null, fb: FormBuilder): void {
  syncFiscalFields(configuration, config, fb);
}

/**
 * The client-side shape for the tax id, for the country AND the taxpayer kind.
 *
 * A country that issues a separate document to natural persons publishes it as
 * `individualDocument`. Validating a sole proprietor's SSN against the EIN pattern rejected a value
 * the server accepts.
 */
export function syncTaxIdValidator(
  configuration: FormGroup,
  config: { taxIdPattern: string; individualDocument?: { pattern: string } | null },
): void {
  const kind = configuration.get('taxpayerKind')?.value as TaxpayerKind | undefined;
  const pattern =
    kind === 'individual' && config.individualDocument ? config.individualDocument.pattern : config.taxIdPattern;
  const control = configuration.get('taxId');
  control?.setValidators([Validators.required, Validators.pattern(pattern)]);
  control?.updateValueAndValidity({ emitEvent: false });
}

/** After the taxpayer kind changes: its fields and its identifier scheme change with it. */
export function onTaxpayerKindChanged(configuration: FormGroup, config: CountryConfig | null, fb: FormBuilder): void {
  syncFiscalFields(configuration, config, fb);
  if (config) syncTaxIdValidator(configuration, config);
  // The tax id was validated against the other scheme; re-checking it now tells the user
  // immediately rather than after they reach the plan step.
  configuration.get('taxId')?.updateValueAndValidity();
}

/** The company fields of a signup payload, from the three groups. */
export function companyPayload(value: {
  configuration: Record<string, unknown> & { fiscalProfile?: Record<string, string> };
  business: Record<string, unknown>;
  plan: Record<string, unknown>;
}) {
  const configuration = value.configuration as {
    country: string;
    taxpayerKind: TaxpayerKind;
    taxId: string;
    fiscalProfile?: Record<string, string>;
    address: string;
    addressNumber?: string;
    addressComplement?: string;
    addressDistrict?: string;
    city: string;
    localityCode?: string;
    state: string;
    postalCode?: string;
  };
  const business = value.business as { companyName: string; industry: string; companySize?: string };
  const plan = value.plan as { selectedPlanId: string; billingPeriod: string };
  return {
    organizationName: business.companyName,
    // The only statement of the market: the region is the server's catalogue row for it.
    countryCode: configuration.country,
    taxpayerKind: configuration.taxpayerKind,
    taxId: configuration.taxId,
    fiscalProfile: configuration.fiscalProfile ?? {},
    industry: business.industry,
    companySize: business.companySize || undefined,
    address: configuration.address,
    // A line the country does not have is empty, and not sent: the server refuses it there.
    addressNumber: configuration.addressNumber || undefined,
    addressComplement: configuration.addressComplement || undefined,
    addressDistrict: configuration.addressDistrict || undefined,
    // The catalogue's name of the locality where the country codes them (see `bindAddressLines`).
    city: configuration.city || undefined,
    localityCode: configuration.localityCode || undefined,
    state: configuration.state,
    postalCode: configuration.postalCode || undefined,
    planId: plan.selectedPlanId,
    billingPeriod: plan.billingPeriod,
  };
}
