/**
 * How a country's addresses are written, as every form that takes one reads it.
 *
 * ## Why this exists
 *
 * The server judges each address by its country's model (`markets/queries/address.ts`): Brazil's
 * issuer states its número and its bairro, names its município by the IBGE's code and its UF by
 * the authority's abbreviation; a Dominican one states its province by the DGII's code and no
 * número at all. The forms knew none of it. The signup step and the company profile offered a
 * city typed as text where Brazil's documents can only state a code, and the customer form knew
 * the model of the company's own market alone, so a Dominican company's customer in São Paulo was
 * offered a free-text state and city the server then refused (F-53a).
 *
 * The model is published once per country, in this shape, at
 * `GET /localization/countries/:countryCode/address-model`, and the signup configuration embeds the
 * same shape: the three forms draw the same lines, under the same names, with the same rules the
 * server applies. A country the product is not sold in still has a model — its lines are free text,
 * as the server stores them — so no form needs a fallback of its own.
 */

/** The parts of the street line some countries' documents state apart from the street. */
export const ADDRESS_PARTS = ['number', 'complement', 'district'] as const;
export type AddressPartName = (typeof ADDRESS_PARTS)[number];

/** The field that carries each part, in every payload and form: the same name at every door. */
export const ADDRESS_PART_FIELDS = {
  number: 'addressNumber',
  complement: 'addressComplement',
  district: 'addressDistrict',
} as const satisfies Readonly<Record<AddressPartName, string>>;
export type AddressPartField = (typeof ADDRESS_PART_FIELDS)[AddressPartName];

/**
 * What a line of the address is called there: the country's own word, and the catalogue key of the
 * word where it is common vocabulary («Município», «Provincia»). An authority's own term (CEP,
 * ZIP code) has no key and is shown as it is written.
 */
export interface AddressLineName {
  label: string;
  labelKey: string | null;
}

/** One part of the street line, where the country's documents state it. */
export interface AddressPartModel extends AddressLineName {
  part: AddressPartName;
  field: AddressPartField;
  /** The longest value its documents admit. */
  maxLength: number;
  /**
   * The company's own address must state it: its documents have no issuer without it (the NF-e's
   * `nro` and `xBairro`). A customer's or a supplier's address may leave it out.
   */
  requiredOfCompany: boolean;
}

/**
 * The locality line: the city, or what the country's documents read in its place (Chile's comuna,
 * Brazil's município).
 */
export interface AddressLocalityModel extends AddressLineName {
  /**
   * The authority codes its localities (Brazil's IBGE). The line is then chosen, within the
   * division, from `GET /localization/countries/:countryCode/divisions/:division/localities`, and
   * stated as `localityCode`; `city` is the catalogue's name of it, never typed.
   */
  coded: boolean;
  requiredOfCompany: boolean;
}

/** A first-level division, as the address states it: by the authority's code. */
export interface AddressDivision {
  code: string;
  name: string;
}

/** One locality of an authority's catalogue, within a division. */
export interface AddressLocality {
  code: string;
  name: string;
}

/**
 * A country's address model, as the server judges an address by it.
 *
 * Each line says whether the company's own address must state it (`requiredOfCompany`): a company
 * is its documents' issuer, and where the product is sold every document states the issuer's
 * street, locality and division. A customer's or a supplier's address may leave any line out.
 */
export interface PublicAddressModel {
  countryCode: string;
  /** Whether the product is sold there: where it is not, every line is free text. */
  market: boolean;
  street: { maxLength: number | null; requiredOfCompany: boolean };
  /** The parts of the street line the country's documents state apart; none in most countries. */
  parts: AddressPartModel[];
  locality: AddressLocalityModel;
  /** The first-level division: state, province, department, UF. */
  division: AddressLineName & { requiredOfCompany: boolean };
  /** The divisions, where the country codes them: the address states the code. Null: free text. */
  divisions: AddressDivision[] | null;
  postalCode: AddressLineName & {
    /** The shape the server checks, where the country publishes one. */
    pattern: string | null;
    requiredOfCompany: boolean;
  };
}
