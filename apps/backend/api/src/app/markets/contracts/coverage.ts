import type { CoverageLevel } from '@virtex/shared/types';

/** Stable keys, for the client to translate. */
export type CoverageCapability =
  | 'accounting'
  | 'taxDetermination'
  | 'electronicInvoicing'
  | 'periodicReturns'
  | 'electronicAccounting'
  | 'withholding'
  | 'payroll'
  | 'debitNotes'
  | 'documentCancellation';

/** One capability's state, as a market's file declares it. */
export interface CoverageLine {
  level: CoverageLevel;
  /** The regime or filing this refers to, in the authority's own words. */
  detail?: string;
  /** What the tenant must supply, when the level asks for something. */
  requires?: string;
}

export interface CapabilityCoverage extends CoverageLine {
  capability: CoverageCapability;
}

export interface MarketCoverage {
  countryCode: string;
  capabilities: CapabilityCoverage[];
}
