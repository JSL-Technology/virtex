import type { PublishedDatasetHandle } from '../contracts';
import { allMarkets } from '../registry';

/** Every dataset the markets' packages read, whoever's market it is. */
export function marketDatasets(): readonly PublishedDatasetHandle[] {
  return allMarkets().flatMap((market) => market.publications.datasets);
}
