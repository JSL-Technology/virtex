import type { MarketTaxpayerRegistry } from '../contracts';
import { allMarkets, normalizeMarketCode } from '../registry';

/** Every market whose authority publishes a registry the product reads, by its code. */
export const TAXPAYER_REGISTRIES: ReadonlyMap<string, MarketTaxpayerRegistry> = new Map(
  allMarkets().flatMap((market) =>
    market.identity.taxpayerRegistry ? [[market.code, market.identity.taxpayerRegistry] as const] : [],
  ),
);

/** The registry a market publishes, or null where the product reads none. */
export function taxpayerRegistryOf(countryCode: string | null | undefined): MarketTaxpayerRegistry | null {
  return TAXPAYER_REGISTRIES.get(normalizeMarketCode(countryCode ?? '')) ?? null;
}
