import { isISO31661Alpha2 } from 'class-validator';
import {
  ADDRESS_PART_FIELDS,
  type AddressLineName,
  type AddressLocality,
  type PublicAddressModel,
} from '@virtex/shared/types';
import {
  ADDRESS_PARTS,
  addressModelOf,
  knownMarket,
  storedDivision,
} from '../../markets';
import { NotFoundError } from '../../i18n/localized.exception';

/**
 * A country's address model, as the forms draw it (`PublicAddressModel`).
 *
 * Built from the same declaration the server judges an address by (`storedAddress`), so what a form
 * offers and what the server stores cannot part: the parts a market declares, the required lines
 * of a company's own address, the locality coded by its authority, the division by its code.
 */

/** The names of the lines where the country has no word of its own: common vocabulary. */
const CITY: AddressLineName = {
  label: 'City',
  labelKey: 'addresses.lines.city',
};
const FREE_DIVISION: AddressLineName = {
  label: 'State or province',
  labelKey: 'addresses.lines.state',
};
const FREE_POSTAL_CODE: AddressLineName = {
  label: 'Postal code',
  labelKey: 'addresses.lines.postal_code',
};

/** The country as ISO 3166-1 alpha-2 in capitals, or null where it is not one. */
function isoCountry(value: string | null | undefined): string | null {
  const code = (value ?? '').trim().toUpperCase();
  return /^[A-Z]{2}$/.test(code) && isISO31661Alpha2(code) ? code : null;
}

/**
 * The model of a country, or null where the code names no country. A country the product is not
 * sold in has one too, with every line free and none required: the server stores its addresses as
 * they are written (`storedAddress`).
 */
export function publicAddressModel(
  countryCode: string | null | undefined,
): PublicAddressModel | null {
  const country = isoCountry(countryCode);
  if (!country) return null;
  const model = addressModelOf(country);
  if (!model) {
    return {
      countryCode: country,
      market: false,
      street: { maxLength: null, requiredOfCompany: false },
      parts: [],
      locality: { ...CITY, coded: false, requiredOfCompany: false },
      division: { ...FREE_DIVISION, requiredOfCompany: false },
      divisions: null,
      postalCode: {
        ...FREE_POSTAL_CODE,
        pattern: null,
        requiredOfCompany: false,
      },
    };
  }
  // Where the product is sold, the company is its documents' issuer, and every document states the
  // issuer's street, locality and division (`storedAddress`: `issuer`).
  return {
    countryCode: country,
    market: true,
    street: {
      maxLength: model.streetMaxLength ?? null,
      requiredOfCompany: true,
    },
    parts: ADDRESS_PARTS.flatMap((part) => {
      const spec = model.parts?.[part];
      return spec
        ? [
            {
              part,
              field: ADDRESS_PART_FIELDS[part],
              label: spec.label,
              labelKey: spec.labelKey,
              maxLength: spec.maxLength,
              requiredOfCompany: spec.required,
            },
          ]
        : [];
    }),
    locality: model.locality
      ? {
          label: model.locality.label,
          labelKey: model.locality.labelKey,
          coded: model.locality.catalogue !== undefined,
          requiredOfCompany: true,
        }
      : { ...CITY, coded: false, requiredOfCompany: true },
    division: {
      label: model.divisionLabel,
      labelKey: model.divisionLabelKey ?? null,
      requiredOfCompany: true,
    },
    divisions: model.divisions
      ? model.divisions.map(({ code, name }) => ({ code, name }))
      : null,
    postalCode: {
      label: model.postalCodeLabel,
      labelKey: model.postalCodeLabelKey ?? null,
      pattern: model.postalCodePattern ?? null,
      requiredOfCompany: model.postalCodeRequired,
    },
  };
}

/** The model of a country, refused where the code names none. */
export function addressModelOrRefuse(countryCode: string): PublicAddressModel {
  const model = publicAddressModel(countryCode);
  if (!model)
    throw new NotFoundError('addresses.unknown_country', { countryCode });
  return model;
}

/**
 * The localities of one division, where the country's authority codes them, in the order its
 * language sorts their names. Refused — never an empty list — where the country codes none or the
 * division is not one of it: an empty list would read as a division with no municipality.
 */
export function publicLocalities(
  countryCode: string,
  division: string,
): AddressLocality[] {
  const country = isoCountry(countryCode);
  const catalogue = country
    ? addressModelOf(country)?.locality?.catalogue
    : undefined;
  if (!country || !catalogue)
    throw new NotFoundError('addresses.localities_not_coded', { countryCode });
  const code = storedDivision(country, division);
  if (code === null)
    throw new NotFoundError('addresses.unknown_division', {
      countryCode: country,
      division,
    });
  const collator = new Intl.Collator(knownMarket(country)?.profile.locale);
  return catalogue
    .of(code)
    .map(({ code: localityCode, name }) => ({ code: localityCode, name }))
    .sort((a, b) => collator.compare(a.name, b.name));
}
