import type { MarketDefinition } from '../contracts';
import { allMarkets } from '../registry';

/**
 * A market as the `fiscal_regions` catalogue stores it.
 *
 * One projection, read by the two writers of the catalogue: the boot, which keeps every row in
 * step with its market package (`LocalizationService.seedFiscalRegions`), and the migration that
 * makes a company's country a reference to it (`CompanyCountryIsOneFact1790203700000`), which
 * needs the rows to exist the moment the constraint does — before any boot, as CI runs the
 * suites on a freshly migrated database. Here, beside the packages, because both read it: a
 * migration may read the market catalogue and nothing above it.
 *
 * A market added after that migration ships with a migration of its own that inserts its row;
 * `apps/backend/api/src/app/localization/fiscal-catalogue.integration.spec.ts` fails on a migrated
 * database that lacks one.
 *
 * It used to also build an `identity_document_config`, deriving each entry's code from its
 * human label with `label.replace(/[^A-Za-z]/g, '').toUpperCase()`. That produced `RNCCDULA` for
 * the Dominican Republic and `CDULAJURDICA` for Costa Rica — identifiers nobody chose, that no
 * authority publishes, and that changed whenever somebody edited a label. Document types live in
 * `identity_document_types` with codes DECLARED in `IDENTITY_DOCUMENT_TYPES`.
 */
export interface FiscalRegionRow {
  countryCode: string;
  name: string;
  baseCurrency: string;
  fiscalAuthorityName: string;
  provinceLabel: string;
  postalCodeRegex: string | null;
  requiresElectronicInvoicing: boolean;
  electronicInvoicingDriver: string | null;
  requiredFiscalReports: string[];
  dateFormat: string;
  thousandSeparator: string;
  decimalSeparator: string;
}

export function fiscalRegionRowFor(market: MarketDefinition): FiscalRegionRow {
  const { profile } = market;
  return {
    countryCode: market.code,
    name: profile.name,
    baseCurrency: profile.currency,
    fiscalAuthorityName: profile.fiscalAuthority,
    provinceLabel: profile.address.divisionLabel,
    postalCodeRegex: profile.address.postalCodePattern ?? null,
    requiresElectronicInvoicing: market.einvoicing.required,
    electronicInvoicingDriver: market.einvoicing.regime,
    requiredFiscalReports: [...market.returns.obligations],
    dateFormat: profile.formats.date,
    thousandSeparator: profile.formats.thousandSeparator,
    decimalSeparator: profile.formats.decimalSeparator,
  };
}

/** Every market the product registers, as catalogue rows. */
export function fiscalRegionRows(): FiscalRegionRow[] {
  return allMarkets().map(fiscalRegionRowFor);
}
