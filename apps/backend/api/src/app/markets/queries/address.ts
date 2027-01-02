import {
  ADDRESS_PARTS,
  type AddressPart,
  type MarketAddressModel,
} from '../contracts';
import { isISO31661Alpha2 } from 'class-validator';
import { knownMarket } from '../registry';
import { storedDivision } from './profile';

/**
 * An address as every door that writes one stores it: one rule, asked by signup, the company's own
 * profile, the customer form, an import and the public API alike. A subsidiary is created with no
 * address; it states one through the profile, under the same rule, and a document that needs a line
 * of its issuer's address it lacks is refused before it is numbered.
 *
 * The address follows the model of ITS country (`MarketAddressModel`), not of whoever writes it: a
 * Brazilian address names its município by the IBGE's code and states its number and bairro apart
 * from the street, whether a Brazilian company or a Dominican one records it. An address in a country
 * the product is not sold in is written as text, line by line, and states none of the parts.
 */

/** An address as a door receives it: each line as it came, any of them left out. */
export interface AddressInput {
  address?: unknown;
  number?: unknown;
  complement?: unknown;
  district?: unknown;
  city?: unknown;
  localityCode?: unknown;
  state?: unknown;
  postalCode?: unknown;
}

/** An address as it is stored: each line in the one form its country's documents read. */
export interface StoredAddress {
  /** The street line: the NF-e's `xLgr`. */
  address: string | null;
  number: string | null;
  complement: string | null;
  district: string | null;
  /** The locality's name: the catalogue's where the market codes its localities. */
  city: string | null;
  /** The authority's code of the locality, where the market has a catalogue of them. */
  localityCode: string | null;
  /** The first-level division: one of the market's codes where it codes them (`storedDivision`). */
  state: string | null;
  postalCode: string | null;
}

/** A line of an address, or its country, as a refusal names it. */
export type AddressLine = keyof StoredAddress | 'country';

export type AddressProblemReason =
  /** The line is not text. */
  | 'not_text'
  /** The country is not an ISO 3166-1 alpha-2 code. */
  | 'unknown_country'
  /** The company's own address must state it: its documents have no issuer without it. */
  | 'required'
  /** Longer than the market's documents admit. */
  | 'too_long'
  /** The market's addresses have no such line, or the country is not a market of the product. */
  | 'not_in_market'
  /** Not one of the divisions the market codes. */
  | 'unknown_division'
  /** Not a code of the market's catalogue of localities. */
  | 'unknown_locality'
  /** The locality lies in another division than the address states. */
  | 'locality_outside_division'
  /** A locality typed as text where the market names them by the authority's code. */
  | 'locality_not_coded'
  /** The city beside a coded locality names another place than the catalogue. */
  | 'city_not_locality'
  /** Not in the shape of the market's postal codes. */
  | 'bad_postal_code';

export interface AddressProblem {
  line: AddressLine;
  reason: AddressProblemReason;
}

/**
 * Whose address it is. The company's own is its documents' issuer, and states what they cannot go
 * without (`required`). A party's — a customer's — may be partial when it is saved; a document that
 * needs a line it lacks is refused before it is numbered, naming it.
 */
export type AddressHolder = 'company' | 'party';

export type StoredAddressResult =
  | { ok: true; address: StoredAddress }
  | { ok: false; problems: readonly AddressProblem[] };

/** The address model of a country, or null where the country is not a market of the product. */
export function addressModelOf(
  countryCode: string | null | undefined,
): MarketAddressModel | null {
  return knownMarket(countryCode)?.profile.address ?? null;
}

/**
 * The address in its stored form, or every problem it has, each naming its line. Nothing is
 * translated or guessed: a division's name is not read as its code, a city typed as text is not
 * looked up as a locality, a part the country's addresses do not have is not kept.
 */
export function storedAddress(
  countryCode: string | null | undefined,
  input: AddressInput,
  holder: AddressHolder,
): StoredAddressResult {
  const problems: AddressProblem[] = [];
  if (
    typeof countryCode === 'string' &&
    countryCode.trim() &&
    !(
      /^[A-Za-z]{2}$/.test(countryCode.trim()) &&
      isISO31661Alpha2(countryCode.trim())
    )
  ) {
    problems.push({ line: 'country', reason: 'unknown_country' });
  }
  const model = addressModelOf(countryCode);
  const company = holder === 'company';

  const text = (line: AddressLine, value: unknown): string | null => {
    if (value === undefined || value === null) return null;
    if (typeof value !== 'string') {
      problems.push({ line, reason: 'not_text' });
      return null;
    }
    return value.normalize('NFC').trim() || null;
  };

  // The company's own address is its documents' issuer in every market: each states its street,
  // its locality and its division — signup has always asked for the three.
  const issuer = company && model !== null;

  const address = text('address', input.address);
  if (!address && issuer)
    problems.push({ line: 'address', reason: 'required' });
  if (
    address &&
    model?.streetMaxLength !== undefined &&
    address.length > model.streetMaxLength
  ) {
    problems.push({ line: 'address', reason: 'too_long' });
  }

  const parts = {} as Record<AddressPart, string | null>;
  for (const part of ADDRESS_PARTS) {
    const value = text(part, input[part]);
    const spec = model?.parts?.[part];
    if (!spec) {
      if (value) problems.push({ line: part, reason: 'not_in_market' });
      parts[part] = null;
      continue;
    }
    if (!value) {
      if (company && spec.required)
        problems.push({ line: part, reason: 'required' });
    } else if (value.length > spec.maxLength) {
      problems.push({ line: part, reason: 'too_long' });
    }
    parts[part] = value;
  }

  const stateText = text('state', input.state);
  let state: string | null = null;
  if (stateText) {
    state = model ? storedDivision(countryCode, stateText) : stateText;
    if (state === null)
      problems.push({ line: 'state', reason: 'unknown_division' });
  }

  let city = text('city', input.city);
  const localityText = text('localityCode', input.localityCode);
  const catalogue = model?.locality?.catalogue;
  let localityCode: string | null = null;
  if (catalogue) {
    if (localityText) {
      const locality = new RegExp(catalogue.codePattern).test(localityText)
        ? catalogue.byCode(localityText)
        : null;
      if (!locality) {
        problems.push({ line: 'localityCode', reason: 'unknown_locality' });
      } else {
        localityCode = locality.code;
        // The locality decides the division it lies in; an address that states another names two
        // places, and neither is chosen for it.
        if (stateText && state !== null && state !== locality.division) {
          problems.push({
            line: 'localityCode',
            reason: 'locality_outside_division',
          });
        } else if (!stateText) {
          state = locality.division;
        }
        if (city && city !== locality.name) {
          problems.push({ line: 'city', reason: 'city_not_locality' });
        }
        city = locality.name;
      }
    } else if (city) {
      problems.push({ line: 'city', reason: 'locality_not_coded' });
    } else if (issuer) {
      problems.push({ line: 'localityCode', reason: 'required' });
    }
  } else {
    if (localityText)
      problems.push({ line: 'localityCode', reason: 'not_in_market' });
    if (!city && issuer) problems.push({ line: 'city', reason: 'required' });
  }
  if (!stateText && state === null && issuer) {
    problems.push({ line: 'state', reason: 'required' });
  }

  const postalCode = text('postalCode', input.postalCode);
  if (!postalCode) {
    if (company && model?.postalCodeRequired)
      problems.push({ line: 'postalCode', reason: 'required' });
  } else if (
    model?.postalCodePattern &&
    !new RegExp(model.postalCodePattern).test(postalCode.toUpperCase())
  ) {
    problems.push({ line: 'postalCode', reason: 'bad_postal_code' });
  }

  if (problems.length > 0) return { ok: false, problems };
  return {
    ok: true,
    address: { address, ...parts, city, localityCode, state, postalCode },
  };
}

/**
 * The locality a stored address names, where its country codes them: what a document states as
 * `cMun` and `xMun`. Null where the address names none, or its country has no catalogue.
 */
export function localityOf(
  countryCode: string | null | undefined,
  code: string | null | undefined,
): { code: string; name: string; division: string } | null {
  if (!code) return null;
  return addressModelOf(countryCode)?.locality?.catalogue?.byCode(code) ?? null;
}

/** A division's localities in the country's catalogue; none where the country has no catalogue. */
export function localitiesOf(
  countryCode: string | null | undefined,
  division: string,
): readonly { code: string; name: string; division: string }[] {
  return addressModelOf(countryCode)?.locality?.catalogue?.of(division) ?? [];
}

/** The catalogue key of each line's name where its market has no word of its own for it. */
const GENERIC_LINE_KEYS: Readonly<Record<AddressLine, string>> = {
  country: 'addresses.lines.country',
  address: 'addresses.lines.address',
  number: 'addresses.lines.number',
  complement: 'addresses.lines.complement',
  district: 'addresses.lines.district',
  city: 'addresses.lines.city',
  localityCode: 'addresses.lines.locality_code',
  state: 'addresses.lines.state',
  postalCode: 'addresses.lines.postal_code',
};

/**
 * The catalogue key of what the country's documents call a line of its addresses — «Bairro»,
 * «Município», «CEP» in Portuguese, the same line in the reader's language — as a refusal names
 * it; a generic name where the country is not a market or has no word of its own for the line.
 */
export function addressLineLabelKey(
  countryCode: string | null | undefined,
  line: AddressLine,
): string {
  const model = addressModelOf(countryCode);
  const own = (() => {
    if (!model) return undefined;
    switch (line) {
      case 'number':
      case 'complement':
      case 'district':
        return model.parts?.[line]?.labelKey;
      case 'city':
      case 'localityCode':
        return model.locality?.labelKey;
      case 'state':
        return model.divisionLabelKey;
      case 'postalCode':
        return model.postalCodeLabelKey;
      default:
        return undefined;
    }
  })();
  return own ?? GENERIC_LINE_KEYS[line];
}
