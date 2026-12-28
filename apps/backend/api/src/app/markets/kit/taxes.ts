import type { MarketWithholding } from '../contracts';

/**
 * A market whose withholding the product will not guess at: it has withholding, and the rate turns on
 * something the product cannot know (the municipality, the activity code, a classification the
 * authority assigns per taxpayer). The tenant configures its own regimes; until it does, nothing is
 * withheld automatically.
 */
export const withholdingConfiguredByTenant = (configurationNote: string): MarketWithholding => ({
  applies: true,
  regimes: [],
  configurationRequired: true,
  configurationNote,
});
