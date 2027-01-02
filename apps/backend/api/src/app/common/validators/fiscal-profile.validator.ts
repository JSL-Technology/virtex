import {
  ValidationArguments,
  ValidationOptions,
  ValidatorConstraint,
  ValidatorConstraintInterface,
  registerDecorator,
} from 'class-validator';
import {
  TaxpayerKind,
  fiscalIdentifierFor,
  knownMarket,
  storedDivision,
  taxpayerKindAffectsValidation,
  validateFiscalFields,
  validateTaxId,
  type FiscalFieldError,
  type TaxpayerKindValue,
} from '../../markets';

/**
 * Fiscal validation for the registration payload.
 *
 * What this replaces mattered: the previous constraint loaded a `FiscalRegion` row, asked its
 * strategy to validate, and returned `true` whenever the tax id or the region id was absent — so
 * omitting `fiscalRegionId` skipped fiscal validation entirely, and the "generic" strategy it
 * would otherwise have reached accepted every string. A tenant could be created with a tax id of
 * `"1"`, and the first anyone heard of it was a rejected electronic invoice.
 *
 * These constraints are synchronous and depend on nothing but the country profile: no database
 * round-trip, no injectable, no network. That is deliberate. A validation rule that can fail open
 * because a query returned nothing is not a validation rule.
 */

/**
 * A validation message, as a key and its parameters.
 *
 * `defaultMessage` has to return a string, and these messages are country-specific: they name the
 * local identifier ("RNC", "RFC", "CNPJ") and the local word for a first-level division
 * ("Provincia", "Estado", "Departamento"). Those terms follow the COUNTRY and stay as the
 * authority writes them — a Portuguese-speaking accountant registering a Dominican company is
 * still filling in an RNC for a Provincia. The sentence around them follows the READER, so it
 * travels as a key and is resolved by the validation exception factory.
 */
function message(key: string, params: Record<string, unknown> = {}): string {
  return Object.keys(params).length === 0 ? key : `${key}|${JSON.stringify(params)}`;
}

/** Reads the country code off the object being validated, whatever it is nested under. */
function countryOf(args: ValidationArguments): string {
  return (args.object as { countryCode?: string }).countryCode ?? '';
}

/** Reads the declared first-level division of the address, for the answers that are places within it. */
function divisionOf(args: ValidationArguments): string | null {
  return storedDivision(countryOf(args), (args.object as { state?: unknown }).state);
}

/** Reads the declared taxpayer kind, when the payload carries one. */
function kindOf(args: ValidationArguments): TaxpayerKind | undefined {
  const declared = (args.object as { taxpayerKind?: string }).taxpayerKind;
  return declared === TaxpayerKind.COMPANY || declared === TaxpayerKind.INDIVIDUAL
    ? (declared as TaxpayerKind)
    : undefined;
}

@ValidatorConstraint({ name: 'isSupportedCountry', async: false })
export class SupportedCountryConstraint implements ValidatorConstraintInterface {
  validate(value: unknown): boolean {
    return typeof value === 'string' && Boolean(knownMarket(value));
  }

  defaultMessage(): string {
    return message('validation.fiscal.country_not_available');
  }
}

export function IsSupportedCountry(validationOptions?: ValidationOptions) {
  return (object: object, propertyName: string) =>
    registerDecorator({
      target: object.constructor,
      propertyName,
      options: validationOptions,
      constraints: [],
      validator: SupportedCountryConstraint,
    });
}

@ValidatorConstraint({ name: 'isTaxIdValidForCountry', async: false })
export class TaxIdForCountryConstraint implements ValidatorConstraintInterface {
  validate(value: unknown, args: ValidationArguments): boolean {
    if (typeof value !== 'string') return false;
    // An unsupported country is reported by its own constraint; reporting it twice just produces
    // two error messages about the same field.
    if (!knownMarket(countryOf(args))) return true;
    // The taxpayer kind is passed through so a country that issues a different identifier to
    // companies and to natural persons — an EIN versus an SSN, a CNPJ versus a CPF, a 12- versus
    // a 13-character RFC — is checked against the right one. Without it the validator has to
    // accept the union of both schemes, which is materially weaker: a nine-digit United States
    // number is simultaneously a valid EIN and an un-issuable SSN, and with no context the only
    // safe verdict is "accepted".
    return validateTaxId(countryOf(args), value, kindOf(args));
  }

  defaultMessage(args: ValidationArguments): string {
    const country = countryOf(args);
    if (!knownMarket(country)) return message('validation.fiscal.tax_id_invalid');

    // The identifier's name and example come from the catalogue row — the authority term (RNC, RFC)
    // stays verbatim, and there is one place that holds it (C-01), not a literal on the profile.
    const fiscalId = fiscalIdentifierFor(country);
    const label = fiscalId?.labelVerbatim ?? fiscalId?.code ?? 'ID';
    const example = fiscalId?.example ?? '';

    // The kind note is a separate key rather than a suffix on this one: where the country's
    // algorithm distinguishes a company identifier from an individual's, telling the reader
    // which one was expected is the whole content of the message.
    if (taxpayerKindAffectsValidation(country) && kindOf(args)) {
      return message(
        kindOf(args) === TaxpayerKind.COMPANY
          ? 'validation.fiscal.tax_id_invalid_for_company'
          : 'validation.fiscal.tax_id_invalid_for_individual',
        { label, example },
      );
    }

    return message('validation.fiscal.tax_id_invalid_for_country', { label, example });
  }
}

export function IsTaxIdValidForCountry(validationOptions?: ValidationOptions) {
  return (object: object, propertyName: string) =>
    registerDecorator({
      target: object.constructor,
      propertyName,
      options: validationOptions,
      constraints: [],
      validator: TaxIdForCountryConstraint,
    });
}

/**
 * The first-level administrative division, where the country publishes a coded catalogue.
 *
 * Only some markets carry coded `divisions` (the ones whose e-invoicing requires the code); for the rest
 * a free-text division is accepted, because inventing a code list that the tax authority does not
 * publish would reject valid addresses.
 */
@ValidatorConstraint({ name: 'isStateValidForCountry', async: false })
export class StateForCountryConstraint implements ValidatorConstraintInterface {
  validate(value: unknown, args: ValidationArguments): boolean {
    if (!knownMarket(countryOf(args))) return true;
    return storedDivision(countryOf(args), value) !== null;
  }

  defaultMessage(args: ValidationArguments): string {
    const address = knownMarket(countryOf(args))?.profile.address;
    return address
      ? message('validation.fiscal.division_invalid_for_country', {
          label: address.divisionLabel,
        })
      : message('validation.fiscal.division_invalid');
  }
}

export function IsStateValidForCountry(validationOptions?: ValidationOptions) {
  return (object: object, propertyName: string) =>
    registerDecorator({
      target: object.constructor,
      propertyName,
      options: validationOptions,
      constraints: [],
      validator: StateForCountryConstraint,
    });
}

/**
 * The postal code, where the country requires one.
 *
 * `postalCodeRequired` is not cosmetic: United States sales tax is destination-based and cannot be
 * computed without a ZIP, and CFDI 4.0 rejects a document whose issuer has no `LugarExpedicion`.
 * Where a country does not require one, an empty value passes and a present one is still checked
 * against the country's shape, so a Mexican five-digit code cannot be stored for Brazil.
 */
@ValidatorConstraint({ name: 'isPostalCodeValidForCountry', async: false })
export class PostalCodeForCountryConstraint implements ValidatorConstraintInterface {
  validate(value: unknown, args: ValidationArguments): boolean {
    const address = knownMarket(countryOf(args))?.profile.address;
    if (!address) return true;

    const provided = typeof value === 'string' ? value.trim() : '';
    if (!provided) return !address.postalCodeRequired;
    if (!address.postalCodePattern) return true;

    return new RegExp(address.postalCodePattern).test(provided.toUpperCase());
  }

  defaultMessage(args: ValidationArguments): string {
    const market = knownMarket(countryOf(args));
    if (!market) return message('validation.fiscal.postal_code_invalid');
    return message('validation.fiscal.postal_code_invalid_for_country', {
      label: market.profile.address.postalCodeLabel,
      country: market.profile.name,
    });
  }
}

export function IsPostalCodeValidForCountry(validationOptions?: ValidationOptions) {
  return (object: object, propertyName: string) =>
    registerDecorator({
      target: object.constructor,
      propertyName,
      options: validationOptions,
      constraints: [],
      validator: PostalCodeForCountryConstraint,
    });
}


/**
 * The country's extra fiscal answers — régimen fiscal, condición frente al IVA, CRT, giro…
 *
 * Validated here rather than field by field because which fields exist, and which options each
 * one admits, depends on the country AND on whether the taxpayer is a company or a natural
 * person. Encoding that as separate decorators would mean one decorator per country per field.
 */
@ValidatorConstraint({ name: 'isFiscalProfileValidForCountry', async: false })
export class FiscalProfileForCountryConstraint implements ValidatorConstraintInterface {
  validate(value: unknown, args: ValidationArguments): boolean {
    const country = countryOf(args);
    if (!knownMarket(country)) return true;
    if (value !== undefined && (typeof value !== 'object' || value === null || Array.isArray(value))) {
      return false;
    }
    const kind = kindOf(args) as TaxpayerKindValue | undefined;
    // Values may be strings OR arrays: a country whose authority admits several answers at once
    // — Colombia's `responsabilidades fiscales` — posts a list. `validateFiscalFields` accepts
    // both shapes, so nothing is coerced here; coercing is how a list would silently become the
    // string "O-13,O-23" and then fail an option check.
    return (
      validateFiscalFields(country, kind, (value ?? {}) as Record<string, unknown>, { division: divisionOf(args) })
        .length === 0
    );
  }

  defaultMessage(args: ValidationArguments): string {
    const country = countryOf(args);
    const kind = kindOf(args) as TaxpayerKindValue | undefined;
    const raw = args.value;
    const values =
      raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
    const errors = validateFiscalFields(country, kind, values, { division: divisionOf(args) });
    if (errors.length === 0) return message('validation.fiscal.profile_invalid');

    // Each problem is its own key with its own field label; the factory translates them and joins
    // them with `Intl.ListFormat`, so the separator is the reader's, not a hardcoded semicolon.
    // One message per reason, and every reason has one: a new reason the market's rule learns is a
    // compile error here, not the message of another (it fell to «not for this country»).
    const reasons: Record<FiscalFieldError['reason'], string> = {
      required: 'validation.fiscal.field_required',
      unknown_option: 'validation.fiscal.field_unknown_option',
      bad_format: 'validation.fiscal.label_not_expected_format',
      unexpected: 'validation.fiscal.field_not_for_country',
      not_applicable: 'validation.fiscal.field_not_applicable',
      not_combinable: 'validation.fiscal.field_not_combinable',
    };

    return message('validation.fiscal.profile_incomplete', {
      details: errors.map((error) => ({
        key: reasons[error.reason],
        params: { label: error.label },
      })),
    });
  }
}

export function IsFiscalProfileValidForCountry(validationOptions?: ValidationOptions) {
  return (object: object, propertyName: string) =>
    registerDecorator({
      target: object.constructor,
      propertyName,
      options: validationOptions,
      constraints: [],
      validator: FiscalProfileForCountryConstraint,
    });
}
