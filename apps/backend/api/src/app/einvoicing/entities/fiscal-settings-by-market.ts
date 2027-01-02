import {
  allMarkets,
  FISCAL_SETTINGS_FIELDS,
  type FiscalSettingsField,
  type MarketDefinition,
} from '../../markets';

/**
 * The column of `fiscal_regime_settings` each setting a market may declare is stored in. A record
 * over the closed list, so a setting added to `FISCAL_SETTINGS_FIELDS` without its column does not
 * compile.
 */
export const SETTINGS_FIELD_COLUMNS: Readonly<
  Record<FiscalSettingsField, string>
> = {
  establishment: 'establishment',
  emissionPoint: 'emission_point',
  numericCode: 'numeric_code',
  stateCode: 'state_code',
  municipalityCode: 'municipality_code',
  resolutionNumber: 'resolution_number',
  originCity: 'origin_city',
  issuerResolutionNumber: 'issuer_resolution_number',
  issuerResolutionDate: 'issuer_resolution_date',
};

/** The markets that declare a setting, by ISO code in byte order: the same list on every run. */
export function marketsDeclaring(
  declares: (einvoicing: MarketDefinition['einvoicing']) => boolean,
  markets: readonly MarketDefinition[] = allMarkets(),
): string[] {
  return markets
    .filter((market) => declares(market.einvoicing))
    .map((market) => market.code)
    .sort();
}

/**
 * `CHK_fiscal_regime_settings_market_fields` (F-62): each setting holds a value only in the
 * settings of a market that declares it, and the receptor's authentication is declared only where
 * the market's authority defines one.
 *
 * Built from the markets' own declarations, so the entity never names a country. The migration that
 * installs it writes the expression of its day (`FiscalSettingsBelongToTheirMarket1790204400000`),
 * and `fiscal-regime-settings.integration.spec.ts` checks in PostgreSQL that the constraint
 * in force accepts exactly what the markets declare. A market that declares another setting is
 * therefore a new migration, not a silent difference between the two.
 */
export function marketFieldsCheck(
  markets: readonly MarketDefinition[] = allMarkets(),
): string {
  const clauses = FISCAL_SETTINGS_FIELDS.map((field) =>
    onlyIn(
      `"${SETTINGS_FIELD_COLUMNS[field]}" IS NULL`,
      marketsDeclaring(
        (einvoicing) => einvoicing.settingsFields.includes(field),
        markets,
      ),
    ),
  );
  clauses.push(
    onlyIn(
      `NOT "inbound_authentication"`,
      marketsDeclaring(
        (einvoicing) => einvoicing.inboundAuthentication === true,
        markets,
      ),
    ),
  );
  return clauses.join(' AND ');
}

/** `absent` holds, or the row belongs to one of `countries`. */
function onlyIn(absent: string, countries: readonly string[]): string {
  if (countries.length === 0) return `(${absent})`;
  return `(${absent} OR "country_code" IN (${countries.map((code) => `'${code}'`).join(', ')}))`;
}
