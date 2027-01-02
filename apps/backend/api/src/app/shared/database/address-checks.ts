import {
  ADDRESS_PARTS,
  allMarkets,
  type AddressPart,
  type MarketDefinition,
} from '../../markets';

/**
 * The CHECK constraints that hold every stored address to its country's model
 * (`MarketAddressModel`), built from the markets' own declarations so no entity names a country.
 *
 * The migration that installs them writes the expression of its day
 * (`AddressesStateTheirParts1790204500000`), and `addresses-by-market.integration.spec.ts` checks in
 * PostgreSQL that the constraints in force accept exactly what the markets declare: TypeORM compares
 * a CHECK by its name, so a market that changes its model is a new migration, never a silent
 * difference between the two.
 */

/** Where a table keeps an address: the columns, quoted as SQL names. */
export interface AddressColumns {
  /** The ISO 3166-1 code of the address's country. */
  country: string;
  /** The first-level division. */
  state: string;
  /** Each part of the street line. */
  parts: Readonly<Record<AddressPart, string>>;
  /** The authority's code of the locality. */
  localityCode: string;
}

export const ORGANIZATION_ADDRESS: AddressColumns = {
  country: '"country"',
  state: '"state"',
  parts: {
    number: '"address_number"',
    complement: '"address_complement"',
    district: '"address_district"',
  },
  localityCode: '"locality_code"',
};

export const CUSTOMER_ADDRESS: AddressColumns = {
  country: '"country"',
  state: '"stateOrProvince"',
  parts: {
    number: '"address_number"',
    complement: '"address_complement"',
    district: '"address_district"',
  },
  localityCode: '"locality_code"',
};

/** The buyer as a document froze them. */
export const INVOICE_BUYER_ADDRESS: AddressColumns = {
  country: '"customer_country"',
  state: '"customer_state_or_province"',
  parts: {
    number: '"customer_address_number"',
    complement: '"customer_address_complement"',
    district: '"customer_address_district"',
  },
  localityCode: '"customer_locality_code"',
};

const quoted = (values: readonly string[]): string =>
  values.map((value) => `'${value.replace(/'/g, "''")}'`).join(', ');

/** The markets, in ISO byte order: the same expression on every run. */
const inOrder = (markets: readonly MarketDefinition[]): MarketDefinition[] =>
  [...markets].sort((a, b) => (a.code < b.code ? -1 : a.code > b.code ? 1 : 0));

/**
 * `CHK_*_address_market`: each part of the street line is stated only for an address of a market
 * that declares it; a locality's code only in a market with a catalogue of them, in the shape of
 * its codes, and lying in the division the address states.
 */
export function addressMarketCheck(
  columns: AddressColumns,
  markets: readonly MarketDefinition[] = allMarkets(),
): string {
  const ordered = inOrder(markets);
  const clauses = ADDRESS_PARTS.map((part) => {
    const declaring = ordered
      .filter((market) => market.profile.address.parts?.[part])
      .map((market) => market.code);
    return onlyIn(`${columns.parts[part]} IS NULL`, columns.country, declaring);
  });
  const coded = ordered.filter(
    (market) => market.profile.address.locality?.catalogue,
  );
  const localities = coded.map((market) => {
    const catalogue = market.profile.address.locality?.catalogue;
    if (!catalogue)
      throw new Error(`markets: ${market.code} has no catalogue of localities`);
    const prefixes = Object.entries(catalogue.divisionByPrefix).sort(
      ([a], [b]) => (a < b ? -1 : 1),
    );
    const length = prefixes[0]?.[0].length ?? 0;
    if (length === 0 || prefixes.some(([prefix]) => prefix.length !== length)) {
      throw new Error(
        `markets: ${market.code} names the divisions of its localities by prefixes of more than one length`,
      );
    }
    const division = prefixes
      .map(([prefix, code]) => `WHEN '${prefix}' THEN '${code}'`)
      .join(' ');
    // Every comparison is made false where it would be null: a CHECK lets a null through.
    return (
      `(coalesce(${columns.country} = '${market.code}', false) AND ${columns.localityCode} ~ '${catalogue.codePattern}'` +
      ` AND coalesce(${columns.state} = (CASE left(${columns.localityCode}, ${length}) ${division} END), false))`
    );
  });
  clauses.push(
    `(${[`${columns.localityCode} IS NULL`, ...localities].join(' OR ')})`,
  );
  return clauses.join(' AND ');
}

/**
 * `CHK_*_division_coded`: where the address's market codes its divisions, the division is one of
 * its codes (`storedDivision`); elsewhere, any text.
 */
export function addressDivisionCheck(
  columns: AddressColumns,
  markets: readonly MarketDefinition[] = allMarkets(),
): string {
  const cases = inOrder(markets)
    .filter((market) => market.profile.address.divisions?.length)
    .map((market) => {
      const codes = [...(market.profile.address.divisions ?? [])]
        .map((division) => division.code)
        .sort();
      return `WHEN '${market.code}' THEN ${columns.state} IN (${quoted(codes)})`;
    });
  if (cases.length === 0) return 'true';
  return `${columns.state} IS NULL OR (CASE ${columns.country} ${cases.join(' ')} ELSE true END)`;
}

/** `absent` holds, or the address is in one of `countries`. */
function onlyIn(
  absent: string,
  country: string,
  countries: readonly string[],
): string {
  if (countries.length === 0) return `(${absent})`;
  // A comparison with a null country is null, which a CHECK lets through: it is read as false.
  return `(${absent} OR coalesce(${country} IN (${quoted(countries)}), false))`;
}
